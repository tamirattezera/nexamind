import apiClient from "../../../services/api/apiClient";
import { refreshTokenRequest } from "./refreshTokenRequest";

export async function register(credentials) {
  const response = await apiClient.post("/auth/register/", credentials, {
    skipAuthRefresh: true,
  });

  return response.data;
}

export async function login(credentials) {
  const response = await apiClient.post("/auth/login/", credentials, {
    skipAuthRefresh: true,
  });

  return response.data;
}

export async function refresh(refreshToken) {
  return refreshTokenRequest(refreshToken);
}

export async function getCurrentUser() {
  const response = await apiClient.get("/auth/me/", {
    skipAuthRetry: true,
  });

  return response.data;
}
