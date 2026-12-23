"""A news post published for a time still to come.

Pinned:

* it is on no public page, the home preview or the sitemap until its time,
  and on all of them after, with nothing run in between;
* a post that has been on the website keeps its date and cannot be re-timed;
* a post that was only waiting forgets its time when taken back to draft.
"""

import re
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.models.public_site import PublicSitePost
from app.schemas.public_site import PublicSitePostCreate, PublicSitePostUpdate
from app.services.public_site_news_service import (
    PublicSiteNewsService,
    _publication,
)
from tests.test_public_site_news import (
    _admin,
    _no_cached_logo,
    _request,
    _site_with_posts,
    _text,
)

__all__ = ["_no_cached_logo"]

POST = {"title": "Open House", "body": "Come along."}


def _later(hours: int = 48) -> datetime:
    return datetime.now(timezone.utc) + timedelta(hours=hours)


def _this_second() -> datetime:
    """Now as a post published now stores it: cut to the whole second."""
    return datetime.now(timezone.utc).replace(microsecond=0)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


@pytest.mark.unit
class TestTheSchemas:
    def test_a_draft_cannot_be_given_a_time(self):
        with pytest.raises(ValidationError):
            PublicSitePostCreate(**POST, status="draft", publish_at=_later())

    def test_a_published_post_can(self):
        made = PublicSitePostCreate(**POST, status="published", publish_at=_later())
        assert made.publish_at is not None
        assert made.publish_at.tzinfo is not None

    def test_an_update_tells_no_time_sent_from_publish_now(self):
        assert "publish_at" not in PublicSitePostUpdate(title="New").model_dump(
            exclude_unset=True
        )
        assert PublicSitePostUpdate(publish_at=None).model_dump(exclude_unset=True) == {
            "publish_at": None
        }


@pytest.mark.unit
class TestPublishedNowIsStoredToTheSecond:
    """The column holds no fraction of a second and MySQL rounds one, so a
    "now" stored with its microseconds lands in the future half the time and
    the post is kept off the website as if it were waiting."""

    # Built in the test: a time read as the file is collected is not an hour
    # ago by the clock the test runs on.
    @pytest.mark.parametrize(
        "values",
        [lambda: {}, lambda: {"publish_at": None}, lambda: {"publish_at": _later(-1)}],
        ids=["no time sent", "time cleared", "time already past"],
    )
    def test_whichever_way_it_is_published_now(self, values):
        before = datetime.now(timezone.utc)
        stored = _publication(None, "published", values())
        after = datetime.now(timezone.utc)
        assert stored is not None
        assert stored.microsecond == 0
        assert before - timedelta(seconds=1) < stored <= after

    def test_a_time_to_come_is_kept_as_given(self):
        at = _later()
        assert _publication(None, "published", {"publish_at": at}) == at


@pytest.mark.unit
class TestScheduled:
    def _post(self, status: str, published_at) -> PublicSitePost:
        return PublicSitePost(status=status, published_at=published_at)

    def test_published_for_later_is_scheduled(self):
        assert self._post("published", _later()).scheduled is True

    def test_published_already_is_not(self):
        assert self._post("published", _later(-1)).scheduled is False

    def test_a_time_read_back_without_a_zone_is_utc(self):
        naive = _later().replace(tzinfo=None)
        assert self._post("published", naive).scheduled is True

    def test_a_draft_never_is(self):
        assert self._post("draft", None).scheduled is False
        assert self._post("draft", _later(-1)).scheduled is False


@pytest.mark.integration
class TestTheService:
    async def _made(self, db, setup, **values):
        org_id, admin_id = setup
        service = PublicSiteNewsService(db)
        post = await service.create_post(org_id, {**POST, **values}, admin_id)
        return service, org_id, admin_id, post

    async def test_a_time_to_come_is_kept_and_the_post_is_not_on_the_website(
        self, db_session, setup_org_and_admin
    ):
        when = _later()
        service, org_id, _admin_id, post = await self._made(
            db_session, setup_org_and_admin, status="published", publish_at=when
        )
        assert post.published_at == when
        assert post.scheduled is True
        assert await service.published(org_id) == ([], 0)
        assert await service.published_by_slug(org_id, post.slug) is None

    async def test_once_its_time_has_come_it_is_on_the_website_dated_that_time(
        self, db_session, setup_org_and_admin
    ):
        service, org_id, _admin_id, post = await self._made(
            db_session, setup_org_and_admin, status="published", publish_at=_later()
        )
        came = datetime.now(timezone.utc) - timedelta(minutes=1)
        post.published_at = came
        await db_session.flush()
        posts, total = await service.published(org_id)
        assert ([p.id for p in posts], total) == ([post.id], 1)
        assert post.scheduled is False

    async def test_a_time_already_past_publishes_now(
        self, db_session, setup_org_and_admin
    ):
        before = _this_second()
        _service, _org, _admin_id, post = await self._made(
            db_session,
            setup_org_and_admin,
            status="published",
            publish_at=before - timedelta(days=30),
        )
        assert post.published_at >= before

    async def test_a_waiting_post_can_be_moved_published_now_or_left_alone(
        self, db_session, setup_org_and_admin
    ):
        when = _later()
        service, org_id, admin_id, post = await self._made(
            db_session, setup_org_and_admin, status="published", publish_at=when
        )
        await service.update_post(org_id, post.id, {"title": "Open Day"}, admin_id)
        assert post.published_at == when
        moved = _later(72)
        await service.update_post(org_id, post.id, {"publish_at": moved}, admin_id)
        assert post.published_at == moved
        await service.update_post(org_id, post.id, {"publish_at": None}, admin_id)
        assert post.scheduled is False
        assert (await service.published(org_id))[1] == 1

    async def test_taking_a_waiting_post_back_to_draft_forgets_its_time(
        self, db_session, setup_org_and_admin
    ):
        service, org_id, admin_id, post = await self._made(
            db_session, setup_org_and_admin, status="published", publish_at=_later()
        )
        await service.update_post(org_id, post.id, {"status": "draft"}, admin_id)
        assert post.published_at is None
        before = _this_second()
        await service.update_post(org_id, post.id, {"status": "published"}, admin_id)
        assert before <= _aware(post.published_at) <= datetime.now(timezone.utc)

    async def test_a_draft_can_be_published_for_later(
        self, db_session, setup_org_and_admin
    ):
        service, org_id, admin_id, post = await self._made(
            db_session, setup_org_and_admin
        )
        when = _later()
        await service.update_post(
            org_id, post.id, {"status": "published", "publish_at": when}, admin_id
        )
        assert post.published_at == when

    async def test_a_post_that_has_been_on_the_website_cannot_be_re_timed(
        self, db_session, setup_org_and_admin
    ):
        service, org_id, admin_id, post = await self._made(
            db_session, setup_org_and_admin, status="published"
        )
        first = post.published_at
        with pytest.raises(ValueError, match="already been on the website"):
            await service.update_post(
                org_id, post.id, {"publish_at": _later()}, admin_id
            )
        await service.update_post(org_id, post.id, {"status": "draft"}, admin_id)
        with pytest.raises(ValueError, match="already been on the website"):
            await service.update_post(
                org_id,
                post.id,
                {"status": "published", "publish_at": _later()},
                admin_id,
            )
        assert post.published_at == first

    async def test_a_draft_cannot_be_given_a_time_by_an_update(
        self, db_session, setup_org_and_admin
    ):
        service, org_id, admin_id, post = await self._made(
            db_session, setup_org_and_admin
        )
        with pytest.raises(ValueError, match="Only a published post"):
            await service.update_post(
                org_id, post.id, {"publish_at": _later()}, admin_id
            )


@pytest.mark.integration
class TestTheEndpoints:
    async def test_a_post_is_written_for_later_and_says_so(
        self, db_session, setup_org_and_admin
    ):
        _, admin_id = setup_org_and_admin
        admin = await _admin(db_session, admin_id)
        when = _later()
        created = await endpoints.create_public_site_post(
            payload=PublicSitePostCreate(**POST, status="published", publish_at=when),
            request=_request(),
            db=db_session,
            current_user=admin,
        )
        assert created.scheduled is True
        assert abs(created.published_at - when) < timedelta(seconds=1)
        now = await endpoints.update_public_site_post(
            post_id=created.id,
            payload=PublicSitePostUpdate(publish_at=None),
            request=_request(),
            db=db_session,
            current_user=admin,
        )
        assert now.scheduled is False

    async def test_re_timing_a_live_post_is_a_400(
        self, db_session, setup_org_and_admin
    ):
        _, admin_id = setup_org_and_admin
        admin = await _admin(db_session, admin_id)
        created = await endpoints.create_public_site_post(
            payload=PublicSitePostCreate(**POST, status="published"),
            request=_request(),
            db=db_session,
            current_user=admin,
        )
        with pytest.raises(HTTPException) as refused:
            await endpoints.update_public_site_post(
                post_id=created.id,
                payload=PublicSitePostUpdate(publish_at=_later()),
                request=_request(),
                db=db_session,
                current_user=admin,
            )
        assert refused.value.status_code == 400


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestThePublicPages:
    async def _waiting(self, db, **settings):
        org = await _site_with_posts(db, count=1, **settings)
        post = PublicSitePost(
            organization_id=str(org.id),
            title="Santa visit",
            slug="santa-visit",
            body="He is coming on the engine.",
            status="published",
            published_at=_later(),
        )
        db.add(post)
        await db.flush()
        return post

    async def test_until_its_time_it_is_on_no_page(self, db_session):
        await self._waiting(db_session, public_url="https://www.fcvfd.example")
        assert "Santa visit" not in _text(await site.news(_request(), "1", db_session))
        assert "Santa visit" not in _text(await site.home(_request(), db_session))
        own = await site.news_post("santa-visit", _request(), db_session)
        assert own.status_code == 404
        assert "engine" not in _text(own)
        locations = re.findall(
            r"<loc>([^<]+)</loc>", _text(await site.sitemap(db_session))
        )
        assert "https://www.fcvfd.example/news/santa-visit" not in locations

    async def test_after_its_time_it_is_on_every_one(self, db_session):
        post = await self._waiting(db_session, public_url="https://www.fcvfd.example")
        post.published_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        await db_session.flush()
        assert "Santa visit" in _text(await site.news(_request(), "1", db_session))
        assert "Santa visit" in _text(await site.home(_request(), db_session))
        own = await site.news_post("santa-visit", _request(), db_session)
        assert own.status_code == 200
        locations = re.findall(
            r"<loc>([^<]+)</loc>", _text(await site.sitemap(db_session))
        )
        assert "https://www.fcvfd.example/news/santa-visit" in locations
