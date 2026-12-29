from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from uuid import uuid4

from django.core.cache import cache, caches
from django.test import SimpleTestCase, TestCase, override_settings

from .login_throttle import (
    LOGIN_COOLDOWN_SECONDS,
    LOGIN_FAILURE_LIMIT,
    LOGIN_FAILURE_WINDOW_SECONDS,
    LoginProtectionUnavailable,
    _increment_redis_counter,
    clear_login_failures,
    get_login_cooldown,
    record_failed_login,
)


class LoginThrottleServiceTests(TestCase):
    def setUp(self):
        cache.clear()
        self.email = "User@Example.com"
        self.ip_address = "192.0.2.10"

    def tearDown(self):
        cache.clear()

    def test_first_four_failures_do_not_activate_cooldown(self):
        for expected_count in range(1, LOGIN_FAILURE_LIMIT):
            result = record_failed_login(self.email, self.ip_address)
            self.assertEqual(result, 0)
            self.assertEqual(
                get_login_cooldown(self.email, self.ip_address),
                0,
            )

    def test_fifth_failure_activates_cooldown(self):
        for _ in range(LOGIN_FAILURE_LIMIT - 1):
            record_failed_login(self.email, self.ip_address)

        result = record_failed_login(self.email, self.ip_address)

        self.assertEqual(result, LOGIN_COOLDOWN_SECONDS)
        self.assertGreater(
            get_login_cooldown(self.email, self.ip_address),
            0,
        )

    def test_email_normalization_is_consistent(self):
        for _ in range(LOGIN_FAILURE_LIMIT):
            record_failed_login(self.email, self.ip_address)

        self.assertGreater(
            get_login_cooldown(" user@example.COM ", self.ip_address),
            0,
        )

    def test_different_ip_has_independent_counter(self):
        for _ in range(LOGIN_FAILURE_LIMIT):
            record_failed_login(self.email, self.ip_address)

        self.assertEqual(
            get_login_cooldown(self.email, "192.0.2.11"),
            0,
        )

    def test_different_email_has_independent_counter(self):
        for _ in range(LOGIN_FAILURE_LIMIT):
            record_failed_login(self.email, self.ip_address)

        self.assertEqual(
            get_login_cooldown("other@example.com", self.ip_address),
            0,
        )

    def test_successful_login_clears_failure_counter(self):
        for _ in range(LOGIN_FAILURE_LIMIT):
            record_failed_login(self.email, self.ip_address)

        clear_login_failures(self.email, self.ip_address)

        self.assertEqual(
            get_login_cooldown(self.email, self.ip_address),
            0,
        )

        self.assertEqual(
            record_failed_login(self.email, self.ip_address),
            0,
        )

    def test_expired_cooldown_is_not_active(self):
        with patch(
            "apps.accounts.login_throttle.time.time",
            return_value=1000,
        ):
            for _ in range(LOGIN_FAILURE_LIMIT):
                record_failed_login(self.email, self.ip_address)

        with patch(
            "apps.accounts.login_throttle.time.time",
            return_value=1000 + LOGIN_COOLDOWN_SECONDS + 1,
        ):
            self.assertEqual(
                get_login_cooldown(self.email, self.ip_address),
                0,
            )

    def test_cache_failure_fails_closed(self):
        with patch(
            "apps.accounts.login_throttle.cache.get",
            side_effect=ConnectionError("cache unavailable"),
        ):
            with self.assertRaises(LoginProtectionUnavailable):
                get_login_cooldown(self.email, self.ip_address)

    def test_invalid_cooldown_value_fails_closed(self):
        from .login_throttle import _cache_keys

        _, cooldown_key = _cache_keys(self.email, self.ip_address)
        cache.set(cooldown_key, "not-a-timestamp", timeout=900)

        with self.assertRaises(LoginProtectionUnavailable):
            get_login_cooldown(self.email, self.ip_address)


@override_settings(
    CACHES={
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": "redis://127.0.0.1:6379/15",
            "KEY_PREFIX": "nexamind-login-throttle-integration-tests",
        }
    }
)
class RedisLoginThrottleIntegrationTests(SimpleTestCase):
    def setUp(self):
        self.backend = caches["default"]
        self.key = f"accounts:test:{uuid4().hex}"
        self.redis_key = self.backend.make_and_validate_key(self.key)
        self.client = self.backend._cache.get_client(
            self.redis_key,
            write=True,
        )
        self.client.delete(self.redis_key)

    def tearDown(self):
        self.client.delete(self.redis_key)

    def test_new_counter_gets_failure_window_ttl(self):
        self.assertEqual(_increment_redis_counter(self.key), 1)

        ttl = self.client.ttl(self.redis_key)
        self.assertGreater(ttl, 0)
        self.assertLessEqual(ttl, LOGIN_FAILURE_WINDOW_SECONDS)

    def test_existing_counter_preserves_original_ttl(self):
        self.assertEqual(_increment_redis_counter(self.key), 1)
        self.client.expire(self.redis_key, 120)

        self.assertEqual(_increment_redis_counter(self.key), 2)

        ttl = self.client.ttl(self.redis_key)
        self.assertGreater(ttl, 0)
        self.assertLessEqual(ttl, 120)

    def test_counter_without_expiry_gets_ttl_repaired(self):
        self.client.set(self.redis_key, 4)
        self.assertEqual(self.client.ttl(self.redis_key), -1)

        self.assertEqual(_increment_redis_counter(self.key), 5)

        ttl = self.client.ttl(self.redis_key)
        self.assertGreater(ttl, 0)
        self.assertLessEqual(ttl, LOGIN_FAILURE_WINDOW_SECONDS)

    def test_concurrent_increments_are_atomic(self):
        worker_count = 32

        with ThreadPoolExecutor(max_workers=8) as executor:
            results = list(
                executor.map(
                    lambda _: _increment_redis_counter(self.key),
                    range(worker_count),
                )
            )

        self.assertEqual(sorted(results), list(range(1, worker_count + 1)))
        self.assertEqual(int(self.client.get(self.redis_key)), worker_count)

    def test_redis_script_failure_fails_closed(self):
        from unittest.mock import patch

        from .login_throttle import (
            LoginProtectionUnavailable,
            record_failed_login,
        )

        with patch(
            "apps.accounts.login_throttle._increment_redis_counter",
            side_effect=ConnectionError("Redis unavailable"),
        ):
            with self.assertRaises(LoginProtectionUnavailable):
                record_failed_login("redis-test@example.com", "192.0.2.50")
