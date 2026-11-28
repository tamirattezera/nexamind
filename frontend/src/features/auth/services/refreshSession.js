import { refreshTokenRequest } from "./refreshTokenRequest";
import {
  clearTokens,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "./tokenStorage";
import { emitAuthSessionEvent } from "./authSessionEvents";

let refreshPromise = null;

export function refreshSession() {
  if (refreshPromise) {
    return refreshPromise;
  }

  const refreshToken = getRefreshToken();

  if (!refreshToken) {
    clearTokens();
    emitAuthSessionEvent("session-expired");

    return Promise.reject(new Error("No refresh token is available."));
  }

  refreshPromise = (async () => {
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

      setAccessToken(data.access);
      setRefreshToken(data.refresh);

      return data.access;
    } catch (error) {
      if (error.response?.status === 401) {
        clearTokens();
        emitAuthSessionEvent("session-expired");
      } else {
        setAccessToken(null);
        emitAuthSessionEvent("session-unavailable");
      }

      throw error;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}
