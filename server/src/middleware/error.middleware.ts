import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";

/** 404 handler — runs when no route matched. */
export function notFound(req: Request, res: Response): void {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
}

/**
 * Terminal error handler.
 *
 * Logs the full error server-side but only returns a generic message in
 * production, so stack traces and driver-level details (which can leak table
 * and column names) never reach the client.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  console.error("[error]", err);

  if (res.headersSent) return;

  res.status(500).json({
    message: "Internal server error",
    ...(env.isProduction ? {} : { detail: err instanceof Error ? err.message : String(err) }),
  });
}
