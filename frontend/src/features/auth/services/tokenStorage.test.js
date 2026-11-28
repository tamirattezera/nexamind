import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setAccessToken,
  setRefreshToken,
} from "./tokenStorage";
import { beforeEach, describe, expect, it } from "vitest";
describe("tokenStorage", () => {
  beforeEach(() => {
    clearTokens();
    sessionStorage.clear();
  });

  it("stores and retrieves the access token in memory", () => {
    setAccessToken("test-access-token");

    expect(getAccessToken()).toBe("test-access-token");
    expect(sessionStorage.length).toBe(0);
  });

  it("stores and retrieves the refresh token in sessionStorage", () => {
    setRefreshToken("test-refresh-token");

    expect(getRefreshToken()).toBe("test-refresh-token");
    expect(sessionStorage.getItem("nexamind_refresh_token")).toBe(
      "test-refresh-token",
    );
  });

  it("clears both tokens", () => {
    setAccessToken("test-access-token");
    setRefreshToken("test-refresh-token");

    clearTokens();

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });
});
