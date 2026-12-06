from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from rest_framework import serializers, status
from rest_framework.exceptions import (
    APIException,
    AuthenticationFailed,
    Throttled,
)
from rest_framework_simplejwt.exceptions import TokenBackendError, TokenError
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework_simplejwt.state import token_backend
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)
from rest_framework_simplejwt.tokens import RefreshToken

from .login_throttle import (
    LoginProtectionUnavailable,
    clear_login_failures,
    get_login_cooldown,
    record_failed_login,
)

User = get_user_model()


_INVALID_REFRESH_TOKEN = "Invalid refresh token."


class RegistrationSerializer(serializers.ModelSerializer):
    """Serializer for registering new user accounts."""

    password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        max_length=128,
        style={"input_type": "password"},
    )

    password_confirm = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        max_length=128,
        style={"input_type": "password"},
    )

    class Meta:
        model = User
        fields = ["id", "email", "password", "password_confirm"]

    def validate_email(self, value):
        email = value.strip().lower()

        if User.objects.filter(email__iexact=email).exists():
            raise serializers.ValidationError("A user with this email already exists.")

        return email

    def validate(self, attrs):
        if attrs["password"] != attrs["password_confirm"]:
            raise serializers.ValidationError(
                {"password_confirm": "Passwords do not match."}
            )

        user = User(email=attrs["email"])

        try:
            validate_password(attrs["password"], user=user)
        except DjangoValidationError as error:
            raise serializers.ValidationError({"password": list(error.messages)})

        return attrs

    def create(self, validated_data):
        validated_data.pop("password_confirm")
        password = validated_data.pop("password")

        try:
            return User.objects.create_user(
                password=password,
                **validated_data,
            )
        except IntegrityError:
            raise serializers.ValidationError(
                {"email": "A user with this email already exists."}
            )


class CurrentUserSerializer(serializers.ModelSerializer):
    """Serializer for the currently authenticated user's profile."""

    class Meta:
        model = User
        fields = ["id", "email", "first_name", "last_name"]
        read_only_fields = ["id", "email"]
        extra_kwargs = {
            "first_name": {"required": False, "allow_blank": True, "max_length": 150},
            "last_name": {"required": False, "allow_blank": True, "max_length": 150},
        }

    def validate_first_name(self, value):
        return value.strip()

    def validate_last_name(self, value):
        return value.strip()


class LogoutSerializer(serializers.Serializer):
    """Validate and blacklist the authenticated user's refresh token."""

    refresh = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
        error_messages={
            "blank": _INVALID_REFRESH_TOKEN,
            "invalid": _INVALID_REFRESH_TOKEN,
            "required": _INVALID_REFRESH_TOKEN,
        },
    )

    def validate_refresh(self, value):
        request_user = self.context["request"].user

        try:
            payload = token_backend.decode(
                value,
                verify=True,
            )
        except TokenBackendError:
            raise serializers.ValidationError(
                _INVALID_REFRESH_TOKEN,
                code="invalid_refresh_token",
            ) from None

        token_type_claim = api_settings.TOKEN_TYPE_CLAIM
        user_id_claim = api_settings.USER_ID_CLAIM
        jti_claim = api_settings.JTI_CLAIM
        jti = payload.get(jti_claim)

        if (
            payload.get(token_type_claim) != RefreshToken.token_type
            or "exp" not in payload
            or not isinstance(jti, str)
            or not jti
            or str(payload.get(user_id_claim)) != str(request_user.pk)
        ):
            raise serializers.ValidationError(
                _INVALID_REFRESH_TOKEN,
                code="invalid_refresh_token",
            )

        self._refresh_jti = jti
        return value

    def create(self, validated_data):
        user = self.context["request"].user
        jti = self._refresh_jti

        with transaction.atomic():
            blacklisted = (
                BlacklistedToken.objects.select_related("token")
                .filter(token__jti=jti)
                .first()
            )

            if blacklisted is not None:
                if blacklisted.token.user_id != user.pk:
                    raise serializers.ValidationError(
                        {"refresh": _INVALID_REFRESH_TOKEN},
                        code="invalid_refresh_token",
                    )

                return {}

            outstanding = OutstandingToken.objects.filter(jti=jti).first()
            if outstanding is not None and outstanding.user_id != user.pk:
                raise serializers.ValidationError(
                    {"refresh": _INVALID_REFRESH_TOKEN},
                    code="invalid_refresh_token",
                )

            try:
                refresh_token = RefreshToken(validated_data["refresh"])
            except TokenError:
                # Another logout may have blacklisted the token after validation.
                blacklisted = (
                    BlacklistedToken.objects.select_related("token")
                    .filter(token__jti=jti)
                    .first()
                )
                if blacklisted is None or blacklisted.token.user_id != user.pk:
                    raise serializers.ValidationError(
                        {"refresh": _INVALID_REFRESH_TOKEN},
                        code="invalid_refresh_token",
                    ) from None
                return {}

            refresh_token.blacklist()

        return {}


class LoginProtectionUnavailableAPIError(APIException):
    """Raised when login protection cannot access its cache backend."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "Login is temporarily unavailable. Please try again later."
    default_code = "login_protection_unavailable"


class LoginSerializer(TokenObtainPairSerializer):
    """JWT login serializer with email/IP failure throttling."""

    def validate(self, attrs):
        request = self.context["request"]
        email = (attrs.get(self.username_field) or "").strip().lower()
        ip_address = request.META.get("REMOTE_ADDR") or "unknown"

        attrs[self.username_field] = email

        try:
            remaining = get_login_cooldown(email, ip_address)

            if remaining > 0:
                raise Throttled(wait=remaining)

            try:
                data = super().validate(attrs)
            except AuthenticationFailed:
                remaining = record_failed_login(email, ip_address)

                if remaining > 0:
                    raise Throttled(wait=remaining)

                raise

            clear_login_failures(email, ip_address)
            return data

        except LoginProtectionUnavailable as error:
            raise LoginProtectionUnavailableAPIError() from error
