import hashlib
import uuid

from django.test import SimpleTestCase

from .idempotency import (
    FIRST_MESSAGE_FINGERPRINT_VERSION,
    fingerprint_first_message_request,
    hash_message_content,
    parse_idempotency_key,
)


class ParseIdempotencyKeyTests(SimpleTestCase):
    def test_accepts_valid_uuid_v4(self):
        expected = uuid.uuid4()

        result = parse_idempotency_key(str(expected))

        self.assertEqual(result, expected)
        self.assertEqual(result.version, 4)

    def test_accepts_uppercase_uuid_v4(self):
        expected = uuid.uuid4()

        result = parse_idempotency_key(str(expected).upper())

        self.assertEqual(result, expected)

    def test_rejects_invalid_uuid(self):
        with self.assertRaises(ValueError):
            parse_idempotency_key("not-a-uuid")

    def test_rejects_uuid_version_other_than_four(self):
        key = uuid.uuid1()

        with self.assertRaises(ValueError):
            parse_idempotency_key(str(key))

    def test_rejects_noncanonical_uuid_representation(self):
        key = uuid.uuid4()

        with self.assertRaises(ValueError):
            parse_idempotency_key(key.hex)

    def test_rejects_non_string_value(self):
        with self.assertRaises(ValueError):
            parse_idempotency_key(None)


class HashMessageContentTests(SimpleTestCase):
    def test_returns_sha256_hex_digest(self):
        content = "Hello NexaMind"
        expected = hashlib.sha256(content.encode("utf-8")).hexdigest()

        result = hash_message_content(content)

        self.assertEqual(result, expected)
        self.assertEqual(len(result), 64)

    def test_same_content_produces_same_hash(self):
        first = hash_message_content("Hello NexaMind")
        second = hash_message_content("Hello NexaMind")

        self.assertEqual(first, second)

    def test_different_content_produces_different_hash(self):
        first = hash_message_content("Hello NexaMind")
        second = hash_message_content("Hello NexaMind!")

        self.assertNotEqual(first, second)

    def test_hashes_exact_input_without_normalizing_it(self):
        normalized = hash_message_content("Hello NexaMind")
        whitespace_changed = hash_message_content(" Hello NexaMind ")

        self.assertNotEqual(normalized, whitespace_changed)

    def test_rejects_non_string_content(self):
        with self.assertRaises(TypeError):
            hash_message_content(None)


class FirstMessageFingerprintTests(SimpleTestCase):
    def test_has_a_stable_canonical_test_vector(self):
        self.assertEqual(
            fingerprint_first_message_request(
                "  Hello, NexaMind!  ",
                "Use concise answers.",
            ),
            "f5848b4277c1a97f0c60585c6581d49712f5e45eb1ed0bd403f2577c2d7a4b5d",
        )

    def test_normalizes_unicode_to_nfc(self):
        composed = fingerprint_first_message_request("Café")
        decomposed = fingerprint_first_message_request("Cafe\u0301")

        self.assertEqual(composed, decomposed)

    def test_trims_prompt_whitespace_without_collapsing_internal_spacing(self):
        trimmed = fingerprint_first_message_request("  first  second  ")
        no_outer_whitespace = fingerprint_first_message_request("first  second")
        collapsed_internal_whitespace = fingerprint_first_message_request(
            "first second"
        )

        self.assertEqual(trimmed, no_outer_whitespace)
        self.assertNotEqual(trimmed, collapsed_internal_whitespace)

    def test_uses_existing_blank_custom_instruction_semantics(self):
        omitted = fingerprint_first_message_request("Prompt")
        empty = fingerprint_first_message_request("Prompt", "")
        whitespace_only = fingerprint_first_message_request("Prompt", " \t\n")

        self.assertEqual(omitted, empty)
        self.assertEqual(omitted, whitespace_only)

    def test_includes_custom_instructions_in_the_fingerprint(self):
        without_instructions = fingerprint_first_message_request("Prompt")
        with_instructions = fingerprint_first_message_request(
            "Prompt",
            "Answer in French.",
        )

        self.assertNotEqual(without_instructions, with_instructions)

    def test_normalizes_instruction_unicode_without_trimming_nonblank_text(self):
        composed = fingerprint_first_message_request("Prompt", "Café ")
        decomposed = fingerprint_first_message_request("Prompt", "Cafe\u0301 ")
        trimmed_instruction = fingerprint_first_message_request("Prompt", "Café")

        self.assertEqual(composed, decomposed)
        self.assertNotEqual(composed, trimmed_instruction)

    def test_different_requests_produce_different_fingerprints(self):
        first = fingerprint_first_message_request("First prompt")
        second = fingerprint_first_message_request("Second prompt")

        self.assertNotEqual(first, second)

    def test_rejects_blank_prompt_and_unsupported_version(self):
        with self.assertRaises(ValueError):
            fingerprint_first_message_request(" \n ")

        with self.assertRaises(ValueError):
            fingerprint_first_message_request("Prompt", version=2)

    def test_exposes_the_fingerprint_version(self):
        self.assertEqual(FIRST_MESSAGE_FINGERPRINT_VERSION, 1)
