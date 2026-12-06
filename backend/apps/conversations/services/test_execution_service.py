import uuid
from datetime import timedelta
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ImproperlyConfigured
from django.db import IntegrityError, close_old_connections, connection
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone
from rest_framework.test import APIClient

from apps.ai.config import GeminiConfig
from apps.ai.contracts import (
    ConversationMessage,
    GenerationRequest,
    GenerationResult,
)
from apps.conversations.services.execution import GenerationExecutionInput
from apps.ai.providers.gemini import (
    ProviderBlockedError,
    ProviderError,
    ProviderResponseError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    GenerationSubmission,
    Message,
)
from apps.conversations.services.contracts import (
    AcceptedFirstMessage,
    AcceptedGeneration,
    ReplayedGeneration,
)

User = get_user_model()


class ExecuteGenerationTests(TransactionTestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="execution-service@example.com",
            password="StrongTestPassword123!",
        )
        self.conversation = Conversation.objects.create(
            user=self.user,
            title="Execution service tests",
        )

        self.user_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.USER,
            content="Explain Django transactions.",
        )

        self.chat_turn = ChatTurn.objects.create(
            conversation=self.conversation,
            user_message=self.user_message,
            idempotency_key=uuid.uuid4(),
            request_hash="a" * 64,
            status=ChatTurn.Status.IN_PROGRESS,
            generation_metadata={
                "schema_version": 1,
                "provider": "gemini",
                "requested_model": "gemini-test-model",
                "thinking_level": "LOW",
            },
            max_output_tokens=4096,
            system_instruction_version="platform-v1",
            system_instruction_snapshot="You are NexaMind.",
            selected_history_message_ids=[],
        )

        self.accepted = AcceptedGeneration(chat_turn=self.chat_turn)

        self.execution_input = GenerationExecutionInput(
            request=GenerationRequest(
                messages=(
                    ConversationMessage(
                        role="user",
                        content="Explain Django transactions.",
                    ),
                ),
                system_instruction="You are NexaMind.",
            ),
            config=GeminiConfig(
                api_key="test-api-key",
                model="gemini-test-model",
                thinking_level="LOW",
                max_output_tokens=4096,
                timeout_ms=30000,
            ),
        )

        self.generation_result = GenerationResult(
            text="Django transactions provide atomic database operations.",
            model_name="gemini-test-model",
            input_tokens=20,
            output_tokens=12,
            total_tokens=32,
            thinking_tokens=3,
            finish_reason="STOP",
            response_id="response-test-123",
        )

    def create_first_message_operation(self, *, status=None):
        return FirstMessageOperation.objects.create(
            user_key="a" * 64,
            user_key_version=1,
            idempotency_key=self.chat_turn.idempotency_key,
            request_fingerprint="b" * 64,
            fingerprint_version=1,
            conversation=self.conversation,
            chat_turn=self.chat_turn,
            status=status or FirstMessageOperation.Status.ACCEPTED,
        )

    def create_accepted_first_message(self):
        submission = GenerationSubmission.objects.create(user=self.user)
        operation = self.create_first_message_operation()
        accepted = AcceptedFirstMessage(
            conversation=self.conversation,
            user_message=self.user_message,
            chat_turn=self.chat_turn,
            generation_submission=submission,
            operation=operation,
        )
        return accepted, operation

    def make_title_result(self, text):
        return GenerationResult(
            text=text,
            model_name="gemini-test-model",
            input_tokens=10,
            output_tokens=6,
            total_tokens=16,
            thinking_tokens=1,
            finish_reason="STOP",
            response_id="title-response-test",
        )

    @patch("apps.conversations.services.execution_service.generate_response")
    @patch("apps.conversations.services.execution_service.prepare_generation_execution")
    def test_successfully_persists_assistant_response(
        self,
        prepare_execution,
        generate_response,
    ):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        prepare_execution.return_value = self.execution_input
        generate_response.return_value = self.generation_result

        result = execute_generation(self.accepted)

        self.chat_turn.refresh_from_db()

        self.assertEqual(result.pk, self.chat_turn.pk)
        self.assertEqual(
            self.chat_turn.status,
            ChatTurn.Status.COMPLETED,
        )
        self.assertIsNotNone(self.chat_turn.completed_at)
        self.assertEqual(
            self.chat_turn.assistant_message.role,
            Message.Role.ASSISTANT,
        )
        self.assertEqual(
            self.chat_turn.assistant_message.content,
            self.generation_result.text,
        )
        self.assertEqual(
            self.chat_turn.model_name,
            self.generation_result.model_name,
        )
        self.assertEqual(self.chat_turn.input_tokens, 20)
        self.assertEqual(self.chat_turn.output_tokens, 12)
        self.assertEqual(self.chat_turn.total_tokens, 32)
        self.assertIsNone(self.chat_turn.error_code)
        self.assertIsNone(self.chat_turn.error_message)

        prepare_execution.assert_called_once_with(self.chat_turn)
        generate_response.assert_called_once_with(
            self.execution_input.request,
            config=self.execution_input.config,
        )

        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.ASSISTANT,
            ).count(),
            1,
        )

    @patch("apps.conversations.services.execution_service.generate_response")
    @patch("apps.conversations.services.execution_service.prepare_generation_execution")
    def test_successful_execution_moves_linked_operation_to_title_generating(
        self,
        prepare_execution,
        generate_response,
    ):
        from apps.conversations.services.execution_service import execute_generation

        operation = self.create_first_message_operation()
        prepare_execution.return_value = self.execution_input
        generate_response.return_value = self.generation_result

        result = execute_generation(self.accepted)

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)
        self.assertIsNotNone(self.chat_turn.assistant_message_id)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.TITLE_GENERATING,
        )
        self.assertIsNone(operation.failure_code)
        self.assertIsNone(operation.failure_http_status)
        self.assertEqual(self.conversation.title, "Execution service tests")
        prepare_execution.assert_called_once_with(self.chat_turn)
        generate_response.assert_called_once_with(
            self.execution_input.request,
            config=self.execution_input.config,
        )

    def test_success_persistence_rolls_back_if_operation_transition_fails(self):
        from apps.conversations.services.execution_service import _persist_success

        claim_id = uuid.uuid4()
        self.chat_turn.execution_claim_id = claim_id
        self.chat_turn.execution_claimed_at = timezone.now()
        self.chat_turn.save(
            update_fields=["execution_claim_id", "execution_claimed_at"],
        )
        operation = self.create_first_message_operation(
            status=FirstMessageOperation.Status.GENERATING,
        )

        real_save = FirstMessageOperation.save

        def violate_operation_constraint(instance, *args, **kwargs):
            instance.failure_http_status = 500
            return real_save(instance, *args, **kwargs)

        with patch.object(
            FirstMessageOperation,
            "save",
            new=violate_operation_constraint,
        ):
            with self.assertRaises(IntegrityError):
                _persist_success(
                    chat_turn_id=self.chat_turn.pk,
                    conversation_id=self.conversation.pk,
                    claim_id=claim_id,
                    generation_result=self.generation_result,
                )

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.IN_PROGRESS)
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.GENERATING,
        )
        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.ASSISTANT,
            ).count(),
            0,
        )

    def test_operation_does_not_transition_if_chat_turn_success_save_fails(self):
        from apps.conversations.services.execution_service import _persist_success

        claim_id = uuid.uuid4()
        self.chat_turn.execution_claim_id = claim_id
        self.chat_turn.execution_claimed_at = timezone.now()
        self.chat_turn.save(
            update_fields=["execution_claim_id", "execution_claimed_at"],
        )
        operation = self.create_first_message_operation(
            status=FirstMessageOperation.Status.GENERATING,
        )
        assistant_message_count = Message.objects.filter(
            conversation=self.conversation,
            role=Message.Role.ASSISTANT,
        ).count()
        persisted_claimed_at = self.chat_turn.execution_claimed_at

        with patch(
            "apps.conversations.services.execution_service.ChatTurn.save",
            side_effect=RuntimeError("ChatTurn persistence failed"),
        ):
            with patch(
                "apps.conversations.services.execution_service."
                "transition_first_message_operation",
            ) as transition_operation:
                with self.assertRaisesRegex(
                    RuntimeError,
                    "ChatTurn persistence failed",
                ):
                    _persist_success(
                        chat_turn_id=self.chat_turn.pk,
                        conversation_id=self.conversation.pk,
                        claim_id=claim_id,
                        generation_result=self.generation_result,
                    )

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.IN_PROGRESS)
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertEqual(self.chat_turn.execution_claim_id, claim_id)
        self.assertEqual(self.chat_turn.execution_claimed_at, persisted_claimed_at)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.GENERATING,
        )
        self.assertIsNone(operation.failure_code)
        self.assertIsNone(operation.failure_http_status)
        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.ASSISTANT,
            ).count(),
            assistant_message_count,
        )
        transition_operation.assert_not_called()

    def test_execution_claim_moves_linked_operation_to_generating(self):
        from apps.conversations.services.execution_service import (
            _acquire_execution_claim,
        )

        operation = self.create_first_message_operation()

        chat_turn, claim_id = _acquire_execution_claim(
            chat_turn_id=self.chat_turn.pk,
            conversation_id=self.conversation.pk,
        )

        operation.refresh_from_db()
        self.assertEqual(chat_turn.pk, self.chat_turn.pk)
        self.assertIsNotNone(claim_id)
        self.assertIsNotNone(chat_turn.execution_claim_id)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.GENERATING,
        )

    def test_execution_claim_rolls_back_if_operation_update_fails(self):
        from apps.conversations.services.execution_service import (
            _acquire_execution_claim,
        )

        operation = self.create_first_message_operation()

        real_save = FirstMessageOperation.save

        def violate_generating_constraint(instance, *args, **kwargs):
            if instance.status == FirstMessageOperation.Status.GENERATING:
                instance.failure_code = "AI_PROVIDER_ERROR"
            return real_save(instance, *args, **kwargs)

        with patch.object(
            FirstMessageOperation,
            "save",
            new=violate_generating_constraint,
        ):
            with self.assertRaises(IntegrityError):
                _acquire_execution_claim(
                    chat_turn_id=self.chat_turn.pk,
                    conversation_id=self.conversation.pk,
                )

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.ACCEPTED,
        )

    def test_rejected_execution_claim_does_not_change_linked_operation(self):
        from apps.conversations.services.execution_service import (
            _acquire_execution_claim,
        )

        assistant_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.ASSISTANT,
            content="Already completed.",
        )
        self.chat_turn.status = ChatTurn.Status.COMPLETED
        self.chat_turn.assistant_message = assistant_message
        self.chat_turn.completed_at = timezone.now()
        self.chat_turn.save()
        operation = self.create_first_message_operation()

        with self.assertRaises(ValueError):
            _acquire_execution_claim(
                chat_turn_id=self.chat_turn.pk,
                conversation_id=self.conversation.pk,
            )

        operation.refresh_from_db()
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.ACCEPTED,
        )

    def test_generation_failure_synchronizes_linked_operation_metadata(self):
        operation = self.create_first_message_operation()

        self.assert_generation_failed(
            ProviderTimeoutError("secret provider details"),
            "AI_PROVIDER_TIMEOUT",
            "The AI provider request timed out.",
        )

        operation.refresh_from_db()
        self.assertEqual(operation.status, FirstMessageOperation.Status.FAILED)
        self.assertEqual(operation.failure_code, self.chat_turn.error_code)
        self.assertEqual(operation.failure_code, "AI_PROVIDER_TIMEOUT")
        self.assertEqual(operation.failure_http_status, 504)

    def test_failure_transition_rolls_back_chat_turn_when_operation_update_fails(self):
        operation = self.create_first_message_operation()

        real_save = FirstMessageOperation.save

        def violate_failure_constraint(instance, *args, **kwargs):
            if instance.status == FirstMessageOperation.Status.FAILED:
                instance.failure_http_status = None
            return real_save(instance, *args, **kwargs)

        with patch.object(
            FirstMessageOperation,
            "save",
            new=violate_failure_constraint,
        ):
            with patch(
                "apps.conversations.services.execution_service."
                "prepare_generation_execution",
                return_value=self.execution_input,
            ):
                with patch(
                    "apps.conversations.services.execution_service.generate_response",
                    side_effect=ProviderError("provider failed"),
                ):
                    with self.assertRaises(IntegrityError):
                        from apps.conversations.services.execution_service import (
                            execute_generation,
                        )

                        execute_generation(self.accepted)

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.IN_PROGRESS)
        self.assertEqual(self.chat_turn.error_code, None)
        self.assertIsNotNone(self.chat_turn.execution_claim_id)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.GENERATING,
        )

    def assert_generation_failed(
        self,
        exception,
        expected_error_code,
        expected_message,
        *,
        preparation_error=False,
    ):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        prepare_path = (
            "apps.conversations.services.execution_service.prepare_generation_execution"
        )
        generate_path = (
            "apps.conversations.services.execution_service.generate_response"
        )

        with patch(prepare_path) as prepare_execution:
            with patch(generate_path) as generate_response:
                if preparation_error:
                    prepare_execution.side_effect = exception
                else:
                    prepare_execution.return_value = self.execution_input
                    generate_response.side_effect = exception

                with self.assertLogs(
                    "apps.conversations.services.execution_service",
                    level="ERROR",
                ) as captured:
                    execute_generation(self.accepted)

        expected_log_messages = {
            "AI_PROVIDER_TIMEOUT": "Gemini generation timed out.",
            "AI_PROVIDER_ERROR": "Gemini generation failed.",
            "INTERNAL_SERVER_ERROR": (
                "Generation configuration failed."
                if preparation_error
                else "Unexpected generation execution failure."
            ),
        }

        expected_log_message = expected_log_messages[expected_error_code]

        self.assertTrue(
            any(
                expected_log_message in message
                for message in captured.output
            )
        )
        combined_log_output = "\n".join(captured.output)

        self.assertTrue(
            any(
                exception.__class__.__name__ in message
                for message in captured.output
            ),
            "Expected the exception class to be logged.",
        )
        self.assertIn(
            "execution_service.py",
            combined_log_output,
            "Expected traceback frame locations in the log.",
        )
        self.assertNotIn(
            "secret",
            combined_log_output.lower(),
            "Exception messages must not leak into application logs.",
        )

        self.chat_turn.refresh_from_db()

        self.assertEqual(
            self.chat_turn.status,
            ChatTurn.Status.FAILED,
        )
        self.assertIsNotNone(self.chat_turn.completed_at)
        self.assertEqual(
            self.chat_turn.error_code,
            expected_error_code,
        )
        self.assertEqual(
            self.chat_turn.error_message,
            expected_message,
        )
        self.assertIsNone(self.chat_turn.assistant_message_id)

        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.ASSISTANT,
            ).count(),
            0,
        )

    def test_provider_timeout_marks_turn_failed(self):
        self.assert_generation_failed(
            ProviderTimeoutError("secret provider details"),
            "AI_PROVIDER_TIMEOUT",
            "The AI provider request timed out.",
        )

    def test_other_provider_error_marks_turn_failed(self):
        self.assert_generation_failed(
            ProviderError("secret provider details"),
            "AI_PROVIDER_ERROR",
            "The AI provider could not complete the request.",
        )

    def test_provider_unavailable_error_marks_turn_failed(self):
        self.assert_generation_failed(
            ProviderUnavailableError("secret provider details"),
            "AI_PROVIDER_ERROR",
            "The AI provider could not complete the request.",
        )

    def test_provider_response_error_marks_turn_failed(self):
        self.assert_generation_failed(
            ProviderResponseError("secret provider details"),
            "AI_PROVIDER_ERROR",
            "The AI provider could not complete the request.",
        )

    def test_provider_blocked_error_marks_turn_failed(self):
        self.assert_generation_failed(
            ProviderBlockedError("secret provider details"),
            "AI_PROVIDER_ERROR",
            "The AI provider could not complete the request.",
        )

    def test_invalid_persisted_configuration_marks_turn_failed(self):
        self.assert_generation_failed(
            ImproperlyConfigured("secret configuration details"),
            "INTERNAL_SERVER_ERROR",
            "An internal error prevented generation from completing.",
            preparation_error=True,
        )

    def test_unexpected_execution_exception_marks_turn_failed(self):
        self.assert_generation_failed(
            RuntimeError("secret internal details"),
            "INTERNAL_SERVER_ERROR",
            "An internal error prevented generation from completing.",
        )

    def test_replayed_generation_is_rejected(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        replay = ReplayedGeneration(chat_turn=self.chat_turn)

        with patch(
            "apps.conversations.services.execution_service.generate_response"
        ) as generate_response:
            with self.assertRaises(TypeError):
                execute_generation(replay)

        generate_response.assert_not_called()

    def test_completion_rejects_noncompleted_chat_turn_and_rolls_back(self):
        from apps.conversations.services.execution_service import (
            FirstMessageExecutionConsistencyError,
            _persist_first_message_completion,
        )

        accepted, operation = self.create_accepted_first_message()
        operation.status = FirstMessageOperation.Status.TITLE_GENERATING
        operation.save(update_fields=["status"])

        original_title = self.conversation.title

        with self.assertRaises(FirstMessageExecutionConsistencyError):
            _persist_first_message_completion(
                chat_turn_id=self.chat_turn.pk,
                conversation_id=self.conversation.pk,
                title="Must not be persisted",
            )

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(self.chat_turn.status, ChatTurn.Status.IN_PROGRESS)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.TITLE_GENERATING,
        )
        self.assertEqual(self.conversation.title, original_title)

    def test_completion_rejects_completed_chat_turn_without_assistant_message(self):
        from types import SimpleNamespace

        from apps.conversations.services.execution_service import (
            FirstMessageExecutionConsistencyError,
            _persist_first_message_completion,
        )

        accepted, operation = self.create_accepted_first_message()
        operation.status = FirstMessageOperation.Status.TITLE_GENERATING
        operation.save(update_fields=["status"])

        invalid_chat_turn = SimpleNamespace(
            status=ChatTurn.Status.COMPLETED,
            assistant_message_id=None,
        )

        with (
            patch(
                "apps.conversations.services.execution_service._lock_chat_turn",
                return_value=invalid_chat_turn,
            ),
            self.assertRaises(FirstMessageExecutionConsistencyError),
        ):
            _persist_first_message_completion(
                chat_turn_id=self.chat_turn.pk,
                conversation_id=self.conversation.pk,
                title="Must not be persisted",
            )

        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.TITLE_GENERATING,
        )
        self.assertEqual(
            self.conversation.title,
            "Execution service tests",
        )

    def test_accepted_first_message_generates_title_and_completes_operation(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        accepted, operation = self.create_accepted_first_message()
        title_result = self.make_title_result(
            "Django Transaction Fundamentals"
        )

        with (
            patch(
                "apps.conversations.services.execution_service.prepare_generation_execution",
                return_value=self.execution_input,
            ) as prepare_execution,
            patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=[self.generation_result, title_result],
            ) as generate_response,
        ):
            result = execute_generation(accepted)

        self.assertEqual(result.pk, self.chat_turn.pk)
        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)

        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.COMPLETED,
        )
        self.assertEqual(
            self.conversation.title,
            "Django Transaction Fundamentals",
        )
        self.assertEqual(self.conversation.title_source, "auto")

        prepare_execution.assert_called_once()
        self.assertEqual(generate_response.call_count, 2)

        first_call = generate_response.call_args_list[0]
        self.assertEqual(first_call.args, (self.execution_input.request,))
        self.assertEqual(
            first_call.kwargs,
            {"config": self.execution_input.config},
        )

        title_call = generate_response.call_args_list[1]
        title_request = title_call.args[0]
        self.assertEqual(
            [message.role for message in title_request.messages],
            ["user", "assistant"],
        )
        self.assertEqual(
            [message.content for message in title_request.messages],
            [
                self.user_message.content,
                self.generation_result.text,
            ],
        )
        self.assertEqual(title_call.kwargs["config"].timeout_ms, 5000)
        self.assertEqual(title_call.kwargs["max_attempts"], 1)

    def test_title_provider_error_uses_fallback_and_completes_operation(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        accepted, operation = self.create_accepted_first_message()

        with (
            patch(
                "apps.conversations.services.execution_service.prepare_generation_execution",
                return_value=self.execution_input,
            ),
            patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=[
                    self.generation_result,
                    ProviderError("title provider failure"),
                ],
            ) as generate_response,
        ):
            result = execute_generation(accepted)

        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.COMPLETED,
        )
        self.assertEqual(
            self.conversation.title,
            "Explain Django transactions.",
        )
        self.assertEqual(generate_response.call_count, 2)
        self.assertEqual(
            generate_response.call_args_list[1].kwargs["max_attempts"],
            1,
        )

    def test_title_timeout_uses_fallback_and_completes_operation(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        accepted, operation = self.create_accepted_first_message()

        with (
            patch(
                "apps.conversations.services.execution_service.prepare_generation_execution",
                return_value=self.execution_input,
            ),
            patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=[
                    self.generation_result,
                    ProviderTimeoutError("title request timed out"),
                ],
            ) as generate_response,
        ):
            result = execute_generation(accepted)

        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.COMPLETED,
        )
        self.assertEqual(
            self.conversation.title,
            "Explain Django transactions.",
        )
        self.assertEqual(generate_response.call_count, 2)
        self.assertEqual(
            generate_response.call_args_list[1].kwargs["max_attempts"],
            1,
        )

    def test_overlength_generated_title_uses_fallback(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        accepted, operation = self.create_accepted_first_message()

        with (
            patch(
                "apps.conversations.services.execution_service.prepare_generation_execution",
                return_value=self.execution_input,
            ),
            patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=[
                    self.generation_result,
                    self.make_title_result("T" * 256),
                ],
            ),
        ):
            result = execute_generation(accepted)

        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.COMPLETED,
        )
        self.assertEqual(
            self.conversation.title,
            "Explain Django transactions.",
        )
        self.assertLessEqual(len(self.conversation.title), 255)

    def test_manual_rename_during_title_generation_is_preserved(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        accepted, operation = self.create_accepted_first_message()
        title_result = self.make_title_result("Generated automatic title")

        def generate_with_manual_rename(request, **kwargs):
            if kwargs.get("max_attempts") == 1:
                Conversation.objects.filter(pk=self.conversation.pk).update(
                    title="User chosen title",
                    title_source="manual",
                )
                return title_result
            return self.generation_result

        with (
            patch(
                "apps.conversations.services.execution_service.prepare_generation_execution",
                return_value=self.execution_input,
            ),
            patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=generate_with_manual_rename,
            ),
        ):
            result = execute_generation(accepted)

        operation.refresh_from_db()
        self.conversation.refresh_from_db()

        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.COMPLETED,
        )
        self.assertEqual(self.conversation.title, "User chosen title")
        self.assertEqual(self.conversation.title_source, "manual")


    def test_completed_turn_is_rejected_without_provider_call(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        self.chat_turn.status = ChatTurn.Status.COMPLETED
        self.chat_turn.assistant_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.ASSISTANT,
            content="Already completed.",
        )
        self.chat_turn.completed_at = timezone.now()
        self.chat_turn.save()

        with patch(
            "apps.conversations.services.execution_service.generate_response"
        ) as generate_response:
            with self.assertRaises(ValueError):
                execute_generation(self.accepted)

        generate_response.assert_not_called()


    @patch(
        "apps.conversations.services.execution_service.generate_response"
    )
    @patch(
        "apps.conversations.services.execution_service.prepare_generation_execution"
    )
    def test_provider_call_runs_outside_database_transaction(
        self,
        prepare_execution,
        generate_response,
    ):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        prepare_execution.return_value = self.execution_input
        generate_response.return_value = self.generation_result

        initial_atomic_depth = len(connection.atomic_blocks)

        def assert_outside_transaction(*args, **kwargs):
            self.assertEqual(
                len(connection.atomic_blocks),
                initial_atomic_depth,
                "The provider call must not open an additional database transaction.",
            )
            return self.generation_result

        generate_response.side_effect = assert_outside_transaction

        execute_generation(self.accepted)

        generate_response.assert_called_once()

    @skipUnlessDBFeature("has_select_for_update")
    def test_competing_worker_does_not_call_provider_twice(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        provider_started = Event()
        release_provider = Event()
        provider_calls = []

        def first_worker():
            close_old_connections()
            try:
                with patch(
                    "apps.conversations.services.execution_service.prepare_generation_execution",
                    return_value=self.execution_input,
                ):
                    def blocking_provider(*args, **kwargs):
                        provider_calls.append("called")
                        provider_started.set()
                        if not release_provider.wait(timeout=10):
                            raise TimeoutError("Provider release timed out.")
                        return self.generation_result

                    with patch(
                        "apps.conversations.services.execution_service.generate_response",
                        side_effect=blocking_provider,
                    ):
                        return execute_generation(self.accepted)
            finally:
                close_old_connections()

        def second_worker():
            close_old_connections()
            try:
                return execute_generation(self.accepted)
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(first_worker)
            try:
                self.assertTrue(provider_started.wait(timeout=5))

                second = executor.submit(second_worker)
                second_result = second.result(timeout=5)

                self.assertEqual(
                    second_result.status,
                    ChatTurn.Status.IN_PROGRESS,
                )
                self.assertEqual(provider_calls, ["called"])
            finally:
                release_provider.set()

            first_result = first.result(timeout=10)

        self.chat_turn.refresh_from_db()
        self.assertEqual(first_result.status, ChatTurn.Status.COMPLETED)
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.COMPLETED)
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)
        self.assertEqual(provider_calls, ["called"])

    def test_execution_claim_is_persisted_before_provider_call(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        observed_claims = []

        with patch(
            "apps.conversations.services.execution_service.prepare_generation_execution",
            return_value=self.execution_input,
        ):
            def inspect_claim(*args, **kwargs):
                turn = ChatTurn.objects.get(pk=self.chat_turn.pk)
                observed_claims.append(
                    (turn.execution_claim_id, turn.execution_claimed_at)
                )
                return self.generation_result

            with patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=inspect_claim,
            ) as generate_response:
                result = execute_generation(self.accepted)

        self.assertEqual(len(observed_claims), 1)
        self.assertIsNotNone(observed_claims[0][0])
        self.assertIsNotNone(observed_claims[0][1])

        self.chat_turn.refresh_from_db()
        self.assertEqual(result.status, ChatTurn.Status.COMPLETED)
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)
        generate_response.assert_called_once()

    def test_late_provider_failure_is_rejected_after_claim_is_cleared(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        observed_claims = []

        def simulate_recovery_then_provider_failure(*args, **kwargs):
            turn = ChatTurn.objects.get(pk=self.chat_turn.pk)
            observed_claims.append(turn.execution_claim_id)

            ChatTurn.objects.filter(pk=turn.pk).update(
                status=ChatTurn.Status.FAILED,
                error_code="CHAT_TURN_PROCESSING_TIMEOUT",
                error_message="Generation processing timed out.",
                completed_at=timezone.now(),
                execution_claim_id=None,
                execution_claimed_at=None,
            )

            raise ProviderError("Late provider failure.")

        with patch(
            "apps.conversations.services.execution_service.prepare_generation_execution",
            return_value=self.execution_input,
        ):
            with patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=simulate_recovery_then_provider_failure,
            ) as generate_response:
                result = execute_generation(self.accepted)

        self.assertEqual(len(observed_claims), 1)
        self.assertIsNotNone(observed_claims[0])
        generate_response.assert_called_once()

        self.chat_turn.refresh_from_db()
        self.assertEqual(result.status, ChatTurn.Status.FAILED)
        self.assertEqual(
            self.chat_turn.error_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)

    def test_late_provider_success_is_rejected_after_claim_is_cleared(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        observed_claims = []

        def simulate_recovery(*args, **kwargs):
            turn = ChatTurn.objects.get(pk=self.chat_turn.pk)
            observed_claims.append(turn.execution_claim_id)

            # Simulate the recovery worker winning while Gemini is running.
            ChatTurn.objects.filter(pk=turn.pk).update(
                status=ChatTurn.Status.FAILED,
                error_code="CHAT_TURN_PROCESSING_TIMEOUT",
                error_message="Generation processing timed out.",
                completed_at=timezone.now(),
                execution_claim_id=None,
                execution_claimed_at=None,
            )

            # Gemini returns successfully, but its worker has lost ownership.
            return self.generation_result

        with patch(
            "apps.conversations.services.execution_service.prepare_generation_execution",
            return_value=self.execution_input,
        ):
            with patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=simulate_recovery,
            ) as generate_response:
                result = execute_generation(self.accepted)

        self.assertEqual(len(observed_claims), 1)
        self.assertIsNotNone(observed_claims[0])
        generate_response.assert_called_once()

        self.chat_turn.refresh_from_db()
        self.assertEqual(result.status, ChatTurn.Status.FAILED)
        self.assertEqual(
            self.chat_turn.error_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)
        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.ASSISTANT,
            ).count(),
            0,
        )

    @skipUnlessDBFeature("has_select_for_update")
    def test_recovery_wins_against_late_provider_success(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )
        from apps.conversations.services.stale_recovery import (
            recover_stale_turns,
        )

        provider_started = Event()
        release_provider = Event()

        def execution_worker():
            close_old_connections()
            try:
                with patch(
                    "apps.conversations.services.execution_service.prepare_generation_execution",
                    return_value=self.execution_input,
                ):
                    def blocking_provider(*args, **kwargs):
                        provider_started.set()
                        if not release_provider.wait(timeout=10):
                            raise TimeoutError("Provider release timed out.")
                        return self.generation_result

                    with patch(
                        "apps.conversations.services.execution_service.generate_response",
                        side_effect=blocking_provider,
                    ):
                        return execute_generation(self.accepted)
            finally:
                close_old_connections()

        def recovery_worker():
            close_old_connections()
            try:
                return recover_stale_turns()
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as executor:
            execution = executor.submit(execution_worker)

            try:
                self.assertTrue(
                    provider_started.wait(timeout=5),
                    "The provider worker did not start.",
                )

                ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
                    execution_claimed_at=(
                        timezone.now() - timedelta(minutes=5)
                    ),
                )

                recovery = executor.submit(recovery_worker)
                recovered_count = recovery.result(timeout=5)

                self.assertEqual(recovered_count, 1)
            finally:
                release_provider.set()

            execution_result = execution.result(timeout=10)

        self.chat_turn.refresh_from_db()

        self.assertEqual(
            execution_result.status,
            ChatTurn.Status.FAILED,
        )
        self.assertEqual(
            self.chat_turn.status,
            ChatTurn.Status.FAILED,
        )
        self.assertEqual(
            self.chat_turn.error_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertIsNotNone(self.chat_turn.completed_at)
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)

        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.ASSISTANT,
            ).count(),
            0,
        )
        self.assertTrue(
            Message.objects.filter(
                pk=self.user_message.pk,
                role=Message.Role.USER,
            ).exists()
        )

    def test_deleted_conversation_discards_late_provider_success(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        operation = self.create_first_message_operation()
        delete_client = APIClient()
        delete_client.force_authenticate(user=self.user)
        delete_responses = []

        def delete_conversation_during_provider_call(*args, **kwargs):
            response = delete_client.delete(
                f"/api/v1/conversations/{self.conversation.pk}/"
            )
            delete_responses.append(response)
            return self.generation_result

        with patch(
            "apps.conversations.services.execution_service.prepare_generation_execution",
            return_value=self.execution_input,
        ):
            with patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=delete_conversation_during_provider_call,
            ) as generate_response:
                with self.assertRaises(Conversation.DoesNotExist):
                    execute_generation(self.accepted)

        generate_response.assert_called_once()
        self.assertEqual(len(delete_responses), 1)
        self.assertEqual(
            delete_responses[0].status_code,
            204,
        )
        operation.refresh_from_db()
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.CONVERSATION_DELETED,
        )
        self.assertIsNone(operation.conversation_id)
        self.assertIsNone(operation.chat_turn_id)
        self.assertFalse(
            Conversation.objects.filter(pk=self.conversation.pk).exists()
        )
        self.assertFalse(
            ChatTurn.objects.filter(pk=self.chat_turn.pk).exists()
        )
        self.assertEqual(
            Message.objects.filter(conversation_id=self.conversation.pk).count(),
            0,
        )

    def test_deleted_conversation_discards_late_provider_failure(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        operation = self.create_first_message_operation()
        delete_client = APIClient()
        delete_client.force_authenticate(user=self.user)
        delete_responses = []

        def delete_conversation_then_fail(*args, **kwargs):
            response = delete_client.delete(
                f"/api/v1/conversations/{self.conversation.pk}/"
            )
            delete_responses.append(response)
            raise ProviderError("Provider failed after conversation deletion.")

        with patch(
            "apps.conversations.services.execution_service.prepare_generation_execution",
            return_value=self.execution_input,
        ):
            with patch(
                "apps.conversations.services.execution_service.generate_response",
                side_effect=delete_conversation_then_fail,
            ) as generate_response:
                with self.assertRaises(Conversation.DoesNotExist):
                    execute_generation(self.accepted)

        generate_response.assert_called_once()
        self.assertEqual(len(delete_responses), 1)
        self.assertEqual(delete_responses[0].status_code, 204)

        operation.refresh_from_db()
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.CONVERSATION_DELETED,
        )
        self.assertIsNone(operation.conversation_id)
        self.assertIsNone(operation.chat_turn_id)

        self.assertFalse(
            Conversation.objects.filter(pk=self.conversation.pk).exists()
        )
        self.assertFalse(
            ChatTurn.objects.filter(pk=self.chat_turn.pk).exists()
        )
        self.assertEqual(
            Message.objects.filter(conversation_id=self.conversation.pk).count(),
            0,
        )

    def test_success_persistence_error_is_not_recorded_as_provider_failure(self):
        from apps.conversations.services.execution_service import (
            execute_generation,
        )

        with patch(
            "apps.conversations.services.execution_service.prepare_generation_execution",
            return_value=self.execution_input,
        ):
            with patch(
                "apps.conversations.services.execution_service.generate_response",
                return_value=self.generation_result,
            ):
                with patch(
                    "apps.conversations.services.execution_service.Message.objects.create",
                    side_effect=IntegrityError("database failure"),
                ):
                    with self.assertRaises(IntegrityError):
                        execute_generation(self.accepted)

        self.chat_turn.refresh_from_db()

        self.assertEqual(
            self.chat_turn.status,
            ChatTurn.Status.IN_PROGRESS,
        )
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertIsNone(self.chat_turn.error_code)
        self.assertIsNone(self.chat_turn.completed_at)
