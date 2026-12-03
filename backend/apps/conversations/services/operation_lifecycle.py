from django.utils import timezone
from rest_framework import status

from apps.conversations.models import ChatTurn, FirstMessageOperation


_FAILURE_HTTP_STATUS = {
    "AI_PROVIDER_TIMEOUT": status.HTTP_504_GATEWAY_TIMEOUT,
    "CHAT_TURN_PROCESSING_TIMEOUT": status.HTTP_504_GATEWAY_TIMEOUT,
    "AI_PROVIDER_ERROR": status.HTTP_502_BAD_GATEWAY,
    "INTERNAL_SERVER_ERROR": status.HTTP_500_INTERNAL_SERVER_ERROR,
}


def failure_http_status_for_code(failure_code: str) -> int:
    """Return the persisted public HTTP status for a ChatTurn failure code."""
    return _FAILURE_HTTP_STATUS.get(
        failure_code,
        status.HTTP_500_INTERNAL_SERVER_ERROR,
    )


_ALLOWED_PREVIOUS_STATUSES = {
    FirstMessageOperation.Status.GENERATING: {
        FirstMessageOperation.Status.ACCEPTED,
    },
    FirstMessageOperation.Status.TITLE_GENERATING: {
        FirstMessageOperation.Status.GENERATING,
    },
    FirstMessageOperation.Status.COMPLETED: {
        FirstMessageOperation.Status.TITLE_GENERATING,
    },
    FirstMessageOperation.Status.FAILED: {
        FirstMessageOperation.Status.ACCEPTED,
        FirstMessageOperation.Status.GENERATING,
    },
}


class FirstMessageOperationTransitionError(RuntimeError):
    """Raised when an operation cannot follow its linked ChatTurn transition."""


def transition_first_message_operation(
    chat_turn: ChatTurn,
    *,
    status_value: str,
    failure_code: str | None = None,
) -> FirstMessageOperation | None:
    """Synchronize a linked operation while its Conversation and ChatTurn are locked."""
    operation = (
        FirstMessageOperation.objects.select_for_update()
        .filter(chat_turn_id=chat_turn.pk)
        .first()
    )
    if operation is None:
        return None

    allowed_previous = _ALLOWED_PREVIOUS_STATUSES.get(status_value)
    if allowed_previous is None:
        raise ValueError(f"Unsupported first-message operation transition: {status_value}.")
    if operation.status not in allowed_previous:
        raise FirstMessageOperationTransitionError(
            f"Cannot transition first-message operation from "
            f"{operation.status} to {status_value}."
        )

    operation.status = status_value
    update_fields = ["status", "state_changed_at", "updated_at"]

    if status_value == FirstMessageOperation.Status.FAILED:
        if not failure_code:
            raise ValueError("A failed operation requires a failure code.")
        operation.failure_code = failure_code
        operation.failure_http_status = failure_http_status_for_code(
            failure_code,
        )
        update_fields.extend(["failure_code", "failure_http_status"])
    else:
        operation.failure_code = None
        operation.failure_http_status = None
        update_fields.extend(["failure_code", "failure_http_status"])

    operation.state_changed_at = timezone.now()
    operation.save(update_fields=update_fields)
    return operation
