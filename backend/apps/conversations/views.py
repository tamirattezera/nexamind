from django.core.exceptions import ImproperlyConfigured
from django.db import transaction
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed, NotAuthenticated
from rest_framework.generics import (
    GenericAPIView,
    ListAPIView,
    ListCreateAPIView,
    RetrieveUpdateDestroyAPIView,
)
from rest_framework.response import Response

from apps.conversations.context.exceptions import (
    ContextChanged,
    ContextLimitExceeded,
    ContextUnavailable,
)
from apps.conversations.idempotency import (
    hash_message_content,
    parse_idempotency_key,
)
from apps.conversations.services import execution_service, orchestration
from apps.conversations.services.contracts import (
    AcceptedFirstMessage,
    AcceptedGeneration,
    FirstMessageOperationCompleted,
    FirstMessageOperationDeleted,
    FirstMessageOperationExpired,
    FirstMessageOperationFailed,
    FirstMessageOperationFingerprintConflict,
    FirstMessageOperationInProgress,
    ReplayedGeneration,
)
from apps.conversations.services.exceptions import (
    ChatTurnAlreadyInProgress,
    ConversationArchived,
    FirstMessageOperationConsistencyError,
    GenerationRateLimitExceeded,
    IdempotencyKeyReused,
)

from .conversation_pagination import ConversationPagination
from .models import (
    ChatTurn,
    Conversation,
    FirstMessageOperation,
    Message,
)
from .pagination import MessageCursorPagination
from .serializers import (
    ConversationSerializer,
    FirstMessageSerializer,
    MessageSerializer,
    SendMessageSerializer,
)


class ConversationListCreateView(ListCreateAPIView):
    """List and create conversations for the authenticated user."""

    serializer_class = ConversationSerializer
    pagination_class = ConversationPagination

    def get_queryset(self):
        queryset = Conversation.objects.filter(
            user=self.request.user,
            is_archived=False,
        )

        search_query = self.request.query_params.get("search", "").strip()
        if search_query:
            queryset = queryset.filter(title__icontains=search_query)

        return queryset.order_by(
            "-is_pinned",
            "-updated_at",
            "-id",
        )

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class ArchivedConversationListView(ListAPIView):
    """List archived conversations belonging to the authenticated user."""

    serializer_class = ConversationSerializer
    pagination_class = ConversationPagination

    def get_queryset(self):
        return Conversation.objects.filter(
            user=self.request.user,
            is_archived=True,
        ).order_by("-updated_at", "-id")


class ConversationDetailView(RetrieveUpdateDestroyAPIView):
    """Retrieve, update, and delete the authenticated user's conversation."""

    serializer_class = ConversationSerializer
    lookup_field = "id"

    def get_queryset(self):
        queryset = Conversation.objects.filter(user=self.request.user)

        if getattr(self, "_lock_conversation_for_update", False):
            queryset = queryset.select_for_update()

        return queryset

    def update(self, request, *args, **kwargs):
        with transaction.atomic():
            self._lock_conversation_for_update = True

            try:
                return super().update(request, *args, **kwargs)
            finally:
                self._lock_conversation_for_update = False

    def perform_update(self, serializer):
        update_fields = serializer.validated_data
        if "title" in update_fields:
            serializer.save(title_source="manual")
        else:
            serializer.save()

    def destroy(self, request, *args, **kwargs):
        with transaction.atomic():
            self._lock_conversation_for_update = True

            try:
                conversation = self.get_object()
                now = timezone.now()

                operations = (
                    FirstMessageOperation.objects.select_for_update()
                    .filter(conversation=conversation)
                    .order_by("pk")
                )

                for operation in operations:
                    operation.status = (
                        FirstMessageOperation.Status.CONVERSATION_DELETED
                    )
                    operation.failure_code = None
                    operation.failure_http_status = None
                    operation.state_changed_at = now
                    operation.save(
                        update_fields=[
                            "status",
                            "failure_code",
                            "failure_http_status",
                            "state_changed_at",
                            "updated_at",
                        ]
                    )

                self.perform_destroy(conversation)
                return Response(status=status.HTTP_204_NO_CONTENT)
            finally:
                self._lock_conversation_for_update = False


class FirstMessageView(GenericAPIView):
    """Create a conversation and submit its first generation atomically."""

    serializer_class = FirstMessageSerializer

    @staticmethod
    def error_response(*, code, message, http_status, details=None):
        return Response(
            {
                "error": {
                    "code": code,
                    "message": message,
                    "details": details or {},
                }
            },
            status=http_status,
        )

    def handle_exception(self, exc):
        if isinstance(exc, (NotAuthenticated, AuthenticationFailed)):
            return self.error_response(
                code="AUTHENTICATION_REQUIRED",
                message="Authentication is required to submit a first message.",
                http_status=status.HTTP_401_UNAUTHORIZED,
            )

        return super().handle_exception(exc)

    def _processing_response(self, *, operation_id, conversation_id):
        return Response(
            {
                "status": "processing",
                "operation_id": str(operation_id),
                "conversation_id": str(conversation_id),
                "message": (
                    "This request is still being processed. Retry using the "
                    "same Idempotency-Key and request content."
                ),
            },
            status=status.HTTP_202_ACCEPTED,
        )

    def _failed_response(self, *, code, message, http_status):
        return self.error_response(
            code=code or "INTERNAL_SERVER_ERROR",
            message=message or (
                "An internal error prevented generation from completing."
            ),
            http_status=http_status,
        )

    def _accepted_failure_response(self, operation, chat_turn):
        # Execution transitions the operation through a separately queried
        # model instance, so refresh before reading persisted failure metadata.
        operation.refresh_from_db(
            fields=["failure_code", "failure_http_status"],
        )

        return self._failed_response(
            code=operation.failure_code,
            message=chat_turn.error_message,
            http_status=operation.failure_http_status,
        )

    def _completed_response(
        self,
        *,
        conversation,
        chat_turn,
        replayed,
    ):
        assistant_message = chat_turn.assistant_message

        if assistant_message is None:
            return self.error_response(
                code="INTERNAL_SERVER_ERROR",
                message="An internal error prevented generation from completing.",
                http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        # Execution may have generated and persisted a new automatic title.
        conversation.refresh_from_db()

        return Response(
            {
                "conversation": ConversationSerializer(conversation).data,
                "user_message": MessageSerializer(
                    chat_turn.user_message
                ).data,
                "assistant_message": {
                    "id": str(assistant_message.id),
                    "role": assistant_message.role,
                    "content": assistant_message.content,
                    "model": chat_turn.model_name,
                    "usage": {
                        "input_tokens": chat_turn.input_tokens,
                        "output_tokens": chat_turn.output_tokens,
                        "total_tokens": chat_turn.total_tokens,
                    },
                    "created_at": assistant_message.created_at,
                },
            },
            status=(
                status.HTTP_200_OK
                if replayed
                else status.HTTP_201_CREATED
            ),
        )

    def _decision_response(self, result):
        if isinstance(result, FirstMessageOperationCompleted):
            return self._completed_response(
                conversation=result.conversation,
                chat_turn=result.chat_turn,
                replayed=True,
            )

        if isinstance(result, FirstMessageOperationInProgress):
            return self._processing_response(
                operation_id=result.operation_id,
                conversation_id=result.conversation_id,
            )

        if isinstance(result, FirstMessageOperationFailed):
            return self._failed_response(
                code=result.operation.failure_code,
                message=result.chat_turn.error_message,
                http_status=result.operation.failure_http_status,
            )

        if isinstance(result, FirstMessageOperationFingerprintConflict):
            return self.error_response(
                code="IDEMPOTENCY_KEY_REUSED",
                message=(
                    "This idempotency key has already been used with "
                    "different content."
                ),
                http_status=status.HTTP_409_CONFLICT,
            )

        if isinstance(result, FirstMessageOperationDeleted):
            return self.error_response(
                code="FIRST_MESSAGE_OPERATION_DELETED",
                message="The conversation created by this operation was deleted.",
                http_status=status.HTTP_410_GONE,
            )

        if isinstance(result, FirstMessageOperationExpired):
            return self.error_response(
                code="FIRST_MESSAGE_OPERATION_EXPIRED",
                message="The first-message operation has expired.",
                http_status=status.HTTP_410_GONE,
            )

        return self.error_response(
            code="INTERNAL_SERVER_ERROR",
            message="An internal error prevented generation from completing.",
            http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)

        if not serializer.is_valid():
            return self.error_response(
                code="VALIDATION_ERROR",
                message="The submitted first message is invalid.",
                http_status=status.HTTP_400_BAD_REQUEST,
                details=serializer.errors,
            )

        raw_idempotency_key = request.headers.get("Idempotency-Key")

        if raw_idempotency_key is None:
            return self.error_response(
                code="IDEMPOTENCY_KEY_REQUIRED",
                message="The Idempotency-Key header is required.",
                http_status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            idempotency_key = parse_idempotency_key(raw_idempotency_key)
        except ValueError:
            return self.error_response(
                code="IDEMPOTENCY_KEY_INVALID",
                message=(
                    "The Idempotency-Key header must contain a canonical UUID v4."
                ),
                http_status=status.HTTP_400_BAD_REQUEST,
            )

        content = serializer.validated_data["content"]
        custom_instructions = serializer.validated_data.get(
            "custom_instructions"
        )

        try:
            result = orchestration.prepare_and_accept_first_message(
                user=request.user,
                content=content,
                custom_instructions=custom_instructions,
                idempotency_key=idempotency_key,
            )
        except ContextChanged as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_409_CONFLICT,
            )
        except ContextLimitExceeded as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_400_BAD_REQUEST,
            )
        except ContextUnavailable as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except GenerationRateLimitExceeded as exc:
            response = self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
            response["Retry-After"] = str(exc.retry_after_seconds)
            return response
        except ImproperlyConfigured:
            return self.error_response(
                code="INTERNAL_SERVER_ERROR",
                message="An internal error prevented generation from completing.",
                http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        except FirstMessageOperationConsistencyError:
            return self.error_response(
                code="INTERNAL_SERVER_ERROR",
                message="An internal error prevented generation from completing.",
                http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        if isinstance(result, AcceptedFirstMessage):
            try:
                chat_turn = execution_service.execute_generation(result)
            except execution_service.FirstMessageExecutionConsistencyError:
                return self.error_response(
                    code="INTERNAL_SERVER_ERROR",
                    message=(
                        "An internal error prevented generation from completing."
                    ),
                    http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )

            if chat_turn.status == ChatTurn.Status.IN_PROGRESS:
                return self._processing_response(
                    operation_id=result.operation.pk,
                    conversation_id=result.conversation.pk,
                )

            if chat_turn.status == ChatTurn.Status.FAILED:
                return self._accepted_failure_response(result.operation, chat_turn)

            if chat_turn.status == ChatTurn.Status.COMPLETED:
                return self._completed_response(
                    conversation=result.conversation,
                    chat_turn=chat_turn,
                    replayed=False,
                )

            return self.error_response(
                code="INTERNAL_SERVER_ERROR",
                message="An internal error prevented generation from completing.",
                http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        return self._decision_response(result)


class MessageListView(ListAPIView):
    """List messages and submit generation requests for an owned conversation."""

    serializer_class = MessageSerializer
    pagination_class = MessageCursorPagination

    _FAILED_TURN_ERRORS = {
        "AI_PROVIDER_TIMEOUT": (
            status.HTTP_504_GATEWAY_TIMEOUT,
            "The AI provider request timed out.",
        ),
        "CHAT_TURN_PROCESSING_TIMEOUT": (
            status.HTTP_504_GATEWAY_TIMEOUT,
            "Generation processing timed out.",
        ),
        "AI_PROVIDER_ERROR": (
            status.HTTP_502_BAD_GATEWAY,
            "The AI provider could not complete the request.",
        ),
        "INTERNAL_SERVER_ERROR": (
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "An internal error prevented generation from completing.",
        ),
    }

    @staticmethod
    def error_response(*, code, message, http_status, details=None):
        return Response(
            {
                "error": {
                    "code": code,
                    "message": message,
                    "details": details or {},
                }
            },
            status=http_status,
        )

    def handle_exception(self, exc):
        # Keep existing GET exception behavior unchanged.
        if self.request.method == "POST" and isinstance(
            exc,
            (NotAuthenticated, AuthenticationFailed),
        ):
            return self.error_response(
                code="AUTHENTICATION_REQUIRED",
                message="Authentication is required to submit a message.",
                http_status=status.HTTP_401_UNAUTHORIZED,
            )

        return super().handle_exception(exc)

    def get_queryset(self):
        conversation = get_object_or_404(
            Conversation.objects.filter(user=self.request.user),
            id=self.kwargs["id"],
        )

        return Message.objects.filter(conversation=conversation)

    def _turn_error_response(self, chat_turn):
        http_status, default_message = self._FAILED_TURN_ERRORS.get(
            chat_turn.error_code,
            self._FAILED_TURN_ERRORS["INTERNAL_SERVER_ERROR"],
        )

        return self.error_response(
            code=(
                chat_turn.error_code
                if chat_turn.error_code in self._FAILED_TURN_ERRORS
                else "INTERNAL_SERVER_ERROR"
            ),
            message=chat_turn.error_message or default_message,
            http_status=http_status,
        )

    def _turn_response(self, chat_turn, *, replayed):
        if chat_turn.status == ChatTurn.Status.IN_PROGRESS:
            return Response(
                {
                    "status": "processing",
                    "message": (
                        "This request is still being processed. Retry the same "
                        "request with the same Idempotency-Key."
                    ),
                },
                status=status.HTTP_202_ACCEPTED,
            )

        if chat_turn.status == ChatTurn.Status.FAILED:
            return self._turn_error_response(chat_turn)

        if chat_turn.status != ChatTurn.Status.COMPLETED:
            return self.error_response(
                code="INTERNAL_SERVER_ERROR",
                message="An internal error prevented generation from completing.",
                http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        assistant_message = chat_turn.assistant_message

        response_data = {
            "user_message": MessageSerializer(chat_turn.user_message).data,
            "assistant_message": {
                "id": str(assistant_message.id),
                "role": assistant_message.role,
                "content": assistant_message.content,
                "model": chat_turn.model_name,
                "usage": {
                    "input_tokens": chat_turn.input_tokens,
                    "output_tokens": chat_turn.output_tokens,
                    "total_tokens": chat_turn.total_tokens,
                },
                "created_at": assistant_message.created_at,
            },
        }

        return Response(
            response_data,
            status=(
                status.HTTP_200_OK
                if replayed
                else status.HTTP_201_CREATED
            ),
        )

    def post(self, request, *args, **kwargs):
        serializer = SendMessageSerializer(data=request.data)

        if not serializer.is_valid():
            return self.error_response(
                code="VALIDATION_ERROR",
                message="The submitted message is invalid.",
                http_status=status.HTTP_400_BAD_REQUEST,
                details=serializer.errors,
            )

        raw_idempotency_key = request.headers.get("Idempotency-Key")

        if raw_idempotency_key is None:
            return self.error_response(
                code="IDEMPOTENCY_KEY_REQUIRED",
                message="The Idempotency-Key header is required.",
                http_status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            idempotency_key = parse_idempotency_key(raw_idempotency_key)
        except ValueError:
            return self.error_response(
                code="IDEMPOTENCY_KEY_INVALID",
                message="The Idempotency-Key header must contain a canonical UUID v4.",
                http_status=status.HTTP_400_BAD_REQUEST,
            )

        content = serializer.validated_data["content"]
        conversation_id = self.kwargs["id"]

        current_user_message = Message(
            conversation_id=conversation_id,
            role=Message.Role.USER,
            content=content,
        )

        try:
            result = orchestration.prepare_and_accept_generation(
                user=request.user,
                conversation_id=conversation_id,
                current_user_message=current_user_message,
                idempotency_key=idempotency_key,
                request_hash=hash_message_content(content),
            )
        except Conversation.DoesNotExist:
            return self.error_response(
                code="RESOURCE_NOT_FOUND",
                message="The requested conversation was not found.",
                http_status=status.HTTP_404_NOT_FOUND,
            )
        except ConversationArchived as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_409_CONFLICT,
            )
        except IdempotencyKeyReused as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_409_CONFLICT,
            )
        except ChatTurnAlreadyInProgress as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_409_CONFLICT,
            )
        except ContextChanged as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_409_CONFLICT,
            )
        except ContextLimitExceeded as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_400_BAD_REQUEST,
            )
        except ContextUnavailable as exc:
            return self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except GenerationRateLimitExceeded as exc:
            response = self.error_response(
                code=exc.error_code,
                message=str(exc),
                http_status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
            response["Retry-After"] = str(exc.retry_after_seconds)
            return response
        except ImproperlyConfigured:
            return self.error_response(
                code="INTERNAL_SERVER_ERROR",
                message="An internal error prevented generation from completing.",
                http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        if isinstance(result, AcceptedGeneration):
            chat_turn = execution_service.execute_generation(result)
            return self._turn_response(chat_turn, replayed=False)

        if isinstance(result, ReplayedGeneration):
            return self._turn_response(result.chat_turn, replayed=True)

        return self.error_response(
            code="INTERNAL_SERVER_ERROR",
            message="An internal error prevented generation from completing.",
            http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
