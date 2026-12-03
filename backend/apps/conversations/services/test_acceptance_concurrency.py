import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event, current_thread

from django.contrib.auth import get_user_model
from django.db import close_old_connections, connection, connections
from django.test import (
    TransactionTestCase,
    override_settings,
    skipUnlessDBFeature,
)

from apps.ai.config import GeminiConfig
from apps.ai.contracts import ConversationMessage
from apps.conversations.context.contracts import PreparedConversationContext
from apps.conversations.idempotency import (
    fingerprint_first_message_request,
    hash_message_content,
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

from .acceptance import accept_first_message, accept_generation
from .contracts import AcceptedFirstMessage, FirstMessageOperationInProgress, FirstMessageOperationNotFound
from .exceptions import ChatTurnAlreadyInProgress
from concurrent.futures import TimeoutError
from unittest.mock import patch

User = get_user_model()


@skipUnlessDBFeature("has_select_for_update")
class ConcurrentGenerationAcceptanceTests(TransactionTestCase):
    reset_sequences = True

    def setUp(self):
        self.user = User.objects.create_user(
            email="concurrent-acceptance@example.com",
            password="StrongTestPassword123!",
        )
        self.conversation = Conversation.objects.create(
            user=self.user,
            title="Concurrent acceptance",
        )

    def build_request(self, content):
        message = Message(
            conversation=self.conversation,
            role=Message.Role.USER,
            content=content,
        )

        prepared_context = PreparedConversationContext(
            current_message_id=message.id,
            messages=(ConversationMessage(role="user", content=content),),
            system_instruction=PLATFORM_SYSTEM_INSTRUCTION,
            platform_instruction_version=PLATFORM_INSTRUCTION_VERSION,
            platform_instruction_snapshot=PLATFORM_SYSTEM_INSTRUCTION,
            custom_instruction_snapshot=None,
            eligible_history_message_ids=(),
            selected_history_message_ids=(),
            input_tokens=20,
            max_input_tokens=32768,
        )

        return {
            "user": self.user,
            "conversation_id": self.conversation.id,
            "current_user_message": message,
            "idempotency_key": uuid.uuid4(),
            "request_hash": hash_message_content(content),
            "prepared_context": prepared_context,
            "generation_config": GeminiConfig(
                api_key="test-secret-api-key",
                model="gemini-test-model",
                thinking_level="LOW",
                max_output_tokens=4096,
                timeout_ms=30000,
            ),
        }

    def run_acceptance(self, barrier, request):
        close_old_connections()
        try:
            barrier.wait(timeout=10)

            try:
                result = accept_generation(**request)
                return ("accepted", result.chat_turn.id)
            except ChatTurnAlreadyInProgress:
                return ("rejected", None)
        finally:
            close_old_connections()

    def test_concurrent_different_requests_accept_only_one_turn(self):
        requests = [
            self.build_request("First concurrent request."),
            self.build_request("Second concurrent request."),
        ]
        barrier = Barrier(2)

        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [
                executor.submit(self.run_acceptance, barrier, request)
                for request in requests
            ]
            outcomes = [future.result(timeout=20) for future in futures]

        self.assertCountEqual(
            [outcome[0] for outcome in outcomes],
            ["accepted", "rejected"],
        )

        self.assertEqual(
            GenerationSubmission.objects.filter(user=self.user).count(),
            1,
        )
        self.assertEqual(
            Message.objects.filter(
                conversation=self.conversation,
                role=Message.Role.USER,
            ).count(),
            1,
        )
        self.assertEqual(
            ChatTurn.objects.filter(
                conversation=self.conversation,
            ).count(),
            1,
        )
        self.assertEqual(
            ChatTurn.objects.filter(
                conversation=self.conversation,
                status=ChatTurn.Status.IN_PROGRESS,
            ).count(),
            1,
        )


    def test_acceptance_waits_for_conversation_row_lock(self):
        lock_acquired = Event()
        release_lock = Event()
        acceptance_started = Event()

        request = self.build_request("Wait for the conversation lock.")

        def hold_conversation_lock():
            close_old_connections()
            try:
                from django.db import transaction

                with transaction.atomic():
                    Conversation.objects.select_for_update().get(pk=self.conversation.id)
                    lock_acquired.set()

                    if not release_lock.wait(timeout=10):
                        raise TimeoutError("Lock release was not signaled.")
            finally:
                close_old_connections()

        def attempt_acceptance():
            close_old_connections()
            try:
                acceptance_started.set()
                result = accept_generation(**request)
                return result
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as executor:
            lock_future = executor.submit(hold_conversation_lock)

            try:
                self.assertTrue(lock_acquired.wait(timeout=5))

                acceptance_future = executor.submit(attempt_acceptance)

                try:
                    self.assertTrue(acceptance_started.wait(timeout=5))

                    # Acceptance must remain blocked while the first
                    # transaction owns the Conversation row lock.
                    with self.assertRaises(TimeoutError):
                        acceptance_future.result(timeout=0.3)

                finally:
                    release_lock.set()

                lock_future.result(timeout=5)
                result = acceptance_future.result(timeout=5)

            finally:
                release_lock.set()

        self.assertEqual(
            ChatTurn.objects.filter(conversation=self.conversation).count(),
            1,
        )
        self.assertEqual(
            GenerationSubmission.objects.filter(user=self.user).count(),
            1,
        )
        self.assertEqual(result.chat_turn.status, ChatTurn.Status.IN_PROGRESS)



@skipUnlessDBFeature("has_select_for_update")
class ConcurrentFirstMessageAcceptanceTests(TransactionTestCase):
    reset_sequences = True

    def setUp(self):
        self.user = User.objects.create_user(
            email="concurrent-first-message@example.com",
            password="StrongTestPassword123!",
        )

    def build_request(self, content, idempotency_key):
        message_id = uuid.uuid4()
        prepared_context = PreparedConversationContext(
            current_message_id=message_id,
            messages=(ConversationMessage(role="user", content=content),),
            system_instruction=PLATFORM_SYSTEM_INSTRUCTION,
            platform_instruction_version=PLATFORM_INSTRUCTION_VERSION,
            platform_instruction_snapshot=PLATFORM_SYSTEM_INSTRUCTION,
            custom_instruction_snapshot=None,
            eligible_history_message_ids=(),
            selected_history_message_ids=(),
            input_tokens=20,
            max_input_tokens=32768,
        )

        return {
            "user": self.user,
            "content": content,
            "custom_instructions": None,
            "idempotency_key": idempotency_key,
            "request_fingerprint": fingerprint_first_message_request(content),
            "prepared_context": prepared_context,
            "generation_config": GeminiConfig(
                api_key="test-secret-api-key",
                model="gemini-test-model",
                thinking_level="LOW",
                max_output_tokens=4096,
                timeout_ms=30000,
            ),
        }

    @override_settings(
        CHAT_GENERATION_RATE_LIMIT=1,
        CHAT_GENERATION_RATE_WINDOW_SECONDS=60,
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_concurrent_same_key_recovers_at_quota_boundary(self):
        if connection.vendor != "postgresql":
            self.skipTest("This deterministic row-lock race requires PostgreSQL.")

        from apps.conversations.services.first_message_decision import (
            decide_first_message_operation as real_decide,
        )

        key = uuid.uuid4()
        content = "Explain the same PostgreSQL transaction."
        requests = {
            "winner": self.build_request(content, key),
            "loser": self.build_request(content, key),
        }

        lookup_barrier = Barrier(2)
        lookup_count_lock = __import__("threading").Lock()
        decision_calls = {"winner": 0, "loser": 0}

        both_initial_lookups_complete = Event()
        allow_loser = Event()
        winner_fmo_inserted = Event()
        release_winner_commit = Event()
        winner_committed = Event()
        loser_waiting_for_user_lock = Event()
        loser_lock_acquired = Event()

        winner_backend_pid = {}
        loser_backend_pid = {}

        close_old_connections()

        from django.db.models.query import QuerySet

        def synchronized_decision(*, user_id, idempotency_key, content,
                                  custom_instructions=None):
            role = current_thread().name

            result = real_decide(
                user_id=user_id,
                idempotency_key=idempotency_key,
                content=content,
                custom_instructions=custom_instructions,
            )

            with lookup_count_lock:
                decision_calls[role] += 1
                call_number = decision_calls[role]

                if (
                    decision_calls["winner"] == 1
                    and decision_calls["loser"] == 1
                ):
                    both_initial_lookups_complete.set()

            if call_number == 1:
                if not isinstance(result, FirstMessageOperationNotFound):
                    raise AssertionError(
                        "Both initial decision lookups must return NotFound."
                    )

                lookup_barrier.wait(timeout=10)

                if role == "loser":
                    if not allow_loser.wait(timeout=10):
                        raise TimeoutError(
                            "Loser was not released after winner insertion."
                        )

            return result

        def role_prepared_context(*args, **kwargs):
            return requests[current_thread().name]["prepared_context"]

        real_get = QuerySet.get

        def observed_get(queryset, *args, **kwargs):
            role = current_thread().name

            if queryset.model is User:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    backend_pid = cursor.fetchone()[0]

                if role == "winner":
                    winner_backend_pid[role] = backend_pid
                elif role == "loser":
                    loser_backend_pid[role] = backend_pid
                    loser_waiting_for_user_lock.set()

                result = real_get(queryset, *args, **kwargs)

                if role == "loser":
                    loser_lock_acquired.set()

                return result

            return real_get(queryset, *args, **kwargs)

        real_fmo_create = FirstMessageOperation.objects.create

        def observed_fmo_create(*args, **kwargs):
            role = current_thread().name
            operation = real_fmo_create(*args, **kwargs)

            if role == "winner":
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    winner_backend_pid[role] = cursor.fetchone()[0]

                winner_fmo_inserted.set()

                if not release_winner_commit.wait(timeout=10):
                    raise TimeoutError("Winner commit was not released.")

            return operation

        def run_acceptance(role):
            close_old_connections()
            current_thread().name = role

            with connection.cursor() as cursor:
                cursor.execute("SET statement_timeout = '30000ms'")
                cursor.execute("SET lock_timeout = '15000ms'")

            try:
                from apps.conversations.services.orchestration import (
                    prepare_and_accept_first_message,
                )

                result = prepare_and_accept_first_message(
                    user=self.user,
                    content=content,
                    custom_instructions=None,
                    idempotency_key=key,
                )

                if role == "winner":
                    winner_committed.set()

                if isinstance(result, AcceptedFirstMessage):
                    return ("accepted", result.operation.id)

                if isinstance(result, FirstMessageOperationInProgress):
                    return (
                        "in_progress",
                        result.operation_id,
                        result.status,
                        result.conversation_id,
                    )

                raise AssertionError(
                    f"Unexpected first-message result: {type(result).__name__}"
                )
            finally:
                close_old_connections()

        executor = ThreadPoolExecutor(
            max_workers=2,
            thread_name_prefix="fmo-race",
        )

        try:
            with (
                patch(
                    "apps.conversations.services.orchestration."
                    "decide_first_message_operation",
                    side_effect=synchronized_decision,
                ),
                patch(
                    "apps.conversations.services.orchestration."
                    "get_gemini_config",
                    side_effect=lambda: requests[
                        current_thread().name
                    ]["generation_config"],
                ),
                patch(
                    "apps.conversations.services.orchestration."
                    "prepare_conversation_context",
                    side_effect=role_prepared_context,
                ),
                patch(
                    "apps.conversations.services.acceptance."
                    "FirstMessageOperation.objects.create",
                    side_effect=observed_fmo_create,
                ),
                patch(
                    "django.db.models.query.QuerySet.get",
                    new=observed_get,
                ),
            ):
                futures = {
                    "winner": executor.submit(run_acceptance, "winner"),
                    "loser": executor.submit(run_acceptance, "loser"),
                }

                if not both_initial_lookups_complete.wait(timeout=10):
                    raise TimeoutError(
                        "Both initial decision lookups did not complete."
                    )

                with lookup_count_lock:
                    self.assertEqual(
                        decision_calls,
                        {"winner": 1, "loser": 1},
                    )

                if not winner_fmo_inserted.wait(timeout=10):
                    raise TimeoutError("Winner did not reach FMO insertion.")

                allow_loser.set()

                if not loser_waiting_for_user_lock.wait(timeout=10):
                    raise TimeoutError(
                        "Loser did not reach the User row lock."
                    )

                self.assertFalse(loser_lock_acquired.is_set())

                close_old_connections()
                observer_connection = connections["default"]

                with observer_connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    observer_pid = cursor.fetchone()[0]

                    self.assertNotIn(
                        observer_pid,
                        (
                            winner_backend_pid["winner"],
                            loser_backend_pid["loser"],
                        ),
                    )

                    blockers = []
                    blocker_deadline = time.monotonic() + 10

                    while time.monotonic() < blocker_deadline:
                        cursor.execute(
                            "SELECT pg_blocking_pids(%s)",
                            [loser_backend_pid["loser"]],
                        )
                        blockers = cursor.fetchone()[0]

                        if winner_backend_pid["winner"] in blockers:
                            break

                        remaining = blocker_deadline - time.monotonic()
                        if remaining <= 0:
                            break

                        time.sleep(min(0.01, remaining))

                self.assertIn(winner_backend_pid["winner"], blockers)

                release_winner_commit.set()

                if not winner_committed.wait(timeout=10):
                    raise TimeoutError("Winner transaction did not commit.")

                outcomes = {
                    role: future.result(timeout=20)
                    for role, future in futures.items()
                }

                self.assertTrue(loser_lock_acquired.is_set())

                with lookup_count_lock:
                    self.assertEqual(
                        decision_calls,
                        {"winner": 1, "loser": 2},
                    )

                winning_outcome = outcomes["winner"]
                losing_outcome = outcomes["loser"]

                self.assertEqual(winning_outcome[0], "accepted")
                self.assertEqual(losing_outcome[0], "in_progress")

                self.assertEqual(winning_outcome[1], losing_outcome[1])
                self.assertEqual(losing_outcome[2], "ACCEPTED")

                operation = FirstMessageOperation.objects.get(
                    id=winning_outcome[1]
                )
                self.assertEqual(
                    str(operation.conversation_id),
                    str(losing_outcome[3]),
                )

                self.assertEqual(
                    Conversation.objects.filter(user=self.user).count(),
                    1,
                )
                self.assertEqual(
                    GenerationSubmission.objects.filter(user=self.user).count(),
                    1,
                )
                self.assertEqual(
                    Message.objects.filter(
                        conversation__user=self.user,
                        role=Message.Role.USER,
                    ).count(),
                    1,
                )
                self.assertEqual(
                    ChatTurn.objects.filter(
                        conversation__user=self.user
                    ).count(),
                    1,
                )
                self.assertEqual(
                    FirstMessageOperation.objects.filter(conversation__user=self.user).count(),
                    1,
                )
        finally:
            allow_loser.set()
            release_winner_commit.set()
            executor.shutdown(wait=True, cancel_futures=True)
            close_old_connections()
