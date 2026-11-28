import { getCurrentUser } from "./authService";
import { emitAuthSessionEvent } from "./authSessionEvents";
import { refreshSession } from "./refreshSession";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
} from "./tokenStorage";

let initializationPromise = null;

async function initialize() {
  if (!getAccessToken()) {
    if (!getRefreshToken()) {
      return { status: "unauthenticated" };
    }

    try {
      await refreshSession();
    } catch (error) {
      if (error.response?.status === 401) {
        return { status: "unauthenticated" };
      }

      return {
        status: "initialization_error",
        error,
      };
    }
  }

  try {
    const user = await getCurrentUser();

    return {
      status: "authenticated",
      user,
    };
  } catch (error) {
    if (error.response?.status === 401) {
      clearTokens();
      emitAuthSessionEvent("session-expired");

      return { status: "unauthenticated" };
    }

    emitAuthSessionEvent("session-unavailable");

    return {
      status: "initialization_error",
      error,
    };
  }
}

export function initializeAuthSession() {
  if (initializationPromise) {
    return initializationPromise;
  }

  initializationPromise = initialize().finally(() => {
    initializationPromise = null;
  });

  return initializationPromise;
}
