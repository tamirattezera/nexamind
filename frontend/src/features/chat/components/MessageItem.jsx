const ROLE_LABELS = {
  user: "You",
  assistant: "NexaMind",
  system: "System",
};

function MessageItem({ message }) {
  const roleLabel = ROLE_LABELS[message.role] ?? "Message";

  return (
    <li className={`message-item message-item--${message.role}`}>
      <article
        className="message-item__content"
        aria-label={`${roleLabel} message`}
      >
        <p className="message-item__role">{roleLabel}</p>
        <p className="message-item__text">{message.content}</p>
      </article>
    </li>
  );
}

export default MessageItem;
