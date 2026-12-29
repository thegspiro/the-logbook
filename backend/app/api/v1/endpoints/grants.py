"""
Grants & Fundraising API Endpoints

Endpoints for grant opportunity management, grant applications, budget tracking,
expenditures, compliance tasks, fundraising campaigns, donors, donations,
pledges, fundraising events, and reporting.
"""

from datetime import date
from typing import Optional, Sequence
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, safe_error_detail
from app.models.grant import GrantExpenditure
from app.models.user import User
from app.schemas.grant import (
    CampaignCreate,
    CampaignPublicNameDecision,
    CampaignPublicNameResponse,
    CampaignPublicNamesDecided,
    CampaignPublicNamesDecision,
    CampaignPublicNamesWaiting,
    CampaignResponse,
    CampaignUpdate,
    DonationCreate,
    DonationResponse,
    DonationUpdate,
    DonorCreate,
    DonorResponse,
    DonorUpdate,
    FundraisingEventCreate,
    FundraisingEventResponse,
    FundraisingEventUpdate,
    FundraisingReportResponse,
    GrantApplicationCreate,
    GrantApplicationListResponse,
    GrantApplicationResponse,
    GrantApplicationUpdate,
    GrantBudgetItemCreate,
    GrantBudgetItemResponse,
    GrantBudgetItemUpdate,
    GrantComplianceTaskCreate,
    GrantComplianceTaskResponse,
    GrantComplianceTaskUpdate,
    GrantExpenditureCreate,
    GrantExpenditureResponse,
    GrantExpenditureUpdate,
    GrantNoteCreate,
    GrantNoteResponse,
    GrantOpportunityCreate,
    GrantOpportunityResponse,
    GrantOpportunityUpdate,
    GrantReportResponse,
    GrantsDashboardResponse,
    PledgeCreate,
    PledgeResponse,
    PledgeUpdate,
)
from app.services.campaign_public_names import (
    decide_name,
    decide_names,
    list_names,
    waiting_names,
)
from app.services.donor_privacy import (
    MANAGE_PERMISSION,
    present_donation,
    present_donor,
    present_pledges,
)
from app.services.fundraising_service import FundraisingService
from app.services.grant_charges import (
    FinanceExpenditureReadOnlyError,
    GrantLineChargedError,
    finance_document_refs,
)
from app.services.grant_service import GrantService

router = APIRouter()


# ============================================
# Grant Opportunity Endpoints
# ============================================


@router.get("", response_model=list[GrantOpportunityResponse])
async def list_opportunities(
    category: Optional[str] = Query(None, description="Filter by grant category"),
    active_only: bool = Query(True, description="Only return active opportunities"),
    search: Optional[str] = Query(
        None, description="Search by name, agency, or description"
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List grant opportunities

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        return await service.list_opportunities(
            organization_id=str(current_user.organization_id),
            category=category,
            active_only=active_only,
            search=search,
            skip=pagination.skip,
            limit=pagination.limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing grant opportunities: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "",
    response_model=GrantOpportunityResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_opportunity(
    data: GrantOpportunityCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new grant opportunity

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        opportunity = await service.create_opportunity(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
        )
        return opportunity
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating grant opportunity: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Grant Application Endpoints
# ============================================


@router.get("/applications", response_model=list[GrantApplicationListResponse])
async def list_applications(
    response: Response,
    status_filter: Optional[str] = Query(
        None, alias="status", description="Filter by application status"
    ),
    priority: Optional[str] = Query(None, description="Filter by priority"),
    assigned_to: Optional[UUID] = Query(None, description="Filter by assigned user"),
    status_group: Optional[str] = Query(
        None,
        description=(
            "Filter by a named set of statuses the dashboard counts: "
            "active, pending or funded"
        ),
    ),
    search: Optional[str] = Query(
        None, max_length=200, description="Match program name or agency"
    ),
    sort: Optional[str] = Query(
        None, description="Field to sort by (camelCase); newest first when omitted"
    ),
    order: str = Query("asc", pattern="^(asc|desc)$"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List grant applications, a page at a time.

    ``X-Total-Count`` carries the number of applications matching the filters,
    so the applications page can page through all of them rather than
    truncating at one fetch (GF-33).

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        organization_id = str(current_user.organization_id)
        filters: dict[str, Optional[str]] = {
            "status": status_filter,
            "status_group": status_group,
            "priority": priority,
            "assigned_to": str(assigned_to) if assigned_to else None,
            "search": search,
        }
        total = await service.count_applications(organization_id, **filters)
        response.headers["X-Total-Count"] = str(total)
        return await service.list_applications(
            organization_id,
            **filters,
            sort=sort,
            order=order,
            skip=pagination.skip,
            limit=pagination.limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing grant applications: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/applications",
    response_model=GrantApplicationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_application(
    data: GrantApplicationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new grant application

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        created = await service.create_application(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
        )
        # Reload with relationships for response serialization
        application = ensure_found(
            await service.get_application(
                application_id=created.id,
                organization_id=str(current_user.organization_id),
            ),
            "Grant application",
        )
        payload = GrantApplicationResponse.model_validate(application)
        payload.grant_notes = await _notes_with_authors(
            db, application.grant_notes, str(current_user.organization_id)
        )
        return payload
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating grant application: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


async def _notes_with_authors(
    db: AsyncSession, notes, organization_id: str
) -> list[GrantNoteResponse]:
    """Serialize notes with their author's name resolved.

    A note carries only `created_by`. Rendering that is what put a raw UUID
    beside every entry in the activity log, and the log reads the application
    detail response as well as this collection, so both go through here. One
    query for the whole page, not one per note.

    Org-scoped defense in depth: `author_ids` only ever come from notes
    already resolved through an org-scoped application/list query, so this
    is not currently reachable cross-tenant, but the lookup follows the same
    convention as every other by-id query in this file.
    """
    author_ids = {str(n.created_by) for n in notes if n.created_by}
    names: dict[str, str] = {}
    if author_ids:
        result = await db.execute(
            select(User).where(
                User.id.in_(author_ids),
                User.organization_id == organization_id,
            )
        )
        names = {
            str(user.id): user.display_name or user.username
            for user in result.scalars().all()
        }
    responses = []
    for note in notes:
        payload = GrantNoteResponse.model_validate(note)
        payload.created_by_name = names.get(str(note.created_by))
        responses.append(payload)
    return responses


@router.get("/applications/{application_id}", response_model=GrantApplicationResponse)
async def get_application(
    application_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get a single grant application with budget_items, expenditures,
    compliance_tasks, and notes

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        application = await service.get_application(
            application_id=str(application_id),
            organization_id=str(current_user.organization_id),
        )
        if not application:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Grant application not found",
            )
        payload = GrantApplicationResponse.model_validate(application)
        payload.grant_notes = await _notes_with_authors(
            db, application.grant_notes, str(current_user.organization_id)
        )
        payload.expenditures = await _expenditure_responses(
            db, str(current_user.organization_id), application.expenditures
        )
        return payload
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting grant application: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/applications/{application_id}", response_model=GrantApplicationResponse)
async def update_application(
    application_id: UUID,
    data: GrantApplicationUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a grant application

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        application = await service.update_application(
            application_id=str(application_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
        )
        if not application:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Grant application not found",
            )
        # Reload with fresh relationships (status changes may add notes/tasks)
        reloaded = ensure_found(
            await service.get_application(
                application_id=str(application_id),
                organization_id=str(current_user.organization_id),
            ),
            "Grant application",
        )
        payload = GrantApplicationResponse.model_validate(reloaded)
        payload.grant_notes = await _notes_with_authors(
            db, reloaded.grant_notes, str(current_user.organization_id)
        )
        payload.expenditures = await _expenditure_responses(
            db, str(current_user.organization_id), reloaded.expenditures
        )
        return payload
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating grant application: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Grant Budget Item Endpoints
# ============================================


@router.get(
    "/applications/{app_id}/budget-items",
    response_model=list[GrantBudgetItemResponse],
)
async def list_budget_items(
    app_id: UUID,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List budget items for a grant application

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        return await service.list_budget_items(
            application_id=str(app_id),
            organization_id=str(current_user.organization_id),
            skip=pagination.skip,
            limit=pagination.limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing budget items: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/applications/{app_id}/budget-items",
    response_model=GrantBudgetItemResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_budget_item(
    app_id: UUID,
    data: GrantBudgetItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a budget item for a grant application

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        item_data = data.model_dump(exclude_unset=True)
        item = await service.create_budget_item(
            application_id=str(app_id),
            organization_id=str(current_user.organization_id),
            data=item_data,
            by=current_user,
        )
        return item
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating budget item: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/budget-items/{item_id}", response_model=GrantBudgetItemResponse)
async def update_budget_item(
    item_id: UUID,
    data: GrantBudgetItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a grant budget item

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        item = await service.update_budget_item(
            item_id=str(item_id),
            data=data.model_dump(exclude_unset=True),
            organization_id=str(current_user.organization_id),
            by=current_user,
        )
        if not item:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Budget item not found",
            )
        return item
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating budget item: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.delete("/budget-items/{item_id}", status_code=status.HTTP_200_OK)
async def delete_budget_item(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Delete a grant budget item

    **Authentication required**
    **Requires permission: fundraising.manage**

    A line that Finance documents are charged to is refused with a 409.
    """
    try:
        service = GrantService(db)
        deleted = await service.delete_budget_item(
            item_id=str(item_id),
            organization_id=str(current_user.organization_id),
            by=current_user,
        )
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Budget item not found",
            )
        return {"detail": "Budget item deleted"}
    except HTTPException:
        raise
    except GrantLineChargedError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except Exception as e:
        logger.error(f"Error deleting budget item: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Grant Expenditure Endpoints
# ============================================


async def _expenditure_responses(
    db: AsyncSession, organization_id: str, rows: Sequence[GrantExpenditure]
) -> list[GrantExpenditureResponse]:
    """Responses with each Finance row's document number and id, in one batch."""
    refs = await finance_document_refs(db, organization_id, rows)
    responses = []
    for row in rows:
        response = GrantExpenditureResponse.model_validate(row)
        ref = refs.get(row.id)
        if ref:
            response = response.model_copy(
                update={
                    "finance_document_number": ref.number,
                    "finance_document_id": ref.id,
                }
            )
        responses.append(response)
    return responses


@router.get(
    "/applications/{app_id}/expenditures",
    response_model=list[GrantExpenditureResponse],
)
async def list_expenditures(
    app_id: UUID,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List expenditures for a grant application

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        rows = await service.list_expenditures(
            application_id=str(app_id),
            organization_id=str(current_user.organization_id),
            skip=pagination.skip,
            limit=pagination.limit,
        )
        return await _expenditure_responses(db, str(current_user.organization_id), rows)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing expenditures: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/applications/{app_id}/expenditures",
    response_model=GrantExpenditureResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_expenditure(
    app_id: UUID,
    data: GrantExpenditureCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """
    Create an expenditure for a grant application

    **Authentication required**
    **Requires permission: finance.manage** (grant spending is booked through
    Finance; a purchase request, check request or expense report charged to a
    grant line records its own read-only row)
    """
    try:
        service = GrantService(db)
        exp_data = data.model_dump(exclude_unset=True)
        expenditure = await service.create_expenditure(
            application_id=str(app_id),
            organization_id=str(current_user.organization_id),
            data=exp_data,
            user_id=str(current_user.id),
            by=current_user,
        )
        # GF-7: recorded either way; an overspend comes back as a warning.
        warnings = await service.spending_warnings(
            str(app_id),
            str(current_user.organization_id),
            user_id=str(current_user.id),
            budget_item_id=expenditure.budget_item_id,
        )
        (response,) = await _expenditure_responses(
            db, str(current_user.organization_id), [expenditure]
        )
        return response.model_copy(update={"warnings": warnings})
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating expenditure: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/expenditures/{expenditure_id}", response_model=GrantExpenditureResponse)
async def update_expenditure(
    expenditure_id: UUID,
    data: GrantExpenditureUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """
    Update a grant expenditure

    **Authentication required**
    **Requires permission: finance.manage** (grant spending is booked through
    Finance; a purchase request, check request or expense report charged to a
    grant line records its own read-only row)
    """
    try:
        service = GrantService(db)
        expenditure = await service.update_expenditure(
            expenditure_id=str(expenditure_id),
            data=data.model_dump(exclude_unset=True),
            organization_id=str(current_user.organization_id),
            by=current_user,
        )
        if not expenditure:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Expenditure not found",
            )
        # GF-7: recorded either way; an overspend comes back as a warning.
        warnings = await service.spending_warnings(
            str(expenditure.application_id),
            str(current_user.organization_id),
            user_id=str(current_user.id),
            budget_item_id=expenditure.budget_item_id,
        )
        (response,) = await _expenditure_responses(
            db, str(current_user.organization_id), [expenditure]
        )
        return response.model_copy(update={"warnings": warnings})
    except HTTPException:
        raise
    except FinanceExpenditureReadOnlyError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating expenditure: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.delete("/expenditures/{expenditure_id}", status_code=status.HTTP_200_OK)
async def delete_expenditure(
    expenditure_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("finance.manage")),
):
    """
    Delete a grant expenditure

    **Authentication required**
    **Requires permission: finance.manage** (grant spending is booked through
    Finance; a purchase request, check request or expense report charged to a
    grant line records its own read-only row)
    """
    try:
        service = GrantService(db)
        deleted = await service.delete_expenditure(
            expenditure_id=str(expenditure_id),
            organization_id=str(current_user.organization_id),
            by=current_user,
        )
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Expenditure not found",
            )
        return {"detail": "Expenditure deleted"}
    except HTTPException:
        raise
    except FinanceExpenditureReadOnlyError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except Exception as e:
        logger.error(f"Error deleting expenditure: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Grant Compliance Task Endpoints
# ============================================


@router.get("/compliance-tasks", response_model=list[GrantComplianceTaskResponse])
async def list_compliance_tasks(
    application_id: Optional[UUID] = Query(None, description="Filter by application"),
    status_filter: Optional[str] = Query(
        None, alias="status", description="Filter by task status"
    ),
    due_before: Optional[date] = Query(
        None, description="Filter tasks due before this date"
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List all compliance tasks across grant applications

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        return await service.list_compliance_tasks(
            organization_id=str(current_user.organization_id),
            application_id=str(application_id) if application_id else None,
            status=status_filter,
            due_before=due_before,
            skip=pagination.skip,
            limit=pagination.limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing compliance tasks: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/applications/{app_id}/compliance-tasks",
    response_model=GrantComplianceTaskResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_compliance_task(
    app_id: UUID,
    data: GrantComplianceTaskCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a compliance task for a grant application

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        task_data = data.model_dump(exclude_unset=True)
        task = await service.create_compliance_task(
            application_id=str(app_id),
            organization_id=str(current_user.organization_id),
            data=task_data,
            user_id=str(current_user.id),
        )
        return task
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating compliance task: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/compliance-tasks/{task_id}", response_model=GrantComplianceTaskResponse)
async def update_compliance_task(
    task_id: UUID,
    data: GrantComplianceTaskUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a compliance task (including marking complete)

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        task = await service.update_compliance_task(
            task_id=str(task_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
        )
        if not task:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Compliance task not found",
            )
        return task
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating compliance task: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.delete("/compliance-tasks/{task_id}", status_code=status.HTTP_200_OK)
async def delete_compliance_task(
    task_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Delete a compliance task

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        deleted = await service.delete_compliance_task(
            task_id=str(task_id),
            organization_id=str(current_user.organization_id),
        )
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Compliance task not found",
            )
        return {"detail": "Compliance task deleted"}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting compliance task: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Grant Note Endpoints
# ============================================


@router.get(
    "/applications/{app_id}/notes",
    response_model=list[GrantNoteResponse],
)
async def list_notes(
    app_id: UUID,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List notes for a grant application

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        page = await service.list_notes(
            application_id=str(app_id),
            organization_id=str(current_user.organization_id),
            skip=pagination.skip,
            limit=pagination.limit,
        )
        return await _notes_with_authors(db, page, str(current_user.organization_id))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing grant notes: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/applications/{app_id}/notes",
    response_model=GrantNoteResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_note(
    app_id: UUID,
    data: GrantNoteCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a note for a grant application

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        note_data = data.model_dump(exclude_unset=True)
        note = await service.create_note(
            application_id=str(app_id),
            data=note_data,
            user_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
        )
        (response,) = await _notes_with_authors(
            db, [note], str(current_user.organization_id)
        )
        return response
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating grant note: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Fundraising Campaign Endpoints
# ============================================


@router.get("/campaigns", response_model=list[CampaignResponse])
async def list_campaigns(
    status_filter: Optional[str] = Query(
        None, alias="status", description="Filter by campaign status"
    ),
    campaign_type: Optional[str] = Query(None, description="Filter by campaign type"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List fundraising campaigns

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        return await service.list_campaigns(
            organization_id=str(current_user.organization_id),
            status=status_filter,
            campaign_type=campaign_type,
            skip=pagination.skip,
            limit=pagination.limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing campaigns: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/campaigns",
    response_model=CampaignResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_campaign(
    data: CampaignCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new fundraising campaign

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        campaign = await service.create_campaign(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
        )
        return campaign
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating campaign: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.get("/campaigns/{campaign_id}", response_model=CampaignResponse)
async def get_campaign(
    campaign_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get a single fundraising campaign

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        campaign = await service.get_campaign(
            campaign_id=str(campaign_id),
            organization_id=str(current_user.organization_id),
        )
        if not campaign:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Campaign not found",
            )
        return campaign
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting campaign: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/campaigns/{campaign_id}", response_model=CampaignResponse)
async def update_campaign(
    campaign_id: UUID,
    data: CampaignUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a fundraising campaign

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        campaign = await service.update_campaign(
            campaign_id=str(campaign_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
        )
        if not campaign:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Campaign not found",
            )
        return campaign
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating campaign: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.delete("/campaigns/{campaign_id}", status_code=status.HTTP_200_OK)
async def delete_campaign(
    campaign_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Remove a fundraising campaign nothing refers to (sets active=False)

    Refused with a 400 while any donation, pledge, event, Zeffy link, grant
    application or Finance record points at it.

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        deleted = await service.delete_campaign(
            campaign_id=str(campaign_id),
            organization_id=str(current_user.organization_id),
        )
        if not deleted:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Campaign not found",
            )
        return {"detail": "Campaign deleted"}
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        logger.error(f"Error deleting campaign: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Donor Endpoints
# ============================================


@router.get(
    "/public-names/waiting",
    response_model=list[CampaignPublicNamesWaiting],
)
async def list_public_names_waiting(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    How many donor names are waiting for review, for each Active campaign
    that is marked for the public website and set to show names. A campaign with
    none waiting is left out. Counts only: no name is returned.

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    waiting = await waiting_names(db, str(current_user.organization_id))
    return [
        {"campaign_id": entry["campaign_id"], "waiting": len(entry["gifts"])}
        for entry in waiting
    ]


@router.get(
    "/campaigns/{campaign_id}/public-names",
    response_model=list[CampaignPublicNameResponse],
)
async def list_campaign_public_names(
    campaign_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    The donor names a campaign offers for the public website, with where
    each one's review stands. Names still to decide come first. A gift
    marked anonymous is never listed.

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    organization_id = str(current_user.organization_id)
    campaign = await FundraisingService(db).get_campaign(
        campaign_id=str(campaign_id), organization_id=organization_id
    )
    if not campaign:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found"
        )
    return await list_names(db, organization_id, str(campaign.id))


@router.put(
    "/campaigns/{campaign_id}/public-names/{donation_id}",
    response_model=CampaignPublicNameResponse,
)
async def decide_campaign_public_name(
    campaign_id: UUID,
    donation_id: UUID,
    data: CampaignPublicNameDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Approve or decline one gift's name for the public website. The name sent
    must be the name as it reads now; a name that changed since the list was
    loaded is refused with 409.

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    organization_id = str(current_user.organization_id)
    campaign = await FundraisingService(db).get_campaign(
        campaign_id=str(campaign_id), organization_id=organization_id
    )
    if not campaign:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found"
        )
    try:
        decided = await decide_name(
            db,
            organization_id,
            str(campaign.id),
            str(donation_id),
            data.name,
            data.decision,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    if decided is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This gift has no name to review",
        )
    # The id, not the name: the log needs to say whose decision on which
    # gift, and a declined name is exactly the text not worth keeping.
    await log_audit_event(
        db=db,
        event_type="campaign_public_name_decided",
        event_category="fundraising",
        severity="info",
        event_data={
            "campaign_id": str(campaign.id),
            "donation_id": str(donation_id),
            "decision": data.decision,
        },
        user_id=str(current_user.id),
    )
    return decided


@router.post(
    "/campaigns/{campaign_id}/public-names/decisions",
    response_model=CampaignPublicNamesDecided,
)
async def decide_campaign_public_names(
    campaign_id: UUID,
    data: CampaignPublicNamesDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Approve or decline several gifts' names for the public website at once.
    Each is sent with the name the reviewer was shown. A gift whose name has
    changed since, or that no longer offers a name, is left as it was and
    returned under `skipped`; the others are decided.

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    organization_id = str(current_user.organization_id)
    campaign = await FundraisingService(db).get_campaign(
        campaign_id=str(campaign_id), organization_id=organization_id
    )
    if not campaign:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Campaign not found"
        )
    decided, skipped = await decide_names(
        db,
        organization_id,
        str(campaign.id),
        {str(entry.donation_id): entry.name for entry in data.names},
        data.decision,
    )
    if decided:
        # Ids, not names, as for a single decision.
        await log_audit_event(
            db=db,
            event_type="campaign_public_names_decided",
            event_category="fundraising",
            severity="info",
            event_data={
                "campaign_id": str(campaign.id),
                "donation_ids": [str(row["donation_id"]) for row in decided],
                "decision": data.decision,
            },
            user_id=str(current_user.id),
        )
    return {"decided": decided, "skipped": skipped}


@router.get("/donors", response_model=list[DonorResponse])
async def list_donors(
    search: Optional[str] = Query(
        None, description="Search by name, email, or company"
    ),
    donor_type: Optional[str] = Query(None, description="Filter by donor type"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List donors

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        # GF-8: a view-only caller sees an anonymous donor without identity,
        # and cannot find one by searching for the name it hides either.
        can_see_identity = user_has_permission(current_user, MANAGE_PERMISSION)
        donors = await service.list_donors(
            organization_id=str(current_user.organization_id),
            donor_type=donor_type,
            search=search,
            skip=pagination.skip,
            limit=pagination.limit,
            search_anonymous=can_see_identity,
            search_contact=can_see_identity,
        )
        return [present_donor(d, can_see_identity) for d in donors]
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing donors: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/donors",
    response_model=DonorResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_donor(
    data: DonorCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new donor

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        donor = await service.create_donor(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
        )
        return donor
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating donor: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.get("/donors/{donor_id}", response_model=DonorResponse)
async def get_donor(
    donor_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get a single donor

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        donor = await service.get_donor(
            donor_id=str(donor_id),
            organization_id=str(current_user.organization_id),
        )
        if not donor:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Donor not found",
            )
        return present_donor(
            donor, user_has_permission(current_user, MANAGE_PERMISSION)
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting donor: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/donors/{donor_id}", response_model=DonorResponse)
async def update_donor(
    donor_id: UUID,
    data: DonorUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a donor

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        donor = await service.update_donor(
            donor_id=str(donor_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
        )
        if not donor:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Donor not found",
            )
        return donor
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating donor: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Donation Endpoints
# ============================================


@router.get("/donations", response_model=list[DonationResponse])
async def list_donations(
    campaign_id: Optional[UUID] = Query(None, description="Filter by campaign"),
    donor_id: Optional[UUID] = Query(None, description="Filter by donor"),
    start_date: Optional[date] = Query(
        None, description="Filter donations from this date"
    ),
    end_date: Optional[date] = Query(
        None, description="Filter donations until this date"
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List donations

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        donations = await service.list_donations(
            organization_id=str(current_user.organization_id),
            campaign_id=str(campaign_id) if campaign_id else None,
            donor_id=str(donor_id) if donor_id else None,
            start_date=start_date,
            end_date=end_date,
            skip=pagination.skip,
            limit=pagination.limit,
        )
        # GF-8: an anonymous gift's donor is hidden from view-only callers.
        can_see_identity = user_has_permission(current_user, MANAGE_PERMISSION)
        return [present_donation(d, can_see_identity) for d in donations]
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing donations: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.get("/donations/{donation_id}", response_model=DonationResponse)
async def get_donation(
    donation_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get one donation, for the edit page (W69)

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    service = FundraisingService(db)
    donation = await service.get_donation(
        str(donation_id), str(current_user.organization_id)
    )
    if not donation:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Donation not found",
        )
    # GF-8: presented as the list presents it, so an anonymous gift's donor
    # stays hidden from a view-only caller who asks for the one row.
    can_see_identity = user_has_permission(current_user, MANAGE_PERMISSION)
    return present_donation(donation, can_see_identity)


@router.post(
    "/donations",
    response_model=DonationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_donation(
    data: DonationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new donation

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        donation = await service.create_donation(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
            by=current_user,
        )
        return donation
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating donation: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/donations/{donation_id}", response_model=DonationResponse)
async def update_donation(
    donation_id: UUID,
    data: DonationUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a donation

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        donation = await service.update_donation(
            donation_id=str(donation_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            by=current_user,
        )
        if not donation:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Donation not found",
            )
        return donation
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating donation: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Pledge Endpoints
# ============================================


@router.get("/pledges", response_model=list[PledgeResponse])
async def list_pledges(
    status_filter: Optional[str] = Query(
        None, alias="status", description="Filter by pledge status"
    ),
    campaign_id: Optional[UUID] = Query(None, description="Filter by campaign"),
    donor_id: Optional[UUID] = Query(None, description="Filter by donor"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List pledges

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        pledges = await service.list_pledges(
            organization_id=str(current_user.organization_id),
            status=status_filter,
            campaign_id=str(campaign_id) if campaign_id else None,
            donor_id=str(donor_id) if donor_id else None,
            skip=pagination.skip,
            limit=pagination.limit,
        )
        # GF2-35: a pledge an anonymous gift pays toward names its donor.
        return await present_pledges(
            db,
            str(current_user.organization_id),
            pledges,
            user_has_permission(current_user, MANAGE_PERMISSION),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing pledges: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/pledges",
    response_model=PledgeResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_pledge(
    data: PledgeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new pledge

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        pledge = await service.create_pledge(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
            by=current_user,
        )
        return pledge
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating pledge: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/pledges/{pledge_id}", response_model=PledgeResponse)
async def update_pledge(
    pledge_id: UUID,
    data: PledgeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a pledge

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        pledge = await service.update_pledge(
            pledge_id=str(pledge_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            by=current_user,
        )
        if not pledge:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pledge not found",
            )
        return pledge
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating pledge: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Fundraising Event Endpoints
# ============================================


@router.get("/fundraising-events", response_model=list[FundraisingEventResponse])
async def list_fundraising_events(
    campaign_id: Optional[UUID] = Query(None, description="Filter by campaign"),
    status_filter: Optional[str] = Query(
        None, alias="status", description="Filter by event status"
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    List fundraising events

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        return await service.list_fundraising_events(
            organization_id=str(current_user.organization_id),
            campaign_id=str(campaign_id) if campaign_id else None,
            status=status_filter,
            skip=pagination.skip,
            limit=pagination.limit,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error listing fundraising events: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.post(
    "/fundraising-events",
    response_model=FundraisingEventResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_fundraising_event(
    data: FundraisingEventCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Create a new fundraising event

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        event = await service.create_fundraising_event(
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            user_id=str(current_user.id),
        )
        return event
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error creating fundraising event: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put(
    "/fundraising-events/{event_id}",
    response_model=FundraisingEventResponse,
)
async def update_fundraising_event(
    event_id: UUID,
    data: FundraisingEventUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a fundraising event

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = FundraisingService(db)
        event = await service.update_fundraising_event(
            event_id=str(event_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
            by=current_user,
        )
        if not event:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Fundraising event not found",
            )
        return event
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating fundraising event: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Dashboard & Report Endpoints
# ============================================


@router.get("/dashboard", response_model=GrantsDashboardResponse)
async def get_dashboard(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get combined grants and fundraising dashboard

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        org_id = str(current_user.organization_id)
        grant_service = GrantService(db)
        fundraising_service = FundraisingService(db)

        grant_data = await grant_service.get_dashboard_data(org_id)
        fundraising_data = await fundraising_service.get_dashboard_data(org_id)

        return GrantsDashboardResponse(
            total_raised_ytd=fundraising_data.get("total_raised_ytd", 0),
            total_raised_12mo=fundraising_data.get("total_raised_12mo", 0),
            active_campaigns_count=fundraising_data.get("active_campaigns_count", 0),
            active_campaigns=fundraising_data.get("active_campaigns", []),
            pending_applications=grant_data.get("pending_applications", 0),
            active_grants=grant_data.get("active_grants", 0),
            upcoming_deadlines=grant_data.get("upcoming_deadlines", []),
            # GF-8: an anonymous gift's donor is hidden from view-only callers.
            recent_donations=[
                present_donation(
                    d, user_has_permission(current_user, MANAGE_PERMISSION)
                )
                for d in fundraising_data.get("recent_donations", [])
            ],
            compliance_tasks_due=grant_data.get("compliance_tasks_due", []),
            total_grant_funding=grant_data.get("total_grant_funding", 0),
            total_donors=fundraising_data.get("total_donors", 0),
            outstanding_pledges=fundraising_data.get("outstanding_pledges", 0),
            pipeline_summary=grant_data.get("pipeline_summary", []),
        )
    except Exception as e:
        logger.error(f"Error getting dashboard: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.get("/reports/grants", response_model=GrantReportResponse)
async def get_grant_report(
    start_date: Optional[date] = Query(None, description="Report start date"),
    end_date: Optional[date] = Query(None, description="Report end date"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get grant report with application statistics, spending, and compliance

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        report = await service.get_grant_report(
            organization_id=str(current_user.organization_id),
            start_date=start_date,
            end_date=end_date,
        )
        return report
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error generating grant report: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.get("/reports/fundraising", response_model=FundraisingReportResponse)
async def get_fundraising_report(
    start_date: Optional[date] = Query(None, description="Report start date"),
    end_date: Optional[date] = Query(None, description="Report end date"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get fundraising report with donation statistics and trends

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = FundraisingService(db)
        report = await service.get_fundraising_report(
            organization_id=str(current_user.organization_id),
            start_date=start_date,
            end_date=end_date,
        )
        return report
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error generating fundraising report: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


# ============================================
# Grant Opportunity Endpoints (by id)
#
# Registered last on purpose. FastAPI matches routes in declaration order,
# so a single-segment `/{opportunity_id}` declared above the literal paths
# swallows every one of them: `GET /grants/applications` resolved here with
# opportunity_id="applications" and 422'd on the UUID parse, taking
# applications, campaigns, donors, donations, pledges, compliance-tasks,
# fundraising-events and dashboard down with it. Keep these handlers below
# every literal route in this file.
# ============================================


@router.get("/{opportunity_id}", response_model=GrantOpportunityResponse)
async def get_opportunity(
    opportunity_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.view")),
):
    """
    Get a single grant opportunity by ID

    **Authentication required**
    **Requires permission: fundraising.view**
    """
    try:
        service = GrantService(db)
        opportunity = await service.get_opportunity(
            opportunity_id=str(opportunity_id),
            organization_id=str(current_user.organization_id),
        )
        if not opportunity:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Grant opportunity not found",
            )
        return opportunity
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting grant opportunity: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )


@router.put("/{opportunity_id}", response_model=GrantOpportunityResponse)
async def update_opportunity(
    opportunity_id: UUID,
    data: GrantOpportunityUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("fundraising.manage")),
):
    """
    Update a grant opportunity

    **Authentication required**
    **Requires permission: fundraising.manage**
    """
    try:
        service = GrantService(db)
        opportunity = await service.update_opportunity(
            opportunity_id=str(opportunity_id),
            organization_id=str(current_user.organization_id),
            data=data.model_dump(exclude_unset=True),
        )
        if not opportunity:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Grant opportunity not found",
            )
        return opportunity
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )
    except Exception as e:
        logger.error(f"Error updating grant opportunity: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
