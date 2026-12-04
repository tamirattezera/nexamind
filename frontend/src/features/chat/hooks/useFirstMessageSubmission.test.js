import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFirstMessage } from "../services/conversationService";
import useFirstMessageSubmission from "./useFirstMessageSubmission";

vi.mock("../services/conversationService", () => ({
  createFirstMessage: vi.fn(),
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
      conversation: { id: "conversation-1" },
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

describe("useFirstMessageSubmission", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.spyOn(globalThis.crypto, "randomUUID")
      .mockReturnValue("550e8400-e29b-41d4-a716-446655440000");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts in the idle state", () => {
    const { result } = renderHook(() => useFirstMessageSubmission());

    expect(result.current.status).toBe("idle");
    expect(result.current.error).toBeNull();
    expect(result.current.result).toBeNull();
    expect(result.current.hasPendingSubmission).toBe(false);
  });

  it.each([200, 201])(
    "handles completed HTTP response %s",
    async (status) => {
      const response = createSuccessResponse(status);
      createFirstMessage.mockResolvedValue(response);

      const { result } = renderHook(() => useFirstMessageSubmission());

      await act(async () => {
        await result.current.submitMessage(
          "  Explain database transactions.  ",
        );
      });

      expect(createFirstMessage).toHaveBeenCalledWith(
        "Explain database transactions.",
        "550e8400-e29b-41d4-a716-446655440000",
      );
      expect(result.current.status).toBe("success");
      expect(result.current.result).toEqual(response.data);
      expect(result.current.hasPendingSubmission).toBe(false);
    },
  );

  it("preserves the pending operation when the server returns 202", async () => {
    createFirstMessage.mockResolvedValue({
      status: 202,
      data: { status: "processing" },
    });

    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    expect(result.current.status).toBe("processing");
    expect(result.current.hasPendingSubmission).toBe(true);
  });

  it("retries processing with the same content and idempotency key", async () => {
    createFirstMessage
      .mockResolvedValueOnce({
        status: 202,
        data: { status: "processing" },
      })
      .mockResolvedValueOnce(createSuccessResponse(200));

    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    await act(async () => {
      await result.current.retrySubmission();
    });

    expect(createFirstMessage).toHaveBeenCalledTimes(2);
    expect(createFirstMessage).toHaveBeenNthCalledWith(
      1,
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );
    expect(createFirstMessage).toHaveBeenNthCalledWith(
      2,
      "Explain transactions.",
      "550e8400-e29b-41d4-a716-446655440000",
    );
    expect(result.current.status).toBe("success");
    expect(result.current.hasPendingSubmission).toBe(false);
  });

  it("retains the original operation after an API failure", async () => {
    const apiError = new Error("Generation failed.");

    createFirstMessage
      .mockRejectedValueOnce(apiError)
      .mockResolvedValueOnce(createSuccessResponse());

    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe(apiError);
    expect(result.current.hasPendingSubmission).toBe(true);

    await act(async () => {
      await result.current.retrySubmission();
    });

    expect(createFirstMessage).toHaveBeenCalledTimes(2);
    expect(createFirstMessage.mock.calls[0]).toEqual(
      createFirstMessage.mock.calls[1],
    );
    expect(result.current.status).toBe("success");
  });

  it("prevents duplicate concurrent submissions", async () => {
    const deferred = createDeferred();
    createFirstMessage.mockReturnValue(deferred.promise);

    const { result } = renderHook(() => useFirstMessageSubmission());

    let first;
    let second;

    act(() => {
      first = result.current.submitMessage("First message.");
      second = result.current.submitMessage("Second message.");
    });

    expect(createFirstMessage).toHaveBeenCalledTimes(1);
    expect(createFirstMessage).toHaveBeenCalledWith(
      "First message.",
      "550e8400-e29b-41d4-a716-446655440000",
    );

    await act(async () => {
      deferred.resolve(createSuccessResponse());
      await first;
      await second;
    });

    expect(result.current.status).toBe("success");
  });

  it("does not replace an unresolved operation with a new submission", async () => {
    createFirstMessage.mockResolvedValue({
      status: 202,
      data: { status: "processing" },
    });

    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("Original message.");
    });

    await act(async () => {
      await result.current.submitMessage("Replacement message.");
    });

    expect(createFirstMessage).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("processing");
  });

  it("reset invalidates a stale response", async () => {
    const deferred = createDeferred();
    createFirstMessage.mockReturnValue(deferred.promise);

    const { result } = renderHook(() => useFirstMessageSubmission());

    let request;

    act(() => {
      request = result.current.submitMessage("Pending message.");
    });

    act(() => {
      result.current.reset();
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.hasPendingSubmission).toBe(false);

    await act(async () => {
      deferred.resolve(createSuccessResponse());
      await request;
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.result).toBeNull();
  });

  it("allows a new operation after the user resets an old one", async () => {
    createFirstMessage
      .mockRejectedValueOnce(new Error("Temporary failure."))
      .mockResolvedValueOnce(createSuccessResponse());

    vi.spyOn(globalThis.crypto, "randomUUID")
      .mockReturnValueOnce("550e8400-e29b-41d4-a716-446655440001")
      .mockReturnValueOnce("550e8400-e29b-41d4-a716-446655440002");

    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("Original message.");
    });

    act(() => {
      result.current.reset();
    });

    await act(async () => {
      await result.current.submitMessage("Edited message.");
    });

    expect(createFirstMessage).toHaveBeenNthCalledWith(
      1,
      "Original message.",
      "550e8400-e29b-41d4-a716-446655440001",
    );
    expect(createFirstMessage).toHaveBeenNthCalledWith(
      2,
      "Edited message.",
      "550e8400-e29b-41d4-a716-446655440002",
    );
    expect(result.current.status).toBe("success");
  });

  it("treats unexpected HTTP statuses as retryable errors", async () => {
    createFirstMessage
      .mockResolvedValueOnce({ status: 204, data: null })
      .mockResolvedValueOnce(createSuccessResponse());

    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("Explain transactions.");
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error.message).toBe(
      "Unexpected first-message submission status: 204",
    );

    await act(async () => {
      await result.current.retrySubmission();
    });

    expect(createFirstMessage).toHaveBeenCalledTimes(2);
    expect(createFirstMessage.mock.calls[0]).toEqual(
      createFirstMessage.mock.calls[1],
    );
    expect(result.current.status).toBe("success");
  });

  it("does not submit empty or non-string content", async () => {
    const { result } = renderHook(() => useFirstMessageSubmission());

    await act(async () => {
      await result.current.submitMessage("   ");
      await result.current.submitMessage(null);
    });

    expect(createFirstMessage).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });
});
