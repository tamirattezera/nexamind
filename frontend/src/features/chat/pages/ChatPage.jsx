function ChatPage() {
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-content">
        <div className="welcome-mark" aria-hidden="true">
          ✳
        </div>

        <p className="welcome-eyebrow">YOUR AI WORKSPACE</p>

        <h1 className="welcome-title" id="welcome-title">
          A clearer space{" "}
          <span>to think and create.</span>
        </h1>

        <p className="welcome-description">
          Explore ideas, work through problems, and turn your thoughts into
          something meaningful.
        </p>

        <p className="welcome-note">
          <span className="welcome-note-indicator" aria-hidden="true" />
          Your conversations will start here.
        </p>
      </div>
    </section>
  );
}

export default ChatPage;
