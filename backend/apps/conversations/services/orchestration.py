from apps.ai.config import get_gemini_config
from apps.conversations.context.builder import (
    prepare_conversation_context,
)
from apps.conversations.context.exceptions import (
    ContextChanged,
    ContextLimitExceeded,
    ContextSnapshotStale,
    ContextUnavailable,
)
from apps.conversations.models import Conversation
from apps.conversations.context.instructions import normalize_custom_instruction
from apps.conversations.idempotency import (
    fingerprint_first_message_request,
)
from apps.conversations.services.acceptance import (
    accept_first_message,
    accept_generation,
    derive_initial_conversation_title,
)
from apps.conversations.models import Message
from apps.conversations.services.contracts import (
    AcceptedFirstMessage,
    ExistingFirstMessageOperation,
    FirstMessageOperationNotFound,
)
from apps.conversations.services.exceptions import (
    FirstMessageOperationConsistencyError,
    GenerationRateLimitExceeded,
)
from apps.conversations.services.generation_rate_limit import (
    enforce_generation_rate_limit,
)
from apps.conversations.services.first_message_decision import (
    decide_first_message_operation,
)
from apps.conversations.services.replay import find_idempotent_replay


MAX_CONTEXT_PREPARATION_ATTEMPTS = 3


def prepare_and_accept_generation(
    *,
    user,
    conversation_id,
    current_user_message,
    idempotency_key,
    request_hash,
):
    """
    Resolve replays before context preparation, then prepare and accept
    a new generation with bounded context freshness retries.
    """
    replay = find_idempotent_replay(
        user=user,
        conversation_id=conversation_id,
        idempotency_key=idempotency_key,
        request_hash=request_hash,
    )

    if replay is not None:
        return replay

    # Avoid provider token-count calls for users already over quota.
    # The locked acceptance check remains authoritative under concurrency.
    enforce_generation_rate_limit(user)

    # Capture one configuration for context preparation and generation.
    generation_config = get_gemini_config()

    for attempt in range(MAX_CONTEXT_PREPARATION_ATTEMPTS):
        conversation = Conversation.objects.get(
            pk=conversation_id,
            user=user,
        )

        try:
            prepared_context = prepare_conversation_context(
                conversation=conversation,
                current_user_message=current_user_message,
                generation_config=generation_config,
            )
        except (ContextLimitExceeded, ContextUnavailable):
            # Another request may have accepted this idempotency key
            # while context preparation was running.
            replay = find_idempotent_replay(
                user=user,
                conversation_id=conversation_id,
                idempotency_key=idempotency_key,
                request_hash=request_hash,
            )

            if replay is not None:
                return replay

            raise

        try:
            return accept_generation(
                user=user,
                conversation_id=conversation_id,
                current_user_message=current_user_message,
                idempotency_key=idempotency_key,
                request_hash=request_hash,
                prepared_context=prepared_context,
                generation_config=generation_config,
            )
        except ContextSnapshotStale as exc:
            if attempt == MAX_CONTEXT_PREPARATION_ATTEMPTS - 1:
                raise ContextChanged() from exc

    raise AssertionError("Unreachable generation orchestration state.")


def prepare_and_accept_first_message(
    *,
    user,
    content: str,
    custom_instructions: str | None,
    idempotency_key,
):
    """
    Resolve existing first-message operations before context preparation.

    Concurrent acceptance, quota, and context races are recovered through
    the persisted operation decision service.
    """
    if not isinstance(content, str) or not content.strip():
        raise ValueError("First-message content must be a nonblank string.")

    request_fingerprint = fingerprint_first_message_request(
        content,
        custom_instructions,
    )

    def decide():
        return decide_first_message_operation(
            user_id=user.pk,
            idempotency_key=idempotency_key,
            content=content,
            custom_instructions=custom_instructions,
        )

    def existing_decision_or_none():
        result = decide()
        if isinstance(result, FirstMessageOperationNotFound):
            return None
        return result

    # Existing operations must not consume provider or context work.
    existing = existing_decision_or_none()
    if existing is not None:
        return existing

    # Existing idempotent operations were resolved above. This preflight
    # avoids provider token-count calls for users already over quota.
    # Acceptance repeats the check under the user row lock.
    enforce_generation_rate_limit(user)

    generation_config = get_gemini_config()
    normalized_custom_instructions = normalize_custom_instruction(
        custom_instructions,
    )

    for attempt in range(MAX_CONTEXT_PREPARATION_ATTEMPTS):
        # Every attempt gets fresh unsaved objects and a matching context UUID.
        conversation = Conversation(
            user=user,
            title=derive_initial_conversation_title(content),
            title_source="auto",
            custom_instructions=normalized_custom_instructions,
        )
        current_user_message = Message(
            conversation=conversation,
            role=Message.Role.USER,
            content=content,
        )

        try:
            prepared_context = prepare_conversation_context(
                conversation=conversation,
                current_user_message=current_user_message,
                generation_config=generation_config,
            )
        except (ContextLimitExceeded, ContextUnavailable):
            existing = existing_decision_or_none()
            if existing is not None:
                return existing
            raise

        try:
            result = accept_first_message(
                user=user,
                content=content,
                custom_instructions=normalized_custom_instructions,
                idempotency_key=idempotency_key,
                request_fingerprint=request_fingerprint,
                prepared_context=prepared_context,
                generation_config=generation_config,
            )
        except GenerationRateLimitExceeded:
            existing = existing_decision_or_none()
            if existing is not None:
                return existing
            raise
        except ContextSnapshotStale as exc:
            existing = existing_decision_or_none()
            if existing is not None:
                return existing

            if attempt == MAX_CONTEXT_PREPARATION_ATTEMPTS - 1:
                raise ContextChanged() from exc

            continue

        if isinstance(result, AcceptedFirstMessage):
            return result

        if isinstance(result, ExistingFirstMessageOperation):
            # Acceptance has already rolled back its losing transaction.
            existing = existing_decision_or_none()
            if existing is not None:
                return existing

            raise FirstMessageOperationConsistencyError(
                "A uniqueness conflict occurred but its winning operation "
                "could not be resolved."
            )

        raise FirstMessageOperationConsistencyError(
            "First-message acceptance returned an unsupported result."
        )

    raise AssertionError("Unreachable first-message orchestration state.")
