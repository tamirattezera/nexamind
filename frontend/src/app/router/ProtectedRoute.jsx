import { Navigate, Outlet, useLocation } from "react-router-dom";
import useAuth from "../../features/auth/hooks/useAuth";
import AuthRouteFallback from "./AuthRouteFallback";

function ProtectedRoute() {
  const { status, retryInitialization } = useAuth();
  const location = useLocation();

  if (status === "initializing") {
    return <AuthRouteFallback mode="loading" />;
  }

  if (status === "initialization_error") {
    return (
      <AuthRouteFallback
        mode="error"
        onRetry={retryInitialization}
      />
    );
  }

  if (status === "unauthenticated") {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location }}
      />
    );
  }

  return <Outlet />;
}

export default ProtectedRoute;
