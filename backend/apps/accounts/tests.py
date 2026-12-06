from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from .serializers import RegistrationSerializer

User = get_user_model()


class UserManagerTests(TestCase):
    """Tests for the custom email-based user manager."""

    def test_create_user(self):
        user = User.objects.create_user(
            email="user@example.com", password="TestPassword123!"
        )

        self.assertEqual(user.email, "user@example.com")
        self.assertTrue(user.check_password("TestPassword123!"))
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)

    def test_create_user_normalizes_email(self):
        user = User.objects.create_user(
            email=" TAME@Example.COM ", password="TestPassword123!"
        )

        self.assertEqual(user.email, "tame@example.com")

    def test_create_user_requires_email(self):
        with self.assertRaisesMessage(ValueError, "An email address is required."):
            User.objects.create_user(email="", password="TestPassword123!")

    def test_create_user_requires_password(self):
        with self.assertRaisesMessage(ValueError, "A password is required."):
            User.objects.create_user(email="user@example.com", password="")

    def test_create_superuser(self):
        admin = User.objects.create_superuser(
            email="admin@example.com", password="AdminPassword123!"
        )
        self.assertTrue(admin.is_staff)
        self.assertTrue(admin.is_superuser)
        self.assertTrue(admin.is_active)
        self.assertTrue(admin.check_password("AdminPassword123!"))

    def test_create_superuser_requires_staff_status(self):
        with self.assertRaisesMessage(
            ValueError, "A superuser must have is_staff=True."
        ):
            User.objects.create_superuser(
                email="admin@example.com",
                password="AdminPassword123!",
                is_staff=False,
            )

    def test_create_superuser_requires_superuser_status(self):
        with self.assertRaisesMessage(
            ValueError, "A superuser must have is_superuser=True."
        ):
            User.objects.create_superuser(
                email="admin@example.com",
                password="AdminPassword123!",
                is_superuser=False,
            )


class RegistrationSerializerTests(TestCase):
    """Tests for user registration serializer."""

    def test_register_user(self):
        data = {
            "email": "newuser@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
        }

        serializer = RegistrationSerializer(data=data)

        self.assertTrue(serializer.is_valid(), serializer.errors)

        user = serializer.save()

        self.assertEqual(user.email, "newuser@example.com")
        self.assertTrue(user.check_password("StrongPassword123!"))
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)

    def test_password_confirmation_mismatch(self):
        data = {
            "email": "newuser@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "DifferentPassword123!",
        }

        serializer = RegistrationSerializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("password_confirm", serializer.errors)

    def test_rejects_common_password(self):
        data = {
            "email": "newuser@example.com",
            "password": "password",
            "password_confirm": "password",
        }

        serializer = RegistrationSerializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("password", serializer.errors)

    def test_rejects_duplicate_email(self):
        User.objects.create_user(
            email="existing@example.com",
            password="ExistingPassword123!",
        )

        data = {
            "email": "existing@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
        }

        serializer = RegistrationSerializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("email", serializer.errors)

    def test_client_cannot_assign_privileged_fields(self):
        data = {
            "email": "attacker@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
            "is_staff": True,
            "is_superuser": True,
        }

        serializer = RegistrationSerializer(data=data)

        self.assertTrue(serializer.is_valid(), serializer.errors)

        user = serializer.save()

        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)

    def test_rejects_duplicate_email_with_different_case(self):
        User.objects.create_user(
            email="existing@example.com",
            password="ExistingPassword123!",
        )

        data = {
            "email": "EXISTING@EXAMPLE.COM",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
        }

        serializer = RegistrationSerializer(data=data)

        self.assertFalse(serializer.is_valid())
        self.assertIn("email", serializer.errors)


class RegistrationAPITests(APITestCase):
    """Tests for the user registration API endpoint."""

    def test_register_user_returns_created_response(self):
        data = {
            "email": "apiuser@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
        }

        response = self.client.post(
            "/api/v1/auth/register/",
            data,
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertIn("id", response.data)
        self.assertEqual(response.data["email"], "apiuser@example.com")
        self.assertNotIn("password", response.data)
        self.assertNotIn("password_confirm", response.data)
        self.assertEqual(User.objects.count(), 1)
        user = User.objects.get(email="apiuser@example.com")

        self.assertTrue(user.check_password("StrongPassword123!"))
        self.assertNotEqual(user.password, "StrongPassword123!")

    def test_registration_rejects_password_mismatch(self):
        data = {
            "email": "mismatch@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "DifferentPassword123!",
        }

        response = self.client.post(
            "/api/v1/auth/register/",
            data,
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("password_confirm", response.data)
        self.assertEqual(User.objects.count(), 0)

    def test_registration_rejects_weak_password(self):
        data = {
            "email": "weak@example.com",
            "password": "password",
            "password_confirm": "password",
        }

        response = self.client.post(
            "/api/v1/auth/register/",
            data,
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("password", response.data)
        self.assertEqual(User.objects.count(), 0)

    def test_registration_rejects_duplicate_email(self):
        User.objects.create_user(
            email="existing@example.com",
            password="ExistingPassword123!",
        )

        data = {
            "email": "existing@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
        }

        response = self.client.post(
            "/api/v1/auth/register/",
            data,
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("email", response.data)
        self.assertEqual(User.objects.count(), 1)

    def test_registration_normalizes_email(self):
        data = {
            "email": "  NEWUSER@EXAMPLE.COM  ",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
        }

        response = self.client.post(
            "/api/v1/auth/register/",
            data,
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["email"], "newuser@example.com")
        self.assertTrue(User.objects.filter(email="newuser@example.com").exists())

    def test_registration_rejects_privilege_escalation(self):
        data = {
            "email": "attacker@example.com",
            "password": "StrongPassword123!",
            "password_confirm": "StrongPassword123!",
            "is_staff": True,
            "is_superuser": True,
        }

        response = self.client.post(
            "/api/v1/auth/register/",
            data,
            format="json",
        )

        self.assertEqual(response.status_code, 201)

        user = User.objects.get(email="attacker@example.com")

        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)


class JWTAuthenticationAPITests(APITestCase):
    """Tests for JWT authentication endpoints."""

    def setUp(self):
        self.user = User.objects.create_user(
            email="login@example.com",
            password="StrongPassword123!",
        )

    def test_login_returns_access_and_refresh_tokens(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "login@example.com",
                "password": "StrongPassword123!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.data)
        self.assertIn("refresh", response.data)

    def test_login_rejects_invalid_password(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "login@example.com",
                "password": "WrongPassword123!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 401)

    def test_login_rejects_unknown_email(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "unknown@example.com",
                "password": "StrongPassword123!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 401)

    def test_refresh_token_returns_new_access_token(self):
        login_response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "login@example.com",
                "password": "StrongPassword123!",
            },
            format="json",
        )

        refresh_token = login_response.data["refresh"]

        response = self.client.post(
            "/api/v1/auth/token/refresh/",
            {"refresh": refresh_token},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.data)

    def test_refresh_rotates_refresh_token(self):
        login_response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "login@example.com",
                "password": "StrongPassword123!",
            },
            format="json",
        )

        original_refresh = login_response.data["refresh"]

        response = self.client.post(
            "/api/v1/auth/token/refresh/",
            {"refresh": original_refresh},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("refresh", response.data)
        self.assertNotEqual(response.data["refresh"], original_refresh)

    def test_rotated_refresh_token_cannot_be_reused(self):
        login_response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "login@example.com",
                "password": "StrongPassword123!",
            },
            format="json",
        )

        original_refresh = login_response.data["refresh"]

        first_refresh_response = self.client.post(
            "/api/v1/auth/token/refresh/",
            {"refresh": original_refresh},
            format="json",
        )

        self.assertEqual(first_refresh_response.status_code, 200)

        response = self.client.post(
            "/api/v1/auth/token/refresh/",
            {"refresh": original_refresh},
            format="json",
        )

        self.assertEqual(response.status_code, 401)

    def test_verify_valid_access_token(self):
        login_response = self.client.post(
            "/api/v1/auth/login/",
            {
                "email": "login@example.com",
                "password": "StrongPassword123!",
            },
            format="json",
        )

        access_token = login_response.data["access"]

        response = self.client.post(
            "/api/v1/auth/token/verify/",
            {"token": access_token},
            format="json",
        )

        self.assertEqual(response.status_code, 200)

    def test_verify_invalid_access_token(self):
        response = self.client.post(
            "/api/v1/auth/token/verify/",
            {"token": "invalid.token.value"},
            format="json",
        )

        self.assertEqual(response.status_code, 401)


class LogoutAPITests(APITestCase):
    """Tests for authenticated refresh-token revocation."""

    logout_url = "/api/v1/auth/logout/"
    login_url = "/api/v1/auth/login/"
    refresh_url = "/api/v1/auth/token/refresh/"

    def setUp(self):
        self.user = User.objects.create_user(
            email="logout@example.com",
            password="StrongPassword123!",
        )
        self.other_user = User.objects.create_user(
            email="other-logout@example.com",
            password="StrongPassword123!",
        )

    def login(self, user):
        response = self.client.post(
            self.login_url,
            {
                "email": user.email,
                "password": "StrongPassword123!",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        return response.data

    def logout(self, access_token, refresh_token):
        return self.client.post(
            self.logout_url,
            {"refresh": refresh_token},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {access_token}",
        )

    def test_login_access_token_authenticates_a_protected_endpoint(self):
        tokens = self.login(self.user)

        response = self.client.get(
            "/api/v1/auth/me/",
            HTTP_AUTHORIZATION=f"Bearer {tokens['access']}",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["id"], self.user.pk)

    def test_logout_blacklists_owned_refresh_token(self):
        tokens = self.login(self.user)

        response = self.logout(tokens["access"], tokens["refresh"])

        self.assertEqual(response.status_code, 204)
        self.assertIsNone(response.data)

        profile_response = self.client.get(
            "/api/v1/auth/me/",
            HTTP_AUTHORIZATION=f"Bearer {tokens['access']}",
        )
        self.assertEqual(profile_response.status_code, 200)

        refresh_response = self.client.post(
            self.refresh_url,
            {"refresh": tokens["refresh"]},
            format="json",
        )
        self.assertEqual(refresh_response.status_code, 401)

    def test_foreign_refresh_token_is_not_revoked(self):
        owner_tokens = self.login(self.user)
        other_tokens = self.login(self.other_user)

        response = self.logout(
            other_tokens["access"],
            owner_tokens["refresh"],
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data,
            {"refresh": ["Invalid refresh token."]},
        )

        owner_refresh_response = self.client.post(
            self.refresh_url,
            {"refresh": owner_tokens["refresh"]},
            format="json",
        )
        self.assertEqual(owner_refresh_response.status_code, 200)

    def test_blacklisted_foreign_refresh_token_is_not_idempotent_for_another_user(
        self,
    ):
        owner_tokens = self.login(self.user)
        requester_tokens = self.login(self.other_user)

        owner_logout = self.logout(
            owner_tokens["access"],
            owner_tokens["refresh"],
        )
        foreign_logout = self.logout(
            requester_tokens["access"],
            owner_tokens["refresh"],
        )

        self.assertEqual(owner_logout.status_code, 204)
        self.assertEqual(foreign_logout.status_code, 400)
        self.assertEqual(
            foreign_logout.data,
            {"refresh": ["Invalid refresh token."]},
        )

    def test_repeated_logout_of_owned_blacklisted_token_is_idempotent(self):
        tokens = self.login(self.user)

        first_response = self.logout(tokens["access"], tokens["refresh"])
        second_response = self.logout(tokens["access"], tokens["refresh"])

        self.assertEqual(first_response.status_code, 204)
        self.assertEqual(second_response.status_code, 204)
        self.assertIsNone(second_response.data)

    def test_malformed_refresh_token_is_rejected_with_generic_error(self):
        tokens = self.login(self.user)

        response = self.logout(tokens["access"], "not-a-jwt")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data,
            {"refresh": ["Invalid refresh token."]},
        )

    def test_refresh_token_with_invalid_signature_is_rejected(self):
        tokens = self.login(self.user)
        token_parts = tokens["refresh"].split(".")
        signature = token_parts[2]
        token_parts[2] = ("A" if signature[0] != "A" else "B") + signature[1:]

        response = self.logout(tokens["access"], ".".join(token_parts))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data,
            {"refresh": ["Invalid refresh token."]},
        )

    def test_access_token_cannot_be_used_as_refresh_token(self):
        tokens = self.login(self.user)

        response = self.logout(tokens["access"], tokens["access"])

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data,
            {"refresh": ["Invalid refresh token."]},
        )

    def test_expired_refresh_token_is_rejected(self):
        tokens = self.login(self.user)
        expired_refresh = RefreshToken.for_user(self.user)
        expired_refresh.set_exp(
            from_time=timezone.now(),
            lifetime=timedelta(seconds=-1),
        )

        response = self.logout(tokens["access"], str(expired_refresh))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data,
            {"refresh": ["Invalid refresh token."]},
        )

    def test_missing_or_invalid_access_authentication_returns_401(self):
        tokens = self.login(self.user)

        missing_auth_response = self.client.post(
            self.logout_url,
            {"refresh": tokens["refresh"]},
            format="json",
        )
        invalid_auth_response = self.client.post(
            self.logout_url,
            {"refresh": tokens["refresh"]},
            format="json",
            HTTP_AUTHORIZATION="Bearer invalid-access-token",
        )

        self.assertEqual(missing_auth_response.status_code, 401)
        self.assertEqual(invalid_auth_response.status_code, 401)

    def test_foreign_and_malformed_tokens_do_not_disclose_ownership(self):
        requester_tokens = self.login(self.other_user)
        owner_tokens = self.login(self.user)

        foreign_response = self.logout(
            requester_tokens["access"],
            owner_tokens["refresh"],
        )
        malformed_response = self.logout(
            requester_tokens["access"],
            "malformed-token",
        )

        self.assertEqual(foreign_response.status_code, 400)
        self.assertEqual(malformed_response.status_code, 400)
        self.assertEqual(foreign_response.data, malformed_response.data)
        self.assertNotIn(self.user.email, str(foreign_response.data))


class CurrentUserAPITests(APITestCase):
    """Tests for the authenticated current-user endpoint."""

    def setUp(self):
        self.user = User.objects.create_user(
            email="profile@example.com",
            password="StrongPassword123!",
            first_name="Test",
            last_name="User",
        )

    def test_authenticated_user_can_retrieve_own_profile(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.get("/api/v1/auth/me/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data,
            {
                "id": self.user.id,
                "email": "profile@example.com",
                "first_name": "Test",
                "last_name": "User",
            },
        )

    def test_unauthenticated_user_cannot_retrieve_profile(self):
        response = self.client.get("/api/v1/auth/me/")

        self.assertEqual(response.status_code, 401)

    def test_profile_response_excludes_sensitive_fields(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.get("/api/v1/auth/me/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            set(response.data.keys()),
            {"id", "email", "first_name", "last_name"},
        )
        self.assertNotIn("password", response.data)
        self.assertNotIn("is_staff", response.data)
        self.assertNotIn("is_superuser", response.data)


    def test_authenticated_user_can_update_own_names(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.patch(
            "/api/v1/auth/me/",
            {
                "first_name": "  Updated  ",
                "last_name": "  Profile  ",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["first_name"], "Updated")
        self.assertEqual(response.data["last_name"], "Profile")

        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, "Updated")
        self.assertEqual(self.user.last_name, "Profile")

    def test_authenticated_user_can_set_names_to_blank(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.patch(
            "/api/v1/auth/me/",
            {
                "first_name": "",
                "last_name": "   ",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["first_name"], "")
        self.assertEqual(response.data["last_name"], "")

        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, "")
        self.assertEqual(self.user.last_name, "")

    def test_patch_cannot_change_email(self):
        self.client.force_authenticate(user=self.user)

        response = self.client.patch(
            "/api/v1/auth/me/",
            {
                "first_name": "Updated",
                "email": "attacker@example.com",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["email"], "profile@example.com")

        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "profile@example.com")

    def test_unauthenticated_user_cannot_update_profile(self):
        response = self.client.patch(
            "/api/v1/auth/me/",
            {"first_name": "Updated"},
            format="json",
        )

        self.assertEqual(response.status_code, 401)
