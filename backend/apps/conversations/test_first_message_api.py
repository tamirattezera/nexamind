import json
import uuid
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.conversations.idempotency import fingerprint_first_message_request
from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    GenerationSubmission,
    Message,
)
from apps.conversations.operation_identity import derive_user_key
from apps.conversations.services.contracts import AcceptedFirstMessage
from apps.conversations.services.operation_lifecycle import (
    failure_http_status_for_code,
)

User = get_user_model()


@override_settings(
    FIRST_MESSAGE_USER_KEY_VERSION=1,
    FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
)
class FirstMessageAPITests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="first-message-api@example.com",
            password="StrongTestPassword123!",
        )
        self.url = "/api/v1/conversations/first-message/"
        self.client.force_authenticate(user=self.user)
        self.content = "Explain database transactions."
        self.key = uuid.uuid4()

    def post_first_message(self, *, content=None, key=None, data=None):
        payload = (
            {"content": self.content}
            if data is None
            else data
        )
        if content is not None:
            payload["content"] = content

        return self.client.post(
            self.url,
            payload,
            format="json",
            HTTP_IDEMPOTENCY_KEY=str(self.key if key is None else key),
        )

    def create_operation_records(
        self,
        *,
        content=None,
        custom_instructions=None,
        operation_status=FirstMessageOperation.Status.ACCEPTED,
        turn_status=ChatTurn.Status.IN_PROGRESS,
        failure_code=None,
        tombstoned=False,
    ):
        content = self.content if content is None else content

        conversation = Conversation.objects.create(
            user=self.user,
            title="First-message API tests",
            title_source="auto",
            custom_instructions=custom_instructions,
        )
        user_message = Message.objects.create(
            conversation=conversation,
            role=Message.Role.USER,
            content=content,
        )

        assistant_message = None
        if turn_status == ChatTurn.Status.COMPLETED:
            assistant_message = Message.objects.create(
                conversation=conversation,
                role=Message.Role.ASSISTANT,
                content="Persisted assistant response.",
            )

        turn = ChatTurn.objects.create(
            conversation=conversation,
            user_message=user_message,
            assistant_message=assistant_message,
            idempotency_key=self.key,
            request_hash="a" * 64,
            status=turn_status,
            generation_metadata={
                "schema_version": 1,
                "provider": "gemini",
                "requested_model": "gemini-test-model",
                "thinking_level": "LOW",
            },
            model_name=(
                "gemini-test-model"
                if assistant_message is not None
                else None
            ),
            input_tokens=20 if assistant_message is not None else None,
            output_tokens=10 if assistant_message is not None else None,
            total_tokens=30 if assistant_message is not None else None,
            max_output_tokens=4096,
            system_instruction_version="platform-v1",
            system_instruction_snapshot="You are NexaMind.",
            selected_history_message_ids=[],
            error_code=failure_code,
            error_message=(
                "The AI provider request timed out."
                if failure_code
                else None
            ),
            completed_at=(
                timezone.now()
                if turn_status != ChatTurn.Status.IN_PROGRESS
                else None
            ),
        )

        failure_status = (
            failure_http_status_for_code(failure_code)
            if failure_code
            else None
        )

        operation = FirstMessageOperation.objects.create(
            user_key=derive_user_key(self.user.pk),
            user_key_version=1,
            idempotency_key=self.key,
            request_fingerprint=(
                None
                if tombstoned
                else fingerprint_first_message_request(
                    content,
                    custom_instructions,
                )
            ),
            fingerprint_version=None if tombstoned else 1,
            conversation=None if tombstoned else conversation,
            chat_turn=None if tombstoned else turn,
            status=operation_status,
            failure_code=failure_code,
            failure_http_status=failure_status,
            expires_at=timezone.now() + timedelta(days=30),
            tombstoned_at=timezone.now() if tombstoned else None,
        )

        return conversation, user_message, turn, operation, assistant_message

    def test_conversation_delete_transitions_every_operation_state(self):
        cases = (
            (FirstMessageOperation.Status.ACCEPTED, ChatTurn.Status.IN_PROGRESS, None),
            (FirstMessageOperation.Status.GENERATING, ChatTurn.Status.IN_PROGRESS, None),
            (FirstMessageOperation.Status.TITLE_GENERATING, ChatTurn.Status.IN_PROGRESS, None),
            (FirstMessageOperation.Status.COMPLETED, ChatTurn.Status.COMPLETED, None),
            (FirstMessageOperation.Status.FAILED, ChatTurn.Status.FAILED, "AI_PROVIDER_TIMEOUT"),
        )

        for operation_status, turn_status, failure_code in cases:
            with self.subTest(operation_status=operation_status):
                self.key = uuid.uuid4()
                conversation, _, _, operation, _ = self.create_operation_records(
                    operation_status=operation_status,
                    turn_status=turn_status,
                    failure_code=failure_code,
                )
                original_fingerprint = operation.request_fingerprint
                delete_url = f"/api/v1/conversations/{conversation.pk}/"

                response = self.client.delete(delete_url)

                self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
                operation.refresh_from_db()
                self.assertEqual(
                    operation.status,
                    FirstMessageOperation.Status.CONVERSATION_DELETED,
                )
                self.assertIsNone(operation.conversation_id)
                self.assertIsNone(operation.chat_turn_id)
                self.assertEqual(operation.request_fingerprint, original_fingerprint)
                self.assertEqual(operation.fingerprint_version, 1)
                self.assertIsNone(operation.failure_code)
                self.assertIsNone(operation.failure_http_status)
                self.assertFalse(
                    Conversation.objects.filter(pk=conversation.pk).exists()
                )

    def test_deleted_conversation_replay_returns_gone(self):
        conversation, _, _, operation, _ = self.create_operation_records()
        delete_url = f"/api/v1/conversations/{conversation.pk}/"

        delete_response = self.client.delete(delete_url)
        self.assertEqual(delete_response.status_code, status.HTTP_204_NO_CONTENT)

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message()

        self.assertEqual(response.status_code, status.HTTP_410_GONE)
        self.assertEqual(
            response.data["error"]["code"],
            "FIRST_MESSAGE_OPERATION_DELETED",
        )
        operation.refresh_from_db()
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.CONVERSATION_DELETED,
        )
        execute.assert_not_called()

    def test_deleted_conversation_replay_with_changed_content_conflicts(self):
        conversation, _, _, operation, _ = self.create_operation_records()
        delete_url = f"/api/v1/conversations/{conversation.pk}/"

        delete_response = self.client.delete(delete_url)
        self.assertEqual(delete_response.status_code, status.HTTP_204_NO_CONTENT)

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message(
                content="A different first message."
            )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(
            response.data["error"]["code"],
            "IDEMPOTENCY_KEY_REUSED",
        )
        operation.refresh_from_db()
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.CONVERSATION_DELETED,
        )
        execute.assert_not_called()

    def test_non_owner_delete_preserves_first_message_operation(self):
        conversation, _, _, operation, _ = self.create_operation_records()
        original_fingerprint = operation.request_fingerprint
        original_conversation_id = operation.conversation_id

        other_user = User.objects.create_user(
            email="other-first-message-api@example.com",
            password="StrongTestPassword123!",
        )
        self.client.force_authenticate(user=other_user)

        response = self.client.delete(
            f"/api/v1/conversations/{conversation.pk}/"
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

        operation.refresh_from_db()
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.ACCEPTED,
        )
        self.assertEqual(operation.conversation_id, original_conversation_id)
        self.assertEqual(operation.request_fingerprint, original_fingerprint)
        self.assertTrue(
            Conversation.objects.filter(pk=conversation.pk).exists()
        )


    def test_unauthenticated_request_returns_authentication_error(self):
        self.client.force_authenticate(user=None)

        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message"
        ) as prepare:
            response = self.post_first_message()

        self.assertEqual(
            response.status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            response.data["error"]["code"],
            "AUTHENTICATION_REQUIRED",
        )
        prepare.assert_not_called()

    def test_missing_idempotency_key_returns_bad_request(self):
        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message"
        ) as prepare:
            response = self.client.post(
                self.url,
                {"content": self.content},
                format="json",
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            response.data["error"]["code"],
            "IDEMPOTENCY_KEY_REQUIRED",
        )
        prepare.assert_not_called()

    def test_invalid_idempotency_key_returns_bad_request(self):
        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message"
        ) as prepare:
            response = self.client.post(
                self.url,
                {"content": self.content},
                format="json",
                HTTP_IDEMPOTENCY_KEY="not-a-uuid-v4",
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            response.data["error"]["code"],
            "IDEMPOTENCY_KEY_INVALID",
        )
        prepare.assert_not_called()

    def test_blank_content_returns_validation_error(self):
        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message"
        ) as prepare:
            response = self.post_first_message(content="   ")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            response.data["error"]["code"],
            "VALIDATION_ERROR",
        )
        prepare.assert_not_called()

    def test_new_submission_executes_once_and_returns_persisted_response(self):
        (
            conversation,
            user_message,
            turn,
            operation,
            assistant_message,
        ) = self.create_operation_records()

        submission = GenerationSubmission.objects.create(user=self.user)
        accepted = AcceptedFirstMessage(
            conversation=conversation,
            user_message=user_message,
            chat_turn=turn,
            generation_submission=submission,
            operation=operation,
        )

        assistant_message = Message.objects.create(
            conversation=conversation,
            role=Message.Role.ASSISTANT,
            content="Persisted assistant response.",
        )
        turn.assistant_message = assistant_message
        turn.status = ChatTurn.Status.COMPLETED
        turn.model_name = "gemini-test-model"
        turn.input_tokens = 20
        turn.output_tokens = 10
        turn.total_tokens = 30
        turn.completed_at = timezone.now()
        turn.save(
            update_fields=[
                "assistant_message",
                "status",
                "model_name",
                "input_tokens",
                "output_tokens",
                "total_tokens",
                "completed_at",
            ]
        )

        with (
            patch(
                "apps.conversations.services.orchestration.prepare_and_accept_first_message",
                return_value=accepted,
            ) as prepare,
            patch(
                "apps.conversations.services.execution_service.execute_generation",
                return_value=turn,
            ) as execute,
        ):
            response = self.post_first_message()

        self.assertEqual(
            response.status_code,
            status.HTTP_201_CREATED,
        )
        self.assertEqual(
            response.data["conversation"]["id"],
            str(conversation.pk),
        )
        self.assertEqual(
            response.data["user_message"]["id"],
            str(user_message.pk),
        )
        self.assertEqual(
            response.data["assistant_message"]["content"],
            "Persisted assistant response.",
        )
        self.assertEqual(
            response.data["assistant_message"]["usage"]["total_tokens"],
            30,
        )
        prepare.assert_called_once_with(
            user=self.user,
            content=self.content,
            custom_instructions=None,
            idempotency_key=self.key,
        )
        execute.assert_called_once_with(accepted)

    def test_active_operation_replay_returns_accepted_without_execution(self):
        self.create_operation_records()

        with (
            patch(
                "apps.conversations.services.execution_service.execute_generation",
            ) as execute,
        ):
            response = self.post_first_message()

        self.assertEqual(
            response.status_code,
            status.HTTP_202_ACCEPTED,
        )
        self.assertEqual(response.data["status"], "processing")
        self.assertIn("operation_id", response.data)
        self.assertIn("conversation_id", response.data)
        execute.assert_not_called()

    def test_completed_operation_replay_returns_ok_without_execution(self):
        (
            conversation,
            user_message,
            turn,
            operation,
            assistant_message,
        ) = self.create_operation_records(
            operation_status=FirstMessageOperation.Status.COMPLETED,
            turn_status=ChatTurn.Status.COMPLETED,
        )
        FirstMessageOperation.objects.filter(pk=operation.pk).update(
            status=FirstMessageOperation.Status.COMPLETED,
        )

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message()

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data["conversation"]["id"],
            str(conversation.pk),
        )
        self.assertEqual(
            response.data["user_message"]["id"],
            str(user_message.pk),
        )
        self.assertEqual(
            response.data["assistant_message"]["id"],
            str(assistant_message.pk),
        )
        execute.assert_not_called()

    def test_failed_operation_replay_uses_persisted_failure_metadata(self):
        code = "AI_PROVIDER_TIMEOUT"
        _, _, _, operation, _ = self.create_operation_records(
            operation_status=FirstMessageOperation.Status.FAILED,
            turn_status=ChatTurn.Status.FAILED,
            failure_code=code,
        )

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message()

        self.assertEqual(
            response.status_code,
            operation.failure_http_status,
        )
        self.assertEqual(response.data["error"]["code"], code)
        self.assertEqual(
            response.data["error"]["message"],
            "The AI provider request timed out.",
        )
        execute.assert_not_called()

    def test_fingerprint_mismatch_returns_conflict_without_execution(self):
        self.create_operation_records()

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message(
                content="A different first message."
            )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(
            response.data["error"]["code"],
            "IDEMPOTENCY_KEY_REUSED",
        )
        execute.assert_not_called()

    def test_deleted_operation_replay_returns_gone_without_execution(self):
        FirstMessageOperation.objects.create(
            user_key=derive_user_key(self.user.pk),
            user_key_version=1,
            idempotency_key=self.key,
            request_fingerprint=fingerprint_first_message_request(
                self.content,
                None,
            ),
            fingerprint_version=1,
            conversation=None,
            chat_turn=None,
            status=FirstMessageOperation.Status.CONVERSATION_DELETED,
            expires_at=timezone.now() + timedelta(days=30),
        )

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message()

        self.assertEqual(response.status_code, status.HTTP_410_GONE)
        self.assertEqual(
            response.data["error"]["code"],
            "FIRST_MESSAGE_OPERATION_DELETED",
        )
        execute.assert_not_called()


    def test_expired_terminal_operation_replay_returns_gone(self):
        operation = FirstMessageOperation.objects.create(
            user_key=derive_user_key(self.user.pk),
            user_key_version=1,
            idempotency_key=self.key,
            request_fingerprint=fingerprint_first_message_request(
                self.content,
                None,
            ),
            fingerprint_version=1,
            conversation=None,
            chat_turn=None,
            status=FirstMessageOperation.Status.FAILED,
            failure_code="AI_PROVIDER_ERROR",
            failure_http_status=502,
            expires_at=timezone.now() - timedelta(seconds=1),
        )

        with patch(
            "apps.conversations.services.execution_service.execute_generation",
        ) as execute:
            response = self.post_first_message()

        self.assertEqual(response.status_code, status.HTTP_410_GONE)
        self.assertEqual(
            response.data["error"]["code"],
            "FIRST_MESSAGE_OPERATION_EXPIRED",
        )
        execute.assert_not_called()
        self.assertIsNotNone(operation.pk)

    def test_malformed_json_is_rejected_before_orchestration(self):
        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message",
        ) as prepare:
            response = self.client.generic(
                "POST",
                self.url,
                b'{"content":',
                content_type="application/json",
                HTTP_IDEMPOTENCY_KEY=str(self.key),
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        prepare.assert_not_called()
        self.assertFalse(
            Conversation.objects.filter(user=self.user).exists()
        )

    @override_settings(DATA_UPLOAD_MAX_MEMORY_SIZE=64)
    def test_oversized_json_body_is_rejected_before_orchestration(self):
        body = json.dumps({
            "content": self.content,
            "padding": "x" * 256,
        }).encode("utf-8")

        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message",
        ) as prepare:
            response = self.client.generic(
                "POST",
                self.url,
                body,
                content_type="application/json",
                HTTP_IDEMPOTENCY_KEY=str(self.key),
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        prepare.assert_not_called()
        self.assertFalse(
            Conversation.objects.filter(user=self.user).exists()
        )

    def test_over_limit_content_returns_validation_error(self):
        from django.test import override_settings

        with (
            override_settings(CHAT_MAX_MESSAGE_LENGTH=8),
            patch(
                "apps.conversations.services.orchestration.prepare_and_accept_first_message",
            ) as prepare,
        ):
            response = self.post_first_message(
                content="This content is too long."
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            response.data["error"]["code"],
            "VALIDATION_ERROR",
        )
        self.assertIn("content", response.data["error"]["details"])
        prepare.assert_not_called()

    @override_settings(CHAT_MAX_CUSTOM_INSTRUCTIONS_LENGTH=8)
    def test_oversized_custom_instructions_are_rejected_before_orchestration(self):
        with patch(
            "apps.conversations.services.orchestration.prepare_and_accept_first_message",
        ) as prepare:
            response = self.post_first_message(
                data={
                    "content": self.content,
                    "custom_instructions": "I" * 9,
                }
            )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            response.data["error"]["code"],
            "VALIDATION_ERROR",
        )
        self.assertIn(
            "custom_instructions",
            response.data["error"]["details"],
        )
        prepare.assert_not_called()

    def test_optional_custom_instructions_are_preserved_for_orchestration(self):
        cases = (
            ("omitted", {}, None),
            ("null", {"custom_instructions": None}, None),
            ("blank", {"custom_instructions": ""}, ""),
            (
                "whitespace-preserved",
                {"custom_instructions": "  Keep this spacing  "},
                "  Keep this spacing  ",
            ),
        )

        from apps.conversations.context.exceptions import ContextLimitExceeded

        for label, extra_data, expected in cases:
            with self.subTest(label=label):
                payload = {"content": self.content, **extra_data}

                with patch(
                    "apps.conversations.services.orchestration.prepare_and_accept_first_message",
                    side_effect=ContextLimitExceeded(),
                ) as prepare:
                    response = self.post_first_message(data=payload)

                self.assertEqual(
                    response.status_code,
                    status.HTTP_400_BAD_REQUEST,
                )
                self.assertEqual(
                    response.data["error"]["code"],
                    "CHAT_CONTEXT_LIMIT_EXCEEDED",
                )
                prepare.assert_called_once()
                self.assertEqual(
                    prepare.call_args.kwargs["custom_instructions"],
                    expected,
                )

    def test_service_exceptions_map_to_the_documented_http_errors(self):
        from django.core.exceptions import ImproperlyConfigured

        from apps.conversations.context.exceptions import (
            ContextChanged,
            ContextLimitExceeded,
            ContextUnavailable,
        )
        from apps.conversations.services.exceptions import (
            FirstMessageOperationConsistencyError,
            GenerationRateLimitExceeded,
        )

        cases = (
            (
                ContextChanged(),
                status.HTTP_409_CONFLICT,
                "CHAT_CONTEXT_CHANGED",
            ),
            (
                ContextLimitExceeded(),
                status.HTTP_400_BAD_REQUEST,
                "CHAT_CONTEXT_LIMIT_EXCEEDED",
            ),
            (
                ContextUnavailable(),
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "CHAT_CONTEXT_UNAVAILABLE",
            ),
            (
                GenerationRateLimitExceeded(retry_after_seconds=37),
                status.HTTP_429_TOO_MANY_REQUESTS,
                "RATE_LIMIT_EXCEEDED",
            ),
            (
                ImproperlyConfigured("test configuration failure"),
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "INTERNAL_SERVER_ERROR",
            ),
            (
                FirstMessageOperationConsistencyError(
                    "test consistency failure"
                ),
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "INTERNAL_SERVER_ERROR",
            ),
        )

        for exception, expected_status, expected_code in cases:
            with self.subTest(exception=type(exception).__name__):
                with patch(
                    "apps.conversations.services.orchestration.prepare_and_accept_first_message",
                    side_effect=exception,
                ) as prepare:
                    response = self.post_first_message()

                self.assertEqual(response.status_code, expected_status)
                self.assertEqual(
                    response.data["error"]["code"],
                    expected_code,
                )
                if expected_status == status.HTTP_429_TOO_MANY_REQUESTS:
                    self.assertEqual(response["Retry-After"], "37")
                else:
                    self.assertNotIn("Retry-After", response)
                prepare.assert_called_once()
