# NM-087 — End-to-end browser testing

## Architecture

The Playwright suite exercises the real NexaMind browser application and
Django API using a dedicated PostgreSQL database and a deterministic local
Gemini HTTP stub.

- Chromium drives the React/Vite application.
- Django runs with `config.settings_e2e`.
- The database name is restricted to `nexamind_e2e_db`.
- The real Gemini SDK and `GeminiProvider` send requests to
  `127.0.0.1:8765`.
- The local stub handles token counting and content generation.
- No E2E test sends a request to Google's external Gemini service.
- Vitest remains the component/unit test runner.

## One-time setup

Activate the existing backend virtual environment:

```bash
cd ~/nexamind/backend
source ../.venv-openssl3/bin/activate
```

Create the dedicated E2E database only if it does not already exist:

```bash
createdb --owner=nexamind_user nexamind_e2e_db
```

If PostgreSQL reports that the database already exists, do not drop or
recreate it.

Apply migrations to that database:

```bash
NEXAMIND_E2E_DB_NAME=nexamind_e2e_db \
DJANGO_DEBUG=true \
python manage.py migrate --noinput --settings=config.settings_e2e
```

Install the browser test dependency and Chromium:

```bash
cd ~/nexamind/frontend
npm install -D @playwright/test
npx playwright install chromium
```

## Run

Keep the backend virtual environment activated, then run:

```bash
cd ~/nexamind/frontend
npm run test:e2e
```

Playwright starts and stops the local Gemini stub, Django server, and Vite
server. The test runner applies pending migrations to the E2E database.
It does not drop, flush, or recreate any database.

The E2E database is intentionally persistent. Tests use unique email
addresses so earlier test accounts do not collide with later runs.

## Covered journeys

| ID | Browser journey |
|---|---|
| E2E-01 | Register and enter the workspace |
| E2E-02 | Login and create the first message |
| E2E-03 | Reload a conversation and verify persisted history |
| E2E-04 | Logout and reject a protected workspace revisit |
| E2E-05 | Deny another authenticated user's conversation access |
| E2E-06 | Reject an oversized first message without creating a conversation |

## Isolation and safety

`config.settings_e2e` rejects every database name except
`nexamind_e2e_db`. The E2E Gemini base URL is restricted to the loopback
stub. Regular development settings retain their normal provider URL
behavior.

Do not point the E2E settings module at a development, test, staging, or
production database. Do not expose the Gemini stub beyond loopback.

Playwright output is written under `frontend/test-results/`.
