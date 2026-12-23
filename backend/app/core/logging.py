"""
Centralized Logging Configuration

Configures Loguru as the single logging backend for the entire application:
- Intercepts stdlib `logging` so third-party libraries (uvicorn, sqlalchemy,
  alembic, etc.) flow through Loguru with consistent formatting.
- Supports text (human-readable) and JSON (structured) output formats.
- Adds file logging with rotation and retention.
- Initializes Sentry SDK when SENTRY_ENABLED is set.
- Provides request-scoped context (request_id) for log correlation.
"""

import json as _json
import logging
import os
import re
import sys
import threading
import traceback
import uuid
from collections import OrderedDict
from contextvars import ContextVar
from types import FrameType
from typing import TYPE_CHECKING, Any, Dict, Optional
from urllib.parse import urlsplit

import httpx
from loguru import logger

if TYPE_CHECKING:
    from sentry_sdk.types import Event, Hint

# Context variable for per-request ID, accessible from any async task
request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")

# Some provider APIs authenticate with credentials in the query string — the
# TargetSolutions Training Records API takes ``key`` and ``secret`` as URL
# parameters and offers no header alternative. httpx logs every request URL at
# INFO, and Sentry's httpx integration records the raw query on breadcrumbs and
# spans, so without this both would carry a live credential.
_SENSITIVE_QUERY_PARAM = re.compile(
    r"(?:^|(?<=[?&]))"
    r"(key|secret|api_key|apikey|access_token|token|password)"
    r"=[^&#\s\"']*",
    re.IGNORECASE,
)
REDACTED_QUERY_VALUE = "[REDACTED]"


def redact_url_secrets(text: str) -> str:
    """Replace credential-bearing query parameter values in a URL or query."""
    return _SENSITIVE_QUERY_PARAM.sub(
        lambda m: f"{m.group(1)}={REDACTED_QUERY_VALUE}", text
    )


# An incoming-webhook address is a credential: whoever holds it can post to the
# channel, and it carries its token in the path, which the query-string rule
# above does not read. Subdomains of each are included.
_WEBHOOK_HOSTS = (
    "hooks.slack.com",
    "hooks.slack-gov.com",
    "discord.com",
    "discordapp.com",
    "webhook.office.com",
    "outlook.office.com",
    "logic.azure.com",
    "powerplatform.com",
)
# A generic webhook can point anywhere, so its sender names each host before
# posting to it. Bounded: the oldest host is dropped once this many are held.
_MAX_REMEMBERED_WEBHOOK_HOSTS = 256
_remembered_webhook_hosts: "OrderedDict[str, None]" = OrderedDict()
_remembered_webhook_hosts_lock = threading.Lock()
_URL = re.compile(r"https?://[^\s\"'<>]+", re.IGNORECASE)


def _is_webhook_host(host: str) -> bool:
    if any(host == known or host.endswith(f".{known}") for known in _WEBHOOK_HOSTS):
        return True
    with _remembered_webhook_hosts_lock:
        return host in _remembered_webhook_hosts


def _redact_webhook_url(match: "re.Match[str]") -> str:
    try:
        parts = urlsplit(match.group(0))
        host = (parts.hostname or "").lower()
    except ValueError:
        return f"{REDACTED_QUERY_VALUE} (unreadable URL)"
    if not _is_webhook_host(host):
        return match.group(0)
    return f"{parts.scheme}://{host}/{REDACTED_QUERY_VALUE}"


def redact_outbound_secrets(text: str) -> str:
    """``redact_url_secrets``, plus everything after the host of a webhook URL.

    For log lines and error reports only. ``redact_url_secrets`` also decides
    whether a training provider's address holds a credential, and a provider
    on the same host as a department's webhook must not start failing that.
    """
    return redact_url_secrets(_URL.sub(_redact_webhook_url, text))


# The anonymous side of the suggestion box: submitting, and following up with a
# key. SuggestionService rounds these to noon so a submission cannot be lined up
# against a member's sign-in; an access-log line with the exact second — and,
# from uvicorn, the client address — would undo that. Nothing logs these as
# requests. frontend/nginx.conf and infrastructure/nginx/nginx.conf carry the
# same pattern for the proxy's own logs and must be kept in step with it.
UNLOGGED_PATH = re.compile(
    r"^/api/v1/suggestions/(?:boxes/[^/]+/submissions$|follow-up/)"
)


def is_unlogged_path(path: str) -> bool:
    return UNLOGGED_PATH.match(path) is not None


# Unlike the suggestion-box routes, ballot routes still report errors.
_BALLOT_SUBMISSION_PATH = re.compile(
    r"^/api/v1/elections/[^/]+/(?:ballot|vote(?:/bulk)?|proxy-vote)/?$"
)


def is_unlogged_access_path(path: str) -> bool:
    return is_unlogged_path(path) or _BALLOT_SUBMISSION_PATH.fullmatch(path) is not None


class _DropUnloggedAccessFilter(logging.Filter):
    """Drop uvicorn access lines for private submission routes.

    uvicorn formats the line as ``'%s - "%s %s HTTP/%s" %d'`` with the path and
    query as the third argument, so the path is read from there rather than
    parsed back out of the rendered message.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str):
            return not is_unlogged_access_path(args[2].split("?", 1)[0])
        return True


class _RedactUrlSecretsFilter(logging.Filter):
    """Redact URL-borne credentials from a stdlib log record's message."""

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        redacted = redact_outbound_secrets(message)
        if redacted != message:
            record.msg = redacted
            record.args = None
        return True


def install_httpx_url_redaction() -> None:
    """Attach the redaction filter to httpx's request logger (idempotent).

    Called from logging setup and again by the modules that put credentials in
    a URL, because a worker process may never run ``setup_logging``.
    """
    httpx_logger = logging.getLogger("httpx")
    if not any(isinstance(f, _RedactUrlSecretsFilter) for f in httpx_logger.filters):
        httpx_logger.addFilter(_RedactUrlSecretsFilter())


def protect_webhook_url(url: str) -> None:
    """Keep ``url``'s path out of the logs; call before sending to it."""
    install_httpx_url_redaction()
    hosts = {(urlsplit(url).hostname or "").lower()}
    try:
        # httpx logs an international host name in its ASCII ("xn--") form.
        hosts.add(httpx.URL(url).raw_host.decode("ascii").lower())
    except httpx.InvalidURL:
        # httpx refuses to send to this address, so it will not log it either.
        pass
    with _remembered_webhook_hosts_lock:
        for host in sorted(hosts - {""}):
            _remembered_webhook_hosts[host] = None
            _remembered_webhook_hosts.move_to_end(host)
        while len(_remembered_webhook_hosts) > _MAX_REMEMBERED_WEBHOOK_HOSTS:
            _remembered_webhook_hosts.popitem(last=False)


def _redact_http_data(data: Optional[Dict[str, Any]]) -> None:
    """Sentry's httpx integration records the address as ``url`` (no query)
    and the query as ``http.query``."""
    if not data:
        return
    for key in ("url", "http.query"):
        if isinstance(data.get(key), str):
            data[key] = redact_outbound_secrets(data[key])


def _sentry_before_breadcrumb(
    crumb: Dict[str, Any], hint: Dict[str, Any]
) -> Dict[str, Any]:
    _redact_http_data(crumb.get("data"))
    if isinstance(crumb.get("message"), str):
        crumb["message"] = redact_outbound_secrets(crumb["message"])
    return crumb


# Sentry attaches each stack frame's local variables to an error event. In a
# failed provider request those include the query-parameter dict and httpx's
# request object, so a credential would leave the building with the traceback.
# Sentry's own scrubber covers names like "api_key" but not a bare "key".
_SENSITIVE_VARIABLE_NAMES = frozenset(
    {
        "key",
        "secret",
        "api_key",
        "apikey",
        "api_secret",
        "client_secret",
        "access_token",
        "accesstoken",
        "token",
        "password",
    }
)


def _scrub_credentials(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            k: (
                REDACTED_QUERY_VALUE
                if isinstance(k, str) and k.lower() in _SENSITIVE_VARIABLE_NAMES
                else _scrub_credentials(v)
            )
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_scrub_credentials(v) for v in value]
    if isinstance(value, str):
        return redact_outbound_secrets(value)
    return value


def _sentry_before_send(event: "Event", hint: "Hint") -> "Event":
    scrubbed: "Event" = _scrub_credentials(event)
    return scrubbed


def _sentry_before_send_transaction(event: "Event", hint: "Hint") -> "Event":
    # Typed as a list or an AnnotatedValue (Sentry's marker for a trimmed
    # payload); only a list holds spans to redact.
    spans = event.get("spans")
    if isinstance(spans, list):
        for span in spans:
            data = span.get("data")
            if isinstance(data, dict):
                _redact_http_data(data)
            # httpx spans are titled "POST <address>".
            description = span.get("description")
            if isinstance(description, str):
                span["description"] = redact_outbound_secrets(description)
    return event


# ------------------------------------------------------------------
# Single-line text output
# ------------------------------------------------------------------

# The text sinks write each record as one line, so a line break inside a
# message starts what reads as a new record: a search term of
# "bob\nINFO | Admin login succeeded" plants a forged entry in the log an
# incident is reconstructed from. Escaping at the sink covers every call site,
# including values reaching Loguru from intercepted stdlib loggers. The JSON
# sink needs none of this — json.dumps already escapes control characters.
#
# U+0085, U+2028 and U+2029 are included because str.splitlines() and many log
# viewers break on them. Tab is left alone: it cannot end a line. A traceback is
# untouched: it arrives through {exception}, not through the message.
_LINE_BREAK_ESCAPES = {0x0A: "\\n", 0x0D: "\\r"}
_CONTROL_CHAR_ESCAPES: Dict[int, str] = {
    code: _LINE_BREAK_ESCAPES.get(code, f"\\x{code:02x}")
    for code in [*range(0x20), 0x7F, 0x85]
    if code != 0x09
}
_CONTROL_CHAR_ESCAPES[0x2028] = "\\u2028"
_CONTROL_CHAR_ESCAPES[0x2029] = "\\u2029"

# A top-level record key rather than one under "extra": the record a format
# function receives is the one every later handler sees, and Sentry's Loguru
# handler forwards each "extra" key as a log attribute.
_SINGLE_LINE_KEY = "single_line_message"

_STDOUT_TEXT_FORMAT = (
    "<green>{time:YYYY-MM-DD HH:mm:ss}</green> | "
    "<level>{level: <8}</level> | "
    "<cyan>{name}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - "
    "<level>{" + _SINGLE_LINE_KEY + "}</level>"
)

# Loguru's own default layout, which app.log used before it had a format.
_FILE_TEXT_FORMAT = (
    "<green>{time:YYYY-MM-DD HH:mm:ss.SSS}</green> | "
    "<level>{level: <8}</level> | "
    "<cyan>{name}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - "
    "<level>{" + _SINGLE_LINE_KEY + "}</level>"
)


def escape_log_message(message: str) -> str:
    """Render line breaks and other control characters as visible escapes."""
    return message.translate(_CONTROL_CHAR_ESCAPES)


def _single_line_format(template: str):
    """Build a Loguru format function that prints the escaped message.

    A function rather than a string because the escaped text has to be computed
    per record; a format function must also supply the trailing newline and
    ``{exception}`` that Loguru appends to a string format on its own.
    """
    line = template + "\n{exception}"

    def _format(record: Dict[str, Any]) -> str:
        record[_SINGLE_LINE_KEY] = escape_log_message(record["message"])
        return line

    return _format


def setup_logging(
    log_level: str = "INFO",
    log_format: str = "text",
    environment: str = "development",
) -> None:
    """
    Configure Loguru and intercept stdlib logging.

    Call once at application startup, before any other module emits logs.

    Args:
        log_level: Minimum log level for production (DEBUG is forced in dev).
        log_format: "text" for human-readable, "json" for structured output.
        environment: "development", "staging", or "production".
    """
    # 1. Remove default Loguru handler
    logger.remove()

    effective_level = log_level if environment == "production" else "DEBUG"

    # 2. Add stdout handler (text or JSON)
    if log_format == "json":
        logger.add(
            _json_sink,
            level=effective_level,
            colorize=False,
            diagnose=False,
        )
    else:
        logger.add(
            sys.stdout,
            format=_single_line_format(_STDOUT_TEXT_FORMAT),
            level=effective_level,
            diagnose=False,
        )

    # 3. Add file logging (optional – failure does not block startup)
    _logs_dir = os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
        "logs",
    )
    try:
        os.makedirs(_logs_dir, mode=0o750, exist_ok=True)
        _log_path = os.path.join(_logs_dir, "app.log")
        logger.add(
            _log_path,
            format=_single_line_format(_FILE_TEXT_FORMAT),
            rotation="500 MB",
            retention="30 days",
            compression="gz",
            level="INFO",
            diagnose=False,
        )
        # Restrict log file permissions to owner read/write only
        if os.path.exists(_log_path):
            os.chmod(_log_path, 0o640)
    except OSError:
        logger.debug("Could not set up file logging – stdout only")

    # 4. Intercept stdlib logging → Loguru
    _intercept_stdlib_logging()


# ------------------------------------------------------------------
# JSON sink
# ------------------------------------------------------------------


def _json_sink(message) -> None:
    """Write a single structured JSON line to stdout."""
    record = message.record
    log_entry = {
        "timestamp": record["time"].isoformat(),
        "level": record["level"].name,
        "message": record["message"],
        "module": record["name"],
        "function": record["function"],
        "line": record["line"],
        "request_id": request_id_ctx.get("-"),
    }
    exception = record["exception"]
    if exception:
        log_entry["exception"] = "".join(
            traceback.format_exception(
                exception.type, exception.value, exception.traceback
            )
        )
    print(_json.dumps(log_entry), flush=True)


# ------------------------------------------------------------------
# Stdlib interception
# ------------------------------------------------------------------
class _InterceptHandler(logging.Handler):
    """Route stdlib log records into Loguru."""

    def emit(self, record: logging.LogRecord) -> None:
        # Map stdlib level to Loguru level
        level: str | int
        try:
            level = logger.level(record.levelname).name
        except ValueError:
            level = record.levelno

        # Find the caller frame that originated the log call
        frame: FrameType | None = logging.currentframe()
        depth = 2
        while frame and frame.f_code.co_filename == logging.__file__:
            frame = frame.f_back
            depth += 1

        logger.opt(depth=depth, exception=record.exc_info).log(
            level, record.getMessage()
        )


def _intercept_stdlib_logging() -> None:
    """
    Replace the root handler so every stdlib logger (uvicorn, sqlalchemy,
    alembic, etc.) is routed through Loguru.
    """
    logging.basicConfig(handlers=[_InterceptHandler()], level=0, force=True)

    # Explicitly intercept well-known noisy loggers
    for name in (
        "uvicorn",
        "uvicorn.access",
        "uvicorn.error",
        "sqlalchemy",
        "sqlalchemy.engine",
        "alembic",
        "fastapi",
    ):
        lib_logger = logging.getLogger(name)
        lib_logger.handlers = [_InterceptHandler()]
        lib_logger.propagate = False

    access_logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, _DropUnloggedAccessFilter) for f in access_logger.filters):
        access_logger.addFilter(_DropUnloggedAccessFilter())

    install_httpx_url_redaction()


# ------------------------------------------------------------------
# Sentry integration
# ------------------------------------------------------------------
def setup_sentry(
    sentry_dsn: str,
    environment: str = "development",
    version: str = "0.0.0",
) -> None:
    """
    Initialize the Sentry SDK for error tracking.

    Only call when SENTRY_ENABLED is True and SENTRY_DSN is set.
    """
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration
        from sentry_sdk.integrations.loguru import (
            LoguruBreadcrumbHandler,
            LoguruEventHandler,
            LoguruIntegration,
            loguru_sentry_logs_handler,
        )
        from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration

        class _SafeLoguruIntegration(LoguruIntegration):
            """Install Sentry handlers without rendering exception locals."""

            @staticmethod
            def setup_once() -> None:
                if LoguruIntegration.level is not None:
                    logger.add(
                        LoguruBreadcrumbHandler(level=LoguruIntegration.level),
                        level=LoguruIntegration.level,
                        format=LoguruIntegration.breadcrumb_format,
                        diagnose=False,
                    )

                if LoguruIntegration.event_level is not None:
                    logger.add(
                        LoguruEventHandler(level=LoguruIntegration.event_level),
                        level=LoguruIntegration.event_level,
                        format=LoguruIntegration.event_format,
                        diagnose=False,
                    )

                if LoguruIntegration.sentry_logs_level is not None:
                    logger.add(
                        loguru_sentry_logs_handler,
                        level=LoguruIntegration.sentry_logs_level,
                        diagnose=False,
                    )

        sentry_sdk.init(
            dsn=sentry_dsn,
            environment=environment,
            release=f"the-logbook@{version}",
            traces_sample_rate=0.2 if environment == "production" else 1.0,
            profiles_sample_rate=0.1 if environment == "production" else 0.0,
            integrations=[
                FastApiIntegration(),
                SqlalchemyIntegration(),
                _SafeLoguruIntegration(),
            ],
            send_default_pii=False,
            # Frame locals hold decrypted ORM values (screening notes, emergency
            # contacts); the scrubber only knows credential names, so keep them out.
            include_local_variables=False,
            before_send=_sentry_before_send,
            before_breadcrumb=_sentry_before_breadcrumb,
            before_send_transaction=_sentry_before_send_transaction,
        )
        logger.info("Sentry SDK initialized")
    except Exception as e:
        logger.warning(f"Failed to initialize Sentry SDK: {e}")


# ------------------------------------------------------------------
# Request-ID helpers
# ------------------------------------------------------------------
def generate_request_id() -> str:
    """Generate a new UUID4 request ID and store it in the context var."""
    rid = uuid.uuid4().hex[:16]
    request_id_ctx.set(rid)
    return rid
