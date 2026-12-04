import { useNavigate, useOutletContext, useParams } from "react-router-dom";

import MessageComposer from "../components/MessageComposer";
import MessageHistory from "../components/MessageHistory";
import useFirstMessageSubmission from "../hooks/useFirstMessageSubmission";
import useMessageHistory from "../hooks/useMessageHistory";
import useMessageSubmission from "../hooks/useMessageSubmission";
import "./ChatPage.css";

function WelcomeScreen() {
  const navigate = useNavigate();
  const outletContext = useOutletContext();
  const submission = useFirstMessageSubmission();

  function navigateAfterCompletion(response) {
    if (
      response &&
      (response.status === 200 || response.status === 201) &&
      response.data?.conversation?.id
    ) {
      outletContext?.onConversationCreated?.();
      navigate(`/chat/${response.data.conversation.id}`);
    }

    return response;
  }

  async function handleSubmit(content) {
    const response = await submission.submitMessage(content);
    return navigateAfterCompletion(response);
  }

  async function handleRetry() {
    const response = await submission.retrySubmission();
    return navigateAfterCompletion(response);
  }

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

        <MessageComposer
          status={submission.status}
          error={submission.error}
          onSubmit={handleSubmit}
          onRetry={handleRetry}
          onReset={submission.reset}
        />
      </div>
    </section>
  );
}

function ConversationChat({ conversationId }) {
  const history = useMessageHistory(conversationId);
  const submission = useMessageSubmission(conversationId);

  function appendSuccessfulResponse(response) {
    if (
      response &&
      (response.status === 200 || response.status === 201)
    ) {
      history.appendMessages([
        response.data.user_message,
        response.data.assistant_message,
      ]);
    }

    return response;
  }

  async function handleSubmit(content) {
    const response = await submission.submitMessage(content);
    return appendSuccessfulResponse(response);
  }

  async function handleRetry() {
    const response = await submission.retrySubmission();
    return appendSuccessfulResponse(response);
  }

  return (
    <div className="chat-workspace">
      <MessageHistory
        messages={history.messages}
        isLoading={history.isLoading}
        isLoadingOlder={history.isLoadingOlder}
        hasMore={history.hasMore}
        error={history.error}
        olderError={history.olderError}
        onLoadOlder={history.loadOlderMessages}
        onRetry={history.retry}
      />

      {!history.isLoading && !history.error && (
        <MessageComposer
          status={submission.status}
          error={submission.error}
          onSubmit={handleSubmit}
          onRetry={handleRetry}
          onReset={submission.reset}
        />
      )}
    </div>
  );
}

function ChatPage() {
  const { conversationId } = useParams();

  if (!conversationId) {
    return <WelcomeScreen />;
  }

  return (
    <ConversationChat
      key={conversationId}
      conversationId={conversationId}
    />
  );
}

export default ChatPage;
