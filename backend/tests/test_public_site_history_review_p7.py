"""Three defects in the public website's History pages (app review B26,
PP7-3 to PP7-5).

PP7-3: History's signed-link check encoded the token's payload as ASCII and
compared signatures with ``hmac.compare_digest``, which refuses a non-ASCII
string. The website's file route takes the token with no pattern, so
``/public-site/history/files/%C3%A9.x`` raised and answered 500, whatever the
website's state, where every failure is meant to be a bare 404.

PP7-4: an article's date was the stored UTC instant's own date, so an article
published at 20:30 on 2 December in New York (01:30Z on the 3rd) read
"3 December". It is now the department's date, as the minutes pages already
give theirs.

PP7-5: the timeline's ``decade`` was limited to 1700 on while History's dates
are not, so an archive reaching back to the 1640s linked a page that answered
with the API's JSON 422 rather than the website's Not Found.
"""

from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from app.models.history import DatePrecision
from app.services import history_public_links as links
from app.services import public_site_history as history_pages

pytestmark = pytest.mark.unit

NEW_YORK = ZoneInfo("America/New_York")
EVENING_IN_NEW_YORK = datetime(2026, 12, 3, 1, 30, tzinfo=timezone.utc)
STORED_WITHOUT_ZONE = datetime(2026, 12, 3, 1, 30)


@pytest.mark.parametrize("token", ["é.a", "a.é", "ü" * 20 + ".sig"])
def test_a_non_ascii_token_is_refused_not_raised(token):
    assert links.verify(token) is None


def _day(day: date) -> str:
    return history_pages.written_date(day, DatePrecision.DAY)


@pytest.mark.parametrize("published", [EVENING_IN_NEW_YORK, STORED_WITHOUT_ZONE])
def test_an_article_in_the_list_carries_the_departments_date(published):
    brief = history_pages._article_brief(
        {"id": "a-1", "title": "Ladder 1", "published_at": published}, NEW_YORK
    )
    assert _day(date(2026, 12, 2)) in brief["meta"]
    assert _day(date(2026, 12, 3)) not in brief["meta"]


def test_an_article_page_carries_the_departments_date():
    view = {
        "id": "a-1",
        "title": "Ladder 1",
        "published_at": EVENING_IN_NEW_YORK,
        "blocks": [],
        "events": [],
        "documents": [],
    }
    record = history_pages._article_record(view, NEW_YORK)
    assert _day(date(2026, 12, 2)) in record["meta"]


class _NoDatabase:
    async def execute(self, *_args, **_kwargs):
        raise AssertionError("no query expected")


@pytest.fixture
def client(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api.public import site
    from app.core.database import get_db

    async def no_site(_db):
        return None

    async def no_limit():
        return None

    monkeypatch.setattr(site, "_site", no_site)
    app = FastAPI()
    app.include_router(site.router)
    app.dependency_overrides[get_db] = lambda: _NoDatabase()
    app.dependency_overrides[site._rate_limit_site] = no_limit
    return TestClient(app)


@pytest.mark.parametrize("decade", [1640, 1000])
def test_an_early_decade_is_a_page_question_not_a_422(client, decade):
    """PP7-5: History's dates are not limited to 1700 on, so the timeline
    links a decade like 1640; the website must answer it as a page, not with
    the API's JSON 422."""
    from app.api.public.site import ROUTE_PREFIX

    response = client.get(f"{ROUTE_PREFIX}/history/timeline?decade={decade}")
    assert response.status_code == 404


def test_a_non_ascii_file_link_is_a_bare_404(client):
    from app.api.public.site import ROUTE_PREFIX

    response = client.get(f"{ROUTE_PREFIX}/history/files/%C3%A9.x")
    assert response.status_code == 404
