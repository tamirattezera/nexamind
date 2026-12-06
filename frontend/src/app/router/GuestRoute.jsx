import { Navigate, Outlet, useLocation } from "react-router-dom";
import useAuth from "../../features/auth/hooks/useAuth";
import AuthRouteFallback from "./AuthRouteFallback";

function getSafeReturnDestination(from) {
  if (
    !from ||
    typeof from.pathname !== "string" ||
    !from.pathname.startsWith("/") ||
    from.pathname.startsWith("//")
  ) {
    return "/chat";
  }

  return {
    pathname: from.pathname,
    search: from.search ?? "",
    hash: from.hash ?? "",
  };
}

function GuestRoute() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "initializing") {
    return <AuthRouteFallback mode="loading" />;
  }

  if (status === "authenticated") {
    return (
      <Navigate
        to={getSafeReturnDestination(location.state?.from)}
        replace
      />
    );
  }

  return <Outlet />;
}

export default GuestRoute;
