let accessToken = null;

const REFRESH_TOKEN_KEY = "nexamind_refresh_token";

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(token) {
  accessToken = token;
}

export function getRefreshToken() {
  return sessionStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setRefreshToken(token) {
  sessionStorage.setItem(REFRESH_TOKEN_KEY, token);
}

export function clearTokens() {
  accessToken = null;
  sessionStorage.removeItem(REFRESH_TOKEN_KEY);
}
