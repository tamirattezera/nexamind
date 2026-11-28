import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/authService", () => ({
  login: vi.fn(),
}));

vi.mock("../services/initializeAuthSession", () => ({
  initializeAuthSession: vi.fn(),
}));

import AuthProvider from "./AuthProvider";
import useAuth from "../hooks/useAuth";
import { login } from "../services/authService";
import { initializeAuthSession } from "../services/initializeAuthSession";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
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
  } = useAuth();

  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="user">{user?.email ?? "no user"}</p>
      <p data-testid="authenticating">
        {String(isAuthenticating)}
      </p>
      <button onClick={() => logout()}>Log out</button>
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
    clearTokens();
    sessionStorage.clear();
    vi.clearAllMocks();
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
});
