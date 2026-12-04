import { useLayoutEffect, useRef } from "react";

import MessageItem from "./MessageItem";
import "./MessageHistory.css";

function hasOlderMessagesBeenPrepended(previousMessages, nextMessages) {
  if (
    previousMessages.length === 0 ||
    nextMessages.length <= previousMessages.length
  ) {
    return false;
  }

  const firstPreviousIndex = nextMessages.findIndex(
    (message) => message.id === previousMessages[0].id,
  );

  if (firstPreviousIndex <= 0) {
    return false;
  }

  return previousMessages.every(
    (message, index) =>
      nextMessages[firstPreviousIndex + index]?.id === message.id,
  );
}
function MessageHistory({
  messages,
  isLoading,
  isLoadingOlder,
  hasMore,
  error,
  olderError,
  onLoadOlder,
  onRetry,
}) {
  const scrollContainerRef = useRef(null);
  const pendingScrollRef = useRef(null);
  const previousMessagesRef = useRef(messages);

  useLayoutEffect(() => {
    if (pendingScrollRef.current) {
      const previousScroll = pendingScrollRef.current;
      const messagesChanged = previousMessagesRef.current !== messages;

      if (
        messagesChanged &&
        hasOlderMessagesBeenPrepended(
          previousMessagesRef.current,
          messages,
        )
      ) {
        const container = scrollContainerRef.current;

        if (container) {
          container.scrollTop +=
            container.scrollHeight - previousScroll.scrollHeight;
        }

        pendingScrollRef.current = null;
      } else if (messagesChanged && isLoadingOlder) {
        // Exclude concurrent appends from the eventual prepend adjustment.
        const container = scrollContainerRef.current;

        if (container) {
          previousScroll.scrollHeight = container.scrollHeight;
        }
      } else if (!isLoadingOlder) {
        pendingScrollRef.current = null;
      }
    }

    previousMessagesRef.current = messages;
  }, [messages, olderError, isLoadingOlder]);

  async function handleLoadOlder() {
    const container = scrollContainerRef.current;

    if (!container || isLoadingOlder || pendingScrollRef.current) return;

    pendingScrollRef.current = {
      scrollHeight: container.scrollHeight,
    };

    await onLoadOlder();
  }

  if (isLoading) {
    return (
      <section
        className="message-history message-history--state"
        aria-label="Conversation history"
        aria-busy="true"
      >
        <p className="message-history__status" role="status">
          Loading messages...
        </p>
      </section>
    );
  }

  if (error) {
    return (
      <section
        className="message-history message-history--state"
        aria-label="Conversation history"
      >
        <div className="message-history__error" role="alert">
          <p>Unable to load this conversation.</p>
          <button
            className="message-history__button"
            type="button"
            onClick={onRetry}
          >
            Try again
          </button>
        </div>
      </section>
    );
  }

  if (messages.length === 0) {
    return (
      <section
        className="message-history message-history--state"
        aria-label="Conversation history"
      >
        <p className="message-history__empty">
          No messages yet. Start the conversation when you're ready.
        </p>
      </section>
    );
  }

  return (
    <section className="message-history" aria-label="Conversation history">
      <div
        className="message-history__scroll"
        ref={scrollContainerRef}
        tabIndex={0}
        role="region"
        aria-label="Messages"
        aria-busy={isLoadingOlder}
      >
        {isLoadingOlder && (
          <p className="message-history__visually-hidden" role="status">
            Loading older messages...
          </p>
        )}

        {hasMore && (
          <div className="message-history__pagination">
            <button
              className="message-history__button"
              type="button"
              onClick={handleLoadOlder}
              disabled={isLoadingOlder}
            >
              {isLoadingOlder
                ? "Loading older messages..."
                : "Load older messages"}
            </button>
          </div>
        )}

        {olderError && (
          <p className="message-history__older-error" role="alert">
            Unable to load older messages. Please try again.
          </p>
        )}

        <ol className="message-history__list">
          {messages.map((message) => (
            <MessageItem key={message.id} message={message} />
          ))}
        </ol>
      </div>
    </section>
  );
}

export default MessageHistory;
