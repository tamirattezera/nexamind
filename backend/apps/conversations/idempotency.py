"""Utilities for idempotent message-generation requests."""

import hashlib
import json
import unicodedata
import uuid

from django.core.exceptions import ValidationError

from .context.instructions import normalize_custom_instruction


FIRST_MESSAGE_FINGERPRINT_VERSION = 1


def parse_idempotency_key(value: str) -> uuid.UUID:
    """Parse a UUID v4 idempotency key."""
    if not isinstance(value, str):
        raise ValueError("Idempotency key must be a UUID v4 string.")

    try:
        key = uuid.UUID(value)
    except ValueError:
        raise ValueError("Idempotency key must be a valid UUID v4.") from None

    if key.version != 4 or str(key) != value.lower():
        raise ValueError("Idempotency key must be a canonical UUID v4.")

    return key


def validate_uuid4_idempotency_key(value: uuid.UUID) -> None:
    if not isinstance(value, uuid.UUID) or value.version != 4:
        raise ValidationError(
            "Idempotency key must be a UUID v4.",
            code="invalid",
        )


def hash_message_content(content: str) -> str:
    """Return the SHA-256 hex digest of normalized message content."""
    if not isinstance(content, str):
        raise TypeError("Message content must be a string.")

    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def fingerprint_first_message_request(
    content: str,
    custom_instructions: str | None = None,
    *,
    version: int = FIRST_MESSAGE_FINGERPRINT_VERSION,
) -> str:
    """Return a versioned digest without changing the submitted text."""
    if not isinstance(content, str):
        raise TypeError("Message content must be a string.")
    if custom_instructions is not None and not isinstance(
        custom_instructions,
        str,
    ):
        raise TypeError("Custom instructions must be a string or None.")
    if type(version) is not int or version != FIRST_MESSAGE_FINGERPRINT_VERSION:
        raise ValueError(f"Unsupported first-message fingerprint version: {version}.")

    normalized_content = unicodedata.normalize("NFC", content.strip())
    if not normalized_content:
        raise ValueError("Message content must not be blank.")

    normalized_instructions = normalize_custom_instruction(custom_instructions)
    if normalized_instructions is not None:
        normalized_instructions = unicodedata.normalize(
            "NFC",
            normalized_instructions,
        )

    canonical_request = {
        "custom_instructions": normalized_instructions,
        "prompt": normalized_content,
        "version": version,
    }
    serialized_request = json.dumps(
        canonical_request,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")

    return hashlib.sha256(serialized_request).hexdigest()
