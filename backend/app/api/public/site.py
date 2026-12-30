"""The department's public website (``/public-site``).

Server-rendered HTML for the community a department serves: a home page, and
About, Events, Join and Contact pages the department switches on separately. Anonymous
and read-only.

Reached on the installation's public website port, where the web server maps
the whole site onto this router (``/about`` there is ``/public-site/about``
here) and says so with ``X-Public-Site-Mapped``. The pages are not proxied on
the members' address at all, so the two never share an origin or a cookie.

The one exception is a preview: ``preview_router``, mounted beneath the
members' API, serves the same pages to a signed-in member who manages the
website, for their own department, published or not. See ``_previewing``
and ``_PREVIEW_HEADERS``.

Whether anything is served is decided on every request from the department's
current settings, so switching the website or a page off takes effect at once;
pages are ``no-store`` for the same reason. Until the website is switched on
every path answers a bare 404 that names nobody.

Multi-tenant note, as for the public minutes: an anonymous visitor carries no
organization, so the website answers only on a deployment with exactly one.

Everything a department types is rendered as text, with two exceptions.
Jinja's autoescaping is on for every template, and the only values marked safe
are a rich-text section of posted minutes, in ``minutes_document.html``, after
it has been passed through the minutes module's own allowlist sanitizer again
here (``_minutes_sections``), a person's biography in
``history_person.html``, which the archive's Markdown renderer has just built
and cleaned against its own allowlist, and a text block of a History article
in ``history_record.html``, which History's public service has just cleaned
against the archive's allowlist.
"""

import hashlib
import re
from dataclasses import dataclass, replace
from datetime import datetime, timezone, tzinfo
from email.utils import format_datetime
from functools import partial
from html import escape as html_escape
from pathlib import Path
from typing import Annotated, Any, AsyncIterator, Awaitable, Callable, Optional
from urllib.parse import urlencode
from uuid import UUID
from xml.sax.saxutils import escape as xml_escape
from xml.sax.saxutils import quoteattr

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Path as PathParam
from fastapi import Query, Request, status
from fastapi.responses import HTMLResponse, PlainTextResponse, Response
from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.api.public.history import _article_pdf, _stored_file
from app.core.database import get_db
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.core.utils import safe_error_detail
from app.models.event import EventType
from app.models.history import HistoryArticle, HistoryDocument, HistoryMedia
from app.models.minute import MinutesPublicCopy
from app.models.public_site import (
    PublicSitePhoto,
    PublicSitePhotoSlot,
    PublicSitePost,
    PublicSiteSettings,
    PublicSiteTheme,
)
from app.models.user import Organization, User
from app.schemas.public_site import PublicSiteApparatus, PublicSiteDraft
from app.services import branding_service
from app.services import history_public_links as history_links
from app.services import public_site_history as history_pages
from app.services.campaign_public_names import names_version
from app.services.forms_service import needs_sign_in
from app.services.history_public_service import (
    TIMELINE_KINDS,
    TYPE_ARTICLES,
    TYPE_DOCUMENTS,
    TYPE_HONOR_ROLL,
    TYPE_PEOPLE,
    TYPE_PHOTOS,
    TYPE_TIMELINE,
    TYPE_TODAY,
    HistoryPublicService,
    PublicRecords,
)
from app.services.minutes_publishing_service import (
    PUBLIC_LIST_LIMIT,
    MinutesPublishingService,
)
from app.services.organization_service import OrganizationService
from app.services.public_events import upcoming_public_events
from app.services.public_site_elements import (
    TEXT_SWITCHES,
    PlacedButton,
    PlacedForm,
    PlacedPhoto,
    blocks,
    paragraphs,
    placed_photos,
    words_only,
)
from app.services.public_site_fundraising import (
    website_goal,
    website_goal_paths,
    website_goals,
)
from app.services.public_site_news_service import PublicSiteNewsService
from app.services.public_site_photo_service import PublicSitePhotoService
from app.services.public_site_service import (
    FORMS_MODULE,
    PUBLIC_SITE_MODULE,
    PublicSiteService,
    donation_links,
    members_address,
    members_origin,
    minutes_posted_publicly,
    public_contact,
    theme_of,
    website_origin,
)
from app.services.public_site_station import (
    COLOR_FIELDS,
    color_rule,
    gauge_drawing,
)
from app.utils.org_timezone import resolve_org_today, scheduling_timezone
from app.utils.rich_text import FORMAT_HTML, normalize_format, sanitize_html

ROUTE_PREFIX = "/public-site"

#: Set by the public website port's proxy rule, which serves this router at
#: the root of its own address. It only decides which prefix the pages' links
#: carry, so a caller who forges it gets broken links and nothing else.
MAPPED_HEADER = "x-public-site-mapped"

#: Every address of the website, with no prefix of its own. ``router`` serves
#: them to the public and ``preview_router`` to a signed-in member; both are
#: built at the foot of this module, once every page is registered.
pages = APIRouter()

#: Where the preview sits beneath the members' API, and the key its
#: dependency leaves on the request's database session.
PREVIEW_PREFIX = "/public-site/preview"
_PREVIEW_KEY = "public_site_preview"
#: What every preview address holds, after the members' API's own prefix.
_PREVIEW_MOUNT = "/public-site/"
_DRAFT_PREFIX = f"{_PREVIEW_MOUNT}draft-"

# The pages are otherwise kept off the members' address altogether (see the
# module docstring), and a preview is the one place they are served on it,
# with the member's session cookie in reach. So a previewed page may load the
# website's stylesheet and images from this address and nothing else: no
# script of any kind, no form, no frame. The security middleware's own policy
# is sent as well, and a browser enforces both.
_PREVIEW_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; style-src 'self'; img-src 'self' data:; "
        "font-src 'self'; "
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    ),
    "X-Robots-Tag": "noindex, nofollow",
}

_TEMPLATE_DIR = Path(__file__).resolve().parents[2] / "templates" / "public_site"

#: Which address the page being answered may frame a form from. The public
#: port's proxy rule reads it into that page's policy and does not pass it on;
#: a page with no form in it sends none, and keeps a policy with no script and
#: no frame in it at all.
FRAMES_HEADER = "X-Public-Site-Frames"

_env = Environment(
    loader=FileSystemLoader(str(_TEMPLATE_DIR)),
    # Unconditional: every template here is HTML, whatever its file is called.
    autoescape=select_autoescape(default=True, default_for_string=True),
    trim_blocks=True,
    lstrip_blocks=True,
)

_STYLESHEET = (_TEMPLATE_DIR / "site.css").read_bytes()
_STYLESHEET_VERSION = hashlib.sha256(_STYLESHEET).hexdigest()[:12]
_STYLESHEET_PATH = "/assets/site.css"
# The same stylesheet at an address with no extension, which a preview links
# instead. The members' web server (frontend/nginx.conf) answers any address
# ending in .css from its own files, ahead of its API proxy, so the usual
# address is a 404 there and the previewed page would arrive unstyled.
_PREVIEW_STYLESHEET_PATH = "/assets/site-stylesheet"

# The fire station look's own stylesheet and fonts. Their addresses carry no
# extension for the same reason as the preview's stylesheet above, so one
# address serves the website and a preview alike.
# The one script on the website, sent only to a page with a form framed in it:
# the frame is another address's page, so nothing else can learn its height.
_FORM_FRAMES_SCRIPT = (_TEMPLATE_DIR / "form_frames.js").read_bytes()
_FORM_FRAMES_VERSION = hashlib.sha256(_FORM_FRAMES_SCRIPT).hexdigest()[:12]
_FORM_FRAMES_PATH = "/assets/form-frames.js"

_STATION_THEME = PublicSiteTheme.STATION.value
_STATION_LOOK_PATH = "/assets/station-look"
_FONTS = {
    name: (_TEMPLATE_DIR / "fonts" / f"{name}.woff2").read_bytes()
    for name in ("sofia-sans", "sofia-sans-extra-condensed")
}


def _station_rules() -> str:
    """station.css, with each font's address made to change with its content."""
    rules = (_TEMPLATE_DIR / "station.css").read_text(encoding="utf-8")
    for name, content in _FONTS.items():
        digest = hashlib.sha256(content).hexdigest()[:12]
        rules = rules.replace(f"@@{name}@@", digest)
    return rules


_STATION_RULES = _station_rules()

_NO_STORE = {"Cache-Control": "no-store"}
# The stylesheet and the logo are addressed by a digest of their content, so a
# changed one has a new address and an old copy can be kept for a long time.
_VERSIONED_ASSET = {"Cache-Control": "public, max-age=31536000, immutable"}

_BARE_NOT_FOUND = (
    "<!doctype html>\n"
    '<html lang="en"><head><meta charset="utf-8">'
    '<meta name="robots" content="noindex">'
    "<title>Not found</title></head>"
    "<body><h1>Not found</h1></body></html>\n"
)


@dataclass(frozen=True)
class _Site:
    org: Organization
    row: PublicSiteSettings
    modules: frozenset[str]
    #: The parts of History the website may show; empty while its History
    #: switch is off, the History module is off, or History has nothing
    #: switched on for the public.
    history: frozenset[str]
    #: Set while a signed-in member is previewing the website.
    preview: Optional["_Preview"] = None


@dataclass(frozen=True)
class _Preview:
    """A signed-in member looking at their own department's website."""

    organization_id: str
    #: The prefix the preview's links carry, so they stay inside it.
    base: str
    #: The start of the addresses that draw settings nobody has saved.
    draft_base: str
    #: Settings that have not been saved, drawn in place of the stored ones.
    draft: Optional[PublicSiteSettings] = None


@dataclass(frozen=True)
class _PageInfo:
    key: str
    label: str
    path: str
    #: The settings column that switches the page on; the home page has none.
    switch: Optional[str]


#: Every page of the website, in menu order. The menu, the sitemap and the
#: canonical links are all read from this one list.
_PAGES: tuple[_PageInfo, ...] = (
    _PageInfo("home", "Home", "/", None),
    _PageInfo("about", "About", "/about", "show_about"),
    _PageInfo("history", "History", "/history", "show_history"),
    _PageInfo("events", "Events", "/events", "show_events"),
    _PageInfo("news", "News", "/news", "show_news"),
    _PageInfo("minutes", "Minutes", "/minutes", "show_minutes"),
    _PageInfo("join", "Join us", "/join", "show_join"),
    _PageInfo("support", "Support us", "/support", "show_support"),
    _PageInfo("contact", "Contact", "/contact", "show_contact"),
)

_EVENT_KIND_LABELS = {
    EventType.PUBLIC_EDUCATION.value: "Public education",
    EventType.FUNDRAISER.value: "Fundraiser",
    EventType.CEREMONY.value: "Ceremony",
    EventType.SOCIAL.value: "Social",
}

#: How many events the home page previews before linking to the full list.
_HOME_EVENTS = 3

#: How many news posts the home page previews, and how many a News page lists.
_HOME_POSTS = 3
_POSTS_PER_PAGE = 10

#: The most posts the sitemap names. A department with more is still crawled
#: through the News pages' own links.
_SITEMAP_POSTS = 1000

#: How many posts the news feed carries: the newest, which is all a feed
#: reader asks for. Older posts stay on the News pages.
_FEED_POSTS = 20
_FEED_PATH = "/news/feed.xml"

_MINUTES_PER_PAGE = 20

_EXCERPT_LENGTH = 220

#: The switch that puts each place for a photo on the website. The main photo
#: is on the home page, which has none.
_PHOTO_SWITCHES: dict[str, Optional[str]] = {
    PublicSitePhotoSlot.MAIN.value: None,
    PublicSitePhotoSlot.JOIN.value: "show_join",
    PublicSitePhotoSlot.VISIT.value: "show_events",
    PublicSitePhotoSlot.SUPPORT.value: "show_support",
    PublicSitePhotoSlot.ABOUT.value: "show_about",
}


@dataclass(frozen=True)
class _PhotoView:
    src: str
    small_src: str
    alt: str
    focus: str
    width: int
    height: int
    small_width: int


@dataclass(frozen=True)
class _Block:
    """A paragraph of a page's text, or a form, photo or button among them."""

    #: "text", "frame" (a form, shown in the page), "drawing" (the same form
    #: in a preview, which may frame nothing), "photo", "button", or "note" (what a
    #: member previewing the page is told and a visitor is not).
    kind: str
    #: The paragraph, the form's name, the photo's description or the button's label.
    text: str
    href: Optional[str] = None
    #: The address a form is framed from.
    src: Optional[str] = None
    #: How a drawing's first questions read, and how many more there are.
    questions: tuple[str, ...] = ()
    more: int = 0
    #: The button leads off the website.
    external: bool = False
    photo: Optional[_PhotoView] = None


@dataclass(frozen=True)
class _PostView:
    title: str
    path: str
    published: str
    published_iso: str
    #: "Dec 18", or the month and year once that would be ambiguous.
    published_brief: str
    excerpt: str
    #: Filled in for a post's own page; a list of posts shows only the excerpt.
    body: tuple[_Block, ...] = ()
    photo: Optional[_PhotoView] = None


@dataclass(frozen=True)
class _EventView:
    title: str
    kind: Optional[str]
    when: str
    starts_iso: str
    month: str
    day: int
    location: Optional[str]
    location_details: Optional[str]
    description: list[str]


async def _rate_limit_site(request: Request) -> None:
    """Rate limit the public website: 900 requests a minute per address.

    A page can be a dozen requests or more (the page, its stylesheets and
    fonts, the logo and the department's photos), and everyone in a station
    or a school shares one address.
    """
    client_ip = get_client_ip(request)
    is_limited, _ = await public_rate_limit(
        key=f"pub_site:{client_ip}", max_requests=900, window_seconds=60
    )
    if is_limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


async def _site(db: AsyncSession) -> Optional[_Site]:
    """The website this deployment serves, or ``None`` while it serves none.

    ``limit(2)`` and an exact count of one is the whole safeguard: ``.first()``
    would publish an arbitrary department once a second exists.
    """
    preview: Optional[_Preview] = db.info.get(_PREVIEW_KEY)
    if preview is None:
        orgs = (await db.execute(select(Organization).limit(2))).scalars().all()
        if len(orgs) != 1:
            return None
        org = orgs[0]
    else:
        # A previewing member is shown their own department, by its id, so
        # the single-department safeguard above has nothing to guard here.
        found = await db.get(Organization, preview.organization_id)
        if found is None:
            return None
        org = found
    enabled = (
        await OrganizationService(db).get_enabled_modules(org.id)
    ).enabled_modules
    if PUBLIC_SITE_MODULE not in enabled:
        return None
    row = preview.draft if preview else None
    if row is None:
        row = await PublicSiteService(db).settings(str(org.id))
    # The one thing a preview sets aside: the website's own switch, so a
    # department can look before it publishes. Every page's switch still holds.
    if not row.enabled and preview is None:
        return None
    history = (
        await history_pages.website_history_parts(db, str(org.id), enabled)
        if row.show_history
        else frozenset()
    )
    return _Site(
        org=org,
        row=row,
        modules=frozenset(enabled),
        history=history,
        preview=preview,
    )


def _minutes_on(site: _Site) -> bool:
    """Whether the Minutes page is served: the website's switch is on *and*
    the department posts its minutes publicly. The second half is the
    department's own decision in the Minutes settings; the switch here can
    narrow it and never widen it."""
    return bool(site.row.show_minutes) and minutes_posted_publicly(
        site.org, site.modules
    )


def _pages_on(site: _Site) -> list[_PageInfo]:
    pages = []
    for page in _PAGES:
        if page.switch is not None and not getattr(site.row, page.switch):
            continue
        if page.key == "minutes" and not _minutes_on(site):
            continue
        if page.key == "history" and not site.history:
            continue
        pages.append(page)
    return pages


def _clock(moment: datetime) -> str:
    hour = moment.hour % 12 or 12
    return f"{hour}:{moment.minute:02d} {'AM' if moment.hour < 12 else 'PM'}"


def _day(moment: datetime) -> str:
    # The day number is formatted by hand: strftime's unpadded day is spelled
    # differently on different platforms.
    return f"{moment.strftime('%A, %B')} {moment.day}, {moment.year}"


def _when(start: datetime, end: datetime, zone: tzinfo) -> str:
    """An event's start and end in the department's own time."""
    local_start = _aware(start).astimezone(zone)
    local_end = _aware(end).astimezone(zone)
    opening = f"{_day(local_start)}, {_clock(local_start)}"
    if local_end <= local_start:
        return opening
    if local_end.date() == local_start.date():
        return f"{opening} to {_clock(local_end)}"
    return f"{opening} to {_day(local_end)}, {_clock(local_end)}"


def _aware(moment: datetime) -> datetime:
    # Stored as UTC; MySQL hands it back without a zone.
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


async def _events(db: AsyncSession, site: _Site) -> list[_EventView]:
    zone = scheduling_timezone(site.org)
    events = await upcoming_public_events(db, str(site.org.id))
    views = []
    for event in events:
        kind = getattr(event.event_type, "value", event.event_type)
        starts = _aware(event.start_datetime).astimezone(zone)
        views.append(
            _EventView(
                title=event.title,
                kind=_EVENT_KIND_LABELS.get(str(kind)),
                when=_when(event.start_datetime, event.end_datetime, zone),
                starts_iso=starts.isoformat(),
                month=starts.strftime("%b"),
                day=starts.day,
                location=(event.location or "").strip() or None,
                location_details=(event.location_details or "").strip() or None,
                description=paragraphs(event.description),
            )
        )
    return views


def _excerpt(text: str) -> str:
    """The opening of a post, cut at a word, for a list of posts."""
    opening = " ".join((words_only(text) or [""])[0].split())
    if len(opening) <= _EXCERPT_LENGTH:
        return opening
    return opening[:_EXCERPT_LENGTH].rsplit(" ", 1)[0].rstrip(",;:.") + "…"


def _photo_view(photo: PublicSitePhoto, base: str) -> _PhotoView:
    address = f"{base}/assets/photo/{photo.id}"
    version = photo.digest[:12]
    return _PhotoView(
        src=f"{address}/large?v={version}",
        small_src=f"{address}/small?v={version}",
        alt=photo.alt_text,
        focus=photo.focus,
        width=photo.width,
        height=photo.height,
        small_width=photo.small_width,
    )


#: How long a post's day and month alone say when it was. Short of a year, so
#: last December's post never reads as this December's.
_BRIEF_DATE_DAYS = 300


def _brief_date(published: datetime) -> str:
    age = datetime.now(timezone.utc) - published
    if age.days > _BRIEF_DATE_DAYS:
        return published.strftime("%b %Y")
    return f"{published.strftime('%b')} {published.day}"


def _post_view(
    post: PublicSitePost, zone: tzinfo, photo: Optional[_PhotoView] = None
) -> _PostView:
    published = _aware(post.published_at or post.created_at).astimezone(zone)
    return _PostView(
        title=post.title,
        path=f"/news/{post.slug}",
        published=_day(published),
        published_iso=published.date().isoformat(),
        published_brief=_brief_date(published),
        excerpt=_excerpt(post.body),
        photo=photo,
    )


async def _posts(
    db: AsyncSession,
    site: _Site,
    base: str,
    skip: int = 0,
    limit: int = _POSTS_PER_PAGE,
) -> tuple[list[_PostView], int]:
    zone = scheduling_timezone(site.org)
    posts, total = await PublicSiteNewsService(db).published(
        str(site.org.id), skip=skip, limit=limit
    )
    photos = await PublicSitePhotoService(db).post_photos(
        str(site.org.id), [post.id for post in posts]
    )
    return [
        _post_view(
            post,
            zone,
            _photo_view(photos[str(post.id)], base) if str(post.id) in photos else None,
        )
        for post in posts
    ], total


async def _one_post(
    db: AsyncSession, site: _Site, post: PublicSitePost, base: str
) -> _PostView:
    photos = await PublicSitePhotoService(db).post_photos(str(site.org.id), [post.id])
    photo = photos.get(str(post.id))
    view = _post_view(
        post,
        scheduling_timezone(site.org),
        _photo_view(photo, base) if photo is not None else None,
    )
    return replace(view, body=await _blocks(db, site, base, post.body))


def _feed_on(site: _Site) -> bool:
    """Whether the news feed is served. A feed is read away from the website,
    so every link in it is a full address, and there is none to give until
    the department has said what the website's public address is."""
    return bool(site.row.show_news) and bool(site.row.public_url)


#: What XML 1.0 cannot carry at all, escaped or not: the control characters
#: other than tab and the two line ends, the surrogates and two non-characters.
_NOT_XML = re.compile("[^\\t\\n\\r\\x20-\\ud7ff\\ue000-\\ufffd\\U00010000-\\U0010ffff]")


def _feed_text(text: str) -> str:
    """Text as an XML element's content. One character XML forbids (a form
    feed pasted from a document, say) would make a strict reader reject the
    whole feed, not the one post, so such characters are dropped."""
    return xml_escape(_NOT_XML.sub("", text))


def _feed_item(post: PublicSitePost, public_url: str) -> str:
    link = _feed_text(f"{public_url}/news/{post.slug}")
    published = format_datetime(_aware(post.published_at or post.created_at))
    return (
        "<item>"
        f"<title>{_feed_text(post.title)}</title>"
        f"<link>{link}</link>"
        # The post's own id, not its address: an address is free again once a
        # post is deleted, and changes with the website's, and a reader that
        # remembers items by guid would then miss a new post or repeat old ones.
        f'<guid isPermaLink="false">urn:uuid:{_feed_text(str(post.id))}</guid>'
        f"<pubDate>{published}</pubDate>"
        # A reader shows a description as HTML, so the text is escaped once
        # for the reader and once more for the XML that carries it.
        f"<description>{_feed_text(html_escape(_excerpt(post.body)))}</description>"
        "</item>"
    )


async def _form_url(
    db: AsyncSession, site: _Site, form_id: Optional[str]
) -> Optional[str]:
    """A linked form's address, while the Forms module that serves it is on."""
    if FORMS_MODULE not in site.modules:
        return None
    return await PublicSiteService(db).form_url(str(site.org.id), form_id)


#: How many of a form's questions a preview's drawing of it shows.
_DRAWN_QUESTIONS = 6


async def _form_block(db: AsyncSession, site: _Site, form_id: str) -> Optional[_Block]:
    """A form placed in a page's text, as this visitor can use it.

    Decided on every request, like every link to a form. A form that cannot
    be filled in inside the page is a button to its own page instead: one only
    members may send in (signing in cannot happen in a frame), and any form
    while either address is not one a frame can be allowed for.
    """
    address = members_address()
    found = (
        await PublicSiteService(db).placed_form(str(site.org.id), form_id)
        if address and FORMS_MODULE in site.modules
        else None
    )
    if found is None:
        return (
            _Block(
                "note",
                "The form placed here is no longer open to the public, so visitors "
                "see nothing here.",
            )
            if site.preview
            else None
        )
    form, questions = found
    page = f"{address}/f/{form.public_slug}"
    if not members_origin() or not website_origin(site.row) or needs_sign_in(form):
        return _Block("button", form.name, href=page, external=True)
    if site.preview:
        return _Block(
            "drawing",
            form.name,
            questions=tuple(questions[:_DRAWN_QUESTIONS]),
            more=max(0, len(questions) - _DRAWN_QUESTIONS),
        )
    return _Block(
        "frame", form.name, href=page, src=f"{address}/embed/f/{form.public_slug}"
    )


async def _blocks(
    db: AsyncSession, site: _Site, base: str, text: Optional[str]
) -> tuple[_Block, ...]:
    """A page's text, with the forms, photos and buttons placed in it. One that
    would lead a visitor nowhere is left out."""
    on = {page.key: f"{base}{page.path}" for page in _pages_on(site)}
    photos = await PublicSitePhotoService(db).text_photos(
        str(site.org.id), placed_photos(text)
    )
    drawn: list[_Block] = []
    for block in blocks(text):
        if isinstance(block, PlacedForm):
            form = await _form_block(db, site, block.form_id)
            if form is not None:
                drawn.append(form)
        elif isinstance(block, PlacedPhoto):
            photo = photos.get(block.photo_id)
            if photo is not None:
                view = replace(_photo_view(photo, base), alt=block.alt)
                drawn.append(_Block("photo", block.alt, photo=view))
            elif site.preview:
                drawn.append(
                    _Block(
                        "note",
                        "The photo placed here is no longer kept, so visitors see "
                        "nothing here.",
                    )
                )
        elif isinstance(block, PlacedButton):
            href = block.url or on.get(block.page or "")
            if href:
                drawn.append(
                    _Block("button", block.label, href=href, external=bool(block.url))
                )
            elif site.preview:
                drawn.append(
                    _Block(
                        "note",
                        f"The button “{block.label}” opens a page that is not on the "
                        "website, so visitors do not see it.",
                    )
                )
        else:
            drawn.append(_Block("text", block.text))
    return tuple(drawn)


def _site_base(request: Request, site: _Site) -> str:
    """The prefix of every link on the page this request is for."""
    return site.preview.base if site.preview else _base_path(request)


def _base_path(request: Request) -> str:
    """The prefix this request's links need: none on the public website port,
    the router's own when the backend is reached directly."""
    return "" if request.headers.get(MAPPED_HEADER) == "1" else ROUTE_PREFIX


def _member_login_url() -> Optional[str]:
    base = members_address()
    return f"{base}/login" if base else None


async def _logo_version(db: AsyncSession) -> Optional[str]:
    rendered = await branding_service.get_email_logo(db)
    return rendered[0] if rendered else None


def _station_look(site: _Site) -> tuple[bytes, str]:
    """The fire station look's stylesheet in this department's colors, and
    the version its address carries."""
    content = (color_rule(site.row) + _STATION_RULES).encode("utf-8")
    return content, hashlib.sha256(content).hexdigest()[:12]


def _station_context(site: _Site, base: str) -> Optional[dict[str, Any]]:
    """What the fire station look adds to every page; ``None`` in any other."""
    if theme_of(site.row) != _STATION_THEME:
        return None
    if site.preview and site.preview.draft:
        # The website's own address for it draws only the saved colors.
        colors = {name: getattr(site.row, name) or "" for name in COLOR_FIELDS}
        stylesheet_href = f"{site.preview.draft_base}look?{urlencode(colors)}"
    else:
        stylesheet_href = f"{base}{_STATION_LOOK_PATH}?v={_station_look(site)[1]}"
    return {
        "stylesheet_href": stylesheet_href,
        "lettering": site.row.apparatus_lettering,
        "founded_year": site.org.founded_year,
        "contact": (
            public_contact(site.org, site.row) if site.row.show_contact else None
        ),
    }


async def _context(
    request: Request,
    db: AsyncSession,
    site: _Site,
    page: Optional[str],
    path: Optional[str] = None,
) -> dict[str, Any]:
    """What every page needs. ``page`` is the key of the page being drawn, or
    ``None`` for the Not Found page, which has no address of its own. ``path``
    is the address of a page beneath one of those, such as a single post."""
    row = site.row
    base = _site_base(request, site)
    photos = await PublicSitePhotoService(db).slot_photos(str(site.org.id))
    logo_version = await _logo_version(db)
    pages = _pages_on(site)
    nav = [
        {"key": item.key, "label": item.label, "href": f"{base}{item.path}"}
        for item in pages
    ]
    current = next((item for item in pages if item.key == page), None)
    return {
        "page": page,
        "href": {item.key: f"{base}{item.path}" for item in pages},
        "base": base,
        "canonical_url": (
            f"{row.public_url}{path or current.path}"
            if row.public_url and current and site.preview is None
            else None
        ),
        "preview": (
            {
                "published": bool(row.enabled),
                "draft": site.preview.draft is not None,
            }
            if site.preview
            else None
        ),
        "name": site.org.name,
        "tagline": row.tagline,
        "emergency_notice": row.emergency_notice,
        "theme": theme_of(row),
        "station": _station_context(site, base),
        "photos": {slot: _photo_view(photo, base) for slot, photo in photos.items()},
        "nav": nav,
        "home_href": f"{base}/",
        "stylesheet_href": (
            f"{base}{_PREVIEW_STYLESHEET_PATH if site.preview else _STYLESHEET_PATH}"
            f"?v={_STYLESHEET_VERSION}"
        ),
        "logo_href": (f"{base}/assets/logo?v={logo_version}" if logo_version else None),
        "member_login_url": _member_login_url() if row.show_member_login else None,
        "feed_href": f"{base}{_FEED_PATH}" if _feed_on(site) else None,
    }


def _html(
    template: str,
    context: dict[str, Any],
    status_code: int = 200,
    words: tuple[_Block, ...] = (),
) -> Response:
    """The page. ``words`` is the text on it that may hold a form, which it is
    given again because a form changes what the page is allowed to load."""
    headers = {**_NO_STORE, **(_PREVIEW_HEADERS if context.get("preview") else {})}
    origin = members_origin()
    if origin and any(block.kind == "frame" for block in words):
        headers[FRAMES_HEADER] = origin
        context = {
            **context,
            "form_frames_src": (
                f"{context['base']}{_FORM_FRAMES_PATH}?v={_FORM_FRAMES_VERSION}"
            ),
        }
    body = _env.get_template(template).render(**context)
    return HTMLResponse(body, status_code=status_code, headers=headers)


def _bare_not_found() -> Response:
    return HTMLResponse(_BARE_NOT_FOUND, status_code=404, headers=_NO_STORE)


async def _not_found(request: Request, db: AsyncSession, site: _Site) -> Response:
    context = await _context(request, db, site, None)
    return _html("not_found.html", context, status_code=404)


#: The furthest page a list page answers; past it is the website's Not Found.
_MAX_PAGE = 10_000
_MAX_DECADE = 9990

# ``?page=`` and ``?decade=`` are taken as text and read here rather than
# typed as bounded integers: FastAPI answers a value that fails its own
# validation with a JSON 422, before the handler can decide whether the
# website is on at all, and a mangled link on an HTML website must get the
# website's own Not Found (or the bare one while the website is off).


def _page_number(text: str) -> Optional[int]:
    """A list page's number, or ``None`` when ``text`` is not one."""
    # isascii() as well as isdigit(): str.isdigit() accepts other scripts'
    # digits, which int() then reads.
    if not text.isascii() or not text.isdigit() or len(text) > 5:
        return None
    number = int(text)
    return number if 1 <= number <= _MAX_PAGE else None


def _decade_year(text: str) -> Optional[int]:
    """A timeline decade's first year, or ``None`` when ``text`` is not one.

    History's own dates have no 1700 floor, so neither may the timeline's
    links; a decade with no entries is answered as Not Found by its page.
    """
    if not text.isascii() or not text.isdigit() or len(text) > 4:
        return None
    year = int(text)
    return year if year <= _MAX_DECADE and year % 10 == 0 else None


def _page(path: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Register an HTML page: GET and HEAD, rate limited, out of the schema."""
    return pages.api_route(
        path,
        methods=["GET", "HEAD"],
        response_class=HTMLResponse,
        include_in_schema=False,
        dependencies=[Depends(_rate_limit_site)],
    )


async def _station_home(db: AsyncSession, site: _Site) -> dict[str, Any]:
    """The words and figures on the fire station look's smaller bays."""
    row = site.row
    goals = (
        await website_goals(db, str(site.org.id), site.modules)
        if row.show_support and row.show_fundraising
        else []
    )
    goal = goals[0] if goals else None
    line = None
    if goal and goal["raised"] and goal["goal"]:
        line = f"{goal['name']}: {goal['raised']} raised of {goal['goal']}."
    elif goal and goal["goal"]:
        line = f"{goal['name']}: our goal is {goal['goal']}."
    elif goal and goal["raised"]:
        line = f"{goal['name']}: {goal['raised']} raised so far."
    elif goal:
        line = f"We are raising money for {goal['name']}."
    percent = goal["percent"] if goal else None
    return {
        "join_opening": _excerpt(row.join_text) if row.join_text else None,
        # The form is offered on the Events page, and only while that is on.
        "program_request_url": (
            await _form_url(db, site, row.program_request_form_id)
            if row.show_events
            else None
        ),
        "goal_line": line,
        "goal_percent": percent,
        "gauge": gauge_drawing(percent) if percent is not None else None,
    }


@_page("/")
async def home(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The website's home page."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    context = await _context(request, db, site, "home")
    events = await _events(db, site) if site.row.show_events else []
    station = await _station_home(db, site) if context["station"] else {}
    welcome = await _blocks(db, site, context["base"], site.row.welcome_text)
    return _html(
        "home_station.html" if context["station"] else "home.html",
        {
            **context,
            **station,
            "welcome": welcome,
            "events": events[:_HOME_EVENTS],
            "posts": (
                (await _posts(db, site, context["base"], limit=_HOME_POSTS))[0]
                if site.row.show_news
                else []
            ),
            "contact": (
                public_contact(site.org, site.row) if site.row.show_contact else None
            ),
        },
        words=welcome,
    )


@_page("/about")
async def about(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The About page, while the department has it switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_about:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "about")
    words = await _blocks(db, site, context["base"], site.row.about_text)
    return _html(
        "about.html",
        {
            **context,
            "about": words,
            "founded_year": site.org.founded_year,
            "county": site.org.county,
        },
        words=words,
    )


@_page("/contact")
async def contact(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The Contact page, while the department has it switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_contact:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "contact")
    words = await _blocks(db, site, context["base"], site.row.contact_text)
    return _html(
        "contact.html",
        {
            **context,
            "contact": public_contact(site.org, site.row),
            "contact_words": words,
        },
        words=words,
    )


@_page("/events")
async def events(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """Upcoming public events, while the department has the page switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_events:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "events")
    return _html(
        "events.html",
        {
            **context,
            "events": await _events(db, site),
            "program_request_url": await _form_url(
                db, site, site.row.program_request_form_id
            ),
        },
    )


@_page("/news")
async def news(
    request: Request,
    page_text: str = Query("1", alias="page"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The department's news, newest first, while the page is switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    page = _page_number(page_text)
    if page is None:
        return await _not_found(request, db, site)
    if not site.row.show_news:
        return await _not_found(request, db, site)
    posts, total = await _posts(
        db, site, _site_base(request, site), skip=(page - 1) * _POSTS_PER_PAGE
    )
    if page > 1 and not posts:
        return await _not_found(request, db, site)
    # Only the first page is the News page's own address; a later page is
    # told apart by its number, so it names no canonical address.
    context = await _context(request, db, site, "news" if page == 1 else None)
    base = context["base"]
    return _html(
        "news.html",
        {
            **context,
            "page": "news",
            "posts": posts,
            "page_number": page,
            "newer_href": (
                None
                if page == 1
                else f"{base}/news" + ("" if page == 2 else f"?page={page - 1}")
            ),
            "older_href": (
                f"{base}/news?page={page + 1}"
                if page * _POSTS_PER_PAGE < total
                else None
            ),
        },
    )


# Registered ahead of ``/news/{slug}``. A slug cannot hold a full stop, so no
# post's address can ever be this one.
@pages.api_route(
    _FEED_PATH,
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def news_feed(db: AsyncSession = Depends(get_db)) -> Response:
    """The newest posts as an RSS 2.0 feed, for feed readers.

    It carries what the News page lists and nothing more: each post's title,
    date, address and opening, as text.
    """
    site = await _site(db)
    public_url = site.row.public_url if site is not None else None
    if site is None or not public_url or not _feed_on(site):
        return _bare_not_found()
    posts, _ = await PublicSiteNewsService(db).published(
        str(site.org.id), limit=_FEED_POSTS
    )
    name = _feed_text(site.org.name)
    described = _feed_text(site.row.tagline or f"News from {site.org.name}")
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>'
        f"<title>{name}</title>"
        f"<link>{xml_escape(public_url + '/news')}</link>"
        f"<description>{described}</description>"
        "<language>en</language>"
        f"<atom:link href={quoteattr(public_url + _FEED_PATH)}"
        ' rel="self" type="application/rss+xml"/>'
        + "".join(_feed_item(post, public_url) for post in posts)
        + "</channel></rss>\n"
    )
    return Response(
        body, media_type="application/rss+xml; charset=utf-8", headers=_NO_STORE
    )


@_page("/news/{slug}")
async def news_post(
    slug: str, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """One published post, at the address it was given when it was written."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_news:
        return await _not_found(request, db, site)
    post = await PublicSiteNewsService(db).published_by_slug(str(site.org.id), slug)
    if post is None:
        return await _not_found(request, db, site)
    view = await _one_post(db, site, post, _site_base(request, site))
    context = await _context(request, db, site, "news", path=view.path)
    return _html("news_post.html", {**context, "post": view}, words=view.body)


def _text_or_none(value: Any) -> Optional[str]:
    """A value from a public copy's stored JSON as display text. The copy was
    built by the application, but it is JSON in a column: anything that is
    not text or a number is shown as nothing rather than as its repr."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return str(value)
    return value.strip() or None if isinstance(value, str) else None


def _dicts(value: Any) -> list[dict[str, Any]]:
    return (
        [item for item in value if isinstance(item, dict)]
        if isinstance(value, list)
        else []
    )


def _minutes_brief(copy: MinutesPublicCopy) -> dict[str, Any]:
    content = copy.content if isinstance(copy.content, dict) else {}
    return {
        "path": f"/minutes/{copy.id}",
        "title": copy.title,
        "kind": _text_or_none(content.get("meeting_type_display")),
        "date": _text_or_none(content.get("meeting_date_display")),
        "under_correction": copy.under_correction_since is not None,
    }


def _minutes_sections(content: dict[str, Any]) -> list[dict[str, Any]]:
    sections = []
    for section in _dicts(content.get("sections")):
        body = section.get("content")
        is_html = normalize_format(section.get("format")) == FORMAT_HTML
        sections.append(
            {
                "title": _text_or_none(section.get("title")),
                "presenter": _text_or_none(section.get("presenter")),
                "not_taken_up": section.get("not_taken_up") is True,
                # The one place this website emits markup it did not write.
                # Rich-text sections are stored as HTML, so they are passed
                # through the same allowlist sanitizer the minutes module
                # uses on the way in, again, here. minutes_document.html marks
                # this one value safe; a text section is escaped like
                # everything else.
                "html": (
                    sanitize_html(body if isinstance(body, str) else "")
                    if is_html
                    else None
                ),
                "paragraphs": (
                    [] if is_html else paragraphs(body if isinstance(body, str) else "")
                ),
            }
        )
    return sections


def _joined(*parts: Optional[str], separator: str = ", ") -> Optional[str]:
    return separator.join(part for part in parts if part) or None


def _status_words(value: Any) -> Optional[str]:
    """A stored status value (``in_progress``) as a visitor reads it."""
    raw = _text_or_none(value)
    return raw.replace("_", " ").capitalize() if raw else None


def _minutes_detail(copy: MinutesPublicCopy, org: Organization) -> dict[str, Any]:
    content = copy.content if isinstance(copy.content, dict) else {}
    text = _text_or_none
    attendance = content.get("attendance")
    attendance = attendance if isinstance(attendance, dict) else {}
    counts = [
        (label, text(attendance.get(key)))
        for label, key in (
            ("Present", "present"),
            ("Excused", "excused"),
            ("Absent", "absent"),
            ("Guests", "guests"),
            ("Represented by proxy", "proxies"),
        )
    ]
    officers = [
        _joined(
            text(o.get("name")),
            f"({text(o.get('role'))})" if text(o.get("role")) else None,
            separator=" ",
        )
        for o in _dicts(attendance.get("officers_present"))
    ]
    motions = []
    for motion in _dicts(content.get("motions")):
        moved, seconded = text(motion.get("moved_by")), text(motion.get("seconded_by"))
        motions.append(
            {
                "number": text(motion.get("number")),
                "text": text(motion.get("text")),
                "movers": _joined(
                    f"Moved by {moved}" if moved else None,
                    f"seconded by {seconded}" if seconded else None,
                ),
                "outcome": _joined(
                    _status_words(motion.get("status")),
                    text(motion.get("vote_display")),
                    text(motion.get("acceptance")),
                    separator=" · ",
                ),
            }
        )
    actions = []
    for item in _dicts(content.get("action_items")):
        assignee, due = text(item.get("assignee")), text(item.get("due"))
        actions.append(
            _joined(
                text(item.get("description")),
                f"assigned to {assignee}" if assignee else None,
                f"due {due}" if due else None,
                _status_words(item.get("status")),
                separator=" — ",
            )
        )
    closed = []
    for session in _dicts(content.get("closed_sessions")):
        started, ended = text(session.get("started")), text(session.get("ended"))
        closed.append(
            {
                "reason": text(session.get("reason")),
                "legal_basis": text(session.get("legal_basis")),
                "times": _joined(
                    f"From {started}" if started else None,
                    f"to {ended}" if ended else None,
                    separator=" ",
                ),
            }
        )
    elections = []
    for election in _dicts(content.get("election_results")):
        cast, eligible = text(election.get("votes_cast")), text(
            election.get("eligible_voters")
        )
        closed_on, turnout = text(election.get("closed")), text(
            election.get("turnout_percentage")
        )
        contests = []
        for contest in _dicts(election.get("contests")):
            candidates = []
            for candidate in _dicts(contest.get("candidates")):
                votes, share = text(candidate.get("votes")), text(
                    candidate.get("percentage")
                )
                outcome = candidate.get("outcome")
                line = text(candidate.get("name")) or ""
                line += f": {votes}" if votes else ""
                line += f" ({share}%)" if share else ""
                line += (
                    " — elected"
                    if outcome == "winner"
                    else " — tied" if outcome == "tied" else ""
                )
                candidates.append(line)
            contests.append(
                {"label": text(contest.get("label")), "candidates": candidates}
            )
        elections.append(
            {
                "title": text(election.get("title")) or "Election results",
                "addendum": election.get("addendum") is True,
                "superseded_on": text(election.get("superseded_on")),
                "replaces_superseded_on": text(election.get("replaces_superseded_on")),
                "summary": _joined(
                    f"Closed {closed_on}" if closed_on else None,
                    f"{eligible} eligible to vote" if eligible else None,
                    (
                        f"{cast} {'vote' if cast == '1' else 'votes'} cast"
                        if cast
                        else None
                    ),
                    f"{turnout}% turnout" if turnout else None,
                    separator=" · ",
                ),
                "contests": contests,
            }
        )
    approval = content.get("approval")
    adoption = None
    if isinstance(approval, dict):
        adopted_on = text(approval.get("adopted_on"))
        signatures = []
        for signature in _dicts(approval.get("signatures")):
            signed = text(signature.get("signed_at"))
            signatures.append(
                _joined(
                    _joined(text(signature.get("name")), text(signature.get("title"))),
                    f"signed {signed}" if signed else None,
                    separator=" — ",
                )
            )
        adoption = {
            "sentence": "Adopted"
            + (f" on {adopted_on}" if adopted_on else "")
            + (" as amended" if approval.get("as_amended") is True else "")
            + ".",
            "signatures": [s for s in signatures if s],
        }
    replaces = None
    if copy.replaced_version is not None or copy.replaced_posted_at is not None:
        posted = (
            _aware(copy.replaced_posted_at).astimezone(scheduling_timezone(org))
            if copy.replaced_posted_at is not None
            else None
        )
        replaces = (
            "This version replaces "
            + (
                f"version {copy.replaced_version}"
                if copy.replaced_version is not None
                else "an earlier version"
            )
            + (
                f", posted {posted.strftime('%B')} {posted.day}, {posted.year}"
                if posted
                else ""
            )
            + "."
        )
    return {
        **_minutes_brief(copy),
        "replaces": replaces,
        "facts": [
            (label, value)
            for label, value in (
                ("Location", text(content.get("location"))),
                ("Called by", text(content.get("called_by"))),
                ("Called to order", text(content.get("called_to_order"))),
                ("Adjourned", text(content.get("adjourned"))),
                ("Quorum", text(content.get("quorum_display"))),
            )
            if value
        ],
        "attendance": [(label, value) for label, value in counts if value is not None],
        "officers": _joined(*officers),
        "sections": _minutes_sections(content),
        "motions": motions,
        "action_items": [a for a in actions if a],
        "closed_sessions": closed,
        "elections": elections,
        "adoption": adoption,
    }


@_page("/minutes")
async def minutes(
    request: Request,
    page_text: str = Query("1", alias="page"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The minutes the department has posted publicly, newest meeting first,
    while it posts minutes publicly and the page is switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    page = _page_number(page_text)
    if page is None:
        return await _not_found(request, db, site)
    if not _minutes_on(site):
        return await _not_found(request, db, site)
    copies, total = await MinutesPublishingService(db).list_public(
        site.org.id, skip=(page - 1) * _MINUTES_PER_PAGE, limit=_MINUTES_PER_PAGE
    )
    if page > 1 and not copies:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "minutes" if page == 1 else None)
    base = context["base"]
    return _html(
        "minutes.html",
        {
            **context,
            "page": "minutes",
            "minutes": [_minutes_brief(copy) for copy in copies],
            "page_number": page,
            "newer_href": (
                None
                if page == 1
                else f"{base}/minutes" + ("" if page == 2 else f"?page={page - 1}")
            ),
            "older_href": (
                f"{base}/minutes?page={page + 1}"
                if page * _MINUTES_PER_PAGE < total
                else None
            ),
        },
    )


@_page("/minutes/{copy_id}")
async def minutes_document(
    copy_id: str, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """One set of minutes, as the department posted it publicly."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not _minutes_on(site):
        return await _not_found(request, db, site)
    try:
        wanted = str(UUID(copy_id))
    except ValueError:
        return await _not_found(request, db, site)
    copy = await MinutesPublishingService(db).get_public(site.org.id, wanted)
    if copy is None:
        return await _not_found(request, db, site)
    document = _minutes_detail(copy, site.org)
    context = await _context(request, db, site, "minutes", path=document["path"])
    return _html("minutes_document.html", {**context, "document": document})


@_page("/support")
async def support(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The Support page, while the department has it switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_support:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "support")
    words = await _blocks(db, site, context["base"], site.row.support_text)
    goals = (
        await website_goals(db, str(site.org.id), site.modules)
        if site.row.show_fundraising
        else []
    )
    return _html(
        "support.html",
        {
            **context,
            "support": words,
            "donation_links": donation_links(site.row),
            "goals": goals,
        },
        words=words,
    )


@_page("/support/{slug}")
async def support_campaign(
    slug: str, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """One campaign's own page, under the rule that lists it on the Support
    page: both switches on, and the campaign marked for the website and
    Active. Otherwise it is the website's Not Found."""
    # Before anything reads the database; see names_version.
    version = await names_version()
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    goal = (
        await website_goal(db, str(site.org.id), site.modules, slug, version)
        if site.row.show_support and site.row.show_fundraising
        else None
    )
    if goal is None:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "support", path=goal["path"])
    return _html(
        "support_campaign.html",
        {**context, "goal": goal, "donation_links": donation_links(site.row)},
    )


@_page("/join")
async def join(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The Join page, while the department has it switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_join:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "join")
    words = await _blocks(db, site, context["base"], site.row.join_text)
    return _html(
        "join.html",
        {
            **context,
            "join": words,
            "join_form_url": await _form_url(db, site, site.row.join_form_id),
        },
        words=words,
    )


#: The History pages beneath the History page itself: the part of History
#: each shows, its name in the page's list, and its address.
_HISTORY_PARTS: tuple[tuple[str, str, str], ...] = (
    (TYPE_TIMELINE, "Timeline", "/history/timeline"),
    (TYPE_HONOR_ROLL, "Honor roll", "/history/honor-roll"),
    (TYPE_PEOPLE, "People", "/history/people"),
    *(
        (kind, label, f"/history/{slug}")
        for kind, label, slug in history_pages.SECTIONS
    ),
)

#: The part of History a signed file link's kind belongs to. A photo reached
#: through an article is the article's.
_FILE_PARTS = {
    history_links.KIND_PHOTO: TYPE_PHOTOS,
    history_links.KIND_DOCUMENT: TYPE_DOCUMENTS,
    history_links.KIND_ARTICLE: TYPE_ARTICLES,
}


async def _history_records(
    db: AsyncSession,
    site: _Site,
    whole: tuple[str, ...] = (),
    one: Optional[tuple[str, str]] = None,
) -> tuple[HistoryPublicService, PublicRecords]:
    """The records a page needs: every one of the kinds in *whole*, or *one*
    (its kind and id) with what its page links to. A list needs neither; it
    pages in SQL."""
    service = HistoryPublicService(db)
    organization_id = str(site.org.id)
    if one is not None:
        return service, await service.records_for(organization_id, *one)
    return service, await service.records(organization_id, whole)


@_page("/history")
async def history(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The department's History: what happened on this day, and the way in to
    each part History has made public."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.history:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "history")
    today = None
    if TYPE_TODAY in site.history:
        service, records = await _history_records(db, site, TIMELINE_KINDS)
        today = await history_pages.today_view(
            service, records, await resolve_org_today(db, site.org.id)
        )
    return _html(
        "history.html",
        {
            **context,
            "today": today,
            "parts": [
                {"label": label, "href": f"{context['base']}{path}"}
                for key, label, path in _HISTORY_PARTS
                if key in site.history
            ],
        },
    )


@_page("/history/timeline")
async def history_timeline(
    request: Request,
    decade_text: Optional[str] = Query(None, alias="decade"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The public timeline, a decade at a time, oldest entry first."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    decade = None if decade_text is None else _decade_year(decade_text)
    if decade_text is not None and decade is None:
        return await _not_found(request, db, site)
    if TYPE_TIMELINE not in site.history:
        return await _not_found(request, db, site)
    service, records = await _history_records(db, site, TIMELINE_KINDS)
    timeline = await history_pages.timeline_view(service, records, decade)
    if timeline is None:
        return await _not_found(request, db, site)
    # Only the page with no decade named is the timeline's own address.
    context = await _context(
        request,
        db,
        site,
        "history" if decade is None else None,
        "/history/timeline",
    )
    return _html("history_timeline.html", {**context, "page": "history", **timeline})


@_page("/history/honor-roll")
async def history_honor_roll(
    request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """The members who died in the line of duty, in order of their deaths."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if TYPE_HONOR_ROLL not in site.history:
        return await _not_found(request, db, site)
    service, records = await _history_records(db, site)
    context = await _context(request, db, site, "history", "/history/honor-roll")
    return _html(
        "history_honor_roll.html",
        {**context, "fallen": await history_pages.honor_roll_view(service, records)},
    )


@_page("/history/people")
async def history_people(
    request: Request,
    page_text: str = Query("1", alias="page"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The people whose records History has made public, by surname."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    page = _page_number(page_text)
    if page is None:
        return await _not_found(request, db, site)
    if TYPE_PEOPLE not in site.history:
        return await _not_found(request, db, site)
    service, records = await _history_records(db, site)
    people, total = await history_pages.people_view(service, records, page)
    if page > 1 and not people:
        return await _not_found(request, db, site)
    context = await _context(
        request, db, site, "history" if page == 1 else None, "/history/people"
    )
    base = context["base"]
    return _html(
        "history_people.html",
        {
            **context,
            "page": "history",
            "people": people,
            "total": total,
            "page_number": page,
            "previous_href": (
                None
                if page == 1
                else f"{base}/history/people"
                + ("" if page == 2 else f"?page={page - 1}")
            ),
            "next_href": (
                f"{base}/history/people?page={page + 1}"
                if page * history_pages.PEOPLE_PER_PAGE < total
                else None
            ),
        },
    )


@_page("/history/people/{member_id}")
async def history_person(
    request: Request,
    # Looked up among the public people, never put in a query, so an odd id
    # needs no pattern: it finds nobody and gets the website's own Not Found.
    member_id: str = PathParam(..., max_length=64),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """One person's public record."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if TYPE_PEOPLE not in site.history:
        return await _not_found(request, db, site)
    service, records = await _history_records(db, site, one=(TYPE_PEOPLE, member_id))
    person = history_pages.person_view(service, records, member_id)
    if person is None:
        return await _not_found(request, db, site)
    context = await _context(
        request, db, site, "history", f"/history/people/{member_id}"
    )
    return _html("history_person.html", {**context, "person": person})


@pages.api_route(
    "/history/files/{token}",
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def history_file(
    token: str = PathParam(..., max_length=history_links.MAX_TOKEN_LENGTH),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """A photo, a document or an article's PDF, by History's own signed link.

    The same link the portal API issues, at the website's address. The
    signature only says the link was issued: the record is re-checked on every
    request by History's own rule (still public, its part still switched on),
    and the website adds its own switch on top. Any failure is a bare 404.
    """
    site = await _site(db)
    claim = history_links.verify(token)
    if (
        site is None
        or claim is None
        or claim.organization_id != str(site.org.id)
        or _FILE_PARTS[history_links.KIND_ARTICLE if claim.context else claim.kind]
        not in site.history
    ):
        return _bare_not_found()
    service = HistoryPublicService(db)
    record = await service.file_allowed(claim)
    try:
        if isinstance(record, HistoryArticle):
            return await _article_pdf(db, service, record)
        if isinstance(record, (HistoryMedia, HistoryDocument)):
            return await _stored_file(record, claim.variant, claim.record_id)
    except HTTPException:
        # The portal's own "no such copy" answer, said the website's way.
        pass
    return _bare_not_found()


@_page("/history/{section}")
async def history_section(
    request: Request,
    section: str = PathParam(..., max_length=32),
    page_text: str = Query("1", alias="page"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """One part of History's public records, a page at a time."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    page = _page_number(page_text)
    if page is None:
        return await _not_found(request, db, site)
    kind, label = history_pages.SECTION_BY_SLUG.get(section, (None, ""))
    if kind is None or kind not in site.history:
        return await _not_found(request, db, site)
    service, records = await _history_records(db, site)
    items, total = await history_pages.section_list(
        service, records, kind, page, scheduling_timezone(site.org)
    )
    if page > 1 and not items:
        return await _not_found(request, db, site)
    address = f"/history/{section}"
    context = await _context(
        request, db, site, "history" if page == 1 else None, address
    )
    base = context["base"]
    return _html(
        "history_list.html",
        {
            **context,
            "page": "history",
            "label": label,
            "items": items,
            "page_number": page,
            "previous_href": (
                None
                if page == 1
                else f"{base}{address}" + ("" if page == 2 else f"?page={page - 1}")
            ),
            "next_href": (
                f"{base}{address}?page={page + 1}"
                if page * history_pages.RECORDS_PER_PAGE < total
                else None
            ),
        },
    )


@_page("/history/{section}/{record_id}")
async def history_record(
    request: Request,
    section: str = PathParam(..., max_length=32),
    record_id: str = PathParam(..., max_length=64),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """One public record of History."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    kind, label = history_pages.SECTION_BY_SLUG.get(section, (None, ""))
    if kind is None or kind not in site.history:
        return await _not_found(request, db, site)
    service, records = await _history_records(db, site, one=(kind, record_id))
    record = await history_pages.section_record(
        service, records, kind, record_id, scheduling_timezone(site.org)
    )
    if record is None:
        return await _not_found(request, db, site)
    address = f"/history/{section}"
    context = await _context(request, db, site, "history", f"{address}/{record_id}")
    return _html(
        "history_record.html",
        {
            **context,
            "record": record,
            "back": {
                "label": f"All {label.lower()}",
                "href": context["base"] + address,
            },
        },
    )


@pages.api_route(
    _STYLESHEET_PATH,
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
@pages.api_route(
    _PREVIEW_STYLESHEET_PATH,
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def stylesheet() -> Response:
    """The website's one stylesheet. It holds no department's data, so it is
    served whether or not the website is on."""
    return Response(
        _STYLESHEET,
        media_type="text/css; charset=utf-8",
        headers=_VERSIONED_ASSET,
    )


@pages.api_route(
    _STATION_LOOK_PATH,
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def station_look(
    v: str = Query("", max_length=64), db: AsyncSession = Depends(get_db)
) -> Response:
    """The fire station look's stylesheet, in the department's own colors.

    ``v`` must be the current one's digest, as for the logo: once a color is
    changed the old address stops answering.
    """
    site = await _site(db)
    if site is None or theme_of(site.row) != _STATION_THEME:
        return _bare_not_found()
    content, version = _station_look(site)
    if v != version:
        return _bare_not_found()
    return Response(
        content, media_type="text/css; charset=utf-8", headers=_VERSIONED_ASSET
    )


@pages.api_route(
    "/assets/sofia-sans",
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
@pages.api_route(
    "/assets/sofia-sans-extra-condensed",
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def font(request: Request) -> Response:
    """The fire station look's two fonts. Like the stylesheet, they hold no
    department's data and are served whether or not the website is on."""
    return Response(
        _FONTS[request.url.path.rsplit("/", 1)[-1]],
        media_type="font/woff2",
        headers=_VERSIONED_ASSET,
    )


async def _text_photo_shown(db: AsyncSession, site: _Site, photo_id: str) -> bool:
    """Whether a text on the website now has this photo in it."""
    for name, switch in TEXT_SWITCHES.items():
        if (switch is None or getattr(site.row, switch)) and photo_id in placed_photos(
            getattr(site.row, name)
        ):
            return True
    if not site.row.show_news:
        return False
    news = PublicSiteNewsService(db)
    for post in await PublicSitePhotoService(db).posts_naming(
        str(site.org.id), photo_id
    ):
        if await news.is_published(str(site.org.id), str(post.id)):
            return True
    return False


async def _photo_shown(db: AsyncSession, site: _Site, photo: PublicSitePhoto) -> bool:
    """Whether the website shows this photo now: the page its place is on, or
    the post it belongs to, is one a visitor could open."""
    if site.preview is not None:
        # A preview may be of a post, or of a page, that is not on the website
        # yet, with its photo. The member manages these photos either way.
        return True
    if photo.post_id is not None:
        return bool(site.row.show_news) and await PublicSiteNewsService(
            db
        ).is_published(str(site.org.id), str(photo.post_id))
    if photo.slot is None:
        return await _text_photo_shown(db, site, str(photo.id))
    if photo.slot not in _PHOTO_SWITCHES:
        return False
    switch = _PHOTO_SWITCHES[photo.slot]
    if switch is not None and not getattr(site.row, switch):
        return False
    if photo.slot == PublicSitePhotoSlot.VISIT.value:
        # It sits beside the visit request, which is there only with a form.
        return bool(await _form_url(db, site, site.row.program_request_form_id))
    return True


@pages.api_route(
    "/assets/photo/{photo_id}/{size}",
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def photo_image(
    photo_id: str,
    size: str,
    v: str = Query("", max_length=64),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """One of the department's photos, at the address the pages give it.

    ``v`` must be the current picture's digest, as for the logo, and the photo
    must be on a page the website is showing.
    """
    site = await _site(db)
    if site is None or size not in ("large", "small"):
        return _bare_not_found()
    small = size == "small"
    photo = await PublicSitePhotoService(db).get(
        str(site.org.id), photo_id, small=small
    )
    if (
        photo is None
        or v != photo.digest[:12]
        or not await _photo_shown(db, site, photo)
    ):
        return _bare_not_found()
    return Response(
        photo.small_data if small else photo.data,
        media_type="image/webp",
        # A preview may be of a post nobody outside has seen, so no copy is
        # left for whoever uses the browser after this member signs out.
        headers=(
            {"Cache-Control": "private, no-store"} if site.preview else _VERSIONED_ASSET
        ),
    )


@pages.api_route(
    _FORM_FRAMES_PATH,
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def form_frames_script(db: AsyncSession = Depends(get_db)) -> Response:
    """The script that fits a framed form to its height."""
    if await _site(db) is None:
        return _bare_not_found()
    return Response(
        _FORM_FRAMES_SCRIPT,
        media_type="text/javascript; charset=utf-8",
        headers=_VERSIONED_ASSET,
    )


@pages.api_route(
    "/assets/logo",
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def logo(
    v: str = Query("", max_length=64), db: AsyncSession = Depends(get_db)
) -> Response:
    """The department's logo, at the address the pages give it.

    ``v`` must be the current logo's digest: a replaced logo's address stops
    answering, so no cache keeps showing a crest the department has changed.
    """
    if await _site(db) is None:
        return _bare_not_found()
    rendered = await branding_service.get_email_logo(db)
    if rendered is None or v != rendered[0]:
        return _bare_not_found()
    return Response(rendered[1], media_type="image/png", headers=_VERSIONED_ASSET)


@pages.api_route(
    "/robots.txt",
    methods=["GET", "HEAD"],
    response_class=PlainTextResponse,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def robots(db: AsyncSession = Depends(get_db)) -> Response:
    """Invite search engines in while the website is on, and keep them out of
    an address that is serving nothing."""
    site = await _site(db)
    if site is None:
        return PlainTextResponse("User-agent: *\nDisallow: /\n", headers=_NO_STORE)
    lines = ["User-agent: *", "Allow: /"]
    if site.row.public_url:
        lines.append(f"Sitemap: {site.row.public_url}/sitemap.xml")
    return PlainTextResponse("\n".join(lines) + "\n", headers=_NO_STORE)


@pages.api_route(
    "/sitemap.xml",
    methods=["GET", "HEAD"],
    response_class=Response,
    include_in_schema=False,
    dependencies=[Depends(_rate_limit_site)],
)
async def sitemap(db: AsyncSession = Depends(get_db)) -> Response:
    """The pages that are switched on, for search engines.

    A sitemap lists full addresses, so there is none until the department has
    said what the website's public address is.
    """
    site = await _site(db)
    if site is None or not site.row.public_url:
        return _bare_not_found()
    paths = [page.path for page in _pages_on(site)]
    if site.row.show_news:
        posts, _ = await _posts(db, site, "", limit=_SITEMAP_POSTS)
        paths.extend(post.path for post in posts)
    if site.row.show_support and site.row.show_fundraising:
        paths.extend(await website_goal_paths(db, str(site.org.id), site.modules))
    if _minutes_on(site):
        copies, _ = await MinutesPublishingService(db).list_public(
            site.org.id, limit=PUBLIC_LIST_LIMIT
        )
        paths.extend(f"/minutes/{copy.id}" for copy in copies)
    paths.extend(path for key, _, path in _HISTORY_PARTS if key in site.history)
    if site.history:
        service, records = await _history_records(db, site)
        paths.extend(await history_pages.people_paths(service, records))
        paths.extend(await history_pages.section_paths(service, records))
    urls = "".join(
        f"<url><loc>{xml_escape(site.row.public_url + path)}</loc></url>"
        for path in paths
    )
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        f"{urls}</urlset>\n"
    )
    return Response(body, media_type="application/xml", headers=_NO_STORE)


@_page("/{path:path}")
async def unknown(
    path: str, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """Any other address: the website's own Not Found page, as HTML, where the
    application's JSON error would be shown to a visitor as raw text."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    return await _not_found(request, db, site)


async def _previewing(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
) -> AsyncIterator[None]:
    """Mark this request as a member's preview of their own department.

    The mark is left on the request's database session, which every page
    already receives, and is taken off again afterwards so that a session
    reused for another request can never carry it there.
    """
    path = request.url.path
    members_api = path[: path.index(_PREVIEW_MOUNT)]
    db.info[_PREVIEW_KEY] = _Preview(
        organization_id=str(current_user.organization_id),
        base=f"{members_api}{PREVIEW_PREFIX}",
        draft_base=f"{members_api}{_DRAFT_PREFIX}",
    )
    try:
        yield
    finally:
        db.info.pop(_PREVIEW_KEY, None)


router = APIRouter(prefix=ROUTE_PREFIX, tags=["public-site"])
router.include_router(pages)

#: Mounted beneath the members' API. Every route on it is a preview.
preview_router = APIRouter(include_in_schema=False, dependencies=[Depends(_previewing)])


@preview_router.api_route(
    f"{_PREVIEW_MOUNT}post-preview/{{post_id}}",
    methods=["GET", "HEAD"],
    response_class=HTMLResponse,
)
async def post_preview(
    post_id: str, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """One news post as its page will look, whether or not it is published.

    The preview of the website shows only what the public would see, so a
    draft or a post scheduled for later is looked at here, on its own.
    """
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    post = await PublicSiteNewsService(db).get_post(str(site.org.id), post_id)
    if post is None:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, None)
    state = "scheduled" if post.scheduled else post.status
    view = await _one_post(db, site, post, context["base"])
    return _html(
        "news_post.html",
        {
            **context,
            "page": "news",
            # The page's "All news" link, which the preview has only while
            # the News page is switched on.
            "href": {"news": context["home_href"], **context["href"]},
            "post": view,
            "preview": {**context["preview"], "post": state},
        },
    )


#: What draws each page a draft can be of. Every one that takes a page number
#: is given it below: called as a function it gets no default from FastAPI.
_DRAFT_PAGES: dict[str, Callable[..., Awaitable[Response]]] = {
    "home": home,
    "about": about,
    "history": history,
    "events": events,
    "news": partial(news, page_text="1"),
    "minutes": partial(minutes, page_text="1"),
    "join": join,
    "support": support,
    "contact": contact,
}

_PAGE_SWITCHES = {page.key: page.switch for page in _PAGES}


@preview_router.post(
    f"{_DRAFT_PREFIX}page",
    response_class=HTMLResponse,
    dependencies=[Depends(_rate_limit_site)],
)
async def draft_page(
    payload: PublicSiteDraft, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """One page as it would look with these settings, which are not saved.

    The page itself is drawn whether or not its switch is on, so that it can
    be written before it is shown; its own link is in the menu either way.
    """
    preview: _Preview = db.info[_PREVIEW_KEY]
    values = payload.settings.model_dump(exclude_unset=True)
    switch = _PAGE_SWITCHES[payload.page]
    if switch is not None:
        values[switch] = True
    try:
        draft = await PublicSiteService(db).draft(preview.organization_id, values)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    db.info[_PREVIEW_KEY] = replace(preview, draft=draft)
    return await _DRAFT_PAGES[payload.page](request=request, db=db)


# A draft is drawn again after every change to it. Doors that open on a visit
# would open each time, so in a draft they are simply up.
_DRAFT_STILL = "*, *::before, *::after { animation: none !important; }\n"


@preview_router.get(
    f"{_DRAFT_PREFIX}look",
    response_class=Response,
    dependencies=[Depends(_rate_limit_site)],
)
async def draft_look(
    apparatus: Annotated[PublicSiteApparatus, Query()],
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The fire station look's stylesheet in colors that are not saved."""
    preview: _Preview = db.info[_PREVIEW_KEY]
    # Its fonts are named relative to the website's own address for it.
    rules = _STATION_RULES.replace('url("', f'url("{preview.base}/assets/')
    colors = color_rule(PublicSiteSettings(**apparatus.model_dump()))
    return Response(
        colors + rules + _DRAFT_STILL,
        media_type="text/css; charset=utf-8",
        headers=_NO_STORE,
    )


preview_router.include_router(pages, prefix=PREVIEW_PREFIX)
