import uuid
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import (
    TestCase,
    TransactionTestCase,
    override_settings,
    skipUnlessDBFeature,
)
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.conversations.idempotency import fingerprint_first_message_request
from apps.conversations.models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    GenerationSubmission,
    Message,
)
from apps.conversations.operation_identity import (
    derive_user_key,
    resolve_first_message_operation,
)
from apps.conversations.services.contracts import (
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
)
from apps.conversations.services.first_message_decision import (
    decide_first_message_operation,
)
from apps.conversations.services.operation_lifecycle import (
    failure_http_status_for_code,
)


User = get_user_model()


class FirstMessageOperationDecisionFixtures:
    def create_decision_records(self):
        self.user = User.objects.create_user(
            email=f"decision-{uuid.uuid4()}@example.com",
            password="StrongTestPassword123!",
        )
        self.idempotency_key = uuid.uuid4()
        self.content = "Explain operation replay."
        self.custom_instructions = "Be concise."
        self.request_fingerprint = fingerprint_first_message_request(
            self.content,
            self.custom_instructions,
        )
        self.conversation = Conversation.objects.create(
            user=self.user,
            title="Decision tests",
        )
        self.user_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.USER,
            content=self.content,
        )
        self.chat_turn = self.create_turn(
            conversation=self.conversation,
            user_message=self.user_message,
            idempotency_key=self.idempotency_key,
        )
        self.operation = self.create_operation(
            idempotency_key=self.idempotency_key,
            conversation=self.conversation,
            chat_turn=self.chat_turn,
        )
        self.submission = GenerationSubmission.objects.create(user=self.user)

    def create_turn(
        self,
        *,
        conversation,
        user_message,
        idempotency_key=None,
        status=ChatTurn.Status.IN_PROGRESS,
        assistant_message=None,
        error_code=None,
        error_message=None,
        claim=False,
    ):
        return ChatTurn.objects.create(
            conversation=conversation,
            user_message=user_message,
            assistant_message=assistant_message,
            idempotency_key=idempotency_key or uuid.uuid4(),
            request_hash="a" * 64,
            status=status,
            generation_metadata={
                "schema_version": 1,
                "provider": "gemini",
                "requested_model": "gemini-test-model",
                "thinking_level": "LOW",
            },
            model_name=("gemini-test-model" if assistant_message else None),
            input_tokens=(13 if assistant_message else None),
            output_tokens=(7 if assistant_message else None),
            total_tokens=(20 if assistant_message else None),
            max_output_tokens=4096,
            system_instruction_version="platform-v1",
            system_instruction_snapshot="You are NexaMind.",
            selected_history_message_ids=[],
            error_code=error_code,
            error_message=error_message,
            completed_at=(
                timezone.now()
                if status != ChatTurn.Status.IN_PROGRESS
                else None
            ),
            execution_claim_id=(uuid.uuid4() if claim else None),
            execution_claimed_at=(timezone.now() if claim else None),
        )

    def create_operation(
        self,
        *,
        idempotency_key=None,
        conversation=None,
        chat_turn=None,
        status=FirstMessageOperation.Status.ACCEPTED,
        request_fingerprint=None,
        fingerprint_version=1,
        failure_code=None,
        failure_http_status=None,
        expires_at=None,
        tombstoned_at=None,
    ):
        return FirstMessageOperation.objects.create(
            user_key=derive_user_key(self.user.pk),
            user_key_version=1,
            idempotency_key=idempotency_key or uuid.uuid4(),
            request_fingerprint=(
                self.request_fingerprint
                if request_fingerprint is None and tombstoned_at is None
                else request_fingerprint
            ),
            fingerprint_version=(
                fingerprint_version if tombstoned_at is None else None
            ),
            conversation=conversation,
            chat_turn=chat_turn,
            status=status,
            failure_code=failure_code,
            failure_http_status=failure_http_status,
            expires_at=expires_at or timezone.now() + timedelta(days=30),
            tombstoned_at=tombstoned_at,
        )

    def decide(self, *, content=None, custom_instructions=None):
        return decide_first_message_operation(
            user_id=self.user.pk,
            idempotency_key=self.idempotency_key,
            content=self.content if content is None else content,
            custom_instructions=(
                self.custom_instructions
                if custom_instructions is None
                else custom_instructions
            ),
        )

    def record_counts(self):
        return (
            Conversation.objects.count(),
            FirstMessageOperation.objects.count(),
            ChatTurn.objects.count(),
            Message.objects.count(),
            GenerationSubmission.objects.count(),
        )


@override_settings(
    FIRST_MESSAGE_USER_KEY_VERSION=1,
    FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
)
class FirstMessageOperationDecisionTests(
    FirstMessageOperationDecisionFixtures,
    TestCase,
):
    def setUp(self):
        super().setUp()
        self.create_decision_records()

    def test_decision_dispatch_executes_no_database_write_queries(self):
        before = self.record_counts()

        with CaptureQueriesContext(connection) as captured_queries:
            result = self.decide()

        write_statements = [
            query["sql"].lstrip().upper()
            for query in captured_queries
            if query["sql"].lstrip().upper().startswith(
                ("INSERT ", "UPDATE ", "DELETE ", "TRUNCATE ")
            )
        ]
        self.assertIsInstance(result, FirstMessageOperationInProgress)
        self.assertEqual(write_statements, [])
        self.assertEqual(self.record_counts(), before)

    def test_no_operation_returns_not_found_without_writes(self):
        before = self.record_counts()
        result = decide_first_message_operation(
            user_id=self.user.pk,
            idempotency_key=uuid.uuid4(),
            content=self.content,
            custom_instructions=self.custom_instructions,
        )

        self.assertIsInstance(result, FirstMessageOperationNotFound)
        self.assertEqual(self.record_counts(), before)

    def test_each_active_state_returns_only_minimal_operation_fields(self):
        cases = (
            (FirstMessageOperation.Status.ACCEPTED, False),
            (FirstMessageOperation.Status.GENERATING, True),
            (FirstMessageOperation.Status.TITLE_GENERATING, None),
        )
        for operation_status, claim in cases:
            with self.subTest(operation_status=operation_status):
                if claim is None:
                    assistant_message = Message.objects.create(
                        conversation=self.conversation,
                        role=Message.Role.ASSISTANT,
                        content="Persisted answer.",
                    )
                    ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
                        status=ChatTurn.Status.COMPLETED,
                        assistant_message=assistant_message,
                        completed_at=timezone.now(),
                        execution_claim_id=None,
                        execution_claimed_at=None,
                        model_name="gemini-test-model",
                        input_tokens=13,
                        output_tokens=7,
                        total_tokens=20,
                    )
                elif claim:
                    ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
                        execution_claim_id=uuid.uuid4(),
                        execution_claimed_at=timezone.now(),
                    )
                else:
                    ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
                        status=ChatTurn.Status.IN_PROGRESS,
                        assistant_message=None,
                        completed_at=None,
                        execution_claim_id=None,
                        execution_claimed_at=None,
                        error_code=None,
                        error_message=None,
                    )
                FirstMessageOperation.objects.filter(
                    pk=self.operation.pk,
                ).update(status=operation_status)
                before = self.record_counts()
                result = self.decide()

                self.assertIsInstance(result, FirstMessageOperationInProgress)
                self.assertEqual(result.operation_id, self.operation.pk)
                self.assertEqual(result.status, operation_status)
                self.assertEqual(result.conversation_id, self.conversation.pk)
                self.assertEqual(
                    set(result.__dataclass_fields__),
                    {"operation_id", "status", "conversation_id"},
                )
                self.assertEqual(self.record_counts(), before)

    def test_completed_returns_exact_persisted_records_without_writes(self):
        assistant_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.ASSISTANT,
            content="Persisted answer.",
        )
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            status=ChatTurn.Status.COMPLETED,
            assistant_message=assistant_message,
            completed_at=timezone.now(),
            model_name="gemini-test-model",
            input_tokens=13,
            output_tokens=7,
            total_tokens=20,
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.COMPLETED,
        )
        before = self.record_counts()

        result = self.decide()

        self.assertIsInstance(result, FirstMessageOperationCompleted)
        self.assertEqual(result.conversation.pk, self.conversation.pk)
        self.assertEqual(result.operation.pk, self.operation.pk)
        self.assertEqual(result.chat_turn.pk, self.chat_turn.pk)
        self.assertEqual(result.user_message.pk, self.user_message.pk)
        self.assertEqual(result.assistant_message.pk, assistant_message.pk)
        self.assertEqual(result.chat_turn.model_name, "gemini-test-model")
        self.assertEqual(result.chat_turn.input_tokens, 13)
        self.assertEqual(self.record_counts(), before)

    def test_failed_returns_persisted_turn_and_failure_metadata_without_writes(self):
        code = "AI_PROVIDER_TIMEOUT"
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            status=ChatTurn.Status.FAILED,
            completed_at=timezone.now(),
            error_code=code,
            error_message="The AI provider request timed out.",
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.FAILED,
            failure_code=code,
            failure_http_status=failure_http_status_for_code(code),
        )
        before = self.record_counts()

        result = self.decide()

        self.assertIsInstance(result, FirstMessageOperationFailed)
        self.assertEqual(result.operation.pk, self.operation.pk)
        self.assertEqual(result.operation.failure_code, code)
        self.assertEqual(result.operation.failure_http_status, 504)
        self.assertEqual(result.chat_turn.pk, self.chat_turn.pk)
        self.assertEqual(
            result.chat_turn.error_message,
            "The AI provider request timed out.",
        )
        self.assertEqual(self.record_counts(), before)

    def test_matching_deleted_operation_is_deleted_without_dereferencing_links(self):
        self.operation.conversation = None
        self.operation.chat_turn = None
        self.operation.status = FirstMessageOperation.Status.CONVERSATION_DELETED
        self.operation.save(
            update_fields=["conversation", "chat_turn", "status"],
        )

        result = self.decide()

        self.assertIsInstance(result, FirstMessageOperationDeleted)
        self.assertEqual(result.operation_id, self.operation.pk)

    def test_deleted_operation_with_mismatched_fingerprint_is_conflict(self):
        self.operation.conversation = None
        self.operation.chat_turn = None
        self.operation.status = FirstMessageOperation.Status.CONVERSATION_DELETED
        self.operation.save(
            update_fields=["conversation", "chat_turn", "status"],
        )

        result = self.decide(content="A different request.")

        self.assertIsInstance(result, FirstMessageOperationFingerprintConflict)

    def test_scrubbed_tombstone_is_expired_without_dereferencing_links(self):
        tombstone = self.create_operation(
            idempotency_key=uuid.uuid4(),
            conversation=None,
            chat_turn=None,
            status=FirstMessageOperation.Status.COMPLETED,
            request_fingerprint=None,
            tombstoned_at=timezone.now(),
        )
        self.idempotency_key = tombstone.idempotency_key
        before = self.record_counts()

        result = self.decide(content="Any request text.")

        self.assertIsInstance(result, FirstMessageOperationExpired)
        self.assertEqual(result.operation_id, tombstone.pk)
        self.assertEqual(self.record_counts(), before)

    def test_expired_terminal_live_row_precedes_fingerprint_and_link_checks(self):
        expired = self.create_operation(
            idempotency_key=uuid.uuid4(),
            status=FirstMessageOperation.Status.FAILED,
            conversation=None,
            chat_turn=None,
            failure_code="AI_PROVIDER_ERROR",
            failure_http_status=502,
            expires_at=timezone.now() - timedelta(seconds=1),
        )
        self.idempotency_key = expired.idempotency_key

        result = self.decide(content="A different request.")

        self.assertIsInstance(result, FirstMessageOperationExpired)
        self.assertEqual(result.operation_id, expired.pk)

    def test_active_operation_past_expiry_remains_active(self):
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            expires_at=timezone.now() - timedelta(seconds=1),
        )

        result = self.decide()

        self.assertIsInstance(result, FirstMessageOperationInProgress)
        self.assertEqual(result.status, FirstMessageOperation.Status.ACCEPTED)

    def test_fingerprint_mismatch_is_a_conflict_without_writes(self):
        before = self.record_counts()

        result = self.decide(content="A different request.")

        self.assertIsInstance(result, FirstMessageOperationFingerprintConflict)
        self.assertEqual(result.operation_id, self.operation.pk)
        self.assertEqual(self.record_counts(), before)

    def test_unsupported_stored_fingerprint_version_is_consistency_error(self):
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            fingerprint_version=2,
        )

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_missing_conversation_on_active_operation_is_not_inferred_as_deleted(self):
        self.conversation.delete()
        self.operation.refresh_from_db()

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

        self.operation.refresh_from_db()
        self.assertEqual(self.operation.status, FirstMessageOperation.Status.ACCEPTED)

    def test_missing_chat_turn_on_active_operation_is_inconsistent(self):
        self.operation.chat_turn = None
        self.operation.save(update_fields=["chat_turn"])

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_completed_operation_with_deleted_original_message_is_inconsistent(self):
        assistant_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.ASSISTANT,
            content="Persisted answer.",
        )
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            status=ChatTurn.Status.COMPLETED,
            assistant_message=assistant_message,
            completed_at=timezone.now(),
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.COMPLETED,
        )
        assistant_message.delete()
        self.operation.refresh_from_db()
        self.assertIsNone(self.operation.chat_turn_id)

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_mismatched_conversation_and_chat_turn_is_inconsistent(self):
        other_conversation = Conversation.objects.create(
            user=self.user,
            title="Other conversation",
        )
        other_message = Message.objects.create(
            conversation=other_conversation,
            role=Message.Role.USER,
            content="Another prompt.",
        )
        other_turn = self.create_turn(
            conversation=other_conversation,
            user_message=other_message,
        )
        self.operation.chat_turn = other_turn
        self.operation.save(update_fields=["chat_turn"])

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_operation_with_chat_turn_from_another_idempotency_key_is_inconsistent(
        self,
    ):
        self.chat_turn.idempotency_key = uuid.uuid4()
        self.chat_turn.save(update_fields=["idempotency_key"])

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_completed_operation_with_mismatched_message_conversation_is_inconsistent(
        self,
    ):
        other_conversation = Conversation.objects.create(
            user=self.user,
            title="Other conversation",
        )
        assistant_message = Message.objects.create(
            conversation=other_conversation,
            role=Message.Role.ASSISTANT,
            content="Mismatched answer.",
        )
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            status=ChatTurn.Status.COMPLETED,
            assistant_message=assistant_message,
            completed_at=timezone.now(),
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.COMPLETED,
        )

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_completed_operation_with_user_message_from_another_conversation_is_inconsistent(
        self,
    ):
        other_conversation = Conversation.objects.create(
            user=self.user,
            title="Other conversation",
        )
        other_user_message = Message.objects.create(
            conversation=other_conversation,
            role=Message.Role.USER,
            content="Mismatched original prompt.",
        )
        assistant_message = Message.objects.create(
            conversation=self.conversation,
            role=Message.Role.ASSISTANT,
            content="Persisted answer.",
        )
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            user_message=other_user_message,
            status=ChatTurn.Status.COMPLETED,
            assistant_message=assistant_message,
            completed_at=timezone.now(),
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.COMPLETED,
        )

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_accepted_operation_with_execution_claim_is_inconsistent(self):
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            execution_claim_id=uuid.uuid4(),
            execution_claimed_at=timezone.now(),
        )

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_failed_operation_metadata_mismatch_is_inconsistent(self):
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            status=ChatTurn.Status.FAILED,
            completed_at=timezone.now(),
            error_code="AI_PROVIDER_TIMEOUT",
            error_message="The AI provider request timed out.",
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.FAILED,
            failure_code="AI_PROVIDER_ERROR",
            failure_http_status=502,
        )

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_failed_operation_http_status_mismatch_is_inconsistent(self):
        ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
            status=ChatTurn.Status.FAILED,
            completed_at=timezone.now(),
            error_code="AI_PROVIDER_TIMEOUT",
            error_message="The AI provider request timed out.",
        )
        FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
            status=FirstMessageOperation.Status.FAILED,
            failure_code="AI_PROVIDER_TIMEOUT",
            failure_http_status=500,
        )

        with self.assertRaises(FirstMessageOperationConsistencyError):
            self.decide()

    def test_locked_reread_rejects_changed_user_key_version(self):
        from copy import copy

        stale_candidate = copy(self.operation)
        stale_candidate.user_key_version = 1

        FirstMessageOperation.objects.filter(
            pk=self.operation.pk,
        ).update(user_key_version=2)

        with patch(
            "apps.conversations.services.first_message_decision."
            "resolve_first_message_operation",
            return_value=stale_candidate,
        ):
            with self.assertRaises(FirstMessageOperationConsistencyError):
                self.decide()

        self.operation.refresh_from_db()
        self.assertEqual(self.operation.user_key_version, 2)


@override_settings(
    FIRST_MESSAGE_USER_KEY_VERSION=1,
    FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
)
class FirstMessageOperationDecisionTransactionTests(
    FirstMessageOperationDecisionFixtures,
    TransactionTestCase,
):
    def setUp(self):
        super().setUp()
        self.create_decision_records()

    @skipUnlessDBFeature("has_select_for_update")
    def test_decision_uses_fresh_persisted_state_after_initial_lookup(self):
        from apps.conversations.services import first_message_decision

        original_resolver = first_message_decision.resolve_first_message_operation
        claim_id = uuid.uuid4()
        claimed_at = timezone.now()

        def resolve_then_advance(**kwargs):
            stale_candidate = original_resolver(**kwargs)
            ChatTurn.objects.filter(pk=self.chat_turn.pk).update(
                execution_claim_id=claim_id,
                execution_claimed_at=claimed_at,
            )
            FirstMessageOperation.objects.filter(pk=self.operation.pk).update(
                status=FirstMessageOperation.Status.GENERATING,
            )
            return stale_candidate

        with patch.object(
            first_message_decision,
            "resolve_first_message_operation",
            side_effect=resolve_then_advance,
        ):
            result = self.decide()

        self.assertEqual(
            result.status,
            FirstMessageOperation.Status.GENERATING,
        )
        self.chat_turn.refresh_from_db()
        self.operation.refresh_from_db()
        self.assertEqual(self.chat_turn.execution_claim_id, claim_id)
        self.assertEqual(self.chat_turn.execution_claimed_at, claimed_at)
        self.assertEqual(
            self.operation.status,
            FirstMessageOperation.Status.GENERATING,
        )


@skipUnlessDBFeature("has_select_for_update")
@override_settings(
    FIRST_MESSAGE_USER_KEY_VERSION=1,
    FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
)
class FirstMessageOperationDecisionLockContentionTests(
    FirstMessageOperationDecisionFixtures,
    TransactionTestCase,
):
    reset_sequences = True

    def setUp(self):
        super().setUp()
        self.create_decision_records()

    def test_decision_waits_for_conversation_lock_and_reads_committed_state(self):
        if connection.vendor != "postgresql":
            self.skipTest(
                "This deterministic lock-contention test requires PostgreSQL."
            )

        import time
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event

        from django.db import close_old_connections, connections, transaction

        conversation_locked = Event()
        release_conversation_lock = Event()
        decision_started = Event()

        holder_backend_pid = {}
        decision_backend_pid = {}

        def hold_and_update_conversation():
            close_old_connections()
            try:
                with transaction.atomic():
                    with connections["default"].cursor() as cursor:
                        cursor.execute("SET lock_timeout = '15000ms'")
                        cursor.execute("SELECT pg_backend_pid()")
                        holder_backend_pid["pid"] = cursor.fetchone()[0]

                    Conversation.objects.select_for_update().get(
                        pk=self.conversation.pk,
                    )

                    claim_id = uuid.uuid4()
                    claimed_at = timezone.now()

                    ChatTurn.objects.filter(
                        pk=self.chat_turn.pk,
                    ).update(
                        execution_claim_id=claim_id,
                        execution_claimed_at=claimed_at,
                    )

                    FirstMessageOperation.objects.filter(
                        pk=self.operation.pk,
                    ).update(
                        status=FirstMessageOperation.Status.GENERATING,
                    )

                    conversation_locked.set()

                    if not release_conversation_lock.wait(timeout=15):
                        raise TimeoutError(
                            "The Conversation lock was not released."
                        )
            finally:
                close_old_connections()

        def run_decision():
            close_old_connections()
            try:
                with connections["default"].cursor() as cursor:
                    cursor.execute("SET lock_timeout = '15000ms'")
                    cursor.execute("SELECT pg_backend_pid()")
                    decision_backend_pid["pid"] = cursor.fetchone()[0]

                decision_started.set()

                return decide_first_message_operation(
                    user_id=self.user.pk,
                    idempotency_key=self.idempotency_key,
                    content=self.content,
                    custom_instructions=self.custom_instructions,
                )
            finally:
                close_old_connections()

        close_old_connections()

        executor = ThreadPoolExecutor(
            max_workers=2,
            thread_name_prefix="decision-lock",
        )

        try:
            holder_future = executor.submit(hold_and_update_conversation)

            if not conversation_locked.wait(timeout=10):
                raise TimeoutError(
                    "The holder transaction did not acquire the Conversation lock."
                )

            decision_future = executor.submit(run_decision)

            if not decision_started.wait(timeout=10):
                raise TimeoutError("The decision worker did not start.")

            observer = connections["default"]
            with observer.cursor() as cursor:
                cursor.execute("SELECT pg_backend_pid()")
                observer_pid = cursor.fetchone()[0]

                self.assertNotIn(
                    observer_pid,
                    (
                        holder_backend_pid["pid"],
                        decision_backend_pid["pid"],
                    ),
                )

                blockers = []
                deadline = time.monotonic() + 10

                while time.monotonic() < deadline:
                    cursor.execute(
                        "SELECT pg_blocking_pids(%s)",
                        [decision_backend_pid["pid"]],
                    )
                    blockers = cursor.fetchone()[0]

                    if holder_backend_pid["pid"] in blockers:
                        break

                    time.sleep(0.01)

            self.assertIn(
                holder_backend_pid["pid"],
                blockers,
                "The decision query did not block behind the Conversation lock.",
            )

            self.assertFalse(
                decision_future.done(),
                "The decision returned before the competing transaction released its lock.",
            )

            release_conversation_lock.set()
            holder_future.result(timeout=10)

            result = decision_future.result(timeout=10)

            self.assertIsInstance(result, FirstMessageOperationInProgress)
            self.assertEqual(
                result.status,
                FirstMessageOperation.Status.GENERATING,
            )
            self.assertEqual(
                result.operation_id,
                self.operation.pk,
            )
            self.assertEqual(
                result.conversation_id,
                self.conversation.pk,
            )

        finally:
            release_conversation_lock.set()
            executor.shutdown(wait=True, cancel_futures=True)
            close_old_connections()
