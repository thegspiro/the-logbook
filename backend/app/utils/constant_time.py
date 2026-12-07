"""Constant-time comparison of secrets."""

import hmac


def _as_bytes(value: str | bytes) -> bytes:
    if isinstance(value, bytes):
        return value
    return value.encode("utf-8", "surrogatepass")


def text_equals(a: str | bytes, b: str | bytes) -> bool:
    """Whether two secrets are equal, compared in constant time.

    ``hmac.compare_digest`` raises ``TypeError`` on a ``str`` holding any
    non-ASCII character, and most of the values compared here come from a
    request (a header, a cookie, a query parameter, a form field), so a stray
    byte turned a refusal into a 500. Text is compared as UTF-8 bytes, which
    answers it with ``False`` instead; ``surrogatepass`` keeps a lone
    surrogate, which a ``str`` can carry, from raising in the encode. Bytes,
    such as the key ids in ``file_encryption``, are compared as they are.
    """
    return hmac.compare_digest(_as_bytes(a), _as_bytes(b))
