"""The lookup key for a bearer token carried in a link."""

import hashlib


def link_token_hash(token: str) -> str:
    """Hex SHA-256 of *token*, which is what a lookup matches on.

    The token itself is stored encrypted and never queried, so a copy of the
    database or a backup yields no working link. A plain hash rather than a
    password KDF, because these tokens are random and at least 192 bits long:
    there is no dictionary to slow down.
    """
    return hashlib.sha256(token.encode()).hexdigest()
