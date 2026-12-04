import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendConversationMessage } from "../services/conversationService";
import useMessageSubmission from "./useMessageSubmission";

vi.mock("../services/conversationService", () => ({
  sendConversationMessage: vi.fn(),
}));

function createDeferred() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function createSuccessResponse(status = 201) {
  return {
    status,
    data: {
      user_message: {
        id: "user-1",
        role: "user",
        content: "Explain database transactions.",
      },
      assistant_message: {
        id: "assistant-1",
        role: "assistant",
        content: "A database transaction is...",
      },
    },
  };
}

describe("useMessageSubmission", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.spyOn(globalThis.crypto, "randomUUID")
      .mockReturnValue("550e8400-e29b-41d4-a716-446655440000");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts in the idle state", () => {
    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    expect(result.current.status).toBe("idle");
    expect(result.current.error).toBeNull();
    expect(result.current.result).toBeNull();
    expect(result.current.hasPendingSubmission).toBe(false);
  });

  it.each([200, 201])(
    "handles completed HTTP response %s",
    async (status) => {
      const response = createSuccessResponse(status);

      sendConversationMessage.mockResolvedValue(response);

      const { result } = renderHook(() =>
        useMessageSubmission("conversation-1"),
      );

      await act(async () => {
        await result.current.submitMessage(
          "  Explain database transactions.  ",
        );
      });

      expect(sendConversationMessage).toHaveBeenCalledWith(
        "conversation-1",
        "Explain database transactions.",
        "550e8400-e29b-41d4-a716-446655440000",
      );

      expect(result.current.status).toBe("success");
      expect(result.current.result).toEqual(response.data);
      expect(result.current.error).toBeNull();
      expect(result.current.hasPendingSubmission).toBe(false);
    },
  );

  it("preserves a pending submission when the server returns 202", async () => {
    sendConversationMessage.mockResolvedValue({
      status: 202,
      data: {
        status: "processing",
        message: "Still processing.",
      },
    });

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    expect(result.current.status).toBe("processing");
    expect(result.current.hasPendingSubmission).toBe(true);
    expect(result.current.result.status).toBe("processing");
  });

  it("retries processing submissions with the same content and key", async () => {
    sendConversationMessage
      .mockResolvedValueOnce({
        status: 202,
        data: { status: "processing" },
      })
      .mockResolvedValueOnce(createSuccessResponse(200));

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    await act(async () => {
      await result.current.retrySubmission();
    });

    expect(sendConversationMessage).toHaveBeenCalledTimes(2);

    expect(sendConversationMessage).toHaveBeenNthCalledWith(
      1,
      "conversation-1",
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );

    expect(sendConversationMessage).toHaveBeenNthCalledWith(
      2,
      "conversation-1",
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );

    expect(result.current.status).toBe("success");
    expect(result.current.hasPendingSubmission).toBe(false);
  });

  it("retains the original submission after an API failure", async () => {
    const apiError = new Error("Generation failed.");

    sendConversationMessage
      .mockRejectedValueOnce(apiError)
      .mockResolvedValueOnce(createSuccessResponse());

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe(apiError);
    expect(result.current.hasPendingSubmission).toBe(true);

    await act(async () => {
      await result.current.retrySubmission();
    });

    expect(sendConversationMessage).toHaveBeenCalledTimes(2);
    expect(sendConversationMessage).toHaveBeenLastCalledWith(
      "conversation-1",
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );

    expect(result.current.status).toBe("success");
    expect(result.current.hasPendingSubmission).toBe(false);
  });

  it("prevents duplicate concurrent submissions", async () => {
    const deferred = createDeferred();

    sendConversationMessage.mockReturnValue(deferred.promise);

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    let firstSubmission;
    let secondSubmission;

    act(() => {
      firstSubmission = result.current.submitMessage("First message.");
      secondSubmission = result.current.submitMessage("Second message.");
    });

    expect(sendConversationMessage).toHaveBeenCalledTimes(1);
    expect(sendConversationMessage).toHaveBeenCalledWith(
      "conversation-1",
      "First message.",
      "550e8400-e29b-41d4-a716-446655440000",
    );

    await act(async () => {
      deferred.resolve(createSuccessResponse());
      await firstSubmission;
      await secondSubmission;
    });

    expect(result.current.status).toBe("success");
  });

  it("ignores a stale response after switching conversations", async () => {
    const firstRequest = createDeferred();
    const secondRequest = createDeferred();

    sendConversationMessage
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);

    const { result, rerender } = renderHook(
      ({ conversationId }) => useMessageSubmission(conversationId),
      { initialProps: { conversationId: "conversation-1" } },
    );

    let firstSubmission;

    act(() => {
      firstSubmission = result.current.submitMessage("First conversation.");
    });

    rerender({ conversationId: "conversation-2" });

    await waitFor(() => {
      expect(result.current.status).toBe("idle");
    });

    expect(result.current.hasPendingSubmission).toBe(false);

    let secondSubmission;

    act(() => {
      secondSubmission = result.current.submitMessage(
        "Second conversation.",
      );
    });

    await act(async () => {
      firstRequest.resolve(createSuccessResponse());
      await firstSubmission;
    });

    expect(result.current.status).toBe("submitting");
    expect(result.current.result).toBeNull();

    await act(async () => {
      secondRequest.resolve(createSuccessResponse());
      await secondSubmission;
    });

    expect(result.current.status).toBe("success");
    expect(sendConversationMessage).toHaveBeenCalledTimes(2);
  });

  it("allows a new conversation to submit while an old request is unresolved", async () => {
    const firstRequest = createDeferred();

    sendConversationMessage
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValueOnce(createSuccessResponse());

    const { result, rerender } = renderHook(
      ({ conversationId }) => useMessageSubmission(conversationId),
      { initialProps: { conversationId: "conversation-1" } },
    );

    act(() => {
      result.current.submitMessage("Old conversation.");
    });

    rerender({ conversationId: "conversation-2" });

    await act(async () => {
      await result.current.submitMessage("New conversation.");
    });

    expect(sendConversationMessage).toHaveBeenCalledTimes(2);
    expect(sendConversationMessage).toHaveBeenLastCalledWith(
      "conversation-2",
      "New conversation.",
      "550e8400-e29b-41d4-a716-446655440000",
    );

    expect(result.current.status).toBe("success");
  });

  it("allows a new submission to replace a failed pending submission", async () => {
    sendConversationMessage
      .mockRejectedValueOnce(new Error("Temporary failure."))
      .mockResolvedValueOnce(createSuccessResponse());

    vi.spyOn(globalThis.crypto, "randomUUID")
      .mockReturnValueOnce("550e8400-e29b-41d4-a716-446655440001")
      .mockReturnValueOnce("550e8400-e29b-41d4-a716-446655440002");

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    await act(async () => {
      await result.current.submitMessage("First message.");
    });

    await act(async () => {
      await result.current.submitMessage("Replacement message.");
    });

    expect(sendConversationMessage).toHaveBeenLastCalledWith(
      "conversation-1",
      "Replacement message.",
      "550e8400-e29b-41d4-a716-446655440002",
    );

    expect(result.current.status).toBe("success");
  });

  it("reset clears the pending submission and invalidates its response", async () => {
    const deferred = createDeferred();

    sendConversationMessage.mockReturnValue(deferred.promise);

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    let submissionPromise;

    act(() => {
      submissionPromise = result.current.submitMessage("Pending message.");
    });

    act(() => {
      result.current.reset();
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.hasPendingSubmission).toBe(false);

    await act(async () => {
      deferred.resolve(createSuccessResponse());
      await submissionPromise;
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.result).toBeNull();
  });

  it("treats an unexpected HTTP status as a retryable error", async () => {
    sendConversationMessage
      .mockResolvedValueOnce({
        status: 204,
        data: null,
      })
      .mockResolvedValueOnce(createSuccessResponse(200));

    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error.message).toBe(
      "Unexpected message submission status: 204",
    );
    expect(result.current.hasPendingSubmission).toBe(true);

    await act(async () => {
      await result.current.retrySubmission();
    });

    expect(sendConversationMessage).toHaveBeenCalledTimes(2);
    expect(sendConversationMessage).toHaveBeenNthCalledWith(
      1,
      "conversation-1",
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );
    expect(sendConversationMessage).toHaveBeenNthCalledWith(
      2,
      "conversation-1",
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );
    expect(result.current.status).toBe("success");
    expect(result.current.hasPendingSubmission).toBe(false);
  });

  it("does not submit empty content", async () => {
    const { result } = renderHook(() =>
      useMessageSubmission("conversation-1"),
    );

    await act(async () => {
      await result.current.submitMessage("   ");
    });

    expect(sendConversationMessage).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });
});
