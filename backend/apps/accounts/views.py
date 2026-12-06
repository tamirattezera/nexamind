from rest_framework import status
from rest_framework.generics import CreateAPIView, GenericAPIView, RetrieveUpdateAPIView
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from rest_framework_simplejwt.views import TokenObtainPairView

from .serializers import (
    CurrentUserSerializer,
    LoginSerializer,
    LogoutSerializer,
    RegistrationSerializer,
)


class RegistrationView(CreateAPIView):
    """API endpoint for registering new user accounts."""

    permission_classes = [AllowAny]
    serializer_class = RegistrationSerializer


class CurrentUserView(RetrieveUpdateAPIView):
    """API endpoint for retrieving the authenticated user's profile."""

    permission_classes = [IsAuthenticated]
    serializer_class = CurrentUserSerializer

    def get_object(self):
        return self.request.user


class LoginView(TokenObtainPairView):
    """JWT login endpoint with email/IP failure protection."""

    serializer_class = LoginSerializer


class LogoutView(GenericAPIView):
    """Blacklist the authenticated user's supplied refresh token."""

    permission_classes = [IsAuthenticated]
    serializer_class = LogoutSerializer

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(status=status.HTTP_204_NO_CONTENT)
