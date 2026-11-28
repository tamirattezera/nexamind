import { beforeEach, describe, expect, it, vi } from "vitest";

import apiClient from "./apiClient";
import { refreshSession } from "../../features/auth/services/refreshSession";
import {
  clearTokens,
  setAccessToken,
} from "../../features/auth/services/tokenStorage";

vi.mock("../../features/auth/services/refreshSession", () => ({
  refreshSession: vi.fn(),
}));

describe("apiClient request interceptor", () => {
  beforeEach(() => {
    clearTokens();
  });

  it("attaches the access token to protected requests", async () => {
    setAccessToken("test-access-token");

    let capturedConfig;

    await apiClient.get("/test/", {
      adapter: async (config) => {
        capturedConfig = config;

        return {
          data: { success: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    });

    expect(capturedConfig.headers.Authorization).toBe(
      "Bearer test-access-token",
    );
  });

  it("does not attach the access token when skipAuthRefresh is enabled", async () => {
    setAccessToken("test-access-token");

    let capturedConfig;

    await apiClient.post("/auth/login/", {}, {
      skipAuthRefresh: true,
      adapter: async (config) => {
        capturedConfig = config;

        return {
          data: { success: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    });

    expect(capturedConfig.headers.Authorization).toBeUndefined();
  });

  it("attaches the access token but does not refresh when skipAuthRetry is enabled", async () => {
    setAccessToken("existing-access-token");

    let capturedConfig;

    await expect(
      apiClient.get("/auth/me/", {
        skipAuthRetry: true,
        adapter: async (config) => {
          capturedConfig = config;

          const response = {
            data: { detail: "Unauthorized." },
            status: 401,
            statusText: "Unauthorized",
            headers: {},
            config,
          };

          return Promise.reject({ config, response });
        },
      }),
    ).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(capturedConfig.headers.Authorization).toBe(
      "Bearer existing-access-token",
    );
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("refreshes the session and retries a request after a 401", async () => {
    setAccessToken("old-access-token");

    refreshSession.mockImplementation(() => {
      setAccessToken("new-access-token");
      return Promise.resolve("new-access-token");
    });

    let requestCount = 0;
    const authorizationHeaders = [];

    const response = await apiClient.get("/protected/", {
      adapter: async (config) => {
        requestCount += 1;
        authorizationHeaders.push(config.headers.Authorization);

        if (requestCount === 1) {
          const response = {
            data: { detail: "Authentication credentials were not provided." },
            status: 401,
            statusText: "Unauthorized",
            headers: {},
            config,
          };

          return Promise.reject({
            config,
            response,
          });
        }

        return {
          data: { success: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      },
    });

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(requestCount).toBe(2);
    expect(authorizationHeaders).toEqual([
      "Bearer old-access-token",
      "Bearer new-access-token",
    ]);
    expect(response.data).toEqual({ success: true });
  });


  it("does not refresh again when the retried request also returns 401", async () => {
    setAccessToken("old-access-token");

    refreshSession.mockImplementation(() => {
      setAccessToken("new-access-token");
      return Promise.resolve("new-access-token");
    });

    let requestCount = 0;

    await expect(apiClient.get("/protected/", {
      adapter: async (config) => {
        requestCount += 1;

        const response = {
          data: { detail: "Unauthorized" },
          status: 401,
          statusText: "Unauthorized",
          headers: {},
          config,
        };

        return Promise.reject({ config, response });
      },
    })).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(requestCount).toBe(2);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it("does not refresh when a skipAuthRefresh request returns 401", async () => {
    setAccessToken("existing-access-token");

    const response = {
      data: { detail: "Invalid credentials." },
      status: 401,
      statusText: "Unauthorized",
      headers: {},
    };

    await expect(
      apiClient.post("/auth/login/", {}, {
        skipAuthRefresh: true,
        adapter: async (config) => {
          return Promise.reject({
            config,
            response: { ...response, config },
          });
        },
      }),
    ).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("rejects the original request error when session refresh fails", async () => {
    setAccessToken("old-access-token");

    const originalResponse = {
      data: { detail: "Original request unauthorized." },
      status: 401,
      statusText: "Unauthorized",
      headers: {},
    };

    const refreshError = new Error("Refresh service unavailable.");

    refreshSession.mockRejectedValue(refreshError);

    await expect(
      apiClient.get("/protected/", {
        adapter: async (config) => {
          return Promise.reject({
            config,
            response: { ...originalResponse, config },
          });
        },
      }),
    ).rejects.toMatchObject({
      response: {
        status: 401,
        data: { detail: "Original request unauthorized." },
      },
    });

    expect(refreshSession).toHaveBeenCalledTimes(1);
  });




  it("retries concurrent protected requests after a shared refresh", async () => {
    setAccessToken("old-access-token");

    let resolveRefresh;

    const sharedRefreshPromise = new Promise((resolve) => {
      resolveRefresh = () => {
        setAccessToken("new-access-token");
        resolve("new-access-token");
      };
    });

    refreshSession.mockReturnValue(sharedRefreshPromise);

    const requestAttempts = new Map();

    const makeRequest = (requestPath) =>
      apiClient.get(requestPath, {
        adapter: async (config) => {
          const attempt = (requestAttempts.get(requestPath) || 0) + 1;
          requestAttempts.set(requestPath, attempt);

          if (attempt === 1) {
            const response = {
              data: { detail: "Unauthorized." },
              status: 401,
              statusText: "Unauthorized",
              headers: {},
              config,
            };

            return Promise.reject({ config, response });
          }

          return {
            data: { path: requestPath, success: true },
            status: 200,
            statusText: "OK",
            headers: {},
            config,
          };
        },
      });

    const requests = [
      makeRequest("/protected/one/"),
      makeRequest("/protected/two/"),
      makeRequest("/protected/three/"),
    ];

    await vi.waitFor(() => {
      expect(refreshSession).toHaveBeenCalledTimes(3);
    });

    resolveRefresh();

    const responses = await Promise.all(requests);

    expect(responses.map((response) => response.data.path)).toEqual([
      "/protected/one/",
      "/protected/two/",
      "/protected/three/",
    ]);

    expect([...requestAttempts.values()]).toEqual([2, 2, 2]);
    expect(refreshSession).toHaveBeenCalledTimes(3);
  });
});
