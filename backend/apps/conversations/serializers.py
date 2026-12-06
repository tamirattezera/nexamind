from rest_framework import serializers

from .models import Conversation, Message
from .message_config import (
    get_conversation_message_config,
    validate_custom_instructions,
)


class ConversationSerializer(serializers.ModelSerializer):
    """Serializer for conversation resources."""

    def validate_custom_instructions(self, value):
        return validate_custom_instructions(value)

    def update(self, instance, validated_data):
        metadata_fields = {"is_pinned", "is_archived"}

        if validated_data and set(validated_data).issubset(metadata_fields):
            for field, value in validated_data.items():
                setattr(instance, field, value)

            instance.save(update_fields=list(validated_data))
            return instance

        return super().update(instance, validated_data)

    class Meta:
        model = Conversation
        fields = [
            "id",
            "user",
            "title",
            "custom_instructions",
            "is_pinned",
            "is_archived",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "user",
            "created_at",
            "updated_at",
        ]


class MessageSerializer(serializers.ModelSerializer):
    """Read-only serializer for conversation messages."""

    class Meta:
        model = Message
        fields = [
            "id",
            "role",
            "content",
            "created_at",
        ]
        read_only_fields = fields


class SendMessageSerializer(serializers.Serializer):
    """Validate user-submitted conversation messages."""

    content = serializers.CharField(trim_whitespace=True)

    def validate_custom_instructions(self, value):
        return validate_custom_instructions(value)

    def validate_content(self, value):
        config = get_conversation_message_config()

        if len(value) > config.max_message_length:
            raise serializers.ValidationError(
                f"Ensure this field has no more than "
                f"{config.max_message_length} characters."
            )

        return value


class FirstMessageSerializer(SendMessageSerializer):
    """Validate the initial message and optional conversation instructions."""

    custom_instructions = serializers.CharField(
        required=False,
        allow_null=True,
        allow_blank=True,
        trim_whitespace=False,
    )
