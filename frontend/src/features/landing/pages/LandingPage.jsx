import { Link } from "react-router-dom";
import BrandMark from "../../../components/brand/BrandMark";
import "./LandingPage.css";

const capabilities = [
  {
    number: "01",
    title: "Explore ideas",
    description:
      "Ask questions, explore new topics, and use AI conversations to turn rough thoughts into clearer ideas.",
    symbol: "✳",
  },
  {
    number: "02",
    title: "Make progress",
    description:
      "Solve problems, understand unfamiliar concepts, and work through challenges with AI assistance.",
    symbol: "↗",
  },
  {
    number: "03",
    title: "Keep your thinking",
    description:
      "Save your conversations and return to previous ideas whenever you're ready to continue.",
    symbol: "⌘",
  },
];

function LandingPage() {
  return (
    <main className="landing-page">
      <div className="landing-grain" aria-hidden="true" />

      <header className="landing-header">
        <Link className="landing-brand" to="/" aria-label="NexaMind home">
          <BrandMark />
          <span>NexaMind</span>
        </Link>

        <nav className="landing-nav" aria-label="Main navigation">
          <a href="#experience">Experience</a>
          <a href="#capabilities">What you can do</a>
        </nav>

        <div className="landing-header-actions">
          <Link className="landing-signin" to="/login">
            Sign in
          </Link>
          <Link className="landing-nav-cta" to="/register">
            Get started <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>

      <section className="landing-hero">
        <div className="landing-hero-copy">
          <div className="landing-kicker">
            <span className="landing-kicker-dot" />
            A NEW SPACE FOR YOUR THINKING
          </div>

          <h1>
            Give your
            <br />
            ideas <span>room</span>
            <br />
            to become.
          </h1>

          <p className="landing-hero-description">
            NexaMind is an AI-powered workspace where you can explore ideas,
            ask questions, solve problems, learn new concepts, and turn
            conversations into meaningful work.
          </p>

          <div className="landing-hero-actions">
            <Link className="landing-primary-cta" to="/register">
              Start exploring <span aria-hidden="true">↗</span>
            </Link>
            <Link className="landing-secondary-cta" to="/login">
              I already have an account
            </Link>
          </div>

          <div className="landing-hero-note">
            <span className="landing-note-line" />
            YOUR NEXT THOUGHT COULD START HERE
          </div>
        </div>

        <div
          className="landing-visual"
          id="experience"
          aria-label="Illustration of the NexaMind AI workspace"
        >
          <div className="landing-visual-orbit landing-orbit-one" />
          <div className="landing-visual-orbit landing-orbit-two" />
          <div className="landing-orbit-point landing-point-one" />
          <div className="landing-orbit-point landing-point-two" />
          <div className="landing-orbit-point landing-point-three" />

          <div className="landing-floating-label landing-label-top">
            <span>✳</span> Curiosity, meet clarity.
          </div>

          <div className="landing-product-card">
            <div className="landing-product-top">
              <div className="landing-product-brand">
                <BrandMark />
                <span>NexaMind</span>
              </div>
              <span className="landing-product-status">
                <span /> WORKSPACE
              </span>
            </div>

            <div className="landing-product-body">
              <span className="landing-product-eyebrow">
                A SPACE TO THINK
              </span>
              <h2>Where should we begin?</h2>
              <p>
                Every great idea starts somewhere. Bring yours into the
                conversation.
              </p>

              <div className="landing-prompt">
                <span>Ask anything. Explore everything.</span>
                <span className="landing-prompt-arrow">↗</span>
              </div>

              <div className="landing-suggestion-label">
                A FEW PLACES TO START
              </div>
              <div className="landing-suggestions">
                <span>Explore an idea</span>
                <span>Solve a problem</span>
                <span>Learn something new</span>
              </div>
            </div>

            <div className="landing-product-footer">
              <span>YOUR THOUGHTS, IN MOTION</span>
              <span>01 — ∞</span>
            </div>
          </div>

          <div className="landing-floating-label landing-label-bottom">
            <span>↗</span> Think beyond the first answer.
          </div>

          <span className="landing-visual-index">FIG. 01 / THE THINKING SPACE</span>
        </div>
      </section>

      <section className="landing-manifesto">
        <span className="landing-section-index">A DIFFERENT KIND OF WORKSPACE</span>
        <p>
          Not just somewhere to find answers.
          <br />
          <span>Somewhere to discover better questions.</span>
        </p>
      </section>

      <section className="landing-capabilities" id="capabilities">
        <div className="landing-section-heading">
          <div>
            <span className="landing-section-index">BUILT FOR YOUR CURIOSITY</span>
            <h2>Make space for <span>what's next.</span></h2>
          </div>
          <p>
            An AI workspace for exploring ideas, solving problems, learning,
            and keeping your conversations organized.
          </p>
        </div>

        <div className="landing-capability-grid">
          {capabilities.map((capability) => (
            <article className="landing-capability" key={capability.number}>
              <div className="landing-capability-top">
                <span>{capability.number}</span>
                <span className="landing-capability-symbol">
                  {capability.symbol}
                </span>
              </div>
              <h3>{capability.title}</h3>
              <p>{capability.description}</p>
              <span className="landing-capability-line" />
            </article>
          ))}
        </div>
      </section>

      <section className="landing-final-cta">
        <span className="landing-section-index">THE NEXT MOVE IS YOURS</span>
        <h2>
          Start with a thought.
          <br />
          <span>See where it takes you.</span>
        </h2>
        <Link className="landing-primary-cta" to="/register">
          Enter your thinking space <span aria-hidden="true">↗</span>
        </Link>
      </section>

      <footer className="landing-footer">
        <Link className="landing-brand" to="/" aria-label="NexaMind home">
          <BrandMark />
          <span>NexaMind</span>
        </Link>
        <span>Made for curious minds.</span>
        <Link to="/login">Your workspace ↗</Link>
      </footer>
    </main>
  );
}

export default LandingPage;
