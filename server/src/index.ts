import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";

import { env } from "./config/env";
import { notFound, errorHandler } from "./middleware/error.middleware";
import authRoutes from "./routes/auth.routes";
import accountsRoutes from "./routes/accounts.routes";
import tradesRoutes from "./routes/trades.routes";
import analyticsRoutes from "./routes/analytics.routes";
import alertsRoutes from "./routes/alerts.routes";

const app = express();

app.use(helmet());

// Explicit origin allowlist. `cors()` with no options reflects any origin,
// which would let any site on the internet call this API with the user's
// credentials attached.
app.use(
  cors({
    origin: env.corsOrigins,
    credentials: true,
  }),
);

app.use(express.json({ limit: "100kb" }));

// Credential endpoints are the ones worth brute-forcing, so they get a much
// tighter budget than the rest of the API.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts, please try again later" },
});
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authLimiter, authRoutes);
app.use("/api/accounts", apiLimiter, accountsRoutes);
app.use("/api/trades", apiLimiter, tradesRoutes);
app.use("/api/analytics", apiLimiter, analyticsRoutes);
app.use("/api/alerts", apiLimiter, alertsRoutes);

app.use(notFound);
app.use(errorHandler);

// Guard so the test suite can import the app without binding a port.
if (process.env.NODE_ENV !== "test") {
  app.listen(env.port, () => {
    console.log(`[server] listening on port ${env.port} (${env.nodeEnv})`);
  });
}

export { app };
