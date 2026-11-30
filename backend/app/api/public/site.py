"""The department's public website (``/public-site``).

Server-rendered HTML for the community a department serves: a home page, and
About, Events, Join and Contact pages the department switches on separately. Anonymous
and read-only.

Reached on the installation's public website port, where the web server maps
the whole site onto this router (``/about`` there is ``/public-site/about``
here) and says so with ``X-Public-Site-Mapped``. The pages are not proxied on
the members' address at all, so the two never share an origin or a cookie.

Whether anything is served is decided on every request from the department's
current settings, so switching the website or a page off takes effect at once;
pages are ``no-store`` for the same reason. Until the website is switched on
every path answers a bare 404 that names nobody.

Multi-tenant note, as for the public minutes: an anonymous visitor carries no
organization, so the website answers only on a deployment with exactly one.

Everything a department types is rendered as text. Jinja's autoescaping is on
for every template and no value is marked safe.
"""

import hashlib
from dataclasses import dataclass
from datetime import datetime, timezone, tzinfo
from pathlib import Path
from typing import Any, Callable, Optional
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import HTMLResponse, PlainTextResponse, Response
from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.models.event import EventType
from app.models.public_site import PublicSitePost, PublicSiteSettings
from app.models.user import Organization
from app.services import branding_service
from app.services.organization_service import OrganizationService
from app.services.public_events import upcoming_public_events
from app.services.public_site_news_service import PublicSiteNewsService
from app.services.public_site_service import (
    FORMS_MODULE,
    PUBLIC_SITE_MODULE,
    PublicSiteService,
    members_address,
    paragraphs,
    public_contact,
    theme_of,
)
from app.utils.org_timezone import scheduling_timezone

ROUTE_PREFIX = "/public-site"

#: Set by the public website port's proxy rule, which serves this router at
#: the root of its own address. It only decides which prefix the pages' links
#: carry, so a caller who forges it gets broken links and nothing else.
MAPPED_HEADER = "x-public-site-mapped"

router = APIRouter(prefix=ROUTE_PREFIX, tags=["public-site"])

_TEMPLATE_DIR = Path(__file__).resolve().parents[2] / "templates" / "public_site"

_env = Environment(
    loader=FileSystemLoader(str(_TEMPLATE_DIR)),
    # Unconditional: every template here is HTML, whatever its file is called.
    autoescape=select_autoescape(default=True, default_for_string=True),
    trim_blocks=True,
    lstrip_blocks=True,
)

_STYLESHEET = (_TEMPLATE_DIR / "site.css").read_bytes()
_STYLESHEET_VERSION = hashlib.sha256(_STYLESHEET).hexdigest()[:12]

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
    _PageInfo("events", "Events", "/events", "show_events"),
    _PageInfo("news", "News", "/news", "show_news"),
    _PageInfo("join", "Join us", "/join", "show_join"),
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

_EXCERPT_LENGTH = 220


@dataclass(frozen=True)
class _PostView:
    title: str
    path: str
    published: str
    published_iso: str
    excerpt: str
    body: list[str]


@dataclass(frozen=True)
class _EventView:
    title: str
    kind: Optional[str]
    when: str
    starts_iso: str
    location: Optional[str]
    location_details: Optional[str]
    description: list[str]


async def _rate_limit_site(request: Request) -> None:
    """Rate limit the public website: 240 requests a minute per address.

    A page is three requests (the page, its stylesheet, the logo), and a
    station's own visitors share one address.
    """
    client_ip = get_client_ip(request)
    is_limited, _ = await public_rate_limit(
        key=f"pub_site:{client_ip}", max_requests=240, window_seconds=60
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
    orgs = (await db.execute(select(Organization).limit(2))).scalars().all()
    if len(orgs) != 1:
        return None
    org = orgs[0]
    enabled = (
        await OrganizationService(db).get_enabled_modules(org.id)
    ).enabled_modules
    if PUBLIC_SITE_MODULE not in enabled:
        return None
    row = await PublicSiteService(db).settings(str(org.id))
    if not row.enabled:
        return None
    return _Site(org=org, row=row, modules=frozenset(enabled))


def _pages_on(row: PublicSiteSettings) -> list[_PageInfo]:
    return [page for page in _PAGES if page.switch is None or getattr(row, page.switch)]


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
        views.append(
            _EventView(
                title=event.title,
                kind=_EVENT_KIND_LABELS.get(str(kind)),
                when=_when(event.start_datetime, event.end_datetime, zone),
                starts_iso=_aware(event.start_datetime).astimezone(zone).isoformat(),
                location=(event.location or "").strip() or None,
                location_details=(event.location_details or "").strip() or None,
                description=paragraphs(event.description),
            )
        )
    return views


def _excerpt(text: str) -> str:
    """The opening of a post, cut at a word, for a list of posts."""
    opening = " ".join((paragraphs(text) or [""])[0].split())
    if len(opening) <= _EXCERPT_LENGTH:
        return opening
    return opening[:_EXCERPT_LENGTH].rsplit(" ", 1)[0].rstrip(",;:.") + "…"


def _post_view(post: PublicSitePost, zone: tzinfo) -> _PostView:
    published = _aware(post.published_at or post.created_at).astimezone(zone)
    return _PostView(
        title=post.title,
        path=f"/news/{post.slug}",
        published=_day(published),
        published_iso=published.date().isoformat(),
        excerpt=_excerpt(post.body),
        body=paragraphs(post.body),
    )


async def _posts(
    db: AsyncSession, site: _Site, skip: int = 0, limit: int = _POSTS_PER_PAGE
) -> tuple[list[_PostView], int]:
    zone = scheduling_timezone(site.org)
    posts, total = await PublicSiteNewsService(db).published(
        str(site.org.id), skip=skip, limit=limit
    )
    return [_post_view(post, zone) for post in posts], total


async def _form_url(
    db: AsyncSession, site: _Site, form_id: Optional[str]
) -> Optional[str]:
    """A linked form's address, while the Forms module that serves it is on."""
    if FORMS_MODULE not in site.modules:
        return None
    return await PublicSiteService(db).form_url(str(site.org.id), form_id)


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
    base = _base_path(request)
    logo_version = await _logo_version(db)
    pages = _pages_on(row)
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
            if row.public_url and current
            else None
        ),
        "name": site.org.name,
        "tagline": row.tagline,
        "emergency_notice": row.emergency_notice,
        "theme": theme_of(row),
        "nav": nav,
        "home_href": f"{base}/",
        "stylesheet_href": f"{base}/assets/site.css?v={_STYLESHEET_VERSION}",
        "logo_href": (f"{base}/assets/logo?v={logo_version}" if logo_version else None),
        "member_login_url": _member_login_url() if row.show_member_login else None,
    }


def _html(template: str, context: dict[str, Any], status_code: int = 200) -> Response:
    body = _env.get_template(template).render(**context)
    return HTMLResponse(body, status_code=status_code, headers=_NO_STORE)


def _bare_not_found() -> Response:
    return HTMLResponse(_BARE_NOT_FOUND, status_code=404, headers=_NO_STORE)


async def _not_found(request: Request, db: AsyncSession, site: _Site) -> Response:
    context = await _context(request, db, site, None)
    return _html("not_found.html", context, status_code=404)


def _page(path: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Register an HTML page: GET and HEAD, rate limited, out of the schema."""
    return router.api_route(
        path,
        methods=["GET", "HEAD"],
        response_class=HTMLResponse,
        include_in_schema=False,
        dependencies=[Depends(_rate_limit_site)],
    )


@_page("/")
async def home(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The website's home page."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    context = await _context(request, db, site, "home")
    events = await _events(db, site) if site.row.show_events else []
    return _html(
        "home.html",
        {
            **context,
            "welcome": paragraphs(site.row.welcome_text),
            "events": events[:_HOME_EVENTS],
            "posts": (
                (await _posts(db, site, limit=_HOME_POSTS))[0]
                if site.row.show_news
                else []
            ),
            "contact": (
                public_contact(site.org, site.row) if site.row.show_contact else None
            ),
        },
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
    return _html(
        "about.html",
        {
            **context,
            "about": paragraphs(site.row.about_text),
            "founded_year": site.org.founded_year,
            "county": site.org.county,
        },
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
    return _html(
        "contact.html",
        {**context, "contact": public_contact(site.org, site.row)},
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
    page: int = Query(1, ge=1, le=10_000),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The department's news, newest first, while the page is switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_news:
        return await _not_found(request, db, site)
    posts, total = await _posts(db, site, skip=(page - 1) * _POSTS_PER_PAGE)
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
    view = _post_view(post, scheduling_timezone(site.org))
    context = await _context(request, db, site, "news", path=view.path)
    return _html("news_post.html", {**context, "post": view})


@_page("/join")
async def join(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """The Join page, while the department has it switched on."""
    site = await _site(db)
    if site is None:
        return _bare_not_found()
    if not site.row.show_join:
        return await _not_found(request, db, site)
    context = await _context(request, db, site, "join")
    return _html(
        "join.html",
        {
            **context,
            "join": paragraphs(site.row.join_text),
            "join_form_url": await _form_url(db, site, site.row.join_form_id),
        },
    )


@router.api_route(
    "/assets/site.css",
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


@router.api_route(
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


@router.api_route(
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


@router.api_route(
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
    paths = [page.path for page in _pages_on(site.row)]
    if site.row.show_news:
        posts, _ = await _posts(db, site, limit=_SITEMAP_POSTS)
        paths.extend(post.path for post in posts)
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
