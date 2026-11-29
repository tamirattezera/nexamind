import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ChatPage from "./ChatPage";

describe("ChatPage welcome screen", () => {
  it("renders the welcome heading and supporting description", () => {
    render(<ChatPage />);

    expect(
      screen.getByRole("heading", {
        name: /a clearer space to think and create/i,
      }),
    ).toBeTruthy();

    expect(
      screen.getByText(/explore ideas, work through problems/i),
    ).toBeTruthy();
  });

  it("renders the conversation empty-state note and hides its decoration", () => {
    render(<ChatPage />);

    expect(
      screen.getByText("Your conversations will start here."),
    ).toBeTruthy();

    expect(screen.getByText("✳").getAttribute("aria-hidden")).toBe("true");
  });
});
