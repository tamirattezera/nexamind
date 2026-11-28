import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./authService", () => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("./refreshSession", () => ({
  refreshSession: vi.fn(),
}));

import { getCurrentUser } from "./authService";
import { subscribeToAuthSessionEvents } from "./authSessionEvents";
import { refreshSession } from "./refreshSession";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "./tokenStorage";
import { initializeAuthSession } from "./initializeAuthSession";

describe("initializeAuthSession", () => {
  beforeEach(() => {
    clearTokens();
    vi.clearAllMocks();
  });

  it("returns unauthenticated when no tokens are available", async () => {
    const result = await initializeAuthSession();

    expect(result).toEqual({ status: "unauthenticated" });
    expect(refreshSession).not.toHaveBeenCalled();
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it("uses an existing access token without refreshing", async () => {
    setAccessToken("existing-access-token");
    getCurrentUser.mockResolvedValue({ id: 1, email: "user@example.com" });

    const result = await initializeAuthSession();

    expect(result).toEqual({
      status: "authenticated",
      user: { id: 1, email: "user@example.com" },
    });
    expect(refreshSession).not.toHaveBeenCalled();
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("refreshes before retrieving the current user when only a refresh token exists", async () => {
    setRefreshToken("existing-refresh-token");

    refreshSession.mockImplementation(async () => {
      setAccessToken("new-access-token");
      setRefreshToken("rotated-refresh-token");
      return "new-access-token";
    });

    getCurrentUser.mockResolvedValue({ id: 1, email: "user@example.com" });

    const result = await initializeAuthSession();

    expect(result.status).toBe("authenticated");
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBe("new-access-token");
    expect(getRefreshToken()).toBe("rotated-refresh-token");
  });

  it("returns unauthenticated when refresh is rejected with 401", async () => {
    setRefreshToken("invalid-refresh-token");

    refreshSession.mockRejectedValue({
      response: { status: 401 },
    });

    const result = await initializeAuthSession();

    expect(result).toEqual({ status: "unauthenticated" });
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it("returns initialization_error after a temporary refresh failure", async () => {
    setRefreshToken("existing-refresh-token");

    const error = { response: { status: 503 } };
    refreshSession.mockRejectedValue(error);

    const result = await initializeAuthSession();

    expect(result).toEqual({
      status: "initialization_error",
      error,
    });
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it("clears tokens and emits session-expired when the current-user request returns 401", async () => {
    setAccessToken("existing-access-token");
    setRefreshToken("existing-refresh-token");

    getCurrentUser.mockRejectedValue({
      response: { status: 401 },
    });

    const listener = vi.fn();
    const unsubscribe = subscribeToAuthSessionEvents(listener);

    const result = await initializeAuthSession();

    expect(result).toEqual({ status: "unauthenticated" });
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(listener).toHaveBeenCalledWith("session-expired");

    unsubscribe();
  });

  it("preserves tokens and emits session-unavailable after a temporary current-user failure", async () => {
    setAccessToken("existing-access-token");
    setRefreshToken("existing-refresh-token");

    const error = new Error("Network Error");
    getCurrentUser.mockRejectedValue(error);

    const listener = vi.fn();
    const unsubscribe = subscribeToAuthSessionEvents(listener);

    const result = await initializeAuthSession();

    expect(result).toEqual({
      status: "initialization_error",
      error,
    });
    expect(getAccessToken()).toBe("existing-access-token");
    expect(getRefreshToken()).toBe("existing-refresh-token");
    expect(listener).toHaveBeenCalledWith("session-unavailable");

    unsubscribe();
  });

  it("retries the current-user request without refreshing again", async () => {
    setRefreshToken("existing-refresh-token");

    refreshSession.mockImplementation(async () => {
      setAccessToken("new-access-token");
      return "new-access-token";
    });

    getCurrentUser
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValueOnce({ id: 1, email: "user@example.com" });

    const firstResult = await initializeAuthSession();

    expect(firstResult.status).toBe("initialization_error");

    const secondResult = await initializeAuthSession();

    expect(secondResult).toEqual({
      status: "authenticated",
      user: { id: 1, email: "user@example.com" },
    });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(getCurrentUser).toHaveBeenCalledTimes(2);
  });

  it("shares one initialization operation between concurrent callers", async () => {
    setAccessToken("existing-access-token");

    let resolveCurrentUser;

    getCurrentUser.mockReturnValue(
      new Promise((resolve) => {
        resolveCurrentUser = resolve;
      }),
    );

    const firstRequest = initializeAuthSession();
    const secondRequest = initializeAuthSession();

    expect(firstRequest).toBe(secondRequest);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);

    resolveCurrentUser({ id: 1, email: "user@example.com" });

    const results = await Promise.all([firstRequest, secondRequest]);

    expect(results).toEqual([
      {
        status: "authenticated",
        user: { id: 1, email: "user@example.com" },
      },
      {
        status: "authenticated",
        user: { id: 1, email: "user@example.com" },
      },
    ]);
  });
});
