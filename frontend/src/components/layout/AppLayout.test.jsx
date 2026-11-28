import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../../features/auth/hooks/useAuth", () => ({
  default: vi.fn(),
}));

import useAuth from "../../features/auth/hooks/useAuth";
import AppLayout from "./AppLayout";

function renderAppLayout() {
  return render(
    <MemoryRouter initialEntries={["/chat"]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/chat" element={<h1>Chat workspace</h1>} />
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

    expect(screen.getByRole("heading", { name: "Settings page" })).not.toBeNull();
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
