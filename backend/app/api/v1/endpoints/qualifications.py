"""
Qualification Catalogue API Endpoints

What a member can be recorded as certified to do: the built-in qualifications
every department has, and the ones a department defined for itself.

GET    /qualifications                     - the catalogue
POST   /qualifications/department          - define one
PUT    /qualifications/department/{id}     - rename or re-describe one
DELETE /qualifications/department/{id}     - delete one nobody uses

A department's own qualification clears no seat by being defined. A seat the
department created lists it in Scheduling Settings -> Position Names, and a
built-in seat cannot.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, handle_service_errors, safe_error_detail
from app.models.user import User
from app.schemas.department_qualification import (
    BuiltInQualification,
    DepartmentQualification,
    DepartmentQualificationUpdate,
    DepartmentQualificationWrite,
    QualificationCatalogue,
)
from app.services.department_qualification_service import (
    DepartmentQualificationService,
    QualificationInUse,
)
from app.services.qualification_service import QUALIFICATIONS

router = APIRouter()


async def _catalogue(db: AsyncSession, organization_id: str) -> QualificationCatalogue:
    definitions = await DepartmentQualificationService(db).list_definitions(
        organization_id
    )
    return QualificationCatalogue(
        built_in=[
            BuiltInQualification(
                code=code, label=entry["label"], positions=list(entry["positions"])
            )
            for code, entry in QUALIFICATIONS.items()
        ],
        department=[DepartmentQualification(**d) for d in definitions],
    )


@router.get("", response_model=QualificationCatalogue)
async def get_qualification_catalogue(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("training.manage", "members.manage", "scheduling.manage")
    ),
):
    """
    The built-in qualifications and the ones this department defined.

    Read by the three screens that offer a qualification: a member's profile,
    the Position Names settings and the Training administration list.

    **Requires permission: training.manage, members.manage or
    scheduling.manage**
    """
    return await _catalogue(db, str(current_user.organization_id))


@router.post(
    "/department",
    response_model=QualificationCatalogue,
    status_code=status.HTTP_201_CREATED,
)
async def create_department_qualification(
    payload: DepartmentQualificationWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Define a qualification of the department's own.

    **Requires permission: training.manage**
    """
    organization_id = str(current_user.organization_id)
    async with handle_service_errors("Failed to add the qualification"):
        row = await DepartmentQualificationService(db).create(
            organization_id, payload.label, payload.description, str(current_user.id)
        )
        code, label = row.code, row.label
        await db.commit()

    await log_audit_event(
        db=db,
        event_type="department_qualification_created",
        event_category="training",
        severity="info",
        event_data={"qualification_code": code, "label": label},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _catalogue(db, organization_id)


@router.put("/department/{qualification_id}", response_model=QualificationCatalogue)
async def update_department_qualification(
    qualification_id: str,
    payload: DepartmentQualificationUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Rename or re-describe one of the department's qualifications.

    Members who hold it and seats that list it keep it: only the name changes.
    Leave `label` out to save the description without touching the name.

    **Requires permission: training.manage**
    """
    organization_id = str(current_user.organization_id)
    async with handle_service_errors("Failed to save the qualification"):
        row = ensure_found(
            await DepartmentQualificationService(db).update(
                organization_id, qualification_id, payload.label, payload.description
            ),
            "Qualification",
        )
        code, label = row.code, row.label
        await db.commit()

    await log_audit_event(
        db=db,
        event_type="department_qualification_updated",
        event_category="training",
        severity="info",
        event_data={"qualification_code": code, "label": label},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _catalogue(db, organization_id)


@router.delete("/department/{qualification_id}", response_model=QualificationCatalogue)
async def delete_department_qualification(
    qualification_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete one of the department's qualifications.

    Refused with 409 while a member has it on record or a seat lists it.

    **Requires permission: training.manage**
    """
    organization_id = str(current_user.organization_id)
    async with handle_service_errors("Failed to delete the qualification"):
        try:
            row = ensure_found(
                await DepartmentQualificationService(db).delete(
                    organization_id, qualification_id
                ),
                "Qualification",
            )
        except QualificationInUse as e:
            # Still a refusal of the request as sent, but one the caller can
            # act on: 409, with the reason, rather than the 400 a ValueError
            # becomes.
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
            )
        code, label = row.code, row.label
        await db.commit()

    await log_audit_event(
        db=db,
        event_type="department_qualification_deleted",
        event_category="training",
        severity="info",
        event_data={"qualification_code": code, "label": label},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _catalogue(db, organization_id)
