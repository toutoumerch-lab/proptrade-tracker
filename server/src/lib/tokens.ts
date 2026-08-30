import jwt from "jsonwebtoken";
import type { SignOptions } from "jsonwebtoken";
import { env } from "../config/env";

/** Claims we put in an access token. Kept small — it travels on every request. */
export interface TokenClaims {
  id: string;
  role: string;
}

export function signAccessToken(claims: TokenClaims): string {
  return jwt.sign(claims, env.jwt.secret, {
    expiresIn: env.jwt.expiresIn,
  } as SignOptions);
}

/** Throws if the token is missing, malformed, expired or signed with another key. */
export function verifyAccessToken(token: string): TokenClaims {
  const decoded = jwt.verify(token, env.jwt.secret);
  if (typeof decoded === "string" || !decoded.id || !decoded.role) {
    throw new Error("Malformed token payload");
  }
  return { id: String(decoded.id), role: String(decoded.role) };
}
