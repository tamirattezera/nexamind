from datetime import timedelta
from math import ceil

from django.utils import timezone

from apps.conversations.models import GenerationSubmission
from apps.conversations.services.exceptions import GenerationRateLimitExceeded
from apps.conversations.services.generation_config import (
    get_generation_rate_limit_config,
)


def enforce_generation_rate_limit(user, *, now=None):
    """
    Reject a user who has reached the sliding-window generation limit.

    This read-only check is useful before expensive context preparation.
    The acceptance transaction must call it again while holding the user
    row lock; this function is not a concurrency reservation.
    """
    now = now or timezone.now()
    config = get_generation_rate_limit_config()
    window_start = now - timedelta(seconds=config.window_seconds)

    recent = GenerationSubmission.objects.filter(
        user=user,
        created_at__gte=window_start,
    ).order_by("created_at", "pk")

    recent_count = recent.count()
    if recent_count < config.limit:
        return

    # When there are N submissions and the limit is L, the (N-L+1)th
    # oldest submission must expire before the count drops below L.
    expiry_position = recent_count - config.limit
    next_expiry = recent.values_list("created_at", flat=True)[
        expiry_position
    ]
    retry_after = max(
        1,
        ceil(
            (
                next_expiry
                + timedelta(seconds=config.window_seconds)
                - now
            ).total_seconds()
        ),
    )

    raise GenerationRateLimitExceeded(
        retry_after_seconds=retry_after,
    )
