/**
 * Prop-firm risk and performance calculations.
 *
 * Pure functions over plain data — no Prisma, no Express, no dates from the
 * outside world. Controllers load rows and hand them here. That keeps the
 * rules a trader actually cares about (drawdown, breach thresholds, win rate)
 * unit-testable without a database, and keeps each rule in exactly one place.
 */

/** A prop-firm evaluation or funded account, reduced to what risk math needs. */
export interface AccountSnapshot {
  balance: number;
  dailyLimit: number;
  totalDrawdownLimit: number;
}

/** A trade, reduced to what risk math needs. `pnl` is null while still open. */
export interface TradeSnapshot {
  pnl: number | null;
  closedAt: Date | null;
}

/**
 * How close an account is to violating its drawdown rule.
 *
 * `ACTIVE`    — comfortable headroom
 * `AT_RISK`   — 60% or more of the allowance consumed
 * `BREACHED`  — 85% or more consumed; most firms fail the account near here
 */
export type AccountStatus = "ACTIVE" | "AT_RISK" | "BREACHED";

export const AT_RISK_THRESHOLD = 0.6;
export const BREACHED_THRESHOLD = 0.85;

/**
 * Fraction of the total drawdown allowance consumed, in `[0, 1]`.
 *
 * Only realised losses count against drawdown, so a profitable account
 * consumes none of its allowance. An account with no configured limit is
 * treated as having consumed nothing rather than dividing by zero.
 */
export function drawdownUsage(realisedPnl: number, totalDrawdownLimit: number): number {
  if (totalDrawdownLimit <= 0) return 0;
  const loss = realisedPnl < 0 ? Math.abs(realisedPnl) : 0;
  return Math.min(loss / totalDrawdownLimit, 1);
}

export function statusFromUsage(usage: number): AccountStatus {
  if (usage >= BREACHED_THRESHOLD) return "BREACHED";
  if (usage >= AT_RISK_THRESHOLD) return "AT_RISK";
  return "ACTIVE";
}

/** Sum of realised P&L. Open trades (`pnl === null`) are excluded. */
export function realisedPnl(trades: TradeSnapshot[]): number {
  return trades.reduce((sum, trade) => sum + (trade.pnl ?? 0), 0);
}

/** Realised P&L for trades closed on a given calendar day (UTC). */
export function realisedPnlOn(trades: TradeSnapshot[], day: Date): number {
  const target = day.toISOString().slice(0, 10);
  return realisedPnl(
    trades.filter((t) => t.closedAt !== null && t.closedAt.toISOString().slice(0, 10) === target),
  );
}

/** Share of closed trades that were profitable, in `[0, 1]`. */
export function winRate(trades: TradeSnapshot[]): number {
  const closed = trades.filter((t) => t.pnl !== null);
  if (closed.length === 0) return 0;
  return closed.filter((t) => (t.pnl as number) > 0).length / closed.length;
}

/**
 * Gross profit divided by gross loss.
 *
 * `Infinity` when there are winners but no losers — a real, if unusual,
 * result that callers should render as "no losses yet" rather than a number.
 */
export function profitFactor(trades: TradeSnapshot[]): number {
  let grossProfit = 0;
  let grossLoss = 0;
  for (const { pnl } of trades) {
    if (pnl === null) continue;
    if (pnl > 0) grossProfit += pnl;
    else grossLoss += Math.abs(pnl);
  }
  if (grossLoss === 0) return grossProfit > 0 ? Infinity : 0;
  return grossProfit / grossLoss;
}

/**
 * Largest peak-to-trough decline of the equity curve, as a positive number.
 * Reported in currency, not percent, because prop-firm rules are absolute.
 */
export function maxDrawdown(startingBalance: number, trades: TradeSnapshot[]): number {
  let equity = startingBalance;
  let peak = startingBalance;
  let worst = 0;

  for (const { pnl } of trades) {
    if (pnl === null) continue;
    equity += pnl;
    peak = Math.max(peak, equity);
    worst = Math.max(worst, peak - equity);
  }
  return worst;
}

/**
 * Fraction of the *daily* loss allowance consumed, in `[0, 1]`.
 * Most firms treat breaching this as an immediate fail, so unlike total
 * drawdown it is evaluated at 100% rather than 85%.
 */
export function dailyLossUsage(dailyPnl: number, dailyLimit: number): number {
  if (dailyLimit <= 0) return 0;
  const loss = dailyPnl < 0 ? Math.abs(dailyPnl) : 0;
  return Math.min(loss / dailyLimit, 1);
}

export interface AccountRisk {
  realisedPnl: number;
  currentDrawdown: number;
  drawdownUsage: number;
  dailyPnl: number;
  currentDailyLoss: number;
  dailyLossUsage: number;
  status: AccountStatus;
}

/**
 * Full risk picture for one account.
 *
 * An account fails on whichever rule it breaches first, so the reported
 * status is the worse of the total-drawdown and daily-loss assessments.
 */
export function assessAccount(
  account: AccountSnapshot,
  trades: TradeSnapshot[],
  today: Date = new Date(),
): AccountRisk {
  const pnl = realisedPnl(trades);
  const dayPnl = realisedPnlOn(trades, today);

  const ddUsage = drawdownUsage(pnl, account.totalDrawdownLimit);
  const dlUsage = dailyLossUsage(dayPnl, account.dailyLimit);

  const status: AccountStatus =
    ddUsage >= BREACHED_THRESHOLD || dlUsage >= 1
      ? "BREACHED"
      : ddUsage >= AT_RISK_THRESHOLD || dlUsage >= AT_RISK_THRESHOLD
        ? "AT_RISK"
        : "ACTIVE";

  return {
    realisedPnl: pnl,
    currentDrawdown: pnl < 0 ? Math.abs(pnl) : 0,
    drawdownUsage: ddUsage,
    dailyPnl: dayPnl,
    currentDailyLoss: dayPnl < 0 ? Math.abs(dayPnl) : 0,
    dailyLossUsage: dlUsage,
    status,
  };
}

/**
 * Portfolio health as a 0–100 score: how much of the aggregate drawdown
 * allowance is still available, with breached accounts penalised outright.
 *
 * This replaces a hardcoded `globalHealthScore: 85` that was returned
 * regardless of how the accounts were actually doing.
 */
export function healthScore(assessments: AccountRisk[]): number {
  if (assessments.length === 0) return 100;

  const averageUsage =
    assessments.reduce((sum, a) => sum + a.drawdownUsage, 0) / assessments.length;
  const breached = assessments.filter((a) => a.status === "BREACHED").length;
  const breachPenalty = (breached / assessments.length) * 30;

  return Math.round(Math.max(0, Math.min(100, (1 - averageUsage) * 100 - breachPenalty)));
}
