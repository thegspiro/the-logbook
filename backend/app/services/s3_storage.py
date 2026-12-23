"""A department's own S3 or MinIO bucket as the place its files live.

Decision 31 in ``docs/FILE_STORAGE_HARDENING.md``. The bucket, credentials and
endpoint are the department's, from its File Storage settings — never an
installation-wide setting. ``file_storage_service`` decides when this backend
is used; this module only knows how to talk to a bucket.

**A stored reference** is ``s3://<bucket>/<organization_id>/<area>/…``: the
same org-first layout as the uploads volume, with the bucket in front. The
bucket is part of the reference so a file stays findable after a department
points its settings at a different bucket. ``file_storage_service.resolve``
confines a reference to its organization and area by the key's leading
segments, exactly as it does a local path by its directory.

**Objects are encrypted before they leave the server** (``file_encryption``,
the same format as the uploads volume), so the bucket's operator never holds
plaintext and a leaked bucket gives nothing away without the installation's
file key.

**A custom endpoint must be one the operator listed** in
``S3_ALLOWED_ENDPOINTS`` (owner decision 2026-11-01, clarified 2026-11-03).
Without one, botocore derives AWS's own endpoint from the region. The
allowlist is enforced when settings are saved and again whenever a client is
built (``check_config`` and ``S3Backend``), so an endpoint stored before the
allowlist existed stops being used rather than being grandfathered in.

**The server's own AWS credentials can stand in for the keys** (owner
decision 2026-12-21, for AWS deployments). A department that leaves both key
fields blank, on a bucket the operator listed in ``S3_ROLE_BUCKETS``, is
served with botocore's default credential chain, which on ECS is the task's
IAM role. Never with a custom endpoint: those credentials are signed only for
Amazon S3's own endpoints.

**The endpoint is then checked before any request** (``check_endpoint``).
Private addresses and plain HTTP need the operator's
``S3_ALLOW_PRIVATE_ENDPOINT``; cloud-metadata hosts are refused regardless.
botocore resolves the host again when it connects, so a DNS-rebinding window
remains between the check and the request, narrowed by re-checking each time
``file_storage_service`` builds a client (its config cache is short). The
allowlist is what makes that window tolerable: the hostname is now the
operator's choice, not a department administrator's.
"""

import hashlib
import hmac
import json
import re
from dataclasses import dataclass
from typing import Any, Iterator, Mapping, Optional
from urllib.parse import urlparse, urlunparse

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import BotoCoreError, ClientError
from loguru import logger

from app.core import file_encryption
from app.core.config import normalize_endpoint_url, settings
from app.services.remote_storage import (
    RemoteBackend,
    RemoteConfig,
    RemotePlatform,
    RemoteRef,
    RemoteStorageError,
)
from app.utils.url_validator import BLOCKED_HOSTNAMES, assert_outbound_url_safe

SCHEME = "s3://"

# S3's own naming rule: 3–63 characters, lowercase letters, digits, dots and
# hyphens, starting and ending with a letter or digit. Checked here because a
# bucket name is the first segment of every stored reference.
_BUCKET_NAME = re.compile(r"^[a-z0-9][a-z0-9.\-]{1,61}[a-z0-9]$")

# Without an endpoint and a region botocore cannot sign a request at all;
# this is AWS's own default.
DEFAULT_REGION = "us-east-1"

_CLIENT_CONFIG = BotoConfig(
    signature_version="s3v4",
    connect_timeout=5,
    read_timeout=30,
    retries={"max_attempts": 3, "mode": "standard"},
)

# Object-store error codes that mean "not there", as opposed to "could not ask".
_MISSING_CODES = frozenset({"404", "NoSuchKey", "NotFound"})


class S3StorageError(RemoteStorageError):
    """The bucket could not be reached, or refused the request."""


@dataclass(frozen=True)
class S3Location:
    bucket: str
    key: str


def is_ref(ref: Any) -> bool:
    return isinstance(ref, str) and ref.startswith(SCHEME)


def parse_ref(ref: Any) -> Optional[S3Location]:
    """The bucket and key a stored reference names, or None if it is not one."""
    if not is_ref(ref):
        return None
    bucket, _, key = ref[len(SCHEME) :].partition("/")
    if not _BUCKET_NAME.match(bucket) or not key:
        return None
    return S3Location(bucket, key)


def make_ref(bucket: str, key: str) -> str:
    return f"{SCHEME}{bucket}/{key}"


@dataclass(frozen=True)
class S3Config(RemoteConfig):
    """What one department's settings say about its bucket."""

    bucket: str
    #: Both None when the server's own AWS credentials are used instead
    #: (``S3_ROLE_BUCKETS``); never one without the other.
    access_key_id: Optional[str]
    secret_access_key: Optional[str]
    region: Optional[str] = None
    endpoint_url: Optional[str] = None

    @property
    def uses_server_credentials(self) -> bool:
        return self.access_key_id is None and self.secret_access_key is None

    @property
    def container(self) -> str:
        return self.bucket

    def describe(self) -> Mapping[str, Any]:
        return {
            "bucket": self.bucket,
            "endpoint_url": self.endpoint_url,
            "region": self.region,
        }

    def fingerprint(self) -> str:
        """A keyed digest of everything that decides where files go and who
        writes them. Recorded when a connection test passes; a later change to
        any of these no longer matches, so new uploads stop going to a bucket
        nobody has tested. Keyed with SECRET_KEY so neither the secret access
        key nor a matching record can be derived from what is stored."""
        canonical = json.dumps(
            [
                self.bucket,
                self.region or "",
                self.endpoint_url or "",
                self.access_key_id or "",
                self.secret_access_key or "",
                # Moving between keys and the server's credentials changes
                # who writes the files, so it must not match an old test. Key
                # configurations keep the digest they had before this option
                # existed, so a bucket already tested with keys stays tested.
                *(["server-credentials"] if self.uses_server_credentials else []),
            ],
            separators=(",", ":"),
        )
        return hmac.new(
            settings.SECRET_KEY.encode(), canonical.encode(), hashlib.sha256
        ).hexdigest()


def config_from_settings(
    file_storage: Optional[Mapping[str, Any]],
) -> Optional[S3Config]:
    """The S3 configuration in a department's (decrypted) ``file_storage``
    settings, or None when the bucket or exactly one key is missing. With both
    keys blank the configuration uses the server's own AWS credentials, which
    :func:`check_config` allows only for a bucket the operator listed in
    ``S3_ROLE_BUCKETS`` with no custom endpoint. That is judged there, not
    here, so that unlisting an activated bucket leaves it the store the
    department writes to and refuses the upload, instead of quietly sending
    new files to the uploads volume. The platform choice itself is not judged
    here either: a file already in the bucket is read with these credentials
    whatever the department now picks for new files.
    """
    if not isinstance(file_storage, Mapping):
        return None

    def text(name: str) -> Optional[str]:
        value = file_storage.get(name)
        return value.strip() if isinstance(value, str) and value.strip() else None

    bucket = text("s3_bucket_name")
    key_id = text("s3_access_key_id")
    secret = text("s3_secret_access_key")
    endpoint = text("s3_endpoint_url")
    if not bucket:
        return None
    if bool(key_id) != bool(secret):
        return None
    return S3Config(
        bucket=bucket,
        access_key_id=key_id,
        secret_access_key=secret,
        region=text("s3_region"),
        endpoint_url=endpoint,
    )


SERVER_CREDENTIALS_NOT_ALLOWED = (
    "This bucket cannot be used without an access key. Leaving both key "
    "fields blank uses this installation's own AWS credentials, which only "
    "works for a bucket whoever runs the installation listed in the "
    "S3_ROLE_BUCKETS server setting, and only with Amazon S3 (no custom "
    "endpoint)."
)


def assert_server_credentials_allowed(config: S3Config) -> None:
    """Raise ValueError when *config* would use the server's own AWS
    credentials for a bucket or endpoint the operator has not allowed. Checked
    again whenever a client is built, so removing a bucket from
    S3_ROLE_BUCKETS stops it being used at once."""
    if not config.uses_server_credentials:
        return
    if config.endpoint_url or config.bucket not in settings.get_s3_role_buckets():
        raise ValueError(SERVER_CREDENTIALS_NOT_ALLOWED)


def assert_bucket_allowed(config: S3Config, bucket: str) -> None:
    """Raise S3StorageError when the server's own credentials would be used
    on *bucket* and the operator has not listed it. A stored reference names
    its own bucket, which need not be the one now configured (a department
    that moved buckets, or a reference written into a record), so every
    request is checked, not only the configuration."""
    if config.uses_server_credentials and (
        config.endpoint_url or bucket not in settings.get_s3_role_buckets()
    ):
        logger.error(
            f"Refused a request to S3 bucket {bucket!r} with the server's own "
            "credentials: it is not listed in S3_ROLE_BUCKETS"
        )
        raise S3StorageError(SERVER_CREDENTIALS_NOT_ALLOWED)


def check_config(config: S3Config) -> None:
    """Refuse a configuration no request should be made with. Raises
    ValueError with a message an administrator can act on. Blocking (DNS):
    call it through ``asyncio.to_thread``."""
    if not _BUCKET_NAME.match(config.bucket):
        raise ValueError(
            "The bucket name is not a valid S3 bucket name (3–63 lowercase "
            "letters, digits, dots or hyphens)."
        )
    assert_server_credentials_allowed(config)
    if config.endpoint_url:
        assert_endpoint_allowed(config.endpoint_url)
        check_endpoint(config.endpoint_url)


ENDPOINT_NOT_ALLOWED = (
    "This S3 endpoint is not one this installation allows. A self-hosted S3 "
    "or MinIO endpoint is set by whoever runs the installation, in the "
    "S3_ALLOWED_ENDPOINTS server setting; ask them to add it, or clear the "
    "endpoint to use Amazon S3."
)


def endpoint_allowed(url: Optional[str]) -> bool:
    """Whether *url* is exactly one of the operator's S3_ALLOWED_ENDPOINTS,
    compared in normalised form. A URL that does not parse is not allowed."""
    try:
        wanted = normalize_endpoint_url(url or "")
    except ValueError:
        return False
    for entry in settings.get_s3_allowed_endpoints():
        try:
            if normalize_endpoint_url(entry) == wanted:
                return True
        except ValueError:
            continue
    return False


def same_endpoint(a: Optional[str], b: Optional[str]) -> bool:
    """Whether two stored endpoint values name the same endpoint."""
    left, right = (a or "").strip(), (b or "").strip()
    if not left or not right:
        return left == right
    try:
        return normalize_endpoint_url(left) == normalize_endpoint_url(right)
    except ValueError:
        return left == right


def assert_endpoint_allowed(url: str) -> None:
    """Raise ValueError unless *url* is an operator-listed endpoint. The
    message deliberately does not repeat the URL: it is logged with the
    department's id wherever a refused store is reported."""
    if not endpoint_allowed(url):
        raise ValueError(ENDPOINT_NOT_ALLOWED)


def check_endpoint(url: str) -> None:
    # Deliberately still run for an allowlisted endpoint. The allowlist names
    # a hostname; this check is what notices that the name now resolves to an
    # internal or metadata address (a listed third-party provider's DNS is not
    # the operator's to control). An operator whose listed endpoint is a LAN
    # MinIO says so once more with S3_ALLOW_PRIVATE_ENDPOINT, which existing
    # bundled-MinIO installations already set — so listing never silently
    # widens what a hostname may resolve to.
    allow_private = settings.S3_ALLOW_PRIVATE_ENDPOINT
    parsed = urlparse(url.strip())
    if parsed.scheme == "http":
        if not allow_private:
            raise ValueError(
                "The S3 endpoint must use HTTPS. A plain-HTTP endpoint on a "
                "private network (such as the bundled MinIO) needs the "
                "operator to set S3_ALLOW_PRIVATE_ENDPOINT=true."
            )
        # The shared guard requires HTTPS outside development; the operator
        # has accepted plain HTTP here, so run its remaining checks
        # (hostname present, metadata hosts blocked) on the same address.
        parsed = parsed._replace(scheme="https")
    if parsed.hostname in BLOCKED_HOSTNAMES:
        raise ValueError("The S3 endpoint address is not allowed.")
    try:
        assert_outbound_url_safe(urlunparse(parsed), allow_private=allow_private)
    except ValueError as exc:
        if allow_private:
            raise ValueError(f"The S3 endpoint is not allowed: {exc}") from exc
        raise ValueError(
            f"The S3 endpoint is not allowed: {exc}. An endpoint on a private "
            "network needs the operator to set S3_ALLOW_PRIVATE_ENDPOINT=true."
        ) from exc


def _error_code(exc: ClientError) -> str:
    error = exc.response.get("Error") or {}
    return str(error.get("Code") or "")


class S3Backend:
    """One department's bucket. Every method is blocking: callers run it
    through ``asyncio.to_thread``. Failures surface as :class:`S3StorageError`
    with the underlying error logged, never with credentials in the message.
    """

    def __init__(self, config: S3Config, client: Any = None):
        # Fail closed at the builder too, not only in check_config: a client
        # is never made for an endpoint the operator has not listed, whatever
        # path reached here.
        if config.endpoint_url:
            assert_endpoint_allowed(config.endpoint_url)
        assert_server_credentials_allowed(config)
        self.config = config
        if client is not None:
            self._client = client
            return
        # With both keys None, boto3 falls back to its default credential
        # chain (on ECS, the task role from the container credentials
        # endpoint), which assert_server_credentials_allowed has just allowed.
        # The chain is resolved here, when the client is made: that can block
        # on the credentials endpoint, so this constructor runs off the event
        # loop like every other method, and a chain that cannot be loaded
        # (say an access key ID in the environment without its secret) is a
        # configuration problem, not an unhandled error.
        try:
            self._client = boto3.client(
                "s3",
                endpoint_url=config.endpoint_url,
                region_name=config.region or DEFAULT_REGION,
                aws_access_key_id=config.access_key_id,
                aws_secret_access_key=config.secret_access_key,
                config=_CLIENT_CONFIG.merge(
                    # MinIO and most S3-compatible stores serve buckets by
                    # path, not by a bucket subdomain that would need its own
                    # DNS.
                    BotoConfig(s3={"addressing_style": "path"})
                    if config.endpoint_url
                    else BotoConfig()
                ),
            )
        except BotoCoreError as exc:
            logger.error(
                f"Could not build an S3 client for bucket {config.bucket!r}: "
                f"{type(exc).__name__}"
            )
            raise ValueError(
                "The server's AWS credentials could not be loaded. Whoever "
                "runs this installation should check its AWS credential "
                "settings."
            ) from exc

    def _fail(
        self, action: str, location: S3Location, exc: Exception
    ) -> S3StorageError:
        logger.error(
            f"S3 {action} failed for s3://{location.bucket}/{location.key}: "
            f"{type(exc).__name__}: {exc}"
        )
        return S3StorageError(f"S3 {action} failed")

    def put(self, location: S3Location, plaintext: bytes) -> None:
        """Encrypt *plaintext* and store it at *location*."""
        body = file_encryption.encrypt_bytes(plaintext)
        try:
            self._client.put_object(
                Bucket=location.bucket,
                Key=location.key,
                Body=body,
                ContentType="application/octet-stream",
            )
        except (BotoCoreError, ClientError) as exc:
            raise self._fail("upload", location, exc) from exc

    def exists(self, location: S3Location) -> bool:
        try:
            self._client.head_object(Bucket=location.bucket, Key=location.key)
        except ClientError as exc:
            if _error_code(exc) in _MISSING_CODES:
                return False
            raise self._fail("existence check", location, exc) from exc
        except BotoCoreError as exc:
            raise self._fail("existence check", location, exc) from exc
        return True

    def _get(self, location: S3Location, **kwargs: Any) -> Mapping[str, Any]:
        try:
            response: Mapping[str, Any] = self._client.get_object(
                Bucket=location.bucket, Key=location.key, **kwargs
            )
        except ClientError as exc:
            if _error_code(exc) in _MISSING_CODES:
                raise FileNotFoundError(
                    f"s3://{location.bucket}/{location.key}"
                ) from exc
            raise self._fail("read", location, exc) from exc
        except BotoCoreError as exc:
            raise self._fail("read", location, exc) from exc
        return response

    def read_bytes(self, location: S3Location) -> bytes:
        size, chunks = self.open_plaintext(location)
        data = b"".join(chunks)
        if len(data) != size:
            raise file_encryption.FileDecryptionError("The file is truncated")
        return data

    def _head_bytes(self, location: S3Location) -> tuple[bytes, Mapping[str, Any]]:
        response = self._get(
            location, Range=f"bytes=0-{file_encryption.HEADER_SIZE - 1}"
        )
        body = response["Body"]
        try:
            head: bytes = body.read()
        except (BotoCoreError, ClientError) as exc:
            raise self._fail("read", location, exc) from exc
        finally:
            body.close()
        return head, response

    def key_id(self, location: S3Location) -> Optional[bytes]:
        """The key the object was encrypted under; None for a plain object."""
        head, _response = self._head_bytes(location)
        return file_encryption.key_id_from_head(head)

    def plaintext_size(self, location: S3Location) -> int:
        head, response = self._head_bytes(location)
        # A ranged response's ContentLength is the range's; the whole object's
        # length is the figure after the slash in ContentRange.
        content_range = str(response.get("ContentRange") or "")
        _, _, total = content_range.rpartition("/")
        stored_size = int(total) if total.isdigit() else len(head)
        return file_encryption.plaintext_size_from_head(head, stored_size)

    def open_plaintext(self, location: S3Location) -> tuple[int, Iterator[bytes]]:
        """``(plaintext size, chunk iterator)``; the body is closed when the
        iterator finishes or is discarded."""
        response = self._get(location)
        body = response["Body"]
        try:
            size, chunks = file_encryption.open_plaintext_reader(
                body, int(response.get("ContentLength") or 0)
            )
        except BaseException:
            body.close()
            raise

        def closing() -> Iterator[bytes]:
            try:
                yield from chunks
            except (BotoCoreError, ClientError) as exc:
                raise self._fail("read", location, exc) from exc
            finally:
                body.close()

        return size, closing()

    def delete(self, location: S3Location) -> bool:
        """True when the object is gone afterwards; S3 reports success for a
        key that was already absent, which is the same outcome."""
        try:
            self._client.delete_object(Bucket=location.bucket, Key=location.key)
        except (BotoCoreError, ClientError) as exc:
            logger.warning(
                f"Could not remove s3://{location.bucket}/{location.key}: "
                f"{type(exc).__name__}: {exc}"
            )
            return False
        return True


# ----------------------------------------------------------------------------
# The platform, as file_storage_service sees it
# ----------------------------------------------------------------------------


class S3Store(RemoteBackend):
    """:class:`S3Backend` addressed by stored reference."""

    def __init__(self, backend: S3Backend):
        self.backend = backend
        self.config = backend.config

    def _location(self, ref: str) -> S3Location:
        location = parse_ref(ref)
        if location is None:
            raise ValueError("Not an S3 reference")
        assert_bucket_allowed(self.backend.config, location.bucket)
        return location

    def ref_for(self, key: str) -> str:
        return make_ref(self.backend.config.bucket, key)

    def put(self, ref: str, plaintext: bytes) -> None:
        self.backend.put(self._location(ref), plaintext)

    def exists(self, ref: str) -> bool:
        return self.backend.exists(self._location(ref))

    def read_bytes(self, ref: str) -> bytes:
        return self.backend.read_bytes(self._location(ref))

    def plaintext_size(self, ref: str) -> int:
        return self.backend.plaintext_size(self._location(ref))

    def open_plaintext(self, ref: str) -> tuple[int, Iterator[bytes]]:
        return self.backend.open_plaintext(self._location(ref))

    def delete(self, ref: str) -> bool:
        # Deletion is best effort and callers have often committed already, so
        # a refused bucket is a logged failure (False), as the contract asks,
        # not an exception. Reads and writes still raise.
        try:
            location = self._location(ref)
        except S3StorageError:
            return False
        return self.backend.delete(location)

    def key_id(self, ref: str) -> Optional[bytes]:
        return self.backend.key_id(self._location(ref))


class S3Platform(RemotePlatform):
    name = "s3"
    label = "Amazon S3"
    short_label = "S3"
    container_noun = "bucket"
    scheme = SCHEME
    test_failure_hint = (
        "Check the bucket name, region and endpoint, and that the keys have "
        "s3:PutObject, s3:GetObject and s3:DeleteObject on its objects and "
        "s3:ListBucket on the bucket itself."
    )
    incomplete_hint = (
        "Save the bucket name, access key ID and secret access key first. "
        "Both keys may be left blank only for a bucket listed in the "
        "S3_ROLE_BUCKETS server setting."
    )

    def parse_ref(self, ref: Any) -> Optional[RemoteRef]:
        location = parse_ref(ref)
        if location is None:
            return None
        return RemoteRef(self.name, location.bucket, location.key)

    def config_from_settings(
        self, file_storage: Optional[Mapping[str, Any]]
    ) -> Optional[RemoteConfig]:
        return config_from_settings(file_storage)

    def check_config(self, config: RemoteConfig) -> None:
        if not isinstance(config, S3Config):
            raise TypeError("Not an S3 configuration")
        check_config(config)

    def backend(self, config: RemoteConfig) -> RemoteBackend:
        if not isinstance(config, S3Config):
            raise TypeError("Not an S3 configuration")
        return S3Store(S3Backend(config))


PLATFORM = S3Platform()
