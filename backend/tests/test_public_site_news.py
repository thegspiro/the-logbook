"""News posts for the public website: the service, the admin endpoints and
the public pages.

Pinned:

* a post's address is cut from its title once and never changes;
* only a published post is on the website, and only while the News page is
  switched on;
* a post is reached and changed only by its own department;
* a post's text reaches the page as text, never as markup.
"""

import re
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from starlette.requests import Request

from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.models.public_site import PublicSitePost, PublicSiteSettings
from app.models.user import Organization, User
from app.schemas.public_site import PublicSitePostCreate, PublicSitePostUpdate
from app.services import branding_service
from app.services.public_site_news_service import (
    PublicSiteNewsService,
    is_slug,
    slugify,
)


def _request(mapped: bool = False) -> Request:
    headers = [(b"x-public-site-mapped", b"1")] if mapped else []
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": headers,
            "query_string": b"",
            "client": ("203.0.113.9", 4000),
        }
    )


def _text(response) -> str:
    return response.body.decode("utf-8")


@pytest.mark.unit
class TestSlugs:
    @pytest.mark.parametrize(
        ("title", "slug"),
        [
            ("Open House, Saturday!", "open-house-saturday"),
            ("  Café  Night — 2026 ", "cafe-night-2026"),
            ("---", "post"),
            ("日本語", "post"),
            ("A" * 300, "a" * 92),
        ],
    )
    def test_a_title_becomes_an_address(self, title, slug):
        assert slugify(title) == slug
        assert is_slug(slugify(title))

    @pytest.mark.parametrize(
        "value",
        [
            "",
            "Open-House",
            "open house",
            "open--house",
            "-open",
            "open-",
            "../etc",
            "a" * 101,
        ],
    )
    def test_what_is_not_an_address_is_refused(self, value):
        assert not is_slug(value)


@pytest.mark.unit
class TestTheSchemas:
    def test_a_title_and_text_are_required_and_trimmed(self):
        post = PublicSitePostCreate(title="  Open house ", body=" Come along. ")
        assert (post.title, post.body, post.status) == (
            "Open house",
            "Come along.",
            "draft",
        )

    @pytest.mark.parametrize(
        "values",
        [
            {"title": "   ", "body": "Text"},
            {"title": "Title", "body": ""},
            {"title": "x" * 201, "body": "Text"},
            {"title": "Title", "body": "Text", "status": "archived"},
        ],
    )
    def test_a_post_that_could_not_be_shown_is_refused(self, values):
        with pytest.raises(ValidationError):
            PublicSitePostCreate(**values)

    def test_an_update_cannot_blank_a_field(self):
        with pytest.raises(ValidationError):
            PublicSitePostUpdate(title=" ")


async def _other_org(db) -> Organization:
    other = Organization(name="Other", slug="other")
    db.add(other)
    await db.flush()
    return other


@pytest.mark.integration
class TestTheService:
    async def test_a_new_post_is_a_draft_with_an_address_from_its_title(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        post = await PublicSiteNewsService(db_session).create_post(
            org_id, {"title": "Open House", "body": "Come along."}, admin_id
        )
        assert (post.slug, post.status, post.published_at) == (
            "open-house",
            "draft",
            None,
        )
        assert (post.created_by, post.updated_by) == (admin_id, admin_id)

    async def test_a_second_post_with_the_same_title_gets_its_own_address(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        service = PublicSiteNewsService(db_session)
        values = {"title": "Open House", "body": "Come along."}
        slugs = [
            (await service.create_post(org_id, values, admin_id)).slug for _ in range(3)
        ]
        assert slugs == ["open-house", "open-house-2", "open-house-3"]

    async def test_two_departments_may_use_the_same_address(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        other = await _other_org(db_session)
        service = PublicSiteNewsService(db_session)
        values = {"title": "Open House", "body": "Come along."}
        ours = await service.create_post(org_id, values, admin_id)
        theirs = await service.create_post(str(other.id), values, admin_id)
        assert ours.slug == theirs.slug == "open-house"

    async def test_publishing_dates_the_post_once(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        service = PublicSiteNewsService(db_session)
        post = await service.create_post(
            org_id, {"title": "Open House", "body": "Come along."}, admin_id
        )
        await service.update_post(org_id, post.id, {"status": "published"}, admin_id)
        first = post.published_at
        assert first is not None
        await service.update_post(org_id, post.id, {"status": "draft"}, admin_id)
        assert post.published_at == first
        await service.update_post(org_id, post.id, {"status": "published"}, admin_id)
        assert post.published_at == first

    async def test_the_address_survives_a_new_title(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        service = PublicSiteNewsService(db_session)
        post = await service.create_post(
            org_id, {"title": "Open Huose", "body": "Come along."}, admin_id
        )
        await service.update_post(
            org_id, post.id, {"title": "Open House", "slug": "hijacked"}, admin_id
        )
        assert (post.title, post.slug) == ("Open House", "open-huose")

    async def test_another_departments_post_cannot_be_read_changed_or_deleted(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        other = await _other_org(db_session)
        service = PublicSiteNewsService(db_session)
        theirs = await service.create_post(
            str(other.id), {"title": "Theirs", "body": "Text."}, admin_id
        )
        assert await service.get_post(org_id, theirs.id) is None
        assert (
            await service.update_post(org_id, theirs.id, {"title": "Ours"}, admin_id)
            is None
        )
        assert await service.delete_post(org_id, theirs.id) is False
        assert theirs.title == "Theirs"
        posts, total = await service.list_posts(org_id)
        assert (posts, total) == ([], 0)

    async def test_only_published_posts_are_on_the_website_newest_first(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        service = PublicSiteNewsService(db_session)
        now = datetime.now(timezone.utc)
        for number, status in enumerate(["published", "draft", "published"]):
            post = await service.create_post(
                org_id,
                {"title": f"Post {number}", "body": "Text.", "status": status},
                admin_id,
            )
            if status == "published":
                post.published_at = now - timedelta(days=10 - number)
        await db_session.flush()
        posts, total = await service.published(org_id)
        assert ([post.title for post in posts], total) == (["Post 2", "Post 0"], 2)
        assert await service.published_by_slug(org_id, "post-1") is None
        assert (await service.published_by_slug(org_id, "post-2")).title == "Post 2"
        assert await service.published_by_slug(org_id, "Post-2") is None


async def _admin(db, admin_id) -> User:
    return (await db.execute(select(User).where(User.id == admin_id))).scalar_one()


@pytest.mark.integration
class TestTheEndpoints:
    async def test_write_list_change_and_delete(self, db_session, setup_org_and_admin):
        _, admin_id = setup_org_and_admin
        admin = await _admin(db_session, admin_id)
        created = await endpoints.create_public_site_post(
            payload=PublicSitePostCreate(title="Open House", body="Come along."),
            request=_request(),
            db=db_session,
            current_user=admin,
        )
        assert (created.slug, created.status) == ("open-house", "draft")

        listed = await endpoints.list_public_site_posts(
            skip=0, limit=50, db=db_session, current_user=admin
        )
        assert ([post.id for post in listed.posts], listed.total) == ([created.id], 1)

        changed = await endpoints.update_public_site_post(
            post_id=created.id,
            payload=PublicSitePostUpdate(status="published"),
            request=_request(),
            db=db_session,
            current_user=admin,
        )
        assert changed.status == "published"
        assert changed.published_at is not None
        assert changed.published_at.tzinfo is not None
        assert changed.title == "Open House"

        await endpoints.delete_public_site_post(
            post_id=created.id, request=_request(), db=db_session, current_user=admin
        )
        assert (await db_session.execute(select(PublicSitePost))).scalars().all() == []

    async def test_another_departments_post_is_not_found(
        self, db_session, setup_org_and_admin
    ):
        _, admin_id = setup_org_and_admin
        admin = await _admin(db_session, admin_id)
        other = await _other_org(db_session)
        theirs = await PublicSiteNewsService(db_session).create_post(
            str(other.id), {"title": "Theirs", "body": "Text."}, admin_id
        )
        for call in (
            endpoints.get_public_site_post(
                post_id=theirs.id, db=db_session, current_user=admin
            ),
            endpoints.update_public_site_post(
                post_id=theirs.id,
                payload=PublicSitePostUpdate(title="Ours"),
                request=_request(),
                db=db_session,
                current_user=admin,
            ),
            endpoints.delete_public_site_post(
                post_id=theirs.id,
                request=_request(),
                db=db_session,
                current_user=admin,
            ),
        ):
            with pytest.raises(HTTPException) as refused:
                await call
            assert refused.value.status_code == 404
        assert theirs.title == "Theirs"

    async def test_a_null_for_the_title_is_a_400(self, db_session, setup_org_and_admin):
        org_id, admin_id = setup_org_and_admin
        admin = await _admin(db_session, admin_id)
        post = await PublicSiteNewsService(db_session).create_post(
            org_id, {"title": "Open House", "body": "Come along."}, admin_id
        )
        with pytest.raises(HTTPException) as refused:
            await endpoints.update_public_site_post(
                post_id=post.id,
                payload=PublicSitePostUpdate(title=None),
                request=_request(),
                db=db_session,
                current_user=admin,
            )
        assert refused.value.status_code == 400


@pytest.fixture
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


async def _site_with_posts(db, count=0, **settings) -> Organization:
    org = Organization(name="Falls Church VFD", slug="fcvfd")
    db.add(org)
    await db.flush()
    db.add(
        PublicSiteSettings(
            organization_id=str(org.id),
            **{"enabled": True, "show_news": True, **settings},
        )
    )
    # To the whole second, as the service stores it: the column holds no
    # fraction and MySQL rounds one, which can put "now" in the future.
    now = datetime.now(timezone.utc).replace(microsecond=0)
    for number in range(1, count + 1):
        db.add(
            PublicSitePost(
                organization_id=str(org.id),
                title=f"Post {number}",
                slug=f"post-{number}",
                body=f"Body of post {number}.",
                status="published",
                published_at=now - timedelta(days=count - number),
            )
        )
    await db.flush()
    return org


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestThePublicPages:
    async def test_switched_off_is_not_found_and_not_linked(self, db_session):
        await _site_with_posts(db_session, count=1, show_news=False)
        assert (await site.news(_request(), "1", db_session)).status_code == 404
        assert (
            await site.news_post("post-1", _request(), db_session)
        ).status_code == 404
        home = _text(await site.home(_request(), db_session))
        assert "Post 1" not in home
        assert "/news" not in home

    async def test_lists_published_posts_newest_first(self, db_session):
        org = await _site_with_posts(db_session, count=2)
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="A draft",
                slug="a-draft",
                body="Not ready.",
                status="draft",
            )
        )
        await db_session.flush()
        body = _text(await site.news(_request(), "1", db_session))
        assert body.index("Post 2") < body.index("Post 1")
        assert 'href="/public-site/news/post-2"' in body
        assert "A draft" not in body
        assert "<title>News | Falls Church VFD</title>" in body

    async def test_a_draft_has_no_page(self, db_session):
        org = await _site_with_posts(db_session)
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="A draft",
                slug="a-draft",
                body="Not ready.",
                status="draft",
            )
        )
        await db_session.flush()
        response = await site.news_post("a-draft", _request(), db_session)
        assert response.status_code == 404
        assert "Not ready." not in _text(response)

    async def test_a_post_taken_back_to_draft_leaves_the_website(self, db_session):
        """It keeps the date it was first published, so the date alone cannot
        be what decides whether it is shown."""
        org = await _site_with_posts(
            db_session, count=1, public_url="https://www.fcvfd.example"
        )
        post = (await db_session.execute(select(PublicSitePost))).scalar_one()
        await PublicSiteNewsService(db_session).update_post(
            str(org.id), post.id, {"status": "draft"}, None
        )
        assert post.published_at is not None
        assert (
            await site.news_post("post-1", _request(), db_session)
        ).status_code == 404
        assert "Post 1" not in _text(await site.news(_request(), "1", db_session))
        assert "Post 1" not in _text(await site.home(_request(), db_session))
        assert "post-1" not in _text(await site.sitemap(db_session))

    async def test_a_post_has_its_own_page(self, db_session):
        org = await _site_with_posts(db_session, public_url="https://www.fcvfd.example")
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="Open House",
                slug="open-house",
                body="Come along.\n\nBring the family.",
                status="published",
                published_at=datetime(2026, 3, 14, 15, 0, tzinfo=timezone.utc),
            )
        )
        await db_session.flush()
        body = _text(
            await site.news_post("open-house", _request(mapped=True), db_session)
        )
        assert "<h1>Open House</h1>" in body
        assert "<p>Come along.</p>" in body
        assert "<p>Bring the family.</p>" in body
        assert '<time datetime="2026-03-14">Saturday, March 14, 2026</time>' in body
        assert "<title>Open House | Falls Church VFD</title>" in body
        assert (
            '<link rel="canonical" href="https://www.fcvfd.example/news/open-house">'
            in body
        )

    @pytest.mark.parametrize("slug", ["nope", "Post-1", "../etc/passwd", "a" * 300])
    async def test_an_address_that_is_no_posts_is_not_found(self, db_session, slug):
        await _site_with_posts(db_session, count=1)
        response = await site.news_post(slug, _request(), db_session)
        assert response.status_code == 404
        assert "Page not found" in _text(response)

    async def test_a_posts_text_is_escaped(self, db_session):
        org = await _site_with_posts(db_session)
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="<script>alert(1)</script>",
                slug="attack",
                body='<img src=x onerror=alert(2)>"><b>bold</b>',
                status="published",
                published_at=datetime.now(timezone.utc).replace(microsecond=0),
            )
        )
        await db_session.flush()
        for response in (
            await site.news(_request(), "1", db_session),
            await site.news_post("attack", _request(), db_session),
            await site.home(_request(), db_session),
        ):
            body = _text(response)
            assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body
            assert "<script" not in body
            assert "<img src=x" not in body
            assert "<b>bold" not in body

    async def test_ten_to_a_page_with_links_between_them(self, db_session):
        await _site_with_posts(
            db_session, count=12, public_url="https://www.fcvfd.example"
        )
        first = _text(await site.news(_request(mapped=True), "1", db_session))
        second = _text(await site.news(_request(mapped=True), "2", db_session))
        assert len(re.findall(r'class="card post-brief"', first)) == 10
        assert len(re.findall(r'class="card post-brief"', second)) == 2
        assert 'href="/news?page=2" rel="next"' in first
        assert 'rel="prev"' not in first
        assert 'href="/news" rel="prev"' in second
        assert 'rel="next"' not in second
        assert '<link rel="canonical" href="https://www.fcvfd.example/news">' in first
        assert 'rel="canonical"' not in second
        assert "News (page 2)" in second

    async def test_a_page_past_the_last_is_not_found(self, db_session):
        await _site_with_posts(db_session, count=2)
        assert (await site.news(_request(), "2", db_session)).status_code == 404

    async def test_no_posts_yet_says_so(self, db_session):
        await _site_with_posts(db_session)
        response = await site.news(_request(), "1", db_session)
        assert response.status_code == 200
        assert "No news has been posted yet." in _text(response)

    async def test_the_home_page_previews_the_latest_three(self, db_session):
        await _site_with_posts(db_session, count=4)
        body = _text(await site.home(_request(), db_session))
        assert "Post 4" in body
        assert "Post 2" in body
        assert "Post 1" not in body
        assert 'href="/public-site/news"' in body

    async def test_the_sitemap_names_each_published_post(self, db_session):
        org = await _site_with_posts(
            db_session, count=2, public_url="https://www.fcvfd.example"
        )
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="A draft",
                slug="a-draft",
                body="Not ready.",
                status="draft",
            )
        )
        await db_session.flush()
        locations = re.findall(
            r"<loc>([^<]+)</loc>", _text(await site.sitemap(db_session))
        )
        assert locations == [
            "https://www.fcvfd.example/",
            "https://www.fcvfd.example/news",
            "https://www.fcvfd.example/news/post-2",
            "https://www.fcvfd.example/news/post-1",
        ]

    async def test_a_long_opening_is_cut_at_a_word_in_the_list(self, db_session):
        org = await _site_with_posts(db_session)
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="Long",
                slug="long",
                body=("word " * 100).strip() + "\n\nSecond paragraph.",
                status="published",
                published_at=datetime.now(timezone.utc).replace(microsecond=0),
            )
        )
        await db_session.flush()
        body = _text(await site.news(_request(), "1", db_session))
        excerpt = re.search(r"<p>((?:word ?)+…)</p>", body)
        assert excerpt is not None
        assert len(excerpt.group(1)) <= 221
        assert "Second paragraph." not in body
