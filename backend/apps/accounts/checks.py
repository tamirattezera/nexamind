import secrets

from django.conf import settings
from django.core.cache import cache
from django.core.checks import Error, Tags, register


REDIS_BACKEND = "django.core.cache.backends.redis.RedisCache"


@register(Tags.security)
def check_production_security(app_configs, **kwargs):
    """
    Require essential HTTPS and browser-origin protections in production.

    Development and test configurations are intentionally exempt.
    """
    if not settings.IS_PRODUCTION:
        return []

    errors = []

    requirements = (
        (
            not settings.SECURE_SSL_REDIRECT,
            "Production must redirect HTTP requests to HTTPS.",
            "Set DJANGO_SECURE_SSL_REDIRECT=True after HTTPS and proxy "
            "configuration have been verified.",
            "accounts.E004",
        ),
        (
            not settings.SESSION_COOKIE_SECURE,
            "Production session cookies must use the Secure attribute.",
            "Set DJANGO_SESSION_COOKIE_SECURE=True.",
            "accounts.E005",
        ),
        (
            not settings.CSRF_COOKIE_SECURE,
            "Production CSRF cookies must use the Secure attribute.",
            "Set DJANGO_CSRF_COOKIE_SECURE=True.",
            "accounts.E006",
        ),
        (
            settings.SECURE_HSTS_SECONDS <= 0,
            "Production must configure a positive HSTS duration.",
            "Set DJANGO_SECURE_HSTS_SECONDS to a positive duration after "
            "confirming HTTPS works throughout the deployment.",
            "accounts.E007",
        ),
        (
            not settings.ALLOWED_HOSTS or "*" in settings.ALLOWED_HOSTS,
            "Production must define explicit allowed hostnames.",
            "Set DJANGO_ALLOWED_HOSTS to the production hostnames; do not "
            "use a wildcard.",
            "accounts.E008",
        ),
        (
            (
                not settings.CORS_ALLOWED_ORIGINS
                or "*" in settings.CORS_ALLOWED_ORIGINS
                or getattr(settings, "CORS_ALLOW_ALL_ORIGINS", False)
            ),
            "Production must restrict browser access to explicit CORS origins.",
            "Set DJANGO_CORS_ALLOWED_ORIGINS to the trusted frontend origins "
            "and do not enable allow-all origins.",
            "accounts.E009",
        ),
    )

    for failed, message, hint, check_id in requirements:
        if failed:
            errors.append(Error(message, hint=hint, id=check_id))

    return errors


@register(Tags.caches)
def check_production_cache(app_configs, **kwargs):
    """
    Verify that production uses a reachable Redis cache.

    Development and test configurations are intentionally exempt.
    """
    if not settings.IS_PRODUCTION:
        return []

    backend = settings.CACHES.get("default", {}).get("BACKEND")

    if backend != REDIS_BACKEND:
        return [
            Error(
                "Production must use the Redis cache backend.",
                hint="Configure CACHES['default'] with RedisCache.",
                id="accounts.E001",
            )
        ]

    key = f"nexamind:system-check:{secrets.token_hex(16)}"
    value = secrets.token_urlsafe(24)

    try:
        cache.set(key, value, timeout=10)

        if cache.get(key) != value:
            return [
                Error(
                    "The production Redis cache failed its write/read check.",
                    hint="Verify Redis connectivity and cache permissions.",
                    id="accounts.E002",
                )
            ]

    except Exception:
        return [
            Error(
                "The production Redis cache is unavailable.",
                hint="Verify REDIS_URL, Redis connectivity, and credentials.",
                id="accounts.E003",
            )
        ]

    finally:
        try:
            cache.delete(key)
        except Exception:
            pass

    return []
