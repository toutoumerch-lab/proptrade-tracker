import { Response } from "express";
import { prisma } from "../prisma";
import { AuthRequest } from "../middleware/auth.middleware";
import {
  assessAccount,
  healthScore,
  maxDrawdown,
  profitFactor,
  realisedPnl,
  realisedPnlOn,
  winRate,
} from "../domain/risk";

/**
 * Portfolio summary across every prop-firm account the user holds.
 * All arithmetic lives in `domain/risk.ts`; this handler only loads rows,
 * delegates, and shapes the response.
 */
export const getAnalyticsSummary = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    const accounts = await prisma.account.findMany({
      where: { userId },
      include: { trades: { select: { pnl: true, closedAt: true } } },
    });

    const assessments = accounts.map((account) => assessAccount(account, account.trades));
    const allTrades = accounts.flatMap((account) => account.trades);

    const totalEquity = accounts.reduce((sum, a) => sum + a.balance, 0);
    const totalRisk = accounts.reduce((sum, a) => sum + a.totalDrawdownLimit, 0);
    const startingBalance = totalEquity - realisedPnl(allTrades);

    res.json({
      totalEquity,
      totalPnl: realisedPnl(allTrades),
      // Actually scoped to today rather than reusing the all-time figure.
      dailyPnl: realisedPnlOn(allTrades, new Date()),
      totalRisk,
      totalRiskPct: totalEquity > 0 ? Number(((totalRisk / totalEquity) * 100).toFixed(2)) : 0,
      activeAccounts: assessments.filter((a) => a.status === "ACTIVE").length,
      atRiskAccounts: assessments.filter((a) => a.status === "AT_RISK").length,
      breachedAccounts: assessments.filter((a) => a.status === "BREACHED").length,
      winRate: Number(winRate(allTrades).toFixed(4)),
      profitFactor: Number.isFinite(profitFactor(allTrades))
        ? Number(profitFactor(allTrades).toFixed(2))
        : null,
      maxDrawdown: Number(maxDrawdown(startingBalance, allTrades).toFixed(2)),
      globalHealthScore: healthScore(assessments),
    });
  } catch (error) {
    console.error("[analytics] summary failed", error);
    res.status(500).json({ message: "Error fetching analytics summary" });
  }
};

/** Cumulative equity over time, oldest close first, for the dashboard chart. */
export const getEquityCurve = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    const [accounts, trades] = await Promise.all([
      prisma.account.findMany({ where: { userId }, select: { balance: true } }),
      prisma.trade.findMany({
        where: { account: { userId }, closedAt: { not: null } },
        orderBy: { closedAt: "asc" },
        select: { pnl: true, closedAt: true },
      }),
    ]);

    const currentBalance = accounts.reduce((sum, a) => sum + a.balance, 0);
    const startingBalance = currentBalance - realisedPnl(trades);

    let equity = startingBalance;
    const curve = trades.map((trade) => {
      equity += trade.pnl ?? 0;
      return { date: trade.closedAt!.toISOString().slice(0, 10), equity };
    });

    // Anchor the chart at the opening balance the day before the first close,
    // so the curve starts from the account's real starting point.
    if (curve.length > 0) {
      const start = new Date(`${curve[0].date}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() - 1);
      curve.unshift({ date: start.toISOString().slice(0, 10), equity: startingBalance });
    }

    res.json(curve);
  } catch (error) {
    console.error("[analytics] equity curve failed", error);
    res.status(500).json({ message: "Error fetching equity curve" });
  }
};
