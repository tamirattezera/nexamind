import { beforeEach, describe, expect, it, vi } from "vitest";

import apiClient from "../../../services/api/apiClient";
import { getConversations } from "./conversationService";

vi.mock("../../../services/api/apiClient", () => ({
  default: {
    get: vi.fn(),
  },
}));

describe("conversationService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches the first page using the default page size", async () => {
    const paginatedResponse = {
      count: 2,
      next: null,
      previous: null,
      results: [
        { id: "conversation-1", title: "First conversation" },
        { id: "conversation-2", title: "Second conversation" },
      ],
    };

    apiClient.get.mockResolvedValue({
      data: paginatedResponse,
    });

    const result = await getConversations();

    expect(apiClient.get).toHaveBeenCalledWith("/conversations/", {
      params: {
        page: 1,
        page_size: 20,
      },
    });

    expect(result).toEqual(paginatedResponse);
  });

  it("passes custom pagination parameters", async () => {
    const paginatedResponse = {
      count: 45,
      next: "http://localhost:8000/api/v1/conversations/?page=3",
      previous: "http://localhost:8000/api/v1/conversations/?page=1",
      results: [],
    };

    apiClient.get.mockResolvedValue({
      data: paginatedResponse,
    });

    const result = await getConversations({
      page: 2,
      pageSize: 25,
    });

    expect(apiClient.get).toHaveBeenCalledWith("/conversations/", {
      params: {
        page: 2,
        page_size: 25,
      },
    });

    expect(result).toEqual(paginatedResponse);
  });

  it("propagates API errors to the caller", async () => {
    const apiError = new Error("Unable to load conversations.");

    apiClient.get.mockRejectedValue(apiError);

    await expect(getConversations()).rejects.toBe(apiError);
  });
});
