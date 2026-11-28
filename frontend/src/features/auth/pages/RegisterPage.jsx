import { useState } from "react";
import { Link } from "react-router-dom";
import { register } from "../services/authService";
import "./RegisterPage.css";

function getRegistrationErrors(error) {
  const data = error.response?.data;

  if (!error.response) {
    return {
      form: "Unable to connect. Check your internet connection and try again.",
    };
  }

  if (error.response.status === 400 && data) {
    return {
      email: Array.isArray(data.email) ? data.email.join(" ") : "",
      password: Array.isArray(data.password)
        ? data.password.join(" ")
        : "",
      password_confirm: Array.isArray(data.password_confirm)
        ? data.password_confirm.join(" ")
        : "",
      form: "Please review the information and try again.",
    };
  }

  return {
    form: "Something went wrong while creating your account. Please try again.",
  };
}

function RegisterPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();

    if (isSubmitting) return;

    setErrors({});

    if (password !== passwordConfirm) {
      setErrors({ password_confirm: "Passwords do not match." });
      return;
    }

    setIsSubmitting(true);

    try {
      await register({
        email: email.trim(),
        password,
        password_confirm: passwordConfirm,
      });

      setIsRegistered(true);
    } catch (error) {
      setErrors(getRegistrationErrors(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isRegistered) {
    return (
      <main className="auth-page">
        <section className="auth-card" aria-labelledby="register-success-title">
          <Link className="auth-brand" to="/login" aria-label="NexaMind home">
            <span className="brand-mark">N</span>
            <span>NexaMind</span>
          </Link>

          <div className="auth-heading">
            <p className="eyebrow">You're all set</p>
            <h1 id="register-success-title">Account created successfully</h1>
            <p>Your account is ready. Sign in to start your conversations.</p>
          </div>

          <Link className="auth-submit auth-submit-link" to="/login">
            Sign in
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="register-title">
        <Link className="auth-brand" to="/login" aria-label="NexaMind home">
          <span className="brand-mark">N</span>
          <span>NexaMind</span>
        </Link>

        <div className="auth-heading">
          <p className="eyebrow">Get started</p>
          <h1 id="register-title">Create your account</h1>
          <p>Set up your workspace and start exploring your ideas.</p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-field">
            <label htmlFor="register-email">Email address</label>
            <input
              id="register-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={isSubmitting}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "register-email-error" : undefined}
            />
            {errors.email && (
              <p className="auth-field-error" id="register-email-error">
                {errors.email}
              </p>
            )}
          </div>

          <div className="auth-field">
            <label htmlFor="register-password">Password</label>
            <input
              id="register-password"
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="Create a password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              disabled={isSubmitting}
              aria-invalid={Boolean(errors.password)}
              aria-describedby={
                errors.password ? "register-password-error" : undefined
              }
            />
            {errors.password && (
              <p className="auth-field-error" id="register-password-error">
                {errors.password}
              </p>
            )}
          </div>

          <div className="auth-field">
            <label htmlFor="register-password-confirm">Confirm password</label>
            <input
              id="register-password-confirm"
              name="password_confirm"
              type="password"
              autoComplete="new-password"
              placeholder="Enter your password again"
              value={passwordConfirm}
              onChange={(event) => setPasswordConfirm(event.target.value)}
              required
              disabled={isSubmitting}
              aria-invalid={Boolean(errors.password_confirm)}
              aria-describedby={
                errors.password_confirm
                  ? "register-confirm-error"
                  : undefined
              }
            />
            {errors.password_confirm && (
              <p className="auth-field-error" id="register-confirm-error">
                {errors.password_confirm}
              </p>
            )}
          </div>

          {errors.form && (
            <p className="auth-error" role="alert">
              {errors.form}
            </p>
          )}

          <button
            className="auth-submit"
            type="submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Creating account..." : "Create account"}
          </button>
        </form>

        <p className="auth-switch">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </section>
    </main>
  );
}

export default RegisterPage;
