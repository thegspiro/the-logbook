"""The physicals information page, for an applicant's private link (2026-12-05).

A prospective member cannot sign in. When their screening is scheduled they are
emailed a link carrying a token from ``screening_info_links``, and these two
routes are what that link opens: the page, and the forms it lists.

No session and no API key: the path's token is the credential. Every request
re-checks, behind the signature and its expiry, that the applicant still
belongs to that department and is still in its pipeline, and that the
department still runs the Medical Screening module. A forms download is held
to exactly the set the page lists (``applicant_document``). Any failure is the
same 404, which names nobody and says nothing about which check failed.

The page is department policy — where to go, what to bring — never anything
about the applicant, and a response is not cached anywhere.
"""

from fastapi import APIRouter, Depends, HTTPException, Path, Request, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security_middleware import get_client_ip, public_rate_limit
from app.models.membership_pipeline import ProspectiveMember
from app.schemas.medical_screening import ScreeningInfoPageResponse
from app.services import file_storage_service as file_storage
from app.services import screening_info_links as links
from app.services.file_storage_service import StorageArea
from app.services.organization_service import OrganizationService
from app.services.screening_info_page_service import ScreeningInfoPageService

router = APIRouter(prefix="/public/v1/physicals", tags=["public-physicals"])

_NOT_FOUND = "Not found"
_NO_STORE = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex"}


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_FOUND)


async def _rate_limit(request: Request) -> None:
    # A page and a handful of forms per applicant; a script walking tokens is
    # stopped well before it could matter against a 256-bit signature.
    is_limited, _ = await public_rate_limit(
        key=f"pub_physicals:{get_client_ip(request)}",
        max_requests=60,
        window_seconds=60,
        lockout_seconds=300,
    )
    if is_limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


InfoPageToken = Path(
    ...,
    min_length=20,
    max_length=links.MAX_TOKEN_LENGTH,
    pattern=r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$",
)


async def _organization_for(db: AsyncSession, token: str) -> str:
    """The department a live token opens, or a 404.

    The applicant is resolved through the department the token names, so a
    token for one department cannot name another's applicant.
    """
    claim = links.verify(token)
    if claim is None:
        raise _not_found()
    result = await db.execute(
        select(ProspectiveMember.status).where(
            ProspectiveMember.id == claim.prospect_id,
            ProspectiveMember.organization_id == claim.organization_id,
        )
    )
    prospect_status = result.scalar_one_or_none()
    if prospect_status is None:
        raise _not_found()
    status_value = str(getattr(prospect_status, "value", prospect_status))
    if status_value not in links.OPEN_PROSPECT_STATUSES:
        raise _not_found()
    modules = await OrganizationService(db).get_enabled_modules(claim.organization_id)
    if "medical_screening" not in modules.enabled_modules:
        raise _not_found()
    return claim.organization_id


@router.get(
    "/{token}",
    response_model=ScreeningInfoPageResponse,
    dependencies=[Depends(_rate_limit)],
)
async def get_applicant_info_page(
    response: Response,
    token: str = InfoPageToken,
    db: AsyncSession = Depends(get_db),
) -> ScreeningInfoPageResponse:
    """
    The physicals information page, by an applicant's private link.

    No session: the link's signed token is the credential. 404 when the
    token is forged or expired, the applicant has left the pipeline, or the
    department does not run Medical Screening.
    """
    organization_id = await _organization_for(db, token)
    response.headers.update(_NO_STORE)
    return await ScreeningInfoPageService(db).build_applicant_response(organization_id)


@router.get(
    "/{token}/documents/{document_id}",
    dependencies=[Depends(_rate_limit)],
    response_class=Response,
)
async def download_applicant_form(
    token: str = InfoPageToken,
    document_id: str = Path(..., min_length=1, max_length=36),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """
    One form the applicant's page lists, by the same private link.

    404 for anything the page would not list: another folder, an archived
    document, one with no file, or a forms folder the department has
    restricted.
    """
    organization_id = await _organization_for(db, token)
    document = await ScreeningInfoPageService(db).applicant_document(
        organization_id, document_id
    )
    if document is None or not document.file_path:
        raise _not_found()
    # Confined to this department's own document storage, as the members'
    # download is (DOC-24): a stored path pointing elsewhere is not served.
    resolved = file_storage.resolve(
        document.file_path, organization_id, StorageArea.DOCUMENTS
    )
    if resolved is None or not await file_storage.exists(resolved):
        raise _not_found()
    served = await file_storage.file_response(
        resolved,
        filename=document.file_name or document.name,
        media_type=document.file_type or "application/octet-stream",
    )
    served.headers.update(_NO_STORE)
    return served
