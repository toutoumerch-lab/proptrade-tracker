import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ApiError, fetchAccounts, createTrade, getToken, setToken, clearToken } from "./api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("api client", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("attaches the bearer token when one is stored", async () => {
    setToken("token-abc");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    await fetchAccounts();

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe("Bearer token-abc");
  });

  it("omits the Authorization header when signed out", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    await fetchAccounts();

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("throws an ApiError carrying the status and server message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ message: "Validation failed" }, 422)),
    );

    await expect(createTrade({})).rejects.toMatchObject({
      name: "ApiError",
      status: 422,
      message: "Validation failed",
    });
  });

  it("surfaces per-field validation errors from the server", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ message: "Validation failed", errors: { lots: "Required" } }, 422),
      ),
    );

    await expect(createTrade({})).rejects.toMatchObject({
      fieldErrors: { lots: "Required" },
    });
  });

  it("clears the stored token on 401 so the UI stops retrying a dead session", async () => {
    setToken("expired-token");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ message: "nope" }, 401)));

    await expect(fetchAccounts()).rejects.toBeInstanceOf(ApiError);
    expect(getToken()).toBeNull();
  });

  it("keeps the token on other error statuses", async () => {
    setToken("still-good");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ message: "boom" }, 500)));

    await expect(fetchAccounts()).rejects.toBeInstanceOf(ApiError);
    expect(getToken()).toBe("still-good");
  });

  it("still throws with a useful status when the error body is not JSON", async () => {
    // Proxies and load balancers answer with HTML error pages, which must not
    // blow up the client with a JSON parse error.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("<html>502 Bad Gateway</html>", { status: 502 })),
    );

    await expect(fetchAccounts()).rejects.toMatchObject({
      status: 502,
      message: "Request failed with status 502",
    });
  });

  it("clearToken removes the stored credential", () => {
    setToken("x");
    clearToken();
    expect(getToken()).toBeNull();
  });
});
