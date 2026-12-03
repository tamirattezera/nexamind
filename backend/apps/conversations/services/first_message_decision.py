"""Resolve existing first-message operation state without HTTP concerns."""

from datetime import datetime
from uuid import UUID

from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.utils import timezone

from apps.conversations.idempotency import (
    FIRST_MESSAGE_FINGERPRINT_VERSION,
    fingerprint_first_message_request,
)
from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    Message,
)
from apps.conversations.operation_identity import resolve_first_message_operation
from apps.conversations.services.contracts import (
    FirstMessageOperationCompleted,
    FirstMessageOperationDecision,
    FirstMessageOperationDeleted,
    FirstMessageOperationExpired,
    FirstMessageOperationFailed,
    FirstMessageOperationFingerprintConflict,
    FirstMessageOperationInProgress,
    FirstMessageOperationNotFound,
)
from apps.conversations.services.exceptions import (
    FirstMessageOperationConsistencyError,
)
from apps.conversations.services.operation_lifecycle import (
    failure_http_status_for_code,
)


_TERMINAL_STATUSES = {
    FirstMessageOperation.Status.COMPLETED,
    FirstMessageOperation.Status.FAILED,
    FirstMessageOperation.Status.CONVERSATION_DELETED,
}

_ACTIVE_STATUSES = {
    FirstMessageOperation.Status.ACCEPTED,
    FirstMessageOperation.Status.GENERATING,
    FirstMessageOperation.Status.TITLE_GENERATING,
}


def decide_first_message_operation(
    *,
    user_id: int | str | UUID,
    idempotency_key: UUID,
    content: str,
    custom_instructions: str | None = None,
) -> FirstMessageOperationDecision:
    """Resolve and classify an existing first-message operation.

    The request text is fingerprinted using the stored operation version.
    Existing rows are re-read under Conversation then operation locks; the
    linked ChatTurn and Messages are read without acquiring further locks.
    """
    candidate = resolve_first_message_operation(
        user_id=user_id,
        idempotency_key=idempotency_key,
    )
    if candidate is None:
        return FirstMessageOperationNotFound()

    initial_conversation_id = candidate.conversation_id
    locked_conversation = None

    with transaction.atomic():
        if initial_conversation_id is not None:
            locked_conversation = (
                Conversation.objects.select_for_update()
                .filter(pk=initial_conversation_id)
                .first()
            )

        operation = (
            FirstMessageOperation.objects.select_for_update()
            .filter(
                pk=candidate.pk,
                user_key=candidate.user_key,
                user_key_version=candidate.user_key_version,
                idempotency_key=idempotency_key,
            )
            .first()
        )
        if operation is None:
            raise FirstMessageOperationConsistencyError(
                "A resolved first-message operation disappeared or changed identity."
            )

        return _decide_locked_operation(
            operation=operation,
            locked_conversation=locked_conversation,
            user_id=user_id,
            content=content,
            custom_instructions=custom_instructions,
            now=timezone.now(),
        )


def _decide_locked_operation(
    *,
    operation: FirstMessageOperation,
    locked_conversation: Conversation | None,
    user_id: int | str | UUID,
    content: str,
    custom_instructions: str | None,
    now: datetime,
) -> FirstMessageOperationDecision:
    if operation.tombstoned_at is not None:
        return FirstMessageOperationExpired(operation_id=operation.pk)

    if (
        operation.status in _TERMINAL_STATUSES
        and operation.expires_at <= now
    ):
        return FirstMessageOperationExpired(operation_id=operation.pk)

    if (
        operation.request_fingerprint is None
        or operation.fingerprint_version is None
    ):
        raise FirstMessageOperationConsistencyError(
            "A live first-message operation has no request fingerprint."
        )

    if operation.fingerprint_version != FIRST_MESSAGE_FINGERPRINT_VERSION:
        raise FirstMessageOperationConsistencyError(
            "The stored first-message fingerprint version is unsupported: "
            f"{operation.fingerprint_version}."
        )

    incoming_fingerprint = fingerprint_first_message_request(
        content,
        custom_instructions,
        version=operation.fingerprint_version,
    )
    if incoming_fingerprint != operation.request_fingerprint:
        return FirstMessageOperationFingerprintConflict(
            operation_id=operation.pk,
        )

    if operation.status == FirstMessageOperation.Status.CONVERSATION_DELETED:
        return FirstMessageOperationDeleted(operation_id=operation.pk)

    if operation.status not in _ACTIVE_STATUSES | {
        FirstMessageOperation.Status.COMPLETED,
        FirstMessageOperation.Status.FAILED,
    }:
        raise FirstMessageOperationConsistencyError(
            f"Unsupported first-message operation state: {operation.status}."
        )

    conversation, chat_turn = _load_linked_turn(
        operation=operation,
        locked_conversation=locked_conversation,
        user_id=user_id,
    )

    if operation.status in _ACTIVE_STATUSES:
        _validate_active_state(operation=operation, chat_turn=chat_turn)
        return FirstMessageOperationInProgress(
            operation_id=operation.pk,
            status=operation.status,
            conversation_id=conversation.pk,
        )

    if operation.status == FirstMessageOperation.Status.COMPLETED:
        _validate_completed_state(
            operation=operation,
            conversation=conversation,
            chat_turn=chat_turn,
        )
        return FirstMessageOperationCompleted(
            conversation=conversation,
            operation=operation,
            chat_turn=chat_turn,
            user_message=chat_turn.user_message,
            assistant_message=chat_turn.assistant_message,
        )

    _validate_failed_state(operation=operation, chat_turn=chat_turn)
    return FirstMessageOperationFailed(
        operation=operation,
        chat_turn=chat_turn,
    )


def _load_linked_turn(
    *,
    operation: FirstMessageOperation,
    locked_conversation: Conversation | None,
    user_id: int | str | UUID,
) -> tuple[Conversation, ChatTurn]:
    if (
        operation.conversation_id is None
        or locked_conversation is None
        or locked_conversation.pk != operation.conversation_id
    ):
        raise FirstMessageOperationConsistencyError(
            "A live first-message operation has no locked Conversation."
        )

    if str(locked_conversation.user_id) != str(user_id):
        raise FirstMessageOperationConsistencyError(
            "A first-message operation references another user's Conversation."
        )

    if operation.chat_turn_id is None:
        raise FirstMessageOperationConsistencyError(
            "A live first-message operation has no linked ChatTurn."
        )

    try:
        chat_turn = (
            ChatTurn.objects.select_related(
                "user_message",
                "assistant_message",
            )
            .get(pk=operation.chat_turn_id)
        )
    except ChatTurn.DoesNotExist as exc:
        raise FirstMessageOperationConsistencyError(
            "A live first-message operation references a missing ChatTurn."
        ) from exc

    if (
        chat_turn.conversation_id != operation.conversation_id
        or chat_turn.idempotency_key != operation.idempotency_key
    ):
        raise FirstMessageOperationConsistencyError(
            "A first-message operation and its ChatTurn have mismatched "
            "Conversation or idempotency references."
        )

    return locked_conversation, chat_turn


def _validate_active_state(
    *,
    operation: FirstMessageOperation,
    chat_turn: ChatTurn,
) -> None:
    if operation.status == FirstMessageOperation.Status.ACCEPTED:
        valid = (
            chat_turn.status == ChatTurn.Status.IN_PROGRESS
            and chat_turn.execution_claim_id is None
            and chat_turn.execution_claimed_at is None
            and chat_turn.assistant_message_id is None
            and chat_turn.completed_at is None
            and chat_turn.error_code is None
            and chat_turn.error_message is None
        )
    elif operation.status == FirstMessageOperation.Status.GENERATING:
        valid = (
            chat_turn.status == ChatTurn.Status.IN_PROGRESS
            and chat_turn.execution_claim_id is not None
            and chat_turn.execution_claimed_at is not None
            and chat_turn.assistant_message_id is None
            and chat_turn.completed_at is None
            and chat_turn.error_code is None
            and chat_turn.error_message is None
        )
    else:
        valid = (
            operation.status == FirstMessageOperation.Status.TITLE_GENERATING
            and chat_turn.status == ChatTurn.Status.COMPLETED
            and chat_turn.assistant_message_id is not None
            and chat_turn.completed_at is not None
            and chat_turn.execution_claim_id is None
            and chat_turn.execution_claimed_at is None
            and chat_turn.error_code is None
            and chat_turn.error_message is None
        )

    if not valid:
        raise FirstMessageOperationConsistencyError(
            "A first-message operation state does not match its ChatTurn."
        )


def _validate_completed_state(
    *,
    operation: FirstMessageOperation,
    conversation: Conversation,
    chat_turn: ChatTurn,
) -> None:
    if (
        chat_turn.status != ChatTurn.Status.COMPLETED
        or chat_turn.assistant_message_id is None
        or chat_turn.completed_at is None
        or chat_turn.execution_claim_id is not None
        or chat_turn.execution_claimed_at is not None
        or chat_turn.error_code is not None
        or chat_turn.error_message is not None
    ):
        raise FirstMessageOperationConsistencyError(
            "A completed first-message operation has a non-completed ChatTurn."
        )

    try:
        user_message = chat_turn.user_message
        assistant_message = chat_turn.assistant_message
    except ObjectDoesNotExist as exc:
        raise FirstMessageOperationConsistencyError(
            "A completed ChatTurn is missing an original Message."
        ) from exc

    if (
        user_message is None
        or assistant_message is None
        or user_message.conversation_id != conversation.pk
        or user_message.role != Message.Role.USER
        or assistant_message.conversation_id != conversation.pk
        or assistant_message.role != Message.Role.ASSISTANT
        or operation.conversation_id != conversation.pk
    ):
        raise FirstMessageOperationConsistencyError(
            "A completed ChatTurn's original Messages do not belong to its "
            "Conversation."
        )


def _validate_failed_state(
    *,
    operation: FirstMessageOperation,
    chat_turn: ChatTurn,
) -> None:
    if (
        chat_turn.status != ChatTurn.Status.FAILED
        or chat_turn.error_code is None
        or chat_turn.completed_at is None
        or chat_turn.assistant_message_id is not None
        or chat_turn.execution_claim_id is not None
        or chat_turn.execution_claimed_at is not None
        or operation.failure_code != chat_turn.error_code
        or operation.failure_http_status
        != failure_http_status_for_code(chat_turn.error_code)
    ):
        raise FirstMessageOperationConsistencyError(
            "A failed first-message operation's metadata does not match its "
            "ChatTurn."
        )
