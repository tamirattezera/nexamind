import logging
import re
import traceback
import unicodedata
import uuid
from dataclasses import replace

from django.core.exceptions import ImproperlyConfigured
from django.db import transaction
from django.utils import timezone

from apps.ai.contracts import ConversationMessage, GenerationRequest
from apps.ai.providers.gemini import (
    ProviderError,
    ProviderTimeoutError,
)
from apps.ai.services import generate_response
from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    Message,
)

from .acceptance import (
    FIRST_MESSAGE_TITLE_MAX_LENGTH,
    derive_initial_conversation_title,
)
from .contracts import AcceptedFirstMessage, AcceptedGeneration
from .execution import prepare_generation_execution
from .operation_lifecycle import transition_first_message_operation


class FirstMessageExecutionConsistencyError(RuntimeError):
    """Raised when first-message completion invariants are violated."""


logger = logging.getLogger(__name__)


def _log_generation_exception(message: str, exception: Exception) -> None:
    """Log exception type and traceback frames without exception text."""
    logger.error(
        "%s (%s)\n%s",
        message,
        type(exception).__name__,
        "".join(traceback.format_tb(exception.__traceback__)),
    )


_PROVIDER_TIMEOUT_CODE = "AI_PROVIDER_TIMEOUT"
_PROVIDER_ERROR_CODE = "AI_PROVIDER_ERROR"
_INTERNAL_ERROR_CODE = "INTERNAL_SERVER_ERROR"

_PROVIDER_TIMEOUT_MESSAGE = "The AI provider request timed out."
_PROVIDER_ERROR_MESSAGE = "The AI provider could not complete the request."
_INTERNAL_ERROR_MESSAGE = (
    "An internal error prevented generation from completing."
)


def _lock_chat_turn(*, chat_turn_id, conversation_id):
    """
    Lock Conversation first, then ChatTurn.

    This preserves the lock order used by the acceptance service.
    The caller must already be inside transaction.atomic().
    """
    Conversation.objects.select_for_update().get(pk=conversation_id)

    chat_turn = ChatTurn.objects.select_for_update().get(
        pk=chat_turn_id,
    )

    if chat_turn.conversation_id != conversation_id:
        raise ValueError("ChatTurn conversation does not match its accepted reference.")

    return chat_turn



def _acquire_execution_claim(*, chat_turn_id, conversation_id):
    """Atomically acquire execution ownership for one in-progress turn."""
    with transaction.atomic():
        chat_turn = _lock_chat_turn(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
        )

        if chat_turn.status != ChatTurn.Status.IN_PROGRESS:
            raise ValueError(
                "Only an in-progress ChatTurn can be executed."
            )

        if chat_turn.execution_claim_id is not None:
            return chat_turn, None

        claim_id = uuid.uuid4()
        claimed_at = timezone.now()

        chat_turn.execution_claim_id = claim_id
        chat_turn.execution_claimed_at = claimed_at
        chat_turn.save(
            update_fields=[
                "execution_claim_id",
                "execution_claimed_at",
            ]
        )
        transition_first_message_operation(
            chat_turn,
            status_value=FirstMessageOperation.Status.GENERATING,
        )

    return chat_turn, claim_id


def _persist_failure(
    *,
    chat_turn_id,
    conversation_id,
    claim_id,
    error_code,
    error_message,
):
    """Persist failure only while this worker still owns the execution claim."""
    with transaction.atomic():
        chat_turn = _lock_chat_turn(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
        )

        if (
            chat_turn.status != ChatTurn.Status.IN_PROGRESS
            or chat_turn.execution_claim_id != claim_id
        ):
            return chat_turn

        chat_turn.status = ChatTurn.Status.FAILED
        chat_turn.error_code = error_code
        chat_turn.error_message = error_message
        chat_turn.completed_at = timezone.now()
        chat_turn.execution_claim_id = None
        chat_turn.execution_claimed_at = None

        chat_turn.save(
            update_fields=[
                "status",
                "error_code",
                "error_message",
                "completed_at",
                "execution_claim_id",
                "execution_claimed_at",
            ]
        )
        transition_first_message_operation(
            chat_turn,
            status_value=FirstMessageOperation.Status.FAILED,
            failure_code=chat_turn.error_code,
        )

    return chat_turn


def _persist_success(
    *,
    chat_turn_id,
    conversation_id,
    claim_id,
    generation_result,
):
    """Persist success only while this worker still owns the execution claim."""
    with transaction.atomic():
        chat_turn = _lock_chat_turn(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
        )

        if (
            chat_turn.status != ChatTurn.Status.IN_PROGRESS
            or chat_turn.execution_claim_id != claim_id
        ):
            return chat_turn

        assistant_message = Message.objects.create(
            conversation_id=conversation_id,
            role=Message.Role.ASSISTANT,
            content=generation_result.text,
        )

        chat_turn.assistant_message = assistant_message
        chat_turn.model_name = generation_result.model_name
        chat_turn.input_tokens = generation_result.input_tokens
        chat_turn.output_tokens = generation_result.output_tokens
        chat_turn.total_tokens = generation_result.total_tokens
        chat_turn.status = ChatTurn.Status.COMPLETED
        chat_turn.completed_at = timezone.now()

        chat_turn.error_code = None
        chat_turn.error_message = None
        chat_turn.execution_claim_id = None
        chat_turn.execution_claimed_at = None

        chat_turn.save(
            update_fields=[
                "assistant_message",
                "model_name",
                "input_tokens",
                "output_tokens",
                "total_tokens",
                "status",
                "completed_at",
                "error_code",
                "error_message",
                "execution_claim_id",
                "execution_claimed_at",
            ]
        )
        transition_first_message_operation(
            chat_turn,
            status_value=FirstMessageOperation.Status.TITLE_GENERATING,
        )

    return chat_turn


def _normalize_generated_title(value: str) -> str | None:
    """Normalize a provider title and reject blank or overlong results."""
    if not isinstance(value, str):
        return None

    normalized = unicodedata.normalize("NFC", value)
    normalized = re.sub(r"\s+", " ", normalized).strip()

    if not normalized or len(normalized) > FIRST_MESSAGE_TITLE_MAX_LENGTH:
        return None

    return normalized


def _generate_first_message_title(
    *,
    prompt: str,
    assistant_response: str,
    config,
) -> str:
    """Generate a title with one provider attempt and a strict five-second timeout."""
    fallback = derive_initial_conversation_title(prompt)

    request = GenerationRequest(
        messages=(
            ConversationMessage(role="user", content=prompt),
            ConversationMessage(role="assistant", content=assistant_response),
        ),
        system_instruction=(
            "Create a concise conversation title based on the user's original "
            "prompt and the assistant's response. Return only the title, with "
            "no quotation marks, explanation, or formatting. Keep it within "
            "255 characters."
        ),
    )

    try:
        title_config = replace(config, timeout_ms=5000)
        result = generate_response(
            request,
            config=title_config,
            max_attempts=1,
        )
        title = _normalize_generated_title(result.text)

        if title is None:
            logger.warning(
                "First-message title provider returned an invalid title; using fallback."
            )
            return fallback

        return title

    except Exception as exc:
        _log_generation_exception(
            "First-message title generation failed; using fallback.",
            exc,
        )
        return fallback


def _persist_first_message_completion(
    *,
    chat_turn_id,
    conversation_id,
    title,
):
    """Persist the best available title and complete the first-message operation."""
    with transaction.atomic():
        chat_turn = _lock_chat_turn(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
        )
        conversation = Conversation.objects.get(pk=conversation_id)

        if chat_turn.status != ChatTurn.Status.COMPLETED:
            raise FirstMessageExecutionConsistencyError(
                "First-message ChatTurn must be completed before operation completion."
            )

        if chat_turn.assistant_message_id is None:
            raise FirstMessageExecutionConsistencyError(
                "Completed first-message ChatTurn must have an assistant message."
            )

        if conversation.title_source == "auto":
            conversation.title = title
            conversation.save(update_fields=["title", "updated_at"])

        transition_first_message_operation(
            chat_turn,
            status_value=FirstMessageOperation.Status.COMPLETED,
        )

    return chat_turn


def execute_generation(
    accepted: AcceptedGeneration | AcceptedFirstMessage,
) -> ChatTurn:
    """
    Execute one newly accepted generation synchronously.

    Provider execution happens outside database transactions.
    Persistence uses short transactions with a consistent lock order.
    """
    if not isinstance(accepted, (AcceptedGeneration, AcceptedFirstMessage)):
        raise TypeError(
            "execute_generation requires an AcceptedGeneration or AcceptedFirstMessage."
        )

    chat_turn_id = accepted.chat_turn.pk
    conversation_id = accepted.chat_turn.conversation_id

    # Acquire persistent execution ownership before preparation or provider work.
    chat_turn, claim_id = _acquire_execution_claim(
        chat_turn_id=chat_turn_id,
        conversation_id=conversation_id,
    )

    # Another worker already owns this turn. Do not call the provider again.
    if claim_id is None:
        return chat_turn

    # Only preparation and provider execution are inside this try block.
    # No database transaction or row lock is held during the provider call.
    try:
        execution_input = prepare_generation_execution(chat_turn)

        generation_result = generate_response(
            execution_input.request,
            config=execution_input.config,
        )

    except ProviderTimeoutError as exc:
        _log_generation_exception("Gemini generation timed out.", exc)
        return _persist_failure(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
            claim_id=claim_id,
            error_code=_PROVIDER_TIMEOUT_CODE,
            error_message=_PROVIDER_TIMEOUT_MESSAGE,
        )

    except ProviderError as exc:
        _log_generation_exception("Gemini generation failed.", exc)
        return _persist_failure(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
            claim_id=claim_id,
            error_code=_PROVIDER_ERROR_CODE,
            error_message=_PROVIDER_ERROR_MESSAGE,
        )

    except ImproperlyConfigured as exc:
        _log_generation_exception("Generation configuration failed.", exc)
        return _persist_failure(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
            claim_id=claim_id,
            error_code=_INTERNAL_ERROR_CODE,
            error_message=_INTERNAL_ERROR_MESSAGE,
        )

    except Exception as exc:
        _log_generation_exception("Unexpected generation execution failure.", exc)
        return _persist_failure(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
            claim_id=claim_id,
            error_code=_INTERNAL_ERROR_CODE,
            error_message=_INTERNAL_ERROR_MESSAGE,
        )

    # Deliberately outside the exception handler:
    # database persistence errors must propagate, not become provider failures.
    completed_turn = _persist_success(
        chat_turn_id=chat_turn_id,
        conversation_id=conversation_id,
        claim_id=claim_id,
        generation_result=generation_result,
    )

    if isinstance(accepted, AcceptedFirstMessage):
        # The assistant response is already committed. Title generation is
        # best-effort and must never change the successful ChatTurn outcome.
        if completed_turn.status != ChatTurn.Status.COMPLETED:
            return completed_turn

        title = _generate_first_message_title(
            prompt=completed_turn.user_message.content,
            assistant_response=completed_turn.assistant_message.content,
            config=execution_input.config,
        )

        return _persist_first_message_completion(
            chat_turn_id=chat_turn_id,
            conversation_id=conversation_id,
            title=title,
        )

    return completed_turn
