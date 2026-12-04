import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getConversationMessages } from "../services/conversationService";
import useMessageHistory from "./useMessageHistory";

vi.mock("../services/conversationService", () => ({
  getConversationMessages: vi.fn(),
}));

function createMessage(id, content = id) {
  return {
    id,
    role: "user",
    content,
    created_at: "2026-11-29T08:00:00Z",
  };
}

function createDeferred() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

describe("useMessageHistory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads the initial message page", async () => {
    const deferred = createDeferred();

    getConversationMessages.mockReturnValue(deferred.promise);

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.messages).toEqual([]);

    await act(async () => {
      deferred.resolve({
        results: [createMessage("message-1")],
        next: "cursor-1",
        has_more: true,
      });
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].id).toBe("message-1");
    expect(result.current.nextCursor).toBe("cursor-1");
    expect(result.current.hasMore).toBe(true);
    expect(getConversationMessages).toHaveBeenCalledWith(
      "conversation-1",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("handles an empty conversation", async () => {
    getConversationMessages.mockResolvedValue({
      results: [],
      next: null,
      has_more: false,
    });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-empty"),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.messages).toEqual([]);
    expect(result.current.nextCursor).toBeNull();
    expect(result.current.hasMore).toBe(false);
  });

  it("prepends older messages and removes duplicate IDs", async () => {
    getConversationMessages
      .mockResolvedValueOnce({
        results: [
          createMessage("message-2"),
          createMessage("message-3"),
        ],
        next: "older-cursor",
        has_more: true,
      })
      .mockResolvedValueOnce({
        results: [
          createMessage("message-1"),
          createMessage("message-2", "Updated message"),
        ],
        next: null,
        has_more: false,
      });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });

    await act(async () => {
      await result.current.loadOlderMessages();
    });

    expect(getConversationMessages).toHaveBeenLastCalledWith(
      "conversation-1",
      expect.objectContaining({
        cursor: "older-cursor",
        signal: expect.any(AbortSignal),
      }),
    );

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-1",
      "message-2",
      "message-3",
    ]);
    expect(result.current.messages[1].content).toBe("message-2");
    expect(result.current.hasMore).toBe(false);
    expect(result.current.nextCursor).toBeNull();
  });

  it("prevents concurrent older-page requests", async () => {
    const olderPage = createDeferred();

    getConversationMessages
      .mockResolvedValueOnce({
        results: [createMessage("message-2")],
        next: "older-cursor",
        has_more: true,
      })
      .mockReturnValueOnce(olderPage.promise);

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.hasMore).toBe(true);
    });

    act(() => {
      result.current.loadOlderMessages();
      result.current.loadOlderMessages();
    });

    expect(getConversationMessages).toHaveBeenCalledTimes(2);
    expect(result.current.isLoadingOlder).toBe(true);

    await act(async () => {
      olderPage.resolve({
        results: [createMessage("message-1")],
        next: null,
        has_more: false,
      });
    });

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-1",
      "message-2",
    ]);
  });

  it("does not allow a stale conversation response to replace current history", async () => {
    const firstRequest = createDeferred();
    const secondRequest = createDeferred();

    getConversationMessages
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);

    const { result, rerender } = renderHook(
      ({ conversationId }) => useMessageHistory(conversationId),
      { initialProps: { conversationId: "conversation-1" } },
    );

    rerender({ conversationId: "conversation-2" });

    await act(async () => {
      firstRequest.resolve({
        results: [createMessage("stale-message")],
        next: null,
        has_more: false,
      });
    });

    await act(async () => {
      secondRequest.resolve({
        results: [createMessage("current-message")],
        next: null,
        has_more: false,
      });
    });

    await waitFor(() => {
      expect(result.current.messages.map((message) => message.id)).toEqual([
        "current-message",
      ]);
    });
  });

  it("aborts outstanding requests when the conversation changes", async () => {
    const firstRequest = createDeferred();

    getConversationMessages
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValueOnce({
        results: [createMessage("message-2")],
        next: null,
        has_more: false,
      });

    const { result, rerender } = renderHook(
      ({ conversationId }) => useMessageHistory(conversationId),
      { initialProps: { conversationId: "conversation-1" } },
    );

    const firstSignal = getConversationMessages.mock.calls[0][1].signal;

    rerender({ conversationId: "conversation-2" });

    expect(firstSignal.aborted).toBe(true);

    await waitFor(() => {
      expect(result.current.messages.map((message) => message.id)).toEqual([
        "message-2",
      ]);
    });
  });

  it("retries a failed initial history request", async () => {
    const initialError = new Error("Unable to load history.");

    getConversationMessages
      .mockRejectedValueOnce(initialError)
      .mockResolvedValueOnce({
        results: [createMessage("message-1")],
        next: null,
        has_more: false,
      });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.error).toBe(initialError);
    });

    await act(async () => {
      await result.current.retry();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-1",
    ]);
  });

  it("preserves existing messages when loading an older page fails", async () => {
    const olderError = new Error("Unable to load older messages.");

    getConversationMessages
      .mockResolvedValueOnce({
        results: [createMessage("message-2")],
        next: "older-cursor",
        has_more: true,
      })
      .mockRejectedValueOnce(olderError);

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    await act(async () => {
      await result.current.loadOlderMessages();
    });

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-2",
    ]);
    expect(result.current.olderError).toBe(olderError);
    expect(result.current.isLoadingOlder).toBe(false);
    expect(result.current.hasMore).toBe(true);
  });

  it("retries a failed older-page request using the same cursor", async () => {
    const olderError = new Error("Temporary pagination failure.");

    getConversationMessages
      .mockResolvedValueOnce({
        results: [createMessage("message-2")],
        next: "older-cursor",
        has_more: true,
      })
      .mockRejectedValueOnce(olderError)
      .mockResolvedValueOnce({
        results: [createMessage("message-1")],
        next: null,
        has_more: false,
      });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.hasMore).toBe(true);
    });

    await act(async () => {
      await result.current.loadOlderMessages();
    });

    expect(result.current.olderError).toBe(olderError);
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-2",
    ]);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.isLoadingOlder).toBe(false);

    await act(async () => {
      await result.current.loadOlderMessages();
    });

    expect(getConversationMessages.mock.calls[1][1].cursor).toBe(
      "older-cursor",
    );
    expect(getConversationMessages.mock.calls[2][1].cursor).toBe(
      "older-cursor",
    );
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-1",
      "message-2",
    ]);
    expect(result.current.olderError).toBeNull();
    expect(result.current.hasMore).toBe(false);
  });

  it("advances the cursor after an empty older page", async () => {
    getConversationMessages
      .mockResolvedValueOnce({
        results: [createMessage("message-3")],
        next: "cursor-1",
        has_more: true,
      })
      .mockResolvedValueOnce({
        results: [],
        next: "cursor-2",
        has_more: true,
      })
      .mockResolvedValueOnce({
        results: [createMessage("message-1"), createMessage("message-2")],
        next: null,
        has_more: false,
      });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.hasMore).toBe(true);
    });

    await act(async () => {
      await result.current.loadOlderMessages();
    });

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-3",
    ]);
    expect(result.current.nextCursor).toBe("cursor-2");
    expect(result.current.hasMore).toBe(true);

    await act(async () => {
      await result.current.loadOlderMessages();
    });

    expect(getConversationMessages.mock.calls[1][1].cursor).toBe("cursor-1");
    expect(getConversationMessages.mock.calls[2][1].cursor).toBe("cursor-2");
    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-1",
      "message-2",
      "message-3",
    ]);
    expect(result.current.nextCursor).toBeNull();
    expect(result.current.hasMore).toBe(false);
  });

  it("appends new messages in the order supplied", async () => {
    getConversationMessages.mockResolvedValue({
      results: [createMessage("message-1")],
      next: "cursor-1",
      has_more: true,
    });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const userMessage = {
      ...createMessage("message-2"),
      role: "user",
    };
    const assistantMessage = {
      ...createMessage("message-3"),
      role: "assistant",
    };

    act(() => {
      result.current.appendMessages([userMessage, assistantMessage]);
    });

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "message-1",
      "message-2",
      "message-3",
    ]);
    expect(result.current.messages.slice(-2)).toEqual([
      userMessage,
      assistantMessage,
    ]);
  });

  it("does not replace existing messages or append duplicate IDs", async () => {
    getConversationMessages.mockResolvedValue({
      results: [createMessage("message-1", "Original content")],
      next: null,
      has_more: false,
    });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    act(() => {
      result.current.appendMessages([
        createMessage("message-1", "Replacement content"),
        createMessage("message-2"),
        createMessage("message-2", "Duplicate new message"),
      ]);
    });

    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0].content).toBe("Original content");
    expect(result.current.messages[1].content).toBe("message-2");
  });

  it("preserves pagination state when appending messages", async () => {
    getConversationMessages.mockResolvedValue({
      results: [createMessage("message-1")],
      next: "cursor-1",
      has_more: true,
    });

    const { result } = renderHook(() =>
      useMessageHistory("conversation-1"),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    act(() => {
      result.current.appendMessages([createMessage("message-2")]);
    });

    expect(result.current.nextCursor).toBe("cursor-1");
    expect(result.current.hasMore).toBe(true);
  });

  it("ignores an append callback retained from an inactive conversation", async () => {
    getConversationMessages
      .mockResolvedValueOnce({
        results: [createMessage("conversation-1-message")],
        next: null,
        has_more: false,
      })
      .mockResolvedValueOnce({
        results: [createMessage("conversation-2-message")],
        next: null,
        has_more: false,
      });

    const { result, rerender } = renderHook(
      ({ conversationId }) => useMessageHistory(conversationId),
      { initialProps: { conversationId: "conversation-1" } },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const staleAppend = result.current.appendMessages;

    rerender({ conversationId: "conversation-2" });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.messages.map((message) => message.id)).toEqual([
        "conversation-2-message",
      ]);
    });

    act(() => {
      staleAppend([createMessage("stale-submission-message")]);
    });

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "conversation-2-message",
    ]);
  });

});
