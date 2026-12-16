"""Secret comparisons answer "no match" for non-ASCII input instead of raising.

``hmac.compare_digest`` (and ``secrets.compare_digest``, the same function)
raises ``TypeError`` when handed a ``str`` with any non-ASCII character. Every
comparison below takes at least one side from a request — a header, a cookie,
a query parameter or a form field — and Starlette decodes headers and cookies
as latin-1, so a single byte above 0x7f in a signature or a state cookie
turned a refusal into a 500. A TOTP code is the sharpest case: ``isdigit()``
is true for Arabic-Indic digits, so ``"١٢٣٤٥٦"`` passed the code's own guard
and then raised inside the comparison.

``app.utils.constant_time.text_equals`` compares the UTF-8 bytes instead, and
``test_compare_digest_sweep.py`` keeps every caller on it.
"""

import hashlib
import hmac
import time

import pyotp
import pytest

from app.api.public.salesforce_webhook import _verify_signature
from app.core.security import verify_hash_chain
from app.core.security_middleware import CSRFProtection
from app.services.integration_services import webhook_service, zeffy_service
from app.services.integration_services.ical_service import (
    ORG_FEED_TOKEN_HASH_KEY,
    org_feed_token_matches,
)
from app.services.mfa_service import (
    find_matching_recovery_code,
    hash_recovery_code,
    verify_totp_get_timestep,
)
from app.utils.constant_time import text_equals

pytestmark = pytest.mark.unit

NON_ASCII = "é"


class TestTextEquals:
    def test_equal_text_matches(self):
        assert text_equals("abc123", "abc123") is True

    def test_different_text_does_not_match(self):
        assert text_equals("abc123", "abc124") is False

    def test_non_ascii_text_compares_rather_than_raising(self):
        assert text_equals("caf" + NON_ASCII, "cafe") is False
        assert text_equals("caf" + NON_ASCII, "caf" + NON_ASCII) is True

    def test_a_lone_surrogate_compares_rather_than_raising(self):
        # A str can carry one (surrogateescape decoding produces them), and a
        # plain UTF-8 encode raises UnicodeEncodeError on it.
        assert text_equals("a\udcff", "a") is False
        assert text_equals("a\udcff", "a\udcff") is True


class TestCallersRefuseNonAsciiInput:
    def test_totp_with_arabic_indic_digits_is_refused(self):
        secret = pyotp.random_base32()
        assert verify_totp_get_timestep(secret, "١٢٣٤٥٦") is None

    def test_recovery_code_with_non_ascii_is_refused(self):
        stored = [hash_recovery_code("ABCD-EFGH")]
        assert find_matching_recovery_code("ABCD-EFG" + NON_ASCII, stored) is None

    def test_webhook_hmac_signature_with_non_ascii_is_refused(self):
        assert (
            webhook_service.verify_hmac_signature(
                b"{}", "s3cret", "sha256=" + NON_ASCII
            )
            is False
        )

    def test_webhook_shared_secret_with_non_ascii_is_refused(self):
        assert webhook_service.verify_shared_secret(NON_ASCII, "s3cret") is False

    def test_zeffy_signature_with_non_ascii_is_refused(self):
        header = f"t=1700000000,v1={NON_ASCII}"
        assert (
            zeffy_service.verify_signature(b"{}", header, "s3cret", now=1700000000)
            is False
        )

    def test_salesforce_signature_with_non_ascii_is_refused(self):
        ts = str(int(time.time()))
        assert _verify_signature(b"{}", "s3cret", "sha256=" + NON_ASCII, ts) is False

    def test_csrf_token_with_non_ascii_is_refused(self):
        assert CSRFProtection.validate_token(NON_ASCII, "token") is False

    def test_hash_chain_with_non_ascii_hash_is_refused(self):
        assert verify_hash_chain("prev", "data", NON_ASCII) is False

    def test_ical_feed_token_with_non_ascii_digest_is_refused(self):
        assert (
            org_feed_token_matches({ORG_FEED_TOKEN_HASH_KEY: NON_ASCII}, "token")
            is False
        )


class TestCallersStillAcceptTheRightValue:
    def test_webhook_hmac_signature_still_verifies(self):
        expected = hmac.new(b"s3cret", b"{}", hashlib.sha256).hexdigest()
        assert webhook_service.verify_hmac_signature(
            b"{}", "s3cret", "sha256=" + expected
        )

    def test_salesforce_signature_still_verifies(self):
        ts = str(int(time.time()))
        expected = hmac.new(
            b"s3cret", f"{ts}.".encode() + b"{}", hashlib.sha256
        ).hexdigest()
        assert _verify_signature(b"{}", "s3cret", "sha256=" + expected, ts)

    def test_recovery_code_still_matches(self):
        stored = [hash_recovery_code("ABCD-EFGH")]
        assert find_matching_recovery_code("abcd-efgh", stored) == stored[0]

    def test_csrf_token_still_matches(self):
        assert CSRFProtection.validate_token("token", "token") is True


class TestBytes:
    def test_bytes_compare_as_they_are(self):
        assert text_equals(b"key-1", b"key-1") is True
        assert text_equals(b"key-1", b"key-2") is False

    def test_text_and_its_utf8_bytes_match(self):
        assert text_equals("caf" + NON_ASCII, ("caf" + NON_ASCII).encode()) is True
