import { beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeToAuthSessionEvents } from "./authSessionEvents";
vi.mock("./refreshTokenRequest", () => ({
  refreshTokenRequest: vi.fn(),
}));

import { refreshTokenRequest } from "./refreshTokenRequest";
import { refreshSession } from "./refreshSession";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setRefreshToken,
} from "./tokenStorage";

describe("refreshSession", () => {
  beforeEach(() => {
    clearTokens();
    vi.clearAllMocks();
  });
  it("emits session-expired when the refresh token is rejected", async () => {
    setRefreshToken("invalid-refresh-token");

    refreshTokenRequest.mockRejectedValue({
      response: { status: 401 },
    });

    const listener = vi.fn();
    const unsubscribe = subscribeToAuthSessionEvents(listener);

    await expect(refreshSession()).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(listener).toHaveBeenCalledWith("session-expired");

    unsubscribe();
  });

  it("emits session-unavailable after a temporary refresh failure", async () => {
    setRefreshToken("existing-refresh-token");

    refreshTokenRequest.mockRejectedValue({
      response: { status: 503 },
    });

    const listener = vi.fn();
    const unsubscribe = subscribeToAuthSessionEvents(listener);

    await expect(refreshSession()).rejects.toMatchObject({
      response: { status: 503 },
    });

    expect(listener).toHaveBeenCalledWith("session-unavailable");

    unsubscribe();
  });
  it("preserves the refresh token after a temporary network failure", async () => {
    setRefreshToken("existing-refresh-token");

    refreshTokenRequest.mockRejectedValue(new Error("Network Error"));

    await expect(refreshSession()).rejects.toThrow("Network Error");

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBe("existing-refresh-token");
  });

  it("preserves the refresh token after a server error", async () => {
    setRefreshToken("existing-refresh-token");

    refreshTokenRequest.mockRejectedValue({
      response: { status: 503 },
    });

    await expect(refreshSession()).rejects.toMatchObject({
      response: { status: 503 },
    });

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBe("existing-refresh-token");
  });

  it("stores both tokens returned by the refresh endpoint", async () => {
    setRefreshToken("old-refresh-token");

    refreshTokenRequest.mockResolvedValue({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });

    const accessToken = await refreshSession();

    expect(accessToken).toBe("new-access-token");
    expect(getAccessToken()).toBe("new-access-token");
    expect(getRefreshToken()).toBe("new-refresh-token");
    expect(refreshTokenRequest).toHaveBeenCalledTimes(1);
    expect(refreshTokenRequest).toHaveBeenCalledWith("old-refresh-token");
  });

  it.each([
    {
      label: "empty access token",
      response: { access: "", refresh: "new-refresh-token" },
    },
    {
      label: "empty refresh token",
      response: { access: "new-access-token", refresh: "" },
    },
    {
      label: "whitespace-only token",
      response: { access: "   ", refresh: "new-refresh-token" },
    },
  ])("rejects a refresh response with $label", async ({ response }) => {
    setRefreshToken("old-refresh-token");
    refreshTokenRequest.mockResolvedValue(response);

    await expect(refreshSession()).rejects.toThrow(
      "Invalid token refresh response.",
    );

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBe("old-refresh-token");
  });

  it("shares one refresh operation between concurrent callers", async () => {
    setRefreshToken("old-refresh-token");

    let resolveRefresh;

    refreshTokenRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    const firstRequest = refreshSession();
    const secondRequest = refreshSession();

    expect(refreshTokenRequest).toHaveBeenCalledTimes(1);

    resolveRefresh({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });

    const results = await Promise.all([firstRequest, secondRequest]);

    expect(results).toEqual(["new-access-token", "new-access-token"]);
    expect(refreshTokenRequest).toHaveBeenCalledTimes(1);
  });

  it("clears tokens when the refresh token is rejected", async () => {
    setRefreshToken("invalid-refresh-token");

    refreshTokenRequest.mockRejectedValue({
      response: { status: 401 },
    });

    await expect(refreshSession()).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });
});
