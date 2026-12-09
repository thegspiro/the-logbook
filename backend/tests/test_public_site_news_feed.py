"""The news feed of the public website (``/news/feed.xml``).

Pinned:

* the feed carries exactly what the News page would list: published posts
  whose time has come, newest first, and no more than its limit;
* there is no feed while News is off, the website is off, or the website's
  public address is not set, and no page links to one then;
* whatever a department types reaches the feed as text.
"""

from datetime import datetime, timedelta, timezone
from xml.etree import ElementTree

import pytest
from fastapi.routing import APIRoute

from app.api.public import site
from app.models.public_site import PublicSitePost
from tests.test_public_site_news import (
    _no_cached_logo,
    _request,
    _site_with_posts,
    _text,
)

__all__ = ["_no_cached_logo"]

ADDRESS = "https://www.fcvfd.example"
ATOM = "{http://www.w3.org/2005/Atom}"


def _channel(response) -> ElementTree.Element:
    channel = ElementTree.fromstring(response.body).find("channel")
    assert channel is not None
    return channel


@pytest.mark.unit
def test_the_feed_is_matched_ahead_of_a_post_address():
    """Both are under ``/news/``; whichever is registered first answers."""
    paths = [route.path for route in site.router.routes if isinstance(route, APIRoute)]
    assert paths.index("/public-site/news/feed.xml") < paths.index(
        "/public-site/news/{slug}"
    )


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestTheFeed:
    async def test_lists_published_posts_newest_first(self, db_session):
        org = await _site_with_posts(db_session, count=2, public_url=ADDRESS)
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
        response = await site.news_feed(db_session)
        assert response.status_code == 200
        assert response.media_type == "application/rss+xml; charset=utf-8"
        assert response.headers["cache-control"] == "no-store"
        channel = _channel(response)
        assert channel.findtext("title") == "Falls Church VFD"
        assert channel.findtext("link") == f"{ADDRESS}/news"
        assert channel.findtext("description") == "News from Falls Church VFD"
        own = channel.find(f"{ATOM}link")
        assert own is not None
        assert own.attrib == {
            "href": f"{ADDRESS}/news/feed.xml",
            "rel": "self",
            "type": "application/rss+xml",
        }
        items = channel.findall("item")
        assert [item.findtext("title") for item in items] == ["Post 2", "Post 1"]
        assert items[0].findtext("link") == f"{ADDRESS}/news/post-2"
        assert items[0].findtext("guid") == f"{ADDRESS}/news/post-2"
        assert items[0].findtext("description") == "Body of post 2."

    async def test_a_post_carries_the_moment_it_was_published(self, db_session):
        org = await _site_with_posts(db_session, public_url=ADDRESS)
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="Open House",
                slug="open-house",
                body="Come along.",
                status="published",
                published_at=datetime(2026, 3, 14, 15, 0, tzinfo=timezone.utc),
            )
        )
        await db_session.flush()
        item = _channel(await site.news_feed(db_session)).find("item")
        assert item is not None
        assert item.findtext("pubDate") == "Sat, 14 Mar 2026 15:00:00 +0000"

    async def test_the_tagline_describes_the_feed_when_there_is_one(self, db_session):
        await _site_with_posts(
            db_session, public_url=ADDRESS, tagline="Serving since 1925"
        )
        channel = _channel(await site.news_feed(db_session))
        assert channel.findtext("description") == "Serving since 1925"

    async def test_a_post_for_a_time_still_to_come_is_left_out(self, db_session):
        org = await _site_with_posts(db_session, count=1, public_url=ADDRESS)
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="Next week",
                slug="next-week",
                body="Not yet.",
                status="published",
                published_at=datetime.now(timezone.utc) + timedelta(days=7),
            )
        )
        await db_session.flush()
        items = _channel(await site.news_feed(db_session)).findall("item")
        assert [item.findtext("title") for item in items] == ["Post 1"]

    async def test_carries_only_the_newest_twenty(self, db_session):
        await _site_with_posts(db_session, count=22, public_url=ADDRESS)
        items = _channel(await site.news_feed(db_session)).findall("item")
        assert len(items) == 20
        assert items[0].findtext("title") == "Post 22"
        assert items[-1].findtext("title") == "Post 3"

    async def test_what_a_department_types_arrives_as_text(self, db_session):
        org = await _site_with_posts(db_session, public_url=ADDRESS)
        org.name = "Hook & Ladder <1>"
        title = 'Chili "Cook-Off" & <script>alert(1)</script>'
        body = "Bring a pot & a spoon. ]]> <b>Free</b>"
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title=title,
                slug="chili",
                body=body,
                status="published",
                published_at=datetime.now(timezone.utc),
            )
        )
        await db_session.flush()
        response = await site.news_feed(db_session)
        assert "<script>" not in _text(response)
        assert "<b>" not in _text(response)
        channel = _channel(response)
        assert channel.findtext("title") == "Hook & Ladder <1>"
        item = channel.find("item")
        assert item is not None
        assert item.findtext("title") == title
        assert item.findtext("description") == body

    async def test_no_posts_is_still_a_feed(self, db_session):
        await _site_with_posts(db_session, public_url=ADDRESS)
        response = await site.news_feed(db_session)
        assert response.status_code == 200
        assert _channel(response).findall("item") == []

    @pytest.mark.parametrize(
        "settings",
        [
            {},
            {"public_url": ADDRESS, "show_news": False},
            {"public_url": ADDRESS, "enabled": False},
        ],
        ids=["no public address", "news off", "website off"],
    )
    async def test_there_is_no_feed_without_all_three(self, db_session, settings):
        await _site_with_posts(db_session, count=1, **settings)
        response = await site.news_feed(db_session)
        assert response.status_code == 404
        assert "Post 1" not in _text(response)


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestThePagesNameTheFeed:
    async def test_every_page_names_it_and_the_news_page_links_to_it(self, db_session):
        await _site_with_posts(db_session, count=1, public_url=ADDRESS)
        named = (
            '<link rel="alternate" type="application/rss+xml" '
            'title="Falls Church VFD news" href="/news/feed.xml">'
        )
        home = _text(await site.home(_request(mapped=True), db_session))
        news = _text(await site.news(_request(mapped=True), "1", db_session))
        assert named in home
        assert named in news
        assert '<a href="/news/feed.xml">' in news
        assert '<a href="/news/feed.xml">' not in home

    async def test_the_link_carries_the_prefix_off_the_website_port(self, db_session):
        await _site_with_posts(db_session, count=1, public_url=ADDRESS)
        news = _text(await site.news(_request(), "1", db_session))
        assert 'href="/public-site/news/feed.xml"' in news

    @pytest.mark.parametrize(
        "settings",
        [{}, {"public_url": ADDRESS, "show_news": False}],
        ids=["no public address", "news off"],
    )
    async def test_no_page_names_a_feed_that_is_not_served(self, db_session, settings):
        await _site_with_posts(db_session, count=1, **settings)
        assert "feed.xml" not in _text(await site.home(_request(), db_session))
        if settings.get("show_news", True):
            news = await site.news(_request(), "1", db_session)
            assert "feed.xml" not in _text(news)
