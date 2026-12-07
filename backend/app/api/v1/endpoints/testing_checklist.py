"""
Testing Checklist API Endpoints

The shared page-testing run behind the in-app testing home (`/testing`).

Any signed-in member may record their own findings — that is the point: the
permission gates are tested by signing in as each position in turn and
confirming what each is refused. Reading *other* testers' findings is what
needs a grant, and it is the same one the navigation entry uses,
``settings.manage``, so the IT manager (whose ``*`` matches everything) sees
every check in one place while an ordinary tester sees their own run.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_active_user, user_has_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.testing_checklist import (
    TestingChecklistResponse,
    TestingCheckResponse,
    TestingCheckUpsert,
    TestingRunCreate,
    TestingRunResponse,
)
from app.services.testing_checklist_service import TestingChecklistService

router = APIRouter()

# The grant that opens every tester's marks. Mirrors the gate on the
# navigation entry for /testing (SideNavigation/TopNavigation).
SEE_ALL_TESTERS_PERMISSION = "settings.manage"


def _can_see_all_testers(user: User) -> bool:
    return user_has_permission(user, SEE_ALL_TESTERS_PERMISSION)


def _serialize_run(run, names: dict[str, str], is_current: bool) -> TestingRunResponse:
    return TestingRunResponse(
        id=run.id,
        sequence=run.sequence,
        label=run.label,
        build_id=run.build_id,
        started_at=run.started_at,
        started_by_id=run.started_by_id,
        started_by_name=names.get(run.started_by_id or ""),
        is_current=is_current,
    )


def _serialize(entry, names: dict[str, str], viewer_id: str) -> TestingCheckResponse:
    return TestingCheckResponse(
        id=entry.id,
        route_path=entry.route_path,
        status=entry.status,
        note=entry.note,
        params=entry.params or None,
        checked_at=entry.checked_at,
        user_id=entry.user_id,
        # A mark whose author was hard-deleted has user_id NULL. It is nobody's
        # mark rather than everybody's: without the None test a viewer_id that
        # was itself somehow None would claim them all.
        user_name=names.get(entry.user_id) if entry.user_id else None,
        tested_as=entry.tested_as or None,
        build_id=entry.build_id,
        expected_access=entry.expected_access,
        is_mine=entry.user_id is not None and entry.user_id == viewer_id,
    )


@router.get("", response_model=TestingChecklistResponse)
@router.get("/", response_model=TestingChecklistResponse)
async def list_checklist(
    include_all_testers: bool = Query(
        False,
        description="Include every tester's marks (requires settings.manage)",
    ),
    run_id: str | None = Query(
        None, description="Read an earlier run instead of the current one"
    ),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """The caller's run, or the whole department's, in one pass of the checklist."""
    if include_all_testers and not _can_see_all_testers(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Reading other testers' results requires settings.manage",
        )

    service = TestingChecklistService(db)
    organization_id = current_user.organization_id

    runs = await service.list_runs(organization_id)
    current = runs[0] if runs else None
    if run_id is not None:
        # Resolved through the org-scoped fetch rather than trusted from the
        # query string: a run id names another department's run just as easily
        # as this one's (pitfall #14a/b).
        selected = await service.get_run(organization_id, run_id)
        if selected is None:
            raise HTTPException(status_code=404, detail="No such testing run")
    else:
        selected = current

    entries = (
        []
        if selected is None
        else await service.list_entries(
            organization_id,
            str(current_user.id),
            include_all_testers=include_all_testers,
            run_id=selected.id,
        )
    )

    names = await service.resolve_tester_names(organization_id, entries)
    starter_ids = {run.started_by_id for run in runs if run.started_by_id}
    missing = starter_ids - set(names)
    if missing:
        names = {
            **names,
            **await service.resolve_user_names(organization_id, missing),
        }

    return TestingChecklistResponse(
        entries=[_serialize(entry, names, str(current_user.id)) for entry in entries],
        run=(
            None
            if selected is None
            else _serialize_run(
                selected,
                names,
                is_current=current is not None and selected.id == current.id,
            )
        ),
        runs=[
            _serialize_run(
                run, names, is_current=current is not None and run.id == current.id
            )
            for run in runs
        ],
        includes_all_testers=include_all_testers,
        tester_count=len({entry.user_id for entry in entries}),
    )


@router.post("/runs", response_model=TestingRunResponse, status_code=201)
async def start_run(
    payload: TestingRunCreate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Open a new run, retiring the current one.

    Gated on ``settings.manage``: starting a run clears everyone's board back
    to nothing, so it is not a member's decision. The previous run keeps every
    mark and stays readable from the history picker.
    """
    if not _can_see_all_testers(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Starting a testing run requires settings.manage",
        )

    service = TestingChecklistService(db)
    try:
        run = await service.start_run(
            current_user.organization_id,
            payload.label,
            started_by=current_user,
            build_id=payload.build_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    await log_audit_event(
        db=db,
        event_type="testing_run_started",
        event_category="administration",
        severity="info",
        event_data={"run_id": run.id, "label": run.label},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()

    names = await service.resolve_user_names(
        current_user.organization_id,
        {run.started_by_id} if run.started_by_id else set(),
    )
    return _serialize_run(run, names, is_current=True)


@router.put("/entries", response_model=TestingCheckResponse)
async def upsert_entry(
    payload: TestingCheckUpsert,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Record what the caller found on one page.

    Always writes the caller's own row: the route path is the only thing the
    client chooses, so no tester can overwrite another's observation.
    """
    organization_id = current_user.organization_id
    viewer_id = str(current_user.id)
    service = TestingChecklistService(db)
    try:
        entry = await service.upsert_entry(organization_id, current_user, payload)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    names = await service.resolve_tester_names(organization_id, [entry])
    return _serialize(entry, names, viewer_id)


@router.delete("")
@router.delete("/")
async def clear_checklist(
    scope: str = Query("mine", pattern="^(mine|all)$"),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Clear the caller's run, or — with the grant — the department's.

    Clearing everyone's is destructive and not undoable, so it is audited:
    somebody else's evidence has just been deleted, and the log is the only
    thing that says by whom.
    """
    clear_everyone = scope == "all"
    if clear_everyone and not _can_see_all_testers(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Clearing other testers' results requires settings.manage",
        )

    service = TestingChecklistService(db)
    current = await service.current_run(current_user.organization_id)
    deleted = (
        0
        if current is None
        else await service.clear_run(
            current_user.organization_id,
            None if clear_everyone else str(current_user.id),
            run_id=current.id,
        )
    )

    if clear_everyone:
        await log_audit_event(
            db=db,
            event_type="testing_checklist_cleared",
            event_category="administration",
            severity="warning",
            event_data={"scope": "all", "deleted": deleted},
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await db.commit()

    return {"deleted": deleted}
