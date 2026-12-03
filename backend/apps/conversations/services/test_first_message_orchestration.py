import uuid
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

from apps.ai.config import GeminiConfig
from apps.ai.contracts import ConversationMessage
from apps.conversations.context.contracts import PreparedConversationContext
from apps.conversations.context.exceptions import (
    ContextChanged,
    ContextLimitExceeded,
    ContextSnapshotStale,
    ContextUnavailable,
)
from apps.conversations.idempotency import fingerprint_first_message_request
from apps.conversations.instructions.platform import (
    PLATFORM_INSTRUCTION_VERSION,
    PLATFORM_SYSTEM_INSTRUCTION,
)
from apps.conversations.models import (
    Conversation,
    FirstMessageOperation,
    Message,
)
from apps.conversations.services.contracts import (
    AcceptedFirstMessage,
    ExistingFirstMessageOperation,
    FirstMessageOperationCompleted,
    FirstMessageOperationDeleted,
    FirstMessageOperationExpired,
    FirstMessageOperationFailed,
    FirstMessageOperationFingerprintConflict,
    FirstMessageOperationInProgress,
    FirstMessageOperationNotFound,
)
from apps.conversations.services.exceptions import (
    FirstMessageOperationConsistencyError,
    GenerationRateLimitExceeded,
)
from apps.conversations.services.orchestration import (
    MAX_CONTEXT_PREPARATION_ATTEMPTS,
    prepare_and_accept_first_message,
)


User = get_user_model()


@override_settings(
    FIRST_MESSAGE_USER_KEY_VERSION=1,
    FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
)
class PrepareAndAcceptFirstMessageTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="first-orchestration@example.com",
            password="StrongTestPassword123!",
        )
        self.content = "Explain database transactions."
        self.custom_instructions = "Be concise."
        self.idempotency_key = uuid.uuid4()
        self.generation_config = GeminiConfig(
            api_key="test-secret-api-key",
            model="gemini-test-model",
            thinking_level="LOW",
            max_output_tokens=4096,
            timeout_ms=30000,
        )

    def build_request(self, **overrides):
        request = {
            "user": self.user,
            "content": self.content,
            "custom_instructions": self.custom_instructions,
            "idempotency_key": self.idempotency_key,
        }
        request.update(overrides)
        return request

    def build_context(self, message):
        normalized = message.conversation.custom_instructions
        system_instruction = PLATFORM_SYSTEM_INSTRUCTION
        if normalized:
            system_instruction += "\n\n" + normalized

        return PreparedConversationContext(
            current_message_id=message.id,
            messages=(
                ConversationMessage(
                    role=Message.Role.USER,
                    content=message.content,
                ),
            ),
            system_instruction=system_instruction,
            platform_instruction_version=PLATFORM_INSTRUCTION_VERSION,
            platform_instruction_snapshot=PLATFORM_SYSTEM_INSTRUCTION,
            custom_instruction_snapshot=normalized,
            eligible_history_message_ids=(),
            selected_history_message_ids=(),
            input_tokens=20,
            max_input_tokens=32768,
        )

    def accepted_result(self):
        return AcceptedFirstMessage(
            conversation=None,
            user_message=None,
            chat_turn=None,
            generation_submission=None,
            operation=None,
        )

    def decision(self, kind):
        if kind == "in_progress":
            return FirstMessageOperationInProgress(
                operation_id=uuid.uuid4(),
                status=FirstMessageOperation.Status.ACCEPTED,
                conversation_id=uuid.uuid4(),
            )
        if kind == "completed":
            return FirstMessageOperationCompleted(
                conversation=None,
                operation=None,
                chat_turn=None,
                user_message=None,
                assistant_message=None,
            )
        if kind == "failed":
            return FirstMessageOperationFailed(
                operation=None,
                chat_turn=None,
            )
        if kind == "deleted":
            return FirstMessageOperationDeleted(operation_id=uuid.uuid4())
        if kind == "expired":
            return FirstMessageOperationExpired(operation_id=uuid.uuid4())
        if kind == "conflict":
            return FirstMessageOperationFingerprintConflict(
                operation_id=uuid.uuid4()
            )
        raise AssertionError(f"Unsupported test decision: {kind}")

    @patch(
        "apps.conversations.services.orchestration.decide_first_message_operation"
    )
    @patch(
        "apps.conversations.services.orchestration.get_gemini_config"
    )
    @patch(
        "apps.conversations.services.orchestration.prepare_conversation_context"
    )
    @patch(
        "apps.conversations.services.orchestration.accept_first_message"
    )
    def test_existing_operation_returns_before_configuration_and_context(
        self,
        accept,
        prepare,
        get_config,
        decide,
    ):
        existing = self.decision("in_progress")
        decide.return_value = existing

        result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, existing)
        decide.assert_called_once()
        get_config.assert_not_called()
        prepare.assert_not_called()
        accept.assert_not_called()

    def test_existing_terminal_and_conflict_decisions_return_before_preparation(
        self,
    ):
        for kind in (
            "completed",
            "failed",
            "deleted",
            "expired",
            "conflict",
        ):
            with self.subTest(kind=kind):
                existing = self.decision(kind)
                with (
                    patch(
                        "apps.conversations.services.orchestration.decide_first_message_operation",
                        return_value=existing,
                    ),
                    patch(
                        "apps.conversations.services.orchestration.get_gemini_config"
                    ) as get_config,
                    patch(
                        "apps.conversations.services.orchestration.prepare_conversation_context"
                    ) as prepare,
                ):
                    result = prepare_and_accept_first_message(
                        **self.build_request()
                    )

                self.assertIs(result, existing)
                get_config.assert_not_called()
                prepare.assert_not_called()

    @patch(
        "apps.conversations.services.orchestration.decide_first_message_operation",
        return_value=FirstMessageOperationNotFound(),
    )
    @patch(
        "apps.conversations.services.orchestration.get_gemini_config"
    )
    @patch(
        "apps.conversations.services.orchestration.prepare_conversation_context"
    )
    @patch(
        "apps.conversations.services.orchestration.accept_first_message"
    )
    def test_new_request_prepares_fresh_objects_and_accepts(
        self,
        accept,
        prepare,
        get_config,
        decide,
    ):
        accepted = self.accepted_result()
        accept.return_value = accepted

        def prepare_side_effect(*, conversation, current_user_message, **kwargs):
            return self.build_context(current_user_message)

        prepare.side_effect = prepare_side_effect

        result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, accepted)
        self.assertEqual(decide.call_count, 1)
        get_config.assert_called_once_with()
        prepare.assert_called_once()
        accept.assert_called_once()

        prepared_message = prepare.call_args.kwargs["current_user_message"]
        prepared_conversation = prepare.call_args.kwargs["conversation"]
        prepared_context = accept.call_args.kwargs["prepared_context"]

        self.assertIs(prepared_message.conversation, prepared_conversation)
        self.assertTrue(prepared_message._state.adding)
        self.assertTrue(prepared_conversation._state.adding)
        self.assertEqual(
            prepared_context.current_message_id,
            prepared_message.id,
        )
        self.assertEqual(
            prepared_context.messages[-1].content,
            self.content,
        )
        self.assertEqual(
            accept.call_args.kwargs["request_fingerprint"],
            fingerprint_first_message_request(
                self.content,
                self.custom_instructions,
            ),
        )

    def test_context_unavailable_returns_winner_decision(self):
        winner = self.decision("in_progress")

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                side_effect=[
                    FirstMessageOperationNotFound(),
                    winner,
                ],
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=ContextUnavailable(),
            ) as prepare,
            patch(
                "apps.conversations.services.orchestration.accept_first_message"
            ) as accept,
        ):
            result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, winner)
        self.assertEqual(decide.call_count, 2)
        prepare.assert_called_once()
        accept.assert_not_called()

    def test_context_limit_without_winner_propagates_original_exception(self):
        error = ContextLimitExceeded()

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                return_value=FirstMessageOperationNotFound(),
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=error,
            ),
            patch(
                "apps.conversations.services.orchestration.accept_first_message"
            ) as accept,
        ):
            with self.assertRaises(ContextLimitExceeded) as caught:
                prepare_and_accept_first_message(**self.build_request())

        self.assertIs(caught.exception, error)
        self.assertEqual(decide.call_count, 2)
        accept.assert_not_called()

    def test_quota_failure_returns_winner_when_one_exists(self):
        winner = self.decision("in_progress")

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                side_effect=[
                    FirstMessageOperationNotFound(),
                    winner,
                ],
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=lambda *, current_user_message, **kwargs: (
                    self.build_context(current_user_message)
                ),
            ),
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                side_effect=GenerationRateLimitExceeded(),
            ) as accept,
        ):
            result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, winner)
        self.assertEqual(decide.call_count, 2)
        accept.assert_called_once()

    def test_quota_failure_without_winner_propagates_original_exception(self):
        error = GenerationRateLimitExceeded()

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                return_value=FirstMessageOperationNotFound(),
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=lambda *, current_user_message, **kwargs: (
                    self.build_context(current_user_message)
                ),
            ),
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                side_effect=error,
            ),
        ):
            with self.assertRaises(GenerationRateLimitExceeded) as caught:
                prepare_and_accept_first_message(**self.build_request())

        self.assertIs(caught.exception, error)
        self.assertEqual(decide.call_count, 2)

    def test_unique_conflict_is_redispatched_to_typed_decision(self):
        winner = self.decision("in_progress")
        legacy_conflict = ExistingFirstMessageOperation(
            operation=None,
            fingerprint_matches=True,
        )

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                side_effect=[
                    FirstMessageOperationNotFound(),
                    winner,
                ],
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=lambda *, current_user_message, **kwargs: (
                    self.build_context(current_user_message)
                ),
            ),
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                return_value=legacy_conflict,
            ) as accept,
        ):
            result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, winner)
        self.assertEqual(decide.call_count, 2)
        accept.assert_called_once()

    def test_unresolvable_unique_conflict_fails_closed(self):
        legacy_conflict = ExistingFirstMessageOperation(
            operation=None,
            fingerprint_matches=True,
        )

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                return_value=FirstMessageOperationNotFound(),
            ),
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=lambda *, current_user_message, **kwargs: (
                    self.build_context(current_user_message)
                ),
            ),
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                return_value=legacy_conflict,
            ),
        ):
            with self.assertRaises(FirstMessageOperationConsistencyError):
                prepare_and_accept_first_message(**self.build_request())

    def test_stale_context_retries_with_fresh_message_and_conversation(self):
        accepted = self.accepted_result()
        prepared_objects = []

        def prepare_side_effect(*, conversation, current_user_message, **kwargs):
            prepared_objects.append((conversation, current_user_message))
            return self.build_context(current_user_message)

        def accept_side_effect(**kwargs):
            if len(prepared_objects) == 1:
                raise ContextSnapshotStale()
            return accepted

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                return_value=FirstMessageOperationNotFound(),
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=prepare_side_effect,
            ) as prepare,
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                side_effect=accept_side_effect,
            ) as accept,
        ):
            result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, accepted)
        self.assertEqual(prepare.call_count, 2)
        self.assertEqual(accept.call_count, 2)
        # Initial lookup plus the post-stale re-dispatch.
        self.assertEqual(decide.call_count, 2)
        self.assertIsNot(prepared_objects[0][0], prepared_objects[1][0])
        self.assertIsNot(prepared_objects[0][1], prepared_objects[1][1])

        for (_, message), call in zip(
            prepared_objects,
            accept.call_args_list,
        ):
            self.assertEqual(
                call.kwargs["prepared_context"].current_message_id,
                message.id,
            )

    def test_three_stale_attempts_raise_context_changed(self):
        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                return_value=FirstMessageOperationNotFound(),
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=lambda *, current_user_message, **kwargs: (
                    self.build_context(current_user_message)
                ),
            ) as prepare,
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                side_effect=ContextSnapshotStale(),
            ) as accept,
        ):
            with self.assertRaises(ContextChanged) as caught:
                prepare_and_accept_first_message(**self.build_request())

        self.assertEqual(
            prepare.call_count,
            MAX_CONTEXT_PREPARATION_ATTEMPTS,
        )
        self.assertEqual(
            accept.call_count,
            MAX_CONTEXT_PREPARATION_ATTEMPTS,
        )
        self.assertEqual(
            decide.call_count,
            1 + MAX_CONTEXT_PREPARATION_ATTEMPTS,
        )
        self.assertIsInstance(
            caught.exception.__cause__,
            ContextSnapshotStale,
        )

    def test_stale_retry_returns_winner_without_another_acceptance(self):
        winner = self.decision("in_progress")

        with (
            patch(
                "apps.conversations.services.orchestration.decide_first_message_operation",
                side_effect=[
                    FirstMessageOperationNotFound(),
                    winner,
                ],
            ) as decide,
            patch(
                "apps.conversations.services.orchestration.get_gemini_config",
                return_value=self.generation_config,
            ),
            patch(
                "apps.conversations.services.orchestration.prepare_conversation_context",
                side_effect=lambda *, current_user_message, **kwargs: (
                    self.build_context(current_user_message)
                ),
            ) as prepare,
            patch(
                "apps.conversations.services.orchestration.accept_first_message",
                side_effect=ContextSnapshotStale(),
            ) as accept,
        ):
            result = prepare_and_accept_first_message(**self.build_request())

        self.assertIs(result, winner)
        self.assertEqual(decide.call_count, 2)
        prepare.assert_called_once()
        accept.assert_called_once()

    def test_blank_content_is_rejected_before_operation_lookup(self):
        with patch(
            "apps.conversations.services.orchestration.decide_first_message_operation"
        ) as decide:
            with self.assertRaises(ValueError):
                prepare_and_accept_first_message(
                    **self.build_request(content="  ")
                )

        decide.assert_not_called()
