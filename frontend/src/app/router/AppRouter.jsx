import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "../../components/layout/AppLayout";
import GuestRoute from "./GuestRoute";
import ProtectedRoute from "./ProtectedRoute";

const LoginPage = lazy(() => import("../../features/auth/pages/LoginPage"));
const RegisterPage = lazy(
  () => import("../../features/auth/pages/RegisterPage"),
);
const ChatPage = lazy(() => import("../../features/chat/pages/ChatPage"));
const SettingsPage = lazy(
  () => import("../../features/settings/pages/SettingsPage"),
);
const ProfilePage = lazy(
  () => import("../../features/profile/pages/ProfilePage"),
);
const ArchivedConversationsPage = lazy(
  () => import("../../features/chat/pages/ArchivedConversationsPage"),
);

function RouteLoadingFallback() {
  return (
    <main className="auth-route-state" role="status" aria-live="polite">
      <p className="eyebrow">NexaMind</p>
      <h1>Loading page</h1>
      <p>Please wait while the page loads.</p>
    </main>
  );
}

function AppRouter() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route path="/" element={<Navigate to="/chat" replace />} />

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/chat/:conversationId" element={<ChatPage />} />
            <Route path="/archived" element={<ArchivedConversationsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
          </Route>
        </Route>

        <Route element={<GuestRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>

        <Route
          path="*"
          element={
            <main>
              <h1>Page not found</h1>
            </main>
          }
        />
      </Routes>
    </Suspense>
  );
}

export default AppRouter;
