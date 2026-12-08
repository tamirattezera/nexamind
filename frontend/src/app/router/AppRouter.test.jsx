import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";

vi.mock("../../features/auth/services/authService", () => ({
  getCurrentUser: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  updateCurrentUser: vi.fn(),
}));

vi.mock("../../features/auth/services/initializeAuthSession", () => ({
  initializeAuthSession: vi.fn(),
}));

vi.mock("../../features/chat/services/conversationService", () => ({
  getConversations: vi.fn(),
  getArchivedConversations: vi.fn(),
  updateConversation: vi.fn(),
  deleteConversation: vi.fn(),
  getConversationMessages: vi.fn(),
  createFirstMessage: vi.fn(),
  sendConversationMessage: vi.fn(),
}));

vi.mock("../../features/chat/pages/ChatPage", () => ({
  default: function ChatPageStub() {
    return (
      <main>
        <h1>Chat workspace route</h1>
      </main>
    );
  },
}));

import AppRouter from "./AppRouter";
import AuthProvider from "../../features/auth/context/AuthProvider";
import {
  getCurrentUser,
  login,
  logout,
  updateCurrentUser,
} from "../../features/auth/services/authService";
import { initializeAuthSession } from "../../features/auth/services/initializeAuthSession";
import { getConversations } from "../../features/chat/services/conversationService";
import {
  invalidateSessionGeneration,
} from "../../features/auth/services/refreshSession";
import {
  clearTokens,
} from "../../features/auth/services/tokenStorage";

function createDeferred() {
  let resolve;
  let reject;

  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function RouteLocationProbe() {
  const location = useLocation();

  return (
    <>
      <output data-testid="current-location">
        {location.pathname}
        {location.search}
        {location.hash}
      </output>
      <RouteNavigationControls />
    </>
  );
}

function RouteNavigationControls() {
  const navigate = useNavigate();

  return (
    <button type="button" onClick={() => navigate("/")}>
      Go home
    </button>
  );
}

function renderApplication(initialEntry = "/") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <RouteLocationProbe />
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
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

describe("AppRouter integration", () => {
  beforeEach(() => {
    invalidateSessionGeneration();
    clearTokens();
    sessionStorage.clear();
    document.head
      .querySelectorAll('meta[name="robots"]')
      .forEach((element) => element.remove());

    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "index, follow";
    document.head.appendChild(robots);

    vi.resetAllMocks();

    initializeAuthSession.mockResolvedValue({
      status: "unauthenticated",
    });

    login.mockResolvedValue({
      access: "integration-access-token",
      refresh: "integration-refresh-token",
    });

    getCurrentUser.mockResolvedValue({
      id: 1,
      email: "user@example.com",
      first_name: "Test",
    });

    logout.mockResolvedValue(undefined);
    updateCurrentUser.mockResolvedValue({
      id: 1,
      email: "user@example.com",
    });

    getConversations.mockResolvedValue({
      results: [],
      next: null,
    });
  });

  it("redirects an unauthenticated user to login and returns them to the requested route after login", async () => {
    renderApplication("/settings?tab=profile#account");

    expect(
      await screen.findByRole("heading", {
        name: "Sign in to your workspace",
      }),
    ).not.toBeNull();

    expect(screen.getByTestId("current-location").textContent).toBe(
      "/login",
    );

    fillLoginForm();

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in" }),
    );

    expect(
      await screen.findByRole("heading", { name: "Settings" }),
    ).not.toBeNull();

    expect(screen.getByTestId("current-location").textContent).toBe(
      "/settings?tab=profile#account",
    );

    expect(login).toHaveBeenCalledWith({
      email: "user@example.com",
      password: "StrongPassword123!",
    });

    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("redirects an authenticated user away from the login page to chat", async () => {
    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
      },
    });

    renderApplication("/login");

    expect(
      await screen.findByRole("heading", {
        name: "Chat workspace route",
      }),
    ).not.toBeNull();

    expect(screen.getByTestId("current-location").textContent).toBe(
      "/chat",
    );
  });

  it("redirects an authenticated user away from the registration page to chat", async () => {
    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
      },
    });

    renderApplication("/register");

    expect(
      await screen.findByRole("heading", {
        name: "Chat workspace route",
      }),
    ).not.toBeNull();

    expect(screen.getByTestId("current-location").textContent).toBe(
      "/chat",
    );
  });

  it("keeps the public homepage indexable", async () => {
    renderApplication("/");

    await screen.findByRole("link", { name: /Start exploring/i });

    expect(
      document.querySelector('meta[name="robots"]').content,
    ).toBe("index, follow");
  });

  it.each(["/login", "/register", "/chat", "/settings", "/profile", "/archived"])(
    "marks the %s route as not indexable",
    async (route) => {
      renderApplication(route);

      await waitFor(() => {
        expect(
          document.querySelector('meta[name="robots"]').content,
        ).toBe("noindex, nofollow");
      });
    },
  );

  it("restores indexable metadata when navigating back to the homepage", async () => {
    renderApplication("/login");

    await screen.findByRole("heading", {
      name: "Sign in to your workspace",
    });

    expect(
      document.querySelector('meta[name="robots"]').content,
    ).toBe("noindex, nofollow");

    fireEvent.click(screen.getByRole("button", { name: "Go home" }));

    await screen.findByRole("link", { name: /Start exploring/i });

    await waitFor(() => {
      expect(
        document.querySelector('meta[name="robots"]').content,
      ).toBe("index, follow");
    });
  });

  it("renders the public landing page for an unauthenticated visitor", async () => {
    initializeAuthSession.mockResolvedValue({
      status: "unauthenticated",
    });

    renderApplication("/");

    await screen.findByRole("link", { name: /Start exploring/i });

    const heading = screen.getByRole("heading", { level: 1 });

    expect(heading.textContent.replace(/\s+/g, "")).toBe(
      "Giveyourideasroomtobecome.",
    );

    expect(
      screen.getByRole("link", { name: /Start exploring/i }),
    ).not.toBeNull();

    expect(screen.getByTestId("current-location").textContent).toBe("/");
  });

  it("renders the public landing page for an authenticated visitor", async () => {
    initializeAuthSession.mockResolvedValue({
      status: "authenticated",
      user: {
        id: 1,
        email: "user@example.com",
      },
    });

    renderApplication("/");

    await screen.findByRole("link", { name: /Start exploring/i });

    const heading = screen.getByRole("heading", { level: 1 });

    expect(heading.textContent.replace(/\s+/g, "")).toBe(
      "Giveyourideasroomtobecome.",
    );

    expect(screen.getByTestId("current-location").textContent).toBe("/");
  });

  it("renders the not-found page for an unknown route", async () => {
    renderApplication("/this-route-does-not-exist");

    expect(
      await screen.findByRole("heading", {
        name: "Page not found",
      }),
    ).not.toBeNull();

    expect(screen.getByTestId("current-location").textContent).toBe(
      "/this-route-does-not-exist",
    );
  });

  it("shows the authentication initialization fallback before resolving a protected route", async () => {
    const initialization = createDeferred();

    initializeAuthSession.mockReturnValue(initialization.promise);

    renderApplication("/settings");

    expect(
      await screen.findByText("Restoring your session"),
    ).not.toBeNull();

    expect(
      screen.queryByRole("heading", {
        name: "Sign in to your workspace",
      }),
    ).toBeNull();

    await act(async () => {
      initialization.resolve({
        status: "unauthenticated",
      });

      await initialization.promise;
    });

    expect(
      await screen.findByRole("heading", {
        name: "Sign in to your workspace",
      }),
    ).not.toBeNull();

    await waitFor(() => {
      expect(screen.getByTestId("current-location").textContent).toBe(
        "/login",
      );
    });
  });
});
