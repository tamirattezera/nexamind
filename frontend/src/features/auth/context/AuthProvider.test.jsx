import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/authService", () => ({
  getCurrentUser: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  updateCurrentUser: vi.fn(),
}));

vi.mock("../services/initializeAuthSession", () => ({
  initializeAuthSession: vi.fn(),
}));

vi.mock("../services/refreshTokenRequest", () => ({
  refreshTokenRequest: vi.fn(),
}));

import AuthProvider from "./AuthProvider";
import useAuth from "../hooks/useAuth";
import {
  getCurrentUser,
  login,
  logout as logoutRequest,
  updateCurrentUser,
} from "../services/authService";
import { initializeAuthSession } from "../services/initializeAuthSession";
import {
  getActiveSessionGeneration,
  getInFlightRefresh,
  invalidateSessionGeneration,
  refreshSession,
} from "../services/refreshSession";
import { refreshTokenRequest } from "../services/refreshTokenRequest";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "../services/tokenStorage";

function createDeferred() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function AuthConsumer() {
  const {
    status,
    user,
    isAuthenticating,
    login: loginUser,
    logout,
    updateUser,
  } = useAuth();
  const [logoutResult, setLogoutResult] = useState("not-finished");
  const [profileResult, setProfileResult] = useState("not-finished");

  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="user">{user?.email ?? "no user"}</p>
      <p data-testid="first-name">{user?.first_name ?? "no first name"}</p>
      <p data-testid="profile-result">{profileResult}</p>
      <p data-testid="authenticating">
        {String(isAuthenticating)}
      </p>
      <p data-testid="logout-result">{logoutResult}</p>
      <button
        onClick={() => {
          logout().then((result) => {
            setLogoutResult(String(result.revocationConfirmed));
          });
        }}
      >
        Log out
      </button>
      <button
        onClick={() => {
          logout();
          logout();
        }}
      >
        Log out twice
      </button>
      <button
        onClick={() => {
          loginUser({
            email: "user@example.com",
            password: "correct-password",
          }).catch(() => {});
        }}
      >
        Log in
      </button>
      <button
        onClick={() => {
          updateUser({ first_name: "Updated" })
            .then(() => setProfileResult("success"))
            .catch((error) => setProfileResult(error.message));
        }}
      >
        Update profile
      </button>
    </div>
  );
}

function renderAuthProvider() {
  return render(
    <AuthProvider>
      <AuthConsumer />
    </AuthProvider>,
  );
}

describe("AuthProvider", () => {
  beforeEach(() => {
    invalidateSessionGeneration();
    clearTokens();
    sessionStorage.clear();
    vi.resetAllMocks();
    initializeAuthSession.mockResolvedValue({ status: "unauthenticated" });
    getCurrentUser.mockResolvedValue({
      id: 1,
      email: "user@example.com",
    });
    logoutRequest.mockResolvedValue(undefined);
  });

  it("does not restore an authenticated session when startup initialization resolves after logout", async () => {
    const initialization = createDeferred();

    initializeAuthSession.mockReturnValue(initialization.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    expect(screen.getByTestId("status").textContent).toBe(
      "unauthenticated",
    );

    await act(async () => {
      initialization.resolve({
        status: "authenticated",
        user: { id: 1, email: "user@example.com" },
      });

      await initialization.promise;
    });

    expect(screen.getByTestId("status").textContent).toBe(
      "unauthenticated",
    );
    expect(screen.getByTestId("user").textContent).toBe("no user");
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("does not store login tokens when logout happens before the login response resolves", async () => {
    const loginRequest = createDeferred();

    initializeAuthSession.mockResolvedValue({
      status: "unauthenticated",
    });
    login.mockReturnValue(loginRequest.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe(
        "unauthenticated",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => {
      expect(login).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("authenticating").textContent).toBe(
        "true",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    await act(async () => {
      loginRequest.resolve({
        access: "late-access-token",
        refresh: "late-refresh-token",
      });

      await loginRequest.promise;
    });

    await waitFor(() => {
      expect(screen.getByTestId("authenticating").textContent).toBe(
        "false",
      );
    });

    expect(screen.getByTestId("status").textContent).toBe(
      "unauthenticated",
    );
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(initializeAuthSession).toHaveBeenCalledTimes(1);
  });

  it("clears local tokens immediately and reports a network failure as unconfirmed", async () => {
    const logoutRequestDeferred = createDeferred();
    setAccessToken("captured-access-token");
    setRefreshToken("captured-refresh-token");
    logoutRequest.mockReturnValue(logoutRequestDeferred.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    expect(screen.getByTestId("status").textContent).toBe("unauthenticated");
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(logoutRequest).toHaveBeenCalledWith(
      "captured-access-token",
      "captured-refresh-token",
    );
    expect(screen.getByTestId("logout-result").textContent).toBe(
      "not-finished",
    );

    await act(async () => {
      logoutRequestDeferred.reject(new Error("Network Error"));
      await logoutRequestDeferred.promise.catch(() => {});
    });

    await waitFor(() => {
      expect(screen.getByTestId("logout-result").textContent).toBe("false");
    });
    expect(screen.getByTestId("status").textContent).toBe("unauthenticated");
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("uses a successful in-flight refresh pair without storing it after logout", async () => {
    const refreshRequest = createDeferred();
    const logoutRequestDeferred = createDeferred();
    setAccessToken("original-access-token");
    setRefreshToken("original-refresh-token");
    refreshTokenRequest.mockReturnValue(refreshRequest.promise);
    logoutRequest.mockReturnValue(logoutRequestDeferred.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    const refreshGeneration = getActiveSessionGeneration();
    const refreshOperation = refreshSession(refreshGeneration);

    expect(getInFlightRefresh(refreshGeneration)).toBe(refreshOperation);

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(refreshTokenRequest).toHaveBeenCalledTimes(1);

    await act(async () => {
      refreshRequest.resolve({
        access: "rotated-access-token",
        refresh: "rotated-refresh-token",
      });
      await refreshOperation;
    });

    await waitFor(() => {
      expect(logoutRequest).toHaveBeenCalledWith(
        "rotated-access-token",
        "rotated-refresh-token",
      );
    });
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();

    await act(async () => {
      logoutRequestDeferred.resolve();
      await logoutRequestDeferred.promise;
    });

    await waitFor(() => {
      expect(screen.getByTestId("logout-result").textContent).toBe("true");
    });
  });

  it("uses the originally captured tokens when an in-flight refresh fails", async () => {
    const refreshRequest = createDeferred();
    setAccessToken("original-access-token");
    setRefreshToken("original-refresh-token");
    refreshTokenRequest.mockReturnValue(refreshRequest.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    const refreshOperation = refreshSession(getActiveSessionGeneration());
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    await act(async () => {
      refreshRequest.reject(new Error("Refresh unavailable"));
      await refreshOperation.catch(() => {});
    });

    await waitFor(() => {
      expect(logoutRequest).toHaveBeenCalledWith(
        "original-access-token",
        "original-refresh-token",
      );
    });
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("does not initiate refresh when logout has no refresh already in flight", async () => {
    setAccessToken("captured-access-token");
    setRefreshToken("captured-refresh-token");

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    expect(refreshTokenRequest).not.toHaveBeenCalled();
    expect(logoutRequest).toHaveBeenCalledWith(
      "captured-access-token",
      "captured-refresh-token",
    );
  });

  it("deduplicates repeated logout actions for the same session", async () => {
    const logoutRequestDeferred = createDeferred();
    setAccessToken("captured-access-token");
    setRefreshToken("captured-refresh-token");
    logoutRequest.mockReturnValue(logoutRequestDeferred.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out twice" }));

    expect(logoutRequest).toHaveBeenCalledTimes(1);

    await act(async () => {
      logoutRequestDeferred.resolve();
      await logoutRequestDeferred.promise;
    });
  });

  it("does not let an old refresh or logout completion overwrite a new login", async () => {
    const refreshRequest = createDeferred();
    const logoutRequestDeferred = createDeferred();
    setAccessToken("old-access-token");
    setRefreshToken("old-refresh-token");
    refreshTokenRequest.mockReturnValue(refreshRequest.promise);
    logoutRequest.mockReturnValue(logoutRequestDeferred.promise);
    login.mockResolvedValue({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });
    getCurrentUser.mockResolvedValue({
      id: 2,
      email: "new@example.com",
    });

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    const oldRefresh = refreshSession(getActiveSessionGeneration());
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("authenticated");
      expect(getAccessToken()).toBe("new-access-token");
      expect(getRefreshToken()).toBe("new-refresh-token");
    });

    await act(async () => {
      refreshRequest.resolve({
        access: "rotated-old-access-token",
        refresh: "rotated-old-refresh-token",
      });
      await oldRefresh;
    });

    await waitFor(() => {
      expect(logoutRequest).toHaveBeenCalledWith(
        "rotated-old-access-token",
        "rotated-old-refresh-token",
      );
    });

    await act(async () => {
      logoutRequestDeferred.reject(new Error("Late logout failure"));
      await logoutRequestDeferred.promise.catch(() => {});
    });

    expect(screen.getByTestId("status").textContent).toBe("authenticated");
    expect(screen.getByTestId("user").textContent).toBe("new@example.com");
    expect(getAccessToken()).toBe("new-access-token");
    expect(getRefreshToken()).toBe("new-refresh-token");
  });

  it.each([
    ["network failure", new Error("Network Error")],
    ["expired access token", { response: { status: 401 } }],
  ])("keeps local logout when endpoint returns %s", async (_label, error) => {
    setAccessToken("captured-access-token");
    setRefreshToken("captured-refresh-token");
    logoutRequest.mockRejectedValue(error);

    renderAuthProvider();

    await waitFor(() => {
      expect(initializeAuthSession).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    await waitFor(() => {
      expect(screen.getByTestId("logout-result").textContent).toBe("false");
    });

    expect(screen.getByTestId("status").textContent).toBe("unauthenticated");
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(refreshTokenRequest).not.toHaveBeenCalled();
  });

  it("updates the active user after a successful profile request", async () => {
    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
        first_name: "Before",
      },
    });
    updateCurrentUser.mockResolvedValue({
      id: 1,
      email: "user@example.com",
      first_name: "Updated",
      last_name: "User",
    });

    renderAuthProvider();

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("authenticated");
    });

    fireEvent.click(screen.getByRole("button", { name: "Update profile" }));

    await waitFor(() => {
      expect(updateCurrentUser).toHaveBeenCalledWith({
        first_name: "Updated",
      });
      expect(screen.getByTestId("first-name").textContent).toBe("Updated");
      expect(screen.getByTestId("profile-result").textContent).toBe("success");
    });
  });

  it("preserves the active user when the profile request fails", async () => {
    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
        first_name: "Before",
      },
    });
    updateCurrentUser.mockRejectedValue(
      new Error("Profile service unavailable"),
    );

    renderAuthProvider();

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("authenticated");
    });

    fireEvent.click(screen.getByRole("button", { name: "Update profile" }));

    await waitFor(() => {
      expect(screen.getByTestId("profile-result").textContent).toBe(
        "Profile service unavailable",
      );
    });

    expect(screen.getByTestId("user").textContent).toBe("user@example.com");
    expect(screen.getByTestId("first-name").textContent).toBe("Before");
    expect(screen.getByTestId("status").textContent).toBe("authenticated");
  });

  it("does not apply a profile response that resolves after logout", async () => {
    const profileRequest = createDeferred();

    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
        first_name: "Before",
      },
    });
    updateCurrentUser.mockReturnValue(profileRequest.promise);

    renderAuthProvider();

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("authenticated");
    });

    fireEvent.click(screen.getByRole("button", { name: "Update profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    await act(async () => {
      profileRequest.resolve({
        id: 1,
        email: "user@example.com",
        first_name: "Stale update",
      });
      await profileRequest.promise;
    });

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("unauthenticated");
      expect(screen.getByTestId("profile-result").textContent).toBe(
        "Profile update was superseded by another session action.",
      );
    });

    expect(screen.getByTestId("user").textContent).toBe("no user");
    expect(screen.getByTestId("first-name").textContent).toBe("no first name");
  });

  it("does not let an old profile response overwrite a newly logged-in account", async () => {
    const profileRequest = createDeferred();

    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "old@example.com",
        first_name: "Old",
      },
    });
    updateCurrentUser.mockReturnValue(profileRequest.promise);
    login.mockResolvedValue({
      access: "new-access-token",
      refresh: "new-refresh-token",
    });
    getCurrentUser.mockResolvedValue({
      id: 2,
      email: "new@example.com",
      first_name: "New",
    });

    renderAuthProvider();

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("authenticated");
    });

    fireEvent.click(screen.getByRole("button", { name: "Update profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => {
      expect(screen.getByTestId("user").textContent).toBe("new@example.com");
      expect(screen.getByTestId("first-name").textContent).toBe("New");
    });

    await act(async () => {
      profileRequest.resolve({
        id: 1,
        email: "old@example.com",
        first_name: "Stale update",
      });
      await profileRequest.promise;
    });

    await waitFor(() => {
      expect(screen.getByTestId("profile-result").textContent).toBe(
        "Profile update was superseded by another session action.",
      );
    });

    expect(screen.getByTestId("status").textContent).toBe("authenticated");
    expect(screen.getByTestId("user").textContent).toBe("new@example.com");
    expect(screen.getByTestId("first-name").textContent).toBe("New");
    expect(getAccessToken()).toBe("new-access-token");
    expect(getRefreshToken()).toBe("new-refresh-token");
  });

});
