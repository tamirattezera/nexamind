import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import MessageHistory from "./MessageHistory";

function createMessage(id, role = "user", content = id) {
  return { id, role, content, created_at: "2026-11-29T08:00:00Z" };
}

function createDeferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function renderHistory(overrides = {}) {
  const props = {
    messages: [],
    isLoading: false,
    isLoadingOlder: false,
    hasMore: false,
    error: null,
    olderError: null,
    onLoadOlder: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  };

  return { ...render(<MessageHistory {...props} />), props };
}

describe("MessageHistory", () => {
  it("renders the initial loading state accessibly", () => {
    renderHistory({ isLoading: true });

    expect(screen.getByRole("status").textContent).toContain(
      "Loading messages",
    );
  });

  it("marks the initial history region as busy while loading", () => {
    renderHistory({ isLoading: true });

    expect(
      screen.getByRole("region", { name: "Conversation history" }).getAttribute("aria-busy"),
    ).toBe("true");
  });

  it("renders an empty conversation state", () => {
    renderHistory();

    expect(screen.getByText(/No messages yet/)).toBeTruthy();
  });

  it("renders messages in the supplied chronological order", () => {
    renderHistory({
      messages: [
        createMessage("first", "user", "First message"),
        createMessage("second", "assistant", "Second message"),
      ],
    });

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("First message");
    expect(items[1].textContent).toContain("Second message");
  });

  it("loads older messages when the pagination button is activated", () => {
    const onLoadOlder = vi.fn();

    renderHistory({
      messages: [createMessage("latest")],
      hasMore: true,
      onLoadOlder,
    });

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));

    expect(onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it("disables the pagination button while older messages are loading", () => {
    renderHistory({
      messages: [createMessage("latest")],
      hasMore: true,
      isLoadingOlder: true,
    });

    expect(
      screen.getByRole("button", { name: "Loading older messages..." }).disabled,
    ).toBe(true);
  });

  it("announces older-message loading and marks the message region busy", () => {
    const { container } = renderHistory({
      messages: [createMessage("latest")],
      hasMore: true,
      isLoadingOlder: true,
    });

    const scrollRegion = container.querySelector(".message-history__scroll");

    expect(scrollRegion.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain(
      "Loading older messages",
    );
    expect(
      screen.getByRole("button", { name: "Loading older messages..." }).disabled,
    ).toBe(true);
  });

  it("renders the initial error and invokes retry", () => {
    const onRetry = vi.fn();

    renderHistory({ error: new Error("Network error"), onRetry });

    expect(screen.getByRole("alert").textContent).toContain(
      "Unable to load this conversation",
    );

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("shows an older-page error without removing existing messages", () => {
    renderHistory({
      messages: [createMessage("existing", "assistant", "Still visible")],
      hasMore: true,
      olderError: new Error("Network error"),
    });

    expect(screen.getByText("Still visible")).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Messages" }).getAttribute("aria-busy"),
    ).toBe("false");
    expect(screen.getByRole("alert").textContent).toContain(
      "Unable to load older messages",
    );
  });

  it("allows another older-page request after an empty successful page", async () => {
    const deferred = createDeferred();
    const onLoadOlder = vi.fn().mockImplementationOnce(() => deferred.promise);
    const messages = [createMessage("current", "assistant", "Current message")];

    const { rerender } = render(
      <MessageHistory
        messages={messages}
        isLoading={false}
        isLoadingOlder={false}
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    expect(onLoadOlder).toHaveBeenCalledTimes(1);

    rerender(
      <MessageHistory
        messages={messages}
        isLoading={false}
        isLoadingOlder
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    rerender(
      <MessageHistory
        messages={messages}
        isLoading={false}
        isLoadingOlder={false}
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    expect(onLoadOlder).toHaveBeenCalledTimes(2);
  });

  it("preserves scroll position after pagination failure and retry", async () => {
    const firstRequest = createDeferred();
    const retryRequest = createDeferred();
    const onLoadOlder = vi.fn()
      .mockImplementationOnce(() => firstRequest.promise)
      .mockImplementationOnce(() => retryRequest.promise);

    const currentMessages = [
      createMessage("current", "assistant", "Current message"),
    ];

    const { container, rerender } = render(
      <MessageHistory
        messages={currentMessages}
        isLoading={false}
        isLoadingOlder={false}
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    const scrollContainer = container.querySelector(
      ".message-history__scroll",
    );

    let scrollHeight = 500;
    Object.defineProperty(scrollContainer, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    });

    scrollContainer.scrollTop = 120;

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));

    rerender(
      <MessageHistory
        messages={currentMessages}
        isLoading={false}
        isLoadingOlder
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    await act(async () => {
      firstRequest.resolve();
      await firstRequest.promise;
    });

    rerender(
      <MessageHistory
        messages={currentMessages}
        isLoading={false}
        isLoadingOlder={false}
        hasMore
        error={null}
        olderError={new Error("Temporary pagination failure.")}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    expect(scrollContainer.scrollTop).toBe(120);
    expect(screen.getByRole("alert").textContent).toContain(
      "Unable to load older messages",
    );

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));

    rerender(
      <MessageHistory
        messages={currentMessages}
        isLoading={false}
        isLoadingOlder
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    scrollHeight = 800;

    await act(async () => {
      retryRequest.resolve();
      await retryRequest.promise;
    });

    rerender(
      <MessageHistory
        messages={[
          createMessage("older", "user", "Older message"),
          ...currentMessages,
        ]}
        isLoading={false}
        isLoadingOlder={false}
        hasMore={false}
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    expect(scrollContainer.scrollTop).toBe(420);
    expect(onLoadOlder).toHaveBeenCalledTimes(2);
  });

  it("does not count concurrently appended messages as older content", async () => {
    const deferred = createDeferred();
    const onLoadOlder = vi.fn(() => deferred.promise);

    const currentMessage = createMessage("current", "assistant");
    const appendedMessage = createMessage("new", "assistant");

    const { container, rerender } = render(
      <MessageHistory
        messages={[currentMessage]}
        isLoading={false}
        isLoadingOlder={false}
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    const scrollContainer = container.querySelector(
      ".message-history__scroll",
    );

    let scrollHeight = 500;
    Object.defineProperty(scrollContainer, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    });

    scrollContainer.scrollTop = 120;

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));

    rerender(
      <MessageHistory
        messages={[currentMessage]}
        isLoading={false}
        isLoadingOlder
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    scrollHeight = 650;

    rerender(
      <MessageHistory
        messages={[currentMessage, appendedMessage]}
        isLoading={false}
        isLoadingOlder
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    scrollHeight = 900;

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    rerender(
      <MessageHistory
        messages={[
          createMessage("older", "user"),
          currentMessage,
          appendedMessage,
        ]}
        isLoading={false}
        isLoadingOlder={false}
        hasMore={false}
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    expect(scrollContainer.scrollTop).toBe(370);
  });

  it("preserves scroll position when older messages are prepended", async () => {
    const deferred = createDeferred();
    const onLoadOlder = vi.fn(() => deferred.promise);

    const { container, rerender } = render(
      <MessageHistory
        messages={[createMessage("current", "assistant", "Current message")]}
        isLoading={false}
        isLoadingOlder={false}
        hasMore
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    const scrollContainer = container.querySelector(
      ".message-history__scroll",
    );

    let scrollHeight = 500;
    Object.defineProperty(scrollContainer, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    });

    scrollContainer.scrollTop = 120;

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));

    scrollHeight = 800;

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    rerender(
      <MessageHistory
        messages={[
          createMessage("older", "user", "Older message"),
          createMessage("current", "assistant", "Current message"),
        ]}
        isLoading={false}
        isLoadingOlder={false}
        hasMore={false}
        error={null}
        olderError={null}
        onLoadOlder={onLoadOlder}
        onRetry={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(scrollContainer.scrollTop).toBe(420);
    });
  });
});
