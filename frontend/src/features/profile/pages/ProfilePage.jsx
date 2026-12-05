import { useState } from "react";
import useAuth from "../../auth/hooks/useAuth";

function ProfileForm({ user, updateUser }) {
  const [firstName, setFirstName] = useState(user?.first_name ?? "");
  const [lastName, setLastName] = useState(user?.last_name ?? "");
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setStatus("saving");
    setError("");

    try {
      await updateUser({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
      });
      setStatus("saved");
    } catch (requestError) {
      setStatus("error");
      setError(
        requestError.response?.data?.first_name?.[0] ||
        requestError.response?.data?.last_name?.[0] ||
        requestError.message ||
        "Your profile could not be updated. Please try again.",
      );
    }
  }

  const displayName = [user?.first_name, user?.last_name]
    .filter(Boolean)
    .join(" ");

  return (
    <main className="mx-auto w-[calc(100%-32px)] max-w-[760px] pb-[72px] pt-8 min-[601px]:w-[calc(100%-48px)] min-[601px]:pt-[54px]">
      <header className="mb-[30px]">
        <p className="mb-[9px] text-[11px] font-bold uppercase tracking-[0.12em] text-muted-text">Account</p>
        <h1 className="m-0 text-[clamp(26px,4vw,34px)] tracking-[-0.04em] text-primary-text">Profile</h1>
        <p className="mt-2.5 mb-0 leading-[1.6] text-secondary-text">Manage the personal details associated with your NexaMind account.</p>
      </header>

      <section className="overflow-hidden rounded-2xl border border-default-border bg-raised-bg" aria-labelledby="profile-details-heading">
        <div className="flex items-center gap-[15px] border-b border-default-border p-[18px] min-[601px]:p-[23px]">
          <div className="grid size-12 shrink-0 place-items-center rounded-[14px] border border-white/20 bg-gradient-to-br from-[#426D7A] to-[#29434e] text-[19px] font-bold text-white" aria-hidden="true">
            {(displayName || user?.email || "N").charAt(0).toUpperCase()}
          </div>
          <div>
            <h2 id="profile-details-heading" className="m-0 text-[15px] text-primary-text">{displayName || "Your profile"}</h2>
            <p className="mt-[5px] mb-0 text-xs text-secondary-text">{user?.email}</p>
          </div>
        </div>

        <form className="grid gap-5 p-[18px] min-[601px]:p-6" onSubmit={handleSubmit}>
          <label className="grid gap-2 text-[13px] font-semibold text-primary-text">
            <span>First name</span>
            <input
              className="min-h-11 w-full rounded-[9px] border border-default-border bg-input-bg px-3 py-2.5 text-[13px] text-primary-text outline-none focus:border-accent focus:ring-[3px] focus:ring-focus-ring/15"
              autoComplete="given-name"
              maxLength={150}
              value={firstName}
              onChange={(event) => {
                setFirstName(event.target.value);
                setStatus("idle");
              }}
            />
          </label>

          <label className="grid gap-2 text-[13px] font-semibold text-primary-text">
            <span>Last name</span>
            <input
              className="min-h-11 w-full rounded-[9px] border border-default-border bg-input-bg px-3 py-2.5 text-[13px] text-primary-text outline-none focus:border-accent focus:ring-[3px] focus:ring-focus-ring/15"
              autoComplete="family-name"
              maxLength={150}
              value={lastName}
              onChange={(event) => {
                setLastName(event.target.value);
                setStatus("idle");
              }}
            />
          </label>

          <label className="grid gap-2 text-[13px] font-semibold text-primary-text">
            <span>Email address</span>
            <input
              className="min-h-11 w-full rounded-[9px] border border-default-border bg-input-bg px-3 py-2.5 text-[13px] text-secondary-text opacity-80 outline-none read-only:cursor-not-allowed focus:border-accent focus:ring-[3px] focus:ring-focus-ring/15"
              type="email"
              value={user?.email ?? ""}
              readOnly
              aria-describedby="profile-email-help"
            />
            <small id="profile-email-help" className="text-[11px] font-normal text-muted-text">
              Your email address cannot be changed here.
            </small>
          </label>

          {error && (
            <p className="m-0 text-xs text-danger" role="alert">
              {error}
            </p>
          )}

          {status === "saved" && (
            <p className="m-0 text-xs text-secondary-text" role="status">
              Profile updated successfully.
            </p>
          )}

          <div className="flex justify-end pt-1">
            <button className="min-h-[42px] rounded-[9px] border border-transparent bg-accent px-[17px] text-[13px] font-bold text-on-accent hover:bg-accent-hover disabled:cursor-wait disabled:opacity-65" type="submit" disabled={status === "saving"}>
              {status === "saving" ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}

function ProfilePage() {
  const { user, updateUser } = useAuth();

  return (
    <ProfileForm
      key={user?.id ?? user?.email ?? "anonymous"}
      user={user}
      updateUser={updateUser}
    />
  );
}

export default ProfilePage;
