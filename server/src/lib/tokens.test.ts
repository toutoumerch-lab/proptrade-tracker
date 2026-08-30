import { describe, it, expect, beforeAll } from "vitest";
import jwt from "jsonwebtoken";

// The config module validates on import, so the environment has to be in
// place before `tokens.ts` (and transitively `config/env.ts`) is loaded.
const TEST_SECRET = "test-secret-that-is-definitely-long-enough-32+";

beforeAll(() => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  process.env.JWT_SECRET = TEST_SECRET;
  process.env.JWT_EXPIRES_IN = "1h";
});

describe("access tokens", () => {
  it("round-trips the claims it was given", async () => {
    const { signAccessToken, verifyAccessToken } = await import("./tokens");

    const token = signAccessToken({ id: "user_123", role: "USER" });

    expect(verifyAccessToken(token)).toEqual({ id: "user_123", role: "USER" });
  });

  it("rejects a token signed with a different secret", async () => {
    const { verifyAccessToken } = await import("./tokens");

    const forged = jwt.sign({ id: "user_123", role: "ADMIN" }, "some-other-secret");

    expect(() => verifyAccessToken(forged)).toThrow();
  });

  it("rejects a token whose payload has been tampered with", async () => {
    const { signAccessToken, verifyAccessToken } = await import("./tokens");

    const token = signAccessToken({ id: "user_123", role: "USER" });
    const [header, , signature] = token.split(".");
    const escalated = Buffer.from(JSON.stringify({ id: "user_123", role: "ADMIN" }))
      .toString("base64url");

    expect(() => verifyAccessToken(`${header}.${escalated}.${signature}`)).toThrow();
  });

  it("rejects an expired token", async () => {
    const { verifyAccessToken } = await import("./tokens");

    const expired = jwt.sign({ id: "user_123", role: "USER" }, TEST_SECRET, {
      expiresIn: "-1s",
    });

    expect(() => verifyAccessToken(expired)).toThrow();
  });

  it("rejects a well-signed token that is missing required claims", async () => {
    const { verifyAccessToken } = await import("./tokens");

    const claimless = jwt.sign({ sub: "user_123" }, TEST_SECRET);

    expect(() => verifyAccessToken(claimless)).toThrow("Malformed token payload");
  });
});
