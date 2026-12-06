import { Link } from "react-router-dom";

function AccountIcon({ name }) {
  const paths = {
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.5.9l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z" />
      </>
    ),
    archive: (
      <>
        <rect x="3" y="4" width="18" height="4" rx="1" />
        <path d="M5 8v12h14V8M10 12h4" />
      </>
    ),
    logout: (
      <>
        <path d="M10 17l5-5-5-5M15 12H3" />
        <path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
      </>
    ),
    chevron: <path d="m7 10 5 5 5-5" />,
  };

  return (
    <svg
      className={`account-menu-icon account-menu-icon--${name}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}

function AccountMenu({ user, onLogout, className = "" }) {
  const email = user?.email?.trim() || "Your account";
  const displayName = [user?.first_name, user?.last_name]
    .filter((part) => typeof part === "string" && part.trim())
    .map((part) => part.trim())
    .join(" ");
  const initial = displayName
    ? displayName.charAt(0).toUpperCase()
    : email === "Your account" ? "N" : email.charAt(0).toUpperCase();

  function closeMenu(event) {
    event.currentTarget.closest("details")?.removeAttribute("open");
  }

  function handleLogout(event) {
    closeMenu(event);
    onLogout?.();
  }

  return (
    <details className={`account-menu ${className}`}>
      <summary
        className="account-menu-trigger"
        aria-label="Open account menu"
      >
        <span className="account-avatar" aria-hidden="true">
          {initial}
        </span>

        <span className="account-menu-identity">
          <span className="account-menu-name">NexaMind account</span>
          <span className="account-menu-email">{email}</span>
        </span>

        <AccountIcon name="chevron" />
      </summary>

      <div className="account-menu-panel">
        <div className="account-menu-profile">
          <span className="account-avatar account-avatar--large" aria-hidden="true">
            {initial}
          </span>

          <span className="account-menu-profile-identity">
            <span className="account-menu-profile-title">{displayName || "Your account"}</span>
            <span className="account-menu-profile-email">{email}</span>
          </span>
        </div>

        <div className="account-menu-divider" />

        <nav className="account-menu-navigation" aria-label="Account navigation">
        <Link className="account-menu-item" to="/profile" onClick={closeMenu}>
          <span aria-hidden="true">◉</span>
          <span>Profile</span>
        </Link>
        <Link className="account-menu-item" to="/settings" onClick={closeMenu}>
          <AccountIcon name="settings" />
          <span>Settings</span>
          <span className="account-menu-item-hint">Preferences</span>
        </Link>
      </nav>

        <div className="account-menu-divider" />

        <button
          className="account-menu-item account-menu-logout"
          type="button"
          onClick={handleLogout}
        >
          <AccountIcon name="logout" />
          <span>Log out</span>
        </button>

        <div className="account-menu-footer">
          <span className="account-menu-footer-mark">N</span>
          <span>NexaMind</span>
          <span className="account-menu-footer-caption">AI workspace</span>
        </div>
      </div>
    </details>
  );
}

export default AccountMenu;
