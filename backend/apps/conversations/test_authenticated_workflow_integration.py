import uuid
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from apps.ai.contracts import GenerationResult, TokenCountResult
from apps.ai.providers.gemini import ProviderError, ProviderTimeoutError
from apps.conversations.models import ChatTurn, Conversation, Message

User = get_user_model()


@override_settings(
    GEMINI_API_KEY="integration-test-api-key",
    GEMINI_MODEL="gemini-3.8-flash",
    GEMINI_THINKING_LEVEL="LOW",
    GEMINI_MAX_OUTPUT_TOKENS=8192,
    GEMINI_TIMEOUT_MS=60000,
)
class AuthenticatedWorkflowIntegrationTests(APITestCase):
    """Exercise authenticated conversation and generation workflows."""

    def setUp(self):
        cache.clear()

        self.user = User.objects.create_user(
            email="workflow-owner@example.com",
            password="StrongIntegrationPassword123!",
        )

        self.access_token = self.login(self.user)
        self.authenticate(self.access_token)

    def login(self, user):
        response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": user.email,
                "password": "StrongIntegrationPassword123!",
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            status.HTTP_200_OK,
            response.data,
        )
        self.assertIn("access", response.data)
        self.assertIn("refresh", response.data)

        return response.data["access"]

    def authenticate(self, access_token):
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {access_token}",
        )

    def create_conversation(self):
        response = self.client.post(
            "/api/v1/conversations/",
            {
                "title": "Integration workflow",
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            status.HTTP_201_CREATED,
            response.data,
        )

        return Conversation.objects.get(pk=response.data["id"])

    def generation_result(self):
        return GenerationResult(
            text="This response was generated in the integration test.",
            model_name="gemini-integration-test",
            input_tokens=12,
            output_tokens=8,
            total_tokens=20,
            thinking_tokens=2,
            finish_reason="STOP",
            response_id="integration-test-response",
        )

    def submit_message(
        self,
        conversation,
        *,
        content="Explain database transactions.",
        idempotency_key=None,
    ):
        key = idempotency_key or uuid.uuid4()

        response = self.client.post(
            f"/api/v1/conversations/{conversation.pk}/messages/",
            {"content": content},
            format="json",
            HTTP_IDEMPOTENCY_KEY=str(key),
        )

        return response, key

    def provider_mocks(self):
        """Return mocks for the two external Gemini operations."""
        return (
            patch(
                "apps.conversations.context.builder.count_tokens",
                return_value=TokenCountResult(total_tokens=12),
            ),
            patch(
                "apps.conversations.services.execution_service.generate_response",
                return_value=self.generation_result(),
            ),
        )

    def test_real_jwt_login_can_create_owned_conversation(self):
        self.client.credentials()

        access_token = self.login(self.user)
        self.authenticate(access_token)

        response = self.client.post(
            "/api/v1/conversations/",
            {
                "title": "JWT-owned conversation",
                "user": 999999,
            },
            format="json",
        )

        self.assertEqual(
            response.status_code,
            status.HTTP_201_CREATED,
            response.data,
        )

        conversation = Conversation.objects.get(
            pk=response.data["id"],
        )

        self.assertEqual(conversation.user_id, self.user.pk)
        self.assertNotEqual(conversation.user_id, 999999)

    def test_generation_runs_real_orchestration_and_persists_result(self):
        conversation = self.create_conversation()
        count_tokens, generate_response = self.provider_mocks()

        with count_tokens as count_tokens_mock, generate_response as generate_response_mock:
            response, _ = self.submit_message(conversation)

        self.assertEqual(
            response.status_code,
            status.HTTP_201_CREATED,
            response.data,
        )

        generate_response_mock.assert_called_once()
        count_tokens_mock.assert_called()

        self.assertEqual(
            response.data["user_message"]["role"],
            Message.Role.USER,
        )
        self.assertEqual(
            response.data["assistant_message"]["role"],
            Message.Role.ASSISTANT,
        )
        self.assertEqual(
            response.data["assistant_message"]["content"],
            "This response was generated in the integration test.",
        )
        self.assertEqual(
            response.data["assistant_message"]["usage"],
            {
                "input_tokens": 12,
                "output_tokens": 8,
                "total_tokens": 20,
            },
        )

        turn = ChatTurn.objects.get(
            conversation=conversation,
        )

        self.assertEqual(turn.status, ChatTurn.Status.COMPLETED)
        self.assertEqual(turn.model_name, "gemini-integration-test")
        self.assertEqual(turn.input_tokens, 12)
        self.assertEqual(turn.output_tokens, 8)
        self.assertEqual(turn.total_tokens, 20)

        self.assertEqual(
            Message.objects.filter(
                conversation=conversation,
            ).count(),
            2,
        )

    def test_authenticated_provider_failures_persist_safe_terminal_state(self):
        failure_cases = (
            (
                ProviderTimeoutError("sensitive-provider-detail-timeout"),
                status.HTTP_504_GATEWAY_TIMEOUT,
                "AI_PROVIDER_TIMEOUT",
            ),
            (
                ProviderError("sensitive-provider-detail-provider"),
                status.HTTP_502_BAD_GATEWAY,
                "AI_PROVIDER_ERROR",
            ),
            (
                RuntimeError("sensitive-provider-detail-internal"),
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "INTERNAL_SERVER_ERROR",
            ),
        )

        for index, (exception, expected_status, expected_code) in enumerate(
            failure_cases,
            start=1,
        ):
            with self.subTest(error_code=expected_code):
                conversation = self.create_conversation()
                content = f"Authenticated provider failure case {index}."

                with (
                    patch(
                        "apps.conversations.context.builder.count_tokens",
                        return_value=TokenCountResult(total_tokens=12),
                    ) as count_tokens_mock,
                    patch(
                        "apps.conversations.services.execution_service.generate_response",
                        side_effect=exception,
                    ) as generate_response_mock,
                ):
                    response, _ = self.submit_message(
                        conversation,
                        content=content,
                    )

                self.assertEqual(
                    response.status_code,
                    expected_status,
                    response.data,
                )
                self.assertEqual(
                    response.data["error"]["code"],
                    expected_code,
                )
                self.assertNotIn(
                    "sensitive-provider-detail",
                    str(response.data),
                )

                count_tokens_mock.assert_called()
                generate_response_mock.assert_called_once()

                turn = ChatTurn.objects.get(conversation=conversation)
                turn.refresh_from_db()

                self.assertEqual(turn.status, ChatTurn.Status.FAILED)
                self.assertEqual(turn.error_code, expected_code)
                self.assertIsNone(turn.assistant_message_id)
                self.assertIsNotNone(turn.completed_at)
                self.assertIsNone(turn.execution_claim_id)
                self.assertIsNone(turn.execution_claimed_at)

                messages = list(
                    Message.objects.filter(conversation=conversation).order_by("id")
                )
                self.assertEqual(len(messages), 1)
                self.assertEqual(messages[0].role, Message.Role.USER)
                self.assertEqual(messages[0].content, content)

    def test_completed_idempotent_replay_does_not_generate_twice(self):
        conversation = self.create_conversation()
        key = uuid.uuid4()

        count_tokens, generate_response = self.provider_mocks()

        with count_tokens as count_tokens_mock, generate_response as generate_response_mock:
            first_response, _ = self.submit_message(
                conversation,
                idempotency_key=key,
            )

            self.assertEqual(
                first_response.status_code,
                status.HTTP_201_CREATED,
                first_response.data,
            )

            replay_response, _ = self.submit_message(
                conversation,
                idempotency_key=key,
            )

        self.assertEqual(
            replay_response.status_code,
            status.HTTP_200_OK,
            replay_response.data,
        )

        generate_response_mock.assert_called_once()

        self.assertEqual(
            ChatTurn.objects.filter(
                conversation=conversation,
            ).count(),
            1,
        )
        self.assertEqual(
            Message.objects.filter(
                conversation=conversation,
            ).count(),
            2,
        )

    def test_message_history_returns_persisted_exchange(self):
        conversation = self.create_conversation()
        count_tokens, generate_response = self.provider_mocks()

        with count_tokens as count_tokens_mock, generate_response as generate_response_mock:
            response, _ = self.submit_message(conversation)

        self.assertEqual(
            response.status_code,
            status.HTTP_201_CREATED,
            response.data,
        )

        history_response = self.client.get(
            f"/api/v1/conversations/{conversation.pk}/messages/",
        )

        self.assertEqual(
            history_response.status_code,
            status.HTTP_200_OK,
            history_response.data,
        )

        self.assertIn("results", history_response.data)

        messages = history_response.data["results"]

        self.assertEqual(len(messages), 2)
        self.assertEqual(
            [message["role"] for message in messages],
            [
                Message.Role.USER,
                Message.Role.ASSISTANT,
            ],
        )
        self.assertEqual(
            messages[1]["content"],
            "This response was generated in the integration test.",
        )

    def test_another_authenticated_user_cannot_access_conversation(self):
        conversation = self.create_conversation()

        other_user = User.objects.create_user(
            email="workflow-other@example.com",
            password="StrongIntegrationPassword123!",
        )
        other_access_token = self.login(other_user)
        self.authenticate(other_access_token)

        history_response = self.client.get(
            f"/api/v1/conversations/{conversation.pk}/messages/",
        )

        self.assertEqual(
            history_response.status_code,
            status.HTTP_404_NOT_FOUND,
        )

        count_tokens, generate_response = self.provider_mocks()

        with count_tokens as count_tokens_mock, generate_response as generate_response_mock:
            generation_response, _ = self.submit_message(
                conversation,
                content="Try to access another user's conversation.",
            )

        self.assertEqual(
            generation_response.status_code,
            status.HTTP_404_NOT_FOUND,
        )

        generate_response_mock.assert_not_called()

        self.assertEqual(
            ChatTurn.objects.filter(
                conversation=conversation,
            ).count(),
            0,
        )

    def test_invalid_message_creates_no_message_or_chat_turn(self):
        conversation = self.create_conversation()

        initial_message_count = Message.objects.filter(
            conversation=conversation,
        ).count()

        initial_turn_count = ChatTurn.objects.filter(
            conversation=conversation,
        ).count()

        response, _ = self.submit_message(
            conversation,
            content="   ",
        )

        self.assertEqual(
            response.status_code,
            status.HTTP_400_BAD_REQUEST,
            response.data,
        )

        self.assertEqual(
            Message.objects.filter(
                conversation=conversation,
            ).count(),
            initial_message_count,
        )

        self.assertEqual(
            ChatTurn.objects.filter(
                conversation=conversation,
            ).count(),
            initial_turn_count,
        )
