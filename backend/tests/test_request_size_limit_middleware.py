"""RequestSizeLimitMiddleware: an over-limit body is a 413 on both paths.

A body whose declared Content-Length exceeds the cap is refused before it is
read. A body that only crosses the cap while streaming (chunked, or a
dishonest Content-Length) must also be a 413 — not the 400 "error parsing the
body" FastAPI produces for the disconnect the middleware hands it — so a
client can tell an oversized file from malformed input. A real peer
disconnect is not an oversized body and must not be reported as one.
"""

import json

import httpx
import pytest
from fastapi import FastAPI, File, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from starlette.requests import ClientDisconnect

from app.core.security_middleware import RequestSizeLimitMiddleware

pytestmark = pytest.mark.unit

LIMIT = 400
TOO_LARGE = {"detail": "Request body too large"}
ORIGIN = "https://app.example.org"


def _build_app() -> RequestSizeLimitMiddleware:
    app = FastAPI()

    @app.post("/upload")
    async def upload(file: UploadFile = File(...)):
        return {"size": len(await file.read())}

    @app.post("/json")
    async def json_body(payload: dict):
        return {"keys": sorted(payload)}

    @app.post("/swallow")
    async def swallow(request: Request):
        # An endpoint that treats a disconnect as "nothing more to read" and
        # answers anyway must not turn an oversized body into a success.
        try:
            body = await request.body()
        except ClientDisconnect:
            body = b""
        return {"size": len(body)}

    # Same order as main.py: CORS inside the size limiter.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[ORIGIN],
        allow_credentials=True,
        allow_methods=["POST"],
    )
    return RequestSizeLimitMiddleware(app, max_body_size=LIMIT)


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=_build_app()), base_url="http://test"
    )


def _multipart(file_bytes: bytes) -> tuple[bytes, str]:
    request = httpx.Request(
        "POST",
        "http://test/upload",
        files={"file": ("a.bin", file_bytes, "application/octet-stream")},
    )
    return request.read(), request.headers["content-type"]


async def _stream(body: bytes, chunk: int = 16):
    for start in range(0, len(body), chunk):
        yield body[start : start + chunk]


class TestOversizedBodyIs413OnBothPaths:
    async def test_declared_oversized_multipart_upload_is_413(self):
        body, content_type = _multipart(b"x" * 1000)
        async with _client() as client:
            response = await client.post(
                "/upload", content=body, headers={"content-type": content_type}
            )
        assert response.status_code == 413
        assert response.json() == TOO_LARGE

    async def test_streamed_oversized_multipart_upload_is_413(self):
        body, content_type = _multipart(b"x" * 1000)
        async with _client() as client:
            response = await client.post(
                "/upload",
                content=_stream(body),
                headers={"content-type": content_type},
            )
        assert "content-length" not in response.request.headers
        assert response.status_code == 413
        assert response.json() == TOO_LARGE

    async def test_streamed_oversized_json_is_413(self):
        body = json.dumps({"k": "v" * 1000}).encode()
        async with _client() as client:
            response = await client.post(
                "/json",
                content=_stream(body),
                headers={"content-type": "application/json"},
            )
        assert response.status_code == 413
        assert response.json() == TOO_LARGE

    async def test_dishonest_content_length_is_413(self):
        # The header claims less than the cap; the bytes sent exceed it.
        body = json.dumps({"k": "v" * 1000}).encode()
        async with _client() as client:
            response = await client.post(
                "/json",
                content=_stream(body),
                headers={
                    "content-type": "application/json",
                    "content-length": "10",
                },
            )
        assert response.status_code == 413
        assert response.json() == TOO_LARGE

    async def test_oversized_stream_is_413_even_when_endpoint_swallows_disconnect(
        self,
    ):
        async with _client() as client:
            response = await client.post("/swallow", content=_stream(b"x" * 1000))
        assert response.status_code == 413
        assert response.json() == TOO_LARGE

    async def test_streamed_413_keeps_cors_headers_for_allowed_origin(self):
        async with _client() as client:
            response = await client.post(
                "/json",
                content=_stream(json.dumps({"k": "v" * 1000}).encode()),
                headers={"content-type": "application/json", "origin": ORIGIN},
            )
        assert response.status_code == 413
        assert response.headers["access-control-allow-origin"] == ORIGIN
        assert response.headers["access-control-allow-credentials"] == "true"
        assert response.json() == TOO_LARGE

    async def test_streamed_body_within_limit_is_served(self):
        body, content_type = _multipart(b"x" * 4)
        assert len(body) <= LIMIT
        async with _client() as client:
            response = await client.post(
                "/upload",
                content=_stream(body),
                headers={"content-type": content_type},
            )
        assert response.status_code == 200
        assert response.json() == {"size": 4}


async def _drive(app, messages: list[dict]) -> tuple[list[dict], int]:
    """Run ``app`` with a raw ASGI receive that plays ``messages`` in order."""
    sent: list[dict] = []
    calls = 0

    async def receive():
        nonlocal calls
        calls += 1
        if calls <= len(messages):
            return messages[calls - 1]
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/json",
        "raw_path": b"/json",
        "query_string": b"",
        "root_path": "",
        "headers": [(b"content-type", b"application/json")],
        "client": ("127.0.0.1", 1234),
        "server": ("test", 80),
    }
    await app(scope, receive, send)
    return sent, calls


class TestStreamingPathStopsAndStaysDistinct:
    async def test_real_peer_disconnect_is_not_reported_as_too_large(self):
        sent, _ = await _drive(
            _build_app(),
            [
                {"type": "http.request", "body": b'{"k":', "more_body": True},
                {"type": "http.disconnect"},
            ],
        )
        start = next(m for m in sent if m["type"] == "http.response.start")
        assert start["status"] != 413
        body = b"".join(
            m.get("body", b"") for m in sent if m["type"] == "http.response.body"
        )
        assert b"Request body too large" not in body

    async def test_body_is_not_read_past_the_cap(self):
        chunks = [
            {"type": "http.request", "body": b"x" * 300, "more_body": True}
            for _ in range(10)
        ]

        async def reads_until_disconnect(scope, receive, send):
            # A consumer that keeps calling receive after the disconnect.
            for _ in range(10):
                await receive()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

        sent, calls = await _drive(
            RequestSizeLimitMiddleware(reads_until_disconnect, max_body_size=LIMIT),
            chunks,
        )
        # 300 + 300 crosses the 400-byte cap on the second chunk; nothing after it
        # is pulled from the client.
        assert calls == 2
        start = next(m for m in sent if m["type"] == "http.response.start")
        assert start["status"] == 413
        assert [m for m in sent if m["type"] == "http.response.start"] == [start]

    async def test_response_already_started_is_left_alone(self):
        # Once the app has begun answering, a 413 can no longer be sent; the
        # app's own response goes out unchanged and only once.
        async def answers_then_reads(scope, receive, send):
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await receive()
            await receive()
            await send({"type": "http.response.body", "body": b"partial"})

        sent, calls = await _drive(
            RequestSizeLimitMiddleware(answers_then_reads, max_body_size=LIMIT),
            [
                {"type": "http.request", "body": b"x" * 300, "more_body": True}
                for _ in range(3)
            ],
        )
        assert calls == 2
        assert [m.get("status") for m in sent] == [200, None]
        assert sent[1]["body"] == b"partial"
