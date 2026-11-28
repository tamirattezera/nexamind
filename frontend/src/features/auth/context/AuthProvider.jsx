import { useCallback, useEffect, useRef, useState } from "react";
import AuthContext from "./AuthContext";
import { login as loginRequest } from "../services/authService";
import { subscribeToAuthSessionEvents } from "../services/authSessionEvents";
import { initializeAuthSession } from "../services/initializeAuthSession";
import {
  clearTokens,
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

  useEffect(() => {
    let isActive = true;
    const currentOperation = ++operationVersion.current;

    const unsubscribe = subscribeToAuthSessionEvents((event) => {
      if (!isActive) {
        return;
      }

      operationVersion.current += 1;

      if (event === "session-expired") {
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
    setIsAuthenticating(true);

    try {
      const tokens = await loginRequest(credentials);

      if (operationVersion.current !== currentOperation) {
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

      const result = await initializeAuthSession();

      if (operationVersion.current !== currentOperation) {
        throw new Error("Login was superseded by another session action.");
      }

      setSession(toSessionState(result));

      if (result.status !== "authenticated") {
        throw (
          result.error ??
          new Error("Unable to establish an authenticated session.")
        );
      }

      return result.user;
    } finally {
      if (operationVersion.current === currentOperation) {
        setIsAuthenticating(false);
      }
    }
  }, [session.status]);

  const logout = useCallback(() => {
    operationVersion.current += 1;
    clearTokens();
    setIsAuthenticating(false);
    setSession(unauthenticatedSession);
  }, []);

  const retryInitialization = useCallback(async () => {
    const currentOperation = ++operationVersion.current;

    setSession({
      status: "initializing",
      user: null,
      error: null,
    });

    try {
      const result = await initializeAuthSession();

      if (operationVersion.current === currentOperation) {
        setSession(toSessionState(result));
      }

      return result;
    } catch (error) {
      const result = {
        status: "initialization_error",
        user: null,
        error,
      };

      if (operationVersion.current === currentOperation) {
        setSession(result);
      }

      return result;
    }
  }, []);

  const value = {
    status: session.status,
    user: session.user,
    error: session.error,
    isAuthenticated: session.status === "authenticated",
    isAuthenticating,
    login,
    logout,
    retryInitialization,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export default AuthProvider;
