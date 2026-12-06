"""
Deterministic Gemini-compatible HTTP stub for local E2E tests.

Binds only to 127.0.0.1. It never forwards requests to Google.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json


HOST = "127.0.0.1"
PORT = 8765


class GeminiStubHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/healthz":
            self._send_json(200, {"status": "ok"})
            return
        self._send_json(404, {"error": "not_found"})

    def do_POST(self):
        content_length = int(self.headers.get("Content-Length", "0"))
        if content_length < 0 or content_length > 2_000_000:
            self._send_json(413, {"error": "request_too_large"})
            return

        # Read the request to exercise the real SDK HTTP serialization path.
        raw_body = self.rfile.read(content_length)
        try:
            json.loads(raw_body or b"{}")
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "invalid_json"})
            return

        if ":countTokens" in self.path:
            self._send_json(200, {"totalTokens": 42})
            return

        if ":generateContent" in self.path:
            self._send_json(
                200,
                {
                    "candidates": [
                        {
                            "content": {
                                "role": "model",
                                "parts": [
                                    {"text": "NexaMind E2E response"}
                                ],
                            },
                            "finishReason": "STOP",
                        }
                    ],
                    "usageMetadata": {
                        "promptTokenCount": 42,
                        "candidatesTokenCount": 5,
                        "totalTokenCount": 47,
                    },
                    "modelVersion": "gemini-e2e",
                    "responseId": "nexamind-e2e-response",
                },
            )
            return

        self._send_json(404, {"error": "unsupported_endpoint"})

    def log_message(self, format_string, *args):
        # Avoid logging request bodies, credentials, or user message content.
        return


def main():
    server = ThreadingHTTPServer((HOST, PORT), GeminiStubHandler)
    print(f"Local Gemini E2E stub listening on http://{HOST}:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
