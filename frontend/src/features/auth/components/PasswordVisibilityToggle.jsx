import "./PasswordVisibilityToggle.css";

function PasswordVisibilityToggle({ visible, onToggle, disabled, field }) {
  const label = visible ? `Hide ${field}` : `Show ${field}`;

  return (
    <button
      className="password-visibility-toggle"
      type="button"
      aria-label={label}
      aria-pressed={visible}
      onClick={onToggle}
      disabled={disabled}
    >
      {visible ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" />
          <path d="M9.9 5.2A11 11 0 0121 12a11 11 0 01-2.1 3.1M6.2 6.2A11 11 0 003 12a11 11 0 0018 0" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 12s3.3-7 9-7 9 7 9 7-3.3 7-9 7-9-7-9-7z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )}
    </button>
  );
}

export default PasswordVisibilityToggle;
