import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock, patch

import httpx2
from django.test import SimpleTestCase
from google.genai import errors, types

from apps.ai.config import GeminiConfig
from apps.ai.contracts import (
    ConversationMessage,
    GenerationRequest,
    TokenCountRequest,
    TokenCountResult,
)
from apps.ai.providers.gemini import (
    GeminiProvider,
    ProviderBlockedError,
    ProviderError,
    ProviderResponseError,
    ProviderTimeoutError,
    ProviderUnavailableError,
    _create_instrumented_httpx_client,
    build_gemini_contents,
    normalize_gemini_response,
)


class GeminiContentMappingTests(SimpleTestCase):
    def test_maps_user_and_assistant_roles(self):
        messages = (
            ConversationMessage(role="user", content="Hello"),
            ConversationMessage(role="assistant", content="Hi"),
        )

        contents = build_gemini_contents(messages)

        self.assertEqual(len(contents), 2)
        self.assertEqual(contents[0].role, "user")
        self.assertEqual(contents[1].role, "model")
        self.assertEqual(contents[0].parts[0].text, "Hello")
        self.assertEqual(contents[1].parts[0].text, "Hi")


class GeminiResponseNormalizationTests(SimpleTestCase):
    def make_response(self, **overrides):
        data = {
            "model_version": "gemini-3.8-flash",
            "response_id": "response-123",
            "candidates": [
                types.Candidate(
                    content=types.Content(
                        role="model",
                        parts=[
                            types.Part(text="Internal reasoning", thought=True),
                            types.Part(text="Hello from Gemini"),
                        ],
                    ),
                    finish_reason=types.FinishReason.STOP,
                )
            ],
            "usage_metadata": types.GenerateContentResponseUsageMetadata(
                prompt_token_count=100,
                candidates_token_count=20,
                total_token_count=130,
                thoughts_token_count=10,
            ),
        }
        data.update(overrides)
        return types.GenerateContentResponse(**data)

    def test_normalizes_successful_response(self):
        result = normalize_gemini_response(
            self.make_response(),
            "configured-model",
        )

        self.assertEqual(result.text, "Hello from Gemini")
        self.assertEqual(result.model_name, "gemini-3.8-flash")
        self.assertEqual(result.input_tokens, 100)
        self.assertEqual(result.output_tokens, 20)
        self.assertEqual(result.total_tokens, 130)
        self.assertEqual(result.thinking_tokens, 10)
        self.assertEqual(result.finish_reason, "STOP")
        self.assertEqual(result.response_id, "response-123")

    def test_uses_configured_model_when_response_model_missing(self):
        response = self.make_response(model_version=None)

        result = normalize_gemini_response(response, "configured-model")

        self.assertEqual(result.model_name, "configured-model")

    def test_preserves_max_tokens_finish_reason(self):
        response = self.make_response(
            candidates=[
                types.Candidate(
                    content=types.Content(
                        role="model",
                        parts=[types.Part(text="Partial answer")],
                    ),
                    finish_reason=types.FinishReason.MAX_TOKENS,
                )
            ]
        )

        result = normalize_gemini_response(response, "configured-model")

        self.assertEqual(result.text, "Partial answer")
        self.assertEqual(result.finish_reason, "MAX_TOKENS")

    def test_rejects_missing_candidates(self):
        response = self.make_response(candidates=[])

        with self.assertRaises(ProviderResponseError):
            normalize_gemini_response(response, "configured-model")

    def test_rejects_missing_candidate_content(self):
        response = self.make_response(
            candidates=[
                types.Candidate(finish_reason=types.FinishReason.STOP)
            ]
        )

        with self.assertRaises(ProviderResponseError):
            normalize_gemini_response(response, "configured-model")

    def test_rejects_thinking_without_visible_text(self):
        response = self.make_response(
            candidates=[
                types.Candidate(
                    content=types.Content(
                        role="model",
                        parts=[
                            types.Part(text="Internal reasoning", thought=True)
                        ],
                    ),
                    finish_reason=types.FinishReason.STOP,
                )
            ]
        )

        with self.assertRaises(ProviderResponseError):
            normalize_gemini_response(response, "configured-model")

    def test_rejects_blocked_prompt(self):
        response = self.make_response(
            prompt_feedback=types.GenerateContentResponsePromptFeedback(
                block_reason=types.BlockedReason.SAFETY,
            )
        )

        with self.assertRaises(ProviderBlockedError):
            normalize_gemini_response(response, "configured-model")

    def test_rejects_safety_finish_reason(self):
        response = self.make_response(
            candidates=[
                types.Candidate(
                    content=types.Content(
                        role="model",
                        parts=[types.Part(text="")],
                    ),
                    finish_reason=types.FinishReason.SAFETY,
                )
            ]
        )

        with self.assertRaises(ProviderBlockedError):
            normalize_gemini_response(response, "configured-model")


class GeminiProviderTests(SimpleTestCase):
    def setUp(self):
        self.config = GeminiConfig(
            api_key="test-key",
            model="gemini-3.8-flash",
            thinking_level="LOW",
            max_output_tokens=8192,
            timeout_ms=60000,
        )

        self.request = GenerationRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        self.response = types.GenerateContentResponse(
            model_version="gemini-3.8-flash",
            candidates=[
                types.Candidate(
                    content=types.Content(
                        role="model",
                        parts=[types.Part(text="Hello from Gemini")],
                    ),
                    finish_reason=types.FinishReason.STOP,
                )
            ],
        )

        self.client = Mock()
        self.client.models.generate_content.return_value = self.response

        self.provider = GeminiProvider(
            config=self.config,
            client=self.client,
        )

    @staticmethod
    def generation_payload(text="Hello from Gemini"):
        return {
            "modelVersion": "gemini-3.8-flash",
            "candidates": [
                {
                    "content": {"role": "model", "parts": [{"text": text}]},
                    "finishReason": "STOP",
                }
            ],
        }

    @staticmethod
    def api_error_payload(status, provider_status):
        return {
            "error": {
                "code": status,
                "status": provider_status,
                "message": "synthetic secret response body",
            }
        }

    def make_transport_provider(self, outcomes):
        observed_requests = []

        def handler(request):
            outcome = outcomes[len(observed_requests)]
            observed_requests.append(request)
            if isinstance(outcome, BaseException):
                raise outcome
            status, payload = outcome
            return httpx2.Response(status, json=payload, request=request)

        http_client = _create_instrumented_httpx_client(
            transport=httpx2.MockTransport(handler),
        )
        with patch(
            "apps.ai.providers.gemini._create_instrumented_httpx_client",
            return_value=http_client,
        ):
            provider = GeminiProvider(config=self.config)
        self.addCleanup(provider.close)

        # The installed SDK has no public sleeper hook; avoid its real retry wait.
        retry_sleep = Mock()
        provider.client._api_client._retry.sleep = retry_sleep
        return provider, observed_requests, retry_sleep

    def assert_attempt_logs(self, captured, count, max_attempts=2):
        attempt_lines = [
            line for line in captured.output if "Gemini HTTP attempt" in line
        ]
        self.assertEqual(len(attempt_lines), count)
        for attempt, line in enumerate(attempt_lines, start=1):
            self.assertIn(
                f"attempt={attempt}, max_attempts={max_attempts}",
                line,
            )
            self.assertRegex(line, r"elapsed_ms=\d+")
        return attempt_lines

    def test_rejects_invalid_max_attempts(self):
        invalid_values = (0, -1, True, False, 1.5, "1")

        for value in invalid_values:
            with self.subTest(max_attempts=value):
                with self.assertRaises(ValueError):
                    GeminiProvider(max_attempts=value)

    def test_creates_sdk_client_with_bounded_503_and_504_retry_policy(self):
        with patch("apps.ai.providers.gemini.genai.Client") as client_factory:
            provider = GeminiProvider(config=self.config)

        client_factory.assert_called_once()
        http_options = client_factory.call_args.kwargs["http_options"]

        self.assertEqual(http_options.timeout, 60000)
        self.assertIsNone(http_options.base_url)

        retry_options = http_options.retry_options
        self.assertEqual(retry_options.attempts, 2)
        self.assertEqual(retry_options.initial_delay, 1.0)
        self.assertEqual(retry_options.max_delay, 1.0)
        self.assertEqual(retry_options.exp_base, 2.0)
        self.assertEqual(retry_options.jitter, 0.0)
        self.assertEqual(retry_options.http_status_codes, [503, 504])
        self.assertIsInstance(http_options.httpx_client, httpx2.Client)

        provider.close()

    def test_passes_configured_e2e_base_url_to_sdk(self):
        from dataclasses import replace

        config = replace(
            self.config,
            base_url="http://127.0.0.1:8765",
        )

        with patch("apps.ai.providers.gemini.genai.Client") as client_factory:
            provider = GeminiProvider(config=config)

        http_options = client_factory.call_args.kwargs["http_options"]
        self.assertEqual(
            http_options.base_url,
            "http://127.0.0.1:8765",
        )
        provider.close()

    def test_retries_503_and_504_once_then_succeeds(self):
        for status, provider_status in (
            (503, "UNAVAILABLE"),
            (504, "DEADLINE_EXCEEDED"),
        ):
            with self.subTest(status=status):
                provider, observed, retry_sleep = self.make_transport_provider(
                    [
                        (status, self.api_error_payload(status, provider_status)),
                        (200, self.generation_payload()),
                    ]
                )

                with self.assertLogs(
                    "apps.ai.providers.gemini",
                    level="INFO",
                ) as captured:
                    result = provider.generate(self.request)

                self.assertEqual(result.text, "Hello from Gemini")
                self.assertEqual(len(observed), 2)
                retry_sleep.assert_called_once_with(1.0)
                attempt_lines = self.assert_attempt_logs(captured, 2)
                self.assertIn(f"http_status={status}", attempt_lines[0])
                self.assertIn("http_status=200", attempt_lines[1])
                self.assertRegex(attempt_lines[1], r"retry_gap_ms=\d+")
                self.assertIn("attempts=2, max_attempts=2", "\n".join(captured.output))

    def test_translates_exhausted_503_and_504_retries(self):
        for status, provider_status, expected_error in (
            (503, "UNAVAILABLE", ProviderUnavailableError),
            (504, "DEADLINE_EXCEEDED", ProviderError),
        ):
            with self.subTest(status=status):
                error = self.api_error_payload(status, provider_status)
                provider, observed, retry_sleep = self.make_transport_provider(
                    [(status, error), (status, error)]
                )

                request = GenerationRequest(
                    messages=(
                        ConversationMessage(
                            role="user",
                            content="synthetic secret prompt",
                        ),
                    ),
                    system_instruction="synthetic secret system instruction",
                )
                with self.assertLogs(
                    "apps.ai.providers.gemini",
                    level="INFO",
                ) as captured:
                    with self.assertRaises(expected_error) as raised:
                        provider.generate(request)

                self.assertIs(type(raised.exception), expected_error)
                self.assertEqual(len(observed), 2)
                retry_sleep.assert_called_once_with(1.0)
                self.assert_attempt_logs(captured, 2)
                output = "\n".join(captured.output)
                self.assertIn(f"final_http_status={status}", output)
                self.assertIn(f"provider_status={provider_status}", output)
                self.assertNotIn("synthetic secret response body", output)
                self.assertNotIn("synthetic secret prompt", output)
                self.assertNotIn("synthetic secret system instruction", output)
                self.assertNotIn("test-key", output)

    def test_retries_retryable_transport_error(self):
        provider, observed, retry_sleep = self.make_transport_provider(
            [
                httpx2.ConnectError("synthetic transport detail"),
                (200, self.generation_payload()),
            ]
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            result = provider.generate(self.request)

        self.assertEqual(result.text, "Hello from Gemini")
        self.assertEqual(len(observed), 2)
        retry_sleep.assert_called_once_with(1.0)
        attempt_lines = self.assert_attempt_logs(captured, 2)
        self.assertIn("transport_error=connect", attempt_lines[0])
        self.assertIn("http_status=200", attempt_lines[1])
        self.assertNotIn("synthetic transport detail", "\n".join(captured.output))

    def test_retries_read_timeout_then_succeeds_without_logging_exception(self):
        timeout = httpx2.ReadTimeout("synthetic read timeout detail")
        provider, observed, retry_sleep = self.make_transport_provider(
            [timeout, (200, self.generation_payload())]
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            result = provider.generate(self.request)

        self.assertEqual(result.text, "Hello from Gemini")
        self.assertEqual(len(observed), 2)
        retry_sleep.assert_called_once_with(1.0)
        attempt_lines = self.assert_attempt_logs(captured, 2)
        self.assertIn("transport_error=timeout", attempt_lines[0])
        self.assertIn("http_status=200", attempt_lines[1])
        output = "\n".join(captured.output)
        self.assertIn("operation=generate", output)
        self.assertIn("outcome=success", output)
        self.assertNotIn("synthetic read timeout detail", output)

    def test_logs_unknown_category_for_unexpected_transport_exception(self):
        error = RuntimeError("synthetic unexpected transport detail")
        provider, observed, retry_sleep = self.make_transport_provider([error])

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            with self.assertRaises(RuntimeError) as raised:
                provider.generate(self.request)

        self.assertIs(raised.exception, error)
        self.assertEqual(len(observed), 1)
        retry_sleep.assert_not_called()
        attempt_lines = self.assert_attempt_logs(captured, 1)
        self.assertIn("transport_error=unknown", attempt_lines[0])
        self.assertNotIn(
            "synthetic unexpected transport detail",
            "\n".join(captured.output),
        )

    def test_explicit_single_attempt_disables_sdk_retry(self):
        provider, observed, retry_sleep = self.make_transport_provider_with_handler(
            lambda request: httpx2.Response(
                503,
                json=self.api_error_payload(503, "UNAVAILABLE"),
                request=request,
            ),
            max_attempts=1,
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            with self.assertRaises(ProviderUnavailableError):
                provider.generate(self.request)

        self.assertEqual(len(observed), 1)
        retry_sleep.assert_not_called()
        attempt_lines = self.assert_attempt_logs(
            captured,
            1,
            max_attempts=1,
        )
        self.assertIn("http_status=503", attempt_lines[0])

    def test_does_not_retry_non_retryable_http_error(self):
        provider, observed, retry_sleep = self.make_transport_provider(
            [
                (
                    400,
                    self.api_error_payload(400, "INVALID_ARGUMENT"),
                )
            ]
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            with self.assertRaises(ProviderError):
                provider.generate(self.request)

        self.assertEqual(len(observed), 1)
        retry_sleep.assert_not_called()
        attempt_lines = self.assert_attempt_logs(captured, 1)
        self.assertIn("http_status=400", attempt_lines[0])
        self.assertIn("final_http_status=400", "\n".join(captured.output))

    def test_count_tokens_uses_retry_policy_and_logs_operation_separately(self):
        provider, observed, retry_sleep = self.make_transport_provider(
            [
                (503, self.api_error_payload(503, "UNAVAILABLE")),
                (200, {"totalTokens": 42}),
            ]
        )
        request = TokenCountRequest(
            messages=(ConversationMessage(role="user", content="Hello"),),
            system_instruction="You are NexaMind.",
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            result = provider.count_tokens(request)

        self.assertEqual(result, TokenCountResult(total_tokens=42))
        self.assertEqual(len(observed), 2)
        retry_sleep.assert_called_once_with(1.0)
        attempt_lines = self.assert_attempt_logs(captured, 2)
        self.assertTrue(all("operation=count_tokens" in line for line in attempt_lines))
        self.assertIn("operation=count_tokens", "\n".join(captured.output))

    def test_propagates_timeout_to_each_sdk_attempt(self):
        observed_timeouts = []

        def handler(request):
            observed_timeouts.append(request.extensions["timeout"])
            if len(observed_timeouts) == 1:
                return httpx2.Response(
                    503,
                    json=self.api_error_payload(503, "UNAVAILABLE"),
                    request=request,
                )
            return httpx2.Response(
                200,
                json=self.generation_payload(),
                request=request,
            )

        provider, observed, retry_sleep = self.make_transport_provider_with_handler(
            handler
        )

        result = provider.generate(self.request)

        self.assertEqual(result.text, "Hello from Gemini")
        self.assertEqual(len(observed), 2)
        retry_sleep.assert_called_once_with(1.0)
        self.assertEqual(
            observed_timeouts,
            [
                {"connect": 60.0, "read": 60.0, "write": 60.0, "pool": 60.0},
                {"connect": 60.0, "read": 60.0, "write": 60.0, "pool": 60.0},
            ],
        )

    def make_transport_provider_with_handler(
        self,
        handler,
        *,
        max_attempts=None,
    ):
        observed_requests = []

        def tracking_handler(request):
            observed_requests.append(request)
            return handler(request)

        http_client = _create_instrumented_httpx_client(
            transport=httpx2.MockTransport(tracking_handler),
        )
        provider_kwargs = {"config": self.config}
        if max_attempts is not None:
            provider_kwargs["max_attempts"] = max_attempts

        with patch(
            "apps.ai.providers.gemini._create_instrumented_httpx_client",
            return_value=http_client,
        ):
            provider = GeminiProvider(**provider_kwargs)
        self.addCleanup(provider.close)
        retry_sleep = Mock()
        provider.client._api_client._retry.sleep = retry_sleep
        return provider, observed_requests, retry_sleep

    def test_attempt_counters_are_isolated_between_concurrent_operations(self):
        barrier = threading.Barrier(2)
        lock = threading.Lock()
        counts = {"THREAD_A": 0, "THREAD_B": 0}

        def handler(request):
            body = request.content.decode()
            marker = "THREAD_A" if "THREAD_A" in body else "THREAD_B"
            with lock:
                counts[marker] += 1
                attempt = counts[marker]
            if attempt == 1:
                barrier.wait(timeout=5)
                return httpx2.Response(
                    503,
                    json=self.api_error_payload(503, "UNAVAILABLE"),
                    request=request,
                )
            return httpx2.Response(
                200,
                json=self.generation_payload(marker),
                request=request,
            )

        provider, observed, _ = self.make_transport_provider_with_handler(handler)
        requests = [
            GenerationRequest(
                messages=(ConversationMessage(role="user", content=marker),),
                system_instruction="synthetic test instruction",
            )
            for marker in ("THREAD_A", "THREAD_B")
        ]

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="INFO",
        ) as captured:
            with ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(provider.generate, requests))

        self.assertEqual(len(observed), 4)
        self.assertEqual([result.text for result in results], ["THREAD_A", "THREAD_B"])
        attempt_lines = [
            line for line in captured.output if "Gemini HTTP attempt" in line
        ]
        self.assertEqual(len(attempt_lines), 4)
        self.assertEqual(
            sorted(
                int(line.split("attempt=", 1)[1].split(",", 1)[0])
                for line in attempt_lines
            ),
            [1, 1, 2, 2],
        )
        operation_lines = [
            line
            for line in captured.output
            if "Gemini provider operation finished" in line
        ]
        self.assertEqual(len(operation_lines), 2)
        self.assertTrue(
            all("attempts=2, max_attempts=2" in line for line in operation_lines)
        )
        self.assertNotIn("THREAD_A", "\n".join(captured.output))
        self.assertNotIn("THREAD_B", "\n".join(captured.output))

    def test_generates_with_approved_configuration(self):
        result = self.provider.generate(self.request)

        self.assertEqual(result.text, "Hello from Gemini")

        self.client.models.generate_content.assert_called_once()

        call = self.client.models.generate_content.call_args
        self.assertEqual(call.kwargs["model"], "gemini-3.8-flash")
        self.assertEqual(call.kwargs["contents"][0].role, "user")

        generation_config = call.kwargs["config"]
        self.assertEqual(generation_config.system_instruction, "You are NexaMind.")
        self.assertEqual(generation_config.max_output_tokens, self.config.max_output_tokens)
        self.assertEqual(
            generation_config.thinking_config.thinking_level,
            self.config.thinking_level,
        )

    def test_translates_timeout(self):
        self.client.models.generate_content.side_effect = (
            httpx2.ReadTimeout("timeout")
        )

        with self.assertRaises(ProviderTimeoutError):
            self.provider.generate(self.request)

    def test_translates_connection_error(self):
        self.client.models.generate_content.side_effect = (
            httpx2.ConnectError("connection failed")
        )

        with self.assertRaises(ProviderError):
            self.provider.generate(self.request)

    def test_translates_gemini_api_error(self):
        self.client.models.generate_content.side_effect = errors.APIError(
            500,
            {"message": "internal provider error"},
        )

        with self.assertRaises(ProviderError):
            self.provider.generate(self.request)


    def test_logs_sanitized_gemini_generation_error(self):
        self.client.models.generate_content.side_effect = errors.APIError(
            503,
            {
                "status": "UNAVAILABLE",
                "message": "secret provider response",
                "details": [{"api_key": "secret-key"}],
            },
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="WARNING",
        ) as captured:
            with self.assertRaises(ProviderUnavailableError):
                self.provider.generate(self.request)

        output = "\\n".join(captured.output)
        self.assertIn("Gemini API request failed", output)
        self.assertIn("operation=generate", output)
        self.assertIn("http_status=503", output)
        self.assertIn("provider_status=UNAVAILABLE", output)
        self.assertNotIn("secret provider response", output)
        self.assertNotIn("secret-key", output)

    def test_replaces_unrecognized_provider_status_in_logs(self):
        self.client.models.generate_content.side_effect = errors.APIError(
            503,
            {
                "status": "UNTRUSTED_PROVIDER_TEXT",
                "message": "secret provider response",
            },
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="WARNING",
        ) as captured:
            with self.assertRaises(ProviderUnavailableError):
                self.provider.generate(self.request)

        output = "\\n".join(captured.output)
        self.assertIn("provider_status=unknown", output)
        self.assertNotIn("UNTRUSTED_PROVIDER_TEXT", output)
        self.assertNotIn("secret provider response", output)

    def test_counts_tokens_with_system_instruction_and_mapped_messages(self):
        self.client.models.count_tokens.return_value = Mock(total_tokens=42)

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
                ConversationMessage(role="assistant", content="Hi"),
            ),
            system_instruction="You are NexaMind.",
        )

        result = self.provider.count_tokens(request)

        self.assertEqual(result, TokenCountResult(total_tokens=42))

        self.client.models.count_tokens.assert_called_once()
        call = self.client.models.count_tokens.call_args

        self.assertEqual(call.kwargs["model"], "gemini-3.8-flash")
        self.assertNotIn("config", call.kwargs)

        contents = call.kwargs["contents"]

        self.assertEqual(
            [item.role for item in contents],
            ["user", "user", "model"],
        )
        self.assertEqual(
            contents[0].parts[0].text,
            "You are NexaMind.",
        )
        self.assertEqual(contents[1].parts[0].text, "Hello")
        self.assertEqual(contents[2].parts[0].text, "Hi")

    def test_translates_token_count_timeout(self):
        self.client.models.count_tokens.side_effect = (
            httpx2.ReadTimeout("timeout")
        )

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        with self.assertRaises(ProviderTimeoutError):
            self.provider.count_tokens(request)

    def test_translates_token_count_connection_error(self):
        self.client.models.count_tokens.side_effect = (
            httpx2.ConnectError("connection failed")
        )

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        with self.assertRaises(ProviderError):
            self.provider.count_tokens(request)

    def test_translates_token_count_api_error(self):
        self.client.models.count_tokens.side_effect = errors.APIError(
            500,
            {"message": "internal provider error"},
        )

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        with self.assertRaises(ProviderError):
            self.provider.count_tokens(request)


    def test_logs_sanitized_token_count_error(self):
        self.client.models.count_tokens.side_effect = errors.APIError(
            503,
            {
                "status": "UNAVAILABLE",
                "message": "secret token-count response",
            },
        )

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        with self.assertLogs(
            "apps.ai.providers.gemini",
            level="WARNING",
        ) as captured:
            with self.assertRaises(ProviderUnavailableError):
                self.provider.count_tokens(request)

        output = "\\n".join(captured.output)
        self.assertIn("operation=count_tokens", output)
        self.assertIn("http_status=503", output)
        self.assertIn("provider_status=UNAVAILABLE", output)
        self.assertNotIn("secret token-count response", output)

    def test_rejects_missing_token_count(self):
        self.client.models.count_tokens.return_value = Mock(
            total_tokens=None,
        )

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        with self.assertRaises(ProviderResponseError):
            self.provider.count_tokens(request)

    def test_rejects_negative_token_count(self):
        self.client.models.count_tokens.return_value = Mock(
            total_tokens=-1,
        )

        request = TokenCountRequest(
            messages=(
                ConversationMessage(role="user", content="Hello"),
            ),
            system_instruction="You are NexaMind.",
        )

        with self.assertRaises(ProviderResponseError):
            self.provider.count_tokens(request)

    def test_does_not_close_injected_client(self):
        self.provider.close()

        self.client.close.assert_not_called()

    def test_closes_owned_http_client_once(self):
        provider, _, _ = self.make_transport_provider(
            [(200, self.generation_payload())]
        )
        http_client = provider._http_client
        original_close = http_client.close
        close_calls = []

        def close_once():
            close_calls.append(None)
            original_close()

        http_client.close = close_once
        provider.close()
        provider.close()

        self.assertEqual(len(close_calls), 1)

    def test_closes_owned_http_client_if_sdk_client_creation_fails(self):
        http_client = _create_instrumented_httpx_client(
            transport=httpx2.MockTransport(lambda request: httpx2.Response(200)),
        )
        original_close = http_client.close
        close_calls = []

        def close_once():
            close_calls.append(None)
            original_close()

        http_client.close = close_once
        with patch(
            "apps.ai.providers.gemini._create_instrumented_httpx_client",
            return_value=http_client,
        ), patch(
            "apps.ai.providers.gemini.genai.Client",
            side_effect=RuntimeError("synthetic construction failure"),
        ):
            with self.assertRaisesRegex(RuntimeError, "synthetic construction failure"):
                GeminiProvider(config=self.config)

        self.assertEqual(len(close_calls), 1)
