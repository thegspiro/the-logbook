"""A webhook address is a credential, and httpx logs every address it calls.

Slack, Discord, Teams and generic webhook URLs carry their token in the path,
which the query-string redaction does not read, so each delivery wrote the
token to stdout and ``logs/app.log`` (INT2-28).
"""

import logging
from unittest.mock import patch

import httpx
import pytest

from app.core import logging as logging_config
from app.core.logging import (
    _sentry_before_breadcrumb,
    _sentry_before_send,
    _sentry_before_send_transaction,
    protect_webhook_url,
    redact_outbound_secrets,
    redact_url_secrets,
)
from app.services.integration_services import (
    discord_service,
    slack_service,
    teams_service,
    webhook_service,
)

pytestmark = pytest.mark.unit

TOKEN = "T0KEN-in-the-path"


@pytest.fixture(autouse=True)
def _no_remembered_hosts():
    with patch.dict(logging_config._remembered_webhook_hosts, clear=True):
        yield


@pytest.fixture
def httpx_lines():
    lines: list[str] = []

    class _Capture(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    httpx_logger = logging.getLogger("httpx")
    handler = _Capture()
    previous = httpx_logger.level
    httpx_logger.addHandler(handler)
    httpx_logger.setLevel(logging.INFO)
    yield lines
    httpx_logger.removeHandler(handler)
    httpx_logger.setLevel(previous)


@pytest.mark.parametrize(
    "url",
    [
        f"https://hooks.slack.com/services/T1/B1/{TOKEN}",
        f"https://hooks.slack-gov.com/services/T1/B1/{TOKEN}",
        f"https://discord.com/api/webhooks/1/{TOKEN}",
        f"https://canary.discord.com/api/webhooks/1/{TOKEN}",
        f"https://acme.webhook.office.com/webhookb2/{TOKEN}/IncomingWebhook/x",
        f"https://outlook.office.com/webhook/{TOKEN}",
        f"https://prod-1.westus.logic.azure.com:443/workflows/x?sig={TOKEN}",
        f"https://user:{TOKEN}@hooks.slack.com/services/x",
        f"HTTPS://HOOKS.SLACK.COM/services/{TOKEN}",
    ],
)
def test_a_known_webhook_host_keeps_only_its_host(url):
    line = redact_outbound_secrets(f'HTTP Request: POST {url} "HTTP/1.1 200 OK"')
    assert TOKEN not in line
    assert "/[REDACTED]" in line
    assert line.endswith('"HTTP/1.1 200 OK"')


@pytest.mark.parametrize(
    "url",
    [
        "https://api.example.com/v1/items?page=2",
        "https://nothooks.slack.com.example.org/services/x",
        "https://notdiscord.com/api/webhooks/1/x",
    ],
)
def test_other_addresses_are_left_alone(url):
    assert redact_outbound_secrets(url) == url


def test_a_generic_webhook_host_is_covered_once_named():
    url = f"https://hooks.zapier.com/hooks/catch/1/{TOKEN}"
    assert TOKEN in redact_outbound_secrets(url)
    protect_webhook_url(url)
    assert redact_outbound_secrets(url) == "https://hooks.zapier.com/[REDACTED]"
    # A training provider on the same host is still not read as a credential.
    assert redact_url_secrets(url) == url


@pytest.mark.parametrize(
    "logged", ["https://xn--bcher-kva.example", "https://bücher.example"]
)
def test_an_international_host_is_covered_as_typed_and_as_httpx_logs_it(logged):
    protect_webhook_url(f"https://Bücher.example/hook/{TOKEN}")
    assert redact_outbound_secrets(f"{logged}/hook/{TOKEN}") == f"{logged}/[REDACTED]"


def test_remembered_hosts_are_capped_and_the_oldest_goes_first():
    cap = logging_config._MAX_REMEMBERED_WEBHOOK_HOSTS
    for n in range(cap + 1):
        protect_webhook_url(f"https://h{n}.example.com/x")
    assert len(logging_config._remembered_webhook_hosts) == cap
    assert "x" in redact_outbound_secrets("https://h0.example.com/x").rsplit("/", 1)[1]
    assert redact_outbound_secrets("https://h1.example.com/x").endswith("[REDACTED]")


def _client(status: int = 200):
    return lambda *a, **k: httpx.AsyncClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(status, text="ok"))
    )


@pytest.mark.parametrize("status", [200, 500])
async def test_a_generic_delivery_does_not_log_its_path(httpx_lines, status):
    async def no_wait(_seconds):
        return None

    with (
        patch.object(webhook_service, "assert_outbound_url_safe"),
        patch.object(webhook_service, "create_integration_client", _client(status)),
        patch("asyncio.sleep", no_wait),
    ):
        await webhook_service.send_webhook(
            f"https://receiver.example.org/hook/{TOKEN}", "event.created", {}
        )
    assert httpx_lines
    assert all("receiver.example.org/[REDACTED]" in line for line in httpx_lines)
    assert TOKEN not in "".join(httpx_lines)


@pytest.mark.parametrize(
    ("module", "send", "url"),
    [
        (slack_service, "send_test_message", f"https://hooks.slack.com/{TOKEN}"),
        (discord_service, "send_test_message", f"https://discord.com/{TOKEN}"),
        (teams_service, "send_test_message", f"https://a.webhook.office.com/{TOKEN}"),
    ],
)
async def test_a_chat_delivery_does_not_log_its_path(httpx_lines, module, send, url):
    with (
        patch.object(module, "assert_outbound_url_safe"),
        patch.object(module, "create_integration_client", _client()),
    ):
        await getattr(module, send)(url)
    assert httpx_lines
    assert TOKEN not in "".join(httpx_lines)


def test_sentry_reports_do_not_carry_the_path():
    url = f"https://hooks.slack.com/services/{TOKEN}"
    crumb = _sentry_before_breadcrumb({"data": {"url": url}, "message": url}, {})
    event = _sentry_before_send({"message": f"POST {url} failed"}, {})
    transaction = _sentry_before_send_transaction(
        {"spans": [{"description": f"POST {url}", "data": {"url": url}}]}, {}
    )
    assert TOKEN not in str((crumb, event, transaction))
    assert "hooks.slack.com" in str(crumb)
