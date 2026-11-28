function AuthRouteFallback({ mode, onRetry }) {
  if (mode === "loading") {
    return (
      <main className="auth-route-state" role="status" aria-live="polite">
        <p className="eyebrow">NexaMind</p>
        <h1>Restoring your session</h1>
        <p>Please wait while we securely check your account.</p>
      </main>
    );
  }

  return (
    <main className="auth-route-state" role="alert">
      <p className="eyebrow">Connection issue</p>
      <h1>We couldn't verify your session</h1>
      <p>
        The authentication service is temporarily unavailable.
        Check your connection and try again.
      </p>
      <button type="button" onClick={onRetry}>
        Try again
      </button>
    </main>
  );
}

export default AuthRouteFallback;
