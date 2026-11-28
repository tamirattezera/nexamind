import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import RegisterPage from "./RegisterPage";
import { register } from "../services/authService";

vi.mock("../services/authService", () => ({
  register: vi.fn(),
}));

function renderRegisterPage() {
  return render(
    <MemoryRouter initialEntries={["/register"]}>
      <RegisterPage />
    </MemoryRouter>,
  );
}

function fillRegistrationForm({
  email = "newuser@example.com",
  password = "StrongPassword123!",
  passwordConfirm = "StrongPassword123!",
} = {}) {
  fireEvent.change(screen.getByLabelText(/email address/i), {
    target: { value: email },
  });

  fireEvent.change(screen.getByLabelText(/^password$/i), {
    target: { value: password },
  });

  fireEvent.change(screen.getByLabelText(/confirm password/i), {
    target: { value: passwordConfirm },
  });
}

describe("RegisterPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders accessible registration fields", () => {
    renderRegisterPage();

    expect(screen.getByRole("heading", {
      name: /create your account/i,
    })).toBeTruthy();

    expect(screen.getByLabelText(/email address/i)).toBeTruthy();
    expect(screen.getByLabelText(/^password$/i)).toBeTruthy();
    expect(screen.getByLabelText(/confirm password/i)).toBeTruthy();
    expect(screen.getByRole("button", {
      name: /create account/i,
    })).toBeTruthy();
  });

  it("does not submit when passwords do not match", async () => {
    renderRegisterPage();

    fillRegistrationForm({
      password: "StrongPassword123!",
      passwordConfirm: "DifferentPassword123!",
    });

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    expect(await screen.findByText(/passwords do not match/i)).toBeTruthy();
    expect(register).not.toHaveBeenCalled();
  });

  it("submits normalized email and shows success without logging in", async () => {
    register.mockResolvedValue({
      id: 1,
      email: "newuser@example.com",
    });

    renderRegisterPage();

    fillRegistrationForm({
      email: "  NEWUSER@EXAMPLE.COM  ",
    });

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    await waitFor(() => {
      expect(register).toHaveBeenCalledWith({
        email: "NEWUSER@EXAMPLE.COM",
        password: "StrongPassword123!",
        password_confirm: "StrongPassword123!",
      });
    });

    expect(await screen.findByText(/account created successfully/i)).toBeTruthy();
    expect(screen.getByRole("link", {
      name: /sign in/i,
    })).toBeTruthy();
  });

  it("shows the backend duplicate-email error", async () => {
    register.mockRejectedValue({
      response: {
        status: 400,
        data: {
          email: ["A user with this email already exists."],
        },
      },
    });

    renderRegisterPage();
    fillRegistrationForm();

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    expect(
      await screen.findByText(/a user with this email already exists/i),
    ).toBeTruthy();
  });

  it("shows backend password validation errors", async () => {
    register.mockRejectedValue({
      response: {
        status: 400,
        data: {
          password: ["This password is too common."],
        },
      },
    });

    renderRegisterPage();
    fillRegistrationForm();

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    expect(
      await screen.findByText(/this password is too common/i),
    ).toBeTruthy();
  });

  it("shows backend password-confirmation errors", async () => {
    register.mockRejectedValue({
      response: {
        status: 400,
        data: {
          password_confirm: ["Passwords do not match."],
        },
      },
    });

    renderRegisterPage();
    fillRegistrationForm();

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    expect(await screen.findByText(/passwords do not match/i)).toBeTruthy();
  });

  it("shows a connection message when the request has no response", async () => {
    register.mockRejectedValue(new Error("Network Error"));

    renderRegisterPage();
    fillRegistrationForm();

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    expect(
      await screen.findByText(/unable to connect/i),
    ).toBeTruthy();
  });

  it("disables the form while registration is in progress", async () => {
    let resolveRegistration;

    register.mockReturnValue(new Promise((resolve) => {
      resolveRegistration = resolve;
    }));

    renderRegisterPage();
    fillRegistrationForm();

    fireEvent.click(screen.getByRole("button", {
      name: /create account/i,
    }));

    await waitFor(() => {
      expect(screen.getByRole("button", {
        name: /creating account/i,
      }).disabled).toBe(true);
    });

    expect(screen.getByLabelText(/email address/i).disabled).toBe(true);
    expect(screen.getByLabelText(/^password$/i).disabled).toBe(true);
    expect(screen.getByLabelText(/confirm password/i).disabled).toBe(true);

    await act(async () => {
      resolveRegistration({
        id: 1,
        email: "newuser@example.com",
      });
    });
  });
});
