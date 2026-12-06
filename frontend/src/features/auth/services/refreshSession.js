import { refreshTokenRequest } from "./refreshTokenRequest";
import {
  clearTokens,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "./tokenStorage";
import { emitAuthSessionEvent } from "./authSessionEvents";

let generationCounter = 0;
let activeSessionGeneration = null;
const refreshOperations = new Map();

export function startSessionGeneration() {
  generationCounter += 1;
  activeSessionGeneration = generationCounter;
  return activeSessionGeneration;
}

export function ensureSessionGeneration() {
  return activeSessionGeneration ?? startSessionGeneration();
}

export function getActiveSessionGeneration() {
  return activeSessionGeneration;
}

export function isSessionGenerationActive(generation) {
  return (
    generation !== null &&
    generation !== undefined &&
    activeSessionGeneration === generation
  );
}

export function invalidateSessionGeneration(generation = activeSessionGeneration) {
  if (!isSessionGenerationActive(generation)) {
    return false;
  }

  activeSessionGeneration = null;
  generationCounter += 1;
  return true;
}

export function getInFlightRefresh(generation) {
  return refreshOperations.get(generation) ?? null;
}

export function refreshSession(generation = activeSessionGeneration) {
  if (!isSessionGenerationActive(generation)) {
    return Promise.reject(new Error("Authentication session is no longer active."));
  }

  const existingOperation = refreshOperations.get(generation);
  if (existingOperation) {
    return existingOperation;
  }

  const refreshToken = getRefreshToken();

  if (!refreshToken) {
    if (isSessionGenerationActive(generation)) {
      clearTokens();
      invalidateSessionGeneration(generation);
      emitAuthSessionEvent("session-expired");
    }

    return Promise.reject(new Error("No refresh token is available."));
  }

  let operation;
  operation = (async () => {
    try {
      const data = await refreshTokenRequest(refreshToken);

      if (
        typeof data.access !== "string" ||
        !data.access.trim() ||
        typeof data.refresh !== "string" ||
        !data.refresh.trim()
      ) {
        throw new Error("Invalid token refresh response.");
      }

      if (isSessionGenerationActive(generation)) {
        setAccessToken(data.access);
        setRefreshToken(data.refresh);
      }

      return {
        access: data.access,
        refresh: data.refresh,
      };
    } catch (error) {
      if (isSessionGenerationActive(generation)) {
        if (error.response?.status === 401) {
          clearTokens();
          invalidateSessionGeneration(generation);
          emitAuthSessionEvent("session-expired");
        } else {
          setAccessToken(null);
          emitAuthSessionEvent("session-unavailable");
        }
      }

      throw error;
    }
  })().finally(() => {
    if (refreshOperations.get(generation) === operation) {
      refreshOperations.delete(generation);
    }
  });

  refreshOperations.set(generation, operation);
  return operation;
}
