import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import "../../App.css";
import useAuth from "../../features/auth/hooks/useAuth";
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
  const isMobileNavOpen = mobileNavOpenPath === location.pathname;
  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);
  const navigationRef = useRef(null);

  function handleConversationCreated() {
    setConversationRefreshKey((current) => current + 1);
  }

  function handleLogout() {
    setMobileNavOpenPath(null);
    logout();
    navigate("/login", { replace: true });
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
    <div className="app-shell">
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
        className={`sidebar${isMobileNavOpen ? " sidebar--open" : ""}`}
        aria-label="Main navigation"
        role={isMobileNavOpen ? "dialog" : undefined}
        aria-modal={isMobileNavOpen ? "true" : undefined}
      >
        <div className="sidebar-header">
          <Link className="brand" to="/chat" aria-label="NexaMind home">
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

        <div className="sidebar-section">
          <p className="sidebar-label">Conversations</p>
          <ConversationList refreshKey={conversationRefreshKey} />
        </div>

        <div className="sidebar-footer">
          <AccountMenu
            user={user}
            onLogout={handleLogout}
            className="account-menu--desktop"
          />
        </div>
      </aside>

      <main className="workspace" inert={isMobileNavOpen}>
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

        <Outlet context={{ onConversationCreated: handleConversationCreated }} />
      </main>
    </div>
  );
}

export default AppLayout;
