"""Revoking a proxy that has already voted is refused, however many votes
its ballot recorded.

A proxy ballot records one vote per item, but the revoke looked for the
proxy's votes with ``scalar_one_or_none()``, which raises
``MultipleResultsFound`` on a second row. Revoking after any proxy ballot of
two or more votes therefore failed with a 500 instead of the refusal.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.exc import MultipleResultsFound

from app.services.election_service import ElectionService

pytestmark = pytest.mark.unit

AUTH_ID = "auth-morgan"


def _rows_result(rows):
    """A result over ``rows`` that behaves as SQLAlchemy's does."""
    result = MagicMock()

    def one_or_none():
        if len(rows) > 1:
            raise MultipleResultsFound("Multiple rows were found")
        return rows[0] if rows else None

    result.scalar_one_or_none.side_effect = one_or_none
    result.scalars.return_value.first.return_value = rows[0] if rows else None
    result.scalars.return_value.all.return_value = list(rows)
    return result


def _service(proxy_votes):
    election = SimpleNamespace(
        proxy_authorizations=[{"id": AUTH_ID, "revoked_at": None}]
    )
    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[_rows_result([election]), _rows_result(proxy_votes)]
    )
    db.commit = AsyncMock()
    return ElectionService(db), db, election


@pytest.mark.parametrize("vote_count", [1, 3])
async def test_revoke_is_refused_once_the_proxy_has_voted(vote_count):
    service, db, election = _service([object() for _ in range(vote_count)])

    ok, error = await service.revoke_proxy_authorization(
        uuid.uuid4(), uuid.uuid4(), AUTH_ID, uuid.uuid4()
    )

    assert ok is False
    assert error is not None
    assert "already cast a vote" in error
    assert election.proxy_authorizations[0]["revoked_at"] is None
    db.commit.assert_not_called()
