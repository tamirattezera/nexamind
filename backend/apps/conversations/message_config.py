from dataclasses import dataclass

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from rest_framework import serializers


@dataclass(frozen=True, slots=True)
class ConversationMessageConfig:
    max_message_length: int
    max_custom_instructions_length: int


def get_conversation_message_config() -> ConversationMessageConfig:
    max_message_length = settings.CHAT_MAX_MESSAGE_LENGTH
    max_custom_instructions_length = (
        settings.CHAT_MAX_CUSTOM_INSTRUCTIONS_LENGTH
    )

    if max_message_length <= 0:
        raise ImproperlyConfigured(
            "CHAT_MAX_MESSAGE_LENGTH must be greater than zero."
        )

    if max_custom_instructions_length <= 0:
        raise ImproperlyConfigured(
            "CHAT_MAX_CUSTOM_INSTRUCTIONS_LENGTH must be greater than zero."
        )

    return ConversationMessageConfig(
        max_message_length=max_message_length,
        max_custom_instructions_length=max_custom_instructions_length,
    )


def validate_custom_instructions(value):
    """Enforce the shared custom-instructions character limit."""
    if value is None:
        return None

    config = get_conversation_message_config()

    if len(value) > config.max_custom_instructions_length:
        raise serializers.ValidationError(
            "Ensure this field has no more than "
            f"{config.max_custom_instructions_length} characters."
        )

    return value
