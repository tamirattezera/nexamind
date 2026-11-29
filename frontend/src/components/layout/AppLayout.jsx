import { Link, Outlet, useNavigate } from "react-router-dom";
import "../../App.css";
import useAuth from "../../features/auth/hooks/useAuth";
import AccountMenu from "./AccountMenu";
import ConversationList from "../../features/chat/components/ConversationList";

function AppLayout() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate("/login", { replace: true });
  }

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <Link className="brand" to="/chat" aria-label="NexaMind home">
          <span className="brand-mark" aria-hidden="true">
            N
          </span>
          <span>NexaMind</span>
        </Link>

        <div className="sidebar-section">
          <p className="sidebar-label">Conversations</p>
          <ConversationList />
        </div>

        <div className="sidebar-footer">
          <AccountMenu
            user={user}
            onLogout={handleLogout}
            className="account-menu--desktop"
          />
        </div>
      </aside>

      <main className="workspace">
        <header className="workspace-header">
          <span className="workspace-context">Workspace</span>
          <span className="workspace-version">NexaMind</span>
          <AccountMenu
            user={user}
            onLogout={handleLogout}
            className="account-menu--mobile"
          />
        </header>

        <Outlet />
      </main>
    </div>
  );
}

export default AppLayout;
