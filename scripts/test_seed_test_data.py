"""seed_test_data.py signs in the way the API does: cookies and a CSRF header.

It read an access token from the sign-in answer, which has not held one since
sessions moved to httpOnly cookies, so it stopped at its first step.
"""

import importlib.util
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

try:
    import requests  # noqa: F401 - the script cannot be loaded without it
except ImportError:
    requests = None

SCRIPT = Path(__file__).with_name("seed_test_data.py")


class FakeApi(BaseHTTPRequestHandler):
    """Signs in with cookies and refuses a change without the CSRF header."""

    records = 0

    def log_message(self, *_args):
        pass

    def _answer(self, status, body, cookies=()):
        self.send_response(status)
        for cookie in cookies:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        if self.path.endswith("/auth/login"):
            self._answer(
                200,
                {"user_id": "u1"},
                ("access_token=a; Path=/; HttpOnly", "csrf_token=c1; Path=/"),
            )
        elif (
            "access_token=a" not in self.headers.get("Cookie", "")
            or self.headers.get("X-CSRF-Token") != "c1"
        ):
            self._answer(403, {"detail": "CSRF"})
        elif self.path.endswith("/training/records"):
            type(self).records += 1
            # Every third one is refused, and must not be counted.
            self._answer(422 if type(self).records % 3 == 0 else 201, {"id": "r"})
        else:
            self._answer(201, {"id": "x"})


@unittest.skipUnless(requests, "needs the requests package")
class SeedTestDataTests(unittest.TestCase):
    def setUp(self):
        FakeApi.records = 0
        server = HTTPServer(("127.0.0.1", 0), FakeApi)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        spec = importlib.util.spec_from_file_location("seed_test_data", SCRIPT)
        self.seed = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.seed)
        self.seed.API = f"http://127.0.0.1:{server.server_port}/api/v1"

    def test_it_signs_in_and_reports_what_was_saved(self):
        with mock.patch("builtins.print"):
            self.seed.login()
            user = self.seed.create_member(1)
            assert user is not None
            saved = self.seed.create_training_records(user)

        assert FakeApi.records >= 3
        assert saved == FakeApi.records - FakeApi.records // 3

    def test_it_looks_for_the_backend_on_its_own_port(self):
        assert ":3001" in self.seed.BASE_URL


if __name__ == "__main__":
    unittest.main()
