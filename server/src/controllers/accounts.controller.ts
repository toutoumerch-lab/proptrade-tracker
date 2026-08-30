import { Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { AuthRequest } from "../middleware/auth.middleware";
import { assessAccount, type AccountRisk } from "../domain/risk";

/** Drawdown levels that raise a standing alert, worst first. */
const ALERT_RULES = [
  { atUsage: 0.9, type: "CRITICAL", title: "Critical Drawdown", threshold: "90%" },
  { atUsage: 0.7, type: "WARNING", title: "Drawdown Warning", threshold: "70%" },
] as const;

/**
 * Raise at most one alert per account per day for whichever threshold it has
 * crossed.
 *
 * The previous version issued a `findFirst` plus a possible `create` inside a
 * per-account loop — an N+1 pattern that also ran on every dashboard render.
 * Here the existing alerts are fetched once and only genuinely new ones are
 * written, in a single `createMany`.
 */
async function syncDrawdownAlerts(
  userId: string,
  accounts: { firmName: string; risk: AccountRisk }[],
): Promise<void> {
  const dueToday = accounts.flatMap(({ firmName, risk }) => {
    const rule = ALERT_RULES.find((r) => risk.drawdownUsage >= r.atUsage);
    return rule ? [{ rule, firmName }] : [];
  });
  if (dueToday.length === 0) return;

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const existing = await prisma.alert.findMany({
    where: {
      userId,
      createdAt: { gte: startOfDay },
      title: { in: [...new Set(dueToday.map((d) => d.rule.title))] },
    },
    select: { title: true, message: true },
  });
  const alreadyRaised = new Set(existing.map((a) => `${a.title}::${a.message}`));

  const toCreate = dueToday
    .map(({ rule, firmName }) => ({
      userId,
      type: rule.type,
      title: rule.title,
      message: `Account ${firmName} has crossed the ${rule.threshold} drawdown threshold.`,
    }))
    .filter((a) => !alreadyRaised.has(`${a.title}::${a.message}`));

  if (toCreate.length > 0) {
    await prisma.alert.createMany({ data: toCreate });
  }
}

export const getAccounts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    const accounts = await prisma.account.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: { trades: { select: { pnl: true, closedAt: true } } },
    });

    const assessed = accounts.map((account) => {
      const { trades, ...rest } = account;
      return { account: rest, risk: assessAccount(account, trades) };
    });

    // Alerting is a side effect of reading the dashboard, so it must never
    // fail the read itself — log and serve the accounts regardless.
    await syncDrawdownAlerts(
      userId,
      assessed.map(({ account, risk }) => ({ firmName: account.firmName, risk })),
    ).catch((error) => console.error("[accounts] alert sync failed", error));

    res.json(
      assessed.map(({ account, risk }) => ({
        ...account,
        status: risk.status,
        currentDrawdown: risk.currentDrawdown,
        drawdownUsage: risk.drawdownUsage,
        totalDrawdown: account.totalDrawdownLimit,
        currentDailyLoss: risk.currentDailyLoss,
        dailyLossUsage: risk.dailyLossUsage,
      })),
    );
  } catch (error) {
    console.error("[accounts] list failed", error);
    res.status(500).json({ message: "Error fetching accounts" });
  }
};

const createAccountSchema = z.object({
  firmName: z.string().trim().min(1).max(100),
  firmCode: z.string().trim().min(1).max(10),
  phase: z.string().trim().max(50).optional(),
  balance: z.coerce.number().nonnegative(),
  dailyLimit: z.coerce.number().nonnegative(),
  totalDrawdownLimit: z.coerce.number().nonnegative(),
  target: z.coerce.number().nonnegative().nullable().optional(),
});

export const createAccount = async (req: AuthRequest, res: Response): Promise<void> => {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      message: "Validation failed",
      errors: Object.fromEntries(
        parsed.error.issues.map((i) => [i.path.join("."), i.message]),
      ),
    });
    return;
  }

  try {
    const newAccount = await prisma.account.create({
      data: {
        userId: req.user!.id,
        ...parsed.data,
        phase: parsed.data.phase || "Funded",
        target: parsed.data.target ?? null,
      },
    });
    res.status(201).json(newAccount);
  } catch (error) {
    console.error("[accounts] create failed", error);
    res.status(500).json({ message: "Error creating account" });
  }
};

export const getAccountStats = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const stats = await prisma.account.aggregate({
      where: { userId: req.user!.id },
      _sum: { balance: true },
      _count: { id: true },
    });

    res.json({
      totalBalance: stats._sum.balance ?? 0,
      activeAccounts: stats._count.id,
    });
  } catch (error) {
    console.error("[accounts] stats failed", error);
    res.status(500).json({ message: "Error fetching account stats" });
  }
};
