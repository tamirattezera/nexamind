import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import AccountMenu from "./AccountMenu";

function renderAccountMenu(props = {}) {
  return render(
    <MemoryRouter>
      <AccountMenu
        user={{ email: "tame@example.com" }}
        onLogout={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  );
}

function openAccountMenu(container) {
  const details = container.querySelector("details");
  fireEvent.click(within(details).getByText("NexaMind account"));
  return within(details);
}

describe("AccountMenu", () => {
  it("shows the signed-in user's email and generated avatar initial", () => {
    const { container } = renderAccountMenu();

    expect(container.querySelector(".account-menu-email").textContent).toBe("tame@example.com");
    expect(container.querySelector(".account-avatar").textContent).toBe("T");
  });

  it("opens the account popover with account identity", () => {
    const { container } = renderAccountMenu();

    const menu = openAccountMenu(container);

    expect(container.querySelector("details").open).toBe(true);
    expect(menu.getByText("Your account")).toBeTruthy();
    expect(container.querySelector(".account-menu-profile-email").textContent).toBe("tame@example.com");
  });

  it("links to Profile and Settings without a direct Archived Chats link", () => {
    const { container } = renderAccountMenu();

    const menu = openAccountMenu(container);

    expect(menu.getByRole("link", { name: /Profile/ }).getAttribute("href"))
      .toBe("/profile");
    expect(menu.getByRole("link", { name: /Settings/ }).getAttribute("href"))
      .toBe("/settings");
    expect(menu.queryByRole("link", { name: /Archived Chats/ })).toBeNull();
  });

  it("closes the popover after selecting a navigation link", () => {
    const { container } = renderAccountMenu();

    const menu = openAccountMenu(container);
    fireEvent.click(menu.getByRole("link", { name: /Settings/ }));

    expect(container.querySelector("details").open).toBe(false);
  });

  it("closes the popover and invokes the existing logout handler", () => {
    const onLogout = vi.fn();
    const { container } = renderAccountMenu({ onLogout });

    const menu = openAccountMenu(container);
    fireEvent.click(menu.getByRole("button", { name: /Log out/ }));

    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(container.querySelector("details").open).toBe(false);
  });

  it("uses a safe fallback when no user email is available", () => {
    const { container } = renderAccountMenu({ user: null });

    expect(container.querySelector(".account-menu-profile-title").textContent).toBe("Your account");
    expect(container.querySelector(".account-avatar").textContent).toBe("N");
  });
});
