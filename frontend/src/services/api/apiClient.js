import axios from "axios";
import { API_BASE_URL } from "../../config/env";
import {
  getActiveSessionGeneration,
  isSessionGenerationActive,
  refreshSession,
} from "../../features/auth/services/refreshSession";
import { getAccessToken } from "../../features/auth/services/tokenStorage";

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

apiClient.interceptors.request.use((config) => {
  if (config.skipAuthRefresh) {
    return config;
  }

  const generation =
    config._authSessionGeneration ?? getActiveSessionGeneration();

  if (generation === null || generation === undefined) {
    return config;
  }

  if (!isSessionGenerationActive(generation)) {
    return Promise.reject(new Error("Authentication session is no longer active."));
  }

  config._authSessionGeneration = generation;
  const accessToken = getAccessToken();

  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }

  return config;
});

apiClient.interceptors.response.use(
  (response) => {
    const generation = response.config?._authSessionGeneration;

    if (
      generation !== undefined &&
      !isSessionGenerationActive(generation)
    ) {
      return Promise.reject(
        new Error("Authentication session is no longer active."),
      );
    }

    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    if (
      error.response?.status === 401 &&
      originalRequest?._authSessionGeneration !== undefined &&
      !isSessionGenerationActive(originalRequest._authSessionGeneration)
    ) {
      return Promise.reject(error);
    }

    if (
      error.response?.status !== 401 ||
      !originalRequest ||
      originalRequest._retry ||
      originalRequest.skipAuthRefresh ||
      originalRequest.skipAuthRetry
    ) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      const tokens = await refreshSession(
        originalRequest._authSessionGeneration,
      );

      if (
        !isSessionGenerationActive(originalRequest._authSessionGeneration)
      ) {
        return Promise.reject(error);
      }

      originalRequest.headers.Authorization = `Bearer ${tokens.access}`;

      return apiClient(originalRequest);
    } catch {
      return Promise.reject(error);
    }
  },
);

export default apiClient;
