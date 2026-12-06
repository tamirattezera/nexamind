import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  deleteConversation,
  getConversations,
  updateConversation,
} from "../services/conversationService";

function ConversationList({ refreshKey = 0, searchQuery = "" }) {
  const [conversations, setConversations] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [editingId, setEditingId] = useState(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [renameError, setRenameError] = useState("");
  const [savingRename, setSavingRename] = useState(false);
  const [openMenu, setOpenMenu] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [pinningId, setPinningId] = useState(null);
  const [pinError, setPinError] = useState("");
  const [archiveError, setArchiveError] = useState("");
  const [archivingId, setArchivingId] = useState(null);
  const pinningRef = useRef(null);
  const archivingRef = useRef(null);
  const isMountedRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const deletingRef = useRef(false);
  const deleteDialogRef = useRef(null);
  const cancelDeleteButtonRef = useRef(null);
  const listFocusRef = useRef(null);
  const focusAfterDeleteRef = useRef(false);
  const actionMenuRef = useRef(null);
  const actionMenuTriggerRef = useRef(null);
  const actionMenuItemRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();
  const openMenuId =
    openMenu?.locationKey === location.key
      ? openMenu.conversationId
      : null;
  const normalizedSearch = searchQuery.trim();

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!openMenuId) return undefined;

    function handleOutsideClick(event) {
      if (!actionMenuRef.current?.contains(event.target)) {
        setOpenMenu(null);
      }
    }

    function handleMenuKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpenMenu(null);
        actionMenuTriggerRef.current?.focus();
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const items = actionMenuRef.current?.querySelectorAll(
          '[role="menuitem"]',
        );

        if (!items?.length) return;

        event.preventDefault();
        const currentIndex = Array.from(items).indexOf(document.activeElement);
        const direction = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          currentIndex === -1
            ? 0
            : (currentIndex + direction + items.length) % items.length;

        items[nextIndex].focus();
      }
    }

    actionMenuItemRef.current?.focus();

    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleMenuKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleMenuKeyDown);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!deleteTarget) return undefined;

    const dialog = deleteDialogRef.current;
    if (!dialog) return undefined;

    if (!dialog.open) dialog.showModal();
    cancelDeleteButtonRef.current?.focus();

    return () => {
      if (dialog.open) dialog.close();
    };
  }, [deleteTarget]);

  useEffect(() => {
    if (!deleteTarget && focusAfterDeleteRef.current) {
      focusAfterDeleteRef.current = false;
      listFocusRef.current?.focus();
    }
  }, [deleteTarget, conversations.length]);

  useEffect(() => {
    let isActive = true;

    async function loadInitialConversations() {
      if (!isActive) return;

      setLoading(true);
      setError("");
      setLoadMoreError("");
      setPage(1);
      setHasMore(false);
      setConversations([]);

      try {
        const request = normalizedSearch
          ? { search: normalizedSearch }
          : undefined;
        const data = await getConversations(request);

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

    const timeoutId = window.setTimeout(
      loadInitialConversations,
      normalizedSearch ? 250 : 0,
    );

    return () => {
      isActive = false;
      window.clearTimeout(timeoutId);
    };
  }, [refreshKey, retryCount, normalizedSearch]);

  async function handleLoadMore() {
    if (!isMountedRef.current || loadingMoreRef.current) return;

    loadingMoreRef.current = true;
    const nextPage = page + 1;

    setLoadingMore(true);
    setLoadMoreError("");

    try {
      const data = await getConversations({
        page: nextPage,
        ...(normalizedSearch ? { search: normalizedSearch } : {}),
      });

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

  function startRename(conversation) {
    setOpenMenu(null);
    setEditingId(conversation.id);
    setDraftTitle(conversation.title);
    setRenameError("");
  }

  function cancelRename() {
    if (savingRename) return;

    setEditingId(null);
    setDraftTitle("");
    setRenameError("");
  }

  function openDeleteConfirmation(conversation) {
    setOpenMenu(null);
    if (deletingRef.current) return;

    setDeleteError("");
    setDeleteTarget(conversation);
  }

  function cancelDelete(event) {
    event?.preventDefault();
    if (deletingRef.current) return;

    setDeleteTarget(null);
    setDeleteError("");
  }

  async function handleDelete() {
    if (!deleteTarget || deletingRef.current) return;

    const conversation = deleteTarget;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError("");

    try {
      await deleteConversation(conversation.id);

      if (!isMountedRef.current) return;

      focusAfterDeleteRef.current = true;
      setConversations((current) =>
        current.filter((item) => item.id !== conversation.id),
      );

      if (location.pathname === `/chat/${conversation.id}`) {
        navigate("/chat", { replace: true });
      }

      setDeleteTarget(null);
    } catch {
      if (isMountedRef.current) {
        setDeleteError("Unable to delete conversation. Please try again.");
      }
    } finally {
      deletingRef.current = false;

      if (isMountedRef.current) {
        setDeleting(false);
      }
    }
  }

  async function handleTogglePin(conversation) {
    if (pinningRef.current) return;

    const nextPinnedState = !conversation.is_pinned;

    pinningRef.current = conversation.id;
    setPinningId(conversation.id);
    setPinError("");
    setOpenMenu(null);

    try {
      const updatedConversation = await updateConversation(
        conversation.id,
        { is_pinned: nextPinnedState },
      );

      if (!isMountedRef.current) return;

      setConversations((current) =>
        current
          .map((item) =>
            item.id === conversation.id
              ? { ...item, ...updatedConversation }
              : item,
          )
          .sort(
            (a, b) =>
              Number(Boolean(b.is_pinned)) -
              Number(Boolean(a.is_pinned)),
          ),
      );

      try {
        const pages = await Promise.all(
          Array.from({ length: page }, (_, index) =>
            getConversations({
              page: index + 1,
              ...(normalizedSearch ? { search: normalizedSearch } : {}),
            }),
          ),
        );

        if (!isMountedRef.current) return;

        setConversations(pages.flatMap((result) => result.results));
        setHasMore(Boolean(pages[pages.length - 1]?.next));
      } catch {
        if (isMountedRef.current) {
          setPinError(
            "Pin state was saved, but the conversation list could not refresh.",
          );
        }
      }
    } catch {
      if (isMountedRef.current) {
        setPinError(
          `Unable to ${nextPinnedState ? "pin" : "unpin"} conversation. Please try again.`,
        );
      }
    } finally {
      pinningRef.current = null;

      if (isMountedRef.current) {
        setPinningId(null);
      }
    }
  }

  async function handleArchive(conversation) {
    if (archivingRef.current) return;

    archivingRef.current = conversation.id;
    setArchivingId(conversation.id);
    setArchiveError("");
    setOpenMenu(null);

    try {
      await updateConversation(conversation.id, { is_archived: true });

      if (!isMountedRef.current) return;

      setConversations((current) =>
        current.filter((item) => item.id !== conversation.id),
      );

      if (location.pathname === `/chat/${conversation.id}`) {
        navigate("/chat", { replace: true });
      }

      try {
        const pages = await Promise.all(
          Array.from({ length: page }, (_, index) =>
            getConversations({
              page: index + 1,
              ...(normalizedSearch ? { search: normalizedSearch } : {}),
            }),
          ),
        );

        if (!isMountedRef.current) return;

        setConversations(pages.flatMap((result) => result.results));
        setHasMore(Boolean(pages[pages.length - 1]?.next));
      } catch {
        if (isMountedRef.current) {
          setArchiveError(
            "Conversation archived, but the active list could not refresh.",
          );
        }
      }
    } catch {
      if (isMountedRef.current) {
        setArchiveError("Unable to archive conversation. Please try again.");
      }
    } finally {
      archivingRef.current = null;

      if (isMountedRef.current) {
        setArchivingId(null);
      }
    }
  }

  async function handleRename(event, conversation) {
    event.preventDefault();

    const title = draftTitle.trim();

    if (!title) {
      setRenameError("Conversation title cannot be empty.");
      return;
    }

    if (title.length > 255) {
      setRenameError("Conversation title cannot exceed 255 characters.");
      return;
    }

    setSavingRename(true);
    setRenameError("");

    try {
      const updatedConversation = await updateConversation(
        conversation.id,
        { title },
      );

      if (!isMountedRef.current) return;

      setConversations((current) =>
        current.map((item) =>
          item.id === conversation.id
            ? { ...item, ...updatedConversation, title }
            : item,
        ),
      );
      setEditingId(null);
      setDraftTitle("");
    } catch {
      if (isMountedRef.current) {
        setRenameError("Unable to rename conversation. Please try again.");
      }
    } finally {
      if (isMountedRef.current) {
        setSavingRename(false);
      }
    }
  }

  if (loading) {
    return (
      <p className="conversation-list-status min-w-0 text-xs leading-[1.7] text-[var(--color-sidebar-muted)]" role="status">
        Loading conversations...
      </p>
    );
  }

  if (error) {
    return (
      <div className="conversation-list-status min-w-0 text-xs leading-[1.7] text-[var(--color-sidebar-muted)] [&_p]:mb-2" role="alert">
        <p>{error}</p>
        <button
          className="rounded-[7px] border-0 bg-white/8 px-[10px] py-[7px] text-xs text-primary-text cursor-pointer transition-colors hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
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
      <div className="conversation-list-status min-w-0 text-xs leading-[1.7] text-[var(--color-sidebar-muted)] [&_p]:mb-2">
        {archiveError && (
          <p className="conversation-list-action-error" role="alert">
            {archiveError}
          </p>
        )}
        <p ref={listFocusRef} tabIndex={-1}>
          {normalizedSearch
            ? "No conversations match your search."
            : "No conversations yet. Start a new conversation to see it here."}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={listFocusRef}
      tabIndex={-1}
      className="conversation-list min-w-0"
    >
      {pinError && (
        <p className="conversation-list-action-error" role="alert">
          {pinError}
        </p>
      )}
      {archiveError && (
        <p className="conversation-list-action-error" role="alert">
          {archiveError}
        </p>
      )}

      <ul className="conversation-list-items m-0 flex list-none flex-col gap-1 p-0">
        {conversations.map((conversation) => (
          <li className="conversation-list-item flex min-w-0 items-center gap-[5px]" key={conversation.id}>
            {editingId === conversation.id ? (
              <form
                className="conversation-rename-form"
                onSubmit={(event) => handleRename(event, conversation)}
              >
                <label
                  className="conversation-rename-label"
                  htmlFor={`conversation-title-${conversation.id}`}
                >
                  Rename {conversation.title}
                </label>
                <input
                  autoFocus
                  id={`conversation-title-${conversation.id}`}
                  aria-label="Conversation title"
                  type="text"
                  maxLength={255}
                  value={draftTitle}
                  disabled={savingRename}
                  onChange={(event) => setDraftTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelRename();
                    }
                  }}
                />
                <div className="conversation-rename-actions">
                  <button type="submit" disabled={savingRename}>
                    {savingRename ? "Saving..." : "Save"}
                  </button>
                  <button
                    type="button"
                    onClick={cancelRename}
                    disabled={savingRename}
                  >
                    Cancel
                  </button>
                </div>
                {renameError && (
                  <p className="conversation-rename-error" role="alert">
                    {renameError}
                  </p>
                )}
              </form>
            ) : (
              <>
                <NavLink
                  className={({ isActive }) =>
                    `conversation-list-link block min-w-0 flex-1 overflow-hidden rounded-lg px-[11px] py-[10px] text-[13px] leading-[1.5] text-primary-text no-underline text-ellipsis whitespace-nowrap transition-colors duration-150 hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring${isActive ? " conversation-list-link--active bg-white/12 font-semibold before:mr-[9px] before:inline-block before:size-1.5 before:rounded-full before:bg-accent before:align-middle before:content-['']" : ""}`
                  }
                  to={`/chat/${conversation.id}`}
                  title={conversation.title}
                >
                  {conversation.title}
                </NavLink>
                <div
                  className="relative shrink-0"
                  ref={openMenuId === conversation.id ? actionMenuRef : null}
                >
                  <button
                    ref={
                      openMenuId === conversation.id
                        ? actionMenuTriggerRef
                        : null
                    }
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-[var(--color-sidebar-muted)] [font:inherit] text-[22px] leading-none transition-[color,background-color,border-color] duration-150 hover:border-[var(--color-sidebar-border)] hover:bg-[var(--color-sidebar-border)] hover:text-[var(--color-sidebar-text)] aria-expanded:border-[var(--color-sidebar-border)] aria-expanded:bg-[var(--color-sidebar-border)] aria-expanded:text-[var(--color-sidebar-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring motion-reduce:transition-none"
                    type="button"
                    aria-label={`More actions for ${conversation.title}`}
                    aria-haspopup="menu"
                    aria-expanded={openMenuId === conversation.id}
                    aria-controls={`conversation-menu-${conversation.id}`}
                    onClick={() =>
                      setOpenMenu((current) =>
                        current?.conversationId === conversation.id &&
                        current.locationKey === location.key
                          ? null
                          : {
                              conversationId: conversation.id,
                              locationKey: location.key,
                            },
                      )
                    }
                  >
                    <span aria-hidden="true">⋯</span>
                  </button>

                  {openMenuId === conversation.id && (
                    <div
                      id={`conversation-menu-${conversation.id}`}
                      className="absolute right-0 top-[calc(100%+5px)] z-20 flex w-[150px] flex-col gap-[3px] rounded-[9px] border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar)] p-[5px] shadow-[0_10px_30px_rgb(0_0_0_/_28%)]"
                      role="menu"
                      aria-label={`Actions for ${conversation.title}`}
                    >
                      <button
                        ref={actionMenuItemRef}
                        className="w-full cursor-pointer rounded-md border-0 bg-transparent px-[10px] py-[9px] text-left text-xs text-[var(--color-sidebar-text)] [font:inherit] hover:bg-[var(--color-sidebar-border)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        role="menuitem"
                        disabled={pinningId === conversation.id}
                        onClick={() => handleTogglePin(conversation)}
                      >
                        {conversation.is_pinned ? "Unpin" : "Pin"}
                      </button>
                      <button
                        className="w-full cursor-pointer rounded-md border-0 bg-transparent px-[10px] py-[9px] text-left text-xs text-[var(--color-sidebar-text)] [font:inherit] hover:bg-[var(--color-sidebar-border)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        role="menuitem"
                        disabled={archivingId === conversation.id}
                        onClick={() => handleArchive(conversation)}
                      >
                        {archivingId === conversation.id
                          ? "Archiving..."
                          : "Archive"}
                      </button>
                      <button
                        className="w-full cursor-pointer rounded-md border-0 bg-transparent px-[10px] py-[9px] text-left text-xs text-[var(--color-sidebar-text)] [font:inherit] hover:bg-[var(--color-sidebar-border)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        role="menuitem"
                        onClick={() => startRename(conversation)}
                      >
                        Rename
                      </button>
                      <button
                        className="w-full cursor-pointer rounded-md border-0 bg-transparent px-[10px] py-[9px] text-left text-xs text-[var(--color-sidebar-text)] [font:inherit] hover:bg-[var(--color-sidebar-border)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60 text-[#ffb4a9] hover:bg-[rgb(255_180_169_/_10%)]"
                        type="button"
                        role="menuitem"
                        onClick={() => openDeleteConfirmation(conversation)}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>

      {hasMore && (
        <div className="conversation-list-pagination mt-[10px] flex flex-col items-start gap-[7px]">
          <button
            className="rounded-[7px] border-0 bg-white/8 px-[10px] py-[7px] text-xs text-primary-text cursor-pointer transition-colors hover:bg-white/14 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            type="button"
            onClick={handleLoadMore}
            disabled={loadingMore}
          >
            {loadingMore ? "Loading..." : "Load more"}
          </button>

          {loadMoreError && <p className="text-[11px] leading-[1.5] text-[var(--color-sidebar-muted)]" role="alert">{loadMoreError}</p>}
        </div>
      )}

      {deleteTarget && (
        <dialog
          ref={deleteDialogRef}
          className="conversation-delete-dialog"
          aria-labelledby="conversation-delete-title"
          aria-describedby="conversation-delete-description"
          onCancel={cancelDelete}
        >
          <h2 id="conversation-delete-title">Delete conversation?</h2>
          <p id="conversation-delete-description">
            Are you sure you want to delete “{deleteTarget.title}”? This action
            cannot be undone.
          </p>
          {deleteError && (
            <p className="conversation-delete-error" role="alert">
              {deleteError}
            </p>
          )}
          <div className="conversation-delete-actions">
            <button
              ref={cancelDeleteButtonRef}
              type="button"
              onClick={cancelDelete}
              disabled={deleting}
            >
              Cancel
            </button>
            <button
              className="conversation-delete-confirm"
              type="button"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? "Deleting..." : "Delete conversation"}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}

export default ConversationList;
