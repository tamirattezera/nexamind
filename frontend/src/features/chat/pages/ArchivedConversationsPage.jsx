import { useEffect, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import {
  deleteConversation,
  getArchivedConversations,
  updateConversation,
} from "../services/conversationService";

function ArchivedConversationsPage() {
  const { onConversationRestored } = useOutletContext();
  const [conversations, setConversations] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const loadingMoreRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function loadArchived() {
      setLoading(true);
      setError("");

      try {
        const data = await getArchivedConversations();

        if (!active) return;

        setConversations(data.results);
        setHasMore(Boolean(data.next));
        setPage(1);
      } catch {
        if (active) {
          setError("Unable to load archived conversations.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadArchived();

    return () => {
      active = false;
    };
  }, [retryCount]);

  async function handleLoadMore() {
    if (loadingMoreRef.current) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    setActionError("");

    const nextPage = page + 1;

    try {
      const data = await getArchivedConversations({ page: nextPage });

      if (!mountedRef.current) return;

      setConversations((current) => [...current, ...data.results]);
      setPage(nextPage);
      setHasMore(Boolean(data.next));
    } catch {
      if (mountedRef.current) {
        setActionError("Unable to load more archived conversations.");
      }
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current) setLoadingMore(false);
    }
  }

  async function handleRestore(conversation) {
    if (busyId) return;

    setBusyId(conversation.id);
    setActionError("");

    try {
      await updateConversation(conversation.id, { is_archived: false });

      if (mountedRef.current) {
        setConversations((current) =>
          current.filter((item) => item.id !== conversation.id),
        );
        onConversationRestored?.();
      }
    } catch {
      if (mountedRef.current) {
        setActionError(
          `Unable to restore "${conversation.title}". Please try again.`,
        );
      }
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  }

  async function handleDelete(conversation) {
    if (busyId) return;

    const confirmed = window.confirm(
      `Permanently delete "${conversation.title}"? This action cannot be undone.`,
    );

    if (!confirmed) return;

    setBusyId(conversation.id);
    setActionError("");

    try {
      await deleteConversation(conversation.id);

      if (mountedRef.current) {
        setConversations((current) =>
          current.filter((item) => item.id !== conversation.id),
        );
      }
    } catch {
      if (mountedRef.current) {
        setActionError(
          `Unable to delete "${conversation.title}". Please try again.`,
        );
      }
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  }

  return (
    <section className="mx-auto w-full max-w-[920px] p-[clamp(28px,6vw,64px)]" aria-labelledby="archived-title">
      <header className="mb-8">
        <p className="mb-2.5 text-[11px] font-bold tracking-[1.4px] text-accent">YOUR WORKSPACE</p>
        <h1 id="archived-title" className="mb-2.5 text-[clamp(26px,4vw,36px)] text-primary-text">Archived conversations</h1>
        <p className="m-0 leading-[1.7] text-secondary-text">
          Conversations you archive stay here until you restore or delete them.
        </p>
      </header>

      {actionError && (
        <p className="mb-[18px] text-danger" role="alert">
          {actionError}
        </p>
      )}

      {loading ? (
        <p className="text-secondary-text leading-[1.7]" role="status">
          Loading archived conversations...
        </p>
      ) : error ? (
        <div className="text-secondary-text leading-[1.7]" role="alert">
          <p>{error}</p>
          <button className="rounded-lg border border-default-border bg-raised-bg px-3 py-2 text-xs text-primary-text hover:border-accent focus-visible:outline-2 focus-visible:outline-focus-ring" type="button" onClick={() => setRetryCount((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : conversations.length === 0 ? (
        <p className="text-secondary-text leading-[1.7]">
          No archived conversations. Conversations you archive will appear
          here.
        </p>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {conversations.map((conversation) => (
              <li className="flex min-w-0 flex-col items-start justify-between gap-5 rounded-xl border border-default-border bg-raised-bg p-[18px] min-[601px]:flex-row min-[601px]:items-center" key={conversation.id}>
                <div className="min-w-0">
                  <h2 className="mb-[5px] break-words text-[15px] text-primary-text">
                    <Link to={`/chat/${conversation.id}`}>
                      {conversation.title}
                    </Link>
                  </h2>
                  <p className="m-0 text-xs leading-[1.7] text-secondary-text">
                    Archived conversation
                  </p>
                </div>

                <div className="flex shrink-0 gap-2">
                  <button
                    className="rounded-lg border border-default-border bg-raised-bg px-3 py-2 text-xs text-primary-text hover:border-accent focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-wait disabled:opacity-60"
                    type="button"
                    disabled={busyId === conversation.id}
                    onClick={() => handleRestore(conversation)}
                  >
                    {busyId === conversation.id ? "Working..." : "Restore"}
                  </button>
                  <button
                    className="rounded-lg border border-danger-border bg-raised-bg px-3 py-2 text-xs text-danger hover:border-danger focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-wait disabled:opacity-60"
                    type="button"
                    disabled={busyId === conversation.id}
                    onClick={() => handleDelete(conversation)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {hasMore && (
            <div className="mt-5">
              <button
                className="rounded-lg border border-default-border bg-raised-bg px-3 py-2 text-xs text-primary-text hover:border-accent focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-wait disabled:opacity-60"
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
              >
                {loadingMore ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default ArchivedConversationsPage;
