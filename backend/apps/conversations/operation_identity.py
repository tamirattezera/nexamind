"""Versioned pseudonymous identity for first-message operations.

Deployment rotation rule:

* All old application writers must be drained before changing
  ``FIRST_MESSAGE_USER_KEY_VERSION`` to a new value.
* Historical keyring entries must remain configured for the entire lifetime
  of their operations and any indefinite tombstones.
* Historical lookup is for replay and tombstone resolution only; it does not
  make overlapping deployments safe. Safe overlap requires writer drainage
  before activation.
* Keyring entries must not be removed or automatically deleted during rotation.
"""

import hashlib
import hmac
import uuid

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db.models import Q


class FirstMessageOperationIdentityConflict(RuntimeError):
    """Raised when multiple operation rows match one user and idem-key."""


class RetainedUserKey:
    """One retained key-version candidate for operation lookup."""

    def __init__(self, *, version: int, user_key: str) -> None:
        self.version = version
        self.user_key = user_key


def _validate_keyring(keyring) -> dict[str, str]:
    if not isinstance(keyring, dict) or not keyring:
        raise ImproperlyConfigured(
            "Dedicated first-message user-key secrets are not configured."
        )

    validated = {}
    for raw_version, secret in keyring.items():
        if (
            not isinstance(raw_version, str)
            or not raw_version.isascii()
            or not raw_version.isdigit()
            or raw_version != str(int(raw_version))
        ):
            raise ImproperlyConfigured(
                "First-message user-key keyring versions must be canonical "
                "positive integer strings."
            )

        version = int(raw_version)
        if not 1 <= version <= 32767:
            raise ImproperlyConfigured(
                "First-message user-key versions must be positive small integers."
            )
        if not isinstance(secret, str) or len(secret.encode("utf-8")) < 32:
            raise ImproperlyConfigured(
                "First-message user-key secrets must contain at least 32 bytes."
            )

        validated[raw_version] = secret

    return validated


def derive_user_key(
    user_id: int | str | uuid.UUID,
    *,
    version: int | None = None,
) -> str:
    """Derive a user pseudonym without persisting or logging the internal ID."""
    if isinstance(user_id, bool) or not isinstance(user_id, (int, str, uuid.UUID)):
        raise TypeError("User ID must be an integer, string, or UUID.")

    identity = str(user_id)
    if not identity or identity.strip() != identity:
        raise ValueError("User ID must have a stable non-empty representation.")

    if version is None:
        version = settings.FIRST_MESSAGE_USER_KEY_VERSION
    if type(version) is not int or not 1 <= version <= 32767:
        raise ValueError("User-key version must be a positive small integer.")

    keyring = _validate_keyring(settings.FIRST_MESSAGE_USER_KEY_SECRETS)
    secret = keyring.get(str(version))
    if secret is None:
        raise ImproperlyConfigured(
            f"No dedicated first-message user-key secret is configured for "
            f"version {version}."
        )

    secret_bytes = secret.encode("utf-8")
    message = (
        f"nexamind:first-message:user-key:v{version}\0{identity}"
    ).encode("utf-8")
    return hmac.new(secret_bytes, message, hashlib.sha256).hexdigest()


def derive_retained_user_keys(
    user_id: int | str | uuid.UUID,
) -> tuple[RetainedUserKey, ...]:
    """Derive lookup candidates for every retained HMAC key version."""
    keyring = _validate_keyring(settings.FIRST_MESSAGE_USER_KEY_SECRETS)

    active_version = settings.FIRST_MESSAGE_USER_KEY_VERSION
    if type(active_version) is not int or not 1 <= active_version <= 32767:
        raise ImproperlyConfigured(
            "The active first-message user-key version must be a positive "
            "small integer."
        )
    if str(active_version) not in keyring:
        raise ImproperlyConfigured(
            f"No dedicated first-message user-key secret is configured for "
            f"the active version {active_version}."
        )

    candidates = []
    for raw_version in sorted(keyring, key=int):
        version = int(raw_version)
        candidates.append(
            RetainedUserKey(
                version=version,
                user_key=derive_user_key(user_id, version=version),
            )
        )
    return tuple(candidates)


def resolve_first_message_operation(
    *,
    user_id: int | str | uuid.UUID,
    idempotency_key: uuid.UUID,
):
    """Resolve an operation across every retained key version without writes."""
    if not isinstance(idempotency_key, uuid.UUID):
        raise ValueError("Idempotency key must be a parsed UUID.")
    if idempotency_key.version != 4:
        raise ValueError("Idempotency key must be UUID v4.")

    candidates = derive_retained_user_keys(user_id)

    from .models import FirstMessageOperation

    identity_filters = [
        Q(
            user_key=candidate.user_key,
            user_key_version=candidate.version,
        )
        for candidate in candidates
    ]

    identity_filter = identity_filters[0]
    for candidate_filter in identity_filters[1:]:
        identity_filter |= candidate_filter

    matches = list(
        FirstMessageOperation.objects.filter(
            idempotency_key=idempotency_key,
        )
        .filter(identity_filter)
        .order_by("id")
    )

    if not matches:
        return None
    if len(matches) != 1:
        raise FirstMessageOperationIdentityConflict(
            "Multiple first-message operations unexpectedly match the same "
            "user and idempotency key across retained key versions."
        )
    return matches[0]
