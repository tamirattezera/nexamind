import uuid

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, TestCase, override_settings

from .models import FirstMessageOperation
from .operation_identity import (
    FirstMessageOperationIdentityConflict,
    derive_retained_user_keys,
    derive_user_key,
    resolve_first_message_operation,
)


class DeriveUserKeyTests(SimpleTestCase):
    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_is_deterministic_for_same_user_and_version(self):
        first = derive_user_key(123, version=1)
        second = derive_user_key(123, version=1)

        self.assertEqual(first, second)
        self.assertEqual(len(first), 64)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_separates_users(self):
        first = derive_user_key(123)
        second = derive_user_key(124)

        self.assertNotEqual(first, second)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=2,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_uses_the_secret_for_the_requested_historical_version(self):
        v1 = derive_user_key(123, version=1)
        v2 = derive_user_key(123)

        self.assertNotEqual(v1, v2)
        self.assertEqual(v2, derive_user_key(123, version=2))

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={},
    )
    def test_fails_explicitly_when_a_dedicated_secret_is_missing(self):
        with self.assertRaises(ImproperlyConfigured):
            derive_user_key(123)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "too-short"},
    )
    def test_rejects_a_secret_shorter_than_32_bytes(self):
        with self.assertRaises(ImproperlyConfigured):
            derive_user_key(123)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_rejects_unstable_or_invalid_user_identifiers(self):
        with self.assertRaises(TypeError):
            derive_user_key(None)

        with self.assertRaises(ValueError):
            derive_user_key(" 123 ")

        with self.assertRaises(ValueError):
            derive_user_key(123, version=0)


@override_settings(
    FIRST_MESSAGE_USER_KEY_VERSION=1,
    FIRST_MESSAGE_USER_KEY_SECRETS={
        "1": "a" * 32,
        "2": "b" * 32,
    },
)
class RetainedUserKeyTests(SimpleTestCase):
    def test_derives_one_candidate_for_every_retained_key_version(self):
        candidates = derive_retained_user_keys(123)

        self.assertEqual([candidate.version for candidate in candidates], [1, 2])
        self.assertEqual(
            [candidate.user_key for candidate in candidates],
            [
                derive_user_key(123, version=1),
                derive_user_key(123, version=2),
            ],
        )

    def test_historical_keys_remain_usable_when_active_key_changes(self):
        historical = derive_user_key(123, version=1)

        with override_settings(
            FIRST_MESSAGE_USER_KEY_VERSION=2,
            FIRST_MESSAGE_USER_KEY_SECRETS={
                "1": "a" * 32,
                "2": "b" * 32,
            },
        ):
            candidates = derive_retained_user_keys(123)

        self.assertIn(historical, [candidate.user_key for candidate in candidates])

    def test_missing_active_key_fails_closed(self):
        with override_settings(
            FIRST_MESSAGE_USER_KEY_VERSION=3,
            FIRST_MESSAGE_USER_KEY_SECRETS={
                "1": "a" * 32,
                "2": "b" * 32,
            },
        ):
            with self.assertRaises(ImproperlyConfigured):
                derive_retained_user_keys(123)

    def test_invalid_retained_key_material_fails_closed(self):
        invalid_keyrings = (
            {},
            {"1": "too-short"},
            {1: "a" * 32},
            {"01": "a" * 32},
            {"1": "a" * 32, "2": "too-short"},
        )

        for keyring in invalid_keyrings:
            with self.subTest(keyring=keyring):
                with override_settings(
                    FIRST_MESSAGE_USER_KEY_VERSION=1,
                    FIRST_MESSAGE_USER_KEY_SECRETS=keyring,
                ):
                    with self.assertRaises(ImproperlyConfigured):
                        derive_retained_user_keys(123)


class ResolveFirstMessageOperationTests(TestCase):
    idempotency_key = uuid.uuid4()

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_active_version_lookup_resolves_operation(self):
        candidate = derive_user_key(123, version=1)
        operation = FirstMessageOperation.objects.create(
            user_key=candidate,
            user_key_version=1,
            idempotency_key=self.idempotency_key,
            request_fingerprint="b" * 64,
            fingerprint_version=1,
        )

        resolved = resolve_first_message_operation(
            user_id=123,
            idempotency_key=self.idempotency_key,
        )

        self.assertEqual(resolved, operation)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=2,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_historical_version_lookup_resolves_operation_after_rotation(self):
        key = uuid.uuid4()
        candidate = derive_user_key(123, version=1)
        operation = FirstMessageOperation.objects.create(
            user_key=candidate,
            user_key_version=1,
            idempotency_key=key,
            request_fingerprint="c" * 64,
            fingerprint_version=1,
        )

        resolved = resolve_first_message_operation(
            user_id=123,
            idempotency_key=key,
        )

        self.assertEqual(resolved, operation)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=2,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_same_user_and_key_resolves_across_retained_versions(self):
        key = uuid.uuid4()

        operation = FirstMessageOperation.objects.create(
            user_key=derive_user_key(123, version=1),
            user_key_version=1,
            idempotency_key=key,
            request_fingerprint="d" * 64,
            fingerprint_version=1,
        )

        for active_version in (1, 2):
            with self.subTest(active_version=active_version):
                with override_settings(
                    FIRST_MESSAGE_USER_KEY_VERSION=active_version,
                    FIRST_MESSAGE_USER_KEY_SECRETS={
                        "1": "a" * 32,
                        "2": "b" * 32,
                    },
                ):
                    resolved = resolve_first_message_operation(
                        user_id=123,
                        idempotency_key=key,
                    )

                self.assertEqual(resolved, operation)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_different_users_remain_isolated(self):
        key = uuid.uuid4()
        FirstMessageOperation.objects.create(
            user_key=derive_user_key(123, version=1),
            user_key_version=1,
            idempotency_key=key,
            request_fingerprint="e" * 64,
            fingerprint_version=1,
        )

        resolved = resolve_first_message_operation(
            user_id=124,
            idempotency_key=key,
        )

        self.assertIsNone(resolved)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_no_matching_operation_returns_none(self):
        resolved = resolve_first_message_operation(
            user_id=123,
            idempotency_key=uuid.uuid4(),
        )

        self.assertIsNone(resolved)

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=2,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_multiple_matches_across_versions_raise_consistency_error(self):
        key = uuid.uuid4()
        for version in (1, 2):
            FirstMessageOperation.objects.create(
                user_key=derive_user_key(123, version=version),
                user_key_version=version,
                idempotency_key=key,
                request_fingerprint=(
                    "f" * 64 if version == 1 else "1" * 64
                ),
                fingerprint_version=1,
            )

        with self.assertRaises(FirstMessageOperationIdentityConflict):
            resolve_first_message_operation(
                user_id=123,
                idempotency_key=key,
            )

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=1,
        FIRST_MESSAGE_USER_KEY_SECRETS={"1": "a" * 32},
    )
    def test_resolver_performs_no_writes(self):
        before_count = FirstMessageOperation.objects.count()

        resolved = resolve_first_message_operation(
            user_id=123,
            idempotency_key=uuid.uuid4(),
        )

        self.assertIsNone(resolved)
        self.assertEqual(
            FirstMessageOperation.objects.count(),
            before_count,
        )

    @override_settings(
        FIRST_MESSAGE_USER_KEY_VERSION=2,
        FIRST_MESSAGE_USER_KEY_SECRETS={
            "1": "a" * 32,
            "2": "b" * 32,
        },
    )
    def test_rejects_operation_with_mismatched_stored_key_version(self):
        key = uuid.uuid4()

        FirstMessageOperation.objects.create(
            user_key=derive_user_key(123, version=1),
            user_key_version=2,
            idempotency_key=key,
            request_fingerprint="a" * 64,
            fingerprint_version=1,
        )

        resolved = resolve_first_message_operation(
            user_id=123,
            idempotency_key=key,
        )

        self.assertIsNone(resolved)
