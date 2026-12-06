import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import {
  deleteConversation,
  getConversations,
  updateConversation,
} from "../services/conversationService";
import ConversationList from "./ConversationList";

vi.mock("../services/conversationService", () => ({
  deleteConversation: vi.fn(),
  getConversations: vi.fn(),
  updateConversation: vi.fn(),
}));

function RouterLocationProbe() {
  const location = useLocation();
  return <div data-testid="router-location">{location.pathname}</div>;
}

function renderConversationList(initialEntry = "/chat", refreshKey = 0) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/chat" element={<ConversationList refreshKey={refreshKey} />} />
        <Route path="/chat/:conversationId" element={<ConversationList refreshKey={refreshKey} />} />
      </Routes>
      <RouterLocationProbe />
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



describe("ConversationList search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("searches the server and displays matching conversations", async () => {
    const results = {
      count: 1,
      next: null,
      previous: null,
      results: [
        { id: "django-conversation", title: "Learning Django" },
      ],
    };

    getConversations.mockResolvedValue(results);

    render(
      <MemoryRouter initialEntries={["/chat"]}>
        <Routes>
          <Route
            path="/chat"
            element={
              <ConversationList
                searchQuery="  Django  "
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("link", { name: "Learning Django" }),
    ).not.toBeNull();

    expect(getConversations).toHaveBeenCalledWith({
      search: "Django",
    });
  });

  it("shows a search-specific empty state", async () => {
    getConversations.mockResolvedValue({
      count: 0,
      next: null,
      previous: null,
      results: [],
    });

    render(
      <MemoryRouter initialEntries={["/chat"]}>
        <Routes>
          <Route
            path="/chat"
            element={<ConversationList searchQuery="missing title" />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("No conversations match your search."),
    ).not.toBeNull();
  });
});

describe("ConversationList pinning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getConversations.mockResolvedValue(firstPage);
  });

  async function openActions(title = "First conversation") {
    renderConversationList();
    await screen.findByRole("link", { name: title });

    fireEvent.click(
      screen.getByRole("button", {
        name: `More actions for ${title}`,
      }),
    );
  }

  it("pins a conversation and displays Unpin afterward", async () => {
    getConversations
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce({
        ...firstPage,
        results: [
          {
            ...firstPage.results[0],
            is_pinned: true,
          },
          firstPage.results[1],
        ],
      });

    updateConversation.mockResolvedValue({
      ...firstPage.results[0],
      is_pinned: true,
    });

    await openActions();

    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));

    await waitFor(() => {
      expect(updateConversation).toHaveBeenCalledWith(
        "conversation-1",
        { is_pinned: true },
      );
    });

    await waitFor(() => {
      expect(getConversations).toHaveBeenCalledTimes(2);
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );

    expect(
      screen.getByRole("menuitem", { name: "Unpin" }),
    ).not.toBeNull();
  });

  it("unpins a pinned conversation and displays Pin afterward", async () => {
    const pinnedPage = {
      ...firstPage,
      results: [
        {
          ...firstPage.results[0],
          is_pinned: true,
        },
        firstPage.results[1],
      ],
    };

    getConversations
      .mockResolvedValueOnce(pinnedPage)
      .mockResolvedValueOnce(firstPage);

    updateConversation.mockResolvedValue({
      ...firstPage.results[0],
      is_pinned: false,
    });

    await openActions();

    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin" }));

    await waitFor(() => {
      expect(updateConversation).toHaveBeenCalledWith(
        "conversation-1",
        { is_pinned: false },
      );
    });

    await waitFor(() => {
      expect(getConversations).toHaveBeenCalledTimes(2);
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );

    expect(
      screen.getByRole("menuitem", { name: "Pin" }),
    ).not.toBeNull();
  });

  it("preserves the pin state and displays an error when pinning fails", async () => {
    updateConversation.mockRejectedValue(new Error("Network error"));

    await openActions();

    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));

    expect(
      (await screen.findByRole("alert")).textContent,
    ).toMatch(/unable to pin conversation/i);

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );

    expect(
      screen.getByRole("menuitem", { name: "Pin" }),
    ).not.toBeNull();
  });
});

describe("ConversationList archiving", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getConversations.mockResolvedValue(firstPage);
    updateConversation.mockResolvedValue({
      ...firstPage.results[0],
      is_archived: true,
    });
  });

  it("archives a conversation and refreshes the active list", async () => {
    getConversations
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce({
        ...firstPage,
        count: 1,
        results: [firstPage.results[1]],
      });

    renderConversationList();

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));

    await waitFor(() => {
      expect(updateConversation).toHaveBeenCalledWith(
        "conversation-1",
        { is_archived: true },
      );
    });

    await waitFor(() => {
      expect(getConversations).toHaveBeenCalledTimes(2);
    });

    expect(getConversations).toHaveBeenNthCalledWith(2, { page: 1 });

    await waitFor(() => {
      expect(
        screen.queryByRole("link", { name: "First conversation" }),
      ).toBeNull();
    });

    expect(
      screen.getByRole("link", { name: "Second conversation" }),
    ).not.toBeNull();
  });

  it("navigates to the chat index when the active conversation is archived", async () => {
    renderConversationList("/chat/conversation-1");

    await screen.findByRole("link", { name: "First conversation" });

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));

    await waitFor(() => {
      expect(screen.getByTestId("router-location").textContent).toBe("/chat");
    });

    expect(updateConversation).toHaveBeenCalledWith(
      "conversation-1",
      { is_archived: true },
    );

    await waitFor(() => {
      expect(getConversations).toHaveBeenCalledTimes(2);
    });
  });

  it("keeps the conversation and displays an error when archiving fails", async () => {
    updateConversation.mockRejectedValueOnce(new Error("Network error"));

    renderConversationList();

    await screen.findByRole("link", { name: "First conversation" });

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));

    expect(
      (await screen.findByRole("alert")).textContent,
    ).toMatch(/unable to archive conversation/i);

    expect(
      screen.getByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    expect(updateConversation).toHaveBeenCalledWith(
      "conversation-1",
      { is_archived: true },
    );

    expect(getConversations).toHaveBeenCalledTimes(1);
  });
});

describe("ConversationList rename", () => {
  beforeEach(() => {
    getConversations.mockResolvedValue(firstPage);
  });

  async function beginRename(title = "First conversation") {
    renderConversationList();
    await screen.findByRole("link", { name: title });

    fireEvent.click(
      screen.getByRole("button", {
        name: `More actions for ${title}`,
      }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Rename" }),
    );

    return screen.getByRole("textbox", { name: "Conversation title" });
  }

  it("opens an inline editor prefilled with the current title", async () => {
    const input = await beginRename();

    expect(input.value).toBe("First conversation");
    expect(
      screen.getByRole("button", { name: "Save" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Cancel" }),
    ).not.toBeNull();
  });

  it("trims and saves a valid title after server confirmation", async () => {
    updateConversation.mockResolvedValue({
      id: "conversation-1",
      title: "Renamed conversation",
    });

    const input = await beginRename();
    fireEvent.change(input, {
      target: { value: "  Renamed conversation  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateConversation).toHaveBeenCalledWith(
      "conversation-1",
      { title: "Renamed conversation" },
    );

    expect(
      await screen.findByRole("link", { name: "Renamed conversation" }),
    ).not.toBeNull();
    expect(
      screen.queryByRole("textbox", { name: "Conversation title" }),
    ).toBeNull();
  });

  it("rejects a whitespace-only title without making an API request", async () => {
    const input = await beginRename();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "cannot be empty",
    );
    expect(updateConversation).not.toHaveBeenCalled();
    expect(input.value).toBe("   ");
  });

  it("rejects a title longer than 255 characters", async () => {
    const input = await beginRename();
    fireEvent.change(input, { target: { value: "a".repeat(256) } });
    fireEvent.submit(input.closest("form"));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "255 characters",
    );
    expect(updateConversation).not.toHaveBeenCalled();
  });

  it("submits the rename when the form is submitted with Enter", async () => {
    updateConversation.mockResolvedValue({
      id: "conversation-1",
      title: "Saved with Enter",
    });

    const input = await beginRename();
    fireEvent.change(input, { target: { value: "Saved with Enter" } });
    fireEvent.submit(input.closest("form"));

    expect(
      await screen.findByRole("link", { name: "Saved with Enter" }),
    ).not.toBeNull();
    expect(updateConversation).toHaveBeenCalledTimes(1);
  });

  it("cancels editing with Escape without making an API request", async () => {
    const input = await beginRename();
    fireEvent.change(input, { target: { value: "Unsaved title" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();
    expect(updateConversation).not.toHaveBeenCalled();
  });

  it("cancels editing using the Cancel button", async () => {
    const input = await beginRename();
    fireEvent.change(input, { target: { value: "Unsaved title" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();
    expect(updateConversation).not.toHaveBeenCalled();
  });

  it("preserves the original title and shows an error when rename fails", async () => {
    updateConversation.mockRejectedValue(new Error("Network error"));

    const input = await beginRename();
    fireEvent.change(input, { target: { value: "New title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Unable to rename conversation",
    );
    expect(input.value).toBe("New title");
    expect(
      screen.getByLabelText("Rename First conversation"),
    ).not.toBeNull();
    expect(
      screen.queryByRole("link", { name: "First conversation" }),
    ).toBeNull();
  });
});

const originalDialogShowModal = HTMLDialogElement.prototype.showModal;
const originalDialogClose = HTMLDialogElement.prototype.close;

describe("ConversationList deletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    HTMLDialogElement.prototype.showModal = function showModalMock() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function closeMock() {
      this.open = false;
    };

    getConversations.mockResolvedValue(firstPage);
    deleteConversation.mockResolvedValue(204);
  });

  afterEach(() => {
    cleanup();

    if (originalDialogShowModal) {
      HTMLDialogElement.prototype.showModal = originalDialogShowModal;
    } else {
      delete HTMLDialogElement.prototype.showModal;
    }

    if (originalDialogClose) {
      HTMLDialogElement.prototype.close = originalDialogClose;
    } else {
      delete HTMLDialogElement.prototype.close;
    }
  });

  async function beginDelete(title = "First conversation") {
    renderConversationList();
    await screen.findByRole("link", { name: title });
    fireEvent.click(
      screen.getByRole("button", { name: `More actions for ${title}` }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    return screen.findByRole("dialog", { name: "Delete conversation?" });
  }

  it("opens an accessible confirmation dialog identifying the conversation", async () => {
    const dialog = await beginDelete();

    expect(dialog.textContent).toContain(
      "Are you sure you want to delete “First conversation”?",
    );
    expect(dialog.textContent).toContain("This action cannot be undone.");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Cancel" }),
    );
    expect(deleteConversation).not.toHaveBeenCalled();
  });

  it("cancels deletion without making an API request", async () => {
    await beginDelete();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(deleteConversation).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "First conversation" }),
    ).not.toBeNull();
  });

  it("cancels deletion when the dialog receives an Escape cancel event", async () => {
    const dialog = await beginDelete();

    fireEvent(
      dialog,
      new Event("cancel", { bubbles: false, cancelable: true }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(deleteConversation).not.toHaveBeenCalled();
  });

  it("deletes the selected conversation after confirmation", async () => {
    await beginDelete();

    fireEvent.click(
      screen.getByRole("button", { name: "Delete conversation" }),
    );

    await waitFor(() => {
      expect(deleteConversation).toHaveBeenCalledTimes(1);
    });
    expect(deleteConversation).toHaveBeenCalledWith("conversation-1");

    await waitFor(() => {
      expect(
        screen.queryByRole("link", { name: "First conversation" }),
      ).toBeNull();
    });
    expect(
      screen.getByRole("link", { name: "Second conversation" }),
    ).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves focus to the empty state after deleting the final conversation", async () => {
    getConversations.mockResolvedValue({
      count: 1,
      next: null,
      previous: null,
      results: [
        { id: "conversation-1", title: "First conversation" },
      ],
    });

    await beginDelete();

    fireEvent.click(
      screen.getByRole("button", { name: "Delete conversation" }),
    );

    const emptyState = await screen.findByText(
      "No conversations yet. Start a new conversation to see it here.",
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(emptyState);
    });
    expect(deleteConversation).toHaveBeenCalledWith("conversation-1");
  });

  it("navigates to the chat index when the active conversation is deleted", async () => {
    renderConversationList("/chat/conversation-1");

    await screen.findByRole("link", { name: "First conversation" });
    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    await screen.findByRole("dialog", { name: "Delete conversation?" });

    fireEvent.click(
      screen.getByRole("button", { name: "Delete conversation" }),
    );

    await waitFor(() => {
      expect(screen.getByTestId("router-location").textContent).toBe("/chat");
    });
    expect(deleteConversation).toHaveBeenCalledWith("conversation-1");
  });

  it("keeps the conversation and shows an error when deletion fails", async () => {
    deleteConversation.mockRejectedValue(new Error("Network error"));

    await beginDelete();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete conversation" }),
    );

    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Unable to delete conversation",
    );
    expect(
      screen.getByRole("link", { name: "First conversation" }),
    ).not.toBeNull();
    expect(screen.getByRole("dialog")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Delete conversation" }).disabled,
    ).toBe(false);
  });

  it("prevents duplicate deletion requests while the first request is pending", async () => {
    let resolveDeletion;
    deleteConversation.mockReturnValue(
      new Promise((resolve) => {
        resolveDeletion = resolve;
      }),
    );

    await beginDelete();

    const confirmButton = screen.getByRole("button", {
      name: "Delete conversation",
    });

    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);

    expect(deleteConversation).toHaveBeenCalledTimes(1);
    expect(deleteConversation).toHaveBeenCalledWith("conversation-1");

    resolveDeletion(204);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});
