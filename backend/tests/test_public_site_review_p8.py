"""A malformed page number on the public website (app review B26, PP8-1).

The website's list pages take ``?page=`` and the timeline ``?decade=``. Both
were typed as integers with bounds, so ``?page=abc``, ``?page=0`` or
``?decade=1645`` failed FastAPI's validation and answered the app's JSON 422
(``{"detail": [...]}``) on an HTML website, where every other unknown address
answers the website's own Not Found page. A visitor following a mangled link
got a JSON error, and the 422 answered before the website's own switch was
read, so it did so even while the website was switched off.
"""

from types import SimpleNamespace

import pytest
from fastapi.responses import HTMLResponse

pytestmark = pytest.mark.unit

_WEBSITE_NOT_FOUND = "<p>website not found</p>"

_LIST_PAGES = (
    "/news",
    "/minutes",
    "/history/people",
    "/history/photos",
)

_BAD_PAGES = ("abc", "0", "-1", "10001", "1.5", "", "1e3", "１")
_BAD_DECADES = ("abc", "1645", "-10", "10000", "", "1e3")


class _NoDatabase:
    async def execute(self, *_args, **_kwargs):
        raise AssertionError("no query expected")


def _client(monkeypatch, site_value):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api.public import site
    from app.core.database import get_db

    async def fixed_site(_db):
        return site_value

    async def no_limit():
        return None

    async def website_not_found(_request, _db, _site):
        return HTMLResponse(_WEBSITE_NOT_FOUND, status_code=404)

    monkeypatch.setattr(site, "_site", fixed_site)
    monkeypatch.setattr(site, "_not_found", website_not_found)
    app = FastAPI()
    app.include_router(site.router)
    app.dependency_overrides[get_db] = lambda: _NoDatabase()
    app.dependency_overrides[site._rate_limit_site] = no_limit
    return TestClient(app)


@pytest.fixture
def switched_off(monkeypatch):
    return _client(monkeypatch, None)


@pytest.fixture
def switched_on(monkeypatch):
    # Never read past the page-number check: any attribute access other than
    # the ones a not-found answer needs would fail loudly here.
    return _client(monkeypatch, SimpleNamespace())


@pytest.mark.parametrize("path", _LIST_PAGES)
@pytest.mark.parametrize("page", _BAD_PAGES)
def test_a_malformed_page_is_the_websites_not_found(switched_on, path, page):
    from app.api.public.site import ROUTE_PREFIX

    response = switched_on.get(f"{ROUTE_PREFIX}{path}", params={"page": page})
    assert response.status_code == 404
    assert response.text == _WEBSITE_NOT_FOUND


@pytest.mark.parametrize("decade", _BAD_DECADES)
def test_a_malformed_decade_is_the_websites_not_found(switched_on, decade):
    from app.api.public.site import ROUTE_PREFIX

    response = switched_on.get(
        f"{ROUTE_PREFIX}/history/timeline", params={"decade": decade}
    )
    assert response.status_code == 404
    assert response.text == _WEBSITE_NOT_FOUND


@pytest.mark.parametrize("path", _LIST_PAGES)
def test_a_malformed_page_on_a_switched_off_website_is_a_bare_404(switched_off, path):
    from app.api.public.site import _BARE_NOT_FOUND, ROUTE_PREFIX

    response = switched_off.get(f"{ROUTE_PREFIX}{path}", params={"page": "abc"})
    assert response.status_code == 404
    assert response.text == _BARE_NOT_FOUND


def test_a_malformed_decade_on_a_switched_off_website_is_a_bare_404(switched_off):
    from app.api.public.site import _BARE_NOT_FOUND, ROUTE_PREFIX

    response = switched_off.get(
        f"{ROUTE_PREFIX}/history/timeline", params={"decade": "abc"}
    )
    assert response.status_code == 404
    assert response.text == _BARE_NOT_FOUND


@pytest.mark.parametrize(
    ("text", "number"),
    [("1", 1), ("2", 2), ("01", 1), ("10000", 10_000)],
)
def test_a_well_formed_page_is_read(text, number):
    from app.api.public.site import _page_number

    assert _page_number(text) == number


@pytest.mark.parametrize("text", _BAD_PAGES + ("1" * 50,))
def test_a_malformed_page_reads_as_none(text):
    from app.api.public.site import _page_number

    assert _page_number(text) is None


@pytest.mark.parametrize(
    ("text", "decade"), [("0", 0), ("1640", 1640), ("2020", 2020), ("9990", 9990)]
)
def test_a_well_formed_decade_is_read(text, decade):
    from app.api.public.site import _decade_year

    assert _decade_year(text) == decade


@pytest.mark.parametrize("text", _BAD_DECADES)
def test_a_malformed_decade_reads_as_none(text):
    from app.api.public.site import _decade_year

    assert _decade_year(text) is None
