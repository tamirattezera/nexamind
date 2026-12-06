import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const API = "http://127.0.0.1:8000/api/v1";
const PASSWORD = "Orbit-Cedar-Quartz-47!";

function uniqueEmail(prefix = "e2e") {
  return `${prefix}-${randomUUID()}@example.test`;
}

async function createAccount(request, email) {
  const response = await request.post(`${API}/auth/register/`, {
    data: {
      email,
      password: PASSWORD,
      password_confirm: PASSWORD,
    },
  });

  expect(
    response.status(),
    `Registration API failed: ${await response.text()}`,
  ).toBe(201);
}

async function loginThroughUi(page, email) {
  await page.goto("/login");
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/chat(?:\/[0-9a-f-]+)?\/?$/);
}

async function sendFirstMessage(page, content) {
  await page.locator("#message-draft").fill(content);
  await page.getByRole("button", { name: /^Send/ }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+\/?$/);
  await expect(
    page
      .getByRole("region", { name: "Messages" })
      .getByText("NexaMind E2E response", { exact: true }),
  ).toBeVisible();
  return page.url().match(/\/chat\/([0-9a-f-]+)/i)[1];
}

async function logoutThroughUi(page) {
  await page
    .locator('summary[aria-label="Open account menu"]')
    .first()
    .click();

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login\/?$/);
}

test("E2E-01: register and enter the workspace", async ({ page }) => {
  const email = uniqueEmail("register");

  await page.goto("/register");
  await page.locator("#register-email").fill(email);
  await page.locator("#register-password").fill(PASSWORD);
  await page.locator("#register-password-confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(
    page.getByRole("heading", {
      name: "Account created successfully",
    }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Sign in" }).click();
  await loginThroughUi(page, email);

  await expect(page.locator("#message-draft")).toBeVisible();
});

test("E2E-02: login and create the first message", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("first-message");
  await createAccount(request, email);
  await loginThroughUi(page, email);

  await sendFirstMessage(page, "Explain what NexaMind can help me build.");
});

test("E2E-03: reload a conversation and verify persisted history", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("history");
  await createAccount(request, email);
  await loginThroughUi(page, email);

  const conversationId = await sendFirstMessage(
    page,
    "This message must remain available after a reload.",
  );

  await page.reload();

  await expect(
    page.getByText(
      "This message must remain available after a reload.",
      { exact: true },
    ),
  ).toBeVisible();

  await expect(
    page
      .getByRole("region", { name: "Messages" })
      .getByText("NexaMind E2E response", { exact: true }),
  ).toBeVisible();

  await expect(page).toHaveURL(
    new RegExp(`/chat/${conversationId}/?$`),
  );
});

test("E2E-04: logout and reject a protected workspace revisit", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("logout");
  await createAccount(request, email);
  await loginThroughUi(page, email);

  await logoutThroughUi(page);

  await page.goto("/chat");
  await expect(page).toHaveURL(/\/login\/?$/);
  await expect(
    page.getByRole("heading", {
      name: "Sign in to your workspace",
    }),
  ).toBeVisible();
});

test("E2E-05: deny another authenticated user's conversation access", async ({
  page,
  request,
}) => {
  const ownerEmail = uniqueEmail("owner");
  await createAccount(request, ownerEmail);
  await loginThroughUi(page, ownerEmail);

  const conversationId = await sendFirstMessage(
    page,
    "This conversation belongs only to its creator.",
  );

  await logoutThroughUi(page);

  const otherEmail = uniqueEmail("other-user");
  await createAccount(request, otherEmail);
  await loginThroughUi(page, otherEmail);

  await page.goto(`/chat/${conversationId}`);

  await expect(
    page.getByRole("alert").getByText(
      "Unable to load this conversation.",
    ),
  ).toBeVisible();
});

test("E2E-06: reject an oversized first message without persisting a conversation", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("oversized");
  await createAccount(request, email);
  await loginThroughUi(page, email);

  await page.locator("#message-draft").fill("x".repeat(10_001));
  await page.getByRole("button", { name: /^Send/ }).click();

  await expect(
    page.getByRole("alert").getByText(
      "Your message couldn't be sent. You can retry the original message or edit it.",
    ),
  ).toBeVisible();

  // Verify the database-backed API list independently of the UI state.
  const loginResponse = await request.post(`${API}/auth/login/`, {
    data: { email, password: PASSWORD },
  });
  expect(loginResponse.ok()).toBeTruthy();

  const { access } = await loginResponse.json();
  const conversationsResponse = await request.get(
    `${API}/conversations/`,
    {
      headers: { Authorization: `Bearer ${access}` },
    },
  );

  expect(conversationsResponse.ok()).toBeTruthy();

  const payload = await conversationsResponse.json();
  const conversations = Array.isArray(payload)
    ? payload
    : payload.results;

  expect(conversations).toEqual([]);
});
