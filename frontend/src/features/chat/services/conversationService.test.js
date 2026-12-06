import { beforeEach, describe, expect, it, vi } from "vitest";

import apiClient from "../../../services/api/apiClient";
import {
  createFirstMessage,
  deleteConversation,
  getArchivedConversations,
  getConversationMessages,
  getConversations,
  sendConversationMessage,
  updateConversation,
} from "./conversationService";

vi.mock("../../../services/api/apiClient", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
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


describe("getConversationMessages", () => {
  const conversationId = "conversation-123";

  it("fetches the first message page using the default page size", async () => {
    const messageResponse = {
      results: [
        {
          id: "message-1",
          role: "user",
          content: "Hello",
          created_at: "2026-11-29T08:00:00Z",
        },
      ],
      next: "signed-cursor",
      has_more: true,
    };

    apiClient.get.mockResolvedValue({ data: messageResponse });

    const result = await getConversationMessages(conversationId);

    expect(apiClient.get).toHaveBeenCalledWith(
      `/conversations/${conversationId}/messages/`,
      {
        params: {
          page_size: 30,
        },
        signal: undefined,
      },
    );
    expect(result).toEqual(messageResponse);
  });

  it("passes the cursor and custom page size", async () => {
    const messageResponse = {
      results: [],
      next: null,
      has_more: false,
    };

    apiClient.get.mockResolvedValue({ data: messageResponse });

    const result = await getConversationMessages(conversationId, {
      cursor: "signed-cursor",
      pageSize: 15,
    });

    expect(apiClient.get).toHaveBeenCalledWith(
      `/conversations/${conversationId}/messages/`,
      {
        params: {
          cursor: "signed-cursor",
          page_size: 15,
        },
        signal: undefined,
      },
    );
    expect(result).toEqual(messageResponse);
  });

  it("forwards an abort signal", async () => {
    const controller = new AbortController();

    apiClient.get.mockResolvedValue({
      data: { results: [], next: null, has_more: false },
    });

    await getConversationMessages(conversationId, {
      signal: controller.signal,
    });

    expect(apiClient.get).toHaveBeenCalledWith(
      `/conversations/${conversationId}/messages/`,
      {
        params: { page_size: 30 },
        signal: controller.signal,
      },
    );
  });

  it("propagates API errors to the caller", async () => {
    const apiError = new Error("Unable to load messages.");

    apiClient.get.mockRejectedValue(apiError);

    await expect(
      getConversationMessages(conversationId),
    ).rejects.toBe(apiError);
  });
});


describe("sendConversationMessage", () => {
  const conversationId = "conversation-123";
  const content = "Explain database transactions.";
  const idempotencyKey = "550e8400-e29b-41d4-a716-446655440000";

  it("posts the message with its idempotency key", async () => {
    const responseData = {
      user_message: { id: "user-1", content },
      assistant_message: { id: "assistant-1", content: "A response." },
    };

    apiClient.post.mockResolvedValue({
      data: responseData,
      status: 201,
    });

    const result = await sendConversationMessage(
      conversationId,
      content,
      idempotencyKey,
    );

    expect(apiClient.post).toHaveBeenCalledWith(
      `/conversations/${conversationId}/messages/`,
      { content },
      {
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
      },
    );

    expect(result).toEqual({
      data: responseData,
      status: 201,
    });
  });

  it.each([200, 202])(
    "preserves HTTP status %s",
    async (httpStatus) => {
      const responseData =
        httpStatus === 202
          ? { status: "processing", message: "Still processing." }
          : {
              user_message: { id: "user-1", content },
              assistant_message: {
                id: "assistant-1",
                content: "A response.",
              },
            };

      apiClient.post.mockResolvedValue({
        data: responseData,
        status: httpStatus,
      });

      const result = await sendConversationMessage(
        conversationId,
        content,
        idempotencyKey,
      );

      expect(result).toEqual({
        data: responseData,
        status: httpStatus,
      });
    },
  );

  it("propagates API errors without transforming them", async () => {
    const apiError = new Error("Generation failed.");

    apiClient.post.mockRejectedValue(apiError);

    await expect(
      sendConversationMessage(
        conversationId,
        content,
        idempotencyKey,
      ),
    ).rejects.toBe(apiError);
  });
});


describe("conversation management service", () => {
  const conversationId = "conversation-123";

  it("updates a conversation using PATCH and returns the response data", async () => {
    const updatedConversation = {
      id: conversationId,
      title: "Updated title",
    };

    apiClient.patch.mockResolvedValue({
      data: updatedConversation,
    });

    const result = await updateConversation(conversationId, {
      title: "Updated title",
    });

    expect(apiClient.patch).toHaveBeenCalledWith(
      `/conversations/${conversationId}/`,
      { title: "Updated title" },
    );
    expect(result).toEqual(updatedConversation);
  });

  it("propagates conversation update errors unchanged", async () => {
    const apiError = new Error("Unable to rename conversation.");

    apiClient.patch.mockRejectedValue(apiError);

    await expect(
      updateConversation(conversationId, { title: "Updated title" }),
    ).rejects.toBe(apiError);
  });

  it("deletes a conversation and returns the HTTP status", async () => {
    apiClient.delete.mockResolvedValue({ status: 204 });

    const result = await deleteConversation(conversationId);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/conversations/${conversationId}/`,
    );
    expect(result).toBe(204);
  });

  it("propagates conversation deletion errors unchanged", async () => {
    const apiError = new Error("Unable to delete conversation.");

    apiClient.delete.mockRejectedValue(apiError);

    await expect(
      deleteConversation(conversationId),
    ).rejects.toBe(apiError);
  });
});


describe("createFirstMessage", () => {
  const content = "Explain database transactions.";
  const idempotencyKey = "550e8400-e29b-41d4-a716-446655440000";

  it("posts the first message with its idempotency key", async () => {
    const responseData = {
      conversation: { id: "conversation-1" },
      user_message: { id: "user-1", content },
      assistant_message: { id: "assistant-1", content: "A transaction..." },
    };

    apiClient.post.mockResolvedValue({
      data: responseData,
      status: 201,
    });

    const result = await createFirstMessage(content, idempotencyKey);

    expect(apiClient.post).toHaveBeenCalledWith(
      "/conversations/first-message/",
      { content },
      {
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
      },
    );

    expect(result).toEqual({
      data: responseData,
      status: 201,
    });
  });

  it.each([200, 201, 202])(
    "preserves HTTP status %s",
    async (status) => {
      const responseData = { status: "processing" };

      apiClient.post.mockResolvedValue({
        data: responseData,
        status,
      });

      const result = await createFirstMessage(content, idempotencyKey);

      expect(result).toEqual({
        data: responseData,
        status,
      });
    },
  );

  it("propagates API errors without transforming them", async () => {
    const apiError = new Error("First-message request failed.");

    apiClient.post.mockRejectedValue(apiError);

    await expect(
      createFirstMessage(content, idempotencyKey),
    ).rejects.toBe(apiError);
  });
});


describe("getArchivedConversations", () => {
  it("fetches the first archived page using the default page size", async () => {
    const paginatedResponse = {
      count: 1,
      next: null,
      previous: null,
      results: [
        { id: "archived-1", title: "Archived conversation", is_archived: true },
      ],
    };

    apiClient.get.mockResolvedValue({ data: paginatedResponse });

    const result = await getArchivedConversations();

    expect(apiClient.get).toHaveBeenCalledWith("/conversations/archived/", {
      params: { page: 1, page_size: 20 },
    });
    expect(result).toEqual(paginatedResponse);
  });

  it("passes custom pagination parameters", async () => {
    apiClient.get.mockResolvedValue({
      data: { count: 0, next: null, previous: null, results: [] },
    });

    await getArchivedConversations({ page: 3, pageSize: 10 });

    expect(apiClient.get).toHaveBeenCalledWith("/conversations/archived/", {
      params: { page: 3, page_size: 10 },
    });
  });

  it("propagates archived-list errors unchanged", async () => {
    const apiError = new Error("Unable to load archived conversations.");
    apiClient.get.mockRejectedValue(apiError);

    await expect(getArchivedConversations()).rejects.toBe(apiError);
  });
});
