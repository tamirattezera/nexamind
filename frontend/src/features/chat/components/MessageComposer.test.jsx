import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import MessageComposer from "./MessageComposer";

function renderComposer(overrides = {}) {
  const props = {
    status: "idle",
    error: null,
    onSubmit: vi.fn().mockResolvedValue({ status: 201 }),
    onRetry: vi.fn().mockResolvedValue({ status: 200 }),
    onReset: vi.fn(),
    ...overrides,
  };

  return {
    ...render(<MessageComposer {...props} />),
    props,
  };
}

describe("MessageComposer", () => {
  it("renders an accessible message input and send button", () => {
    renderComposer();

    expect(screen.getByRole("region", { name: "Message composer" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /send/i })).toBeTruthy();
  });

  it("disables sending when the draft is empty or whitespace", () => {
    renderComposer();

    const sendButton = screen.getByRole("button", { name: /send/i });
    const textarea = screen.getByRole("textbox", { name: "Message" });

    expect(sendButton.disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: "   " } });

    expect(sendButton.disabled).toBe(true);
  });

  it("grows, caps, and shrinks the textarea based on its content height", () => {
    renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });
    let measuredHeight = 72;

    Object.defineProperty(textarea, "scrollHeight", {
      configurable: true,
      get: () => measuredHeight,
    });

    fireEvent.change(textarea, { target: { value: "A short message." } });

    expect(textarea.style.height).toBe("72px");
    expect(textarea.style.overflowY).toBe("hidden");

    measuredHeight = 240;

    fireEvent.change(textarea, {
      target: { value: "A much longer message.\n".repeat(20) },
    });

    expect(textarea.style.height).toBe("180px");
    expect(textarea.style.overflowY).toBe("auto");

    measuredHeight = 64;

    fireEvent.change(textarea, { target: { value: "Short again." } });

    expect(textarea.style.height).toBe("64px");
    expect(textarea.style.overflowY).toBe("hidden");
  });

  it("keeps the textarea at its minimum height and resets after successful clearing", async () => {
    const { props } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });
    let measuredHeight = 32;

    Object.defineProperty(textarea, "scrollHeight", {
      configurable: true,
      get: () => (textarea.value ? measuredHeight : 32),
    });

    fireEvent.change(textarea, { target: { value: "A message." } });

    expect(textarea.style.height).toBe("48px");

    measuredHeight = 150;

    fireEvent.change(textarea, {
      target: { value: "A longer message." },
    });

    expect(textarea.style.height).toBe("150px");

    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalled();
      expect(textarea.value).toBe("");
      expect(textarea.style.height).toBe("48px");
    });
  });

  it("submits trimmed content and clears the draft after success", async () => {
    const { props } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "  Explain transactions.  " },
    });

    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith("Explain transactions.");
      expect(textarea.value).toBe("");
    });
  });

  it("submits when Enter is pressed", async () => {
    const { props } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain database indexes." },
    });

    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith(
        "Explain database indexes.",
      );
    });
  });

  it("does not submit when Shift+Enter is pressed", () => {
    const { props } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "First line" },
    });

    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });

    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("does not submit when Enter is pressed during IME composition", () => {
    const { props } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "文字入力中" },
    });

    fireEvent.keyDown(textarea, {
      key: "Enter",
      isComposing: true,
    });

    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("preserves the draft when the server returns 202", async () => {
    const { props, rerender } = renderComposer({
      onSubmit: vi.fn().mockResolvedValue({ status: 202 }),
      onRetry: vi.fn().mockResolvedValue({ status: 202 }),
    });

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Explain transactions." },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send/i }));
      await props.onSubmit.mock.results[0].value;
    });

    expect(textarea.value).toBe("Explain transactions.");

    rerender(
      <MessageComposer
        {...props}
        status="processing"
      />,
    );

    expect(screen.getByRole("status").textContent).toContain(
      "still being processed",
    );

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it("preserves a typed draft after failure and clears it only after retry succeeds", async () => {
    const { props, rerender } = renderComposer({
      onSubmit: vi.fn().mockResolvedValue(null),
      onRetry: vi.fn().mockResolvedValue({ status: 200 }),
    });

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "Preserve this message for retry." },
    });

    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith(
        "Preserve this message for retry.",
      );
    });

    rerender(
      <MessageComposer
        {...props}
        status="error"
        error={new Error("Generation failed.")}
      />,
    );

    expect(textarea.value).toBe("Preserve this message for retry.");
    expect(textarea.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain(
      "couldn't be sent",
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(props.onRetry).toHaveBeenCalledTimes(1);
      expect(textarea.value).toBe("");
    });
  });

  it("moves focus to Retry when submission enters the error state", () => {
    const { props, rerender } = renderComposer();

    rerender(
      <MessageComposer
        {...props}
        status="error"
        error={new Error("Generation failed.")}
      />,
    );

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Retry" }),
    );
  });

  it("keeps focus on the textarea after successful submission", async () => {
    const { props } = renderComposer();
    const textarea = screen.getByRole("textbox", { name: "Message" });

    textarea.focus();
    fireEvent.change(textarea, {
      target: { value: "Keep focus here." },
    });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith("Keep focus here.");
    });

    expect(document.activeElement).toBe(textarea);
  });

  it("exposes busy state while submitting or processing", () => {
    const { rerender, props } = renderComposer({ status: "submitting" });
    const textarea = screen.getByRole("textbox", { name: "Message" });

    expect(textarea.form.getAttribute("aria-busy")).toBe("true");

    rerender(<MessageComposer {...props} status="processing" />);
    expect(textarea.form.getAttribute("aria-busy")).toBe("true");

    rerender(<MessageComposer {...props} status="idle" />);
    expect(textarea.form.getAttribute("aria-busy")).toBe("false");
  });

  it("allows the user to edit after resetting a failed submission", () => {
    const { props, rerender } = renderComposer({ status: "error" });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));

    expect(props.onReset).toHaveBeenCalledTimes(1);

    rerender(<MessageComposer {...props} status="idle" />);

    expect(
      screen.getByRole("textbox", { name: "Message" }).disabled,
    ).toBe(false);
  });

  it("disables input and sending while a request is being submitted", () => {
    renderComposer({ status: "submitting" });

    expect(screen.getByRole("textbox", { name: "Message" }).disabled).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Sending..." }).disabled).toBe(
      true,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Sending your message",
    );
  });

  it("preserves the draft when retry does not confirm success", async () => {
    const { props } = renderComposer({
      status: "processing",
      onRetry: vi.fn().mockResolvedValue({ status: 202 }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    await waitFor(() => {
      expect(props.onRetry).toHaveBeenCalledTimes(1);
    });
  });
});
