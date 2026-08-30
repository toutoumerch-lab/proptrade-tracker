/**
 * Typed client for the PropTrade API.
 *
 * Every call goes through `request`, so authentication, JSON encoding and
 * error handling are defined once rather than repeated per endpoint.
 */

/**
 * Resolved from the build environment. It previously pointed at
 * `http://localhost:5000/api` unconditionally, which meant any deployed
 * build called the visitor's own machine and failed.
 */
const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";

const TOKEN_KEY = "proptrack_token";

export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string): void => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = (): void => localStorage.removeItem(TOKEN_KEY);

/** Thrown for any non-2xx response, carrying the status for the caller to branch on. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
}

async function request<T>(path: string, { method = "GET", body }: RequestOptions = {}): Promise<T> {
  const token = getToken();

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  if (!res.ok) {
    // An expired or forged token should log the user out rather than leaving
    // the UI retrying with a credential the server has already rejected.
    if (res.status === 401) clearToken();

    // The server may answer with HTML (proxy error pages, 502s), so parsing
    // the body is best-effort and must not mask the real status.
    const payload = await res.json().catch(() => null);
    throw new ApiError(
      res.status,
      payload?.message ?? `Request failed with status ${res.status}`,
      payload?.errors,
    );
  }

  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

// ---------------------------------------------------------------------------
// Domain types — mirror the Prisma models the API returns.
// ---------------------------------------------------------------------------

export type AccountStatus = "ACTIVE" | "AT_RISK" | "BREACHED";
export type TradeDirection = "LONG" | "SHORT";
export type TradeOutcome = "WIN" | "LOSS" | "BREAK_EVEN" | "OPEN";

export interface Account {
  id: string;
  firmName: string;
  firmCode: string;
  firmColor: string;
  phase: string;
  balance: number;
  dailyLimit: number;
  totalDrawdownLimit: number;
  target: number | null;
  status: AccountStatus;
  createdAt: string;

  // Risk fields computed server-side from the account's trades, so the
  // drawdown rules live in one place instead of being re-derived in the UI.
  currentDrawdown: number;
  /** Fraction of the total drawdown allowance consumed, in [0, 1]. */
  drawdownUsage: number;
  /** Alias of `totalDrawdownLimit`, kept for the accounts table. */
  totalDrawdown: number;
  currentDailyLoss: number;
  /** Fraction of the daily loss allowance consumed, in [0, 1]. */
  dailyLossUsage: number;
}

export interface Trade {
  id: string;
  accountId: string;
  instrument: string;
  direction: TradeDirection;
  outcome: TradeOutcome;
  strategyTag: string | null;
  session: string | null;
  entryPrice: number;
  exitPrice: number | null;
  lots: number;
  pnl: number | null;
  openedAt: string;
  closedAt: string | null;
}

export type AlertType = "CRITICAL" | "WARNING" | "INFO";

export interface Alert {
  id: string;
  type: AlertType;
  title: string;
  message: string;
  createdAt: string;
}

export interface AnalyticsSummary {
  totalEquity: number;
  totalPnl: number;
  dailyPnl: number;
  totalRisk: number;
  totalRiskPct: number;
  activeAccounts: number;
  atRiskAccounts: number;
  breachedAccounts: number;
  winRate: number;
  /** `null` when there are no losing trades to divide by. */
  profitFactor: number | null;
  maxDrawdown: number;
  globalHealthScore: number;
}

export interface EquityPoint {
  date: string;
  equity: number;
}

export type NewTrade = Omit<Trade, "id" | "accountId"> & { accountId: string };
export type NewAccount = Omit<
  Account,
  | "id"
  | "status"
  | "createdAt"
  | "currentDrawdown"
  | "drawdownUsage"
  | "totalDrawdown"
  | "currentDailyLoss"
  | "dailyLossUsage"
>;

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

export const fetchAccounts = () => request<Account[]>("/accounts");
export const fetchTrades = () => request<Trade[]>("/trades");
export const fetchAlerts = () => request<Alert[]>("/alerts");
export const fetchAnalyticsSummary = () => request<AnalyticsSummary>("/analytics/summary");
export const fetchEquityCurve = () => request<EquityPoint[]>("/analytics/equity-curve");

export const createTrade = (trade: Partial<NewTrade>) =>
  request<Trade>("/trades", { method: "POST", body: trade });

export const bulkCreateTrades = (payload: { trades: Partial<NewTrade>[] }) =>
  request<{ message: string; count: number }>("/trades/bulk", { method: "POST", body: payload });

export const createAccount = (account: Partial<NewAccount>) =>
  request<Account>("/accounts", { method: "POST", body: account });
