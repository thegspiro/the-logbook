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
from sqlalchemy import select

from app.api.public import site
from app.models.public_site import PublicSitePost, PublicSiteSettings
from tests.test_public_site_news import (
    _no_cached_logo,
    _request,
    _site_with_posts,
    _text,
)

__all__ = ["_no_cached_logo"]

ADDRESS = "https://www.fcvfd.example"
ATOM = "{http://www.w3.org/2005/Atom}"


def _this_second() -> datetime:
    """Now as the service stores it. The column holds no fraction of a second
    and MySQL rounds one, which can put a post made "now" in the future."""
    return datetime.now(timezone.utc).replace(microsecond=0)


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
        guids = [item.find("guid") for item in items]
        assert all(guid is not None for guid in guids)
        assert {guid.get("isPermaLink") for guid in guids} == {"false"}
        assert len({guid.text for guid in guids}) == 2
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
                published_at=_this_second(),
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
        # A reader renders a description as HTML, so what the XML carries is
        # the text escaped for HTML: the reader then shows the tags as typed.
        assert item.findtext("description") == (
            "Bring a pot &amp; a spoon. ]]&gt; &lt;b&gt;Free&lt;/b&gt;"
        )

    async def test_a_post_is_known_by_its_id_not_its_address(self, db_session):
        """An address is free again once its post is deleted, and moves with
        the website's; a reader that remembers items must not confuse two
        posts or take an old one for new."""
        org = await _site_with_posts(db_session, count=1, public_url=ADDRESS)
        post = (await db_session.execute(select(PublicSitePost))).scalar_one()
        first = _channel(await site.news_feed(db_session)).find("item")
        assert first is not None
        assert first.findtext("guid") == f"urn:uuid:{post.id}"
        settings = (await db_session.execute(select(PublicSiteSettings))).scalar_one()
        settings.public_url = "https://www.moved.example"
        await db_session.delete(post)
        await db_session.flush()
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="Post 1",
                slug="post-1",
                body="A different post at the same address.",
                status="published",
                published_at=_this_second(),
            )
        )
        await db_session.flush()
        second = _channel(await site.news_feed(db_session)).find("item")
        assert second is not None
        assert second.findtext("link") == "https://www.moved.example/news/post-1"
        assert second.findtext("guid") != first.findtext("guid")

    async def test_a_character_xml_forbids_does_not_break_the_feed(self, db_session):
        org = await _site_with_posts(db_session, count=1, public_url=ADDRESS)
        org.name = "Falls\x0b Church VFD"
        db_session.add(
            PublicSitePost(
                organization_id=str(org.id),
                title="Open\x0c House\x00",
                slug="open-house",
                body="Come\x08 along.\ufffe",
                status="published",
                published_at=_this_second(),
            )
        )
        await db_session.flush()
        channel = _channel(await site.news_feed(db_session))
        assert channel.findtext("title") == "Falls Church VFD"
        items = channel.findall("item")
        described = {
            item.findtext("title"): item.findtext("description") for item in items
        }
        assert described == {
            "Open House": "Come along.",
            "Post 1": "Body of post 1.",
        }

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
