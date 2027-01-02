"""
Application Configuration

Uses pydantic-settings for environment variable management
with type validation and defaults.
"""

import ipaddress
from functools import lru_cache
from typing import get_args
from urllib.parse import quote, urlsplit

from loguru import logger
from pydantic import Field, PrivateAttr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _is_loopback_url(url: str) -> bool:
    """Whether *url*'s host can only be reached from this machine.

    A URL with no parseable host counts as loopback too: an emailed link built
    from it is just as unreachable for the recipient.
    """
    try:
        host = (urlsplit((url or "").strip()).hostname or "").lower()
    except ValueError:
        return True
    if not host:
        return True
    if host == "localhost" or host.endswith(".localhost"):
        return True
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        return False
    return addr.is_loopback or addr.is_unspecified


# Hostname suffixes that only resolve inside a local network. ``.local`` is
# mDNS (an Unraid box answers as ``tower.local``); ``.home.arpa`` is the
# RFC 8375 home-network zone; the rest are the conventional router and
# directory defaults. A public DNS name never ends in one of these.
_PRIVATE_NETWORK_SUFFIXES = (
    ".local",
    ".lan",
    ".internal",
    ".intranet",
    ".home.arpa",
    ".localdomain",
)


def _is_private_network_url(url: str) -> bool:
    """Whether *url* is reachable only from inside the station's own network.

    Distinct from loopback, which only this machine can open: a private
    address works for everyone at the station, so the app looks fine to the
    people setting it up, while every emailed link and logo is dead for a
    member reading on a phone at home. Covers private and link-local IPs,
    local-only DNS suffixes, and single-label names (``http://tower``), which
    only a local resolver can answer. Loopback is reported by
    ``_is_loopback_url`` and is not repeated here.
    """
    if _is_loopback_url(url):
        return False
    try:
        host = (urlsplit((url or "").strip()).hostname or "").lower()
    except ValueError:
        return False
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        return "." not in host or host.endswith(_PRIVATE_NETWORK_SUFFIXES)
    return addr.is_private or addr.is_link_local


_DEFAULT_PORTS = {"http": 80, "https": 443}


def normalize_endpoint_url(url: str) -> str:
    """The form two endpoint URLs are compared in: lowercase scheme and host,
    an explicit port, and the path without a trailing slash.

    Used for ``S3_ALLOWED_ENDPOINTS``, where the comparison is an exact match
    on this form — never a prefix or substring, which would let
    ``https://minio.example.org.attacker.net`` or ``…:9000@evil`` ride on a
    listed name. Raises ValueError for anything that is not an absolute
    http(s) URL with a host, or that carries credentials, a query or a
    fragment: none belongs in an endpoint, and credentials in one would be
    shown to administrators and written to logs.
    """
    try:
        parts = urlsplit((url or "").strip())
        port = parts.port
    except ValueError as exc:
        raise ValueError("not a valid URL") from exc
    scheme = parts.scheme.lower()
    if scheme not in _DEFAULT_PORTS:
        raise ValueError("must start with http:// or https://")
    host = parts.hostname
    if not host:
        raise ValueError("must name a host")
    if parts.username is not None or parts.password is not None:
        raise ValueError("must not contain a user name or password")
    if parts.query or parts.fragment:
        raise ValueError("must not contain a query or fragment")
    host_text = f"[{host}]" if ":" in host else host
    path = parts.path.rstrip("/")
    return f"{scheme}://{host_text}:{port or _DEFAULT_PORTS[scheme]}{path}"


# Settings that no longer do anything. pydantic-settings refuses an unknown
# key in a .env file, so deleting a setting outright would stop every
# installation whose .env still names it from booting. Each retired name is
# accepted, ignored and reported once instead.
RETIRED_SETTINGS: dict[str, str] = {
    "REFRESH_ROTATION_GRACE_SECONDS": (
        "the refresh-token grace window was removed on 2026-08-12; a reused "
        "refresh token always revokes the session"
    ),
    "REGISTRATION_REQUIRES_APPROVAL": (
        "nothing ever read it; a self-registered account is active at once, and "
        "REGISTRATION_ENABLED=false is how to keep registration closed"
    ),
    # Retired 2026-10-08 (CI3-33-4): declared and documented, read by nothing.
    "RATE_LIMIT_PER_MINUTE": (
        "each route's limit is fixed in security_middleware.py; "
        "RATE_LIMIT_ENABLED=false turns them all off outside production"
    ),
    # Retired 2026-12-23: it configured a second limiter that no route used.
    "RATE_LIMIT_DEFAULT": (
        "it never limited anything; each route's limit is fixed in "
        "security_middleware.py"
    ),
    "DB_POOL_MIN": "only DB_POOL_MAX reaches the connection pool",
    "STORAGE_TYPE": (
        "there is no installation-wide storage setting: uploads go to local "
        "disk under /app/uploads, or to a department's own S3 bucket chosen in "
        "its File Storage settings"
    ),
    "UPLOAD_DIR": (
        "every upload writer uses its own fixed path under /app/uploads; mount "
        "the uploads volume there"
    ),
    "MAX_FILE_SIZE": (
        "uploads are bounded by MAX_REQUEST_BODY_SIZE and by each feature's "
        "own limit"
    ),
}

# Names the root .env.example files hold for Docker Compose and the backup and
# database containers. backend/setup.sh and install.sh --traditional copy that
# file to backend/.env, where the refusal of unknown keys would stop the app
# from booting. Listed by name so that a mistyped setting is still refused.
COMPOSE_ONLY_SETTINGS: frozenset[str] = frozenset(
    {
        "BACKEND_PORT",
        "BACKEND_REDIS_PORT",
        "BACKUP_ENCRYPT_EXISTING",
        "BACKUP_RETENTION_DAYS",
        "BACKUP_RETENTION_MONTHS",
        "BACKUP_TIME",
        "COMPOSE_FILE",
        "COMPOSE_PROJECT_NAME",
        "DB_REQUIRE_TLS",
        "ELASTICSEARCH_PORT",
        "ELASTIC_PASSWORD",
        "FRONTEND_PORT",
        "LOGBOOK_CONTAINER_PREFIX",
        "MAILHOG_SMTP_PORT",
        "MAILHOG_UI_PORT",
        "MINIO_CONSOLE_PORT",
        "MINIO_PORT",
        "MINIO_ROOT_PASSWORD",
        "MINIO_ROOT_USER",
        "MYSQL_BINLOG_EXPIRE_SECONDS",
        "MYSQL_ROOT_PASSWORD",
        "NGINX_HTTPS_PORT",
        "NGINX_HTTP_PORT",
        "PGID",
        "PUBLIC_SITE_PORT",
        "PUID",
        "REDIS_HOST_PORT",
        "REDIS_REQUIRE_TLS",
        "TZ",
        "VERIFY_EVERY_N_BACKUPS",
    }
)


class Settings(BaseSettings):
    """
    Application settings loaded from environment variables
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
    )

    # ============================================
    # Application
    # ============================================
    APP_NAME: str = "The Logbook"
    VERSION: str = "1.0.0"
    ENVIRONMENT: str = "development"
    PORT: int = 3001
    DEBUG: bool = False

    # ============================================
    # Database - MySQL
    # ============================================
    DB_HOST: str = "localhost"
    DB_PORT: int = 3306
    DB_NAME: str = "intranet_db"
    DB_USER: str = "intranet_user"
    DB_PASSWORD: str = ""
    DB_SSL: bool = False
    # Path to CA certificate for verifying MySQL server identity over TLS.
    # Required when DB_SSL=True for full MITM protection.
    DB_SSL_CA: str = ""
    # Client certificate and key presented to MySQL (mutual TLS). Needed once
    # the server requires X.509 accounts; harmless before, so a deployment can
    # roll the certificate out ahead of the switch. Both or neither.
    DB_SSL_CERT: str = ""
    DB_SSL_KEY: str = ""
    DB_POOL_MAX: int = 10
    DB_ECHO: bool = False  # SQL logging
    DB_CHARSET: str = "utf8mb4"  # Use utf8mb4 for full Unicode support
    DB_CONNECT_TIMEOUT: int = 30  # Connection timeout in seconds
    DB_CONNECT_RETRIES: int = (
        40  # Number of connection retry attempts (supports ~10min cold MySQL init)
    )
    DB_CONNECT_RETRY_DELAY: int = (
        2  # Initial delay between retries (exponential backoff) - optimized for faster startup
    )
    DB_CONNECT_RETRY_MAX_DELAY: int = (
        15  # Maximum delay between retries (caps exponential backoff) - optimized for faster startup
    )

    @property
    def _db_credentials(self) -> str:
        """URL-encoded ``user:password`` for the DSN userinfo section.

        Credentials are percent-encoded because the userinfo section ends at
        the first unescaped ``@``. A password containing ``@`` — common in
        generated secrets — otherwise truncates the DSN and the driver reports
        the password remainder as the hostname, which reads as an unreachable
        server rather than a quoting problem. ``:``, ``/``, ``?`` and ``#``
        corrupt it the same way. ``quote`` with an empty ``safe`` set escapes
        every reserved character; a space becomes ``%20`` rather than the ``+``
        ``quote_plus`` would emit, which is not decoded back to a space here.
        """
        return f"{quote(self.DB_USER, safe='')}:{quote(self.DB_PASSWORD, safe='')}"

    @property
    def DATABASE_URL(self) -> str:
        """Construct async MySQL database URL"""
        return f"mysql+aiomysql://{self._db_credentials}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset={self.DB_CHARSET}"

    @property
    def SYNC_DATABASE_URL(self) -> str:
        """Construct synchronous MySQL database URL (for Alembic)"""
        return f"mysql+pymysql://{self._db_credentials}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset={self.DB_CHARSET}"

    def get_db_connect_args(self) -> dict:
        """Build connect_args dict including SSL context when DB_SSL is enabled.

        SEC: When DB_SSL=True, all traffic between the application and MySQL
        is encrypted.  If DB_SSL_CA is also set, the server certificate is
        verified against that CA (full MITM protection).  Without a CA the
        connection is still encrypted but the server identity is not verified
        (equivalent to MySQL ssl-mode=REQUIRED).
        """
        args: dict = {
            "connect_timeout": self.DB_CONNECT_TIMEOUT,
            # Every DATETIME is stored and read as UTC (see _stamp_utc in
            # app/core/database.py), but server_default=func.now() is
            # evaluated in the session's zone, which falls back to the MySQL
            # server's TZ (America/New_York in the shipped compose files).
            # Without this, created_at was stored as local wall-clock time and
            # read back as UTC, hours off from Python-written columns such as
            # approved_at.
            "init_command": "SET time_zone = '+00:00'",
        }
        if self.DB_SSL:
            import ssl

            ssl_ctx = ssl.create_default_context(
                cafile=self.DB_SSL_CA if self.DB_SSL_CA else None,
            )
            if not self.DB_SSL_CA:
                # Encrypt traffic but don't verify server certificate.
                # For full MITM protection, set DB_SSL_CA.
                ssl_ctx.check_hostname = False
                ssl_ctx.verify_mode = ssl.CERT_NONE
            if self.DB_SSL_CERT:
                ssl_ctx.load_cert_chain(self.DB_SSL_CERT, self.DB_SSL_KEY or None)
            args["ssl"] = ssl_ctx
        return args

    # ============================================
    # Redis
    # ============================================
    REDIS_HOST: str = "localhost"
    REDIS_PORT: int = 6379
    REDIS_PASSWORD: str | None = None
    REDIS_DB: int = 0
    REDIS_SSL: bool = False  # Use TLS for Redis connections (rediss:// scheme)
    REDIS_SSL_CA: str = ""  # Path to CA cert for Redis TLS verification
    # Client certificate and key presented to Redis (mutual TLS); both or neither.
    REDIS_SSL_CERT: str = ""
    REDIS_SSL_KEY: str = ""
    REDIS_TTL: int = 3600  # Default cache TTL in seconds
    REDIS_CONNECT_TIMEOUT: int = 5  # Connection timeout in seconds
    REDIS_CONNECT_RETRIES: int = 3  # Number of connection retry attempts
    REDIS_REQUIRED: bool = False  # If False, app starts even if Redis fails

    @property
    def REDIS_URL(self) -> str:
        """Construct Redis URL.

        SEC: When REDIS_SSL=True, uses the ``rediss://`` scheme so all
        traffic between the application and Redis is encrypted.
        """
        scheme = "rediss" if self.REDIS_SSL else "redis"
        if self.REDIS_PASSWORD:
            return f"{scheme}://:{self.REDIS_PASSWORD}@{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"
        return f"{scheme}://{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"

    # ============================================
    # Security
    # ============================================
    # CRITICAL: These MUST be set via environment variables.
    # Empty defaults force configuration — the app will refuse to start
    # until these are explicitly set (validated in validate_security_config).
    SECRET_KEY: str = ""
    # SEC: Only HS256 is accepted by decode_token(). Do not change without
    # updating the hardcoded allowlist in security.py:decode_token().
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = (
        30  # Short-lived access tokens (use refresh flow)
    )
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Password Policy
    PASSWORD_MIN_LENGTH: int = 12
    PASSWORD_MAX_LENGTH: int = 128  # Prevent Argon2 DoS with very long inputs
    PASSWORD_REQUIRE_UPPERCASE: bool = True
    PASSWORD_REQUIRE_LOWERCASE: bool = True
    PASSWORD_REQUIRE_NUMBERS: bool = True
    PASSWORD_REQUIRE_SPECIAL: bool = True

    # HIPAA-Related Security Settings (§164.312)
    HIPAA_SESSION_TIMEOUT_MINUTES: int = (
        15  # Automatic logoff after inactivity (§164.312(a)(2)(iii))
    )
    # Hours a session may live however active it is; 0 turns the cap off. Idle
    # time alone does not end a session that keeps refreshing, so without this a
    # stolen cookie that keeps being used never has to sign in again.
    SESSION_ABSOLUTE_MAX_HOURS: int = Field(default=12, ge=0)
    # Limits for a session its owner marked as a station kiosk (requires the
    # security.kiosk_session permission). 0 disables the limit.
    SESSION_KIOSK_ABSOLUTE_MAX_HOURS: int = Field(default=168, ge=0)
    SESSION_KIOSK_IDLE_TIMEOUT_MINUTES: int = Field(default=720, ge=0)
    # Limits for a member signed in at a shared station, which is a screen in a
    # room other people use. The idle limit is also what the station's own
    # timer runs on. 0 disables the absolute limit; the idle one cannot be off.
    SESSION_STATION_IDLE_TIMEOUT_MINUTES: int = Field(default=5, ge=1)
    SESSION_STATION_ABSOLUTE_MAX_HOURS: int = Field(default=4, ge=0)
    # Days a privileged member who has not enrolled in MFA keeps working before
    # the enrollment gate closes; 0 closes it at once.
    MFA_GRACE_DAYS: int = Field(default=14, ge=0)
    # Minutes a successful step-up (POST /auth/step-up) keeps sensitive actions
    # open on that session.
    STEPUP_WINDOW_MINUTES: int = Field(default=10, ge=1)
    # Failed step-ups one account may make in a window before further attempts
    # are refused with a 429 (AUTH-23). Counted per account, not per address,
    # because the attacker this stops already holds the member's session and
    # can move address. Deliberately NOT fed into failed_login_attempts /
    # locked_until: a session thief failing on purpose must not be able to lock
    # the real owner out of signing in (owner decision, 2026-11-01). Longer than
    # the sign-in limiter's minute, since a member re-verifies a few times a day
    # at most and 5 guesses per 15 minutes bounds a 6-digit code to ~480/day.
    STEPUP_MAX_FAILED_ATTEMPTS: int = Field(default=5, ge=1)
    STEPUP_FAILURE_WINDOW_MINUTES: int = Field(default=15, ge=1)
    HIPAA_PASSWORD_HISTORY_COUNT: int = (
        12  # Previous passwords remembered (§164.312(d))
    )
    HIPAA_MINIMUM_PASSWORD_AGE_DAYS: int = (
        1  # Min days before password can be changed again
    )
    HIPAA_MAXIMUM_PASSWORD_AGE_DAYS: int = (
        90  # Max days before password must be changed
    )
    # Days an expired password keeps working, counted from when the member is
    # first told it expired, before the API refuses everything but the
    # password change (AUTH-15). The browser still sends them to the change
    # screen at once; this window is for API clients, and for the rollout.
    HIPAA_PASSWORD_EXPIRY_GRACE_DAYS: int = Field(default=14, ge=0)
    HIPAA_AUDIT_RETENTION_DAYS: int = 2555  # 7-year audit log retention (§164.312(b))
    # Where the weekly retention job writes gzipped JSONL exports of purged
    # audit rows. Include this directory in backups (see docs/BACKUP.md) —
    # after a purge it is the only copy of the oldest audit history.
    AUDIT_ARCHIVE_DIR: str = "./audit_archives"
    # Off-host audit shipping: when set, a scheduled task POSTs new audit
    # rows as HMAC-signed NDJSON batches to this collector URL (SIEM/log
    # archive), giving the audit trail a copy outside the database host.
    AUDIT_SHIP_WEBHOOK_URL: str | None = None
    AUDIT_SHIP_BATCH_SIZE: int = 500
    # Explicit operator risk acceptance: allow AUDIT_SHIP_WEBHOOK_URL to
    # resolve to a private/internal address (RFC1918, internal DNS). A normal
    # on-prem SIEM topology puts the collector on the trusted network, which
    # the outbound-URL guard otherwise rejects. The default stays closed
    # because skipping that check lets the shipping task POST signed batches
    # at arbitrary internal services if the URL is ever mis-set — only the
    # private-resolution check is waived; HTTPS-scheme and cloud-metadata-
    # endpoint checks still apply.
    AUDIT_SHIP_ALLOW_PRIVATE_DESTINATION: bool = False
    # Explicit operator risk acceptance: allow a department's own S3 endpoint
    # (File Storage settings) to resolve to a private address, and to use
    # plain HTTP — the bundled MinIO at http://minio:9000 is both. The endpoint
    # is typed by a department administrator, not the operator, so the default
    # stays closed: open, it lets that administrator point the server's
    # signed requests at any internal service. Cloud-metadata hosts stay
    # blocked either way.
    S3_ALLOW_PRIVATE_ENDPOINT: bool = False
    # Explicit operator risk acceptance: allow the MySQL Database integration
    # to connect to a private address (the same building, or a VPN). A
    # department administrator types the address, not the operator, so the
    # default stays closed: open, it lets that administrator reach any MySQL
    # server on this network they hold a login for. Cloud-metadata addresses
    # stay blocked either way.
    OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS: bool = False
    # The self-hosted S3/MinIO endpoints a department may store files at,
    # comma-separated (e.g. ``http://minio:9000,https://s3.example.org``).
    # Owner decision 2026-11-01 (clarified 2026-11-03): a custom endpoint is
    # chosen by whoever runs the installation, never typed by a department
    # administrator, because botocore resolves the hostname itself and the
    # up-front SSRF check cannot pin the connection (KNOWN_LIMITATIONS SCH-10).
    # A department picks one of these on screen; empty means only AWS S3's own
    # region-derived endpoints. Matching is exact on scheme, host, port and
    # path — see normalize_endpoint_url. Listing an endpoint decides *which*
    # endpoint; S3_ALLOW_PRIVATE_ENDPOINT above still decides whether one on a
    # private address or plain HTTP may be reached.
    S3_ALLOWED_ENDPOINTS: str = ""
    # Buckets a department may reach with this server's own AWS credentials
    # (on ECS, the task's IAM role) by leaving both access-key fields blank in
    # File Storage settings, comma-separated. Owner decision 2026-12-21: an
    # AWS deployment uses the task role rather than a long-lived access key
    # typed into a screen. Empty, the default, turns this off, and keys stay
    # required. Only Amazon S3's own endpoints are used this way: the server's
    # credentials are never signed for a custom endpoint, which would hand
    # them to whoever runs it. The IAM policy still decides what the role may
    # touch; this list is what stops a department administrator from aiming
    # the server's credentials at some other bucket the role can reach.
    S3_ROLE_BUCKETS: str = ""
    # Comma-separated IP addresses/CIDRs containing operator-approved label
    # printers. Empty disables direct network printing. This is deliberately a
    # platform setting rather than tenant-managed configuration: organization
    # administrators must not be able to turn the print socket into an SSRF
    # primitive against arbitrary services reachable by the backend.
    LABEL_PRINTER_ALLOWED_NETWORKS: str = ""
    # Platform-level retention for blocked-access-attempt telemetry (IP +
    # user-agent rows with no org column). Days; 0 disables the purge.
    # Org-scoped record classes are configured per organization instead —
    # see app/services/retention_service.py.
    RETENTION_BLOCKED_ATTEMPTS_DAYS: int = 365

    # A prospective-member meeting stage advances on attendance the department
    # has settled, not on a bare check-in — see _assert_meeting_attended. An
    # event nobody finalizes would strand its applicants forever, so attendance
    # also counts as settled once this many days have passed since the event
    # ended. It is the outer bound on how long an applicant waits for an
    # organizer who never closed the event out, so lowering it trusts the
    # check-in sooner and raising it gives the organizer longer to correct the
    # record. 0 keeps the grace but makes it immediate at the event's end.
    PIPELINE_ATTENDANCE_SETTLE_DAYS: int = 7

    # Account lockout after repeated failed sign-ins (brute-force protection).
    # Tunable so small, trusted deployments can run a gentler policy. (These
    # names were already documented in .env.example.full but not wired up; the
    # thresholds used to be hardcoded 5/30 in auth_service.)
    MAX_LOGIN_ATTEMPTS: int = 5  # Consecutive failures before locking
    ACCOUNT_LOCKOUT_DURATION_MINUTES: int = 15  # How long the account stays locked
    # When True, a locked-out sign-in is told the account is temporarily locked
    # (and roughly how much longer) instead of the generic "incorrect username
    # or password". Friendlier — it stops users hammering a disguised lock — but
    # it confirms the account exists. Set False for strict anti-enumeration
    # (SEC-14) on internet-facing deployments.
    # Default False (strict anti-enumeration): a locked account returns the same
    # generic "incorrect username or password" as a wrong password, never
    # confirming the account exists. Set True to instead tell users about the
    # temporary lock (friendlier, but reveals account existence — SEC-14).
    ACCOUNT_LOCKOUT_REVEAL: bool = False

    # Suspicious-IP throttling (credential stuffing).
    # The per-IP rate limit caps burst speed and the per-account lockout caps
    # guesses against one user, but neither stops a spray: one IP trying two
    # passwords each against a thousand usernames stays under 5/min and never
    # reaches MAX_LOGIN_ATTEMPTS on any single account. This counts *failed*
    # auth attempts per IP across all accounts over a long window and blocks
    # the IP once the total crosses the threshold. A successful sign-in from
    # the IP clears its counter, so a shared NAT egress that is mostly
    # legitimate does not accumulate toward a block.
    SUSPICIOUS_IP_THROTTLE_ENABLED: bool = True
    SUSPICIOUS_IP_MAX_FAILURES: int = 50  # Failures per window before blocking
    SUSPICIOUS_IP_WINDOW_SECONDS: int = 3600
    SUSPICIOUS_IP_BLOCK_SECONDS: int = 900

    # Breached-password detection (Have I Been Pwned range API).
    # Off by default: it makes an outbound request on password set/change, which
    # some deployments cannot allow. Only the first 5 characters of the SHA-1
    # hash are ever sent (k-anonymity) — never the password or its full hash.
    BREACHED_PASSWORD_CHECK_ENABLED: bool = False
    # Number of times a password must appear in breach corpora before it is
    # rejected. 1 rejects anything ever seen; a higher value tolerates rare
    # appearances that are more likely to be corpus noise.
    BREACHED_PASSWORD_MIN_COUNT: int = 1
    BREACHED_PASSWORD_API_URL: str = "https://api.pwnedpasswords.com/range"
    BREACHED_PASSWORD_TIMEOUT_SECONDS: float = 3.0

    # Challenge-response (CAPTCHA) for exposed public forms.
    # Off by default; operators enable it per the residual noted in the
    # 2026-08-16 red-team review. "provider" selects the verification endpoint
    # and response-field name.
    CAPTCHA_ENABLED: bool = False
    CAPTCHA_PROVIDER: str = "turnstile"  # turnstile | hcaptcha | recaptcha
    CAPTCHA_SECRET_KEY: str = ""
    CAPTCHA_SITE_KEY: str = ""  # Public; served to the frontend
    CAPTCHA_TIMEOUT_SECONDS: float = 5.0
    # reCAPTCHA v3 returns a 0.0-1.0 score instead of a pass/fail; tokens below
    # this are treated as bot traffic. Ignored by Turnstile and hCaptcha.
    CAPTCHA_MIN_SCORE: float = 0.5

    # Malware scanning of every uploaded file via a ClamAV daemon (clamd
    # INSTREAM). On by default — every compose file runs the `clamav` service —
    # and it FAILS CLOSED, like CAPTCHA: if clamd cannot be reached or does not
    # answer in time the upload is refused, because accepting unscanned files
    # during an outage is the state an attacker wants. Setting it false accepts
    # files unscanned; startup, preflight and the admin screens then warn.
    CLAMAV_ENABLED: bool = True
    CLAMAV_HOST: str = "clamav"
    CLAMAV_PORT: int = 3310
    # Wall-clock budget for connect + stream + verdict, not a per-read timeout,
    # so a clamd that trickles bytes cannot hold an upload request open.
    CLAMAV_TIMEOUT_SECONDS: float = 30.0

    # Vote signing key — used for HMAC-SHA256 vote integrity signatures.
    # Falls back to SECRET_KEY if not set.  A dedicated key is recommended so
    # that rotating SECRET_KEY does not invalidate existing vote signatures.
    VOTE_SIGNING_KEY: str = ""

    # Audit-log signing key — keys the HMAC-SHA256 tamper-evidence hash chain.
    # Falls back to SECRET_KEY if not set. A DEDICATED key stored outside the
    # application database is strongly recommended: it means an attacker who can
    # only write audit rows (SQL access) cannot forge a valid chain, since they
    # do not possess the key. Store it in a secrets manager / HSM, not the DB.
    AUDIT_LOG_SIGNING_KEY: str = ""
    # Highest audit-log ID that may use the pre-HMAC, unkeyed hash format.
    # This trust boundary lives outside the attacker-writable audit database.
    # New installations must leave it at 0; upgraded installations set it once
    # to the final row that existed immediately before the HMAC upgrade.
    AUDIT_LOG_LEGACY_MAX_ID: int = 0

    # Encryption - CRITICAL: Must be set via ENCRYPTION_KEY env var
    ENCRYPTION_KEY: str = ""
    # Key rotation: comma-separated PREVIOUS values of ENCRYPTION_KEY.
    # Decryption tries the current key first, then each legacy key, so data
    # encrypted before a rotation stays readable while all new writes use
    # the current key. Rotate by moving the old key here, setting a new
    # ENCRYPTION_KEY, and running scripts/rotate_encryption_key.py to
    # re-encrypt everything (then remove the drained legacy key). See
    # docs/KEY_ROTATION.md.
    ENCRYPTION_KEYS_LEGACY: str = ""

    # Installation-specific salt for key derivation
    # CRITICAL: Must be unique per installation, set via ENCRYPTION_SALT env var
    ENCRYPTION_SALT: str = ""

    # Registration control
    REGISTRATION_ENABLED: bool = False  # Disabled by default; admins create users

    # Rate Limiting
    RATE_LIMIT_ENABLED: bool = True
    # Per-form/day ceiling on unauthenticated public form submissions (bounds
    # DB flooding and integration/email abuse from a distributed spam flood).
    # 0 disables the cap.
    PUBLIC_FORM_DAILY_LIMIT: int = 500

    # Per-event/day ceiling on unauthenticated guest check-ins from a room
    # display. Sized for an open house, not a stadium — a real interest night
    # signs in tens of people, so anything past this is abuse rather than
    # attendance. 0 disables the cap.
    GUEST_CHECK_IN_DAILY_LIMIT: int = 300

    # Trusted proxy IPs for X-Forwarded-For validation
    TRUSTED_PROXY_IPS: str = ""  # Comma-separated list of trusted proxy IPs

    # Security enforcement
    # SEC: HTTPS enforcement is checked at validation time (see below).
    # Defaults to False for local development; production/staging validation
    # will warn if not enabled.
    SECURITY_ENFORCE_HTTPS: bool = False  # Set to True in production
    # SEC: Explicit override for the Secure flag on auth cookies.
    # None = auto-detect (Secure=False only for localhost development).
    # Set to False for LAN deployments served over plain HTTP.
    COOKIE_SECURE: bool | None = None
    # SEC: When True, blocks startup in ANY environment if critical security
    # issues are detected (missing secrets, etc.).  Production and staging
    # ALWAYS block regardless of this flag.  Set to False for local dev only.
    SECURITY_BLOCK_INSECURE_DEFAULTS: bool = False
    # SEC: Break-glass for the "TLS enabled but certificate unverified" check.
    #
    # Turning on DB_SSL/REDIS_SSL without a CA gives an encrypted channel whose
    # peer is never authenticated (CERT_NONE) — an active man-in-the-middle
    # reads and rewrites PHI in transit while the deployment looks encrypted.
    # That is more dangerous than honest plaintext on a private network,
    # because it is indistinguishable from a correct configuration, so it
    # blocks startup in production/staging rather than warning.
    #
    # Set True only for a deployment that terminates TLS on a trusted, isolated
    # path and accepts the risk; it is logged loudly on every boot.
    SECURITY_ALLOW_UNVERIFIED_TLS: bool = False
    # SEC: Promote "no transport TLS at all" from a warning to a startup blocker.
    #
    # DB_SSL/REDIS_SSL unset in production means PHI, session data and cached
    # queries cross the network in cleartext. That has always been reported at
    # boot, but only as a WARNING, so a HIPAA deployment can and does run that
    # way indefinitely — a warning nobody reads is not a control.
    #
    # It defaults to True so production and staging fail closed. Deployments
    # whose trusted topology provides equivalent transport protection may make
    # the risk acceptance explicit by setting it to False.
    #
    # Set True once DB_SSL/REDIS_SSL are configured, to keep them that way.
    SECURITY_REQUIRE_TLS: bool = True
    # SEC: Break-glass gate for the audit-chain rehash tool. Rehash rewrites the
    # single, cross-organization audit hash chain, so it must not be reachable by
    # an ordinary org admin who merely holds `audit.export`. It stays disabled
    # until a server operator (who controls the environment — the de-facto
    # platform administrator) sets this True to perform a one-time legacy-hash
    # repair, then turns it back off. Even when enabled, rehash can only repair
    # legacy (unkeyed) rows — it never rewrites keyed rows (see rehash_chain).
    AUDIT_ALLOW_CHAIN_REHASH: bool = False

    def validate_security_config(self) -> list[str]:
        """
        Validate security configuration.

        Insecure default detection runs in ALL environments to prevent
        accidental deployment with known-bad values. Production-only
        checks are additive.

        Returns list of security warnings/errors.
        """
        warnings = []

        # --- Checks that apply in ALL environments ---

        # SEC: JWT signing/verification is pinned to HS256 everywhere
        # (decode_token()'s allowlist is hardcoded to ["HS256"]). Anything
        # else previously booted silently as long as it wasn't a
        # null-signature spelling ("none") — a typo or an unsupported
        # algorithm would then sign tokens decode_token() rejects, taking
        # out all auth at runtime with no boot-time signal.
        if self.ALGORITHM != "HS256":
            warnings.append(
                "CRITICAL: ALGORITHM is set to "
                f"{self.ALGORITHM!r}. Only 'HS256' is supported — tokens "
                "signed with any other value are rejected at verification."
            )

        # A client certificate without its key (or the reverse) cannot be
        # presented: ssl raises at connect time, which reads as a database or
        # cache outage instead of the mistyped setting it is.
        for cert_attr, key_attr in (
            ("DB_SSL_CERT", "DB_SSL_KEY"),
            ("REDIS_SSL_CERT", "REDIS_SSL_KEY"),
        ):
            if bool(getattr(self, cert_attr)) != bool(getattr(self, key_attr)):
                warnings.append(
                    f"CRITICAL: {cert_attr} and {key_attr} must be set together "
                    "(client certificate and its private key)"
                )

        # SEC: an overly broad TRUSTED_PROXY_IPS range trusts X-Forwarded-For
        # from far more than the actual reverse proxy — a direct-connecting
        # attacker inside that range could spoof their apparent IP and bypass
        # every IP-keyed control downstream (suspicious-IP throttle,
        # geo-blocking, rate-limit exemptions). Only unparseable entries were
        # previously flagged; a valid-but-permissive one gave no signal.
        # A single /8 threshold is far too permissive for IPv6 (Codex, PR
        # #1917): /8 there still leaves 120 free host bits, versus 24 for
        # IPv4's /8. IPv6 allocations already assign whole /64s to a single
        # host's subnet via SLAAC, so a "trusted proxy" range narrower than a
        # /64 already spans far more addresses than one proxy needs.
        _MIN_TRUSTED_PROXY_PREFIX_V4 = 8
        _MIN_TRUSTED_PROXY_PREFIX_V6 = 64
        for _network in self.get_trusted_proxy_networks():
            _min_prefix = (
                _MIN_TRUSTED_PROXY_PREFIX_V6
                if _network.version == 6
                else _MIN_TRUSTED_PROXY_PREFIX_V4
            )
            if _network.prefixlen < _min_prefix:
                warnings.append(
                    f"WARNING: TRUSTED_PROXY_IPS includes {_network}, a range "
                    f"wider than /{_min_prefix} — X-Forwarded-For "
                    "is trusted from anyone connecting within it, letting a "
                    "direct-connecting attacker in that range spoof their IP."
                )

        _insecure_patterns = ("INSECURE_DEFAULT", "CHANGE_ME", "change_me")

        if (
            not self.SECRET_KEY
            or any(p in self.SECRET_KEY for p in _insecure_patterns)
            or len(self.SECRET_KEY) < 32
        ):
            warnings.append(
                "CRITICAL: SECRET_KEY must be set to a secure random value (min 32 chars). "
                'Generate one with: python3 -c "import secrets; print(secrets.token_urlsafe(64))"'
            )

        if (
            not self.ENCRYPTION_KEY
            or any(p in self.ENCRYPTION_KEY for p in _insecure_patterns)
            or len(self.ENCRYPTION_KEY) < 32
        ):
            warnings.append(
                "CRITICAL: ENCRYPTION_KEY must be set to a secure random value "
                "(min 32 chars). "
                'Generate one with: python3 -c "import secrets; print(secrets.token_hex(32))"'
            )

        if not self.ENCRYPTION_SALT:
            warnings.append(
                "CRITICAL: ENCRYPTION_SALT must be set to a unique random value. "
                'Generate one with: python3 -c "import secrets; print(secrets.token_hex(16))"'
            )

        if not self.DB_PASSWORD or any(
            p in self.DB_PASSWORD for p in _insecure_patterns
        ):
            warnings.append(
                "CRITICAL: DB_PASSWORD must be set to a secure value. "
                "Set it via the DB_PASSWORD environment variable."
            )

        # Outside production the loopback check below does not block, because
        # a development or staging machine is often reached on localhost on
        # purpose. Once real mail is being sent, though, its links still go
        # to people on other machines, so say so rather than stay silent.
        if (
            self.ENVIRONMENT != "production"
            and self.EMAIL_ENABLED
            and _is_loopback_url(self.FRONTEND_URL)
        ):
            warnings.append(
                f"WARNING: EMAIL_ENABLED is True but FRONTEND_URL is "
                f"{self.FRONTEND_URL!r} and ALLOWED_ORIGINS has no public "
                "address, so links in outgoing email point at this machine. "
                "Set FRONTEND_URL to the address recipients use."
            )

        # Non-blocking and in every environment: a station-only address is a
        # legitimate choice for a department that reads its mail only on the
        # station network, so it is reported rather than refused. It is also
        # the failure nobody at the station can see, since every link works
        # for them.
        if self.EMAIL_ENABLED and _is_private_network_url(self.FRONTEND_URL):
            warnings.append(
                f"WARNING: FRONTEND_URL is {self.FRONTEND_URL!r}, which only "
                "resolves inside a local network. Links and the logo in "
                "outgoing email will not open for a member reading away from "
                "the station. Set FRONTEND_URL to the site's public address "
                "if members reach it from outside."
            )

        # Non-blocking and in every environment, by the owner's decision: an
        # operator may turn scanning off (a host too small for clamd), but it
        # must never be a quiet state. The same notice is shown to
        # administrators in the app (GET /system/notices).
        if not self.CLAMAV_ENABLED:
            warnings.append(
                "WARNING: CLAMAV_ENABLED is false, so uploaded files — "
                "documents, certificates, applicant files, attachments, images "
                "and imports — are accepted WITHOUT a malware scan. Set "
                "CLAMAV_ENABLED=true and run the clamav service as soon as the "
                "host allows."
            )

        # --- Additional production/staging checks ---
        if self.ENVIRONMENT in ("production", "staging"):
            # Blocking: every emailed link (password resets, ballots,
            # approvals, reminders) is built from FRONTEND_URL, and a loopback
            # value sends each recipient to their own machine. The failure is
            # silent — mail goes out, nothing errors — so a log warning was
            # read by nobody. Production only: staging is often reached on an
            # internal or loopback address on purpose.
            if self.ENVIRONMENT == "production" and _is_loopback_url(self.FRONTEND_URL):
                warnings.append(
                    f"CRITICAL: FRONTEND_URL is {self.FRONTEND_URL!r}, which "
                    "points at this machine, and ALLOWED_ORIGINS has no public "
                    "address to use instead. Every link in an outgoing email "
                    "(password resets, ballots, approvals, reminders) is built "
                    "from it, so recipients would get links that do not open. "
                    "Set FRONTEND_URL to the site's public URL, e.g. "
                    "https://logbook.yourdept.org."
                )

            if not self.RATE_LIMIT_ENABLED:
                # The switch exists for fuzzing and load tests, where the
                # limiter masks the behaviour under test. Turning it off on a
                # real deployment removes the brute-force and scraping
                # protection from every public and auth route at once.
                warnings.append(
                    "CRITICAL: RATE_LIMIT_ENABLED must be True in production — "
                    "disabling it removes brute-force and abuse protection from "
                    "every authentication and public endpoint"
                )

            if self.SECURITY_ALLOW_UNVERIFIED_TLS:
                # An accepted risk still has to be visible every boot, or it
                # outlives the person who accepted it.
                warnings.append(
                    "WARNING: SECURITY_ALLOW_UNVERIFIED_TLS is enabled — TLS peer "
                    "certificates are not verified, so encrypted connections are "
                    "not protected against an active man-in-the-middle. This is an "
                    "explicitly accepted risk; clear the flag once a CA is configured."
                )

            if not self.REDIS_PASSWORD:
                warnings.append("CRITICAL: REDIS_PASSWORD must be set in production")

            # No TLS at all: CRITICAL (blocks boot) unless the deployment has
            # explicitly accepted the risk by setting SECURITY_REQUIRE_TLS
            # False. The flag defaults True (fail closed), so an existing
            # production install that terminates TLS elsewhere DOES stop
            # booting on upgrade until it records that acceptance — the
            # deliberate trade made when the default flipped, and the reason
            # both messages below name the flag.
            tls_severity = "CRITICAL" if self.SECURITY_REQUIRE_TLS else "WARNING"

            if not self.DB_SSL:
                warnings.append(
                    f"{tls_severity}: DB_SSL should be enabled in production to "
                    "encrypt database traffic and prevent man-in-the-middle "
                    "attacks. Set DB_SSL=true (plus DB_SSL_CA), or set "
                    "SECURITY_REQUIRE_TLS=false to accept the risk for a "
                    "deployment whose network already protects this traffic."
                )
            elif not self.DB_SSL_CA:
                # CRITICAL, not WARNING: this configuration *looks* secure and
                # is not. Waivable via SECURITY_ALLOW_UNVERIFIED_TLS.
                severity = (
                    "WARNING" if self.SECURITY_ALLOW_UNVERIFIED_TLS else "CRITICAL"
                )
                warnings.append(
                    f"{severity}: DB_SSL is enabled but DB_SSL_CA is not set — the "
                    "connection is encrypted but the server certificate is NOT "
                    "verified (CERT_NONE), so it is not protected against an "
                    "active man-in-the-middle. Set DB_SSL_CA to the CA certificate, "
                    "or set SECURITY_ALLOW_UNVERIFIED_TLS=true to accept the risk."
                )

            if not self.REDIS_SSL:
                warnings.append(
                    f"{tls_severity}: REDIS_SSL should be enabled in production to "
                    "encrypt Redis traffic and prevent man-in-the-middle "
                    "attacks. Set REDIS_SSL=true (plus REDIS_SSL_CA), or set "
                    "SECURITY_REQUIRE_TLS=false to accept the risk for a "
                    "deployment whose network already protects this traffic."
                )
            elif not self.REDIS_SSL_CA:
                severity = (
                    "WARNING" if self.SECURITY_ALLOW_UNVERIFIED_TLS else "CRITICAL"
                )
                warnings.append(
                    f"{severity}: REDIS_SSL is enabled but REDIS_SSL_CA is not set — "
                    "the connection is encrypted but the server certificate is NOT "
                    "verified (CERT_NONE). Redis holds sessions and cached PHI. Set "
                    "REDIS_SSL_CA to the CA certificate, or set "
                    "SECURITY_ALLOW_UNVERIFIED_TLS=true to accept the risk."
                )

            if self.DEBUG:
                warnings.append(
                    "CRITICAL: DEBUG mode must be disabled in production — it can "
                    "expose stack traces and internal details to clients"
                )

            if self.DB_ECHO:
                warnings.append(
                    "CRITICAL: DB_ECHO must be False in production — SQL logging "
                    "can expose PII/PHI in query parameters to log aggregators"
                )

            if self.ENABLE_DOCS:
                warnings.append(
                    "CRITICAL: API documentation (ENABLE_DOCS) must be disabled in "
                    "production — /docs, /redoc, and /openapi.json expose the full "
                    "API surface for enumeration"
                )

            if not self.VOTE_SIGNING_KEY:
                warnings.append(
                    "WARNING: VOTE_SIGNING_KEY should be set for any organization "
                    "using the elections module. Without it, vote signatures use "
                    "SECRET_KEY and will be invalidated if SECRET_KEY is rotated."
                )

            if self.CAPTCHA_ENABLED and not self.CAPTCHA_SECRET_KEY:
                warnings.append(
                    "WARNING: CAPTCHA_ENABLED is True but CAPTCHA_SECRET_KEY is "
                    'empty — app/core/captcha.py treats this as "not '
                    'configured" and silently skips the challenge on every '
                    "request rather than rejecting them, so the abuse control "
                    "is believed live and is not."
                )

            if self.CAPTCHA_ENABLED and self.CAPTCHA_SECRET_KEY:
                if not self.CAPTCHA_SITE_KEY:
                    warnings.append(
                        "WARNING: CAPTCHA_ENABLED is True with a secret key set "
                        "but CAPTCHA_SITE_KEY is empty. The site key is public "
                        "and served to the frontend to render the widget — "
                        "without it the browser can never obtain a token, so "
                        "every gated public form (signup, password reset) "
                        "fails closed for every visitor."
                    )
                # Mirrors app/core/captcha.py's _VERIFY_URLS keys. Duplicated
                # rather than imported: captcha.py imports `settings` from
                # this module, so importing it back here would be circular.
                _CAPTCHA_PROVIDERS = {"turnstile", "hcaptcha", "recaptcha"}
                if self.CAPTCHA_PROVIDER not in _CAPTCHA_PROVIDERS:
                    warnings.append(
                        f"WARNING: CAPTCHA_ENABLED is True but "
                        f"CAPTCHA_PROVIDER={self.CAPTCHA_PROVIDER!r} is not one "
                        f"of {sorted(_CAPTCHA_PROVIDERS)} — "
                        "is_captcha_configured() treats this as not configured "
                        "and silently skips the challenge on every request "
                        "rather than rejecting them, so the abuse control is "
                        "believed live and is not."
                    )

            if not self.AUDIT_LOG_SIGNING_KEY:
                warnings.append(
                    "WARNING: AUDIT_LOG_SIGNING_KEY should be set to a dedicated "
                    "value stored outside the application database. Without it, "
                    "the audit-log tamper-evidence chain and off-host shipping "
                    "HMAC fall back to SECRET_KEY, which an attacker with only "
                    "SQL access to the audit table already cannot use to forge "
                    "entries — but an attacker who also compromises SECRET_KEY "
                    "then can, defeating the dedicated-key design entirely."
                )

            # NOTE: this flag has no reader anywhere in the backend — nothing
            # sends HSTS, and no middleware redirects http:// to https://. The
            # Secure attribute on auth cookies is decided independently by
            # COOKIE_SECURE (see api/v1/endpoints/auth.py), which is why the
            # old message here — "prevent cookies and credentials from being
            # sent over HTTP" — described a control that does not exist and
            # sent operators chasing the wrong setting. Until enforcement is
            # actually implemented, the flag's only effect is this assertion
            # that a human deployed behind TLS, so say exactly that rather
            # than claim protection the code does not provide.
            if not self.SECURITY_ENFORCE_HTTPS:
                warnings.append(
                    "CRITICAL: SECURITY_ENFORCE_HTTPS must be True in production. "
                    "It is an attestation that this deployment is served over "
                    "TLS (typically terminated at a reverse proxy or CDN) — it "
                    "does not itself redirect HTTP or emit HSTS. Set it True "
                    "once TLS terminates in front of the app; to control the "
                    "Secure flag on auth cookies, use COOKIE_SECURE."
                )

        if self.MCP_OAUTH_ENABLED and self.mcp_oauth_origin() is None:
            # A warning, not a refusal to boot: the feature fails closed (the
            # authorization server answers 404 and the MCP endpoint keeps
            # accepting service keys), so nothing is exposed by the mistake —
            # but an operator who turned it on needs to be told it is off.
            warnings.append(
                "WARNING: MCP_OAUTH_ENABLED is True but MCP_OAUTH_ISSUER_URL "
                f"is {self.MCP_OAUTH_ISSUER_URL!r}, which is not an https:// "
                "origin with no path (http:// is accepted only for localhost). "
                "The Claude (MCP) OAuth server stays off until it is set, e.g. "
                "MCP_OAUTH_ISSUER_URL=https://logbook.yourdept.org"
            )

        return warnings

    def validate_cors_config(self) -> list[str]:
        """
        Validate CORS configuration for security issues.
        Returns list of CORS-related warnings.
        """
        warnings = []
        origins = (
            self.ALLOWED_ORIGINS
            if isinstance(self.ALLOWED_ORIGINS, list)
            else [self.ALLOWED_ORIGINS]
        )
        if "*" in origins:
            warnings.append(
                "CRITICAL: ALLOWED_ORIGINS contains wildcard '*'. "
                "This is insecure when credentials are enabled."
            )
        return warnings

    @field_validator("S3_ALLOWED_ENDPOINTS", mode="after")
    @classmethod
    def _check_s3_allowed_endpoints(cls, v: str) -> str:
        """Refuse a malformed entry at startup. Ignoring it instead would
        surface only as a department's bucket being refused, far from the
        typo that caused it. The message names the entry by position rather
        than repeating it (pydantic's own error still shows the raw value, as
        it does for every setting)."""
        entries = [entry for entry in v.split(",") if entry.strip()]
        for position, entry in enumerate(entries, start=1):
            try:
                normalize_endpoint_url(entry)
            except ValueError as exc:
                raise ValueError(
                    f"S3_ALLOWED_ENDPOINTS entry {position} {exc}"
                ) from exc
        return v

    def get_s3_allowed_endpoints(self) -> list[str]:
        """The operator's listed S3 endpoints as written (trimmed, without a
        trailing slash), skipping any that do not parse."""
        endpoints: list[str] = []
        for entry in (self.S3_ALLOWED_ENDPOINTS or "").split(","):
            text = entry.strip().rstrip("/")
            if not text:
                continue
            try:
                normalize_endpoint_url(text)
            except ValueError:
                continue
            endpoints.append(text)
        return endpoints

    def get_s3_role_buckets(self) -> set[str]:
        """The bucket names listed in S3_ROLE_BUCKETS, trimmed."""
        return {
            entry.strip()
            for entry in (self.S3_ROLE_BUCKETS or "").split(",")
            if entry.strip()
        }

    def get_trusted_proxy_ips(self) -> set:
        """Get trusted proxy IPs as a set (raw entries; may include CIDRs)."""
        if not self.TRUSTED_PROXY_IPS:
            return set()
        return {ip.strip() for ip in self.TRUSTED_PROXY_IPS.split(",") if ip.strip()}

    def get_trusted_proxy_networks(self) -> list:
        """Parsed TRUSTED_PROXY_IPS entries as ip_network objects.

        Each entry may be a bare address (treated as a /32 or /128) or a CIDR
        range (e.g. ``172.16.0.0/12``). CIDR support lets a containerized
        deployment trust the private network its reverse proxy sits on without
        pinning the proxy's dynamically-assigned IP.
        """
        import ipaddress

        networks = []
        for entry in self.get_trusted_proxy_ips():
            try:
                networks.append(ipaddress.ip_network(entry, strict=False))
            except ValueError:
                logger.warning(f"Ignoring invalid TRUSTED_PROXY_IPS entry: {entry!r}")
        return networks

    def is_trusted_proxy(self, ip: str) -> bool:
        """Whether *ip* is a configured trusted proxy (exact IP or CIDR match).

        Returns False when nothing is configured — the secure default that makes
        forwarded headers untrusted unless a proxy is explicitly declared.
        """
        import ipaddress

        if not ip or ip == "unknown":
            return False
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            return False
        return any(addr in net for net in self.get_trusted_proxy_networks())

    # ============================================
    # GeoIP and Country Blocking
    # ============================================
    GEOIP_ENABLED: bool = True  # Enable geo-blocking
    GEOIP_DATABASE_PATH: str = "./data/GeoLite2-Country.mmdb"  # MaxMind database path

    # SEC: When True, geo-blocking fails CLOSED — an IP whose country cannot be
    # resolved (missing/corrupt MaxMind DB, address-not-found, lookup error) is
    # BLOCKED rather than allowed. Default False preserves fail-open (a lookup
    # gap does not lock users out). Private/reserved IPs and allowlisted IPs are
    # ALWAYS permitted regardless of this flag, so a LAN/allowlisted operator can
    # still recover if a missing DB would otherwise block everyone. Enabling this
    # is a deliberate posture choice for security-sensitive deployments that
    # accept blocking legitimate but unresolvable IPs.
    GEOIP_FAIL_CLOSED: bool = False

    # SEC: Country-block rules are a PLATFORM-EDGE control — geo-blocking runs in
    # middleware before any tenant/auth context exists, against one shared
    # MaxMind DB and one global blocked-country set, so a rule added by any org
    # admin affects EVERY tenant. Runtime management via the
    # /ip-security/blocked-countries API is therefore disabled by default; the
    # platform operator sets the blocklist at deploy time via BLOCKED_COUNTRIES.
    # Set this True only if a single deployment intends its admins to manage the
    # shared blocklist at runtime.
    GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT: bool = False

    # Blocked countries (ISO 3166-1 alpha-2 codes, comma-separated)
    # Default: High-risk nations commonly blocked in security-sensitive applications
    BLOCKED_COUNTRIES: str = "KP,IR,SY,CU,RU,BY"

    # IP Logging
    IP_LOGGING_ENABLED: bool = True  # Log all request IPs with geo info

    @model_validator(mode="before")
    @classmethod
    def _drop_compose_only_settings(cls, data):
        if isinstance(data, dict):
            for name in COMPOSE_ONLY_SETTINGS:
                data.pop(name, None)
        return data

    @model_validator(mode="before")
    @classmethod
    def _drop_retired_settings(cls, data):
        if isinstance(data, dict):
            for name, why in RETIRED_SETTINGS.items():
                if name in data:
                    data.pop(name)
                    logger.warning(
                        f"{name} is set but no longer has any effect ({why}). "
                        "Remove it from the environment."
                    )
        return data

    @model_validator(mode="before")
    @classmethod
    def _empty_optional_string_means_unset(cls, data):
        """Read an empty value for an optional string setting as unset (None).

        The Compose files pass every setting through as ``${NAME:-}``, because
        a mapping-form ``environment:`` block cannot omit a key, so an operator
        who leaves one of these alone hands the app ``""`` rather than nothing.
        For a ``str | None = None`` field that is not the default: code that
        asks ``is None`` (or forwards the value to a client library) would
        treat a blank API key, redirect URI or webhook as configured. Mapping
        exactly ``""`` back to None makes an unconfigured stack behave as the
        bare app does. Only fields typed ``str | None`` with a None default are
        touched, and only the empty string, so a real value is never altered;
        ``tests/test_compose_settings_passthrough.py`` holds the round trip.
        """
        if not isinstance(data, dict):
            return data
        data = dict(data)
        for name, field in cls.model_fields.items():
            if (
                data.get(name) == ""
                and field.default is None
                and set(get_args(field.annotation)) == {str, type(None)}
            ):
                data[name] = None
        return data

    @field_validator("COOKIE_SECURE", mode="before")
    @classmethod
    def _empty_cookie_secure_means_auto(cls, v):
        """Treat an empty COOKIE_SECURE as unset (auto-detect), not an error.

        This field is the only tri-state in the settings — None means
        auto-detect, and there is no env-var spelling for None. Docker Compose
        cannot conditionally omit a variable from a mapping-form
        `environment:` block, so passing it through at all injects "" whenever
        the operator has not set it. Pydantic rejects "" for `bool | None`, so
        without this the passthrough would abort startup for every deployment
        that simply left the setting alone — the failure landing on everyone
        who did nothing, which is the worst possible blast radius.
        """
        if isinstance(v, str) and not v.strip():
            return None
        return v

    @field_validator("BLOCKED_COUNTRIES", mode="before")
    @classmethod
    def parse_blocked_countries(cls, v):
        """Parse BLOCKED_COUNTRIES - keep as string for later parsing."""
        if isinstance(v, list):
            return ",".join(v)
        return v

    def get_blocked_countries_set(self) -> set:
        """Get blocked countries as a set of ISO codes."""
        if not self.BLOCKED_COUNTRIES:
            return set()
        return {
            c.strip().upper() for c in self.BLOCKED_COUNTRIES.split(",") if c.strip()
        }

    # ============================================
    # CORS
    # ============================================
    ALLOWED_ORIGINS: list[str] | str = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    # Frontend URL for generating links in emails. When this is left at a
    # loopback address, the first public origin in ALLOWED_ORIGINS is used
    # instead — see resolve_frontend_url below.
    FRONTEND_URL: str = "http://localhost:3000"

    # What FRONTEND_URL was configured as, when resolve_frontend_url replaced
    # it. Empty when the configured value was used as-is.
    _frontend_url_configured: str = PrivateAttr(default="")

    # FRONTEND_URL as the environment resolved it, captured the first time an
    # administrator's saved link domain replaces it so clearing the override
    # can put it back. Empty until an override has been applied.
    _frontend_url_deployment: str = PrivateAttr(default="")
    # The saved link domain currently applied to FRONTEND_URL, or empty.
    _frontend_url_override: str = PrivateAttr(default="")

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def parse_allowed_origins(cls, v):
        """Parse ALLOWED_ORIGINS from comma-separated string or list.
        Logs a warning if wildcard '*' is present (insecure with credentials)."""
        if isinstance(v, str):
            origins = [origin.strip() for origin in v.split(",") if origin.strip()]
        else:
            origins = v
        if "*" in origins:
            logger.warning(
                "SECURITY WARNING: ALLOWED_ORIGINS contains wildcard '*'. "
                "This allows any origin to make credentialed requests."
            )
        return origins

    @model_validator(mode="after")
    def resolve_frontend_url(self) -> "Settings":
        """Point email links at a public address when FRONTEND_URL is loopback.

        Every link in an outgoing email is built from FRONTEND_URL, and it
        defaults to localhost. Not every install path sets it: the Unraid
        Community Apps template and scripts/setup-env.py ask only for the
        allowed origins, and the Compose files default it to localhost. Those
        installs already name the address members reach the site on — in
        ALLOWED_ORIGINS, which CORS needs anyway — so the first origin there
        that is not loopback is used instead, rather than mailing recipients
        links to their own machine.

        Resolved here, once, rather than at each of the call sites that build
        a link, so a link added later cannot miss it. An explicitly public
        FRONTEND_URL always wins; with no public origin either, the value is
        left alone and validate_security_config reports it.
        """
        if not _is_loopback_url(self.FRONTEND_URL):
            return self
        origins = self.ALLOWED_ORIGINS
        if isinstance(origins, str):
            origins = [o.strip() for o in origins.split(",") if o.strip()]
        for origin in origins:
            candidate = origin.strip().rstrip("/")
            if not candidate.startswith(("https://", "http://")):
                continue
            if _is_loopback_url(candidate):
                continue
            self._frontend_url_configured = self.FRONTEND_URL
            self.FRONTEND_URL = candidate
            logger.info(
                "FRONTEND_URL is {!r}, which only this machine can open; "
                "email links will use {} from ALLOWED_ORIGINS instead. Set "
                "FRONTEND_URL to the site's public address to choose it "
                "explicitly.",
                self._frontend_url_configured,
                candidate,
            )
            break
        return self

    def describe_frontend_url(self) -> dict:
        """Where the address emailed links are built from came from.

        Shown to settings administrators on the Email settings screen, because
        the substitution in resolve_frontend_url is otherwise reported only in
        the startup log, and an IT admin looking at a wrong link in an email has
        no way to tell whether FRONTEND_URL was set, picked from
        ALLOWED_ORIGINS, left at the shipped default, or overridden in the app.
        """
        effective = (self.FRONTEND_URL or "").strip()
        deployment = self._frontend_url_deployment or effective
        if self._frontend_url_override:
            source = "override"
        elif self._frontend_url_configured:
            source = "allowed_origins"
        elif _is_loopback_url(effective):
            source = "unresolved_loopback"
        else:
            source = "frontend_url"
        return {
            "effective_url": effective,
            "configured_url": self._frontend_url_configured or deployment,
            "deployment_url": deployment,
            "override_url": self._frontend_url_override or None,
            "source": source,
            "is_loopback": _is_loopback_url(effective),
            "is_private_network": _is_private_network_url(effective),
            "is_https": effective.lower().startswith("https://"),
            "email_enabled": bool(self.EMAIL_ENABLED),
            "allowed_hosts": self.link_domain_allowed_hosts(),
        }

    def link_domain_allowed_hosts(self) -> list[str]:
        """Hostnames an administrator may point emailed links at.

        SEC: limited to hosts this deployment already serves, so an account
        that can change the setting cannot aim password-reset and ballot
        links at a look-alike site. The trusted-host allowlist is that set;
        when it is disabled ("*"), the public ALLOWED_ORIGINS hostnames are
        used instead, never "anything". Loopback is never offered: a
        recipient cannot open it.
        """
        from urllib.parse import urlparse

        hosts = self.get_trusted_hosts()
        if "*" in hosts:
            origins = (
                self.ALLOWED_ORIGINS
                if isinstance(self.ALLOWED_ORIGINS, list)
                else [self.ALLOWED_ORIGINS]
            )
            hosts = [
                urlparse(str(o)).hostname or ""
                for o in origins
                if str(o).strip() != "*"
            ]
        allowed = []
        for host in hosts:
            host = (host or "").strip().lower()
            if not host or host == "*":
                continue
            if _is_loopback_url(f"http://{host.lstrip('*.')}"):
                continue
            allowed.append(host)
        return sorted(set(allowed))

    def validate_link_domain(self, url: str) -> str:
        """Normalize an administrator-supplied link domain, or raise ValueError.

        Accepts an http(s) origin only, optionally with a port. A path, query,
        fragment or credentials would be appended to by every link builder
        (they concatenate ``f"{FRONTEND_URL}/..."``), so they are refused
        rather than silently stripped.
        """
        value = (url or "").strip().rstrip("/")
        try:
            parts = urlsplit(value)
            port = parts.port
        except ValueError:
            raise ValueError(
                "Enter a full address, such as https://logbook.example.org."
            )
        if parts.scheme not in ("https", "http") or not parts.hostname:
            raise ValueError(
                "Enter a full address, such as https://logbook.example.org."
            )
        if parts.username or parts.password:
            raise ValueError("The address cannot contain a user name or password.")
        if parts.path or parts.query or parts.fragment:
            raise ValueError(
                "Enter the site address only, without a path — for example "
                "https://logbook.example.org."
            )
        if _is_loopback_url(value):
            raise ValueError(
                "That address only works on the server itself, so links in "
                "emails would not open for anyone who receives them."
            )
        host = parts.hostname.lower()
        allowed = self.link_domain_allowed_hosts()
        if not any(
            host == pattern or (pattern.startswith("*.") and host.endswith(pattern[1:]))
            for pattern in allowed
        ):
            raise ValueError(
                f"{host} is not an address this server accepts traffic on. "
                "Add it to TRUSTED_HOSTS or ALLOWED_ORIGINS first, then set it "
                "here."
            )
        netloc = host if port is None else f"{host}:{port}"
        return f"{parts.scheme}://{netloc}"

    def apply_link_domain_override(self, url: str | None) -> None:
        """Point FRONTEND_URL at a saved link domain, or back at the deployment's.

        Every link builder reads ``settings.FRONTEND_URL`` when it runs, so
        this is the one place the saved value has to reach; it is re-applied in
        every worker by app.core.link_domain_sync.
        """
        if not self._frontend_url_deployment:
            self._frontend_url_deployment = self.FRONTEND_URL
        if url:
            self._frontend_url_override = url
            self.FRONTEND_URL = url
        else:
            self._frontend_url_override = ""
            self.FRONTEND_URL = self._frontend_url_deployment

    # SEC: Host-header allowlist for TrustedHostMiddleware. When left empty,
    # the effective allowlist is derived from ALLOWED_ORIGINS' hostnames (plus
    # localhost for health checks) — see get_trusted_hosts(). Set explicitly
    # (comma-separated hostnames; Starlette subdomain wildcards like
    # "*.example.com" are allowed) to override. A spoofed Host → 400, which makes
    # request.base_url and other Host-derived values safe to trust.
    TRUSTED_HOSTS: list[str] | str = []

    @field_validator("TRUSTED_HOSTS", mode="before")
    @classmethod
    def parse_trusted_hosts(cls, v):
        """Parse TRUSTED_HOSTS from a comma-separated string or list."""
        if isinstance(v, str):
            return [h.strip() for h in v.split(",") if h.strip()]
        return v

    def get_trusted_hosts(self) -> list[str]:
        """Effective Host-header allowlist for TrustedHostMiddleware.

        Explicit TRUSTED_HOSTS wins. Otherwise derive from ALLOWED_ORIGINS'
        hostnames so a correctly-configured deployment gets Host validation for
        free, and always include localhost/127.0.0.1 so Docker/LB health checks
        against the loopback interface keep working. Returns ["*"] (disabled) if
        no concrete host can be determined, so we never accidentally lock every
        request out.
        """
        from urllib.parse import urlparse

        if self.TRUSTED_HOSTS:
            hosts = list(self.TRUSTED_HOSTS)
        else:
            origins = (
                self.ALLOWED_ORIGINS
                if isinstance(self.ALLOWED_ORIGINS, list)
                else [self.ALLOWED_ORIGINS]
            )
            if "*" in origins:
                return ["*"]
            hosts = []
            for origin in origins:
                hostname = urlparse(str(origin)).hostname
                if hostname:
                    hosts.append(hostname)
        # Health checks hit the loopback interface directly.
        hosts.extend(["localhost", "127.0.0.1"])
        deduped = sorted(set(hosts))
        return deduped or ["*"]

    # ============================================
    # File Storage
    # ============================================
    # Hard ceiling on any request body, enforced at the ASGI edge before the
    # body is buffered into memory (memory-exhaustion DoS backstop, independent
    # of nginx's client_max_body_size). Sized above the largest per-feature
    # upload limit to leave room for multipart-upload envelope overhead.
    MAX_REQUEST_BODY_SIZE: int = 62914560  # 60 MB

    # AWS S3
    AWS_ACCESS_KEY_ID: str | None = None
    AWS_SECRET_ACCESS_KEY: str | None = None
    AWS_REGION: str = "us-east-1"
    AWS_S3_BUCKET: str | None = None

    # Azure Blob
    AZURE_STORAGE_ACCOUNT: str | None = None
    AZURE_STORAGE_KEY: str | None = None
    AZURE_STORAGE_CONTAINER: str | None = None

    # Google Cloud Storage
    GCS_PROJECT_ID: str | None = None
    GCS_BUCKET: str | None = None
    GCS_CREDENTIALS_PATH: str | None = None

    # ============================================
    # Email
    # ============================================
    EMAIL_ENABLED: bool = False
    SMTP_HOST: str = "smtp.example.com"
    SMTP_PORT: int = 587
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    SMTP_FROM_EMAIL: str = "noreply@example.com"
    SMTP_FROM_NAME: str = "Intranet Platform"
    SMTP_ENCRYPTION: str = "tls"  # tls (STARTTLS/587), ssl (465), none (25)
    SMTP_EHLO_HOSTNAME: str | None = (
        None  # EHLO hostname; defaults to from_email domain
    )

    # Cloudflare Email Service (alternative to SMTP)
    CLOUDFLARE_EMAIL_ENABLED: bool = False
    CLOUDFLARE_ACCOUNT_ID: str | None = None
    CLOUDFLARE_API_TOKEN: str | None = None

    # ============================================
    # SMS (Twilio)
    # ============================================
    TWILIO_ENABLED: bool = False
    TWILIO_ACCOUNT_SID: str | None = None
    TWILIO_AUTH_TOKEN: str | None = None
    TWILIO_PHONE_NUMBER: str | None = None

    # ============================================
    # Web Push (PWA notifications)
    # ============================================
    # VAPID keypair identifying this server to the browser push services.
    # Generate with:
    #   cd backend && python scripts/generate_vapid_keys.py
    # Both are base64url, unpadded: the private key is the raw 32-octet scalar
    # (pywebpush reads any other length as DER), and the public key is the
    # uncompressed P-256 point the browser requires as applicationServerKey.
    # The public key is served to clients; the private key signs push requests
    # and must never leave the server. Rotating the pair invalidates every
    # existing subscription, so clients have to re-subscribe.
    PUSH_ENABLED: bool = False
    VAPID_PUBLIC_KEY: str | None = None
    VAPID_PRIVATE_KEY: str | None = None
    # mailto: or https: URL the push service can use to contact the operator
    # about problems with this application server. Required by RFC 8292.
    VAPID_SUBJECT: str = "mailto:admin@example.com"

    # ============================================
    # OAuth Providers
    # ============================================
    # Microsoft / Azure AD
    AZURE_AD_ENABLED: bool = False
    # Single-tenant: the directory (tenant) GUID. Used in the authority URL and
    # enforced against the ID token's `tid` claim so only this org can sign in.
    AZURE_AD_TENANT_ID: str | None = None
    AZURE_AD_CLIENT_ID: str | None = None
    AZURE_AD_CLIENT_SECRET: str | None = None
    # Absolute URL Azure redirects back to. Must exactly match a redirect URI
    # registered on the app in the Azure portal, e.g.
    # https://app.example.org/api/v1/auth/oauth/microsoft/callback
    AZURE_AD_REDIRECT_URI: str | None = None
    # Comma-separated allowed email domains (empty = any account in the tenant,
    # still subject to an existing local user matching the email).
    AZURE_AD_ALLOWED_DOMAINS: str = ""

    # Google
    GOOGLE_OAUTH_ENABLED: bool = False
    GOOGLE_CLIENT_ID: str | None = None
    GOOGLE_CLIENT_SECRET: str | None = None
    # Absolute URL Google redirects back to after consent. Must exactly match an
    # "Authorized redirect URI" in the Google Cloud console, e.g.
    # https://app.example.org/api/v1/auth/oauth/google/callback
    GOOGLE_REDIRECT_URI: str | None = None
    # Comma-separated list of allowed Google email domains (e.g.
    # "yourdept.org,county.gov"). Empty = allow any Google account (still
    # subject to an existing local user matching the email).
    GOOGLE_ALLOWED_DOMAINS: str = ""
    # Authentik (self-hosted OpenID Connect). The issuer is the provider's
    # OpenID configuration base, ending in the application slug, e.g.
    # https://auth.example.org/application/o/the-logbook/ — discovery is read
    # from <issuer>.well-known/openid-configuration. The provider must sign ID
    # tokens with a signing key (RS256/ES256); client-secret (HS256) signing is
    # refused. Accounts are linked by email only when the token says the email
    # is verified (email_verified), as for Google.
    AUTHENTIK_ENABLED: bool = False
    AUTHENTIK_ISSUER_URL: str | None = None
    AUTHENTIK_CLIENT_ID: str | None = None
    AUTHENTIK_CLIENT_SECRET: str | None = None
    # Absolute URL Authentik redirects back to. Must exactly match a redirect
    # URI on the Authentik provider, e.g.
    # https://app.example.org/api/v1/auth/oauth/authentik/callback
    AUTHENTIK_REDIRECT_URI: str | None = None
    # Comma-separated allowed email domains (empty = any verified email that
    # matches an existing local user).
    AUTHENTIK_ALLOWED_DOMAINS: str = ""

    # ============================================
    # QuickBooks Online (Finance live posting)
    # ============================================
    # The Intuit developer app a department connects its QuickBooks Online
    # company through (Finance > QuickBooks Export). While any of the three
    # is blank the connection reads "not configured" and nothing is posted;
    # the CSV export works either way. Take the keys from the app's Keys &
    # OAuth page on developer.intuit.com: the Development keys for a sandbox
    # company, the Production keys for real books.
    QBO_CLIENT_ID: str | None = None
    QBO_CLIENT_SECRET: str | None = None
    # Absolute URL Intuit redirects back to after consent. Must exactly match
    # a redirect URI listed on the app (casing, scheme and trailing slash
    # included), e.g.
    # https://app.example.org/api/v1/finance/quickbooks/oauth/callback
    QBO_REDIRECT_URI: str | None = None
    # "sandbox" posts to Intuit's sandbox companies, "production" to real
    # ones. Sandbox by default, so keys pasted without this set cannot post
    # into a department's live books by accident.
    QBO_ENVIRONMENT: str = "sandbox"

    @field_validator("QBO_ENVIRONMENT")
    @classmethod
    def _validate_qbo_environment(cls, value: str) -> str:
        normalized = (value or "").strip().lower()
        if normalized not in ("sandbox", "production"):
            raise ValueError("QBO_ENVIRONMENT must be 'sandbox' or 'production'")
        return normalized

    # ============================================
    # Calendar publishing (Google Calendar / Outlook)
    # ============================================
    # One-way publishing of department events to a dedicated Google or
    # Outlook calendar. While this is off the two catalog cards report
    # "coming soon" and cannot be connected, a row an older release left
    # "connected" is presented the same way (it never held credentials), and
    # the calendar_sync scheduled task does nothing. Turning it on makes the
    # cards connectable through "Connect with Google" and "Connect with
    # Microsoft" (OAuth sign-ins that create the department's calendar),
    # after which the task publishes every five minutes. The department
    # iCalendar (ICS) feed does not depend on this switch.
    CALENDAR_SYNC_ENABLED: bool = False
    # Absolute URL Google redirects back to after the Google Calendar
    # consent screen. Must exactly match an "Authorized redirect URI" on the
    # OAuth client (GOOGLE_CLIENT_ID, or the department's own), e.g.
    # https://app.example.org/api/v1/integrations/google-calendar/oauth/callback
    # Leave unset to derive it from the incoming request's base URL.
    GOOGLE_CALENDAR_REDIRECT_URI: str | None = None
    # Absolute URL Microsoft redirects back to after the Outlook sign-in.
    # Must exactly match a "Web" redirect URI on the app registration
    # (AZURE_AD_CLIENT_ID, or the department's own), e.g.
    # https://app.example.org/api/v1/integrations/outlook/oauth/callback
    # Leave unset to derive it from the incoming request's base URL.
    MICROSOFT_CALENDAR_REDIRECT_URI: str | None = None

    # ============================================
    # Claude (MCP) OAuth 2.1 authorization server
    # ============================================
    # Lets a member connect an MCP client (the claude.ai custom-connector
    # dialog, Claude Desktop, Claude Code) with their own account instead of
    # the department's service key. Off by default: an upgrade changes
    # nothing until an operator turns it on here *and* a department turns it
    # on under Integrations → Claude (MCP).
    MCP_OAUTH_ENABLED: bool = False
    # The site's public origin, e.g. https://logbook.yourdept.org — no path.
    # The authorization server's issuer is <origin>/api/oauth and the
    # protected resource is <origin>/api/mcp. Deliberately not derived from
    # the Host header or from FRONTEND_URL (which a saved link domain can
    # repoint at runtime): tokens are bound to this value, so it must be
    # stable and must not be attacker-influenced. Must be https:// unless the
    # host is loopback. With MCP_OAUTH_ENABLED on and this unset or invalid,
    # the authorization server stays off and a startup warning says why.
    MCP_OAUTH_ISSUER_URL: str = ""

    # Relative SPA paths the OAuth callback redirects to. Success lands on a
    # lightweight page that establishes the session; failure returns to login.
    OAUTH_SUCCESS_REDIRECT: str = "/auth/callback"
    OAUTH_FAILURE_REDIRECT: str = "/login"

    # Salesforce Connected App (deployment-wide fallback). Each org may instead
    # supply its own client_id/client_secret on the integration; those take
    # precedence. Used by the "Connect Salesforce" authorization-code flow.
    SALESFORCE_CLIENT_ID: str | None = None
    SALESFORCE_CLIENT_SECRET: str | None = None
    # Absolute URL Salesforce redirects back to after consent. Must exactly
    # match a Callback URL on the Connected App, e.g.
    # https://app.example.org/api/v1/integrations/salesforce/oauth/callback
    # Leave unset to derive it from the incoming request's base URL.
    SALESFORCE_OAUTH_REDIRECT_URI: str | None = None

    def mcp_oauth_origin(self) -> str | None:
        """The validated public origin the MCP authorization server runs on.

        ``None`` — the server is off — unless ``MCP_OAUTH_ENABLED`` is set and
        ``MCP_OAUTH_ISSUER_URL`` is an absolute ``https://`` origin (or
        ``http://`` on a loopback host, for development) with no path, query,
        fragment or credentials. Failing closed here is what lets every
        endpoint treat ``None`` as "this feature does not exist".
        """
        if not self.MCP_OAUTH_ENABLED:
            return None
        raw = (self.MCP_OAUTH_ISSUER_URL or "").strip().rstrip("/")
        if not raw:
            return None
        parsed = urlsplit(raw)
        if parsed.scheme not in ("https", "http") or not parsed.hostname:
            return None
        if parsed.path or parsed.query or parsed.fragment:
            return None
        if parsed.username or parsed.password:
            return None
        if parsed.scheme == "http" and parsed.hostname not in (
            "localhost",
            "127.0.0.1",
            "::1",
        ):
            return None
        return f"{parsed.scheme}://{parsed.netloc}"

    def get_google_allowed_domains(self) -> set[str]:
        """Allowed Google email domains as a lowercased set (empty = any)."""
        if not self.GOOGLE_ALLOWED_DOMAINS:
            return set()
        return {
            d.strip().lower()
            for d in self.GOOGLE_ALLOWED_DOMAINS.split(",")
            if d.strip()
        }

    def get_authentik_allowed_domains(self) -> set[str]:
        """Allowed Authentik email domains as a lowercased set (empty = any)."""
        if not self.AUTHENTIK_ALLOWED_DOMAINS:
            return set()
        return {
            d.strip().lower()
            for d in self.AUTHENTIK_ALLOWED_DOMAINS.split(",")
            if d.strip()
        }

    def get_azure_ad_allowed_domains(self) -> set[str]:
        """Allowed Azure AD email domains as a lowercased set (empty = any)."""
        if not self.AZURE_AD_ALLOWED_DOMAINS:
            return set()
        return {
            d.strip().lower()
            for d in self.AZURE_AD_ALLOWED_DOMAINS.split(",")
            if d.strip()
        }

    # ============================================
    # Vulnerability Disclosure (RFC 9116 security.txt)
    # ============================================
    # Contact served at /.well-known/security.txt for vulnerability reports.
    # Set to your department's security email (bare addresses get a mailto:
    # prefix added) or a reporting URL. Unset, it falls back to the upstream
    # project's GitHub security-advisory intake.
    SECURITY_TXT_CONTACT: str | None = None
    SECURITY_TXT_POLICY_URL: str = (
        "https://github.com/thegspiro/the-logbook/blob/main/SECURITY.md"
    )

    # LDAP (not implemented — inert placeholders for a future integration)
    LDAP_ENABLED: bool = False
    LDAP_SERVER: str | None = None
    LDAP_BIND_DN: str | None = None
    LDAP_BIND_PASSWORD: str | None = None
    LDAP_SEARCH_BASE: str | None = None

    # ============================================
    # Monitoring
    # ============================================
    SENTRY_ENABLED: bool = False
    SENTRY_DSN: str | None = None

    # ============================================
    # Development
    # ============================================
    # OpenAPI/Swagger docs. On by default for development convenience, but
    # enabling them in production is a CRITICAL misconfiguration that blocks
    # startup (they expose the full API surface). Production must set
    # ENABLE_DOCS=false (the production compose override does this).
    ENABLE_DOCS: bool = True
    LOG_LEVEL: str = "INFO"
    LOG_FORMAT: str = (
        "text"  # "text" for human-readable, "json" for structured JSON logging
    )

    def __repr__(self) -> str:
        """
        SEC: Override __repr__ to mask secrets so they never appear in logs,
        tracebacks, or debug output. Only non-sensitive fields are shown.
        """
        return (
            f"Settings(ENVIRONMENT={self.ENVIRONMENT!r}, "
            f"APP_NAME={self.APP_NAME!r}, "
            f"DB_HOST={self.DB_HOST!r}, "
            f"DB_NAME={self.DB_NAME!r}, "
            f"DB_USER={self.DB_USER!r}, "
            f"DB_PASSWORD='****', "
            f"SECRET_KEY='****', "
            f"ENCRYPTION_KEY='****', "
            f"REDIS_HOST={self.REDIS_HOST!r}, "
            f"REDIS_PASSWORD='****')"
        )

    def __str__(self) -> str:
        return self.__repr__()


@lru_cache
def get_settings() -> Settings:
    """
    Get cached settings instance
    """
    return Settings()


# Global settings instance
settings = get_settings()
