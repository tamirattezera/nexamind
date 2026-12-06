"""
Isolated settings for local end-to-end browser tests.

Never use this settings module outside the dedicated E2E environment.
"""

from copy import deepcopy
import os

from django.core.exceptions import ImproperlyConfigured

from .settings import *


E2E_TESTING = True
DEBUG = True
IS_PRODUCTION = False

# Use process-local cache; E2E must not depend on production Redis.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "nexamind-e2e-cache",
    }
}

# The E2E settings module is intentionally bound to one dedicated DB.
# Reject development, Django test, and arbitrary database names.
E2E_DATABASE_NAME = os.environ.get("NEXAMIND_E2E_DB_NAME", "").strip()
if E2E_DATABASE_NAME != "nexamind_e2e_db":
    raise ImproperlyConfigured(
        "NEXAMIND_E2E_DB_NAME must be exactly 'nexamind_e2e_db'."
    )

DEVELOPMENT_DATABASE_NAME = str(DATABASES["default"]["NAME"])
if E2E_DATABASE_NAME == DEVELOPMENT_DATABASE_NAME:
    raise ImproperlyConfigured(
        "The E2E database must not be the development database."
    )

DATABASES = deepcopy(DATABASES)
DATABASES["default"]["NAME"] = E2E_DATABASE_NAME

ALLOWED_HOSTS = ["127.0.0.1", "localhost", "testserver"]
CORS_ALLOWED_ORIGINS = ["http://127.0.0.1:5173"]

# Dummy credentials: all provider traffic goes to the loopback stub.
GEMINI_API_KEY = "nexamind-e2e-dummy-key"
GEMINI_MODEL = "gemini-e2e"
GEMINI_THINKING_LEVEL = "LOW"
GEMINI_MAX_OUTPUT_TOKENS = 256
GEMINI_TIMEOUT_MS = 5000
GEMINI_BASE_URL = "http://127.0.0.1:8765"
