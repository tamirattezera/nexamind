import { useLayoutEffect, useRef, useState } from "react";

function MessageComposer({
  status = "idle",
  error = null,
  onSubmit,
  onRetry,
  onReset,
}) {
  const [draft, setDraft] = useState("");
  const textareaRef = useRef(null);
  const retryButtonRef = useRef(null);
  const previousStatusRef = useRef(status);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;

    if (!textarea) return;

    const minHeight = 48;
    const maxHeight = 180;

    textarea.style.height = "auto";

    const contentHeight = textarea.scrollHeight;
    const nextHeight = Math.min(
      Math.max(contentHeight, minHeight),
      maxHeight,
    );

    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY =
      contentHeight > maxHeight ? "auto" : "hidden";
  }, [draft]);

  useLayoutEffect(() => {
    if (
      status === "error" &&
      previousStatusRef.current !== "error"
    ) {
      retryButtonRef.current?.focus();
    }

    previousStatusRef.current = status;
  }, [status]);

  const isSubmitting = status === "submitting";
  const isProcessing = status === "processing";
  const isError = status === "error";
  const isLocked = isSubmitting || isProcessing || isError;
  const errorCode =
    error?.response?.data?.error?.code ??
    error?.response?.data?.code ??
    error?.code;
  const isArchivedError =
    errorCode === "CONVERSATION_ARCHIVED";

  async function handleSubmit(event) {
    event.preventDefault();

    const content = draft.trim();

    if (!content || isLocked) return;

    const response = await onSubmit(content);

    if (response?.status === 200 || response?.status === 201) {
      setDraft("");
    }
  }

  async function handleRetry() {
    const response = await onRetry();

    if (response?.status === 200 || response?.status === 201) {
      setDraft("");
    }
  }

  function handleKeyDown(event) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  let statusMessage = "";

  if (isSubmitting) {
    statusMessage = "Sending your message...";
  } else if (isProcessing) {
    statusMessage = "Your message is still being processed.";
  }

  return (
    <section className="message-composer" aria-label="Message composer">
      {statusMessage && (
        <p className="message-composer__status" role="status">
          {statusMessage}
        </p>
      )}

      {isError && (
        <div className="message-composer__error" role="alert">
          <p>
            {isArchivedError
              ? "This conversation is archived. Restore it from Archived before sending a new message."
              : "Your message couldn't be sent. You can retry the original message or edit it."}
          </p>

          {errorCode && (
            <span className="message-composer__error-code">
              {errorCode}
            </span>
          )}

          <div className="message-composer__error-actions">
            <button
              ref={retryButtonRef}
              className="message-composer__secondary-button"
              type="button"
              onClick={handleRetry}
            >
              Retry
            </button>

            <button
              className="message-composer__secondary-button"
              type="button"
              onClick={onReset}
            >
              Edit message
            </button>
          </div>
        </div>
      )}

      <form
        className="message-composer__form"
        onSubmit={handleSubmit}
        aria-busy={isSubmitting || isProcessing}
      >
        <label className="message-composer__label" htmlFor="message-draft">
          Message
        </label>

        <textarea
          id="message-draft"
          ref={textareaRef}
          className="message-composer__textarea"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask NexaMind anything..."
          rows={1}
          disabled={isLocked}
          aria-describedby="message-composer-hint"
        />

        <div className="message-composer__footer">
          <p className="message-composer__hint" id="message-composer-hint">
            Enter to send · Shift+Enter for a new line
          </p>

          {isProcessing ? (
            <button
              className="message-composer__send-button"
              type="button"
              onClick={handleRetry}
            >
              Check again
            </button>
          ) : (
            <button
              className="message-composer__send-button"
              type="submit"
              disabled={isLocked || !draft.trim()}
            >
              {isSubmitting ? "Sending..." : "Send"}
              <span aria-hidden="true">↑</span>
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

export default MessageComposer;
