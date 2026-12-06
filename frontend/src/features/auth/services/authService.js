import apiClient from "../../../services/api/apiClient";
import { refreshTokenRequest } from "./refreshTokenRequest";
import {
  getActiveSessionGeneration,
  isSessionGenerationActive,
} from "./refreshSession";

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
  const generation = getActiveSessionGeneration();

  try {
    const response = await apiClient.get("/auth/me/", {
      skipAuthRetry: true,
    });

    return response.data;
  } catch (error) {
    if (
      generation !== null &&
      generation !== undefined &&
      !isSessionGenerationActive(generation)
    ) {
      return null;
    }

    throw error;
  }
}

export async function updateCurrentUser(profile) {
  const generation = getActiveSessionGeneration();

  try {
    const response = await apiClient.patch("/auth/me/", profile, {
      skipAuthRetry: true,
    });

    if (
      generation !== null &&
      generation !== undefined &&
      !isSessionGenerationActive(generation)
    ) {
      return null;
    }

    return response.data;
  } catch (error) {
    if (
      generation !== null &&
      generation !== undefined &&
      !isSessionGenerationActive(generation)
    ) {
      return null;
    }

    throw error;
  }
}

export async function logout(accessToken, refreshToken) {
  await apiClient.post(
    "/auth/logout/",
    { refresh: refreshToken },
    {
      skipAuthRefresh: true,
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
}
