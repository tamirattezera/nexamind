import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import IntegrityError, close_old_connections
from django.test import TransactionTestCase
from django.utils import timezone

from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    Message,
)
from apps.conversations.services.stale_recovery import recover_stale_turns


User = get_user_model()


class RecoverStaleTurnsTests(TransactionTestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="stale-recovery@example.com",
            password="StrongTestPassword123!",
        )
        self.conversation = Conversation.objects.create(
            user=self.user,
            title="Stale recovery tests",
        )
        self.user_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.USER,
            content="Explain database recovery.",
        )
        self.chat_turn = self.create_turn(
            conversation=self.conversation,
            user_message=self.user_message,
        )

    def create_turn(self, *, conversation, user_message):
        return ChatTurn.objects.create(
            conversation=conversation,
            user_message=user_message,
            idempotency_key=uuid.uuid4(),
            request_hash="b" * 64,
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

    def make_claim(self, chat_turn, *, claimed_at):
        chat_turn.execution_claim_id = uuid.uuid4()
        chat_turn.execution_claimed_at = claimed_at
        chat_turn.save(
            update_fields=[
                "execution_claim_id",
                "execution_claimed_at",
            ]
        )

    def test_stale_unclaimed_turn_is_recovered(self):
        old_time = timezone.now() - timedelta(minutes=5)
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            started_at=old_time,
        )

        recovered = recover_stale_turns()

        self.chat_turn.refresh_from_db()
        self.assertEqual(recovered, 1)
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.FAILED)
        self.assertEqual(
            self.chat_turn.error_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertEqual(
            self.chat_turn.error_message,
            "Generation processing timed out.",
        )
        self.assertIsNotNone(self.chat_turn.completed_at)
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)
        self.assertIsNone(self.chat_turn.assistant_message_id)
        self.assertTrue(
            Message.objects.filter(
                pk=self.user_message.pk,
                role=Message.Role.USER,
            ).exists()
        )

    def test_recovery_fails_linked_operation_with_matching_timeout_metadata(self):
        operation = self.create_first_message_operation()
        old_time = timezone.now() - timedelta(minutes=5)
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            started_at=old_time,
        )

        recovered = recover_stale_turns()

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertEqual(recovered, 1)
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.FAILED)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.FAILED,
        )
        self.assertEqual(operation.failure_code, self.chat_turn.error_code)
        self.assertEqual(
            operation.failure_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertEqual(operation.failure_http_status, 504)

    def test_recovery_rolls_back_chat_turn_if_operation_transition_fails(self):
        operation = self.create_first_message_operation()
        old_time = timezone.now() - timedelta(minutes=5)
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            started_at=old_time,
        )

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
            with self.assertRaises(IntegrityError):
                recover_stale_turns()

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.IN_PROGRESS)
        self.assertIsNone(self.chat_turn.error_code)
        self.assertIsNone(self.chat_turn.completed_at)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.ACCEPTED,
        )

    def test_terminal_linked_operation_is_not_overwritten_during_recovery(self):
        operation = self.create_first_message_operation(
            status=FirstMessageOperation.Status.COMPLETED,
        )
        old_time = timezone.now() - timedelta(minutes=5)
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            started_at=old_time,
        )

        with self.assertRaisesRegex(
            RuntimeError,
            "Cannot transition first-message operation",
        ):
            recover_stale_turns()

        self.chat_turn.refresh_from_db()
        operation.refresh_from_db()
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.IN_PROGRESS)
        self.assertIsNone(self.chat_turn.error_code)
        self.assertEqual(
            operation.status,
            FirstMessageOperation.Status.COMPLETED,
        )

    def test_old_started_at_does_not_make_recently_claimed_turn_stale(self):
        now = timezone.now()
        old_start = now - timedelta(minutes=10)
        recent_claim = now - timedelta(seconds=30)

        self.chat_turn.started_at = old_start
        self.chat_turn.save(update_fields=["started_at"])
        self.make_claim(self.chat_turn, claimed_at=recent_claim)

        recovered = recover_stale_turns()

        self.chat_turn.refresh_from_db()
        self.assertEqual(recovered, 0)
        self.assertEqual(
            self.chat_turn.status,
            ChatTurn.Status.IN_PROGRESS,
        )
        self.assertIsNotNone(self.chat_turn.execution_claim_id)
        self.assertEqual(
            self.chat_turn.execution_claimed_at,
            recent_claim,
        )

    def test_stale_execution_claim_is_recovered(self):
        old_time = timezone.now() - timedelta(minutes=5)
        self.make_claim(self.chat_turn, claimed_at=old_time)

        recovered = recover_stale_turns()

        self.chat_turn.refresh_from_db()
        self.assertEqual(recovered, 1)
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.FAILED)
        self.assertEqual(
            self.chat_turn.error_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertIsNone(self.chat_turn.execution_claim_id)
        self.assertIsNone(self.chat_turn.execution_claimed_at)

    def test_fresh_unclaimed_turn_is_not_recovered(self):
        self.chat_turn.started_at = timezone.now()
        self.chat_turn.save(update_fields=["started_at"])

        recovered = recover_stale_turns()

        self.chat_turn.refresh_from_db()
        self.assertEqual(recovered, 0)
        self.assertEqual(
            self.chat_turn.status,
            ChatTurn.Status.IN_PROGRESS,
        )
        self.assertIsNone(self.chat_turn.completed_at)

    def test_recovery_respects_batch_size_limit(self):
        old_time = timezone.now() - timedelta(minutes=5)

        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            started_at=old_time,
        )

        additional_turns = []

        for index in range(2):
            conversation = Conversation.objects.create(
                user=self.user,
                title=f"Additional stale conversation {index}.",
            )
            message = Message.objects.create(
                conversation=conversation,
                role=Message.Role.USER,
                content=f"Additional stale request {index}.",
            )
            turn = self.create_turn(
                conversation=conversation,
                user_message=message,
            )
            additional_turns.append(turn)

        ChatTurn.objects.filter(
            pk__in=[turn.pk for turn in additional_turns],
        ).update(started_at=old_time)

        recovered = recover_stale_turns(batch_size=2)

        self.assertEqual(recovered, 2)
        self.assertEqual(
            ChatTurn.objects.filter(
                conversation__user=self.user,
                status=ChatTurn.Status.FAILED,
            ).count(),
            2,
        )
        self.assertEqual(
            ChatTurn.objects.filter(
                conversation__user=self.user,
                status=ChatTurn.Status.IN_PROGRESS,
            ).count(),
            1,
        )

        recovered_remaining = recover_stale_turns(batch_size=2)

        self.assertEqual(recovered_remaining, 1)
        self.assertEqual(
            ChatTurn.objects.filter(
                conversation__user=self.user,
                status=ChatTurn.Status.IN_PROGRESS,
            ).count(),
            0,
        )

    def test_concurrent_recovery_workers_recover_a_turn_only_once(self):
        old_time = timezone.now() - timedelta(minutes=5)
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            started_at=old_time,
        )

        start_barrier = Barrier(2)

        def run_recovery_worker():
            close_old_connections()
            try:
                start_barrier.wait(timeout=10)
                return recover_stale_turns()
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(
                lambda _: run_recovery_worker(),
                range(2),
            ))

        self.chat_turn.refresh_from_db()

        self.assertEqual(sum(results), 1)
        self.assertEqual(self.chat_turn.status, ChatTurn.Status.FAILED)
        self.assertEqual(
            self.chat_turn.error_code,
            "CHAT_TURN_PROCESSING_TIMEOUT",
        )
        self.assertIsNotNone(self.chat_turn.completed_at)

    def test_invalid_batch_size_is_rejected(self):
        for batch_size in (0, -1, 1.5, True, "100"):
            with self.subTest(batch_size=batch_size):
                with self.assertRaises(ValueError):
                    recover_stale_turns(batch_size=batch_size)
