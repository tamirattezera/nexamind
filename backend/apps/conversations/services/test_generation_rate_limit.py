from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.conversations.models import GenerationSubmission
from apps.conversations.services.exceptions import GenerationRateLimitExceeded
from apps.conversations.services.generation_rate_limit import (
    enforce_generation_rate_limit,
)


User = get_user_model()


@override_settings(
    CHAT_GENERATION_RATE_LIMIT=2,
    CHAT_GENERATION_RATE_WINDOW_SECONDS=60,
)
class GenerationRateLimitServiceTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="generation-rate-limit@example.com",
            password="StrongTestPassword123!",
        )

    def create_submission_at(self, created_at):
        submission = GenerationSubmission.objects.create(user=self.user)
        GenerationSubmission.objects.filter(pk=submission.pk).update(
            created_at=created_at,
        )
        return submission

    def test_under_limit_is_allowed(self):
        now = timezone.now()
        self.create_submission_at(now - timedelta(seconds=20))

        self.assertIsNone(
            enforce_generation_rate_limit(self.user, now=now)
        )

    def test_limit_rejection_calculates_time_until_count_drops_below_limit(self):
        now = timezone.now()
        self.create_submission_at(now - timedelta(seconds=50))
        self.create_submission_at(now - timedelta(seconds=30))
        self.create_submission_at(now - timedelta(seconds=10))

        with self.assertRaises(GenerationRateLimitExceeded) as caught:
            enforce_generation_rate_limit(self.user, now=now)

        # With three submissions and a limit of two, the second-oldest
        # submission must expire before another submission can be accepted.
        self.assertEqual(caught.exception.retry_after_seconds, 30)

    def test_retry_after_is_at_least_one_second_at_window_boundary(self):
        now = timezone.now()
        self.create_submission_at(now - timedelta(seconds=60))
        self.create_submission_at(now - timedelta(seconds=20))

        with self.assertRaises(GenerationRateLimitExceeded) as caught:
            enforce_generation_rate_limit(self.user, now=now)

        self.assertGreaterEqual(caught.exception.retry_after_seconds, 1)
