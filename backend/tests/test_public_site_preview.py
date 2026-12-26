"""A signed-in member's preview of the public website.

Pinned:

* the preview shows the member's own department's website whether or not it
  is switched on, and sets aside nothing else: a page that is off is off, and
  a post that is not public is on no page of it;
* it is for members who manage the website, and a preview never changes what
  the public address answers;
* a previewed page is served on the members' address, so it may load nothing
  but the website's own stylesheet and images, and its links stay inside it;
* a draft or scheduled post is previewed on its own, by its id.
"""

import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute
from httpx import ASGITransport, AsyncClient

from app.api.dependencies import get_current_user
from app.api.public import site
from app.core.database import get_db
from app.models.public_site import PublicSitePost, PublicSiteSettings
from app.models.user import Organization
from tests.test_public_site_news import _no_cached_logo, _site_with_posts

__all__ = ["_no_cached_logo"]

PREVIEW = "/api/v1/public-site/preview"
POST_PREVIEW = "/api/v1/public-site/post-preview"
PUBLIC = "/public-site"
NGINX = Path(__file__).resolve().parents[2] / "frontend" / "nginx.conf"


def _static_extensions() -> tuple[str, ...]:
    """The extensions ``frontend/nginx.conf`` serves from its own files."""
    rule = re.search(r"location ~\* \\\.\(([a-z0-9|]+)\)\$ \{", NGINX.read_text())
    assert rule is not None
    return tuple(f".{extension}" for extension in rule.group(1).split("|"))


def _member(org, *permissions):
    return SimpleNamespace(
        organization_id=org.id,
        positions=[SimpleNamespace(permissions=list(permissions))],
        rank=None,
    )


def _client(db, user) -> AsyncClient:
    async def unlimited() -> None:
        return None

    app = FastAPI()
    app.include_router(site.preview_router, prefix="/api/v1")
    app.include_router(site.router)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[site._rate_limit_site] = unlimited
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


def _manager(db, org) -> AsyncClient:
    return _client(db, _member(org, "settings.manage"))


async def _post(db, org, **values) -> PublicSitePost:
    post = PublicSitePost(
        organization_id=str(org.id),
        **{
            "title": "Santa visit",
            "slug": "santa-visit",
            "body": "He is coming on the engine.",
            "status": "draft",
            **values,
        },
    )
    db.add(post)
    await db.flush()
    return post


def _served(router) -> list:
    """Every route a router answers, with the path it answers it at.

    FastAPI resolves an included router when a request arrives and not when
    it is included, so ``router.routes`` alone does not list them.
    """
    found = []
    for route in router.routes:
        if isinstance(route, APIRoute):
            found.append(route)
        else:
            found.extend(route.effective_route_contexts())
    return found


def _gates(route) -> set[str]:
    return {
        dependency.dependency.__qualname__
        for dependency in route.dependencies
        if dependency.dependency is not None
    }


@pytest.mark.unit
class TestTheAddresses:
    def test_every_address_of_the_website_has_a_preview(self):
        public = [route.path.removeprefix(PUBLIC) for route in _served(site.router)]
        previews = [
            route.path.removeprefix("/public-site/preview")
            for route in _served(site.preview_router)
            if route.path.startswith("/public-site/preview/")
        ]
        assert "/support/{slug}" in public
        assert previews == public

    def test_the_members_api_serves_it_behind_the_module_gate(self):
        from app.api.v1.api import api_router

        served = {route.path: route for route in _served(api_router)}
        module_gate = _gates(served["/public-site/settings"])
        assert module_gate
        for path in (
            "/public-site/preview/about",
            "/public-site/preview/assets/site.css",
            "/public-site/post-preview/{post_id}",
        ):
            assert module_gate <= _gates(served[path]), path
            assert site._previewing.__qualname__ in _gates(served[path]), path

    def test_nothing_on_it_is_in_the_api_schema(self):
        routes = _served(site.preview_router)
        assert routes
        assert not any(route.include_in_schema for route in routes)


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestTheWebsitePreview:
    async def test_shows_a_website_that_is_switched_off(self, db_session):
        org = await _site_with_posts(db_session, count=1, enabled=False)
        async with _manager(db_session, org) as client:
            public = await client.get(f"{PUBLIC}/")
            preview = await client.get(f"{PREVIEW}/")
        assert public.status_code == 404
        assert "Falls Church VFD" not in public.text
        assert preview.status_code == 200
        assert "Falls Church VFD" in preview.text
        assert "Post 1" in preview.text
        assert "Preview of the website." in preview.text
        assert "The website is switched off" in preview.text

    async def test_says_who_can_open_it_while_the_website_is_on(self, db_session):
        org = await _site_with_posts(db_session)
        async with _manager(db_session, org) as client:
            preview = await client.get(f"{PREVIEW}/")
            public = await client.get(f"{PUBLIC}/")
        assert "Only signed-in members who manage the website" in preview.text
        assert "switched off" not in preview.text
        assert "Preview" not in public.text

    async def test_a_page_may_load_only_the_websites_own_files(self, db_session):
        org = await _site_with_posts(db_session, public_url="https://www.fcvfd.example")
        async with _manager(db_session, org) as client:
            preview = await client.get(f"{PREVIEW}/news")
            public = await client.get(f"{PUBLIC}/news")
        assert preview.headers["content-security-policy"] == (
            "default-src 'none'; style-src 'self'; img-src 'self' data:; "
            "font-src 'self'; "
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        )
        assert preview.headers["x-robots-tag"] == "noindex, nofollow"
        assert preview.headers["cache-control"] == "no-store"
        assert '<meta name="robots" content="noindex, nofollow">' in preview.text
        assert 'rel="canonical"' not in preview.text
        assert 'rel="canonical"' in public.text
        assert "content-security-policy" not in public.headers
        assert "<script" not in preview.text

    async def test_its_links_stay_inside_it(self, db_session):
        org = await _site_with_posts(db_session, count=12, show_about=True)
        async with _manager(db_session, org) as client:
            page = await client.get(f"{PREVIEW}/news")
            links = re.findall(r'(?:href|src)="([^"]+)"', page.text)
            sheet = next(link for link in links if "/assets/site" in link)
            stylesheet = await client.get(sheet)
            older = await client.get(f"{PREVIEW}/news?page=2")
            post = await client.get(f"{PREVIEW}/news/post-12")
        assert links
        assert all(link.startswith((f"{PREVIEW}/", "#")) for link in links), links
        assert f'href="{PREVIEW}/about"' in page.text
        assert f'href="{PREVIEW}/news?page=2"' in page.text
        assert stylesheet.status_code == 200
        assert stylesheet.headers["content-type"].startswith("text/css")
        assert older.status_code == 200
        assert "Post 1" in older.text
        assert post.status_code == 200
        assert "Body of post 12." in post.text

    async def test_no_address_in_it_reads_as_a_static_file(self, db_session):
        """The members' web server answers any address ending in one of its
        static extensions from its own files, ahead of the API proxy, so a
        preview address ending in one is a 404 there and never reaches here."""
        org = await _site_with_posts(db_session, count=1)
        post = await _post(db_session, org)
        async with _manager(db_session, org) as client:
            pages = [
                await client.get(f"{PREVIEW}/"),
                await client.get(f"{PREVIEW}/news/post-1"),
                await client.get(f"{POST_PREVIEW}/{post.id}"),
            ]
            links = {
                link
                for page in pages
                for link in re.findall(r'(?:href|src)="([^"]+)"', page.text)
            }
            sheet = next(link for link in links if "/assets/" in link)
            stylesheet = await client.get(sheet)
        static = _static_extensions()
        assert ".css" in static
        taken = sorted(link for link in links if urlsplit(link).path.endswith(static))
        assert taken == []
        assert stylesheet.status_code == 200
        assert stylesheet.headers["content-type"].startswith("text/css")

    async def test_a_page_that_is_switched_off_is_not_previewed(self, db_session):
        org = await _site_with_posts(db_session, enabled=False, show_about=False)
        async with _manager(db_session, org) as client:
            about = await client.get(f"{PREVIEW}/about")
            unknown = await client.get(f"{PREVIEW}/no-such-page")
        assert about.status_code == 404
        assert unknown.status_code == 404
        assert "Falls Church VFD" in about.text
        assert "Preview of the website." in unknown.text

    async def test_a_post_that_is_not_public_is_on_no_page_of_it(self, db_session):
        org = await _site_with_posts(db_session, count=1)
        await _post(db_session, org)
        await _post(
            db_session,
            org,
            title="Open House",
            slug="open-house",
            status="published",
            published_at=datetime.now(timezone.utc) + timedelta(days=2),
        )
        async with _manager(db_session, org) as client:
            listed = await client.get(f"{PREVIEW}/news")
            draft = await client.get(f"{PREVIEW}/news/santa-visit")
            waiting = await client.get(f"{PREVIEW}/news/open-house")
        assert "Post 1" in listed.text
        assert "Santa visit" not in listed.text
        assert "Open House" not in listed.text
        assert draft.status_code == 404
        assert waiting.status_code == 404

    async def test_is_for_members_who_manage_the_website(self, db_session):
        org = await _site_with_posts(db_session)
        post = await _post(db_session, org)
        async with _client(db_session, _member(org, "events.view")) as client:
            page = await client.get(f"{PREVIEW}/")
            sheet = await client.get(f"{PREVIEW}/assets/site.css")
            one = await client.get(f"{POST_PREVIEW}/{post.id}")
        assert [page.status_code, sheet.status_code, one.status_code] == [403] * 3
        assert "Falls Church VFD" not in page.text
        assert "engine" not in one.text

    async def test_never_changes_what_the_public_address_answers(self, db_session):
        """The tests share one database session between requests, which is
        the case the preview's mark must not outlive."""
        org = await _site_with_posts(db_session, enabled=False)
        async with _manager(db_session, org) as client:
            assert (await client.get(f"{PREVIEW}/")).status_code == 200
            assert site._PREVIEW_KEY not in db_session.info
            public = await client.get(f"{PUBLIC}/")
        assert public.status_code == 404
        assert "Falls Church VFD" not in public.text
        async with _client(db_session, _member(org)) as client:
            assert (await client.get(f"{PREVIEW}/")).status_code == 403
            assert site._PREVIEW_KEY not in db_session.info

    async def test_shows_the_members_own_department(self, db_session):
        """One department per installation is the policy; the tenancy rule
        is kept all the same."""
        first = await _site_with_posts(db_session, count=1)
        second = Organization(name="Arlington VFD", slug="avfd")
        db_session.add(second)
        await db_session.flush()
        db_session.add(
            PublicSiteSettings(organization_id=str(second.id), show_news=True)
        )
        await db_session.flush()
        async with _manager(db_session, second) as client:
            page = await client.get(f"{PREVIEW}/news")
            other = await client.get(f"{PREVIEW}/news/post-1")
        assert "Arlington VFD" in page.text
        assert "Falls Church VFD" not in page.text
        assert "Post 1" not in page.text
        assert other.status_code == 404
        async with _manager(db_session, first) as client:
            assert "Falls Church VFD" in (await client.get(f"{PREVIEW}/")).text


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestAPostPreview:
    async def test_shows_a_draft_as_its_page_will_look(self, db_session):
        org = await _site_with_posts(db_session)
        post = await _post(db_session, org)
        async with _manager(db_session, org) as client:
            page = await client.get(f"{POST_PREVIEW}/{post.id}")
        assert page.status_code == 200
        assert "<h1>Santa visit</h1>" in page.text
        assert "He is coming on the engine." in page.text
        assert "Preview of a draft. This post is not on the website." in page.text
        assert f'href="{PREVIEW}/news"' in page.text
        assert "content-security-policy" in page.headers
        assert 'rel="canonical"' not in page.text

    async def test_says_when_a_post_is_scheduled_or_published(self, db_session):
        org = await _site_with_posts(db_session, count=1)
        waiting = await _post(
            db_session,
            org,
            status="published",
            published_at=datetime.now(timezone.utc) + timedelta(days=2),
        )
        async with _manager(db_session, org) as client:
            scheduled = await client.get(f"{POST_PREVIEW}/{waiting.id}")
            listed = await client.get(f"{PREVIEW}/news")
        assert "Preview of a scheduled post." in scheduled.text
        assert "Santa visit" not in listed.text

    async def test_works_while_the_news_page_is_off(self, db_session):
        org = await _site_with_posts(db_session, enabled=False, show_news=False)
        post = await _post(db_session, org)
        async with _manager(db_session, org) as client:
            page = await client.get(f"{POST_PREVIEW}/{post.id}")
        assert page.status_code == 200
        assert "He is coming on the engine." in page.text
        assert f'<a class="more" href="{PREVIEW}/">All news</a>' in page.text

    async def test_another_departments_post_is_not_found(self, db_session):
        first = await _site_with_posts(db_session)
        post = await _post(db_session, first)
        second = Organization(name="Arlington VFD", slug="avfd")
        db_session.add(second)
        await db_session.flush()
        async with _manager(db_session, second) as client:
            page = await client.get(f"{POST_PREVIEW}/{post.id}")
            nonsense = await client.get(f"{POST_PREVIEW}/not-an-id")
        assert page.status_code == 404
        assert "engine" not in page.text
        assert nonsense.status_code == 404
