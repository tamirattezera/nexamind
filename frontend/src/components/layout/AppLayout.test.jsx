import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useOutletContext } from "react-router-dom";

vi.mock("../../features/auth/hooks/useAuth", () => ({
  default: vi.fn(),
}));

vi.mock("../../features/chat/services/conversationService", () => ({
  getConversations: vi.fn(() => new Promise(() => {})),
}));

import useAuth from "../../features/auth/hooks/useAuth";
import { getConversations } from "../../features/chat/services/conversationService";
import AppLayout from "./AppLayout";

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

function renderAppLayout(initialEntry = "/chat") {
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
        <Route path="/login" element={<h1>Login page</h1>} />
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
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({
      logout: vi.fn(),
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
    const { logout } = useAuth();

    const menu = openDesktopAccountMenu(container);
    fireEvent.click(menu.getByRole("button", { name: /log out/i }));

    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Login page" })).not.toBeNull();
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
