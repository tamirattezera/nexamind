import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

vi.mock("../../features/auth/hooks/useAuth", () => ({
  default: vi.fn(),
}));

import useAuth from "../../features/auth/hooks/useAuth";
import ProtectedRoute from "./ProtectedRoute";

function Destination() {
  return <h1>Private workspace</h1>;
}

function LoginDestination() {
  const location = useLocation();

  return (
    <div>
      <h1>Login destination</h1>
      <p data-testid="return-path">{location.state?.from?.pathname ?? "none"}</p>
    </div>
  );
}

function renderProtectedRoute(initialEntry = "/settings") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/settings" element={<Destination />} />
        </Route>
        <Route path="/login" element={<LoginDestination />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProtectedRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading state while authentication is initializing", () => {
    useAuth.mockReturnValue({
      status: "initializing",
      retryInitialization: vi.fn(),
    });

    renderProtectedRoute();

    expect(screen.getByRole("status").textContent).toContain(
      "Restoring your session",
    );
    expect(screen.queryByText("Private workspace")).toBeNull();
  });

  it("renders the protected route for an authenticated user", () => {
    useAuth.mockReturnValue({
      status: "authenticated",
      retryInitialization: vi.fn(),
    });

    renderProtectedRoute();

    expect(screen.getByRole("heading", {
      name: "Private workspace",
    })).not.toBeNull();
  });

  it("redirects unauthenticated users to login and preserves the requested path", () => {
    useAuth.mockReturnValue({
      status: "unauthenticated",
      retryInitialization: vi.fn(),
    });

    renderProtectedRoute("/settings");

    expect(screen.getByRole("heading", {
      name: "Login destination",
    })).not.toBeNull();
    expect(screen.getByTestId("return-path").textContent).toContain("/settings");
  });

  it("shows a retry screen instead of redirecting after an initialization error", () => {
    const retryInitialization = vi.fn();

    useAuth.mockReturnValue({
      status: "initialization_error",
      retryInitialization,
    });

    renderProtectedRoute();

    expect(screen.getByRole("alert").textContent).toContain(
      "We couldn't verify your session",
    );
    expect(screen.queryByRole("heading", {
      name: "Login destination",
    })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(retryInitialization).toHaveBeenCalledTimes(1);
  });
});
