import dotenv from "dotenv";

dotenv.config();

/**
 * Environment configuration, validated once at startup.
 *
 * Every environment variable is read here and nowhere else, so the set of
 * things this service needs from its host is visible in a single file.
 *
 * Missing or weak values throw immediately. An earlier version of this file
 * fell back to a hardcoded `'fallback_secret'` when `JWT_SECRET` was unset,
 * which meant a misconfigured deploy would boot happily and sign every token
 * with a value published in this repository — anyone could then mint a valid
 * admin token. Failing to start is the safer outcome.
 */

const MIN_SECRET_LENGTH = 32;

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(
      `[config] ${name} is required but was not set. See server/.env.example.`,
    );
  }
  return value;
}

function requiredSecret(name: string): string {
  const value = required(name);
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `[config] ${name} must be at least ${MIN_SECRET_LENGTH} characters. ` +
        `Generate one with: openssl rand -base64 48`,
    );
  }
  return value;
}

const nodeEnv = process.env.NODE_ENV ?? "development";

export const env = {
  nodeEnv,
  isProduction: nodeEnv === "production",
  port: Number.parseInt(process.env.PORT ?? "5000", 10),

  databaseUrl: required("DATABASE_URL"),

  jwt: {
    secret: requiredSecret("JWT_SECRET"),
    expiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  },

  /** Browser origins allowed to call this API, as an explicit allowlist. */
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
} as const;

export type Env = typeof env;
