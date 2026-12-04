"""The link shortener's public redirect (``/go/<code>``).

Anonymous by design: this is the address printed on a flyer. Mounted at the
root, with no ``/api`` prefix, so the link is short; the frontend's web server
hands ``/go/`` to the backend (``frontend/nginx.conf``).

A visitor is only ever sent to an address a member holding ``links.manage``
stored. Nothing in the request chooses the destination, so this is not an
open redirect.

An unknown code, a link switched off, an expired link and a department with
the module switched off all answer the same 404, which names nobody.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from loguru import logger
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.models.short_link import SHORT_LINK_PATH_PREFIX
from app.services.organization_service import OrganizationService
from app.services.short_link_service import ShortLinkService

LINKS_MODULE = "links"

router = APIRouter(tags=["public-short-links"])

# no-store so a browser asks again on every visit: a cached redirect would
# keep sending people to an address the department has since changed, and
# would never be counted.
_HEADERS = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex"}

_NOT_AVAILABLE = (
    "<!doctype html>\n"
    '<html lang="en"><head><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width, initial-scale=1">'
    '<meta name="robots" content="noindex">'
    "<title>Link not available</title></head>"
    "<body><h1>Link not available</h1>"
    "<p>This link does not exist, has expired, or has been turned off.</p>"
    "</body></html>\n"
)

_TOO_MANY = (
    "<!doctype html>\n"
    '<html lang="en"><head><meta charset="utf-8">'
    '<meta name="robots" content="noindex">'
    "<title>Too many requests</title></head>"
    "<body><h1>Too many requests</h1><p>Please try again in a minute.</p>"
    "</body></html>\n"
)


def _not_available() -> HTMLResponse:
    return HTMLResponse(
        _NOT_AVAILABLE, status_code=status.HTTP_404_NOT_FOUND, headers=_HEADERS
    )


@router.api_route(
    SHORT_LINK_PATH_PREFIX + "/{code}",
    methods=["GET", "HEAD"],
    include_in_schema=False,
)
async def follow_short_link(
    code: str, request: Request, db: AsyncSession = Depends(get_db)
) -> Response:
    """Send the visitor to the link's destination and count the visit."""
    client_ip = get_client_ip(request)
    # 120 a minute per address: a whole station, or a room at an open house,
    # shares one, and a script guessing codes is still stopped.
    limited, _ = await public_rate_limit(
        key=f"short_link:{client_ip}", max_requests=120, window_seconds=60
    )
    if limited:
        return HTMLResponse(
            _TOO_MANY,
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={**_HEADERS, "Retry-After": "60"},
        )

    now = datetime.now(timezone.utc)
    service = ShortLinkService(db)
    link = await service.resolve(code, now)
    if link is None:
        return _not_available()

    modules = await OrganizationService(db).get_enabled_modules(link.organization_id)
    if LINKS_MODULE not in modules.enabled_modules:
        return _not_available()

    # Read before recording: a failed write below rolls its savepoint back and
    # must not leave these to be loaded again.
    destination = link.destination_url
    link_id = str(link.id)

    # A HEAD is a client checking the link, not somebody following it.
    if request.method == "GET":
        # Deliberately not allowed to fail the request. The visitor came for
        # the destination; a click that could not be written is a gap in a
        # report, logged here, while a 500 is a dead link on a printed flyer.
        try:
            async with db.begin_nested():
                await service.record_click(
                    link,
                    client_ip=client_ip,
                    user_agent=request.headers.get("user-agent"),
                    referrer=request.headers.get("referer"),
                    now=now,
                )
            await db.commit()
        except Exception as e:
            logger.error("Could not record a click on short link {}: {!r}", link_id, e)

    return RedirectResponse(
        destination, status_code=status.HTTP_302_FOUND, headers=_HEADERS
    )
