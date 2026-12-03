import uuid
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import IntegrityError
from django.test import TestCase, override_settings

from apps.ai.config import GeminiConfig
from apps.ai.contracts import ConversationMessage
from apps.conversations.context.contracts import PreparedConversationContext
from apps.conversations.context.exceptions import ContextSnapshotStale
from apps.conversations.idempotency import (
    FIRST_MESSAGE_FINGERPRINT_VERSION,
    fingerprint_first_message_request,
)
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

from .acceptance import (
    accept_first_message,
    derive_initial_conversation_title,
)
from .contracts import AcceptedFirstMessage, ExistingFirstMessageOperation


User = get_user_model()


class FirstMessageAcceptanceTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="first-message@example.com",
            password="StrongTestPassword123!",
        )
        self.generation_config = GeminiConfig(
            api_key="test-secret-api-key",
            model="gemini-test-model",
            thinking_level="LOW",
            max_output_tokens=4096,
            timeout_ms=30000,
        )

    def build_context(self, content, *, custom_instructions=None):
        message_id = uuid.uuid4()
        normalized_instructions = (
            custom_instructions if custom_instructions else None
        )
        system_instruction = PLATFORM_SYSTEM_INSTRUCTION
        if normalized_instructions is not None:
            system_instruction += "\n\n" + normalized_instructions

        return PreparedConversationContext(
            current_message_id=message_id,
            messages=(
                ConversationMessage(role="user", content=content),
            ),
            system_instruction=system_instruction,
            platform_instruction_version=PLATFORM_INSTRUCTION_VERSION,
            platform_instruction_snapshot=PLATFORM_SYSTEM_INSTRUCTION,
            custom_instruction_snapshot=normalized_instructions,
            eligible_history_message_ids=(),
            selected_history_message_ids=(),
            input_tokens=20,
            max_input_tokens=32768,
        )

    def build_request(self, content="Explain database transactions.", **kwargs):
        custom_instructions = kwargs.pop("custom_instructions", None)
        key = kwargs.pop("idempotency_key", uuid.uuid4())
        return {
            "user": self.user,
            "content": content,
            "custom_instructions": custom_instructions,
            "idempotency_key": key,
            "request_fingerprint": fingerprint_first_message_request(
                content,
                custom_instructions,
            ),
            "prepared_context": self.build_context(
                content,
                custom_instructions=custom_instructions,
            ),
            "generation_config": self.generation_config,
        }

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_atomic_success_creates_and_links_all_five_records(self):
        request = self.build_request()

        result = accept_first_message(**request)

        self.assertIsInstance(result, AcceptedFirstMessage)
        self.assertEqual(Conversation.objects.count(), 1)
        self.assertEqual(GenerationSubmission.objects.count(), 1)
        self.assertEqual(Message.objects.count(), 1)
        self.assertEqual(ChatTurn.objects.count(), 1)
        self.assertEqual(FirstMessageOperation.objects.count(), 1)

        conversation = result.conversation
        message = result.user_message
        turn = result.chat_turn
        operation = result.operation

        self.assertEqual(conversation.user, self.user)
        self.assertEqual(conversation.title_source, "auto")
        self.assertEqual(message.conversation, conversation)
        self.assertEqual(message.role, Message.Role.USER)
        self.assertEqual(turn.conversation, conversation)
        self.assertEqual(turn.user_message, message)
        self.assertEqual(operation.conversation, conversation)
        self.assertEqual(operation.chat_turn, turn)
        self.assertEqual(operation.status, FirstMessageOperation.Status.ACCEPTED)
        self.assertEqual(
            operation.request_fingerprint,
            request["request_fingerprint"],
        )
        self.assertEqual(
            operation.fingerprint_version,
            FIRST_MESSAGE_FINGERPRINT_VERSION,
        )

    def test_acceptance_rejects_missing_prepared_context(self):
        request = self.build_request()
        request["prepared_context"] = None

        with self.assertRaisesRegex(
            TypeError,
            "Prepared conversation context is required.",
        ):
            accept_first_message(**request)

        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)

    def test_initial_title_prefers_first_complete_sentence_and_normalizes_space(self):
        self.assertEqual(
            derive_initial_conversation_title(
                "  Explain   Django   transactions.  Include examples "
            ),
            "Explain Django transactions.",
        )

    def test_initial_title_uses_normalized_prompt_without_complete_sentence(self):
        self.assertEqual(
            derive_initial_conversation_title("  Explain \n database\ttransactions  "),
            "Explain database transactions",
        )

    def test_initial_title_truncates_at_word_boundary_to_255_characters(self):
        prompt = ("word " * 300).strip()

        title = derive_initial_conversation_title(prompt)

        self.assertLessEqual(len(title), 255)
        self.assertFalse(title.endswith(" "))
        self.assertTrue(title.endswith("word"))

    def test_initial_title_keeps_a_complete_255_character_word_sequence(self):
        prompt = ("a " * 127) + "b" * 1
        prompt = prompt[:255]

        title = derive_initial_conversation_title(prompt)

        self.assertEqual(title, prompt)

    def test_initial_title_hard_truncates_long_ordinary_word(self):
        prompt = "A" * 300

        title = derive_initial_conversation_title(prompt)

        self.assertEqual(title, "A" * 255)
        self.assertEqual(len(title), 255)

    def test_initial_title_hard_truncates_long_cjk_string(self):
        prompt = "漢" * 300

        title = derive_initial_conversation_title(prompt)

        self.assertEqual(title, "漢" * 255)
        self.assertEqual(len(title), 255)

    def test_initial_title_hard_truncates_repeated_emoji(self):
        prompt = "🧠" * 300

        title = derive_initial_conversation_title(prompt)

        self.assertEqual(title, "🧠" * 255)
        self.assertEqual(len(title), 255)

    def test_initial_title_normalizes_decomposed_combining_unicode(self):
        decomposed = "Cafe\u0301 " * 50
        composed = "Café " * 50

        title = derive_initial_conversation_title(decomposed)
        composed_title = derive_initial_conversation_title(composed)

        self.assertEqual(title, composed_title)
        self.assertLessEqual(len(title), 255)
        self.assertNotIn("\u0301", title)

    def test_initial_title_uses_complete_sentence_before_long_following_text(self):
        prompt = "This is a complete sentence. " + ("word " * 100)

        title = derive_initial_conversation_title(prompt)

        self.assertEqual(title, "This is a complete sentence.")

    def test_initial_title_truncates_complete_sentence_over_255_at_word_boundary(self):
        prompt = ("First " * 60).strip() + ". " + ("later " * 100)

        title = derive_initial_conversation_title(prompt)

        prefix = prompt[:255]
        self.assertEqual(title, ("First " * 41) + "First")
        self.assertEqual(title, prefix[:prefix.rfind(" ")].rstrip())
        self.assertEqual(len(title), 251)
        self.assertEqual(prefix[len(title):], " Fir")
        self.assertLessEqual(len(title), 255)

    def test_initial_title_truncates_split_long_word_at_previous_boundary(self):
        prompt = ("word " * 50) + ("A" * 300)

        title = derive_initial_conversation_title(prompt)
        prefix = prompt[:255]
        expected = ("word " * 49) + "word"

        self.assertEqual(prefix[-5:], "AAAAA")
        self.assertEqual(title, expected)
        self.assertEqual(title, prefix[:prefix.rfind(" ")].rstrip())
        self.assertEqual(len(title), 249)
        self.assertFalse(title.endswith("A"))

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_rolls_back_when_conversation_creation_fails(self):
        request = self.build_request()

        with patch(
            "apps.conversations.services.acceptance.Conversation.objects.create",
            side_effect=IntegrityError("conversation insert failed"),
        ):
            with self.assertRaises(IntegrityError):
                accept_first_message(**request)

        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_rolls_back_when_generation_submission_creation_fails(self):
        request = self.build_request()

        with patch(
            "apps.conversations.services.acceptance.GenerationSubmission.objects.create",
            side_effect=IntegrityError("submission insert failed"),
        ):
            with self.assertRaises(IntegrityError):
                accept_first_message(**request)

        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_rolls_back_when_initial_message_creation_fails(self):
        request = self.build_request()

        with patch(
            "apps.conversations.services.acceptance.Message.save",
            side_effect=IntegrityError("message insert failed"),
        ):
            with self.assertRaises(IntegrityError):
                accept_first_message(**request)

        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_rolls_back_when_chat_turn_creation_fails(self):
        request = self.build_request()

        with patch(
            "apps.conversations.services.acceptance.ChatTurn.objects.create",
            side_effect=IntegrityError("chat turn insert failed"),
        ):
            with self.assertRaises(IntegrityError):
                accept_first_message(**request)

        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_rolls_back_when_operation_creation_fails_for_unrelated_constraint(self):
        request = self.build_request()

        unrelated = IntegrityError("unrelated constraint")

        with (
            patch(
                "apps.conversations.services.acceptance.FirstMessageOperation.objects.create",
                side_effect=unrelated,
            ),
            patch(
                "apps.conversations.services.acceptance.resolve_first_message_operation"
            ) as resolver,
        ):
            with self.assertRaises(IntegrityError) as caught:
                accept_first_message(**request)

        self.assertIs(caught.exception, unrelated)
        resolver.assert_not_called()
        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_same_fingerprint_conflict_returns_existing_operation_after_full_rollback(self):
        first_request = self.build_request("Explain the same prompt.")
        first = accept_first_message(**first_request)

        second_request = self.build_request(
            "Explain the same prompt.",
            idempotency_key=first_request["idempotency_key"],
        )
        second = accept_first_message(**second_request)

        self.assertIsInstance(second, ExistingFirstMessageOperation)
        self.assertTrue(second.fingerprint_matches)
        self.assertEqual(second.operation, first.operation)
        self.assertEqual(Conversation.objects.count(), 1)
        self.assertEqual(GenerationSubmission.objects.count(), 1)
        self.assertEqual(Message.objects.count(), 1)
        self.assertEqual(ChatTurn.objects.count(), 1)
        self.assertEqual(FirstMessageOperation.objects.count(), 1)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_different_fingerprint_conflict_preserves_mismatch(self):
        first_request = self.build_request("Original prompt.")
        first = accept_first_message(**first_request)

        second_request = self.build_request(
            "Different prompt.",
            idempotency_key=first_request["idempotency_key"],
        )
        second = accept_first_message(**second_request)

        self.assertIsInstance(second, ExistingFirstMessageOperation)
        self.assertFalse(second.fingerprint_matches)
        self.assertEqual(second.operation, first.operation)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=2,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_historical_winner_is_resolved_after_duplicate_insert(self):
        key = uuid.uuid4()
        from apps.conversations.operation_identity import derive_user_key

        historical_key = derive_user_key(self.user.pk, version=1)
        operation = FirstMessageOperation.objects.create(
            user_key=historical_key,
            user_key_version=1,
            idempotency_key=key,
            request_fingerprint="a" * 64,
            fingerprint_version=1,
            status=FirstMessageOperation.Status.ACCEPTED,
        )

        request = self.build_request(
            "Historical winner.",
            idempotency_key=key,
        )

        with patch(
            "apps.conversations.services.acceptance.FirstMessageOperation.objects.create",
            side_effect=IntegrityError("duplicate"),
        ):
            with patch(
                "apps.conversations.services.acceptance._postgres_constraint_name",
                return_value="fmo_userkey_idem_uniq",
            ):
                result = accept_first_message(**request)

        self.assertIsInstance(result, ExistingFirstMessageOperation)
        self.assertEqual(result.operation, operation)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_context_snapshot_mismatch_rolls_back_all_records(self):
        request = self.build_request()
        stale_context = SimpleNamespace(
            current_message_id=request["prepared_context"].current_message_id,
            messages=request["prepared_context"].messages,
            system_instruction="Different system instruction",
            platform_instruction_version=(
                request["prepared_context"].platform_instruction_version
            ),
            platform_instruction_snapshot=(
                request["prepared_context"].platform_instruction_snapshot
            ),
            custom_instruction_snapshot=(
                request["prepared_context"].custom_instruction_snapshot
            ),
            eligible_history_message_ids=(),
            selected_history_message_ids=(),
            input_tokens=20,
            max_input_tokens=32768,
        )
        request["prepared_context"] = stale_context

        with self.assertRaises(ContextSnapshotStale):
            accept_first_message(**request)

        self.assertEqual(Conversation.objects.count(), 0)
        self.assertEqual(GenerationSubmission.objects.count(), 0)
        self.assertEqual(Message.objects.count(), 0)
        self.assertEqual(ChatTurn.objects.count(), 0)
        self.assertEqual(FirstMessageOperation.objects.count(), 0)
