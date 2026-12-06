import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";

import {
  deleteConversation,
  getArchivedConversations,
  updateConversation,
} from "../services/conversationService";
import ArchivedConversationsPage from "./ArchivedConversationsPage";

vi.mock("../services/conversationService", () => ({
  deleteConversation: vi.fn(),
  getArchivedConversations: vi.fn(),
  updateConversation: vi.fn(),
}));

const firstPage = {
  count: 2,
  next: "next-page",
  previous: null,
  results: [
    {
      id: "archived-1",
      title: "Archived first conversation",
      is_archived: true,
    },
  ],
};

const secondPage = {
  count: 2,
  next: null,
  previous: "previous-page",
  results: [
    {
      id: "archived-2",
      title: "Archived second conversation",
      is_archived: true,
    },
  ],
};

function renderArchivedPage(onConversationRestored = vi.fn()) {
  return render(
    <MemoryRouter initialEntries={["/archived"]}>
      <Routes>
        <Route
          element={
            <Outlet context={{ onConversationRestored }} />
          }
        >
          <Route
            path="/archived"
            element={<ArchivedConversationsPage />}
          />
        </Route>
        <Route
          path="/chat/:conversationId"
          element={<h1>Conversation history</h1>}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ArchivedConversationsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getArchivedConversations.mockResolvedValue(firstPage);
    updateConversation.mockResolvedValue({ is_archived: false });
    deleteConversation.mockResolvedValue(204);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads and displays archived conversations", async () => {
    renderArchivedPage();

    expect(
      await screen.findByRole("heading", {
        name: "Archived first conversation",
      }),
    ).not.toBeNull();

    expect(getArchivedConversations).toHaveBeenCalledWith();
  });

  it("opens an archived conversation so its history remains readable", async () => {
    renderArchivedPage();

    fireEvent.click(
      await screen.findByRole("link", {
        name: "Archived first conversation",
      }),
    );

    expect(
      await screen.findByRole("heading", {
        name: "Conversation history",
      }),
    ).not.toBeNull();
  });

  it("restores a conversation and refreshes the active sidebar", async () => {
    const onConversationRestored = vi.fn();
    renderArchivedPage(onConversationRestored);

    fireEvent.click(
      await screen.findByRole("button", { name: "Restore" }),
    );

    await waitFor(() => {
      expect(updateConversation).toHaveBeenCalledWith("archived-1", {
        is_archived: false,
      });
    });

    expect(onConversationRestored).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("heading", {
        name: "Archived first conversation",
      }),
    ).toBeNull();
  });

  it("restores only the selected conversation when multiple conversations are archived", async () => {
    const onConversationRestored = vi.fn();

    getArchivedConversations.mockResolvedValueOnce({
      ...firstPage,
      count: 2,
      results: [
        ...firstPage.results,
        {
          id: "archived-2",
          title: "Archived second conversation",
          is_archived: true,
        },
      ],
    });

    renderArchivedPage(onConversationRestored);

    await screen.findByRole("heading", {
      name: "Archived first conversation",
    });
    await screen.findByRole("heading", {
      name: "Archived second conversation",
    });

    const restoreButtons = screen.getAllByRole("button", {
      name: "Restore",
    });
    fireEvent.click(restoreButtons[0]);

    await waitFor(() => {
      expect(updateConversation).toHaveBeenCalledWith("archived-1", {
        is_archived: false,
      });
    });

    expect(
      screen.queryByRole("heading", {
        name: "Archived first conversation",
      }),
    ).toBeNull();

    expect(
      screen.getByRole("heading", {
        name: "Archived second conversation",
      }),
    ).not.toBeNull();

    expect(onConversationRestored).toHaveBeenCalledTimes(1);
  });

  it("does not refresh the active sidebar when restoration fails", async () => {
    const onConversationRestored = vi.fn();
    updateConversation.mockRejectedValueOnce(new Error("Network error"));

    renderArchivedPage(onConversationRestored);

    fireEvent.click(
      await screen.findByRole("button", { name: "Restore" }),
    );

    expect(await screen.findByRole("alert")).not.toBeNull();

    expect(
      screen.getByRole("heading", {
        name: "Archived first conversation",
      }),
    ).not.toBeNull();

    expect(onConversationRestored).not.toHaveBeenCalled();
  });

  it("keeps the conversation visible and reports a restore failure", async () => {
    updateConversation.mockRejectedValueOnce(new Error("Network error"));
    renderArchivedPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Restore" }),
    );

    expect(
      await screen.findByRole("alert"),
    ).not.toBeNull();

    expect(
      screen.getByRole("heading", {
        name: "Archived first conversation",
      }),
    ).not.toBeNull();
  });

  it("loads and appends the next archived page", async () => {
    getArchivedConversations
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    renderArchivedPage();

    await screen.findByRole("heading", {
      name: "Archived first conversation",
    });

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(
      await screen.findByRole("heading", {
        name: "Archived second conversation",
      }),
    ).not.toBeNull();

    expect(getArchivedConversations).toHaveBeenNthCalledWith(2, {
      page: 2,
    });
  });

  it("deletes a conversation after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderArchivedPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete" }),
    );

    await waitFor(() => {
      expect(deleteConversation).toHaveBeenCalledWith("archived-1");
    });

    expect(
      screen.queryByRole("heading", {
        name: "Archived first conversation",
      }),
    ).toBeNull();
  });

  it("does not delete when confirmation is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderArchivedPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete" }),
    );

    expect(deleteConversation).not.toHaveBeenCalled();
  });

  it("offers retry when the archived list cannot be loaded", async () => {
    getArchivedConversations.mockRejectedValueOnce(
      new Error("Network error"),
    );
    renderArchivedPage();

    expect(
      await screen.findByText("Unable to load archived conversations."),
    ).not.toBeNull();

    getArchivedConversations.mockResolvedValueOnce(firstPage);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", {
        name: "Archived first conversation",
      }),
    ).not.toBeNull();
  });
});
