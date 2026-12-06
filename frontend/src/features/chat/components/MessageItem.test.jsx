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

  it("renders HTML-looking content as literal text", () => {
    const content = '<script>alert("xss")</script>';

    const { container } = render(
      <ol>
        <MessageItem
          message={{ id: "5", role: "assistant", content }}
        />
      </ol>,
    );

    expect(screen.getByText(content)).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
  });

  it("does not create elements from image event-handler payloads", () => {
    const content = '<img src=x onerror=alert("xss")>';

    const { container } = render(
      <ol>
        <MessageItem
          message={{ id: "6", role: "assistant", content }}
        />
      </ol>,
    );

    expect(screen.getByText(content)).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps javascript URLs as ordinary message text", () => {
    const content = 'javascript:alert("xss")';

    const { container } = render(
      <ol>
        <MessageItem
          message={{ id: "7", role: "assistant", content }}
        />
      </ol>,
    );

    expect(screen.getByText(content)).toBeTruthy();
    expect(container.querySelector("a")).toBeNull();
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
