import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../../features/auth/hooks/useAuth", () => ({
  default: vi.fn(),
}));

import useAuth from "../../features/auth/hooks/useAuth";
import GuestRoute from "./GuestRoute";

function LoginPage() {
  return <h1>Login page</h1>;
}

function ChatPage() {
  return <h1>Chat workspace</h1>;
}

function renderGuestRoute() {
  return render(
    <MemoryRouter initialEntries={["/login"]}>
      <Routes>
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>
        <Route path="/chat" element={<ChatPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("GuestRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading state while authentication is initializing", () => {
    useAuth.mockReturnValue({ status: "initializing" });

    renderGuestRoute();

    expect(screen.getByRole("status").textContent).toContain(
      "Restoring your session",
    );
    expect(screen.queryByText("Login page")).toBeNull();
  });

  it("allows unauthenticated users to access guest routes", () => {
    useAuth.mockReturnValue({ status: "unauthenticated" });

    renderGuestRoute();

    expect(screen.getByRole("heading", {
      name: "Login page",
    })).not.toBeNull();
  });

  it("redirects authenticated users to the chat workspace", () => {
    useAuth.mockReturnValue({ status: "authenticated" });

    renderGuestRoute();

    expect(screen.getByRole("heading", {
      name: "Chat workspace",
    })).not.toBeNull();
  });
});
