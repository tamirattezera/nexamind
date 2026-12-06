class ConversationArchived(Exception):
    """Raised when a new message is submitted to an archived conversation."""

    error_code = "CONVERSATION_ARCHIVED"

    def __init__(self):
        super().__init__(
            "This conversation is archived. Restore it before sending a new message."
        )


class IdempotencyKeyReused(Exception):
    """Raised when an idempotency key is reused with different content."""

    error_code = "IDEMPOTENCY_KEY_REUSED"

    def __init__(self):
        super().__init__(
            "This idempotency key has already been used with different content."
        )


class ChatTurnAlreadyInProgress(Exception):
    """Raised when another generation is already active in the conversation."""

    error_code = "CHAT_TURN_ALREADY_IN_PROGRESS"

    def __init__(self):
        super().__init__(
            "A message is already being generated for this conversation."
        )


class GenerationRateLimitExceeded(Exception):
    """Raised when the authenticated user exceeds the generation rate limit."""

    error_code = "RATE_LIMIT_EXCEEDED"

    def __init__(self, *, retry_after_seconds=1):
        if type(retry_after_seconds) is not int or retry_after_seconds < 1:
            raise ValueError("retry_after_seconds must be a positive integer.")

        self.retry_after_seconds = retry_after_seconds
        super().__init__(
            "The generation submission rate limit has been exceeded."
        )


class FirstMessageOperationConsistencyError(RuntimeError):
    """Raised when persisted operation records violate lifecycle invariants."""
