"""
Member Qualifications API Endpoints

What a member is certified to do (EMT, Paramedic, Driver/Operator, …), entered
directly rather than as a side effect of a training record:

GET    /users/{user_id}/qualifications                 - every one on record
PUT    /users/{user_id}/qualifications/{code}          - record or correct one
DELETE /users/{user_id}/qualifications/{code}          - remove or withdraw one
POST   /users/{user_id}/qualifications/{code}/restore  - bring a withdrawn one back
POST   /users/qualifications/import             - CSV bulk entry (dry run first)

Shift eligibility reads these rows as of the shift date, so every write here
changes who may be rostered for an EMT, medic, driver or firefighter seat.

Two permissions, by whose qualification it is (owner decision, 2026-12-11).
A built-in one is ``members.manage``'s to grant and remove, as it always was.
One the department defined for itself is also ``training.manage``'s: the
people who define a speciality are the people who say who has earned it.
Either permission reads the list.
"""

from typing import Annotated, List, Literal, Optional

from fastapi import (
    APIRouter,
    Body,
    Depends,
    File,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission, user_has_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, handle_service_errors
from app.models.user import User
from app.schemas.member_qualification import (
    MemberQualificationImportResponse,
    MemberQualificationRemoval,
    MemberQualificationResponse,
    MemberQualificationUpsert,
)
from app.services.qualification_import_service import (
    ImportPreviewChanged,
    QualificationImportService,
)
from app.services.qualification_service import (
    QUALIFICATIONS,
    QualificationService,
    QualificationSourceChanged,
    department_qualification_labels,
    qualification_label,
)
from app.services.upload_scanning import reject_if_malicious
from app.utils.org_timezone import resolve_org_today
from app.utils.upload_limits import read_upload_limited

router = APIRouter()

MAX_QUALIFICATION_CSV_BYTES = 2 * 1024 * 1024


async def _load_member(db: AsyncSession, user_id: str, organization_id: str) -> User:
    result = await db.execute(
        select(User).where(
            User.id == str(user_id),
            User.organization_id == str(organization_id),
            User.deleted_at.is_(None),
        )
    )
    member: User | None = result.scalar_one_or_none()
    return ensure_found(member, "Member")


#: Either reads a member's qualifications; which may write one depends on the
#: qualification (``_require_write``).
_READERS = ("members.manage", "training.manage")


async def _require_write(db: AsyncSession, current_user: User, code: str) -> None:
    """Refuse a write to a qualification this caller may not grant.

    ``members.manage`` writes any. ``training.manage`` alone writes only one
    this department defined -- so a built-in code, and a code nobody defined,
    are both refused for it, and it cannot clear a member for the driver's or
    officer's seat.
    """
    if user_has_permission(current_user, "members.manage"):
        return
    defined = await department_qualification_labels(
        db, str(current_user.organization_id), [code]
    )
    if code not in defined:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a member manager can change this qualification.",
        )


async def _list_response(
    db: AsyncSession, member: User
) -> List[MemberQualificationResponse]:
    service = QualificationService(db)
    rows = await service.list_for_member(str(member.id), str(member.organization_id))
    today = await resolve_org_today(db, str(member.organization_id))
    # in_force comes from the same predicate shift eligibility applies, so the
    # panel can never call a card current that the scheduler would refuse.
    in_force = set(
        QualificationService.codes_in_force(
            [window for r in rows for window in QualificationService.windows_of(r)],
            today,
        )
    )
    department_labels = await department_qualification_labels(
        db, str(member.organization_id), [r.qualification_code for r in rows]
    )
    withdrawers = {str(r.withdrawn_by) for r in rows if r.withdrawn_by}
    names: dict[str, str] = {}
    if withdrawers:
        found = await db.execute(
            select(User).where(
                User.id.in_(sorted(withdrawers)),
                User.organization_id == str(member.organization_id),
            )
        )
        names = {str(u.id): u.full_name for u in found.scalars().all()}
    return [
        MemberQualificationResponse(
            id=str(r.id),
            user_id=str(r.user_id),
            qualification_code=r.qualification_code,
            label=qualification_label(r.qualification_code, department_labels),
            positions=list(
                QUALIFICATIONS.get(r.qualification_code, {}).get("positions", [])
            ),
            department_defined=r.qualification_code in department_labels,
            granted_on=r.granted_on,
            expires_on=r.expires_on,
            notes=None if service.is_record_sourced(r) else r.notes,
            source="training_record" if service.is_record_sourced(r) else "manual",
            in_force=r.qualification_code in in_force,
            training_supported=bool(r.training_supported),
            training_granted_on=r.training_granted_on,
            training_expires_on=r.training_expires_on,
            withdrawn=r.withdrawn_at is not None,
            withdrawn_at=r.withdrawn_at,
            withdrawn_by_name=names.get(str(r.withdrawn_by)),
            withdrawn_reason=r.withdrawn_reason,
        )
        for r in rows
    ]


@router.get(
    "/{user_id}/qualifications", response_model=List[MemberQualificationResponse]
)
async def list_member_qualifications(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_READERS)),
):
    """
    Every qualification on a member's record, lapsed ones included.

    `in_force` says whether shift eligibility would count it today; `source`
    says whether it came from a completed training record or was entered
    directly; `department_defined` says whether it is one of the department's
    own.

    **Requires permission: members.manage or training.manage**
    """
    member = await _load_member(db, user_id, current_user.organization_id)
    return await _list_response(db, member)


@router.put(
    "/{user_id}/qualifications/{code}",
    response_model=List[MemberQualificationResponse],
)
async def upsert_member_qualification(
    user_id: str,
    code: str,
    payload: MemberQualificationUpsert,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_READERS)),
):
    """
    Record a qualification a member holds, or correct its dates.

    An entry made here is the officer's: voiding a training record for the
    same qualification later does not remove it.

    **Requires permission: members.manage, or training.manage for a
    qualification the department defined**
    """
    await _require_write(db, current_user, code)
    member = await _load_member(db, user_id, current_user.organization_id)
    async with handle_service_errors("Failed to save the qualification"):
        await QualificationService(db).grant_manual(
            user_id=str(member.id),
            organization_id=str(member.organization_id),
            qualification_code=code,
            granted_on=payload.granted_on,
            expires_on=payload.expires_on,
            notes=payload.notes,
        )
        await db.commit()

    await log_audit_event(
        db=db,
        event_type="member_qualification_saved",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(member.id),
            "qualification_code": code,
            "granted_on": (
                payload.granted_on.isoformat() if payload.granted_on else None
            ),
            "expires_on": (
                payload.expires_on.isoformat() if payload.expires_on else None
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _list_response(db, member)


@router.delete(
    "/{user_id}/qualifications/{code}",
    response_model=List[MemberQualificationResponse],
)
async def delete_member_qualification(
    user_id: str,
    code: str,
    source: Annotated[
        Optional[Literal["manual", "training_record"]],
        Query(
            description=(
                "The kind of card being removed, as the caller saw it. When "
                "given, a card that has since become the other kind is left "
                "alone and the request is refused with 409."
            ),
        ),
    ] = None,
    payload: Annotated[
        Optional[MemberQualificationRemoval],
        Body(
            description=(
                "Optional. ``reason``: why a card completed training earned "
                "is being withdrawn; kept on the withdrawn card."
            ),
        ),
    ] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_READERS)),
):
    """
    Remove a qualification from a member's record.

    An entry an officer made is deleted. A card completed training earned is
    withdrawn: it stays on the record, clears the member for nothing, and
    only an officer brings it back (restore, or entering it by hand) -- a
    later completion does not. A card already withdrawn answers 409.

    Removing an entry an officer made leaves the card standing where
    completed training still supports it. ``source`` keeps a repeated request
    from then removing that as well.

    **Requires permission: members.manage, or training.manage for a
    qualification the department defined**
    """
    await _require_write(db, current_user, code)
    member = await _load_member(db, user_id, current_user.organization_id)
    reason = payload.reason if payload is not None else None
    try:
        removed = await QualificationService(db).revoke(
            str(member.id),
            str(member.organization_id),
            code,
            expected_source=source,
            withdrawn_by=str(current_user.id),
            reason=reason,
        )
    except QualificationSourceChanged:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This qualification has changed since the page was loaded. "
                "Reload the member's qualifications and try again."
            ),
        )
    if not removed:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Qualification not found"
        )
    await db.commit()

    rows = await _list_response(db, member)
    withdrawn = any(r.qualification_code == code and r.withdrawn for r in rows)
    await log_audit_event(
        db=db,
        event_type=(
            "member_qualification_withdrawn"
            if withdrawn
            else "member_qualification_removed"
        ),
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(member.id),
            "qualification_code": code,
            **({"reason": reason} if withdrawn else {}),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return rows


@router.post(
    "/{user_id}/qualifications/{code}/restore",
    response_model=List[MemberQualificationResponse],
)
async def restore_member_qualification(
    user_id: str,
    code: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_READERS)),
):
    """
    Bring back a qualification an officer withdrew.

    It counts again on what the member's completed training supports now.
    Where no record supports it any longer, the withdrawn card is removed.
    A card that is not withdrawn is left as it is.

    **Requires permission: members.manage, or training.manage for a
    qualification the department defined**
    """
    await _require_write(db, current_user, code)
    member = await _load_member(db, user_id, current_user.organization_id)
    service = QualificationService(db)
    held = await service.list_for_member(str(member.id), str(member.organization_id))
    if not any(r.qualification_code == code for r in held):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Qualification not found"
        )
    await service.restore(str(member.id), str(member.organization_id), code)
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="member_qualification_restored",
        event_category="user_management",
        severity="info",
        event_data={"target_user_id": str(member.id), "qualification_code": code},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _list_response(db, member)


@router.post("/qualifications/import", response_model=MemberQualificationImportResponse)
async def import_member_qualifications(
    file: UploadFile = File(...),
    dry_run: bool = Query(
        True,
        description="Validate and report without writing; false writes the "
        "rows that passed",
    ),
    preview_token: Annotated[
        Optional[str],
        Query(
            pattern="^[0-9a-f]{64}$",
            description=(
                "The ``preview_token`` of the dry run being confirmed. When "
                "given, the import is refused with 409 if it would no longer "
                "write exactly what that dry run reported."
            ),
        ),
    ] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Import qualifications members already hold from a CSV file.

    Columns: `membership_number` or `email` (to find the member in this
    department), `qualification` (code or name), and optionally `granted_on`,
    `expires_on` (YYYY-MM-DD) and `notes`. Every row is validated and each
    failing row is reported by line number. A dry run (the default) writes
    nothing; `dry_run=false` writes the rows that passed.

    **Requires permission: members.manage**
    """
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted")
    try:
        contents = await read_upload_limited(file, MAX_QUALIFICATION_CSV_BYTES)
        # Parsed in memory and never stored, but a file entering the
        # platform all the same: scanned before it is read.
        await reject_if_malicious(
            db,
            contents,
            upload_kind="member_qualification_import",
            detected_mime=None,
            user=current_user,
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="CSV file exceeds the 2MB limit.",
        )
    try:
        text = contents.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=400, detail="Unable to decode file. Please use UTF-8."
        )

    async with handle_service_errors("Failed to import qualifications"):
        try:
            result = await QualificationImportService(db).import_csv(
                text,
                str(current_user.organization_id),
                dry_run=dry_run,
                preview_token=preview_token,
            )
            if not dry_run:
                await db.commit()
        except ImportPreviewChanged:
            # Translated inside the shared handler, which passes an HTTP
            # error through. Found in review: caught outside it, the handler
            # had already turned this into a 500. Nothing was committed.
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "The members' records changed since this file was checked, "
                    "so the import would no longer do what the preview showed. "
                    "Check the file again."
                ),
            )

    if not dry_run and result.imported:
        await log_audit_event(
            db=db,
            event_type="member_qualifications_imported",
            event_category="user_management",
            severity="info",
            event_data={
                "imported": result.imported,
                "rejected_rows": len(result.errors),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    labels = await department_qualification_labels(
        db,
        str(current_user.organization_id),
        [r.qualification_code for r in result.rows],
    )
    return MemberQualificationImportResponse(
        dry_run=dry_run,
        total_rows=result.total_rows,
        valid_rows=len(result.rows),
        imported=result.imported,
        preview_token=result.preview_token,
        rows=[
            {
                "row": r.row,
                "user_id": r.user_id,
                "member_name": r.member_name,
                "qualification_code": r.qualification_code,
                "label": qualification_label(r.qualification_code, labels),
                "granted_on": r.granted_on,
                "expires_on": r.expires_on,
                "action": r.action,
            }
            for r in result.rows
        ],
        errors=[{"row": e.row, "message": e.message} for e in result.errors],
    )
