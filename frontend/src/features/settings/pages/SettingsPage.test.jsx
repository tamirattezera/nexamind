import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import SettingsPage from "./SettingsPage";

function renderSettingsPage() {
  return render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>,
  );
}

describe("SettingsPage", () => {
  it("renders the Settings heading", () => {
    renderSettingsPage();

    expect(
      screen.getByRole("heading", { name: "Settings" }),
    ).toBeTruthy();
  });

  it("renders the Data Controls section", () => {
    renderSettingsPage();

    expect(
      screen.getByRole("heading", { name: "Data Controls" }),
    ).toBeTruthy();
  });

  it("links to archived conversations with an accessible name", () => {
    renderSettingsPage();

    const archivedLink = screen.getByRole("link", {
      name: /Archived Chats/,
    });

    expect(archivedLink.getAttribute("href")).toBe("/archived");
  });
});
