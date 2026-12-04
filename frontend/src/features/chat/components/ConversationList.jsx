import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { getConversations } from "../services/conversationService";

function ConversationList({ refreshKey = 0 }) {
  const [conversations, setConversations] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const isMountedRef = useRef(false);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let isActive = true;

    async function loadInitialConversations() {
      setLoading(true);
      setError("");

      try {
        const data = await getConversations();

        if (!isActive) return;

        setConversations(data.results);
        setHasMore(Boolean(data.next));
        setPage(1);
      } catch {
        if (isActive) {
          setError("Unable to load your conversations.");
        }
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    }

    loadInitialConversations();

    return () => {
      isActive = false;
    };
  }, [refreshKey, retryCount]);

  async function handleLoadMore() {
    if (!isMountedRef.current || loadingMoreRef.current) return;

    loadingMoreRef.current = true;
    const nextPage = page + 1;

    setLoadingMore(true);
    setLoadMoreError("");

    try {
      const data = await getConversations({ page: nextPage });

      if (!isMountedRef.current) return;

      setConversations((current) => [...current, ...data.results]);
      setPage(nextPage);
      setHasMore(Boolean(data.next));
    } catch {
      if (isMountedRef.current) {
        setLoadMoreError("Unable to load more conversations.");
      }
    } finally {
      loadingMoreRef.current = false;

      if (isMountedRef.current) {
        setLoadingMore(false);
      }
    }
  }

  if (loading) {
    return (
      <p className="conversation-list-status" role="status">
        Loading conversations...
      </p>
    );
  }

  if (error) {
    return (
      <div className="conversation-list-status" role="alert">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => setRetryCount((count) => count + 1)}
        >
          Try again
        </button>
      </div>
    );
  }

  if (conversations.length === 0) {
    return (
      <p className="conversation-list-status">
        No conversations yet. Start a new conversation to see it here.
      </p>
    );
  }

  return (
    <div className="conversation-list">
      <ul className="conversation-list-items">
        {conversations.map((conversation) => (
          <li key={conversation.id}>
            <NavLink
              className={({ isActive }) =>
                `conversation-list-link${isActive ? " conversation-list-link--active" : ""}`
              }
              to={`/chat/${conversation.id}`}
              title={conversation.title}
            >
              {conversation.title}
            </NavLink>
          </li>
        ))}
      </ul>

      {hasMore && (
        <div className="conversation-list-pagination">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={loadingMore}
          >
            {loadingMore ? "Loading..." : "Load more"}
          </button>

          {loadMoreError && <p role="alert">{loadMoreError}</p>}
        </div>
      )}
    </div>
  );
}

export default ConversationList;
