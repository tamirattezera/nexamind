# Deployment Guide

**Project:** NexaMind
**Document:** Deployment Guide
**Status:** Draft
**Version:** 1.0
**Last Updated:** November 2026

---

## 1. Purpose

This document defines the deployment strategy for NexaMind.

The objective is to deploy the application in a production-like environment where users can:

- Access the React frontend through a public URL.
- Authenticate securely.
- Create and manage conversations.
- Send messages to the Django REST API.
- Receive AI-generated responses through Gemini.
- Retrieve previously stored conversations.
- Access their data securely across sessions.

Deployment must preserve the application's architecture and security boundaries.

## 2. Deployment Architecture

NexaMind uses a separated frontend and backend deployment model.

### 2.1 High-Level Architecture

```text
                 USERS
                   |
                   v
             HTTPS CONNECTION
                   |
          +--------+--------+
          |                 |
          v                 v
     FRONTEND           BACKEND API
     React + Vite       Django + DRF
     Vercel             Render Free
                            |
               +------------+------------+
               |            |            |            |
               v            v            v            v
           PostgreSQL    Gemini API   Redis Cache   Application
           Neon          Google       Upstash       Monitoring
```

This architecture separates the user interface, application logic, persistent data, and AI provider integration.

### 2.2 Deployment Components

| Component      | Technology   | Selected platform / service |
| -------------- | ------------ | --------------------------- |
| Frontend       | React + Vite | Vercel Hobby                |
| Backend        | Django + DRF | Render Free Web Service     |
| Database       | PostgreSQL   | Neon Free                   |
| Cache          | Redis        | Upstash Redis Free          |
| AI provider    | Gemini API   | Google                      |
| Source control | Git          | GitHub                      |

### 2.3 Selected Free-Tier Portfolio Deployment

The initial deployment target is a **$0/month personal/student portfolio preview**.
The selected providers are:

- **Vercel Hobby:** React + Vite frontend.
- **Render Free:** Django + DRF backend running through Gunicorn.
- **Neon Free:** PostgreSQL database.
- **Upstash Redis Free:** production cache endpoint for Django.
- **Google Gemini API:** AI generation provider, subject to applicable API quotas and billing terms.

This selection reflects the current application architecture. It does not mean that accounts, services, credentials, or deployments have been created or tested.

**Free-tier limitations and operating assumptions:**

- Vercel Hobby is intended for personal, non-commercial use.
- Render Free web services can spin down after inactivity, causing cold starts. Their local filesystem is ephemeral.
- Neon Free and Upstash Redis Free have usage, storage, compute, bandwidth, and command limits. Verify the current quotas and terms before provisioning.
- Provider features, free-tier eligibility, regional availability, and limits can change.
- Free tiers do not establish production-grade availability, backup, recovery, support, or service-level guarantees.

Use Neon rather than an expiring free PostgreSQL service for this portfolio configuration. Do not store persistent user uploads on the Render service filesystem unless a separate persistent storage service is configured.

This stack is intended for demonstration and learning, not business-critical or sensitive user data. A production launch requires a separate review of security, backups, recovery, monitoring, capacity, provider terms, and service-level requirements.

## 3. Deployment Environments

NexaMind should distinguish between development and production environments.

### 3.1 Development

Purpose:

- Build features.
- Run automated tests.
- Debug application behavior.
- Test database changes.
- Integrate with Gemini using development credentials.

Characteristics:

- Local React development server.
- Local Django development server.
- Local or development PostgreSQL database.
- Development-only environment variables.
- Debugging enabled.
- Test data allowed.

### 3.2 Production

Purpose:

- Serve real users.
- Store real conversation history.
- Process authenticated AI requests.
- Operate reliably and securely.

Characteristics:

- Public HTTPS frontend and backend.
- Production PostgreSQL database.
- Debugging disabled.
- Secure secrets configuration.
- Restricted database access.
- Explicit allowed frontend origins.
- Production logging and monitoring.
- Database backup strategy.

Development and production credentials and databases must remain separate.

## 4. Frontend Deployment

### 4.1 Technology

The frontend is built using:

- React.
- Vite.
- JavaScript.
- Axios.
- React Router, if required by the final implementation.

### 4.2 Build Process

The frontend production build should be verified locally before deployment.

Expected command:

```bash
cd frontend
npm ci
npm run build
```

The build must complete without errors.

The generated production assets are normally placed in:

```text
frontend/dist/
```

The deployment platform serves these static assets.

### 4.3 Environment Configuration

The frontend needs the public backend API base URL.

Example:

```env
VITE_API_BASE_URL=https://api.example.com/api/v1
```

This is a placeholder, not a real deployment URL.

Vite exposes variables prefixed with `VITE_` to browser-side code. Therefore:

**Never place the Gemini API key, database password, JWT signing secret, or other private credentials in frontend environment variables.**

### 4.4 Frontend Deployment Verification

Verify:

- [ ] Production build succeeds.
- [ ] Public frontend URL loads.
- [ ] Browser console contains no critical errors.
- [ ] API requests target the production backend.
- [ ] Authentication works.
- [ ] Page navigation works after refresh.
- [ ] Responsive layouts work on mobile and desktop.
- [ ] No private credentials appear in bundled assets.

## 5. Backend Deployment

### 5.1 Technology

The backend uses:

- Python.
- Django.
- Django REST Framework.
- PostgreSQL.
- Gemini integration through the official Google SDK.
- JWT authentication.

### 5.2 Production Configuration

Production Django settings must be explicitly configured.

Important settings include:

| Environment variable                                                                     | Production requirement                                                                                        |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `DJANGO_DEBUG`                                                                           | `False`                                                                                                       |
| `DJANGO_SECRET_KEY`                                                                      | Strong, private secret                                                                                        |
| `DJANGO_ALLOWED_HOSTS`                                                                   | Explicit production hostnames                                                                                 |
| `DJANGO_CORS_ALLOWED_ORIGINS`                                                            | Explicit trusted HTTPS frontend origins; wildcard access disabled                                             |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`                                | Production PostgreSQL connection                                                                              |
| `DB_SSLMODE` | `require` for hosted Neon; local development defaults to `prefer` |
| `DB_CONNECT_TIMEOUT`                                                                     | PostgreSQL connection-establishment timeout in seconds; affects application database connections (default: 2) |
| `HEALTH_CHECK_DB_STATEMENT_TIMEOUT_MS`                                                   | Maximum duration of each readiness-check SQL statement in milliseconds (default: 2000)                        |
| `REDIS_URL`                                                                              | Shared production Redis connection; required when `DJANGO_DEBUG=False`                                        |
| `REDIS_SOCKET_CONNECT_TIMEOUT`                                                           | Production Redis connection-establishment timeout in seconds (default: 2)                                     |
| `REDIS_SOCKET_TIMEOUT`                                                                   | Production Redis socket-operation timeout in seconds (default: 2)                                             |
| `DJANGO_SECURE_SSL_REDIRECT`                                                             | `True`; verify HTTPS and trusted reverse-proxy configuration first                                            |
| `DJANGO_SESSION_COOKIE_SECURE`                                                           | `True`                                                                                                        |
| `DJANGO_CSRF_COOKIE_SECURE`                                                              | `True`                                                                                                        |
| `DJANGO_SECURE_HSTS_SECONDS`                                                             | Positive duration, selected after HTTPS verification                                                          |
| `FIRST_MESSAGE_USER_KEY_VERSION`                                                         | Active first-message key version; must exist in the configured keyring                                       |
| `FIRST_MESSAGE_USER_KEY_SECRETS`                                                         | Backend secret keyring; preserve existing key material                                                       |
| `GEMINI_API_KEY`                                                                         | Backend secret                                                                                                |
| `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL`, `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_TIMEOUT_MS` | Verified provider configuration                                                                               |
| `CHAT_CONTEXT_MAX_INPUT_TOKENS`, `CHAT_MAX_MESSAGE_LENGTH`                               | Application limits                                                                                            |
| `CHAT_GENERATION_RATE_LIMIT`, `CHAT_GENERATION_RATE_WINDOW_SECONDS`                      | Generation rate-limit configuration                                                                           |

Do not copy development settings blindly into production.

The production Django security check rejects missing HTTPS redirects,
insecure session or CSRF cookies, non-positive HSTS durations, empty or
wildcard allowed-host lists, and empty or unrestricted CORS origins.

When TLS terminates at a reverse proxy, verify trusted forwarded-protocol
handling before enabling redirects. Do not trust forwarded headers from
untrusted clients. Start with a reviewed HSTS duration; do not enable
subdomain or preload policies until every affected hostname is HTTPS-ready.

### 5.3 Dependencies

The project uses `backend/requirements/base.txt` as its runtime
dependency manifest. Install dependencies from the `backend/`
directory:

```bash
python -m pip install -r requirements/base.txt
```

The runtime manifest includes:

- Gunicorn as the production WSGI server.
- WhiteNoise for serving collected static files.
- Django and the application's runtime dependencies.

A separate production-specific requirements file is not maintained.

### 5.4 Static Files

The backend uses WhiteNoise to serve production static files.

Configuration:

- `STATIC_URL`: `static/`
- `STATIC_ROOT`: `BASE_DIR / "staticfiles"`
- Middleware: WhiteNoise immediately after Django SecurityMiddleware.
- Storage: `CompressedManifestStaticFilesStorage`.

The storage backend generates content-hashed filenames and compressed
assets for production caching.

Collect static files during the backend build:

```bash
python manage.py collectstatic --noinput
```

Do not commit generated `backend/staticfiles/` output. It is excluded
through the repository's `.gitignore`.

The configuration has been locally validated:

- Static manifest generated successfully.
- 157 source assets mapped.
- Hashed asset URL returned successfully in production-mode simulation.
- WhiteNoise returned the asset with gzip compression.

### 5.5 Backend Process

Gunicorn serves the Django WSGI application:

```bash
gunicorn config.wsgi:application --bind 0.0.0.0:$PORT
```

Run this command from the `backend/` directory. The deployment
platform must provide the application port.

### 5.6 Database Migrations

Apply migrations as part of a controlled deployment process.

```bash
python manage.py migrate
```

Do not assume that deploying new backend code automatically updates the database schema.

Review migration files and verify backup and rollback options before applying potentially destructive changes.

### 5.7 Backend Health Checks

The backend exposes separate liveness and readiness endpoints.

**Liveness**

`GET /api/v1/health/live/`

Checks whether the Django process can respond. It does not check external dependencies.

**Readiness**

`GET /api/v1/health/`

Checks PostgreSQL connectivity and the configured Django cache.

Both endpoints return HTTP 200 with `{"status": "ok"}` when healthy. Readiness returns HTTP 503 with `{"status": "unavailable"}` when PostgreSQL or the cache is unavailable.

Health responses must not expose secrets or internal infrastructure details. Gemini availability is monitored separately and is not part of readiness.

## 6. PostgreSQL Deployment

### 6.1 Database Requirements

The production database must support:

- Persistent storage.
- Secure connections.
- Django ORM compatibility.
- Database migrations.
- Backup and recovery.
- Appropriate connection limits.

Neon Free is the selected PostgreSQL provider for the portfolio deployment, subject to the limitations documented in Section 2.3.

### 6.2 Connection Configuration

The backend receives its database connection through separate environment variables.

Example:

```env
DB_NAME=nexamind_db
DB_USER=nexamind_user
DB_PASSWORD=replace-with-your-database-password
DB_HOST=your-postgresql-host
DB_PORT=5432
DB_SSLMODE=require
```

These are the database variables currently consumed by Django.
Use the connection details supplied by the selected PostgreSQL provider. For hosted Neon connections, set `DB_SSLMODE=require`; local development defaults to `prefer`.

Never commit a real database connection string.

### 6.3 Database Security

- Use a dedicated application database user.
- Grant only necessary permissions.
- Require encrypted connections when supported and appropriate.
- Restrict database access according to provider capabilities.
- Keep production data separate from development data.
- Avoid exposing the database publicly without a justified requirement.

### 6.4 Backup and Recovery

Before production use, define:

- Backup frequency.
- Backup retention.
- Recovery procedure.
- Recovery objectives.
- Responsibility for restoring data.

A backup strategy is incomplete until restoration has been tested.

### 6.5 Redis Cache Deployment

The production Django configuration uses the built-in
`django.core.cache.backends.redis.RedisCache` backend and reads its
connection from the `REDIS_URL` environment variable.

Upstash Redis Free is the selected cache provider for the portfolio
deployment. Configure its TLS-enabled Redis TCP connection URL:

```env
REDIS_URL=rediss://default:<UPSTASH_TOKEN>@<UPSTASH_HOST>:<UPSTASH_PORT>
```

Replace the placeholders with the connection details supplied by Upstash.
This is an illustrative format, not a real credential. Use the Redis
connection URL, not the Upstash REST URL or REST token.

Requirements:

- Store the complete URL only in the backend environment.
- Use the `rediss://` scheme for the TLS connection.
- Never commit the token or expose it through frontend environment variables.
- Verify cache connectivity through `GET /api/v1/health/` after configuration.
- Review provider quotas and connection limits before deployment.

The current Django configuration uses two-second Redis socket connect and
read timeouts. The readiness endpoint checks both PostgreSQL and the
configured cache; a cache failure therefore causes readiness to return
HTTP 503.

## 7. Gemini API Deployment Configuration

The Gemini API key is configured on the backend deployment platform.

Example:

```env
GEMINI_API_KEY=your_private_api_key
```

Additional model configuration may include:

```env
GEMINI_MODEL=verified_model_identifier
```

The model identifier must match the model selected and verified during the Gemini integration phase.

Deployment requirements:

- Keep the API key out of Git.
- Configure it using backend secrets.
- Never return it in API responses.
- Never expose it in frontend bundles.
- Monitor provider errors and usage.
- Configure timeouts and resource limits.
- Verify the production key and model configuration before enabling generation.

Do not assume a development API key will remain appropriate for production use.

## 8. CORS and Cross-Origin Configuration

The backend implements cross-origin access using `django-cors-headers`.
The `DJANGO_CORS_ALLOWED_ORIGINS` environment variable defines an explicit,
comma-separated allowlist of browser origins.

The planned React + Vite development origin is:

`http://localhost:5173`

The NexaMind frontend has not yet been deployed. No production frontend
origin has been selected or configured. Configure the actual origin after
frontend deployment.

Multiple origins are supported. An empty or unset allowlist permits no
cross-origin browser origins. Wildcard origins are not used.

The API uses JWT bearer authentication through the `Authorization` header.
Credentialed CORS is disabled. Allowed request headers include
`Authorization`, `Content-Type`, and `Idempotency-Key`.

`DJANGO_ALLOWED_HOSTS` validates request hostnames;
`DJANGO_CORS_ALLOWED_ORIGINS` controls permitted browser origins.
CORS does not replace authentication or authorization.

## 9. Production Environment Variables

The following table describes expected configuration categories.

| Variable                              | Component | Secret? |
| ------------------------------------- | --------- | ------- |
| `DJANGO_SECRET_KEY`                   | Backend   | Yes     |
| `DJANGO_DEBUG`                        | Backend   | No      |
| `DJANGO_ALLOWED_HOSTS`                | Backend   | No      |
| `DJANGO_CORS_ALLOWED_ORIGINS`         | Backend   | No      |
| `DJANGO_SECURE_SSL_REDIRECT`          | Backend   | No      |
| `DJANGO_SESSION_COOKIE_SECURE`        | Backend   | No      |
| `DJANGO_CSRF_COOKIE_SECURE`           | Backend   | No      |
| `DJANGO_SECURE_HSTS_SECONDS`          | Backend   | No      |
| `DB_NAME`                             | Backend   | No      |
| `DB_USER`                             | Backend   | No      |
| `DB_PASSWORD`                         | Backend   | Yes     |
| `DB_HOST`                             | Backend   | No      |
| `DB_PORT`                             | Backend   | No      |
| `DB_SSLMODE`                          | Backend   | No      |
| `DB_CONNECT_TIMEOUT`                  | Backend   | No      |
| `HEALTH_CHECK_DB_STATEMENT_TIMEOUT_MS` | Backend   | No      |
| `FIRST_MESSAGE_USER_KEY_VERSION`      | Backend   | No      |
| `FIRST_MESSAGE_USER_KEY_SECRETS`       | Backend   | Yes     |
| `REDIS_URL`                           | Backend   | Yes     |
| `REDIS_SOCKET_CONNECT_TIMEOUT`        | Backend   | No      |
| `REDIS_SOCKET_TIMEOUT`                | Backend   | No      |
| `GEMINI_API_KEY`                      | Backend   | Yes     |
| `GEMINI_MODEL`                        | Backend   | No      |
| `GEMINI_THINKING_LEVEL`               | Backend   | No      |
| `GEMINI_MAX_OUTPUT_TOKENS`            | Backend   | No      |
| `GEMINI_TIMEOUT_MS`                   | Backend   | No      |
| `CHAT_CONTEXT_MAX_INPUT_TOKENS`       | Backend   | No      |
| `CHAT_MAX_MESSAGE_LENGTH`             | Backend   | No      |
| `CHAT_GENERATION_RATE_LIMIT`          | Backend   | No      |
| `CHAT_GENERATION_RATE_WINDOW_SECONDS` | Backend   | No      |
| `VITE_API_BASE_URL`                   | Frontend  | No      |

The backend variable names match the current Django configuration
and repository-root `.env.example`. `REDIS_URL` must point to a
shared Redis service in production. `VITE_API_BASE_URL` is public
frontend configuration and must never contain private credentials.

Production secrets must be configured through the hosting platform's protected environment-variable or secret-management interface.

Preserve the existing `FIRST_MESSAGE_USER_KEY_VERSION` and `FIRST_MESSAGE_USER_KEY_SECRETS` configuration when deploying the backend. The active version must exist in the keyring. Do not generate replacement key material during deployment, because changing retained key material can invalidate existing first-message idempotency identities. Keep keyring secret values in protected backend settings only.

## 10. Deployment Workflow

NexaMind should use a controlled deployment process.

### Step 1: Verify Source Code

```bash
git status
git log -1 --oneline
```

Confirm the intended changes are committed and the working tree is in the expected state.

### Step 2: Run Backend Tests

Run the complete backend test suite using the command established during implementation.

### Step 3: Run Frontend Tests

Run the frontend test suite.

### Step 4: Build Frontend

```bash
cd frontend
npm ci
npm run build
```

### Step 5: Check Production Settings

Review:

- Django production settings.
- Environment variables.
- Database configuration.
- CORS and allowed hosts.
- Secret handling.
- Static files.
- Logging.

### Step 6: Deploy Database and Backend

- Provision the production PostgreSQL database.
- Configure the backend environment.
- Deploy the backend.
- Apply migrations.
- Verify the health endpoint.

### Step 7: Deploy Frontend

- Configure the production API base URL.
- Deploy the frontend.
- Verify the public frontend URL.

### Step 8: End-to-End Verification

Test the complete user journey:

1. Open NexaMind.
2. Register an account.
3. Log in.
4. Create a conversation.
5. Submit a message.
6. Receive a Gemini response.
7. Refresh the page.
8. Verify conversation persistence.
9. Create another conversation.
10. Rename and delete a conversation.
11. Log out and log back in.
12. Verify that another user's data is inaccessible.

### Step 9: Monitor

Review application logs, API errors, provider failures, and database health.

## 11. Deployment Rollback Strategy

Deployment changes may introduce unexpected failures.

A rollback strategy should consider:

- Reverting to a previously working application version.
- Restoring compatible environment configuration.
- Reverting frontend deployments.
- Reviewing database migration compatibility.
- Restoring database backups when necessary.

Database rollback requires special care. Reverting application code does not automatically reverse database changes safely.

Prefer backward-compatible migrations where practical.

## 12. Production Readiness Checklist

### Frontend

- [ ] Production build succeeds.
- [ ] API URL points to production.
- [ ] Frontend contains no private credentials.
- [ ] Client-side routing works after refresh.
- [ ] Responsive interface verified.

### Backend

- [ ] `DEBUG=False`.
- [ ] Production secret configured.
- [ ] Allowed hosts configured.
- [ ] CORS restricted.
- [ ] Authentication and authorization tested.
- [ ] Health endpoint verified.
- [ ] Provider errors handled safely.
- [ ] Static files configured.
- [ ] Logging configured.

### Database

- [ ] Production PostgreSQL provisioned.
- [ ] Connection secured.
- [ ] Migrations applied.
- [ ] Data persistence verified.
- [ ] Backup and restoration strategy defined.

### AI Integration

- [ ] Gemini API key configured on backend.
- [ ] Model identifier verified.
- [ ] Test generation succeeds.
- [ ] Usage and error handling verified.
- [ ] API key not exposed.

### Security

- [ ] HTTPS enabled.
- [ ] Secrets excluded from Git.
- [ ] Cross-user access tests pass.
- [ ] Rate limiting configured.
- [ ] Sensitive logging reviewed.

### Operations

- [ ] Deployment process documented.
- [ ] Application logs accessible.
- [ ] Failure monitoring available.
- [ ] Rollback procedure documented.
- [ ] Public URLs verified.

## 13. Deployment Success Criteria

Deployment is considered successful only when:

1. The frontend is publicly accessible.
2. The backend API responds correctly.
3. The production database persists application data.
4. Authentication works.
5. Users can access only their own conversations.
6. Gemini generation works through the backend.
7. Conversation history survives page refreshes and new sessions.
8. Critical security checks pass.
9. The application handles expected failures safely.
10. The deployed application has been tested through its public URLs.

A successful build or hosting-platform deployment message alone does not prove that NexaMind is working correctly.

## 14. Future Deployment Improvements

Potential improvements after the MVP:

- Automated CI/CD workflows.
- Docker-based deployment.
- Structured centralized logging.
- Error tracking.
- Performance monitoring.
- Database migration automation.
- Automated backup verification.
- Staging environment.
- Infrastructure as code.
- More advanced observability.

These should be introduced when the application and operational requirements justify them.

---

## 15. Final Principle

Deployment is not simply uploading frontend and backend code.

**A successful NexaMind deployment means the entire system works securely and reliably in its production environment: frontend, API, authentication, database, AI provider, and operational monitoring.**
