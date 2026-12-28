# NexaMind — Frontend Architecture

**Project:** NexaMind AI Chat
**Document:** Frontend Architecture
**Version:** 1.0
**Status:** Draft — System Design
**Related documents:**

- [System Context](./system-context.md)
- [Architecture Overview](./architecture-overview.md)
- [Functional Requirements](../01-requirements/functional-requirements.md)
- [Non-Functional Requirements](../01-requirements/non-functional-requirements.md)
- [Acceptance Criteria](../01-requirements/acceptance-criteria.md)

---

## 1. Purpose

This document defines the frontend architecture of NexaMind.

It describes:

- Frontend technology choices.
- Application organization.
- Feature and component responsibilities.
- Routing strategy.
- State-management approach.
- Backend API communication.
- Authentication-related frontend behavior.
- Loading, error, and empty states.
- Testing and quality considerations.

The objective is to establish a maintainable frontend architecture before implementing React components.

## 2. Frontend Architectural Goals

| ID        | Goal                   | Description                                                                       |
| --------- | ---------------------- | --------------------------------------------------------------------------------- |
| FE-AG-001 | Maintainability        | Organize code so individual features can be understood and changed independently. |
| FE-AG-002 | Reusability            | Build reusable UI components where reuse provides genuine value.                  |
| FE-AG-003 | Separation of concerns | Separate presentation, application state, and API communication.                  |
| FE-AG-004 | Responsiveness         | Support desktop, tablet, and mobile experiences.                                  |
| FE-AG-005 | Testability            | Make important UI behavior and feature logic testable.                            |
| FE-AG-006 | Reliability            | Handle API failures and asynchronous operations predictably.                      |
| FE-AG-007 | Accessibility          | Support keyboard interaction, semantic HTML, and accessible feedback.             |
| FE-AG-008 | Security               | Avoid treating frontend controls as security enforcement mechanisms.              |

## 3. Technology Stack

| Technology            | Responsibility                       | Status          |
| --------------------- | ------------------------------------ | --------------- |
| React                 | UI component library                 | Selected        |
| Vite                  | Development server and build tooling | Selected        |
| JavaScript            | Frontend programming language        | Selected        |
| React Router          | Client-side navigation               | Proposed        |
| Axios                 | HTTP communication with backend      | Selected        |
| CSS / Tailwind CSS    | Styling and responsive layout        | To be finalized |
| Vitest                | Unit and component test runner       | Proposed        |
| React Testing Library | Component behavior testing           | Proposed        |

Technology selection does not mean every dependency must be installed immediately. Dependencies will be introduced when the relevant implementation phase begins.

## 4. Frontend Architectural Style

### 4.1 Feature-Based Architecture

NexaMind will use a feature-based React structure.

Instead of organizing the entire application only by technical file types, related functionality will be grouped into features.

For example:

- Authentication functionality belongs to `features/auth/`.
- Chat functionality belongs to `features/chat/`.
- Conversation management belongs to `features/conversations/`.
- User-facing settings functionality belongs to `features/settings/`.

This structure helps keep related components, hooks, and API operations together.

### 4.2 High-Level Frontend Architecture

```mermaid
flowchart TB
    User["User"]

    subgraph Frontend["React Frontend"]
        Router["Application Router"]

        subgraph Features["Feature Modules"]
            Auth["Authentication"]
            Chat["Chat"]
            Conversations["Conversations"]
            Settings["Settings"]
        end

        Shared["Shared UI Components"]
        Hooks["Shared Hooks and Utilities"]
        API["Axios API Client"]
        Config["Application Configuration"]
    end

    Backend["Django REST API"]

    User --> Router
    Router --> Features
    Features --> Shared
    Features --> Hooks
    Features --> API
    API --> Config
    API <-->|"HTTPS / JSON"| Backend
```

The diagram represents logical responsibilities. It does not prescribe the exact component tree.

## 5. Proposed Frontend Directory Structure

```text
frontend/
├── README.md
├── package.json
├── vite.config.js
├── index.html
├── public/
│
└── src/
    ├── main.jsx
    ├── App.jsx
    │
    ├── app/
    │   ├── providers/
    │   ├── router/
    │   └── config/
    │
    ├── components/
    │   ├── ui/
    │   ├── layout/
    │   └── feedback/
    │
    ├── features/
    │   ├── auth/
    │   │   ├── components/
    │   │   ├── hooks/
    │   │   ├── services/
    │   │   └── pages/
    │   │
    │   ├── chat/
    │   │   ├── components/
    │   │   ├── hooks/
    │   │   ├── services/
    │   │   └── pages/
    │   │
    │   ├── conversations/
    │   │   ├── components/
    │   │   ├── hooks/
    │   │   └── services/
    │   │
    │   └── settings/
    │       ├── components/
    │       ├── hooks/
    │       └── services/
    │
    ├── services/
    │   └── api/
    │       ├── client.js
    │       └── endpoints.js
    │
    ├── hooks/
    ├── utils/
    ├── constants/
    ├── styles/
    └── assets/
```

### 5.1 Structure Explanation

| Directory                 | Responsibility                                            |
| ------------------------- | --------------------------------------------------------- |
| `app/`                    | Application-level setup, providers, and routing.          |
| `components/ui/`          | Reusable interface elements such as buttons and inputs.   |
| `components/layout/`      | Shared layout components.                                 |
| `components/feedback/`    | Loading indicators, error messages, and empty states.     |
| `features/auth/`          | Registration, login, and authentication behavior.         |
| `features/chat/`          | Message display, message input, and chat interaction.     |
| `features/conversations/` | Conversation listing, creation, renaming, and deletion.   |
| `features/settings/`      | User-facing application settings where included in scope. |
| `services/api/`           | Shared HTTP client and API infrastructure.                |
| `hooks/`                  | Reusable hooks shared across multiple features.           |
| `utils/`                  | Small reusable helper functions.                          |
| `constants/`              | Shared application constants.                             |
| `styles/`                 | Global styles and design foundations.                     |
| `assets/`                 | Images, icons, and other imported assets.                 |

This is the target organization, not a requirement to create every folder during project setup.

Create feature-specific files when there is actual functionality to implement.

## 6. Application Entry Points

### 6.1 `main.jsx`

The main entry point is responsible for bootstrapping the React application.

Expected responsibilities:

- Mount the React application.
- Load global styles.
- Initialize application-level providers where needed.
- Render the root application component.

### 6.2 `App.jsx`

The root application component coordinates the application shell and routing.

It should not contain all authentication, conversation, and messaging logic.

### 6.3 Application Providers

The `app/providers/` directory may contain application-level providers for shared concerns.

Examples include:

- Authentication state, if shared authentication context is adopted.
- Router configuration.
- Theme configuration, if required.
- Other genuinely application-wide dependencies.

Avoid introducing providers simply because a React feature exists.

## 7. Routing Architecture

React Router is the proposed client-side routing solution.

### 7.1 Proposed Routes

| Route                   | Page                  | Access                            |
| ----------------------- | --------------------- | --------------------------------- |
| `/login`                | Login                 | Public                            |
| `/register`             | Registration          | Public                            |
| `/chat`                 | Chat workspace        | Authenticated                     |
| `/chat/:conversationId` | Selected conversation | Authenticated                     |
| `/settings`             | Application settings  | Authenticated, if included in MVP |

The final route structure may be refined when the frontend is implemented.

### 7.2 Public Routes

Public routes allow visitors to access authentication interfaces.

Examples:

- Login.
- Registration.

### 7.3 Protected Routes

Protected routes provide access to authenticated application functionality.

The frontend can use route guards to improve navigation and user experience.

However:

**A protected React route is not a security boundary.**

Every protected backend request must still be authenticated and authorized by Django.

### 7.4 Navigation Behavior

Expected behavior:

1. An unauthenticated visitor opens the application.
2. The application directs them through authentication.
3. After successful authentication, they enter the chat workspace.
4. They select or create a conversation.
5. The selected conversation is reflected in application navigation.
6. Logging out clears the active client authentication state and redirects the user appropriately.

The exact redirect and token lifecycle behavior depends on the final authentication design.

## 8. Feature Architecture

### 8.1 Authentication Feature

The authentication feature is responsible for registration, login, session initialization, token refresh, logout, and current-user profile operations. Its implementation is organized under `features/auth/`, with authentication state exposed to the application through `AuthContext` and `AuthProvider`.

**Session state**

`AuthProvider` exposes four session states:

- `initializing`: the application is restoring or checking the existing session.
- `authenticated`: the current user has been successfully identified.
- `unauthenticated`: no valid authenticated session is available.
- `initialization_error`: session initialization could not complete because of a service or network failure.

The provider also exposes authentication operations, the current user, an authentication-in-progress flag, and a retry action for failed initialization.

**Session restoration**

`initializeAuthSession()` coordinates initialization through a shared promise to avoid duplicate concurrent initialization. If an access token is unavailable but a refresh token exists, it attempts token refresh before requesting the current user. A definitive unauthorized response results in an unauthenticated state; other failures are represented as initialization errors.

**Token storage and lifecycle**

- The access token is held in JavaScript module memory and is not persisted across page reloads.
- The refresh token is stored in `sessionStorage` under `nexamind_refresh_token`.
- Successful refresh operations replace both tokens.
- Refresh requests use a standalone Axios request rather than the shared API client, avoiding recursive response-interceptor behavior.

**Refresh coordination and stale-session protection**

`refreshSession` deduplicates concurrent refresh operations by session generation. The API client associates requests with the active generation and rejects stale requests or responses after that generation has been invalidated. Eligible unauthorized requests can trigger a refresh and retry the original request once.

**Login and logout**

Login starts a new session generation, validates the returned token values, stores the tokens, and retrieves the current user before marking the session authenticated. Superseded operations cannot update the active session.

Logout invalidates the active generation and clears local credentials immediately. It then attempts server-side revocation through `POST /auth/logout/` using the captured tokens, waiting for an already-running refresh when necessary. Revocation is best-effort; the client reports whether confirmation was received.

**Profile and session events**

The feature supports retrieving and updating the current user. Profile updates are applied only when the session generation remains active. Authentication session events communicate expiration and temporary unavailability to the provider, which updates the application session state accordingly.

**Implementation boundary**

Authentication state and token lifecycle are managed by the frontend authentication feature, while credential validation, token issuance, refresh-token rotation, and server-side revocation remain backend responsibilities. Client-side route guards and session state do not replace backend authorization.

### 8.2 Chat and Conversation Management Feature

The chat feature owns message interaction and conversation lifecycle operations. Its implementation is organized under `features/chat/`; active and archived conversation management are not separate frontend features.

#### Chat page and message history

`ChatPage` renders one of two experiences according to the optional `conversationId` route parameter:

- Without a conversation ID, it renders the welcome experience and first-message submission flow.
- With a conversation ID, it renders the conversation experience, keyed by that ID so switching conversations resets conversation-specific component state.

The first-message flow calls `createFirstMessage`. After a successful response containing a conversation ID, the page notifies the application layout that a conversation was created and navigates to `/chat/:conversationId`.

`useMessageHistory` owns the currently displayed conversation history. It retrieves the initial message collection and supports cursor-based retrieval of older messages, requesting up to 30 messages per older-history page. It uses request identity, conversation identity checks, and abort signals to prevent stale requests from updating the active view. Message merging and appending deduplicate records by message ID. An older-page failure preserves the messages already loaded.

`MessageHistory` presents the messages and history-loading states. `MessageItem` renders individual messages, while `MessageComposer` provides the message-entry interface.

#### Message submission and retry behavior

The feature has separate submission hooks for creating the first message and sending subsequent messages:

- `useFirstMessageSubmission` handles creation of a conversation from its first message.
- `useMessageSubmission` handles messages sent to an existing conversation.

Both flows generate an idempotency key for a new submission and send it through the `Idempotency-Key` request header. A successful HTTP 200 or 201 response represents a completed submission. HTTP 202 is represented as a processing state rather than as a completed response.

When retrying a pending submission, the hook reuses the original content and idempotency key. This allows the backend to recognize a retry as the same logical operation instead of treating it as a new submission. Unexpected responses and request failures are represented through the hook's error state.

Submission coordination, pending content, and idempotency keys are held in component-level memory. They are not durably persisted by these hooks, so a page reload or component teardown does not provide guaranteed recovery of a pending submission. Changing conversations invalidates the previous hook attempt and prevents its stale result from being applied to the new conversation. This frontend behavior does not itself guarantee cancellation of work already executing on the backend.

#### Active conversation management

`AppLayout` hosts the sidebar and conversation navigation interface. It owns the conversation search input and a refresh key, then passes the search query and refresh key to `ConversationList`. It also exposes conversation-created and conversation-restored callbacks through the outlet context. The layout coordinates navigation and refresh; it does not own conversation persistence or make conversation API requests itself.

`ConversationList` manages the active conversation list and its user actions:

- Retrieves active conversations through `getConversations`.
- Sends normalized search queries to the backend after a 250 ms delay.
- Loads additional results through page-based pagination.
- Pins and unpins conversations, keeping pinned entries ahead of unpinned entries in the displayed list.
- Renames conversations after trimming the title and enforcing a 255-character limit.
- Archives conversations and removes them from the active list.
- Permanently deletes conversations after user confirmation.
- Returns to `/chat` when the currently open conversation is archived or deleted.
- Presents loading, empty, search-empty, retry, and action-error states.

#### Archived conversation management

`ArchivedConversationsPage` retrieves archived records separately from the active list and supports page-based loading of additional records. It allows a conversation to be restored or permanently deleted.

Restoration updates the conversation with `is_archived: false`, removes it from the archived list, and notifies `AppLayout` so the active conversation list can refresh. Deletion requires explicit confirmation and permanently removes the item through the conversation service.

The archived page prevents overlapping load-more requests and avoids applying asynchronous results after unmount. Its current pagination implementation appends the returned page; it does not explicitly deduplicate archived records by ID.

#### Conversation service and API boundary

`conversationService.js` centralizes the chat and conversation HTTP operations. It uses the shared Axios API client rather than issuing requests directly from the page components.

| Operation | HTTP request |
|---|---|
| Retrieve active conversations and search | `GET /conversations/` |
| Retrieve archived conversations | `GET /conversations/archived/` |
| Update conversation properties | `PATCH /conversations/{id}/` |
| Permanently delete a conversation | `DELETE /conversations/{id}/` |
| Retrieve conversation messages | `GET /conversations/{id}/messages/` |
| Create a conversation with its first message | `POST /conversations/first-message/` |
| Submit a message to an existing conversation | `POST /conversations/{id}/messages/` |

Active and archived list requests use page-based pagination with a default page size of 20. Message-history retrieval uses cursor-based pagination, with a default page size of 30. Message submission requests include an idempotency key.

The backend remains authoritative for conversation ownership, persistence, message storage, and authorization. Frontend list state and message history are working UI state, not the source of truth. The shared API client applies the authentication and session-handling behavior described in Section 8.1.

#### Interaction and accessibility behavior

The inspected chat implementation includes loading and submission status states, announcements for relevant asynchronous history and error states, and focus handling when a submission fails. The composer supports Enter to submit and Shift+Enter for a newline, while accounting for IME composition. Conversation-list actions support keyboard navigation and Escape-to-close behavior. Deletion uses a native confirmation dialog.

These are documented implementation behaviors, not a claim that the entire application has passed a comprehensive accessibility audit.

### 8.3 Profile Feature

Location: `features/profile/`

`ProfilePage` provides the account profile form and reads the current user
and `updateUser` operation from the authentication context.

Implemented responsibilities:

- Display the user's first name, last name, and email address.
- Edit first and last name.
- Trim submitted names before updating the profile.
- Enforce the frontend input length limit of 150 characters per name.
- Display saving, success, and error states.
- Keep the email address read-only in the current interface.

Profile updates are coordinated through `AuthProvider` rather than a
separate profile API client. The authentication layer remains responsible
for synchronizing the updated user with application authentication state.

### 8.4 Settings Feature

Location: `features/settings/`

`SettingsPage` currently provides a workspace preferences entry point and
a Data Controls section.

Implemented responsibilities:

- Explain the conversation-history and archived-content controls.
- Provide navigation to `/archived` for viewing, restoring, or deleting
  archived conversations.

The current Settings page does not implement a custom-instructions editor,
a general preferences persistence service, or independent settings API
operations. Archived conversation operations remain owned by the chat
feature.

## 9. Component Architecture

### 9.1 Component Categories

NexaMind components will generally fall into three categories.

**1. Page components**

Represent application pages or route-level screens.

Examples:

- `LoginPage`
- `RegisterPage`
- `ChatPage`

**2. Feature components**

Implement functionality belonging to a particular feature.

Examples:

- `ConversationSidebar`
- `MessageList`
- `MessageInput`
- `ChatMessage`
- `CustomInstructionsEditor`

**3. Shared UI components**

Provide reusable interface primitives.

Examples:

- `Button`
- `Input`
- `Modal`
- `LoadingSpinner`
- `ErrorMessage`
- `EmptyState`

### 9.2 Component Responsibility

A component should have a clear responsibility.

For example, `MessageInput` should primarily handle the message-entry interaction. It should not independently manage authentication, retrieve the entire conversation history, and configure Gemini requests.

This reduces coupling and makes components easier to test.

### 9.3 Reuse Guidelines

Do not create abstractions solely to increase the number of reusable components.

A component should be shared when:

- Multiple features genuinely need the same behavior or presentation.
- Its interface is understandable.
- Reuse reduces duplication without creating unnecessary complexity.

## 10. State Management Architecture

React state management must distinguish between temporary interface state and server-owned application data.

### 10.1 Local Component State

Use local React state for information that belongs to one component.

Examples:

- Current input text.
- Modal visibility.
- Dropdown visibility.
- Temporary form values.
- Local validation messages.

### 10.2 Shared Application State

Use shared state only when multiple parts of the application genuinely need the same information.

Possible examples:

- Current authenticated user.
- Authentication status.
- Application-wide notifications.

React Context may be sufficient for simple shared state.

A dedicated global state library is not required for the initial MVP.

### 10.3 Server-Owned State

The backend is the authoritative source for:

- User account information.
- Conversation records.
- Persisted messages.
- Custom instructions.
- Message history.

The frontend may cache or temporarily hold server data for presentation, but it must not treat that cache as the authoritative record.

### 10.4 State Ownership Table

| State                   | Primary owner             | Persistence            |
| ----------------------- | ------------------------- | ---------------------- |
| Login form input        | React component           | Temporary              |
| Message input           | React component           | Temporary              |
| Active conversation ID  | Frontend navigation/state | URL or temporary state |
| Conversation list       | Backend                   | PostgreSQL             |
| Message history         | Backend                   | PostgreSQL             |
| Custom instructions     | Backend                   | PostgreSQL             |
| Authentication identity | Backend                   | User record            |
| Loading indicator       | React                     | Temporary              |
| API error display       | React                     | Temporary              |

## 11. Backend API Communication

### 11.1 Axios API Client

A shared Axios client will be located in:

`src/services/api/client.js`

Its responsibilities include:

- Define the backend base URL.
- Apply common request configuration.
- Apply the selected authentication mechanism.
- Configure appropriate timeouts.
- Handle common response behavior.
- Provide consistent error handling.

The base URL should be configurable through the frontend environment configuration.

### 11.2 API Endpoint Organization

Feature-specific services should organize API operations.

For example:

| Feature        | Example operations                            |
| -------------- | --------------------------------------------- |
| Authentication | Register, login, logout, refresh session      |
| Conversations  | List, create, retrieve, rename, delete        |
| Chat           | Send message, retrieve messages               |
| Settings       | Retrieve and update conversation instructions |

The exact endpoints and request/response contracts will be defined in the API design phase.

### 11.3 Request Flow

```mermaid
sequenceDiagram
    actor User
    participant Component as React Component
    participant Service as Feature API Service
    participant Client as Axios Client
    participant Backend as Django API

    User->>Component: Perform action
    Component->>Service: Invoke operation
    Service->>Client: Send HTTP request
    Client->>Backend: HTTPS request
    Backend-->>Client: JSON response
    Client-->>Service: Process response
    Service-->>Component: Return result
    Component-->>User: Update interface
```

### 11.4 Error Handling

The frontend should distinguish between different categories of errors.

| Error category       | Expected frontend behavior                                                          |
| -------------------- | ----------------------------------------------------------------------------------- |
| Validation error     | Show relevant field or form feedback.                                               |
| Authentication error | Follow the authentication recovery flow.                                            |
| Authorization error  | Show an appropriate access-denied response.                                         |
| Network error        | Explain that the server could not be reached.                                       |
| Server error         | Show a safe general error message.                                                  |
| AI provider error    | Inform the user that generation failed and preserve appropriate conversation state. |
| Timeout              | Explain that the request took too long and allow safe recovery.                     |

The frontend should not display raw internal server exceptions to users.

## 12. Authentication State and Security

Authentication requires coordination between the frontend and backend.

### 12.1 Frontend Responsibilities

The frontend should:

- Submit credentials securely.
- Maintain the authentication state according to the selected token strategy.
- Attach authentication information to protected API requests.
- Handle expired or invalid sessions.
- Prevent normal navigation to protected pages when unauthenticated.
- Clear local authentication state during logout.

### 12.2 Backend Responsibilities

The backend remains responsible for:

- Verifying tokens.
- Identifying users.
- Enforcing resource ownership.
- Rejecting unauthorized operations.
- Protecting sensitive information.

### 12.3 Approved JWT Storage Strategy

The initial frontend implementation uses browser-managed JWT storage:

| Token | Storage | Lifetime |
| --- | --- | --- |
| Access token | JavaScript memory only | 15 minutes |
| Refresh token | `sessionStorage` | 7 days |

These lifetimes match the current backend SimpleJWT configuration.

The frontend must follow these rules:

1. Keep the access token in application memory. Do not persist it in `localStorage`, `sessionStorage`, IndexedDB, or cookies.
2. Store the current refresh token in `sessionStorage` under one documented application key.
3. Send access tokens only through the `Authorization: Bearer <access-token>` header on protected API requests.
4. Send the refresh token only to the backend refresh endpoint.
5. When a page reload clears the in-memory access token, attempt session restoration using the refresh token in `sessionStorage`.
6. When refresh succeeds, replace the stored refresh token with the newly rotated refresh token and keep the returned access token in memory.
7. Do not assume a refresh token remains valid after it has been rotated. Always use the latest returned refresh token.

### 12.4 Access-Token Refresh Coordination

The centralized Axios client owns token attachment and refresh coordination.

During application startup, authentication must begin in an explicit `initializing` state. The authentication state model is:

| State | Meaning |
| --- | --- |
| `initializing` | Session restoration or initial authentication verification is in progress. |
| `authenticated` | The current user has been successfully retrieved and verified. |
| `unauthenticated` | No usable authenticated session is available. |
| `initialization_error` | A temporary failure prevents the frontend from determining the session status. |

Startup behavior:

1. If no refresh token exists in `sessionStorage`, transition directly to `unauthenticated` without calling the refresh endpoint.
2. If a refresh token exists, attempt session restoration before protected route decisions or protected API requests proceed.
3. If refresh succeeds, immediately store the newly rotated refresh token and keep the returned access token in memory. Then request the authenticated `/auth/me/` endpoint.
4. If `/auth/me/` succeeds, store the current user and transition to `authenticated`.
5. If refresh returns a definitive authentication rejection (`401`), clear local authentication state and transition to `unauthenticated`.
6. If refresh fails because of a network error, timeout, or server-side failure (`5xx`), preserve the stored refresh token, clear any unusable in-memory access token, and transition to `initialization_error`. Do not treat a temporary infrastructure failure as proof that the session is invalid.
7. If `/auth/me/` returns `401` after a successful refresh, clear local authentication state and transition to `unauthenticated`.
8. If `/auth/me/` fails because of a network error, timeout, or server-side failure (`5xx`), preserve the tokens and transition to `initialization_error`. Retrying user retrieval must reuse the access token already obtained; it must not unnecessarily refresh again.
9. An `initialization_error` must provide a retry path. Route guards must wait during `initializing`, allow access only when `authenticated`, and must not redirect to login merely because the session status is temporarily unknown.

Refresh-token rotation creates an important uncertainty: the backend may successfully rotate and blacklist the submitted refresh token even if the response never reaches the browser. In that case, the browser may retain an obsolete token. Do not assume that preserving a token after a transport failure means it is still valid. Do not retry refresh indefinitely. If a subsequent refresh attempt receives a definitive `401`, clear local authentication state and transition to `unauthenticated`.

After initialization, apply the following request lifecycle:

1. Attach the current in-memory access token to protected requests.
2. When an eligible protected request receives `401`, initiate a refresh if one is not already running.
3. Concurrent requests must await the same in-flight refresh operation. Do not send multiple refresh requests using the same rotating refresh token.
4. After a successful refresh, update both token locations and retry each eligible original request at most once.
5. Mark retried requests so a second `401` cannot start an infinite refresh loop.
6. Do not invoke refresh recursively for login, registration, or refresh requests.
7. If refresh returns a definitive authentication rejection (`401`), clear the refresh token from `sessionStorage`, clear the in-memory access token and authenticated user, and transition to `unauthenticated`.
8. If refresh fails because of a network error, timeout, or server-side failure (`5xx`), preserve the stored refresh token, clear the unusable in-memory access token, and transition to `initialization_error`. Require an explicit retry; do not automatically start repeated refresh attempts.
9. For either failure category, reject the original failed request. Do not automatically replay it after refresh failure.

### 12.5 Logout and Revocation Semantics

The current backend does not expose a logout or access-token revocation endpoint.

Local logout therefore means:

- Clear the in-memory access token.
- Remove the refresh token from `sessionStorage`.
- Clear the authenticated user and other local authentication state.
- Navigate to the unauthenticated application experience.

This does not revoke an access token already issued by the backend. Such a token may remain valid until its 15-minute expiration. Refresh-token rotation and blacklisting do not provide immediate revocation of already-issued access tokens.

Do not describe local logout as server-side token revocation.

### 12.6 Browser Security Limitations

The refresh token in `sessionStorage` is accessible to JavaScript executing in the application's origin. An XSS vulnerability could expose it and compromise the user's session.

Required precautions:

- Prefer React's normal escaped rendering.
- Avoid unsafe HTML injection and sanitize untrusted rich content if introduced.
- Never log or expose access or refresh tokens.
- Never place tokens in URLs or application error messages.
- Use HTTPS in deployed environments.
- Keep dependencies updated and review security-sensitive changes.

`sessionStorage` is scoped to a browser tab's session, but it is not an HttpOnly security boundary.

HttpOnly-cookie authentication remains a possible future architecture. It would require coordinated backend cookie handling, CSRF protection, and deployment-specific CORS and cookie configuration.

## 13. Asynchronous UI Behavior

NexaMind communicates with a backend and an external AI provider. Therefore, frontend components must handle asynchronous operations explicitly.

### 13.1 Loading State

When initial message history is loading, the workspace presents a loading
state. The composer is not made available until initial history loading has
completed successfully.

When older messages are being retrieved:

- The older-history control communicates its loading state.
- Concurrent older-page requests are prevented.
- The message region exposes its busy state.
- A polite status announcement communicates that older messages are loading.

During message submission, the composer communicates whether the request is
being submitted or is still processing. Duplicate submissions are prevented
while a submission is active.

### 13.2 Success State

A completed message submission returns the persisted user and assistant
messages. The frontend appends these messages to the active history while
deduplicating by message ID.

The composer clears its draft only after a confirmed successful HTTP `200`
or `201` response. A `202 Accepted` processing response does not clear the
draft or append an assistant response.

The frontend remains consistent with server-owned message data.

### 13.3 Error and Recovery State

When a request fails:

- Display understandable feedback without exposing internal exceptions.
- Preserve the existing message history.
- Preserve the message draft when submission has not been confirmed.
- Provide a retry path where the operation can safely be retried.
- Avoid displaying an unconfirmed response as successful.

A submission retry reuses the original message content and idempotency key.
The frontend does not create a new logical submission merely because the
original response was delayed or uncertain.

For a `202 Accepted` response, the interface provides a way to check the
same pending submission again. A failed submission can be retried or its
draft can be unlocked for editing.

The frontend does not abort message-submission requests when the user
switches conversations. Instead, stale responses are prevented from
updating the currently active conversation.

Pending submission content is held in component memory. A page reload can
therefore lose the browser's pending retry state; the frontend does not
claim to provide persistent recovery across reloads.

### 13.4 Empty State

When no conversations or messages exist:

- Display a meaningful empty state.
- Explain the next useful action.
- Avoid presenting an empty interface as a failure.

An empty older-history page may still advance the pagination cursor.
The frontend must use the returned cursor and continuation state rather
than assuming that an empty page always means history is exhausted.

## 14. Chat Workspace Layout

The initial chat workspace is expected to contain three major areas.

### 14.1 Sidebar

Responsibilities:

- Display the application identity.
- Show available conversations.
- Provide conversation creation.
- Support conversation selection.
- Provide rename and delete actions.

### 14.2 Main Chat Area

Responsibilities:

- Display the selected conversation.
- Render user and assistant messages in chronological order.
- Retrieve older messages through cursor-based pagination.
- Display initial-loading, older-loading, empty, and pagination-error states.
- Preserve existing messages when pagination fails.
- Deduplicate messages when pages overlap or newly submitted messages are
  appended.
- Preserve the visible scroll position when older messages are prepended.
- Avoid applying a scroll adjustment when the message change was caused by
  a concurrent append rather than an older-page prepend.

Initial history retrieval and older-page retrieval are separate operations.
Older-page failures can be retried without discarding the currently
displayed messages.

Changing conversations must not expose stale messages or apply an old
conversation's asynchronous response to the new conversation.

### 14.3 Message Input Area

Responsibilities:

- Accept multiline user messages.
- Support Enter to submit and Shift+Enter to insert a newline.
- Avoid submitting while an input method editor (IME) is composing text.
- Grow the textarea with its content up to a maximum height, then use
  internal vertical scrolling.
- Display submission, processing, success, and failure feedback.
- Preserve the draft when a submission is not confirmed successful.
- Retry a pending submission with its original content and idempotency key.
- Clear the draft only after confirmed HTTP `200` or `201` success.
- Prevent unintended duplicate submissions.

The composer uses component memory for its draft and pending submission
state. It does not persist these values across page reloads in this
implementation.

The layout must adapt to smaller screens, where the sidebar may use a
collapsible navigation pattern.

## 15. Accessibility and Responsive Design

The frontend should follow practical accessibility principles.

Requirements include:

- Semantic HTML elements.
- Keyboard-accessible interactive controls.
- Visible focus indicators.
- Labels for form inputs.
- Appropriate accessible names for icon-only controls.
- Sufficient text and interface contrast.
- Accessible validation and error feedback.
- Responsive layouts without critical horizontal overflow.

Implemented chat interaction feedback includes:

- Busy-state exposure for initial history loading, older-page loading, and
  message submission.
- A polite status announcement when older messages are loading.
- An accessible error announcement for older-page failures.
- Focus movement to the retry control when a submission enters its error
  state.
- No unnecessary focus movement when submission succeeds.
- Keyboard submission behavior that preserves Shift+Enter newlines and
  avoids submitting during IME composition.

The design should be tested at representative desktop, tablet, and mobile viewport sizes.

## 16. Frontend Testing Strategy

Proposed testing tools:

- Vitest.
- React Testing Library.
- A suitable browser-based end-to-end testing tool to be selected later.

### 16.1 Unit Tests

Verify isolated behavior such as:

- Validation helpers.
- Formatting utilities.
- Small state-management functions.
- API error normalization.

### 16.2 Component Tests

Verify:

- Login and registration form behavior.
- Message rendering and chronological ordering.
- Message input validation and multiline keyboard behavior.
- Textarea auto-growth and internal scrolling.
- Loading indicators and accessible busy states.
- Submission success, processing, failure, and retry feedback.
- Draft retention and clearing only after confirmed success.
- Retry focus behavior and accessible error announcements.
- Older-message loading, pagination errors, and retry controls.
- Scroll preservation after older messages are prepended.

### 16.3 Integration Tests

Verify interactions between frontend features and a controlled backend API.

Examples:

- Authentication flow.
- Conversation list retrieval.
- Initial message-history retrieval and cursor pagination.
- Older-page failure and retry.
- Empty-page cursor progression.
- Message submission and successful response integration.
- Processing responses and idempotent retry.
- Conversation switching and stale-response protection.
- Deduplication when newly submitted messages overlap with history.
- Custom instruction updates.

### 16.4 End-to-End Tests

Verify important complete user journeys:

1. Register an account.
2. Log in.
3. Create a conversation.
4. Send a message.
5. Display the assistant response.
6. Refresh the application.
7. Retrieve the conversation history.
8. Log out.

Automated tests should use controlled backend responses rather than requiring live Gemini generation for every run.

## 17. Frontend Performance Considerations

The frontend should:

- Avoid unnecessary component re-rendering.
- Keep component responsibilities focused.
- Load only the data required for the current view.
- Use pagination or incremental loading for large histories where appropriate.
- Avoid introducing unnecessary dependencies.
- Optimize production builds.
- Use efficient asset handling.

Performance optimization should be driven by measurement rather than premature complexity.

## 18. Frontend Architectural Constraints

The frontend must not:

1. Connect directly to PostgreSQL.
2. Store Gemini credentials.
3. Construct authoritative AI context from untrusted client data.
4. Decide resource ownership.
5. Assume that hidden UI elements provide backend security.
6. Treat temporary React state as persistent application data.
7. Duplicate backend business rules unnecessarily.
8. Introduce a global state library without a demonstrated need.

## 19. Open Decisions

The following decisions remain for later implementation phases:

1. Exact CSS and Tailwind configuration.
2. Final route definitions and route-guard implementation.
3. Authentication context design.
4. Whether server-state caching requires a dedicated library.
5. Message pagination and incremental loading.
6. Chat scrolling behavior.
7. Mobile sidebar interaction.
8. Notification and toast implementation.
9. Frontend test and end-to-end tool configuration.

These decisions should be resolved when their implementation requirements become clear.

## 20. Frontend Architecture Review Checklist

Before frontend implementation, verify:

- [ ] React and JavaScript are used.
- [ ] Feature-based organization is understood.
- [ ] Shared and feature-specific responsibilities are distinct.
- [ ] Routing responsibilities are defined.
- [ ] Axios communication is centralized.
- [ ] Backend-owned data is distinguished from temporary UI state.
- [x] Initial JWT storage and refresh strategy are documented.
- [ ] Backend authorization is not delegated to React.
- [ ] Loading, error, and empty states are included in the design.
- [ ] Responsive behavior is considered.
- [ ] Accessibility is included.
- [ ] Testing responsibilities are defined.
- [ ] Unnecessary frontend complexity is avoided.

---

**Document status:** Draft — System Design

**Next review:** Before initializing the React application and implementing its first feature.

**Core principle:** Keep the frontend focused on user experience and interaction. Let the backend remain the authoritative owner of application rules, security, and persistent data.
