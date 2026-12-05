import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePage from "./ProfilePage";

const { updateUserMock } = vi.hoisted(() => ({
  updateUserMock: vi.fn(),
}));

vi.mock("../../auth/hooks/useAuth", () => ({
  default: () => ({
    user: {
      id: 1,
      email: "profile@example.com",
      first_name: "Test",
      last_name: "User",
    },
    updateUser: updateUserMock,
  }),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <ProfilePage />
    </MemoryRouter>,
  );
}

describe("ProfilePage", () => {
  beforeEach(() => {
    updateUserMock.mockReset();
    updateUserMock.mockResolvedValue({
      id: 1,
      email: "profile@example.com",
      first_name: "Updated",
      last_name: "User",
    });
  });

  it("renders editable names and a read-only email address", () => {
    renderPage();

    expect(screen.getByLabelText("First name").value).toBe("Test");
    expect(screen.getByLabelText("Last name").value).toBe("User");
    expect(screen.getByDisplayValue("profile@example.com").readOnly).toBe(true);
  });

  it("submits trimmed profile names", async () => {
    renderPage();

    fireEvent.change(screen.getByLabelText("First name"), {
      target: { value: "  Updated  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(updateUserMock).toHaveBeenCalledWith({
        first_name: "Updated",
        last_name: "User",
      });
    });

    expect((await screen.findByRole("status")).textContent).toBe(
      "Profile updated successfully.",
    );
  });

  it("shows an update error", async () => {
    updateUserMock.mockRejectedValue(new Error("Request failed"));
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Request failed");
  });

  it("disables saving while a profile update is pending and prevents duplicate submissions", async () => {
    let resolveUpdate;

    updateUserMock.mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve;
      }),
    );

    renderPage();

    const saveButton = screen.getByRole("button", { name: "Save changes" });

    fireEvent.click(saveButton);

    expect(saveButton.disabled).toBe(true);
    expect(updateUserMock).toHaveBeenCalledTimes(1);

    fireEvent.click(saveButton);
    expect(updateUserMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpdate({
        id: 1,
        email: "profile@example.com",
        first_name: "Test",
        last_name: "User",
      });
    });

    expect((await screen.findByRole("status")).textContent).toBe(
      "Profile updated successfully.",
    );
    expect(saveButton.disabled).toBe(false);
  });

  it("displays server-side profile validation errors", async () => {
    updateUserMock.mockRejectedValue({
      response: {
        data: {
          first_name: ["First name is invalid."],
        },
      },
    });

    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "First name is invalid.",
    );
  });

});
