import { useCallback, useEffect, useRef, useState } from "react";
import AuthContext from "./AuthContext";
import {
  getCurrentUser,
  login as loginRequest,
  logout as logoutRequest,
  updateCurrentUser as updateCurrentUserRequest,
} from "../services/authService";
import { subscribeToAuthSessionEvents } from "../services/authSessionEvents";
import { initializeAuthSession } from "../services/initializeAuthSession";
import {
  ensureSessionGeneration,
  getActiveSessionGeneration,
  getInFlightRefresh,
  invalidateSessionGeneration,
  isSessionGenerationActive,
  startSessionGeneration,
} from "../services/refreshSession";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "../services/tokenStorage";

const unauthenticatedSession = {
  status: "unauthenticated",
  user: null,
  error: null,
};

function toSessionState(result) {
  return {
    status: result.status,
    user: result.user ?? null,
    error: result.error ?? null,
  };
}

function AuthProvider({ children }) {
  const [session, setSession] = useState({
    status: "initializing",
    user: null,
    error: null,
  });
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const operationVersion = useRef(0);
  const logoutOperation = useRef(null);

  useEffect(() => {
    let isActive = true;
    ensureSessionGeneration();
    const currentOperation = ++operationVersion.current;

    const unsubscribe = subscribeToAuthSessionEvents((event) => {
      if (!isActive) {
        return;
      }

      operationVersion.current += 1;

      if (event === "session-expired") {
        invalidateSessionGeneration(getActiveSessionGeneration());
        setSession(unauthenticatedSession);
      }

      if (event === "session-unavailable") {
        setSession({
          status: "initialization_error",
          user: null,
          error: new Error(
            "The authentication service is temporarily unavailable.",
          ),
        });
      }
    });

    initializeAuthSession()
      .then((result) => {
        if (isActive && operationVersion.current === currentOperation) {
          setSession(toSessionState(result));
        }
      })
      .catch((error) => {
        if (isActive && operationVersion.current === currentOperation) {
          setSession({
            status: "initialization_error",
            user: null,
            error,
          });
        }
      });

    return () => {
      isActive = false;
      unsubscribe();

      if (operationVersion.current === currentOperation) {
        operationVersion.current += 1;
      }
    };
  }, []);

  const login = useCallback(async (credentials) => {
    if (session.status === "initializing") {
      throw new Error("Authentication is still initializing.");
    }

    const currentOperation = ++operationVersion.current;
    const sessionGeneration = startSessionGeneration();
    clearTokens();
    setIsAuthenticating(true);
    let tokensStored = false;

    try {
      const tokens = await loginRequest(credentials);

      if (
        operationVersion.current !== currentOperation ||
        !isSessionGenerationActive(sessionGeneration)
      ) {
        throw new Error("Login was superseded by another session action.");
      }

      if (
        typeof tokens?.access !== "string" ||
        !tokens.access.trim() ||
        typeof tokens?.refresh !== "string" ||
        !tokens.refresh.trim()
      ) {
        throw new Error("Invalid login response.");
      }

      setAccessToken(tokens.access);
      setRefreshToken(tokens.refresh);
      tokensStored = true;

      const user = await getCurrentUser();

      if (
        operationVersion.current !== currentOperation ||
        !isSessionGenerationActive(sessionGeneration)
      ) {
        throw new Error("Login was superseded by another session action.");
      }

      setSession({ status: "authenticated", user: user ?? null, error: null });

      return user;
    } catch (error) {
      if (
        tokensStored &&
        operationVersion.current === currentOperation &&
        isSessionGenerationActive(sessionGeneration)
      ) {
        clearTokens();

        if (error.response?.status === 401) {
          invalidateSessionGeneration(sessionGeneration);
          setSession(unauthenticatedSession);
        } else {
          setSession({
            status: "initialization_error",
            user: null,
            error,
          });
        }
      }

      throw error;
    } finally {
      if (operationVersion.current === currentOperation) {
        setIsAuthenticating(false);
      }
    }
  }, [session.status]);

  const logout = useCallback(() => {
    const sessionGeneration = getActiveSessionGeneration();
    const previousLogout = logoutOperation.current;

    if (
      previousLogout &&
      !previousLogout.settled &&
      (previousLogout.generation === sessionGeneration ||
        sessionGeneration === null)
    ) {
      return previousLogout.promise;
    }

    const capturedTokens = {
      access: getAccessToken(),
      refresh: getRefreshToken(),
    };
    const inFlightRefresh =
      sessionGeneration === null
        ? null
        : getInFlightRefresh(sessionGeneration);

    operationVersion.current += 1;
    invalidateSessionGeneration(sessionGeneration);
    clearTokens();
    setIsAuthenticating(false);
    setSession(unauthenticatedSession);

    const operation = {
      generation: sessionGeneration,
      promise: null,
      settled: false,
    };

    operation.promise = (async () => {
      let tokens = capturedTokens;

      if (inFlightRefresh) {
        try {
          tokens = await inFlightRefresh;
        } catch {
          tokens = capturedTokens;
        }
      }

      if (
        typeof tokens.access !== "string" ||
        !tokens.access ||
        typeof tokens.refresh !== "string" ||
        !tokens.refresh
      ) {
        return { revocationConfirmed: false };
      }

      try {
        await logoutRequest(tokens.access, tokens.refresh);
        return { revocationConfirmed: true };
      } catch {
        return { revocationConfirmed: false };
      }
    })().finally(() => {
      operation.settled = true;
    });

    logoutOperation.current = operation;
    return operation.promise;
  }, []);

  const retryInitialization = useCallback(async () => {
    const currentOperation = ++operationVersion.current;
    const sessionGeneration =
      getActiveSessionGeneration() ?? startSessionGeneration();

    setSession({
      status: "initializing",
      user: null,
      error: null,
    });

    try {
      const result = await initializeAuthSession();

      if (
        operationVersion.current === currentOperation &&
        isSessionGenerationActive(sessionGeneration)
      ) {
        setSession(toSessionState(result));
      }

      return result;
    } catch (error) {
      const result = {
        status: "initialization_error",
        user: null,
        error,
      };

      if (
        operationVersion.current === currentOperation &&
        isSessionGenerationActive(sessionGeneration)
      ) {
        setSession(result);
      }

      return result;
    }
  }, []);

  const updateUser = useCallback(async (profile) => {
    if (session.status !== "authenticated") {
      throw new Error("You must be signed in to update your profile.");
    }

    const currentOperation = operationVersion.current;
    const sessionGeneration = getActiveSessionGeneration();

    if (sessionGeneration === null || sessionGeneration === undefined) {
      throw new Error("Your session is no longer active. Please sign in again.");
    }

    const updatedUser = await updateCurrentUserRequest(profile);

    if (
      !updatedUser ||
      operationVersion.current !== currentOperation ||
      !isSessionGenerationActive(sessionGeneration)
    ) {
      throw new Error("Profile update was superseded by another session action.");
    }

    setSession((current) => {
      if (
        current.status !== "authenticated" ||
        operationVersion.current !== currentOperation ||
        !isSessionGenerationActive(sessionGeneration)
      ) {
        return current;
      }

      return { ...current, user: updatedUser };
    });

    return updatedUser;
  }, [session.status]);

  const value = {
    status: session.status,
    user: session.user,
    error: session.error,
    isAuthenticated: session.status === "authenticated",
    isAuthenticating,
    login,
    logout,
    updateUser,
    retryInitialization,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export default AuthProvider;
