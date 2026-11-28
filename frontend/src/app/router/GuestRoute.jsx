import { Navigate, Outlet } from "react-router-dom";
import useAuth from "../../features/auth/hooks/useAuth";
import AuthRouteFallback from "./AuthRouteFallback";

function GuestRoute() {
  const { status } = useAuth();

  if (status === "initializing") {
    return <AuthRouteFallback mode="loading" />;
  }

  if (status === "authenticated") {
    return <Navigate to="/chat" replace />;
  }

  return <Outlet />;
}

export default GuestRoute;
