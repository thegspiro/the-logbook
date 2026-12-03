"""``/public/v1/events/public`` refuses an offset past the public routes' cap
(app review B26, PP7-1).

``offset`` had a floor and no ceiling, so a caller holding a portal key could
send ``offset=100000000000000000000``. SQLAlchemy writes it into ``LIMIT``,
MySQL rejects the statement (1064), and the request answered 500. The other
public routes cap their offsets at 100,000; this one now does too, and an
out-of-range value is a 422 that never reaches the database.
"""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.public import portal
from app.core.database import get_db
from app.core.public_portal_security import authenticate_api_key
from app.models.public_portal import PublicPortalAPIKey

pytestmark = pytest.mark.unit


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(portal.router)

    class NoDatabase:
        async def execute(self, *_args, **_kwargs):
            raise AssertionError("an out-of-range offset reached the database")

    # FastAPI resolves dependencies before it validates query parameters, so
    # the stand-in session is created either way; only a query fails.
    app.dependency_overrides[get_db] = NoDatabase

    app.dependency_overrides[authenticate_api_key] = lambda: PublicPortalAPIKey(
        organization_id="org-1"
    )
    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize("offset", [100_001, 10**20])
def test_an_offset_past_the_cap_is_refused(offset):
    response = _client().get("/public/v1/events/public", params={"offset": offset})
    assert response.status_code == 422
