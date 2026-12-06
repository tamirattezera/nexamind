import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useOutletContext } from "react-router-dom";
import LoginPage from "../../features/auth/pages/LoginPage";

vi.mock("../../features/auth/hooks/useAuth", () => ({
  default: vi.fn(),
}));

vi.mock("../../features/chat/services/conversationService", () => ({
  createFirstMessage: vi.fn(),
  deleteConversation: vi.fn(),
  getConversationMessages: vi.fn(),
  getConversations: vi.fn(() => new Promise(() => {})),
  sendConversationMessage: vi.fn(),
}));

import useAuth from "../../features/auth/hooks/useAuth";
import {
  deleteConversation,
  getConversationMessages,
  getConversations,
} from "../../features/chat/services/conversationService";
import ChatPage from "../../features/chat/pages/ChatPage";
import AppLayout from "./AppLayout";

const originalDialogShowModal = HTMLDialogElement.prototype.showModal;
const originalDialogClose = HTMLDialogElement.prototype.close;

function ChatWorkspaceProbe() {
  const { onConversationCreated } = useOutletContext();

  return (
    <>
      <h1>Chat workspace</h1>
      <button type="button" onClick={onConversationCreated}>
        Simulate conversation created
      </button>
    </>
  );
}

function RouterLocationProbe() {
  const location = useLocation();
  return <div data-testid="router-location">{location.pathname}</div>;
}

function renderAppLayout(initialEntry = "/chat", loginPage = <h1>Login page</h1>) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/chat" element={<ChatWorkspaceProbe />} />
          <Route
            path="/chat/:conversationId"
            element={<h1>Conversation workspace</h1>}
          />
          <Route path="/settings" element={<h1>Settings page</h1>} />
        </Route>
        <Route path="/login" element={loginPage} />
      </Routes>
    </MemoryRouter>,
  );
}

function openDesktopAccountMenu(container) {
  const menu = container.querySelector(".account-menu--desktop");
  const trigger = menu.querySelector(".account-menu-trigger");

  if (!trigger) {
    throw new Error("Desktop account menu trigger was not found.");
  }

  fireEvent.click(trigger);

  return within(menu);
}

describe("AppLayout account menu", () => {
  let mockLogout;

  beforeEach(() => {
    vi.clearAllMocks();
    mockLogout = vi.fn().mockResolvedValue({ revocationConfirmed: true });
    useAuth.mockReturnValue({
      logout: mockLogout,
      login: vi.fn(),
      isAuthenticating: false,
      user: { id: 4, email: "test@example.com" },
    });
  });

  it("refreshes the sidebar after a child route reports a new conversation", async () => {
    renderAppLayout();

    await waitFor(() => {
      expect(getConversations).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Simulate conversation created" }),
    );

    await waitFor(() => {
      expect(getConversations).toHaveBeenCalledTimes(2);
    });
  });

  it("shows the authenticated user's email and account actions", () => {
    const { container } = renderAppLayout();

    const menu = openDesktopAccountMenu(container);

    expect(menu.getAllByText("test@example.com").length).toBeGreaterThan(0);
    expect(menu.getByRole("link", { name: /settings/i })).not.toBeNull();
    expect(menu.getByRole("button", { name: /log out/i })).not.toBeNull();
  });

  it("navigates to settings from the account menu", () => {
    const { container } = renderAppLayout();

    const menu = openDesktopAccountMenu(container);
    fireEvent.click(menu.getByRole("link", { name: /settings/i }));

    expect(
      screen.getByRole("heading", { name: "Settings page" }),
    ).not.toBeNull();
  });

  it("logs out and redirects to login", () => {
    const { container } = renderAppLayout();

    const menu = openDesktopAccountMenu(container);
    fireEvent.click(menu.getByRole("button", { name: /log out/i }));

    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Login page" })).not.toBeNull();
  });

  it("shows a safe warning when server-side logout is unconfirmed", async () => {
    mockLogout.mockResolvedValue({ revocationConfirmed: false });
    const { container } = renderAppLayout("/chat", <LoginPage />);

    const menu = openDesktopAccountMenu(container);
    fireEvent.click(menu.getByRole("button", { name: /log out/i }));

    const warning = await screen.findByRole("alert");
    expect(warning.textContent).toBe(
      "You are signed out on this device, but server-side token revocation could not be confirmed.",
    );
    expect(screen.getByRole("heading", {
      name: "Sign in to your workspace",
    })).not.toBeNull();
  });
});

function isVisibleElement(element) {
  let current = element;

  while (current instanceof HTMLElement) {
    if (
      current.hasAttribute("hidden") ||
      current.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }

    const styles = window.getComputedStyle(current);

    if (
      styles.display === "none" ||
      styles.visibility === "hidden" ||
      styles.visibility === "collapse"
    ) {
      return false;
    }

    current = current.parentElement;
  }

  return true;
}
describe("AppLayout conversations section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({
      logout: vi.fn().mockResolvedValue({ revocationConfirmed: true }),
      login: vi.fn(),
      isAuthenticating: false,
      user: { id: 4, email: "test@example.com" },
    });
  });

  it("shows a searchable conversations panel by default", () => {
    renderAppLayout();

    const toggle = screen.getByRole("button", { name: /conversations/i });
    const search = screen.getByRole("searchbox", {
      name: "Search conversations",
    });

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(search).not.toBeNull();
  });

  it("collapses and expands the conversations panel accessibly", () => {
    renderAppLayout();

    const toggle = screen.getByRole("button", { name: /conversations/i });
    const panel = document.getElementById("conversation-list-panel");

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hasAttribute("hidden")).toBe(false);

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hasAttribute("hidden")).toBe(true);

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hasAttribute("hidden")).toBe(false);
  });
});

describe("AppLayout responsive navigation", () => {
  it("opens the drawer and closes it with Escape, restoring focus", () => {
    renderAppLayout();

    const openButton = screen.getByRole("button", {
      name: "Open navigation",
    });

    fireEvent.click(openButton);

    expect(openButton.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByRole("dialog", { name: "Main navigation" }),
    ).not.toBeNull();
    const navigation = screen.getByRole("dialog", {
      name: "Main navigation",
    });
    const closeButton = within(navigation).getByRole("button", {
      name: "Close navigation",
    });

    expect(document.activeElement).toBe(closeButton);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(openButton.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(openButton);
  });

  it("closes the drawer when the backdrop is clicked", () => {
    renderAppLayout();

    const openButton = screen.getByRole("button", {
      name: "Open navigation",
    });

    fireEvent.click(openButton);
    const backdrop = document.querySelector(".mobile-nav-backdrop");

    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop);

    expect(openButton.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(openButton);
  });

  it("traps keyboard focus inside the open navigation drawer", () => {
    renderAppLayout();

    const openButton = screen.getByRole("button", {
      name: "Open navigation",
    });

    fireEvent.click(openButton);

    const navigation = screen.getByRole("dialog", {
      name: "Main navigation",
    });

    const desktopAccountMenu = navigation.querySelector(
      ".account-menu--desktop",
    );
    const hiddenAccountTrigger = desktopAccountMenu.querySelector("summary");

    // Simulate the responsive CSS hiding the desktop account menu.
    desktopAccountMenu.style.display = "none";

    const focusable = Array.from(
      navigation.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (element) =>
        isVisibleElement(element) &&
        (!element.closest("details:not([open])") ||
          element.matches("details:not([open]) > summary")),
    );

    expect(focusable).not.toContain(hiddenAccountTrigger);
    const firstElement = focusable[0];
    const lastElement = focusable[focusable.length - 1];

    lastElement.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(firstElement);

    firstElement.focus();
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastElement);
  });

  it("makes the workspace inert while navigation is open", () => {
    const { container } = renderAppLayout();

    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    const workspace = container.querySelector("main.workspace");
    const backdrop = container.querySelector(".mobile-nav-backdrop");

    expect(workspace.hasAttribute("inert")).toBe(true);
    expect(backdrop.getAttribute("aria-hidden")).toBe("true");
    expect(backdrop.tabIndex).toBe(-1);
  });

  it("closes the drawer after navigating through the brand link", () => {
    renderAppLayout("/settings");

    const openButton = screen.getByRole("button", {
      name: "Open navigation",
    });

    fireEvent.click(openButton);
    fireEvent.click(screen.getByRole("link", { name: "NexaMind home" }));

    expect(
      screen.getByRole("heading", { name: "Chat workspace" }),
    ).not.toBeNull();
    expect(openButton.getAttribute("aria-expanded")).toBe("false");
  });
});


describe("AppLayout conversation deletion lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    HTMLDialogElement.prototype.showModal = function showModalMock() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function closeMock() {
      this.open = false;
    };
    useAuth.mockReturnValue({
      logout: vi.fn().mockResolvedValue({ revocationConfirmed: true }),
      login: vi.fn(),
      isAuthenticating: false,
      user: { id: 4, email: "test@example.com" },
    });
  });

  afterEach(() => {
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

  it("returns to the welcome screen after deleting the active conversation", async () => {
    getConversations.mockResolvedValue({
      count: 1,
      next: null,
      previous: null,
      results: [
        { id: "conversation-1", title: "First conversation" },
      ],
    });
    getConversationMessages.mockResolvedValue({
      results: [],
      next: null,
      has_more: false,
    });
    deleteConversation.mockResolvedValue({});

    render(
      <MemoryRouter initialEntries={["/chat/conversation-1"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/chat/:conversationId" element={<ChatPage />} />
          </Route>
        </Routes>
        <RouterLocationProbe />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("link", { name: "First conversation" }),
    ).not.toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for First conversation",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    expect(
      await screen.findByRole("dialog", { name: "Delete conversation?" }),
    ).not.toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Delete conversation" }),
    );

    await waitFor(() => {
      expect(deleteConversation).toHaveBeenCalledWith("conversation-1");
      expect(
        screen.getByTestId("router-location").textContent,
      ).toBe("/chat");
    });

    expect(
      await screen.findByRole("heading", {
        name: /a clearer space/i,
      }),
    ).not.toBeNull();

    expect(
      screen.queryByRole("link", { name: "First conversation" }),
    ).toBeNull();
  });
});
