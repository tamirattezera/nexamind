import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import MessageItem from "./MessageItem";

describe("MessageItem", () => {
  it("renders a user message with its role label", () => {
    render(
      <ol>
        <MessageItem
          message={{ id: "1", role: "user", content: "Hello there" }}
        />
      </ol>,
    );

    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.getByText("Hello there")).toBeTruthy();
    expect(screen.getByRole("article", { name: "You message" })).toBeTruthy();
  });

  it("renders an assistant message with its role label", () => {
    render(
      <ol>
        <MessageItem
          message={{ id: "2", role: "assistant", content: "Hello!" }}
        />
      </ol>,
    );

    expect(screen.getByText("NexaMind")).toBeTruthy();
    expect(
      screen.getByRole("article", { name: "NexaMind message" }),
    ).toBeTruthy();
  });

  it("preserves multiline message content", () => {
    const content = "First line\nSecond line";

    render(
      <ol>
        <MessageItem
          message={{ id: "3", role: "assistant", content }}
        />
      </ol>,
    );

    expect(
      screen.getByText(
        (_, element) =>
          element.tagName === "P" && element.textContent === content,
      ),
    ).toBeTruthy();
  });

  it("provides a fallback label for an unknown role", () => {
    render(
      <ol>
        <MessageItem
          message={{ id: "4", role: "unknown", content: "A message" }}
        />
      </ol>,
    );

    expect(screen.getByText("Message")).toBeTruthy();
    expect(
      screen.getByRole("article", { name: "Message message" }),
    ).toBeTruthy();
  });
});
