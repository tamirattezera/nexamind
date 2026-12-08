import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import useAuth from "../hooks/useAuth";
import BrandMark from "../../../components/brand/BrandMark";
import PasswordVisibilityToggle from "../components/PasswordVisibilityToggle";

function getLoginErrorMessage(error) {
  const status = error.response?.status;

  if (status === 401) {
    return "Invalid email or password.";
  }

  if (status === 429) {
    const retryAfter = Number(error.response.headers?.["retry-after"]);

    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      const minutes = Math.ceil(retryAfter / 60);

      return `Too many login attempts. Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }

    return "Too many login attempts. Please wait before trying again.";
  }

  if (status === 503) {
    return "Login is temporarily unavailable. Please try again later.";
  }

  if (status === 400) {
    return "Please check your email and password and try again.";
  }

  if (!error.response) {
    return "Unable to connect. Check your internet connection and try again.";
  }

  return "Something went wrong while signing in. Please try again.";
}

function getSafeReturnDestination(from) {
  if (
    !from ||
    typeof from.pathname !== "string" ||
    !from.pathname.startsWith("/") ||
    from.pathname.startsWith("//")
  ) {
    return "/chat";
  }

  return {
    pathname: from.pathname,
    search: from.search ?? "",
    hash: from.hash ?? "",
  };
}

function LoginPage() {
  const { login, isAuthenticating } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();

    if (isAuthenticating) {
      return;
    }

    setErrorMessage("");

    try {
      await login({ email: email.trim(), password });

      navigate(getSafeReturnDestination(location.state?.from), {
        replace: true,
      });
    } catch (error) {
      setErrorMessage(getLoginErrorMessage(error));
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="login-title">
        <Link className="auth-brand" to="/login" aria-label="NexaMind home">
          <BrandMark />
          <span>NexaMind</span>
        </Link>

        <div className="auth-heading">
          <p className="eyebrow">Welcome back</p>
          <h1 id="login-title">Sign in to your workspace</h1>
          <p>Continue your conversations and pick up where you left off.</p>
        </div>

        {location.state?.logoutUnconfirmed && (
          <p className="auth-error" role="alert">
            You are signed out on this device, but server-side token revocation
            could not be confirmed.
          </p>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-field">
            <label htmlFor="login-email">Email address</label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={isAuthenticating}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="login-password">Password</label>
            <div className="auth-password-input">
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={isAuthenticating}
              />
              <PasswordVisibilityToggle
                visible={showPassword}
                onToggle={() => setShowPassword((current) => !current)}
                disabled={isAuthenticating}
                field="password"
              />
            </div>
          </div>

          {errorMessage && (
            <p className="auth-error" role="alert">
              {errorMessage}
            </p>
          )}

          <button
            className="auth-submit"
            type="submit"
            disabled={isAuthenticating}
          >
            {isAuthenticating ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <p className="auth-switch">
          Don't have an account? <Link to="/register">Create one</Link>
        </p>
      </section>
    </main>
  );
}

export default LoginPage;
