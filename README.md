# PropTrade Tracker

A trading journal built for the constraint that actually ends prop-firm careers:
not picking bad trades, but breaching a drawdown rule you weren't watching.

Funded traders run several evaluation accounts at once — FTMO, Topstep, Apex — and
each one carries its own daily-loss and total-drawdown limits. Miss one and the
account is gone, regardless of how the others are doing. PropTrade Tracker imports
trades, evaluates every account against both rules continuously, and surfaces the
account closest to failing.

**Stack:** React 18 · TypeScript · Vite · TanStack Query · Tailwind + shadcn/ui ·
Express · Prisma · PostgreSQL · Docker

---

## Contents

- [What it does](#what-it-does)
- [Architecture](#architecture)
- [The domain layer](#the-domain-layer)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [API reference](#api-reference)
- [Data model](#data-model)
- [Testing](#testing)
- [Security](#security)
- [Deployment](#deployment)
- [Roadmap](#roadmap)

---

## What it does

- **Multi-account risk tracking.** Every account is scored against its total-drawdown
  and daily-loss allowance on each read; status is the worse of the two.
- **Breach alerts.** Crossing 70% or 90% of the drawdown allowance raises an alert,
  deduplicated to at most one per account per threshold per day.
- **Trade journal.** Log trades by hand or bulk-import a broker CSV; the importer
  tolerates the column-naming differences between brokers (`profit` / `pnl` / `net`).
- **Performance analytics.** Equity curve, win rate, profit factor, max drawdown,
  and per-instrument and per-session breakdowns.

## Architecture

```
├── src/                        React client (Vite)
│   ├── pages/                  Route-level screens
│   ├── components/ui/          shadcn/ui primitives
│   ├── context/AuthContext     Session state
│   └── lib/api.ts              Typed API client — single fetch wrapper
│
└── server/                     Express API
    ├── src/domain/risk.ts      Pure prop-firm risk rules  ← business logic
    ├── src/controllers/        HTTP handlers (load rows, delegate, shape response)
    ├── src/routes/             Route tables
    ├── src/middleware/         Auth, role checks, error handling
    ├── src/config/env.ts       Validated environment — read nowhere else
    ├── src/lib/tokens.ts       JWT sign/verify
    └── prisma/schema.prisma    Data model
```

The rule that keeps this maintainable: **controllers never do arithmetic.** They
load rows, call `domain/risk.ts`, and shape a response. Every drawdown threshold,
win-rate definition and health score lives in one pure module that needs no
database to test — which is why the risk rules have 34 tests and the controllers
need none.

The client mirrors it. Every request goes through one `request()` wrapper in
`lib/api.ts`, so authentication, JSON encoding, 401 handling and error shaping are
defined once instead of repeated across 8 endpoints.

### The domain layer

`server/src/domain/risk.ts` is the part worth reading. Prop-firm rules are subtle:

- **Two independent limits.** An account can be comfortable on total drawdown and
  still fail on today's loss. `assessAccount` evaluates both and reports the worse.
- **Only realised losses count.** Open positions don't consume drawdown, so a trade
  with `pnl === null` is excluded rather than treated as zero.
- **Max drawdown is peak-to-trough, not final loss.** An account that ran +2,000 then
  −3,000 then +2,000 ends up profitable but had a 3,000 drawdown — which is the number
  the firm measures.
- **Profit factor can legitimately be `Infinity`** when there are wins and no losses.
  It is returned as `null` over the wire so the UI renders "no losses yet" rather
  than `Infinity`.

## Getting started

**Prerequisites:** Node 20+, and either Docker or a local PostgreSQL 16.

```bash
git clone https://github.com/toutoumerch-lab/proptrade-tracker.git
cd proptrade-tracker

# 1. Database + API via Docker
docker compose up -d

# 2. Apply the schema
cd server && npm install && npx prisma migrate dev && cd ..

# 3. Client
npm install
cp .env.example .env
npm run dev            # http://localhost:5173
```

Running the API outside Docker instead:

```bash
cd server
cp .env.example .env   # then fill in DATABASE_URL and JWT_SECRET
npm install
npm run dev            # http://localhost:5000
```

## Environment variables

**`server/.env`**

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | yes | — | PostgreSQL connection string used by Prisma |
| `JWT_SECRET` | yes | — | Signing key for access tokens. **Minimum 32 characters** — the server refuses to start otherwise. Generate with `openssl rand -base64 48` |
| `JWT_EXPIRES_IN` | no | `7d` | Access-token lifetime |
| `CORS_ORIGINS` | no | `http://localhost:5173` | Comma-separated allowlist of browser origins |
| `PORT` | no | `5000` | HTTP port |
| `NODE_ENV` | no | `development` | `production` suppresses error detail in responses |

**`.env`** (client)

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_API_URL` | no | `http://localhost:5000/api` | Base URL of the API, including `/api` |

## API reference

All routes are prefixed `/api`. Everything except `/auth/register`, `/auth/login`
and `/health` requires `Authorization: Bearer <token>`.

### Auth

| Method | Path | Body | Response |
|---|---|---|---|
| `POST` | `/auth/register` | `{ name, email, password }` | `201` user + `token` |
| `POST` | `/auth/login` | `{ email, password }` | `200` user + `token` |
| `GET` | `/auth/me` | — | `200` current user |
| `PUT` | `/auth/profile` | `{ name }` | `200` updated user |

Passwords must be at least 8 characters. Rate limited to 20 requests per 15 minutes
per IP.

### Accounts

| Method | Path | Description |
|---|---|---|
| `GET` | `/accounts` | Accounts enriched with `status`, `currentDrawdown`, `drawdownUsage`, `currentDailyLoss`, `dailyLossUsage` |
| `POST` | `/accounts` | Create an account |
| `GET` | `/accounts/stats` | Aggregate balance and count |

### Trades

| Method | Path | Description |
|---|---|---|
| `GET` | `/trades?accountId=` | Trades, newest first, optionally filtered |
| `POST` | `/trades` | Log a single trade |
| `POST` | `/trades/bulk` | Import many; returns `{ count }`. Rejects the whole batch if any `accountId` isn't yours |

### Analytics

| Method | Path | Description |
|---|---|---|
| `GET` | `/analytics/summary` | Portfolio totals, win rate, profit factor, max drawdown, health score |
| `GET` | `/analytics/equity-curve` | `[{ date, equity }]`, anchored at the opening balance |

**Example**

```bash
TOKEN=$(curl -s -X POST localhost:5000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"your-password"}' | jq -r .token)

curl -s localhost:5000/api/analytics/summary -H "Authorization: Bearer $TOKEN"
```

```json
{
  "totalEquity": 150000,
  "totalPnl": 8420.5,
  "dailyPnl": -310,
  "winRate": 0.6134,
  "profitFactor": 1.87,
  "maxDrawdown": 4120,
  "activeAccounts": 2,
  "atRiskAccounts": 1,
  "breachedAccounts": 0,
  "globalHealthScore": 72
}
```

Errors are uniform: `4xx`/`5xx` return `{ message }`, and validation failures add
`{ errors: { field: "reason" } }`. The client raises a typed `ApiError` carrying
both.

## Data model

```
User ──< Account ──< Trade
  └──< Alert
```

| Model | Notes |
|---|---|
| `User` | `email` unique; `passwordHash` never leaves the server |
| `Account` | One prop-firm evaluation or funded account. Holds `balance`, `dailyLimit`, `totalDrawdownLimit`, `target` |
| `Trade` | `pnl` and `closedAt` are null while open — this is what separates realised from unrealised P&L |
| `Alert` | Drawdown warnings, deduplicated per day |

Every account and trade query is scoped by `userId` at the database level rather
than filtered after the fact.

## Testing

```bash
npm test                 # client — API client behaviour (8 tests)
cd server && npm test    # server — risk rules and JWT handling (39 tests)
```

47 tests, no database required. They cover the two things that would actually hurt:

- **Risk arithmetic** — drawdown thresholds, the daily-loss rule breaching
  independently of total drawdown, peak-to-trough max drawdown, profit factor
  with no losing trades, scratch trades not counting as wins.
- **Token handling** — forged signatures, tampered payloads (including a
  `USER → ADMIN` escalation attempt), expired tokens, and well-signed tokens
  missing required claims.

## Security

- **No hardcoded secret fallbacks.** `JWT_SECRET` is required and must be ≥32
  characters; the process exits on startup otherwise. It previously fell back to a
  literal `'fallback_secret'`, so a deploy that forgot the variable would have
  signed every token with a value published in this repository.
- **bcrypt at cost 12** for password hashing.
- **Constant-ish-time login.** A missing account is compared against a dummy hash so
  response timing doesn't reveal which emails are registered.
- **Ownership enforced in the query.** Bulk import looks up accounts filtered by
  `userId` rather than fetching by id and checking afterwards.
- **CORS allowlist** rather than reflecting any origin.
- **Rate limiting** — 20 requests / 15 min on auth routes, 300 on the rest.
- **helmet** for security headers; **100 KB** JSON body cap.
- **Errors don't leak internals** — stack traces and driver messages are logged
  server-side and withheld from responses in production.
- Containers run as a non-root user.

**Known limitation:** tokens are stored in `localStorage`, which is readable by any
XSS on the origin. Moving to `httpOnly` cookies with CSRF protection is on the
roadmap.

## Deployment

```bash
docker compose up --build      # API + PostgreSQL
```

The API image is a three-stage build (build → production deps → runtime) so the
final layer carries no compiler or dev dependencies, runs as an unprivileged user,
and declares a `HEALTHCHECK` against `/api/health`.

The client is a static Vite bundle — deploy `dist/` to any static host with
`VITE_API_URL` pointed at the API.

CI runs on every push and pull request: lint, typecheck, tests and a production
build for the client; typecheck and tests for the server.

## Roadmap

- `httpOnly` cookie sessions with CSRF tokens, replacing `localStorage`
- Per-firm rule presets (FTMO, Topstep, Apex) instead of hand-entered limits
- Trailing drawdown, which several firms use and which moves the peak as equity rises
- Integration tests against a throwaway PostgreSQL container in CI
- Route-level code splitting — the main bundle is over 500 KB
