from unittest.mock import patch

from django.core.checks import Error
from django.test import SimpleTestCase, override_settings

from .checks import check_production_cache, check_production_security


REDIS_CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": "redis://127.0.0.1:6379/1",
    }
}


class ProductionCacheCheckTests(SimpleTestCase):

    @override_settings(DEBUG=True, IS_PRODUCTION=False)
    def test_development_skips_redis_check(self):
        self.assertEqual(check_production_cache(None), [])

    @override_settings(
        DEBUG=False,
        IS_PRODUCTION=True,
        CACHES={
            "default": {
                "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
                "LOCATION": "test-cache",
            }
        },
    )
    def test_production_rejects_non_redis_backend(self):
        errors = check_production_cache(None)
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0].id, "accounts.E001")

    @override_settings(DEBUG=False, IS_PRODUCTION=True, CACHES=REDIS_CACHES)
    @patch("apps.accounts.checks.cache.delete")
    @patch("apps.accounts.checks.cache.get")
    @patch("apps.accounts.checks.cache.set")
    def test_reachable_redis_passes(self, mock_set, mock_get, mock_delete):
        mock_get.side_effect = lambda key: mock_set.call_args.args[1]

        errors = check_production_cache(None)

        self.assertEqual(errors, [])
        mock_set.assert_called_once()
        mock_get.assert_called_once()
        mock_delete.assert_called_once_with(mock_set.call_args.args[0])

    @override_settings(DEBUG=False, IS_PRODUCTION=True, CACHES=REDIS_CACHES)
    @patch(
        "apps.accounts.checks.cache.set",
        side_effect=ConnectionError("Redis unavailable"),
    )
    def test_unavailable_redis_fails_check(self, mock_set):
        errors = check_production_cache(None)
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0].id, "accounts.E003")

    @override_settings(DEBUG=False, IS_PRODUCTION=True, CACHES=REDIS_CACHES)
    @patch("apps.accounts.checks.cache.delete")
    @patch("apps.accounts.checks.cache.get", return_value="wrong-value")
    @patch("apps.accounts.checks.cache.set")
    def test_failed_readback_fails_check(
        self, mock_set, mock_get, mock_delete
    ):
        errors = check_production_cache(None)
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0].id, "accounts.E002")
        mock_delete.assert_called_once()


PRODUCTION_SECURITY_SETTINGS = {
    "DEBUG": False,
    "IS_PRODUCTION": True,
    "SECURE_SSL_REDIRECT": True,
    "SESSION_COOKIE_SECURE": True,
    "CSRF_COOKIE_SECURE": True,
    "SECURE_HSTS_SECONDS": 3600,
    "ALLOWED_HOSTS": ["nexamind.example.com"],
    "CORS_ALLOWED_ORIGINS": ["https://app.nexamind.example.com"],
    "CORS_ALLOW_ALL_ORIGINS": False,
}


class ProductionSecurityCheckTests(SimpleTestCase):

    @override_settings(DEBUG=True, IS_PRODUCTION=False)
    def test_development_skips_security_check(self):
        self.assertEqual(check_production_security(None), [])

    @override_settings(**PRODUCTION_SECURITY_SETTINGS)
    def test_valid_production_security_configuration_passes(self):
        self.assertEqual(check_production_security(None), [])

    def test_each_missing_or_unsafe_setting_is_reported(self):
        cases = (
            ("SECURE_SSL_REDIRECT", False, "accounts.E004"),
            ("SESSION_COOKIE_SECURE", False, "accounts.E005"),
            ("CSRF_COOKIE_SECURE", False, "accounts.E006"),
            ("SECURE_HSTS_SECONDS", 0, "accounts.E007"),
            ("ALLOWED_HOSTS", [], "accounts.E008"),
            ("ALLOWED_HOSTS", ["*"], "accounts.E008"),
            ("CORS_ALLOWED_ORIGINS", [], "accounts.E009"),
            ("CORS_ALLOWED_ORIGINS", ["*"], "accounts.E009"),
            ("CORS_ALLOW_ALL_ORIGINS", True, "accounts.E009"),
        )

        for setting_name, unsafe_value, expected_id in cases:
            with self.subTest(setting=setting_name, value=unsafe_value):
                overrides = {
                    **PRODUCTION_SECURITY_SETTINGS,
                    setting_name: unsafe_value,
                }
                with override_settings(**overrides):
                    errors = check_production_security(None)

                self.assertIn(expected_id, [error.id for error in errors])

    @override_settings(
        **{
            **PRODUCTION_SECURITY_SETTINGS,
            "SECURE_HSTS_SECONDS": -1,
        }
    )
    def test_negative_hsts_duration_is_rejected(self):
        errors = check_production_security(None)
        self.assertIn("accounts.E007", [error.id for error in errors])

    @override_settings(
        **{
            **PRODUCTION_SECURITY_SETTINGS,
            "SECURE_SSL_REDIRECT": False,
            "SESSION_COOKIE_SECURE": False,
            "CSRF_COOKIE_SECURE": False,
            "SECURE_HSTS_SECONDS": 0,
            "ALLOWED_HOSTS": [],
            "CORS_ALLOWED_ORIGINS": [],
        }
    )
    def test_all_production_security_failures_are_reported(self):
        errors = check_production_security(None)
        self.assertEqual(
            {error.id for error in errors},
            {
                "accounts.E004",
                "accounts.E005",
                "accounts.E006",
                "accounts.E007",
                "accounts.E008",
                "accounts.E009",
            },
        )
