import { Link } from "react-router-dom";

function AccountMenu({ user, onLogout, className = "" }) {
  const email = user?.email || "Your account";
  const initial = email.charAt(0).toUpperCase();

  function closeMenu(event) {
    event.currentTarget.closest("details")?.removeAttribute("open");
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
          <span className="account-menu-email">{email}</span>
          <span className="account-menu-caption">Personal account</span>
        </span>

        <span className="account-menu-chevron" aria-hidden="true">
          ⌃
        </span>
      </summary>

      <div className="account-menu-panel">
        <div className="account-menu-profile">
          <span className="account-avatar" aria-hidden="true">
            {initial}
          </span>
          <span className="account-menu-email">{email}</span>
        </div>

        <div className="account-menu-divider" />

        <Link
          className="account-menu-item"
          to="/settings"
          onClick={closeMenu}
        >
          <span aria-hidden="true">⚙</span>
          <span>Settings</span>
        </Link>

        <button
          className="account-menu-item account-menu-logout"
          type="button"
          onClick={onLogout}
        >
          <span aria-hidden="true">↪</span>
          <span>Log out</span>
        </button>
      </div>
    </details>
  );
}

export default AccountMenu;
