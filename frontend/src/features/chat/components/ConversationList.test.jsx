import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { getConversations } from "../services/conversationService";
import ConversationList from "./ConversationList";

vi.mock("../services/conversationService", () => ({
  getConversations: vi.fn(),
}));

function renderConversationList(initialEntry = "/chat", refreshKey = 0) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/chat" element={<ConversationList refreshKey={refreshKey} />} />
        <Route path="/chat/:conversationId" element={<ConversationList refreshKey={refreshKey} />} />
      </Routes>
    </MemoryRouter>,
  );
}

const firstPage = {
  count: 2,
  next: null,
  previous: null,
  results: [
    { id: "conversation-1", title: "First conversation" },
    { id: "conversation-2", title: "Second conversation" },
  ],
};

describe("ConversationList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not update state when a page request resolves after unmount", async () => {
    let resolveNextPage;

    getConversations
      .mockResolvedValueOnce({
        ...firstPage,
        next: "http://localhost:8000/api/v1/conversations/?page=2",
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveNextPage = resolve;
        }),
      );

    const { unmount } = renderConversationList();

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(getConversations).toHaveBeenCalledTimes(2);

    unmount();

    resolveNextPage({
      count: 3,
      next: null,
      previous: "http://localhost:8000/api/v1/conversations/?page=1",
      results: [{ id: "conversation-3", title: "Third conversation" }],
    });

    await Promise.resolve();
  });

  it("prevents duplicate requests when Load more is clicked rapidly", async () => {
    let resolveNextPage;

    getConversations
      .mockResolvedValueOnce({
        ...firstPage,
        next: "http://localhost:8000/api/v1/conversations/?page=2",
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveNextPage = resolve;
        }),
      );

    renderConversationList();

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    const loadMoreButton = screen.getByRole("button", {
      name: "Load more",
    });

    fireEvent.click(loadMoreButton);
    fireEvent.click(loadMoreButton);

    expect(getConversations).toHaveBeenCalledTimes(2);
    expect(getConversations).toHaveBeenNthCalledWith(2, { page: 2 });

    resolveNextPage({
      count: 3,
      next: null,
      previous: "http://localhost:8000/api/v1/conversations/?page=1",
      results: [{ id: "conversation-3", title: "Third conversation" }],
    });

    expect(
      await screen.findByRole("link", { name: "Third conversation" }),
    ).not.toBeNull();
  });

  it("shows a loading state while fetching conversations", () => {
    getConversations.mockReturnValue(new Promise(() => {}));

    renderConversationList();

    expect(screen.getByRole("status").textContent).toContain(
      "Loading conversations",
    );
  });

  it("shows an empty state when the user has no conversations", async () => {
    getConversations.mockResolvedValue({
      count: 0,
      next: null,
      previous: null,
      results: [],
    });

    renderConversationList();

    expect(await screen.findByText(/no conversations yet/i)).not.toBeNull();
  });

  it("displays conversations as navigation links", async () => {
    getConversations.mockResolvedValue(firstPage);

    renderConversationList();

    const firstLink = await screen.findByRole("link", {
      name: "First conversation",
    });

    expect(firstLink.getAttribute("href")).toBe("/chat/conversation-1");

    expect(
      screen.getByRole("link", { name: "Second conversation" }),
    ).not.toBeNull();
  });

  it("reloads and replaces conversations when refreshKey changes", async () => {
    getConversations
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce({
        ...firstPage,
        results: [{ id: "conversation-3", title: "New conversation" }],
      });

    const { rerender } = renderConversationList();

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    rerender(
      <MemoryRouter initialEntries={["/chat"]}>
        <Routes>
          <Route
            path="/chat"
            element={<ConversationList refreshKey={1} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("link", { name: "New conversation" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("link", { name: "First conversation" }),
    ).toBeNull();
    expect(getConversations).toHaveBeenCalledTimes(2);
  });

  it("marks only the current conversation as active", async () => {
    getConversations.mockResolvedValue(firstPage);

    renderConversationList("/chat/conversation-1");

    const activeLink = await screen.findByRole("link", {
      name: "First conversation",
    });
    const inactiveLink = screen.getByRole("link", {
      name: "Second conversation",
    });

    expect(activeLink.getAttribute("aria-current")).toBe("page");
    expect(activeLink.className).toContain("conversation-list-link--active");
    expect(inactiveLink.hasAttribute("aria-current")).toBe(false);
  });

  it("shows an error and retries the initial request", async () => {
    getConversations
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce(firstPage);

    renderConversationList();

    expect(await screen.findByRole("alert")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    expect(getConversations).toHaveBeenCalledTimes(2);
  });

  it("loads another page and appends its conversations", async () => {
    getConversations
      .mockResolvedValueOnce({
        ...firstPage,
        count: 3,
        next: "http://localhost:8000/api/v1/conversations/?page=2",
      })
      .mockResolvedValueOnce({
        count: 3,
        next: null,
        previous: "http://localhost:8000/api/v1/conversations/?page=1",
        results: [{ id: "conversation-3", title: "Third conversation" }],
      });

    renderConversationList();

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(
      await screen.findByRole("link", { name: "Third conversation" }),
    ).not.toBeNull();

    expect(getConversations).toHaveBeenNthCalledWith(2, { page: 2 });
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["First conversation", "Second conversation", "Third conversation"],
    );

    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("preserves existing conversations when loading another page fails", async () => {
    getConversations
      .mockResolvedValueOnce({
        ...firstPage,
        next: "http://localhost:8000/api/v1/conversations/?page=2",
      })
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({
        count: 3,
        next: null,
        previous: "http://localhost:8000/api/v1/conversations/?page=1",
        results: [{ id: "conversation-3", title: "Third conversation" }],
      });

    renderConversationList();

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findByRole("alert")).not.toBeNull();

    expect(
      screen.getByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    expect(
      screen.getByRole("link", { name: "Second conversation" }),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(
      await screen.findByRole("link", { name: "Third conversation" }),
    ).not.toBeNull();

    expect(getConversations).toHaveBeenNthCalledWith(3, { page: 2 });
  });
});
