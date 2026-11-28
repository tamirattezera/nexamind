import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

vi.mock("../hooks/useAuth", () => ({
  default: vi.fn(),
}));

import useAuth from "../hooks/useAuth";
import LoginPage from "./LoginPage";

function Destination() {
  const location = useLocation();

  return (
    <main>
      <h1>Destination</h1>
      <p data-testid="destination">
        {location.pathname}
        {location.search}
        {location.hash}
      </p>
    </main>
  );
}

function renderLoginPage(initialEntry = "/login") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/chat" element={<Destination />} />
        <Route path="/settings" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  );
}

function fillLoginForm() {
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "user@example.com" },
  });

  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "StrongPassword123!" },
  });
}

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders accessible email and password fields", () => {
    useAuth.mockReturnValue({
      login: vi.fn(),
      isAuthenticating: false,
    });

    renderLoginPage();

    expect(screen.getByLabelText("Email address")).not.toBeNull();
    expect(screen.getByLabelText("Password")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).not.toBeNull();
  });

  it("logs in and returns to the originally requested path", async () => {
    const login = vi.fn().mockResolvedValue({
      id: 1,
      email: "user@example.com",
    });

    useAuth.mockReturnValue({ login, isAuthenticating: false });

    renderLoginPage({
      pathname: "/login",
      state: {
        from: {
          pathname: "/settings",
          search: "?tab=profile",
          hash: "#account",
        },
      },
    });

    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", {
      name: "Destination",
    })).not.toBeNull();

    expect(screen.getByTestId("destination").textContent).toBe(
      "/settings?tab=profile#account",
    );

    expect(login).toHaveBeenCalledWith({
      email: "user@example.com",
      password: "StrongPassword123!",
    });
  });

  it("falls back to /chat when there is no requested destination", async () => {
    const login = vi.fn().mockResolvedValue({ id: 1 });

    useAuth.mockReturnValue({ login, isAuthenticating: false });

    renderLoginPage();

    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const destination = await screen.findByTestId("destination");
    expect(destination.textContent).toBe("/chat");
  });

  it("shows a safe message for invalid credentials", async () => {
    const login = vi.fn().mockRejectedValue({
      response: { status: 401 },
    });

    useAuth.mockReturnValue({ login, isAuthenticating: false });

    renderLoginPage();
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Invalid email or password.",
    );
  });

  it("shows the retry delay when login is rate limited", async () => {
    const login = vi.fn().mockRejectedValue({
      response: {
        status: 429,
        headers: { "retry-after": "900" },
      },
    });

    useAuth.mockReturnValue({ login, isAuthenticating: false });

    renderLoginPage();
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("15 minutes");
  });

  it("shows a temporary-unavailability message for HTTP 503", async () => {
    const login = vi.fn().mockRejectedValue({
      response: { status: 503 },
    });

    useAuth.mockReturnValue({ login, isAuthenticating: false });

    renderLoginPage();
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Login is temporarily unavailable.",
    );
  });

  it("shows a connection message when the request has no response", async () => {
    const login = vi.fn().mockRejectedValue(new Error("Network Error"));

    useAuth.mockReturnValue({ login, isAuthenticating: false });

    renderLoginPage();
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Unable to connect.",
    );
  });

  it("disables the form while authentication is in progress", () => {
    useAuth.mockReturnValue({
      login: vi.fn(),
      isAuthenticating: true,
    });

    renderLoginPage();

    expect(screen.getByLabelText("Email address").disabled).toBe(true);
    expect(screen.getByLabelText("Password").disabled).toBe(true);
    expect(screen.getByRole("button", {
      name: "Signing in...",
    }).disabled).toBe(true);
  });
});
