import uuid
from dataclasses import dataclass
from typing import TypeAlias

from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    GenerationSubmission,
    Message,
)


@dataclass(frozen=True, slots=True)
class AcceptedGeneration:
    """A newly accepted generation that may proceed to the provider."""

    chat_turn: ChatTurn


@dataclass(frozen=True, slots=True)
class ReplayedGeneration:
    """An existing generation request matched by its idempotency key."""

    chat_turn: ChatTurn


@dataclass(frozen=True, slots=True)
class AcceptedFirstMessage:
    """The five-record result of a newly accepted first-message operation."""

    conversation: Conversation
    user_message: Message
    chat_turn: ChatTurn
    generation_submission: GenerationSubmission
    operation: FirstMessageOperation


@dataclass(frozen=True, slots=True)
class ExistingFirstMessageOperation:
    """An existing operation found after the lookup or uniqueness race."""

    operation: FirstMessageOperation
    fingerprint_matches: bool


@dataclass(frozen=True, slots=True)
class FirstMessageOperationNotFound:
    """No operation matched the authenticated identity and idempotency key."""


@dataclass(frozen=True, slots=True)
class FirstMessageOperationInProgress:
    """Minimal state needed to report an active first-message operation."""

    operation_id: uuid.UUID
    status: str
    conversation_id: uuid.UUID


@dataclass(frozen=True, slots=True)
class FirstMessageOperationCompleted:
    """Persisted records required to reconstruct a completed first message."""

    conversation: Conversation
    operation: FirstMessageOperation
    chat_turn: ChatTurn
    user_message: Message
    assistant_message: Message


@dataclass(frozen=True, slots=True)
class FirstMessageOperationFailed:
    """Persisted operation and turn data required to replay a failure."""

    operation: FirstMessageOperation
    chat_turn: ChatTurn


@dataclass(frozen=True, slots=True)
class FirstMessageOperationDeleted:
    """An explicitly deleted first-message operation."""

    operation_id: uuid.UUID


@dataclass(frozen=True, slots=True)
class FirstMessageOperationExpired:
    """An expired operation or scrubbed tombstone."""

    operation_id: uuid.UUID


@dataclass(frozen=True, slots=True)
class FirstMessageOperationFingerprintConflict:
    """A live operation whose stored fingerprint differs from the request."""

    operation_id: uuid.UUID


FirstMessageOperationDecision: TypeAlias = (
    FirstMessageOperationNotFound
    | FirstMessageOperationInProgress
    | FirstMessageOperationCompleted
    | FirstMessageOperationFailed
    | FirstMessageOperationDeleted
    | FirstMessageOperationExpired
    | FirstMessageOperationFingerprintConflict
)
