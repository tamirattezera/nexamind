import { beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeToAuthSessionEvents } from "./authSessionEvents";
vi.mock("./refreshTokenRequest", () => ({
  refreshTokenRequest: vi.fn(),
}));

import { refreshTokenRequest } from "./refreshTokenRequest";
import {
  getInFlightRefresh,
  invalidateSessionGeneration,
  refreshSession,
  startSessionGeneration,
} from "./refreshSession";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "./tokenStorage";

describe("refreshSession", () => {
  beforeEach(() => {
    invalidateSessionGeneration();
    clearTokens();
    vi.clearAllMocks();
  });

  function startSession(refreshToken = "existing-refresh-token") {
    const generation = startSessionGeneration();
    setRefreshToken(refreshToken);
    return generation;
  }

  it("emits session-expired when the refresh token is rejected", async () => {
    startSession("invalid-refresh-token");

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
    startSession();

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
    startSession();

    refreshTokenRequest.mockRejectedValue(new Error("Network Error"));

    await expect(refreshSession()).rejects.toThrow("Network Error");

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBe("existing-refresh-token");
  });

  it("preserves the refresh token after a server error", async () => {
    startSession();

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
    startSession("old-refresh-token");

    refreshTokenRequest.mockResolvedValue({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });

    const tokens = await refreshSession();

    expect(tokens).toEqual({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });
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
    startSession("old-refresh-token");
    refreshTokenRequest.mockResolvedValue(response);

    await expect(refreshSession()).rejects.toThrow(
      "Invalid token refresh response.",
    );

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBe("old-refresh-token");
  });

  it("shares one refresh operation between concurrent callers", async () => {
    const generation = startSession("old-refresh-token");

    let resolveRefresh;

    refreshTokenRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    const firstRequest = refreshSession(generation);
    const secondRequest = refreshSession(generation);

    expect(refreshTokenRequest).toHaveBeenCalledTimes(1);
    expect(getInFlightRefresh(generation)).toBe(firstRequest);

    resolveRefresh({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });

    const results = await Promise.all([firstRequest, secondRequest]);

    expect(results).toEqual([
      { access: "new-access-token", refresh: "new-refresh-token" },
      { access: "new-access-token", refresh: "new-refresh-token" },
    ]);
    expect(refreshTokenRequest).toHaveBeenCalledTimes(1);
  });

  it("clears tokens when the refresh token is rejected", async () => {
    startSession("invalid-refresh-token");

    refreshTokenRequest.mockRejectedValue({
      response: { status: 401 },
    });

    await expect(refreshSession()).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("does not store a stale refresh result over a newer session", async () => {
    const oldGeneration = startSession("old-refresh-token");
    let resolveRefresh;

    refreshTokenRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    const oldRefresh = refreshSession(oldGeneration);
    invalidateSessionGeneration(oldGeneration);
    startSession("new-refresh-token");
    setAccessToken("new-access-token");

    resolveRefresh({
      access: "rotated-old-access-token",
      refresh: "rotated-old-refresh-token",
    });

    await expect(oldRefresh).resolves.toEqual({
      access: "rotated-old-access-token",
      refresh: "rotated-old-refresh-token",
    });

    expect(getAccessToken()).toBe("new-access-token");
    expect(getRefreshToken()).toBe("new-refresh-token");
  });

  it("does not emit stale refresh failure events or clear a newer session", async () => {
    const oldGeneration = startSession("old-refresh-token");
    let rejectRefresh;
    const listener = vi.fn();
    const unsubscribe = subscribeToAuthSessionEvents(listener);

    refreshTokenRequest.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          rejectRefresh = reject;
        }),
    );

    const oldRefresh = refreshSession(oldGeneration);
    invalidateSessionGeneration(oldGeneration);
    startSession("new-refresh-token");
    setAccessToken("new-access-token");

    rejectRefresh({ response: { status: 401 } });

    await expect(oldRefresh).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(listener).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe("new-access-token");
    expect(getRefreshToken()).toBe("new-refresh-token");
    unsubscribe();
  });

  it("does not start a refresh for an inactive generation", async () => {
    const generation = startSession("old-refresh-token");
    invalidateSessionGeneration(generation);

    await expect(refreshSession(generation)).rejects.toThrow(
      "Authentication session is no longer active.",
    );

    expect(refreshTokenRequest).not.toHaveBeenCalled();
  });
});
