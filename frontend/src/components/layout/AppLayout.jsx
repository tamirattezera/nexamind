import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import useAuth from "../../features/auth/hooks/useAuth";
import { getActiveSessionGeneration } from "../../features/auth/services/refreshSession";
import AccountMenu from "./AccountMenu";
import ConversationList from "../../features/chat/components/ConversationList";

function isVisibleElement(element) {
  let current = element;

  while (current instanceof HTMLElement) {
    if (
      current.hasAttribute("hidden") ||
      current.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }

    const styles = window.getComputedStyle(current);

    if (
      styles.display === "none" ||
      styles.visibility === "hidden" ||
      styles.visibility === "collapse"
    ) {
      return false;
    }

    current = current.parentElement;
  }

  return true;
}
function AppLayout() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mobileNavOpenPath, setMobileNavOpenPath] = useState(null);
  const [conversationRefreshKey, setConversationRefreshKey] = useState(0);
  const [isConversationsExpanded, setIsConversationsExpanded] = useState(true);
  const [conversationSearch, setConversationSearch] = useState("");
  const isMobileNavOpen = mobileNavOpenPath === location.pathname;
  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);
  const navigationRef = useRef(null);

  function handleConversationCreated() {
    setConversationRefreshKey((current) => current + 1);
  }

  function handleLogout() {
    setMobileNavOpenPath(null);
    const logoutOperation = logout();
    navigate("/login", { replace: true });

    Promise.resolve(logoutOperation).then(
      (result) => {
        if (
          !result?.revocationConfirmed &&
          getActiveSessionGeneration() === null
        ) {
          navigate("/login", {
            replace: true,
            state: { logoutUnconfirmed: true },
          });
        }
      },
      () => {
        if (getActiveSessionGeneration() === null) {
          navigate("/login", {
            replace: true,
            state: { logoutUnconfirmed: true },
          });
        }
      },
    );
  }

  useEffect(() => {
    if (!isMobileNavOpen) return undefined;

    const menuButton = menuButtonRef.current;
    closeButtonRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setMobileNavOpenPath(null);
        return;
      }

      if (event.key !== "Tab") return;

      const focusableElements = navigationRef.current?.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
      );

      const focusable = Array.from(focusableElements ?? []).filter(
        (element) =>
          isVisibleElement(element) &&
          (!element.closest("details:not([open])") ||
            element.matches("details:not([open]) > summary")),
      );

      if (focusable.length === 0) {
        event.preventDefault();
        closeButtonRef.current?.focus();
        return;
      }

      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];
      const activeElement = document.activeElement;

      if (
        event.shiftKey &&
        (activeElement === firstElement ||
          !navigationRef.current?.contains(activeElement))
      ) {
        event.preventDefault();
        lastElement.focus();
      } else if (
        !event.shiftKey &&
        (activeElement === lastElement ||
          !navigationRef.current?.contains(activeElement))
      ) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      menuButton?.focus();
    };
  }, [isMobileNavOpen]);

  return (
    <div className="app-shell flex min-h-screen min-[701px]:h-dvh min-[701px]:overflow-hidden bg-app-bg">
      <button
        className="mobile-nav-backdrop"
        type="button"
        aria-label="Dismiss navigation backdrop"
        tabIndex={-1}
        aria-hidden="true"
        hidden={!isMobileNavOpen}
        onClick={() => setMobileNavOpenPath(null)}
      />

      <aside
        ref={navigationRef}
        id="primary-navigation"
        className={`sidebar flex flex-col px-5 pt-7 pb-5 text-primary-text bg-sidebar-bg max-[700px]:py-6 min-[701px]:w-[260px] min-[701px]:flex-[0_0_260px] min-[701px]:h-dvh min-[701px]:min-h-0 min-[701px]:overflow-hidden${isMobileNavOpen ? " sidebar--open" : ""}`}
        aria-label="Main navigation"
        role={isMobileNavOpen ? "dialog" : undefined}
        aria-modal={isMobileNavOpen ? "true" : undefined}
      >
        <div className="sidebar-header flex items-center justify-between gap-3">
          <Link className="brand inline-flex w-fit items-center gap-[11px] text-primary-text text-[19px] font-[650] tracking-[-0.6px] no-underline" to="/chat" aria-label="NexaMind home">
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            <span>NexaMind</span>
          </Link>

          <button
            ref={closeButtonRef}
            className="sidebar-close"
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileNavOpenPath(null)}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <Link className="new-chat-link mt-6 flex w-full items-center gap-[11px] rounded-[9px] border border-default px-3 py-[11px] text-primary-text text-[13px] font-semibold no-underline transition-[background,border-color] duration-150 hover:border-accent hover:bg-[var(--color-sidebar-border)] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent" to="/chat">
          <span className="text-accent text-[21px] leading-none" aria-hidden="true">+</span>
          <span>New Chat</span>
        </Link>

        <div className="sidebar-section mt-7 max-[700px]:mt-6 min-[701px]:min-h-0 min-[701px]:flex-1 min-[701px]:overflow-y-auto">
          <button
            className="mb-4 flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 bg-transparent p-0 text-left text-sidebar-muted [font:inherit] text-[11px] font-bold tracking-[1.4px] uppercase hover:text-primary-text focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring"
            type="button"
            aria-expanded={isConversationsExpanded}
            aria-controls="conversation-list-panel"
            onClick={() =>
              setIsConversationsExpanded((current) => !current)
            }
          >
            <span>Conversations</span>
            <svg
              className={`size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none${isConversationsExpanded ? "" : " rotate-180"}`}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="m5 7.5 5 5 5-5"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <div id="conversation-list-panel" hidden={!isConversationsExpanded}>
            <label className="relative mb-3 flex items-center">
              <svg
                className="pointer-events-none absolute left-3 size-4 text-sidebar-muted"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  cx="8.8"
                  cy="8.8"
                  r="5.8"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="m13.2 13.2 4 4"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              <input
                className="h-9 w-full rounded-lg border border-default bg-transparent py-2 pl-9 pr-3 text-xs text-primary-text outline-none placeholder:text-sidebar-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                type="search"
                aria-label="Search conversations"
                placeholder="Search conversations..."
                value={conversationSearch}
                onChange={(event) => setConversationSearch(event.target.value)}
              />
            </label>

            <ConversationList
              refreshKey={conversationRefreshKey}
              searchQuery={conversationSearch}
            />
          </div>
        </div>

        <div className="sidebar-footer mt-auto flex items-center gap-2 border-t border-default pt-5 text-sidebar-muted text-xs max-[700px]:block max-[700px]:w-full">
          <AccountMenu
            user={user}
            onLogout={handleLogout}
            className="account-menu--desktop"
          />
        </div>
      </aside>

      <main className="workspace min-[701px]:h-dvh min-[701px]:min-h-0 min-[701px]:overflow-hidden" inert={isMobileNavOpen}>
        <header className="workspace-header">
          <button
            ref={menuButtonRef}
            className="mobile-nav-toggle"
            type="button"
            aria-label="Open navigation"
            aria-expanded={isMobileNavOpen}
            aria-controls="primary-navigation"
            onClick={() => setMobileNavOpenPath(location.pathname)}
          >
            <span aria-hidden="true">☰</span>
          </button>

          <span className="workspace-context">Workspace</span>
          <span className="workspace-version">NexaMind</span>

          <AccountMenu
            user={user}
            onLogout={handleLogout}
            className="account-menu--mobile"
          />
        </header>

        <Outlet context={{
          onConversationCreated: handleConversationCreated,
          onConversationRestored: handleConversationCreated,
        }} />
      </main>
    </div>
  );
}

export default AppLayout;
