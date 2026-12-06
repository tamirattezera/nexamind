import logging
import os
import ssl
import time
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any, Iterator

import httpx2
from google import genai
from google.genai import errors, types

from apps.ai.config import GeminiConfig, get_gemini_config
from apps.ai.contracts import (
    ConversationMessage,
    GenerationRequest,
    GenerationResult,
    TokenCountRequest,
    TokenCountResult,
)


_logger = logging.getLogger(__name__)
_MAX_ATTEMPTS = 2
_ALLOWED_PROVIDER_STATUSES = frozenset({
    "UNAVAILABLE",
    "RESOURCE_EXHAUSTED",
    "INTERNAL",
    "DEADLINE_EXCEEDED",
    "PERMISSION_DENIED",
    "UNAUTHENTICATED",
    "INVALID_ARGUMENT",
})


def _safe_http_status(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and 100 <= value <= 599:
        return value
    return None


def _safe_provider_status(value: object) -> str:
    if isinstance(value, str) and value in _ALLOWED_PROVIDER_STATUSES:
        return value
    return "unknown"


@dataclass(slots=True)
class _OperationTelemetry:
    operation: str
    max_attempts: int | None
    attempt_count: int | None = None
    final_http_status: int | None = None
    provider_status: str = "none"
    transport_error: str = "none"
    outcome: str = "error"
    last_attempt_end_ns: int | None = None

    def begin_attempt(self, started_ns: int) -> tuple[int, int | None]:
        if self.attempt_count is None:
            self.attempt_count = 0
        self.attempt_count += 1
        retry_gap_ms = None
        if self.last_attempt_end_ns is not None:
            retry_gap_ms = max(0, (started_ns - self.last_attempt_end_ns) // 1_000_000)
        return self.attempt_count, retry_gap_ms

    def finish_attempt(
        self,
        *,
        attempt: int,
        started_ns: int,
        finished_ns: int,
        http_status: int | None,
        transport_error: str,
        retry_gap_ms: int | None,
    ) -> None:
        self.final_http_status = http_status
        self.transport_error = transport_error
        self.last_attempt_end_ns = finished_ns
        elapsed_ms = max(0, (finished_ns - started_ns) // 1_000_000)
        _logger.info(
            "Gemini HTTP attempt "
            "(operation=%s, attempt=%s, max_attempts=%s, elapsed_ms=%s, "
            "http_status=%s, transport_error=%s, retry_gap_ms=%s)",
            self.operation,
            attempt,
            self.max_attempts if self.max_attempts is not None else "unknown",
            elapsed_ms,
            http_status if http_status is not None else "none",
            transport_error,
            retry_gap_ms if retry_gap_ms is not None else "none",
        )


_ACTIVE_OPERATION: ContextVar[_OperationTelemetry | None] = ContextVar(
    "gemini_active_operation",
    default=None,
)


class _InstrumentedHttpx2Client(httpx2.Client):
    """HTTPX client that records safe metadata for each SDK transport attempt."""

    def __init__(self, **kwargs: Any) -> None:
        self._instrumented_client_closed = False
        super().__init__(**kwargs)

    def send(
        self,
        request: httpx2.Request,
        *,
        stream: bool = False,
        auth: Any = httpx2.USE_CLIENT_DEFAULT,
        follow_redirects: Any = httpx2.USE_CLIENT_DEFAULT,
    ) -> httpx2.Response:
        telemetry = _ACTIVE_OPERATION.get()
        if telemetry is None:
            return super().send(
                request,
                stream=stream,
                auth=auth,
                follow_redirects=follow_redirects,
            )

        started_ns = time.monotonic_ns()
        attempt, retry_gap_ms = telemetry.begin_attempt(started_ns)
        http_status = None
        transport_error = "none"
        try:
            response = super().send(
                request,
                stream=stream,
                auth=auth,
                follow_redirects=follow_redirects,
            )
            http_status = _safe_http_status(response.status_code)
            return response
        except httpx2.TimeoutException:
            transport_error = "timeout"
            raise
        except httpx2.ConnectError:
            transport_error = "connect"
            raise
        except httpx2.TransportError:
            transport_error = "transport"
            raise
        except Exception:
            transport_error = "unknown"
            raise
        finally:
            finished_ns = time.monotonic_ns()
            telemetry.finish_attempt(
                attempt=attempt,
                started_ns=started_ns,
                finished_ns=finished_ns,
                http_status=http_status,
                transport_error=transport_error,
                retry_gap_ms=retry_gap_ms,
            )

    def close(self) -> None:
        if not self._instrumented_client_closed:
            self._instrumented_client_closed = True
            super().close()


def _create_instrumented_httpx_client(
    transport: httpx2.BaseTransport | None = None,
) -> _InstrumentedHttpx2Client:
    cert_file = os.environ.get("SSL_CERT_FILE")
    cert_dir = os.environ.get("SSL_CERT_DIR")
    verify = (
        ssl.create_default_context(cafile=cert_file, capath=cert_dir)
        if cert_file or cert_dir
        else httpx2.create_ssl_context()
    )
    options: dict[str, Any] = {
        "verify": verify,
        "timeout": None,
        "follow_redirects": True,
    }
    if transport is not None:
        options["transport"] = transport
    return _InstrumentedHttpx2Client(**options)


@contextmanager
def _observe_operation(
    operation: str,
    max_attempts: int | None,
) -> Iterator[_OperationTelemetry]:
    telemetry = _OperationTelemetry(
        operation=operation,
        max_attempts=max_attempts,
    )
    started_ns = time.monotonic_ns()
    token = _ACTIVE_OPERATION.set(telemetry)
    try:
        yield telemetry
    except ProviderTimeoutError:
        telemetry.outcome = "timeout"
        raise
    except ProviderError:
        telemetry.outcome = "provider_error"
        raise
    else:
        telemetry.outcome = "success"
    finally:
        _ACTIVE_OPERATION.reset(token)
        elapsed_ms = max(0, (time.monotonic_ns() - started_ns) // 1_000_000)
        if telemetry.outcome == "success":
            log = _logger.info
            message = "Gemini provider operation finished "
        elif telemetry.provider_status != "none":
            log = _logger.warning
            message = "Gemini API request failed "
        else:
            log = _logger.warning
            message = "Gemini provider operation failed "
        log(
            message
            + "(operation=%s, http_status=%s, provider_status=%s, attempts=%s, "
            "max_attempts=%s, total_elapsed_ms=%s, final_http_status=%s, "
            "transport_error=%s, outcome=%s)",
            telemetry.operation,
            telemetry.final_http_status
            if telemetry.final_http_status is not None
            else "none",
            telemetry.provider_status,
            telemetry.attempt_count if telemetry.attempt_count is not None else "unknown",
            telemetry.max_attempts if telemetry.max_attempts is not None else "unknown",
            elapsed_ms,
            telemetry.final_http_status
            if telemetry.final_http_status is not None
            else "none",
            telemetry.transport_error,
            telemetry.outcome,
        )


def _record_api_error(exc: errors.APIError) -> None:
    telemetry = _ACTIVE_OPERATION.get()
    if telemetry is not None:
        telemetry.final_http_status = _safe_http_status(getattr(exc, "code", None))
        telemetry.provider_status = _safe_provider_status(
            getattr(exc, "status", None)
        )


class ProviderError(Exception):
    """A provider request failed."""


class ProviderTimeoutError(ProviderError):
    """The provider request timed out."""


class ProviderUnavailableError(ProviderError):
    """The provider service is temporarily unavailable."""


class ProviderResponseError(ProviderError):
    """The provider returned an unusable response."""


class ProviderBlockedError(ProviderResponseError):
    """The provider blocked the generation."""


def build_gemini_contents(
    messages: tuple[ConversationMessage, ...],
) -> list[types.Content]:
    """Translate NexaMind messages into Gemini contents."""
    return [
        types.Content(
            role="user" if message.role == "user" else "model",
            parts=[types.Part(text=message.content)],
        )
        for message in messages
    ]


def normalize_gemini_response(
    response: types.GenerateContentResponse,
    configured_model: str,
) -> GenerationResult:
    """Convert a Gemini response into a provider-neutral result."""

    if response.prompt_feedback and response.prompt_feedback.block_reason:
        raise ProviderBlockedError("Gemini blocked the prompt.")

    if not response.candidates:
        raise ProviderResponseError("Gemini returned no candidates.")

    candidate = response.candidates[0]

    if candidate.finish_reason not in (
        None,
        types.FinishReason.STOP,
        types.FinishReason.MAX_TOKENS,
    ):
        raise ProviderBlockedError("Gemini did not produce an acceptable response.")

    if not candidate.content or not candidate.content.parts:
        raise ProviderResponseError("Gemini returned no candidate content.")

    visible_text = "".join(
        part.text for part in candidate.content.parts if part.text and not part.thought
    ).strip()

    if not visible_text:
        raise ProviderResponseError("Gemini returned no user-visible text.")

    usage = response.usage_metadata

    return GenerationResult(
        text=visible_text,
        model_name=response.model_version or configured_model,
        input_tokens=usage.prompt_token_count if usage else None,
        output_tokens=usage.candidates_token_count if usage else None,
        total_tokens=usage.total_token_count if usage else None,
        thinking_tokens=usage.thoughts_token_count if usage else None,
        finish_reason=(
            candidate.finish_reason.value if candidate.finish_reason else None
        ),
        response_id=response.response_id,
    )


class GeminiProvider:
    """Synchronous Gemini adapter with provider-neutral errors."""

    def __init__(
        self,
        config: GeminiConfig | None = None,
        client=None,
        *,
        max_attempts: int | None = None,
    ):
        if max_attempts is not None and (
            isinstance(max_attempts, bool)
            or not isinstance(max_attempts, int)
            or max_attempts < 1
        ):
            raise ValueError("max_attempts must be a positive integer.")

        effective_max_attempts = (
            _MAX_ATTEMPTS if max_attempts is None else max_attempts
        )

        self.config = config or get_gemini_config()
        self._owns_client = client is None
        self._owns_http_client = client is None
        self._http_client_closed = False
        self._client_closed = False
        self._http_client: _InstrumentedHttpx2Client | None = None

        if client is not None:
            self.client = client
            self._max_attempts = None
            return

        self._http_client = _create_instrumented_httpx_client()
        try:
            self.client = genai.Client(
                api_key=self.config.api_key,
                http_options=types.HttpOptions(
                    timeout=self.config.timeout_ms,
                    base_url=self.config.base_url,
                    retry_options=types.HttpRetryOptions(
                        attempts=effective_max_attempts,
                        initial_delay=1.0,
                        max_delay=1.0,
                        exp_base=2.0,
                        jitter=0.0,
                        http_status_codes=[503, 504],
                    ),
                    httpx_client=self._http_client,
                ),
            )
        except BaseException:
            self._close_owned_http_client()
            raise
        self._max_attempts = effective_max_attempts

    def generate(
        self,
        request: GenerationRequest,
    ) -> GenerationResult:
        """Generate a response using the configured Gemini client."""

        with _observe_operation("generate", self._max_attempts):
            generation_config = types.GenerateContentConfig(
                system_instruction=request.system_instruction,
                max_output_tokens=self.config.max_output_tokens,
                thinking_config=types.ThinkingConfig(
                    thinking_level=self.config.thinking_level,
                ),
            )

            try:
                response = self.client.models.generate_content(
                    model=self.config.model,
                    contents=build_gemini_contents(request.messages),
                    config=generation_config,
                )
            except httpx2.TimeoutException as exc:
                raise ProviderTimeoutError("The Gemini request timed out.") from exc
            except httpx2.ConnectError as exc:
                raise ProviderError("The Gemini provider request failed.") from exc
            except errors.APIError as exc:
                _record_api_error(exc)
                if exc.code == 503:
                    raise ProviderUnavailableError(
                        "The Gemini provider service is unavailable."
                    ) from exc
                raise ProviderError("The Gemini provider request failed.") from exc

            return normalize_gemini_response(
                response,
                configured_model=self.config.model,
            )

    def count_tokens(
        self,
        request: TokenCountRequest,
    ) -> TokenCountResult:
        """Count the complete input context using Gemini."""

        with _observe_operation("count_tokens", self._max_attempts):
            # The Gemini Developer API rejects system_instruction in
            # CountTokensConfig, so include it in the counted content instead.
            contents = [
                types.Content(
                    role="user",
                    parts=[types.Part(text=request.system_instruction)],
                ),
                *build_gemini_contents(request.messages),
            ]

            try:
                response = self.client.models.count_tokens(
                    model=self.config.model,
                    contents=contents,
                )
            except httpx2.TimeoutException as exc:
                raise ProviderTimeoutError(
                    "The Gemini token-count request timed out."
                ) from exc
            except httpx2.ConnectError as exc:
                raise ProviderError("The Gemini token-count request failed.") from exc
            except errors.APIError as exc:
                _record_api_error(exc)
                if exc.code == 503:
                    raise ProviderUnavailableError(
                        "The Gemini token-count service is unavailable."
                    ) from exc
                raise ProviderError("The Gemini token-count request failed.") from exc

            if response.total_tokens is None or response.total_tokens < 0:
                raise ProviderResponseError("Gemini returned an invalid token count.")

            return TokenCountResult(
                total_tokens=response.total_tokens,
            )

    def _close_owned_http_client(self) -> None:
        if (
            self._owns_http_client
            and not self._http_client_closed
            and self._http_client is not None
        ):
            self._http_client_closed = True
            self._http_client.close()

    def close(self):
        """Close clients only when this adapter created them."""
        if self._owns_client and not self._client_closed:
            self._client_closed = True
            try:
                self.client.close()
            finally:
                self._close_owned_http_client()
