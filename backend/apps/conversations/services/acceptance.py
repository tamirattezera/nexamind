import re
import unicodedata
import uuid
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.conversations.context.exceptions import ContextSnapshotStale
from apps.conversations.context.freshness import is_context_snapshot_fresh
from apps.conversations.context.history import get_eligible_history_messages
from apps.conversations.idempotency import hash_message_content
from apps.conversations.instructions.platform import (
    PLATFORM_INSTRUCTION_VERSION,
    PLATFORM_SYSTEM_INSTRUCTION,
)
from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    GenerationSubmission,
    Message,
)
from apps.conversations.services.contracts import (
    AcceptedGeneration,
    AcceptedFirstMessage,
    ExistingFirstMessageOperation,
    ReplayedGeneration,
)
from apps.conversations.services.exceptions import (
    ChatTurnAlreadyInProgress,
    ConversationArchived,
    GenerationRateLimitExceeded,
    IdempotencyKeyReused,
)
from apps.conversations.services.generation_config import (
    get_generation_rate_limit_config,
)
from apps.ai.config import GeminiConfig
from apps.conversations.context.instructions import normalize_custom_instruction
from apps.conversations.idempotency import (
    FIRST_MESSAGE_FINGERPRINT_VERSION,
    hash_message_content,
)
from apps.conversations.operation_identity import (
    derive_user_key,
    resolve_first_message_operation,
)


FIRST_MESSAGE_TITLE_MAX_LENGTH = 255


def derive_initial_conversation_title(prompt: str) -> str:
    """Derive an automatic title from the normalized original prompt."""
    if not isinstance(prompt, str):
        raise TypeError("Prompt must be a string.")

    normalized = unicodedata.normalize("NFC", prompt)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    if not normalized:
        raise ValueError("Prompt must not be blank.")

    sentence_match = re.search(r"^.*?[.!?](?=\s|$)", normalized)
    candidate = sentence_match.group(0).strip() if sentence_match else normalized

    if len(candidate) <= FIRST_MESSAGE_TITLE_MAX_LENGTH:
        return candidate

    prefix = candidate[:FIRST_MESSAGE_TITLE_MAX_LENGTH]
    last_space = prefix.rfind(" ")
    if last_space > 0:
        return prefix[:last_space].rstrip()

    # There is no complete word boundary in the 255-codepoint prefix.
    # Preserve a deterministic hard truncation rather than inventing punctuation.
    return prefix


def _postgres_constraint_name(exc: IntegrityError) -> str | None:
    """Read the exact PostgreSQL constraint name from driver diagnostics."""
    current = exc
    seen = set()

    while current is not None and id(current) not in seen:
        seen.add(id(current))

        diag = getattr(current, "diag", None)
        if diag is not None:
            constraint_name = getattr(diag, "constraint_name", None)
            if isinstance(constraint_name, str):
                return constraint_name

        current = getattr(current, "__cause__", None)

    return None


def _fingerprint_matches(operation: FirstMessageOperation, fingerprint: str) -> bool:
    return (
        operation.request_fingerprint == fingerprint
        and operation.fingerprint_version == FIRST_MESSAGE_FINGERPRINT_VERSION
    )


@transaction.atomic
def accept_generation(
    *,
    user,
    conversation_id,
    current_user_message,
    idempotency_key,
    request_hash,
    prepared_context,
    generation_config: GeminiConfig,
):
    """
    Atomically accept a new generation or return an idempotent replay.

    Context preparation and provider token counting must happen before
    this function is called.
    """
    if not current_user_message._state.adding:
        raise ValueError("The current user message must be unsaved.")

    if current_user_message.role != Message.Role.USER:
        raise ValueError("The current message must have the user role.")

    if current_user_message.conversation_id != conversation_id:
        raise ValueError("The current message belongs to another conversation.")

    if hash_message_content(current_user_message.content) != request_hash:
        raise ValueError("The request hash does not match the message content.")

    # Lock order begins with Conversation.
    conversation = Conversation.objects.select_for_update().get(pk=conversation_id)

    # Do not reveal whether another user's conversation exists.
    if conversation.user_id != user.pk:
        raise Conversation.DoesNotExist

    # Idempotency takes precedence over active-turn and freshness checks.
    existing_turn = ChatTurn.objects.filter(
        conversation=conversation,
        idempotency_key=idempotency_key,
    ).first()

    if existing_turn is not None:
        if existing_turn.request_hash != request_hash:
            raise IdempotencyKeyReused()

        return ReplayedGeneration(chat_turn=existing_turn)

    # Existing idempotent requests remain replayable, but archived
    # conversations cannot accept a genuinely new generation.
    if conversation.is_archived:
        raise ConversationArchived()

    # A different request cannot start while another turn is active.
    active_turn_exists = ChatTurn.objects.filter(
        conversation=conversation,
        status=ChatTurn.Status.IN_PROGRESS,
    ).exists()

    if active_turn_exists:
        raise ChatTurnAlreadyInProgress()

    # Revalidate the snapshot while Conversation is locked.
    eligible_history = get_eligible_history_messages(
        conversation,
        current_user_message,
    )

    context_is_fresh = is_context_snapshot_fresh(
        prepared_context=prepared_context,
        current_user_message=current_user_message,
        platform_instruction_version=PLATFORM_INSTRUCTION_VERSION,
        platform_instruction=PLATFORM_SYSTEM_INSTRUCTION,
        custom_instruction=conversation.custom_instructions,
        eligible_history_message_ids=tuple(message.id for message in eligible_history),
    )

    if not context_is_fresh:
        raise ContextSnapshotStale()

    # Lock order continues with User.
    User = get_user_model()
    locked_user = User.objects.select_for_update().get(pk=user.pk)

    config = get_generation_rate_limit_config()
    window_start = timezone.now() - timedelta(seconds=config.window_seconds)

    recent_submission_count = GenerationSubmission.objects.filter(
        user=locked_user,
        created_at__gte=window_start,
    ).count()

    if recent_submission_count >= config.limit:
        raise GenerationRateLimitExceeded()

    generation_metadata = {
        "schema_version": 1,
        "provider": "gemini",
        "requested_model": generation_config.model,
        "thinking_level": generation_config.thinking_level,
    }

    # All writes below belong to the same transaction.
    GenerationSubmission.objects.create(user=locked_user)

    current_user_message.save(force_insert=True)

    chat_turn = ChatTurn.objects.create(
        conversation=conversation,
        user_message=current_user_message,
        idempotency_key=idempotency_key,
        request_hash=request_hash,
        generation_metadata=generation_metadata,
        max_output_tokens=generation_config.max_output_tokens,
        system_instruction_version=(prepared_context.platform_instruction_version),
        system_instruction_snapshot=(prepared_context.platform_instruction_snapshot),
        custom_instruction_snapshot=(prepared_context.custom_instruction_snapshot),
        selected_history_message_ids=[
            str(message_id)
            for message_id in prepared_context.selected_history_message_ids
        ],
    )

    return AcceptedGeneration(chat_turn=chat_turn)


def accept_first_message(
    *,
    user,
    content: str,
    custom_instructions: str | None,
    idempotency_key,
    request_fingerprint: str,
    prepared_context,
    generation_config: GeminiConfig,
) -> AcceptedFirstMessage | ExistingFirstMessageOperation:
    """
    Atomically accept a new first message and operation.

    The complete acceptance transaction is not continued after an FMO unique
    constraint violation. The exception leaves this transaction first, then
    the winner is resolved through the historical HMAC keyring.
    """
    if not isinstance(content, str) or not content.strip():
        raise ValueError("First-message content must be a nonblank string.")
    if custom_instructions is not None and not isinstance(
        custom_instructions,
        str,
    ):
        raise TypeError("Custom instructions must be a string or None.")
    if not isinstance(idempotency_key, uuid.UUID):
        raise ValueError("Idempotency key must be a parsed UUID.")
    if idempotency_key.version != 4:
        raise ValueError("Idempotency key must be UUID v4.")
    if (
        not isinstance(request_fingerprint, str)
        or len(request_fingerprint) != 64
    ):
        raise ValueError("Request fingerprint must be a 64-character digest.")

    if prepared_context is None:
        raise TypeError("Prepared conversation context is required.")

    title = derive_initial_conversation_title(content)
    normalized_custom_instructions = normalize_custom_instruction(
        custom_instructions,
    )

    try:
        with transaction.atomic():
            conversation = Conversation.objects.create(
                user=user,
                title=title,
                title_source="auto",
                custom_instructions=normalized_custom_instructions,
            )
            if conversation.title_source != "auto":
                raise RuntimeError("New conversations must use an automatic title.")

            current_user_message = Message(
                id=(
                    prepared_context.current_message_id
                    if prepared_context is not None
                    else uuid.uuid4()
                ),
                conversation=conversation,
                role=Message.Role.USER,
                content=content,
            )

            eligible_history = tuple(
                get_eligible_history_messages(
                    conversation,
                    current_user_message,
                )
            )
            context_is_fresh = is_context_snapshot_fresh(
                prepared_context=prepared_context,
                current_user_message=current_user_message,
                platform_instruction_version=PLATFORM_INSTRUCTION_VERSION,
                platform_instruction=PLATFORM_SYSTEM_INSTRUCTION,
                custom_instruction=conversation.custom_instructions,
                eligible_history_message_ids=tuple(
                    message.id for message in eligible_history
                ),
            )
            if not context_is_fresh:
                raise ContextSnapshotStale()

            User = get_user_model()
            locked_user = User.objects.select_for_update().get(pk=user.pk)

            config = get_generation_rate_limit_config()
            window_start = timezone.now() - timedelta(
                seconds=config.window_seconds,
            )
            recent_submission_count = GenerationSubmission.objects.filter(
                user=locked_user,
                created_at__gte=window_start,
            ).count()

            if recent_submission_count >= config.limit:
                raise GenerationRateLimitExceeded()

            generation_submission = GenerationSubmission.objects.create(
                user=locked_user,
            )

            current_user_message.save(force_insert=True)

            generation_metadata = {
                "schema_version": 1,
                "provider": "gemini",
                "requested_model": generation_config.model,
                "thinking_level": generation_config.thinking_level,
            }

            chat_turn = ChatTurn.objects.create(
                conversation=conversation,
                user_message=current_user_message,
                idempotency_key=idempotency_key,
                request_hash=hash_message_content(content),
                generation_metadata=generation_metadata,
                max_output_tokens=generation_config.max_output_tokens,
                system_instruction_version=(
                    prepared_context.platform_instruction_version
                ),
                system_instruction_snapshot=(
                    prepared_context.platform_instruction_snapshot
                ),
                custom_instruction_snapshot=(
                    prepared_context.custom_instruction_snapshot
                ),
                selected_history_message_ids=[
                    str(message_id)
                    for message_id in prepared_context.selected_history_message_ids
                ],
            )

            active_version = settings.FIRST_MESSAGE_USER_KEY_VERSION
            if type(active_version) is not int:
                raise ImproperlyConfigured(
                    "The active first-message user-key version must be an integer."
                )

            user_key = derive_user_key(user.pk, version=active_version)
            operation = FirstMessageOperation.objects.create(
                user_key=user_key,
                user_key_version=active_version,
                idempotency_key=idempotency_key,
                request_fingerprint=request_fingerprint,
                fingerprint_version=FIRST_MESSAGE_FINGERPRINT_VERSION,
                conversation=conversation,
                chat_turn=chat_turn,
                status=FirstMessageOperation.Status.ACCEPTED,
            )

            return AcceptedFirstMessage(
                conversation=conversation,
                user_message=current_user_message,
                chat_turn=chat_turn,
                generation_submission=generation_submission,
                operation=operation,
            )
    except IntegrityError as exc:
        if _postgres_constraint_name(exc) != "fmo_userkey_idem_uniq":
            raise

        winner = resolve_first_message_operation(
            user_id=user.pk,
            idempotency_key=idempotency_key,
        )
        if winner is None:
            raise

        return ExistingFirstMessageOperation(
            operation=winner,
            fingerprint_matches=_fingerprint_matches(
                winner,
                request_fingerprint,
            ),
        )
