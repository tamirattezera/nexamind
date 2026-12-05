import { Link } from "react-router-dom";

function SettingsPage() {
  return (
    <main className="mx-auto w-full max-w-[900px] px-[18px] py-7 min-[641px]:px-8 min-[641px]:py-10 min-[641px]:pb-16">
      <header className="mb-9">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.1em] text-muted-text">Preferences</p>
        <h1 className="m-0 text-[clamp(1.8rem,4vw,2.25rem)] text-primary-text">Settings</h1>
        <p className="mt-2.5 mb-0 leading-[1.6] text-muted-text">Manage your NexaMind workspace and conversation data.</p>
      </header>

      <section
        className="overflow-hidden rounded-[14px] border border-white/10 bg-raised-bg"
        aria-labelledby="settings-data-controls-heading"
      >
        <div className="px-[18px] pt-[22px] pb-[18px] min-[641px]:px-6">
          <h2 id="settings-data-controls-heading" className="m-0 text-base font-semibold text-primary-text">Data Controls</h2>
          <p className="mt-[7px] mb-0 text-sm leading-[1.5] text-muted-text">Manage your conversation history and archived content.</p>
        </div>

        <Link className="flex min-w-0 items-center gap-3 border-t border-white/10 px-[18px] py-5 text-inherit no-underline transition-colors hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-focus-ring min-[641px]:gap-4 min-[641px]:px-6" to="/archived">
          <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-white/[0.06] text-[1.1rem]" aria-hidden="true">
            ▣
          </span>

          <span className="grid min-w-0 flex-1 gap-[5px]">
            <span className="text-[0.925rem] font-semibold">Archived Chats</span>
            <span className="text-[0.825rem] leading-[1.5] text-muted-text">
              View, restore, or delete conversations you've archived.
            </span>
          </span>

          <span className="text-[1.2rem] text-muted-text" aria-hidden="true">
            →
          </span>
        </Link>
      </section>
    </main>
  );
}

export default SettingsPage;
