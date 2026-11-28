function ChatPage() {
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-icon" aria-hidden="true">
        ✳
      </div>

      <p className="eyebrow">YOUR AI WORKSPACE</p>

      <h1 id="welcome-title">
        A clearer space
        <br />
        to think and create.
      </h1>

      <p className="welcome-description">
        Explore ideas, work through problems, and turn your thoughts into
        something meaningful.
      </p>

      <p className="welcome-note">Your conversations will start here.</p>
    </section>
  );
}

export default ChatPage;
