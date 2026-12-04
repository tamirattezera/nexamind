import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFirstMessage,
  getConversationMessages,
  sendConversationMessage,
} from "../services/conversationService";
import ChatPage from "./ChatPage";

vi.mock("../services/conversationService", () => ({
  createFirstMessage: vi.fn(),
  getConversationMessages: vi.fn(),
  sendConversationMessage: vi.fn(),
}));

function createMessage(id, role, content) {
  return {
    id,
    role,
    content,
    created_at: "2026-11-29T08:00:00Z",
  };
}

function createResponse(results, next = null, hasMore = false) {
  return { results, next, has_more: hasMore };
}

function createSubmissionResponse(status = 201) {
  return {
    status,
    data: {
      user_message: createMessage(
        "submitted-user",
        "user",
        "Explain database transactions.",
      ),
      assistant_message: createMessage(
        "submitted-assistant",
        "assistant",
        "A transaction groups database operations.",
      ),
    },
  };
}

function createFirstMessageResponse(
  status = 201,
  conversationId = "new-conversation",
) {
  return {
    status,
    data: {
      conversation: { id: conversationId },
      user_message: createMessage(
        "first-user-message",
        "user",
        "Explain database transactions.",
      ),
      assistant_message: createMessage(
        "first-assistant-message",
        "assistant",
        "A transaction groups database operations.",
      ),
    },
  };
}

function createDeferred() {
  let resolve;

  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

function TestOutlet({ onConversationCreated }) {
  return <Outlet context={{ onConversationCreated }} />;
}

function renderChatPage(initialEntry = "/chat", onConversationCreated = vi.fn()) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <nav aria-label="Test navigation">
        <Link to="/chat">Home</Link>
        <Link to="/chat/conversation-1">Conversation one</Link>
        <Link to="/chat/conversation-2">Conversation two</Link>
      </nav>
      <Routes>
        <Route element={<TestOutlet onConversationCreated={onConversationCreated} />}>
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:conversationId" element={<ChatPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ChatPage route integration", () => {
  it("preserves the welcome screen at /chat without requesting history", () => {
    renderChatPage();

    expect(
      screen.getByRole("heading", {
        name: /a clearer space to think and create/i,
      }),
    ).toBeTruthy();

    expect(
      screen.getByText("Your conversations will start here."),
    ).toBeTruthy();

    expect(getConversationMessages).not.toHaveBeenCalled();
  });

  it("shows the initial loading state for a conversation route", () => {
    getConversationMessages.mockReturnValue(new Promise(() => {}));

    renderChatPage("/chat/conversation-1");

    expect(screen.getByRole("status").textContent).toContain(
      "Loading messages",
    );

    expect(getConversationMessages).toHaveBeenCalledWith(
      "conversation-1",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("renders conversation messages after successful loading", async () => {
    getConversationMessages.mockResolvedValue(
      createResponse([
        createMessage("message-1", "user", "Hello NexaMind"),
        createMessage("message-2", "assistant", "Hello! How can I help?"),
      ]),
    );

    renderChatPage("/chat/conversation-1");

    expect(await screen.findByText("Hello NexaMind")).toBeTruthy();
    expect(screen.getByText("Hello! How can I help?")).toBeTruthy();
  });

  it("renders the empty state for a conversation without messages", async () => {
    getConversationMessages.mockResolvedValue(createResponse([]));

    renderChatPage("/chat/conversation-1");

    expect(
      await screen.findByText(/No messages yet/),
    ).toBeTruthy();
  });

  it("shows the initial error and retry control when loading fails", async () => {
    getConversationMessages.mockRejectedValueOnce(
      new Error("Network unavailable"),
    );

    renderChatPage("/chat/conversation-1");

    expect(
      await screen.findByText("Unable to load this conversation."),
    ).toBeTruthy();

    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeTruthy();
  });

  it("retries the initial history request", async () => {
    getConversationMessages
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(
        createResponse([
          createMessage("message-1", "assistant", "Recovered conversation"),
        ]),
      );

    renderChatPage("/chat/conversation-1");

    fireEvent.click(
      await screen.findByRole("button", { name: "Try again" }),
    );

    expect(
      await screen.findByText("Recovered conversation"),
    ).toBeTruthy();

    expect(getConversationMessages).toHaveBeenCalledTimes(2);
  });

  it("loads the selected conversation after the route changes", async () => {
    getConversationMessages
      .mockResolvedValueOnce(
        createResponse([
          createMessage("message-1", "assistant", "First conversation"),
        ]),
      )
      .mockResolvedValueOnce(
        createResponse([
          createMessage("message-2", "assistant", "Second conversation"),
        ]),
      );

    renderChatPage("/chat/conversation-1");

    expect(await screen.findByText("First conversation")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("link", { name: "Conversation two" }),
    );

    expect(await screen.findByText("Second conversation")).toBeTruthy();
    expect(getConversationMessages).toHaveBeenLastCalledWith(
      "conversation-2",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("returns to the welcome screen when navigating back to /chat", async () => {
    getConversationMessages.mockResolvedValue(
      createResponse([
        createMessage("message-1", "assistant", "Existing conversation"),
      ]),
    );

    renderChatPage("/chat/conversation-1");

    expect(await screen.findByText("Existing conversation")).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "Home" }));

    expect(
      screen.getByRole("heading", {
        name: /a clearer space to think and create/i,
      }),
    ).toBeTruthy();

    expect(
      screen.getByText("Your conversations will start here."),
    ).toBeTruthy();
  });
  it("appends both messages after a successful submission", async () => {
    getConversationMessages.mockResolvedValue(createResponse([]));
    sendConversationMessage.mockResolvedValue(createSubmissionResponse(201));

    renderChatPage("/chat/conversation-1");

    const textarea = await screen.findByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain database transactions." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(
      await screen.findByText("Explain database transactions."),
    ).toBeTruthy();
    expect(
      screen.getByText("A transaction groups database operations."),
    ).toBeTruthy();

    expect(sendConversationMessage).toHaveBeenCalledWith(
      "conversation-1",
      "Explain database transactions.",
      expect.any(String),
    );
    expect(
      screen.getByRole("textbox", { name: "Message" }).value,
    ).toBe("");
  });

  it("keeps the draft during 202 processing and appends messages after retry succeeds", async () => {
    getConversationMessages.mockResolvedValue(createResponse([]));
    sendConversationMessage
      .mockResolvedValueOnce({
        status: 202,
        data: {
          status: "processing",
          message: "Still processing.",
        },
      })
      .mockResolvedValueOnce(createSubmissionResponse(200));

    renderChatPage("/chat/conversation-1");

    const textarea = await screen.findByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain database transactions." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(
      await screen.findByRole("button", { name: "Check again" }),
    ).toBeTruthy();
    expect(textarea.value).toBe("Explain database transactions.");
    expect(screen.queryByText("A transaction groups database operations."))
      .toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    expect(
      await screen.findByText("A transaction groups database operations."),
    ).toBeTruthy();

    const firstCall = sendConversationMessage.mock.calls[0];
    const retryCall = sendConversationMessage.mock.calls[1];

    expect(sendConversationMessage).toHaveBeenCalledTimes(2);
    expect(retryCall).toEqual(firstCall);
    expect(
      screen.getByRole("textbox", { name: "Message" }).value,
    ).toBe("");
  });

  it("preserves a failed draft and appends messages only after retry succeeds", async () => {
    getConversationMessages.mockResolvedValue(createResponse([]));
    sendConversationMessage
      .mockRejectedValueOnce(new Error("Generation failed."))
      .mockResolvedValueOnce(createSubmissionResponse(201));

    renderChatPage("/chat/conversation-1");

    const textarea = await screen.findByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain database transactions." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(textarea.value).toBe("Explain database transactions.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByText("A transaction groups database operations."),
    ).toBeTruthy();

    expect(sendConversationMessage).toHaveBeenCalledTimes(2);
    expect(sendConversationMessage.mock.calls[1]).toEqual(
      sendConversationMessage.mock.calls[0],
    );
    expect(
      screen.getByRole("textbox", { name: "Message" }).value,
    ).toBe("");
  });

  it("does not append a stale submission after switching conversations", async () => {
    const pendingRequest = createDeferred();

    getConversationMessages.mockResolvedValue(createResponse([]));
    sendConversationMessage.mockReturnValue(pendingRequest.promise);

    renderChatPage("/chat/conversation-1");

    const firstTextarea = await screen.findByRole("textbox", {
      name: "Message",
    });

    fireEvent.change(firstTextarea, {
      target: { value: "Old conversation message." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => {
      expect(sendConversationMessage).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(
      screen.getByRole("link", { name: "Conversation two" }),
    );

    const secondTextarea = await screen.findByRole("textbox", {
      name: "Message",
    });

    expect(secondTextarea.value).toBe("");

    await act(async () => {
      pendingRequest.resolve(createSubmissionResponse(201));
      await pendingRequest.promise;
    });

    expect(
      screen.queryByText("Old conversation message."),
    ).toBeNull();
    expect(
      screen.queryByText("A transaction groups database operations."),
    ).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Message" }).value,
    ).toBe("");
  });

  it("starts a fresh submission state when returning to a conversation", async () => {
    getConversationMessages.mockResolvedValue(createResponse([]));
    sendConversationMessage.mockResolvedValue({
      status: 202,
      data: { status: "processing", message: "Still processing." },
    });

    renderChatPage("/chat/conversation-1");

    const firstTextarea = await screen.findByRole("textbox", {
      name: "Message",
    });

    fireEvent.change(firstTextarea, {
      target: { value: "Pending message in conversation one." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(
      await screen.findByRole("button", { name: "Check again" }),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("link", { name: "Conversation two" }),
    );

    await screen.findByRole("textbox", { name: "Message" });

    fireEvent.click(
      screen.getByRole("link", { name: "Conversation one" }),
    );

    const returnedTextarea = await screen.findByRole("textbox", {
      name: "Message",
    });

    expect(returnedTextarea.value).toBe("");
    expect(
      screen.queryByRole("button", { name: "Check again" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /send/i }),
    ).toBeTruthy();
    expect(sendConversationMessage).toHaveBeenCalledTimes(1);
  });


  it.each([200, 201])(
    "creates the first conversation and navigates after HTTP %s",
    async (status) => {
      getConversationMessages.mockResolvedValue(
        createResponse([
          createMessage(
            "first-user-message",
            "user",
            "Explain database transactions.",
          ),
          createMessage(
            "first-assistant-message",
            "assistant",
            "A transaction groups database operations.",
          ),
        ]),
      );
      createFirstMessage.mockResolvedValue(
        createFirstMessageResponse(status),
      );
      const onConversationCreated = vi.fn();

      renderChatPage("/chat", onConversationCreated);

      const textarea = screen.getByRole("textbox", { name: "Message" });

      fireEvent.change(textarea, {
        target: { value: "Explain database transactions." },
      });
      fireEvent.click(screen.getByRole("button", { name: /send/i }));

      expect(
        await screen.findByText("A transaction groups database operations."),
      ).toBeTruthy();

      expect(createFirstMessage).toHaveBeenCalledTimes(1);
      expect(onConversationCreated).toHaveBeenCalledTimes(1);
      expect(createFirstMessage).toHaveBeenCalledWith(
        "Explain database transactions.",
        expect.any(String),
      );
      expect(getConversationMessages).toHaveBeenCalledWith(
        "new-conversation",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(
        screen.queryByRole("textbox", { name: "Message" }),
      ).toBeTruthy();
    },
  );

  it("keeps the first-message draft during 202 and retries with the same key", async () => {
    getConversationMessages.mockResolvedValue(
      createResponse([
        createMessage(
          "first-user-message",
          "user",
          "Explain database transactions.",
        ),
        createMessage(
          "first-assistant-message",
          "assistant",
          "A transaction groups database operations.",
        ),
      ]),
    );
    const onConversationCreated = vi.fn();
    createFirstMessage
      .mockResolvedValueOnce({
        status: 202,
        data: {
          status: "processing",
          operation_id: "operation-1",
          conversation_id: "new-conversation",
        },
      })
      .mockResolvedValueOnce(createFirstMessageResponse(200));

    renderChatPage("/chat", onConversationCreated);

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain database transactions." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(
      await screen.findByRole("button", { name: "Check again" }),
    ).toBeTruthy();
    expect(textarea.value).toBe("Explain database transactions.");
    expect(getConversationMessages).not.toHaveBeenCalled();
    expect(onConversationCreated).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    expect(
      await screen.findByText("A transaction groups database operations."),
    ).toBeTruthy();

    expect(createFirstMessage).toHaveBeenCalledTimes(2);
    expect(onConversationCreated).toHaveBeenCalledTimes(1);
    expect(createFirstMessage.mock.calls[1]).toEqual(
      createFirstMessage.mock.calls[0],
    );
    expect(getConversationMessages).toHaveBeenCalledWith(
      "new-conversation",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("preserves the first-message draft after failure and retries the same operation", async () => {
    getConversationMessages.mockResolvedValue(
      createResponse([
        createMessage(
          "first-user-message",
          "user",
          "Explain database transactions.",
        ),
        createMessage(
          "first-assistant-message",
          "assistant",
          "A transaction groups database operations.",
        ),
      ]),
    );
    createFirstMessage
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(createFirstMessageResponse(201));

    renderChatPage();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain database transactions." },
    });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(textarea.value).toBe("Explain database transactions.");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByText("A transaction groups database operations."),
    ).toBeTruthy();

    expect(createFirstMessage).toHaveBeenCalledTimes(2);
    expect(createFirstMessage.mock.calls[1]).toEqual(
      createFirstMessage.mock.calls[0],
    );
  });

});
