"""Reimbursement requests: types, filing, and approval before the spend.

A department defines request types (``ReimbursementRequestType``) and its
members file requests against them before they spend, such as before EMT
school (owner decisions, 2026-12-16). A request is decided through the shared
finance approval engine as ``ApprovalEntityType.REIMBURSEMENT_REQUEST``: the
approvals queue, emailed approval links, the dual-approval threshold and the
approval emails all work for it unchanged, and ``FinanceService`` finalizes
an approval or a denial.

The chain is the type's own when it names an active one with steps;
otherwise the department's reimbursement-request chains are matched on the
total and the type's budget category, as for any other request. With no
chain, a finance approver decides by hand.

Every read and write is constrained to the caller's organization (CLAUDE.md
pitfall #14). Submitting locks the type row before counting the member's
other requests, so two submissions cannot both pass a per-year limit
(pitfall #27).
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Optional

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.api.dependencies import PaginationParams, user_has_permission
from app.core.utils import list_within_detail_limit
from app.models.finance import (
    ApprovalChain,
    ApprovalEntityType,
    BudgetCategory,
    CheckRequest,
    ExpenseLineItem,
    ExpenseReport,
    ExpenseType,
    FiscalYear,
)
from app.models.reimbursement_request import (
    CompletionState,
    ReimbursementRequest,
    ReimbursementRequestDocument,
    ReimbursementRequestPayout,
    ReimbursementRequestRepayment,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.models.training import TrainingCourse
from app.models.user import Organization, User
from app.schemas.reimbursement_request import (
    CompletionClaim,
    CompletionDeadlineExtension,
    ReimbursementTypeCreate,
    ReimbursementTypeUpdate,
    RepaymentRecord,
)
from app.services.finance_approver_matching import ApproverDirectory
from app.services.finance_budget_access import assert_may_charge
from app.services.finance_service import (
    FinanceEntityNotFoundError,
    FinanceService,
    _raise_not_found,
)
from app.services.reimbursement_request_budget import (
    check_line,
    release_hold,
    settle_line,
)
from app.services.reimbursement_request_commitment import (
    accept_commitment,
    check_commitment_question,
)
from app.services.reimbursement_request_completion import (
    awaiting_verification,
    may_review_claim,
    missing_proof,
    open_to_claim,
    read_answers,
)
from app.services.reimbursement_request_expiry import (
    extend,
    extension_refusal,
    is_past_due,
)
from app.services.reimbursement_request_gates import (
    COUNTED_STATUSES,
    GATE_BLOCK,
    GateResult,
    evaluate_gates,
)
from app.services.reimbursement_request_payouts import (
    any_paid_or_paying,
    assert_payable,
    close_if_settled,
    live_payment_for,
    lock_stages,
    pays_member,
    pays_only_vendor,
    pays_vendor,
    set_out_payouts,
)
from app.services.reimbursement_request_repayment import record_repayment
from app.services.suspension_policy import is_suspended
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import org_today

ENTITY = ApprovalEntityType.REIMBURSEMENT_REQUEST
NUMBER_PREFIX = "RR"

# A request still asking for something. Denied and cancelled ones are
# settled; nothing more happens to them.
OPEN_STATUSES = (
    ReimbursementRequestStatus.DRAFT,
    ReimbursementRequestStatus.PENDING_APPROVAL,
    ReimbursementRequestStatus.APPROVED,
)


class ReimbursementTypeInUseError(ValueError):
    """A type with requests filed against it is deactivated, not deleted."""


def total_of(lines: list[dict]) -> Decimal:
    return sum(
        (Decimal(str(line.get("amount") or 0)) for line in lines), Decimal("0.00")
    ).quantize(Decimal("0.01"))


def _stored_lines(lines: list[Any]) -> list[dict]:
    """A request's cost lines in their stored shape: amounts as strings."""
    out = []
    for line in lines:
        label = line["label"] if isinstance(line, dict) else line.label
        amount = line["amount"] if isinstance(line, dict) else line.amount
        out.append(
            {
                "label": label,
                "amount": str(Decimal(str(amount)).quantize(Decimal("0.01"))),
            }
        )
    return out


def is_preferred(vendor: Optional[str], preferred: list[str]) -> bool:
    if not vendor:
        return False
    wanted = vendor.strip().casefold()
    return any(wanted == (p or "").strip().casefold() for p in preferred)


def vendor_is_preferred_now(
    request_type: ReimbursementRequestType, request: ReimbursementRequest
) -> bool:
    """Whether the request's vendor counts as preferred.

    A draft is judged by the type's list as it stands, since finance can
    change the list after the draft was saved. A submitted request keeps the
    classification it was submitted under, which is what its approvers saw.
    """
    if request.status == ReimbursementRequestStatus.DRAFT:
        return is_preferred(request.vendor, list(request_type.preferred_vendors or []))
    return bool(request.vendor_is_preferred)


def missing_documents(
    request_type: ReimbursementRequestType,
    request: ReimbursementRequest,
) -> list[str]:
    """The type's required documents the request has no file for.

    A document marked ``non_preferred_only`` is asked for only when the
    request names a vendor off the type's preferred list.
    """
    have = {(a.label or "").strip().casefold() for a in request.attachments if a.label}
    preferred = vendor_is_preferred_now(request_type, request)
    missing = []
    for doc in request_type.documents or []:
        if not doc.get("required"):
            continue
        if doc.get("non_preferred_only") and preferred:
            continue
        if doc["label"].strip().casefold() not in have:
            missing.append(doc["label"])
    return missing


def retired_cost_lines(
    request_type: ReimbursementRequestType, lines: list[dict]
) -> list[str]:
    """The request's costs that a type listing its cost lines no longer has.

    The type's lines can change after a draft is saved; submitting refuses
    these, so the draft's page names them first.
    """
    allowed = {
        line["label"].strip().casefold() for line in request_type.cost_lines or []
    }
    if not allowed:
        return []
    return [
        line["label"]
        for line in lines
        if line["label"].strip().casefold() not in allowed
    ]


def missing_cost_lines(
    request_type: ReimbursementRequestType, lines: list[dict]
) -> list[str]:
    """The type's required cost lines the request gives no amount for."""
    given = {
        line["label"].strip().casefold()
        for line in lines
        if Decimal(str(line.get("amount") or 0)) > 0
    }
    return [
        line["label"]
        for line in request_type.cost_lines or []
        if line.get("required") and line["label"].strip().casefold() not in given
    ]


class ReimbursementRequestService:
    def __init__(self, db: AsyncSession):
        self.db = db
        # The approval engine; its queued approval emails are sent by the
        # endpoint once the change commits (take_approval_notices).
        self.finance = FinanceService(db)

    # ========================================
    # Request types
    # ========================================

    async def list_types(
        self, org_id: str, *, include_inactive: bool
    ) -> list[ReimbursementRequestType]:
        query = (
            select(ReimbursementRequestType)
            .options(
                selectinload(ReimbursementRequestType.budget_category),
                selectinload(ReimbursementRequestType.approval_chain),
                selectinload(ReimbursementRequestType.training_course),
            )
            .where(ReimbursementRequestType.organization_id == org_id)
            .order_by(ReimbursementRequestType.name, ReimbursementRequestType.id)
        )
        if not include_inactive:
            query = query.where(ReimbursementRequestType.is_active.is_(True))
        return list((await self.db.execute(query)).scalars().all())

    async def request_counts(self, org_id: str) -> dict[str, int]:
        rows = await self.db.execute(
            select(
                ReimbursementRequest.request_type_id,
                func.count(ReimbursementRequest.id),
            )
            .where(ReimbursementRequest.organization_id == org_id)
            .group_by(ReimbursementRequest.request_type_id)
        )
        return {type_id: count for type_id, count in rows.all()}

    async def get_type(
        self, type_id: str, org_id: str, *, for_update: bool = False
    ) -> Optional[ReimbursementRequestType]:
        query = (
            select(ReimbursementRequestType)
            .options(
                selectinload(ReimbursementRequestType.budget_category),
                selectinload(ReimbursementRequestType.approval_chain),
                selectinload(ReimbursementRequestType.training_course),
            )
            .where(
                ReimbursementRequestType.id == type_id,
                ReimbursementRequestType.organization_id == org_id,
            )
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        found: Optional[ReimbursementRequestType] = (
            await self.db.execute(query)
        ).scalar_one_or_none()
        return found

    async def _validate_type_refs(
        self,
        org_id: str,
        data: dict,
        current: Optional[ReimbursementRequestType] = None,
    ) -> None:
        """A category and a chain the type names must be the department's
        own (CLAUDE.md pitfall #14c), and the chain one for reimbursement
        requests."""
        category_id = data.get("budget_category_id")
        if category_id:
            found = await self.db.scalar(
                select(BudgetCategory.id).where(
                    BudgetCategory.id == category_id,
                    BudgetCategory.organization_id == org_id,
                )
            )
            if found is None:
                raise ValueError("Budget category not found")
        chain_id = data.get("approval_chain_id")
        if chain_id:
            applies_to = await self.db.scalar(
                select(ApprovalChain.applies_to).where(
                    ApprovalChain.id == chain_id,
                    ApprovalChain.organization_id == org_id,
                )
            )
            if applies_to is None:
                raise ValueError("Approval chain not found")
            if applies_to != ENTITY:
                raise ValueError(
                    "Choose an approval chain set up for reimbursement requests"
                )
        course_id = data.get("training_course_id")
        # A course turned off after the type named it stays named (and starts
        # nothing) until someone changes it, so saving other fields still works.
        unchanged = current is not None and course_id == current.training_course_id
        if course_id and not unchanged:
            active = await self.db.scalar(
                select(TrainingCourse.active).where(
                    TrainingCourse.id == course_id,
                    TrainingCourse.organization_id == org_id,
                )
            )
            if active is None:
                raise ValueError("Training course not found")
            if not active:
                raise ValueError(
                    "That training course is turned off; choose an active one"
                )

    async def _name_taken(
        self, org_id: str, name: str, exclude_id: Optional[str] = None
    ) -> bool:
        query = select(ReimbursementRequestType.id).where(
            ReimbursementRequestType.organization_id == org_id,
            func.lower(ReimbursementRequestType.name) == name.lower(),
        )
        if exclude_id:
            query = query.where(ReimbursementRequestType.id != exclude_id)
        return (await self.db.scalar(query)) is not None

    @staticmethod
    def _type_values(data: dict, payload: Any) -> dict:
        """The stored shape of the JSON columns the payload sets."""
        if "cost_lines" in data:
            data["cost_lines"] = [
                line.model_dump() for line in (payload.cost_lines or [])
            ]
        if "documents" in data:
            data["documents"] = [doc.model_dump() for doc in (payload.documents or [])]
        if "preferred_vendors" in data:
            data["preferred_vendors"] = list(payload.preferred_vendors or [])
        if "gates" in data:
            data["gates"] = payload.gates.stored() if payload.gates else {}
        if "completion_questions" in data:
            data["completion_questions"] = [
                question.model_dump()
                for question in (payload.completion_questions or [])
            ]
        if "payout_stages" in data:
            data["payout_stages"] = [
                stage.model_dump(mode="json") for stage in (payload.payout_stages or [])
            ]
        if "service_commitment" in data:
            data["service_commitment"] = (
                payload.service_commitment.model_dump(mode="json")
                if payload.service_commitment
                else None
            )
        return data

    async def create_type(
        self, org_id: str, created_by: str, payload: ReimbursementTypeCreate
    ) -> ReimbursementRequestType:
        data = self._type_values(payload.model_dump(exclude_unset=True), payload)
        data.setdefault("name", payload.name)
        await self._validate_type_refs(org_id, data)
        if await self._name_taken(org_id, payload.name):
            raise ValueError("A request type with this name already exists")
        check_commitment_question(
            data.get("service_commitment"), data.get("completion_questions") or []
        )
        request_type = ReimbursementRequestType(
            organization_id=org_id,
            created_by=created_by,
            cost_lines=data.pop("cost_lines", []),
            documents=data.pop("documents", []),
            preferred_vendors=data.pop("preferred_vendors", []),
            gates=data.pop("gates", {}),
            completion_questions=data.pop("completion_questions", []),
            payout_stages=data.pop("payout_stages", []),
            **data,
        )
        self.db.add(request_type)
        await self.db.flush()
        created = await self.get_type(request_type.id, org_id)
        if created is None:
            raise RuntimeError("Request type not found after it was created")
        logger.info("Created reimbursement request type {}", request_type.id)
        return created

    async def update_type(
        self, type_id: str, org_id: str, payload: ReimbursementTypeUpdate
    ) -> ReimbursementRequestType:
        request_type = await self.get_type(type_id, org_id, for_update=True)
        if request_type is None:
            raise FinanceEntityNotFoundError("Request type not found")
        data = self._type_values(payload.model_dump(exclude_unset=True), payload)
        for required in ("name", "is_active"):
            if required in data and data[required] is None:
                raise ValueError(
                    f"{required.replace('_', ' ').capitalize()} cannot be empty"
                )
        if data.get("name") and await self._name_taken(org_id, data["name"], type_id):
            raise ValueError("A request type with this name already exists")
        await self._validate_type_refs(org_id, data, request_type)
        # Either half may change alone: the commitment, or the question it
        # counts from.
        check_commitment_question(
            data.get("service_commitment", request_type.service_commitment),
            data.get("completion_questions", request_type.completion_questions) or [],
        )
        apply_updates(request_type, data, skip={"organization_id", "id"})
        await self.db.flush()
        updated = await self.get_type(type_id, org_id)
        if updated is None:
            raise RuntimeError("Request type not found after it was updated")
        return updated

    async def delete_type(self, type_id: str, org_id: str) -> str:
        request_type = await self.get_type(type_id, org_id, for_update=True)
        if request_type is None:
            raise FinanceEntityNotFoundError("Request type not found")
        used = await self.db.scalar(
            select(func.count(ReimbursementRequest.id)).where(
                ReimbursementRequest.organization_id == org_id,
                ReimbursementRequest.request_type_id == type_id,
            )
        )
        if used:
            raise ReimbursementTypeInUseError(
                f"{used} request{'s are' if used != 1 else ' is'} filed under "
                "this type. Turn it off instead, so they keep the rules they "
                "were filed under."
            )
        name = request_type.name
        await self.db.delete(request_type)
        await self.db.flush()
        return name

    # ========================================
    # Requests
    # ========================================

    def _request_query(self, org_id: str):
        return (
            select(ReimbursementRequest)
            .options(
                selectinload(ReimbursementRequest.request_type).selectinload(
                    ReimbursementRequestType.training_course
                ),
                selectinload(ReimbursementRequest.fiscal_year),
                selectinload(ReimbursementRequest.requester),
                selectinload(ReimbursementRequest.training_record),
                selectinload(ReimbursementRequest.attachments).selectinload(
                    ReimbursementRequestDocument.document
                ),
                selectinload(ReimbursementRequest.payouts),
                selectinload(ReimbursementRequest.repayments),
            )
            .where(ReimbursementRequest.organization_id == org_id)
        )

    async def list_requests(
        self,
        org_id: str,
        pagination: PaginationParams,
        *,
        status: Optional[str] = None,
        fiscal_year_id: Optional[str] = None,
        restrict_to_user: Optional[str] = None,
    ) -> list[ReimbursementRequest]:
        query = self._request_query(org_id)
        if restrict_to_user is not None:
            query = query.where(ReimbursementRequest.requested_by == restrict_to_user)
        if status:
            query = query.where(ReimbursementRequest.status == status)
        if fiscal_year_id:
            query = query.where(ReimbursementRequest.fiscal_year_id == fiscal_year_id)
        query = (
            query.order_by(
                ReimbursementRequest.created_at.desc(), ReimbursementRequest.id
            )
            .offset(pagination.skip)
            .limit(pagination.limit)
        )
        return list((await self.db.execute(query)).scalars().unique().all())

    async def get_request(
        self,
        request_id: str,
        org_id: str,
        *,
        for_update: bool = False,
        restrict_to_user: Optional[str] = None,
    ) -> Optional[ReimbursementRequest]:
        """A request by id, org-scoped; another member's reads as absent
        when ``restrict_to_user`` is set. ``for_update`` locks it and
        refreshes a copy already in the session (pitfall #27)."""
        filters = [
            ReimbursementRequest.id == request_id,
            ReimbursementRequest.organization_id == org_id,
        ]
        if restrict_to_user is not None:
            filters.append(ReimbursementRequest.requested_by == restrict_to_user)
        if for_update:
            # Lock and refresh the request's own row with no loader options.
            # ``populate_existing`` reaches every object a query loads, so
            # with the options below it would also reload the requester --
            # who is often the signed-in user -- and drop the positions their
            # permission checks read for the rest of the request.
            #
            # The refresh must itself be the locking read. Under InnoDB's
            # REPEATABLE READ a plain SELECT answers from the snapshot taken
            # at the transaction's first read, which predates the lock, so an
            # edit committed while this waited would be invisible to it.
            locked = (
                await self.db.execute(
                    select(ReimbursementRequest)
                    .where(*filters)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if locked is None:
                return None
        query = self._request_query(org_id).where(*filters)
        found: Optional[ReimbursementRequest] = (
            (await self.db.execute(query)).scalars().unique().one_or_none()
        )
        if for_update and found is not None:
            # The eager load above is a snapshot read too. Its files are what
            # the required-document check counts, so read them current, in
            # the lock order documents_service follows (request, then its
            # ReimbursementRequestDocument rows).
            attachments = (
                (
                    await self.db.execute(
                        select(ReimbursementRequestDocument)
                        .options(selectinload(ReimbursementRequestDocument.document))
                        .where(ReimbursementRequestDocument.request_id == found.id)
                        .order_by(ReimbursementRequestDocument.created_at)
                        .with_for_update()
                        .execution_options(populate_existing=True)
                    )
                )
                .scalars()
                .all()
            )
            set_committed_value(found, "attachments", list(attachments))
        return found

    async def _active_type(
        self, type_id: str, org_id: str, *, for_update: bool = False
    ) -> ReimbursementRequestType:
        request_type = await self.get_type(type_id, org_id, for_update=for_update)
        if request_type is None:
            raise ValueError("Request type not found")
        if not request_type.is_active:
            raise ValueError(
                f"{request_type.name} is no longer offered; choose another type"
            )
        return request_type

    async def _year_in_org(self, fiscal_year_id: str, org_id: str) -> None:
        found = await self.db.scalar(
            select(FiscalYear.id).where(
                FiscalYear.id == fiscal_year_id, FiscalYear.organization_id == org_id
            )
        )
        if found is None:
            raise ValueError("Fiscal year not found")
        await self.finance.require_year_accepts(fiscal_year_id, org_id)

    async def _check_new_line(
        self,
        org_id: str,
        fiscal_year_id: str,
        request_type: ReimbursementRequestType,
        budget_id: str,
        *,
        charger: Optional[str],
    ) -> None:
        """A newly chosen line: in the request's year and its type's
        category, open to the member who charges it, in an active category --
        the rules every request form's line picker follows."""
        await check_line(self.db, org_id, fiscal_year_id, request_type, budget_id)
        await assert_may_charge(self.db, org_id, charger, budget_id)
        await self.finance._assert_budget_open_for_new_charges(org_id, [budget_id])

    @staticmethod
    def _check_lines(request_type: ReimbursementRequestType, lines: list[dict]) -> None:
        """A type that lists its cost lines takes only those labels."""
        allowed = {
            line["label"].strip().casefold() for line in request_type.cost_lines or []
        }
        seen: set[str] = set()
        for line in lines:
            key = line["label"].strip().casefold()
            if allowed and key not in allowed:
                raise ValueError(
                    f"'{line['label']}' is not a cost line of {request_type.name}"
                )
            if key in seen:
                raise ValueError(f"The cost line '{line['label']}' is listed twice")
            seen.add(key)

    async def create_request(
        self,
        org_id: str,
        requested_by: str,
        payload: Any,
        *,
        charger: Optional[str],
    ) -> ReimbursementRequest:
        """Start a draft as ``requested_by``. ``charger`` is whose charge
        rules a chosen line is checked against: the requester, or None for
        ``finance.manage``, as the line picker and an edit decide it."""
        request_type = await self._active_type(payload.request_type_id, org_id)
        await self._year_in_org(payload.fiscal_year_id, org_id)
        if payload.budget_id:
            await self._check_new_line(
                org_id,
                payload.fiscal_year_id,
                request_type,
                payload.budget_id,
                charger=charger,
            )
        lines = _stored_lines(payload.cost_lines)
        self._check_lines(request_type, lines)
        request = ReimbursementRequest(
            organization_id=org_id,
            requested_by=requested_by,
            request_type_id=request_type.id,
            fiscal_year_id=payload.fiscal_year_id,
            budget_id=payload.budget_id,
            title=payload.title,
            description=payload.description,
            vendor=payload.vendor,
            vendor_is_preferred=is_preferred(
                payload.vendor, request_type.preferred_vendors or []
            ),
            start_date=payload.start_date,
            end_date=payload.end_date,
            cost_lines=lines,
            total_amount=total_of(lines),
            status=ReimbursementRequestStatus.DRAFT,
            gate_warnings=[],
        )
        await self.finance._flush_with_unique_number(
            request, "request_number", org_id, NUMBER_PREFIX, payload.fiscal_year_id
        )
        logger.info("Created reimbursement request {}", request.request_number)
        created = await self.get_request(request.id, org_id)
        if created is None:
            raise RuntimeError("Reimbursement request not found after it was created")
        return created

    async def update_request(
        self,
        request_id: str,
        org_id: str,
        changes: dict,
        *,
        requester_scope: Optional[str],
    ) -> ReimbursementRequest:
        request = await self.get_request(
            request_id, org_id, for_update=True, restrict_to_user=requester_scope
        )
        if request is None:
            _raise_not_found("Reimbursement request", requester_scope)
        if request.status != ReimbursementRequestStatus.DRAFT:
            raise ValueError("Only a draft request can be edited")
        # The year it is filed under, whether or not this edit replaces it: a
        # locked year takes no edited requests, as the other request editors
        # refuse. A replacement year is checked below.
        await self.finance.require_year_accepts(request.fiscal_year_id, org_id)
        for required in ("title", "fiscal_year_id", "cost_lines"):
            if required in changes and changes[required] is None:
                raise ValueError(
                    f"{required.replace('_id', '').replace('_', ' ').capitalize()}"
                    " cannot be empty"
                )
        year_changes = bool(changes.get("fiscal_year_id")) and str(
            changes["fiscal_year_id"]
        ) != str(request.fiscal_year_id)
        if changes.get("fiscal_year_id"):
            await self._year_in_org(changes["fiscal_year_id"], org_id)
        if year_changes and "budget_id" not in changes:
            # A line belongs to one year: moving the request to another
            # leaves the old line behind rather than charging across years.
            changes["budget_id"] = None
        new_line = changes.get("budget_id")
        if new_line and str(new_line) != str(request.budget_id or ""):
            await self._check_new_line(
                org_id,
                changes.get("fiscal_year_id") or request.fiscal_year_id,
                request.request_type,
                new_line,
                # The requester scope doubles as the charger: None is
                # finance.manage, which may charge any line.
                charger=requester_scope,
            )
        elif new_line:
            await check_line(
                self.db,
                org_id,
                changes.get("fiscal_year_id") or request.fiscal_year_id,
                request.request_type,
                new_line,
            )
        if "cost_lines" in changes:
            lines = _stored_lines(changes["cost_lines"])
            self._check_lines(request.request_type, lines)
            changes["cost_lines"] = lines
            changes["total_amount"] = total_of(lines)
        apply_updates(
            request,
            changes,
            skip={
                "id",
                "organization_id",
                "requested_by",
                "request_type_id",
                "request_number",
                "status",
            },
        )
        if (
            request.start_date
            and request.end_date
            and request.end_date < request.start_date
        ):
            raise ValueError("The end date cannot be before the start date")
        request.vendor_is_preferred = is_preferred(
            request.vendor, request.request_type.preferred_vendors or []
        )
        await self.db.flush()
        updated = await self.get_request(request_id, org_id)
        if updated is None:
            raise RuntimeError("Reimbursement request not found after it was updated")
        return updated

    async def gate_results(self, request: ReimbursementRequest) -> list[GateResult]:
        return await evaluate_gates(
            self.db, request.request_type.gates or {}, request, request.requester
        )

    async def _choose_chain(
        self, request_type: ReimbursementRequestType, amount: Decimal, org_id: str
    ) -> Optional[ApprovalChain]:
        """The chain a request of this type and amount goes to.

        Submission and the route preview both ask this (pitfall #29).
        """
        if request_type.approval_chain_id:
            chain = await self.finance.get_approval_chain(
                request_type.approval_chain_id, org_id
            )
            if chain is not None and chain.is_active and chain.applies_to == ENTITY:
                return chain
        return await self.finance.resolve_approval_chain(
            org_id, ENTITY, amount, request_type.budget_category_id
        )

    async def preview_route(self, request: ReimbursementRequest, org_id: str) -> dict:
        chain = await self._choose_chain(
            request.request_type, Decimal(request.total_amount), org_id
        )
        return await self.finance.describe_route(
            org_id, ENTITY, Decimal(request.total_amount), chain
        )

    async def submit_request(
        self,
        request_id: str,
        org_id: str,
        *,
        requester_scope: Optional[str],
        submitted_by: str,
        accepted_commitment: Optional[str] = None,
    ) -> ReimbursementRequest:
        # Read unlocked to learn the type, then lock the type before the
        # request: every submission of this type queues on the type's row,
        # so the per-year limits count what the one before committed.
        peek = await self.db.scalar(
            select(ReimbursementRequest.request_type_id).where(
                ReimbursementRequest.id == request_id,
                ReimbursementRequest.organization_id == org_id,
            )
        )
        if peek is None:
            _raise_not_found("Reimbursement request", requester_scope)
        request_type = await self._active_type(peek, org_id, for_update=True)
        request = await self.get_request(
            request_id, org_id, for_update=True, restrict_to_user=requester_scope
        )
        if request is None:
            _raise_not_found("Reimbursement request", requester_scope)
        if str(request.request_type_id) != str(request_type.id):
            raise ValueError(
                "This request changed while it was being submitted; submit it again"
            )
        if request.status != ReimbursementRequestStatus.DRAFT:
            raise ValueError("Only a draft request can be submitted")
        await self.finance.require_year_accepts(request.fiscal_year_id, org_id)
        lines = list(request.cost_lines or [])
        if total_of(lines) <= 0:
            raise ValueError("Enter the amount you are asking for before submitting")
        # The type's rules may have changed since the draft was saved: a cost
        # line removed, or the preferred list edited.
        self._check_lines(request_type, lines)
        request.vendor_is_preferred = is_preferred(
            request.vendor, list(request_type.preferred_vendors or [])
        )
        missing_lines = missing_cost_lines(request_type, lines)
        if missing_lines:
            raise ValueError(
                list_within_detail_limit(
                    "Enter an amount for ", missing_lines, " before submitting"
                )
            )
        missing = missing_documents(request_type, request)
        if missing:
            raise ValueError(
                list_within_detail_limit("Attach ", missing, " before submitting")
            )
        if pays_only_vendor(request_type) and not (request.vendor or "").strip():
            raise ValueError(
                "Name the vendor or school before submitting: part of this "
                "request is paid to them directly"
            )
        results = await evaluate_gates(
            self.db, request_type.gates or {}, request, request.requester
        )
        blocked = [r for r in results if r.mode == GATE_BLOCK]
        if blocked:
            raise ValueError(blocked[0].message)
        await settle_line(
            self.db, org_id, request, request_type, charger_id=requester_scope
        )
        await self.finance._assert_budget_open_for_new_charges(
            org_id, [request.budget_id]
        )
        # Last of the checks, so nothing is stamped on a refused submit.
        accept_commitment(
            request,
            request_type,
            submitted_by=submitted_by,
            accepted_text=accepted_commitment,
        )
        request.gate_warnings = [r.as_dict() for r in results]
        request.submitted_at = datetime.now(timezone.utc)
        request.status = ReimbursementRequestStatus.PENDING_APPROVAL
        await self.db.flush()

        amount = Decimal(request.total_amount)
        chain = await self._choose_chain(request_type, amount, org_id)
        if chain and chain.steps:
            await self.finance.create_approval_records(
                chain, ENTITY, request.id, amount, request.requested_by
            )
            if await self.finance._check_all_steps_complete(ENTITY, request.id, org_id):
                await self.finance._finalize_approval(ENTITY, request.id, None, org_id)
        # With no chain the request waits for a finance approver's decision
        # (FinanceService.manual_approve).
        await self.db.flush()
        logger.info("Submitted reimbursement request {}", request.request_number)
        submitted = await self.get_request(request_id, org_id)
        if submitted is None:
            raise RuntimeError("Reimbursement request not found after submitting")
        return submitted

    async def cancel_request(
        self, request_id: str, org_id: str, *, requester_scope: Optional[str]
    ) -> ReimbursementRequest:
        """Withdraw a request. The member may withdraw their own while it is
        open; a finance manager may cancel anyone's."""
        request = await self.get_request(
            request_id, org_id, for_update=True, restrict_to_user=requester_scope
        )
        if request is None:
            _raise_not_found("Reimbursement request", requester_scope)
        if request.status not in OPEN_STATUSES:
            raise ValueError("This request is already closed")
        if await any_paid_or_paying(self.db, org_id, request.id):
            raise ValueError(
                "Part of this request is paid or being paid, so it can no "
                "longer be cancelled"
            )
        if request.budget_held_at is not None:
            # Releasing the hold rewrites the line's encumbered figure, and a
            # locked year's figures are final.
            await self.finance.require_year_accepts(request.fiscal_year_id, org_id)
        await release_hold(self.finance, request)
        request.status = ReimbursementRequestStatus.CANCELLED
        # Close its chain the way a denial does, so it leaves every approver's
        # queue and an emailed link stops working.
        await self.finance._terminate_entity_pending_steps(ENTITY, request.id, org_id)
        await self.db.flush()
        cancelled = await self.get_request(request_id, org_id)
        if cancelled is None:
            raise RuntimeError("Reimbursement request not found after cancelling")
        return cancelled

    # ========================================
    # Completion claim
    # ========================================

    async def _reloaded(self, request_id: str, org_id: str) -> ReimbursementRequest:
        found = await self.get_request(request_id, org_id)
        if found is None:
            raise RuntimeError("Reimbursement request not found after the change")
        return found

    async def claim_completion(
        self,
        request_id: str,
        org_id: str,
        payload: CompletionClaim,
        claimer_id: str,
        *,
        requester_scope: Optional[str],
    ) -> ReimbursementRequest:
        """The member says the course is done, with the type's answers and
        proof. A claim sent back may be made again. A finance manager may
        claim for the member, and is then recorded as the claim's author."""
        request = await self.get_request(
            request_id, org_id, for_update=True, restrict_to_user=requester_scope
        )
        if request is None:
            _raise_not_found("Reimbursement request", requester_scope)
        if not open_to_claim(request):
            raise ValueError(
                "Only an approved request with no claim waiting can be claimed"
            )
        if is_past_due(request, await self.today_for(org_id)):
            # The daily pass has not lapsed it yet; the deadline holds anyway.
            raise ValueError(
                "The deadline to send the completion claim has passed. Ask the "
                "finance office to extend it"
            )
        answers = read_answers(request.request_type, payload.answers)
        missing = missing_proof(request.request_type, request)
        if missing:
            raise ValueError(
                list_within_detail_limit(
                    "Attach proof for ", missing, " before you send the claim"
                )
            )
        if not await self.may_send_claim(request, claimer_id):
            # Neither the member nor the sender may decide the claim, so a
            # claim sent for the member with nobody else to check it would
            # wait for ever: the member could not replace it, and the sender
            # could not decide it. The member's own claim the sender can.
            raise ValueError(
                "No other finance manager can check a claim you send for this "
                "member. Ask the member to send it themselves"
            )
        request.completion_answers = answers
        request.completion_state = CompletionState.CLAIMED
        request.completion_claimed_at = datetime.now(timezone.utc)
        request.completion_claimed_by = claimer_id
        request.completion_claim_number = (request.completion_claim_number or 0) + 1
        request.completion_return_reason = None
        await self.db.flush()
        logger.info("Completion claimed on reimbursement request {}", request.id)
        return await self._reloaded(request_id, org_id)

    async def may_send_claim(
        self, request: ReimbursementRequest, claimer_id: str
    ) -> bool:
        """Whether this person's claim could be decided by someone: always
        for the member, and for anyone claiming on the member's behalf only
        while a current finance manager other than the two of them exists.
        The detail's ``can_claim`` reads this too."""
        if str(claimer_id) == str(request.requested_by):
            return True
        directory = ApproverDirectory(self.db, str(request.organization_id))
        excluded = {str(request.requested_by), str(claimer_id)}
        return any(
            str(m.id) not in excluded
            and not is_suspended(m)
            and user_has_permission(m, "finance.manage")
            for m in await directory.active_members()
        )

    async def _claimed(
        self, request_id: str, org_id: str, reviewer_id: str, claim_number: int
    ) -> ReimbursementRequest:
        """The waiting claim, locked, for a reviewer who is neither the
        member nor the claim's author, and who read this claim rather than
        an earlier one: both checks run under the row lock, so a claim sent
        again while the reviewer looked is refused, not decided unread."""
        request = await self.get_request(request_id, org_id, for_update=True)
        if request is None:
            raise FinanceEntityNotFoundError("Reimbursement request not found")
        if not awaiting_verification(request):
            raise ValueError("This request has no completion claim waiting")
        if request.completion_claim_number != claim_number:
            raise ValueError(
                "This claim was sent again after you opened it. Reload the "
                "request and review the new claim"
            )
        if not may_review_claim(request, reviewer_id):
            raise ValueError("Someone else must review a completion claim you made")
        return request

    async def verify_completion(
        self, request_id: str, org_id: str, verifier_id: str, claim_number: int
    ) -> ReimbursementRequest:
        """Accept the claim. Neither the member nor whoever sent the claim
        can verify it, even with the manage grant: the check is someone
        else's."""
        request = await self._claimed(request_id, org_id, verifier_id, claim_number)
        request.completion_state = CompletionState.VERIFIED
        request.completion_verified_at = datetime.now(timezone.utc)
        request.completion_verified_by = verifier_id
        # Stages paid on approval may all be paid already; the request
        # closes now that its claim is checked.
        await lock_stages(self.db, org_id, request)
        close_if_settled(request)
        await self.db.flush()
        logger.info("Completion verified on reimbursement request {}", request.id)
        return await self._reloaded(request_id, org_id)

    async def return_completion(
        self,
        request_id: str,
        org_id: str,
        reviewer_id: str,
        reason: str,
        claim_number: int,
    ) -> ReimbursementRequest:
        """Send the claim back to the member with a reason. Their answers
        stay on the request to start the next claim from."""
        request = await self._claimed(request_id, org_id, reviewer_id, claim_number)
        request.completion_state = None
        request.completion_return_reason = reason
        await self.db.flush()
        logger.info("Completion claim returned on reimbursement request {}", request.id)
        return await self._reloaded(request_id, org_id)

    async def today_for(self, org_id: str) -> date:
        return org_today(await self.db.get(Organization, org_id))

    async def extend_deadline(
        self,
        request_id: str,
        org_id: str,
        extender_id: str,
        payload: CompletionDeadlineExtension,
    ) -> ReimbursementRequest:
        """Move the completion claim's deadline later, with a reason. Not on
        a request that pays you: like verifying its claim, the decision is
        someone else's."""
        request = await self.get_request(request_id, org_id, for_update=True)
        if request is None:
            raise FinanceEntityNotFoundError("Reimbursement request not found")
        if str(request.requested_by) == extender_id:
            raise ValueError(
                "Someone else must extend the deadline on your own request"
            )
        refusal = extension_refusal(
            request, payload.due_on, await self.today_for(org_id)
        )
        if refusal:
            raise ValueError(refusal)
        extend(
            request,
            payload.due_on,
            payload.reason,
            extender_id,
            datetime.now(timezone.utc),
        )
        await self.db.flush()
        logger.info(
            "Completion deadline extended on reimbursement request {}", request.id
        )
        return await self._reloaded(request_id, org_id)

    # ========================================
    # Repayments
    # ========================================

    async def record_repayment(
        self,
        request_id: str,
        org_id: str,
        recorder_id: str,
        payload: RepaymentRecord,
    ) -> ReimbursementRequest:
        """Record money a member who left early paid back, or waive the
        rest with a reason. ``payload.expected_outstanding`` must match what
        is owed now, so a second tap, or a page opened before someone else
        recorded a payment, is refused rather than counted twice."""
        request = await self.get_request(request_id, org_id, for_update=True)
        if request is None:
            raise FinanceEntityNotFoundError("Reimbursement request not found")
        # The eager load is a snapshot read, which can predate a repayment
        # committed while this waited for the lock (pitfall #27).
        current = list(
            (
                await self.db.scalars(
                    select(ReimbursementRequestRepayment)
                    .where(
                        ReimbursementRequestRepayment.request_id == request.id,
                        ReimbursementRequestRepayment.organization_id == org_id,
                    )
                    .order_by(ReimbursementRequestRepayment.created_at)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).all()
        )
        set_committed_value(request, "repayments", current)
        if payload.received_on and payload.received_on > await self.today_for(org_id):
            raise ValueError("A repayment cannot be dated after today")
        record_repayment(
            request,
            kind=payload.kind,
            amount=payload.amount,
            received_on=payload.received_on,
            method=payload.method,
            reference=payload.reference,
            note=payload.note,
            expected_outstanding=payload.expected_outstanding,
            recorded_by=recorder_id,
        )
        await self.db.flush()
        logger.info(
            "Repayment ({}) recorded on reimbursement request {}",
            payload.kind,
            request.id,
        )
        return await self._reloaded(request_id, org_id)

    # ========================================
    # Payouts
    # ========================================

    async def _stage(
        self,
        request_id: str,
        org_id: str,
        position: int,
        *,
        requester_scope: Optional[str],
    ) -> tuple[ReimbursementRequest, ReimbursementRequestPayout]:
        """The request, locked, and its stage at ``position``, setting the
        stages out first for a request approved before they existed."""
        request = await self.get_request(
            request_id, org_id, for_update=True, restrict_to_user=requester_scope
        )
        if request is None:
            _raise_not_found("Reimbursement request", requester_scope)
        await self.db.refresh(request, ["payouts"])
        if request.status == ReimbursementRequestStatus.APPROVED:
            set_out_payouts(self.db, request)
            await self.db.flush()
        payout = next((p for p in request.payouts if p.position == position), None)
        if payout is None:
            raise FinanceEntityNotFoundError("Payout stage not found")
        await self.db.refresh(payout)
        await assert_payable(self.db, org_id, request, payout)
        await self.finance.require_year_accepts(request.fiscal_year_id, org_id)
        existing = await live_payment_for(self.db, org_id, payout.id)
        if existing:
            raise ValueError(f"{existing} is already paying '{payout.label}'")
        return request, payout

    async def pay_stage_to_member(
        self,
        request_id: str,
        org_id: str,
        position: int,
        caller_id: str,
        *,
        requester_scope: Optional[str],
    ) -> ExpenseReport:
        """Raise the member's draft expense report for a stage, one line on
        the request's budget line for the stage's amount. Only the member
        may: a report pays whoever submits it. They attach the receipt and
        submit it, and it is approved and paid as any report is."""
        request, payout = await self._stage(
            request_id, org_id, position, requester_scope=requester_scope
        )
        if str(request.requested_by) != str(caller_id):
            raise ValueError(
                "Only the member this request pays can claim a stage paid to them"
            )
        if not pays_member(payout):
            raise ValueError(f"'{payout.label}' is paid to the vendor")
        report = ExpenseReport(
            organization_id=org_id,
            submitted_by=request.requested_by,
            fiscal_year_id=request.fiscal_year_id,
            title=f"{request.title} - {payout.label}"[:300],
            description=(
                f"Payout '{payout.label}' of reimbursement request "
                f"{request.request_number}"
            ),
            reimbursement_payout_id=payout.id,
            total_amount=Decimal(payout.amount),
        )
        await self.finance._flush_with_unique_number(
            report, "report_number", org_id, "ER", request.fiscal_year_id
        )
        # The line is the charge the request's approval already authorized,
        # so it is not re-checked against who may charge the line today.
        self.db.add(
            ExpenseLineItem(
                expense_report_id=report.id,
                budget_id=request.budget_id,
                description=f"{request.title} - {payout.label}"[:500],
                amount=Decimal(payout.amount),
                date_incurred=datetime.now(timezone.utc),
                expense_type=ExpenseType.GENERAL,
                merchant=request.vendor,
            )
        )
        await self.db.flush()
        await self.db.refresh(report, ["created_at", "updated_at", "line_items"])
        logger.info(
            "Expense report {} pays stage {} of reimbursement request {}",
            report.report_number,
            payout.position,
            request.request_number,
        )
        return report

    async def pay_stage_to_vendor(
        self, request_id: str, org_id: str, position: int, caller_id: str
    ) -> CheckRequest:
        """Raise a draft check request to the request's vendor for a stage,
        charged to the request's line. The finance office attaches the
        invoice and submits it; it is approved and issued as any check is,
        by someone other than whoever raised it."""
        request, payout = await self._stage(
            request_id, org_id, position, requester_scope=None
        )
        if not pays_vendor(payout):
            raise ValueError(f"'{payout.label}' is paid to the member")
        if not request.vendor:
            raise ValueError("This request names no vendor to pay")
        check = CheckRequest(
            organization_id=org_id,
            requested_by=caller_id,
            fiscal_year_id=request.fiscal_year_id,
            budget_id=request.budget_id,
            payee_name=request.vendor[:300],
            amount=Decimal(payout.amount),
            memo=f"{request.request_number} {payout.label}"[:500],
            purpose=(
                f"Payout '{payout.label}' of reimbursement request "
                f"{request.request_number}"
            ),
            reimbursement_payout_id=payout.id,
        )
        await self.finance._flush_with_unique_number(
            check, "request_number", org_id, "CK", request.fiscal_year_id
        )
        await self.db.refresh(check, ["created_at", "updated_at"])
        logger.info(
            "Check request {} pays stage {} of reimbursement request {}",
            check.request_number,
            payout.position,
            request.request_number,
        )
        return check

    # ========================================
    # Attachments
    # ========================================

    async def attach(
        self,
        request: ReimbursementRequest,
        document_id: str,
        label: Optional[str],
        uploaded_by: str,
    ) -> ReimbursementRequestDocument:
        attachment = ReimbursementRequestDocument(
            request_id=request.id,
            label=label,
            # After approval a file can only be for the completion claim.
            for_completion=request.status == ReimbursementRequestStatus.APPROVED,
            document_id=document_id,
            uploaded_by=uploaded_by,
        )
        # Through the loaded collection, so a check later in the same
        # transaction (the missing-documents list) sees the new file.
        request.attachments.append(attachment)
        await self.db.flush()
        return attachment

    async def get_attachment(
        self, request: ReimbursementRequest, attachment_id: str
    ) -> Optional[ReimbursementRequestDocument]:
        """An attachment of a request already resolved in the caller's org
        (pitfall #14, parent resolution)."""
        found: Optional[ReimbursementRequestDocument] = (
            await self.db.execute(
                select(ReimbursementRequestDocument)
                .options(selectinload(ReimbursementRequestDocument.document))
                .where(
                    ReimbursementRequestDocument.id == attachment_id,
                    ReimbursementRequestDocument.request_id == request.id,
                )
            )
        ).scalar_one_or_none()
        return found

    # ========================================
    # What a reviewer sees beside the request
    # ========================================

    async def other_requests_this_year(
        self, request: ReimbursementRequest
    ) -> list[ReimbursementRequest]:
        """The member's other requests in the same budget year, every type,
        drafts aside: what a reviewer would otherwise go looking for (owner
        decision, 2026-12-16). A draft cancelled before it was submitted is
        left out with the drafts: its approvers cannot open it
        (``_readable_request``), so listing it would show its title and
        amount to someone not allowed to read it."""
        rows = await self.db.execute(
            select(ReimbursementRequest)
            .options(selectinload(ReimbursementRequest.request_type))
            .where(
                ReimbursementRequest.organization_id == request.organization_id,
                ReimbursementRequest.requested_by == request.requested_by,
                ReimbursementRequest.fiscal_year_id == request.fiscal_year_id,
                ReimbursementRequest.id != request.id,
                ReimbursementRequest.submitted_at.is_not(None),
            )
            .order_by(ReimbursementRequest.created_at.desc(), ReimbursementRequest.id)
        )
        return list(rows.scalars().all())

    @staticmethod
    def requester_name(user: Optional[User]) -> Optional[str]:
        if user is None:
            return None
        return (
            format_display_name(user.first_name, user.last_name, user.preferred_name)
            or user.username
        )


__all__ = [
    "COUNTED_STATUSES",
    "OPEN_STATUSES",
    "ReimbursementRequestService",
    "ReimbursementTypeInUseError",
    "is_preferred",
    "missing_cost_lines",
    "missing_documents",
    "total_of",
]
