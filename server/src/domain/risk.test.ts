import { describe, it, expect } from "vitest";
import {
  drawdownUsage,
  statusFromUsage,
  realisedPnl,
  realisedPnlOn,
  winRate,
  profitFactor,
  dailyLossUsage,
  maxDrawdown,
  assessAccount,
  healthScore,
  type TradeSnapshot,
} from "./risk";

const closed = (pnl: number, day = "2026-01-05"): TradeSnapshot => ({
  pnl,
  closedAt: new Date(`${day}T12:00:00Z`),
});
const open = (): TradeSnapshot => ({ pnl: null, closedAt: null });

describe("drawdownUsage", () => {
  it("is zero for a profitable account", () => {
    expect(drawdownUsage(2_500, 5_000)).toBe(0);
  });

  it("reports the consumed fraction of the allowance", () => {
    expect(drawdownUsage(-2_000, 5_000)).toBe(0.4);
  });

  it("clamps at 1 when the loss exceeds the allowance", () => {
    expect(drawdownUsage(-9_000, 5_000)).toBe(1);
  });

  it("returns 0 rather than dividing by zero when no limit is configured", () => {
    expect(drawdownUsage(-2_000, 0)).toBe(0);
  });
});

describe("statusFromUsage", () => {
  it.each([
    [0, "ACTIVE"],
    [0.59, "ACTIVE"],
    [0.6, "AT_RISK"],
    [0.84, "AT_RISK"],
    [0.85, "BREACHED"],
    [1, "BREACHED"],
  ])("maps usage %s to %s", (usage, expected) => {
    expect(statusFromUsage(usage as number)).toBe(expected);
  });
});

describe("realisedPnl", () => {
  it("sums closed trades and ignores open ones", () => {
    expect(realisedPnl([closed(500), closed(-200), open()])).toBe(300);
  });

  it("is zero with no trades", () => {
    expect(realisedPnl([])).toBe(0);
  });
});

describe("realisedPnlOn", () => {
  it("counts only trades closed on the given day", () => {
    const trades = [closed(500, "2026-01-05"), closed(-100, "2026-01-06"), open()];
    expect(realisedPnlOn(trades, new Date("2026-01-05T00:00:00Z"))).toBe(500);
  });
});

describe("winRate", () => {
  it("is the share of closed trades that were profitable", () => {
    expect(winRate([closed(100), closed(100), closed(-50), closed(-50)])).toBe(0.5);
  });

  it("excludes open trades from the denominator", () => {
    expect(winRate([closed(100), closed(-50), open(), open()])).toBe(0.5);
  });

  it("is zero when nothing has closed", () => {
    expect(winRate([open()])).toBe(0);
  });

  it("does not count a scratch trade as a win", () => {
    expect(winRate([closed(0), closed(100)])).toBe(0.5);
  });
});

describe("profitFactor", () => {
  it("is gross profit over gross loss", () => {
    expect(profitFactor([closed(300), closed(300), closed(-200)])).toBe(3);
  });

  it("is Infinity when there are wins but no losses", () => {
    expect(profitFactor([closed(300)])).toBe(Infinity);
  });

  it("is zero when there is nothing to divide", () => {
    expect(profitFactor([open()])).toBe(0);
  });
});

describe("maxDrawdown", () => {
  it("measures the largest peak-to-trough decline, not the final loss", () => {
    // 10,000 -> 12,000 (peak) -> 9,000 (trough) -> 11,000
    // Worst decline is 3,000 even though the account ends up in profit.
    const trades = [closed(2_000), closed(-3_000), closed(2_000)];
    expect(maxDrawdown(10_000, trades)).toBe(3_000);
  });

  it("is zero for a curve that only rises", () => {
    expect(maxDrawdown(10_000, [closed(500), closed(500)])).toBe(0);
  });
});

describe("dailyLossUsage", () => {
  it("is zero on a green day", () => {
    expect(dailyLossUsage(400, 1_000)).toBe(0);
  });

  it("reports the consumed fraction of the daily allowance", () => {
    expect(dailyLossUsage(-600, 1_000)).toBe(0.6);
  });

  it("clamps at 1", () => {
    expect(dailyLossUsage(-4_000, 1_000)).toBe(1);
  });
});

describe("assessAccount", () => {
  const account = { balance: 50_000, dailyLimit: 1_000, totalDrawdownLimit: 2_000 };
  const today = new Date("2026-01-05T00:00:00Z");

  it("flags an account that has eaten most of its total allowance", () => {
    const result = assessAccount(account, [closed(-1_800, "2026-01-02")], today);

    expect(result.realisedPnl).toBe(-1_800);
    expect(result.currentDrawdown).toBe(1_800);
    expect(result.drawdownUsage).toBeCloseTo(0.9);
    expect(result.status).toBe("BREACHED");
  });

  it("breaches on the daily rule even when total drawdown is healthy", () => {
    // Down 1,000 today against a 1,000 daily limit, but only 1,000 of the
    // 2,000 total allowance used — most firms fail this account immediately.
    const result = assessAccount(account, [closed(-1_000, "2026-01-05")], today);

    expect(result.drawdownUsage).toBeCloseTo(0.5);
    expect(result.dailyLossUsage).toBe(1);
    expect(result.status).toBe("BREACHED");
  });

  it("scopes daily loss to the current day only", () => {
    const result = assessAccount(
      account,
      [closed(-900, "2026-01-04"), closed(-100, "2026-01-05")],
      today,
    );

    expect(result.currentDailyLoss).toBe(100);
    expect(result.dailyPnl).toBe(-100);
  });

  it("stays ACTIVE when both rules have headroom", () => {
    const result = assessAccount(account, [closed(-200, "2026-01-05")], today);
    expect(result.status).toBe("ACTIVE");
  });

  it("reports no drawdown for a profitable account", () => {
    const result = assessAccount(account, [closed(1_500, "2026-01-05")], today);

    expect(result.currentDrawdown).toBe(0);
    expect(result.drawdownUsage).toBe(0);
    expect(result.status).toBe("ACTIVE");
  });
});

describe("healthScore", () => {
  it("is 100 when there are no accounts to score", () => {
    expect(healthScore([])).toBe(100);
  });

  const risk = (drawdownUsage: number, status: "ACTIVE" | "AT_RISK" | "BREACHED") => ({
    realisedPnl: 0,
    currentDrawdown: 0,
    drawdownUsage,
    dailyPnl: 0,
    currentDailyLoss: 0,
    dailyLossUsage: 0,
    status,
  });

  it("is 100 for untouched allowances", () => {
    expect(healthScore([risk(0, "ACTIVE")])).toBe(100);
  });

  it("falls as drawdown is consumed", () => {
    expect(healthScore([risk(0.1, "ACTIVE")])).toBeGreaterThan(
      healthScore([risk(0.5, "AT_RISK")]),
    );
  });

  it("penalises breached accounts beyond their drawdown usage", () => {
    expect(healthScore([risk(1, "BREACHED")])).toBe(0);
  });
});
