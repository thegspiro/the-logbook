"""
Member Status Change API Endpoints

Provides a dedicated endpoint for changing member status.
When a member is dropped (voluntarily or involuntarily), a property-return
report is automatically generated, saved to documents, and optionally emailed.
"""

import copy
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from loguru import logger
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    get_current_user,
    require_permission,
    require_stepup,
    user_has_permission,
)
from app.api.v1.endpoints.users import _enforce_account_reset_ceiling
from app.core.audit import log_audit_event
from app.core.constants import ADMIN_NOTIFY_ROLE_SLUGS
from app.core.database import database_manager, get_db
from app.core.utils import ensure_found, handle_service_errors, safe_error_detail
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    CURRENT_MEMBER_STATUSES,
    STATUS_FOLLOWS_MEMBERSHIP_REASON,
    Organization,
    User,
    UserStatus,
    sync_account_status_with_membership,
)
from app.schemas.member_service import RejoinServiceOptions
from app.schemas.membership_tier import (
    TierAdvancement,
    TierAdvancementsResponse,
    TierConfirmRequest,
    TierConfirmResponse,
    TierDeferralInfo,
    TierDeferRequest,
)
from app.schemas.organization import MembershipTierSettings
from app.schemas.user import RETIRED_IS_A_MARK
from app.services.admin_continuity_service import (
    LastAdministratorError,
    assert_not_last_administrator,
    assert_rank_change_retains_administrator,
    lock_administrator_continuity,
)
from app.services.dues_terms import refuse_excusing_own_dues
from app.services.event_service import EventService
from app.services.history_member_sync import HistoryMemberSync
from app.services.ip_security_service import ip_security_service
from app.services.member_retirement_service import RETURN_THEM_FIRST
from app.services.member_service_history_service import (
    MemberServiceHistoryService,
    effective_separation_at,
    is_separated,
)
from app.services.member_shift_release_service import (
    release_future_shift_commitments,
    suspension_release_check,
)
from app.services.membership_tier_service import MembershipTierService, uses_totals
from app.services.nfc_card_status_sync import sync_cards_with_member_status
from app.services.rejoin_access_service import RemovedAccess, return_within_ceiling
from app.services.separation_of_duties import SeparationOfDutiesError
from app.services.suspension_policy import load_suspension_policy
from app.utils.held_positions import holds_any_position
from app.utils.membership import (
    LEGACY_MEMBERSHIP_TYPES,
    MemberStatus,
    canonical_member_status,
    configured_tiers,
    is_administrative,
    ranks_as_from_tiers,
    split_membership_type,
    tier_benefits,
)
from app.utils.org_timezone import (
    resolve_org_today,
    resolve_scheduling_timezone,
)

router = APIRouter()

# Lifecycle state machine for admin-driven status changes (module audit,
# roles #5 — previously any-to-any). Current statuses interchange, a drop or a
# death ends membership, and a dropped member can be reinstated (probationary
# or active, per bylaws). DECEASED leads nowhere: nobody rejoins from it, and
# one recorded by mistake is undone (/undo-drop), which leaves no gap in their
# service. ARCHIVED is deliberately absent on both sides: /archive and
# /reactivate are dedicated endpoints with their own side effects, and this
# endpoint must not bypass them.
_LEAVES_MEMBERSHIP = frozenset(
    {
        UserStatus.DROPPED_VOLUNTARY,
        UserStatus.DROPPED_INVOLUNTARY,
        UserStatus.DECEASED,
    }
)
ALLOWED_STATUS_TRANSITIONS: dict[UserStatus, frozenset[UserStatus]] = {
    UserStatus.PROBATIONARY: frozenset({UserStatus.ACTIVE, UserStatus.SUSPENDED})
    | _LEAVES_MEMBERSHIP,
    UserStatus.ACTIVE: frozenset({UserStatus.PROBATIONARY, UserStatus.SUSPENDED})
    | _LEAVES_MEMBERSHIP,
    UserStatus.SUSPENDED: frozenset({UserStatus.PROBATIONARY, UserStatus.ACTIVE})
    | _LEAVES_MEMBERSHIP,
    UserStatus.DROPPED_VOLUNTARY: frozenset(
        {UserStatus.PROBATIONARY, UserStatus.ACTIVE}
    ),
    UserStatus.DROPPED_INVOLUNTARY: frozenset(
        {UserStatus.PROBATIONARY, UserStatus.ACTIVE}
    ),
    UserStatus.DECEASED: frozenset(),
    UserStatus.ARCHIVED: frozenset(),
}


def assert_transition_allowed(
    current_status: UserStatus, new_status: UserStatus
) -> None:
    """Raise HTTPException(400) when the lifecycle change is not allowed."""
    if new_status == UserStatus.ARCHIVED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use the archive endpoint to archive a member",
        )
    allowed = ALLOWED_STATUS_TRANSITIONS.get(current_status, frozenset())
    if new_status not in allowed:
        if current_status == UserStatus.ARCHIVED:
            detail = "Member is archived; use the reactivate endpoint"
        elif current_status == UserStatus.DECEASED:
            detail = (
                "This member is recorded as deceased. If that was a mistake, "
                "undo it on their profile."
            )
        else:
            valid = ", ".join(sorted(s.value for s in allowed))
            detail = (
                f"Cannot change status from '{current_status.value}' to "
                f"'{new_status.value}'. Allowed: {valid}"
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=detail,
        )


class MemberStatusChangeRequest(RejoinServiceOptions):
    """Request body for changing a member's status.

    The inherited service-credit fields apply only when the change brings a
    dropped member back into membership; they are ignored otherwise.
    """

    new_status: str = Field(
        ..., description="New status value (e.g. 'dropped_voluntary')"
    )
    reason: str | None = Field(None, description="Reason for the status change")
    separation_date: date | None = Field(
        None,
        description=(
            "The day the member left; defaults to today on the department's "
            "calendar. Used only when the change takes a member out of "
            "membership (to dropped or deceased), where it closes their "
            "service stint. It does not move status_changed_at, which records "
            "when the change was made."
        ),
    )
    send_property_return_email: bool = Field(
        True, description="Email the property return report to the member"
    )
    return_deadline_days: int = Field(
        14, ge=1, le=90, description="Days to return property (1-90)"
    )
    custom_instructions: str | None = Field(
        None, description="Extra paragraph added to the letter"
    )


PROPERTY_RETURN_LETTER_FAILED = (
    "The status was changed, but the property return letter could not be "
    "created or emailed. Contact the member about their department property."
)


class MemberStatusChangeResponse(BaseModel):
    """Response after a status change."""

    user_id: str
    previous_status: str
    new_status: str
    property_return_report: dict[str, Any] | None = None
    document_id: str | None = None
    email_sent: bool | None = None
    # The status change stands even when its paperwork could not be made.
    property_return_error: str | None = None
    #: A returning member's old rank and roles went beyond the officer's own
    #: access, so they came back as a regular member without them.
    access_removed: bool = False


async def _limit_returning_access(
    db: AsyncSession, member: User, officer: User
) -> RemovedAccess | None:
    try:
        return await return_within_ceiling(db, member, officer)
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )


async def _finish_removed_access(
    db: AsyncSession, user_id: UUID, officer: User, removed: RemovedAccess
) -> None:
    """After the commit: settle meeting seats and record what was taken away."""
    await EventService(db).settle_seats_after_position_changes()
    await log_audit_event(
        db=db,
        event_type="member_access_removed_on_return",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "rank_removed": removed.rank,
            "roles_removed": removed.positions,
        },
        user_id=str(officer.id),
        username=officer.username,
    )


async def _send_property_return_email(
    *,
    organization_id: str,
    to_emails: list[str],
    cc_emails: list[str],
    report_data: dict[str, Any],
) -> None:
    """Email the member's property-return report as a background task.

    Runs after the response, so it opens its own DB session and reloads the
    organization rather than reusing the request session or a detached ORM
    object. ``EmailService`` is constructed while the session is open so it
    caches the org SMTP config before the session closes. Never raises.
    """
    try:
        from app.services.email_service import EmailService
        from app.services.email_template_service import (
            build_items_list_html,
            build_items_list_text,
        )
        from app.utils.email_attachments import confined_template_attachments

        async for session in database_manager.get_session():
            org = (
                await session.execute(
                    select(Organization).where(Organization.id == organization_id)
                )
            ).scalar_one_or_none()
            from app.models.email_template import EmailTemplateType
            from app.services.email_template_service import EmailTemplateService

            # The officer asked for this email when changing the status, but a
            # department that switched the Member Dropped template off has
            # said it does not send it. The report is still in Documents.
            if await EmailTemplateService(session).is_switched_off(
                organization_id, EmailTemplateType.MEMBER_DROPPED
            ):
                logger.info(
                    "Member dropped email not sent: switched off in org {}",
                    organization_id,
                )
                return
            email_svc = EmailService(org)
            org_name = org.name if org else "Department"

            items = report_data.get("items", [])
            total_val = report_data.get("total_value", 0.0)
            items_html = build_items_list_html(items, total_val, include_condition=True)
            items_text = build_items_list_text(items, total_val, include_condition=True)

            context = {
                "member_name": report_data["member_name"],
                "organization_name": org_name,
                "drop_type_display": report_data["drop_type_display"],
                "reason": report_data.get("reason", ""),
                "effective_date": report_data["effective_date"],
                "return_deadline": report_data["return_deadline"],
                "item_count": str(report_data["item_count"]),
                "total_value": f"{total_val:,.2f}",
                "items_list_html": items_html,
                "items_list_text": items_text,
                "performed_by_name": report_data["performed_by_name"],
                "performed_by_title": report_data["performed_by_title"],
            }

            # (subject, html_body, text_body), once something has rendered.
            rendered: tuple[str, str, str | None] | None = None
            # Resolved while the session is open: the rows are not reachable
            # once it closes, and the send happens after that.
            attachments: list[tuple[str, str]] = []

            # Try loading the admin-configured template (same session).
            try:
                tmpl_svc = EmailTemplateService(session)
                template = await tmpl_svc.get_template(
                    organization_id,
                    EmailTemplateType.MEMBER_DROPPED,
                )
                if template:
                    rendered = tmpl_svc.render(template, context, organization=org)
                    if template.allow_attachments and template.attachments:
                        attachments = confined_template_attachments(
                            template.attachments, organization_id
                        )
            except Exception as tmpl_err:
                logger.warning(
                    "Failed to load member_dropped template, using default: {}",
                    tmpl_err,
                )

            # Fall back to the shipped default, rendered through the same
            # path as a stored template: `member_name`, `reason` and
            # `performed_by_name` are free text an officer or the member
            # controls, and `render()` escapes them for the HTML body (and
            # only there — escaping the plain-text body would corrupt names
            # like "O'Brien"). It also fills the shell's colourway and footer.
            if rendered is None or not rendered[0]:
                rendered = EmailTemplateService.render_default(
                    EmailTemplateType.MEMBER_DROPPED, context, organization=org
                )
            subject, html_body, text_body = rendered

        # Outbound delivery may block for the SMTP timeout. Do it only after
        # the generator has committed and closed the database session so slow
        # mail infrastructure cannot exhaust the connection pool. The
        # message-history row is written afterwards, in a session of its own.
        results: list[bool] = []
        await email_svc.send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            cc_emails=cc_emails if cc_emails else None,
            attachment_paths=attachments or None,
            results_out=results,
        )
        # Empty when email is switched off platform-wide: nothing was sent.
        if results:
            async for log_session in database_manager.get_session():
                await email_svc.record_history(
                    log_session,
                    to_emails=to_emails,
                    subject=subject,
                    cc_emails=cc_emails if cc_emails else None,
                    template_type=EmailTemplateType.MEMBER_DROPPED.value,
                    results=results,
                )
    except Exception as e:
        logger.error(
            "Failed to send property return email in org {}: {}", organization_id, e
        )


@router.patch("/{user_id}/status", response_model=MemberStatusChangeResponse)
async def change_member_status(
    user_id: UUID,
    request: MemberStatusChangeRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
    _stepup: User = Depends(require_stepup),
):
    """
    Change a member's status.

    A member who leaves (dropped or retired) gets a draft past-member record
    in History, linked to their account, when that module is on; one who
    returns has the new period of service added to it.

    A member returning from dropped or retired whose old rank and roles go
    beyond the caller's own access comes back without them, as a regular
    member (`access_removed`).

    When the new status is `dropped_voluntary` or `dropped_involuntary`:
      1. A formal property-return report is generated listing all assigned items
      2. The report is saved to the Documents module (Reports folder)
      3. If send_property_return_email is True, the report is emailed to the member
      4. An audit event is logged

    Requires `members.manage` permission.
    """
    # Validate new_status is a valid UserStatus
    try:
        new_status = UserStatus(request.new_status)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="That is not a member status. Choose one from the list.",
        )

    # Load the target member, locked. The status check and the service-stint
    # write below are a read-then-write (Pitfall #27): two officers dropping
    # the same member at once would both read "active", both close a stint,
    # and the member's service would be counted twice. A locking read, with
    # populate_existing, so the request that waits reads the status the first
    # one committed -- and stops at the "already" check -- rather than the
    # snapshot or identity-map copy from before it.
    #
    # Leaving ACTIVE may remove an administrator, and the continuity guard
    # below locks the organization's administrator scope. Take that first,
    # before this row lock, so every path locks in the same order.
    if new_status not in ACTIVE_ACCOUNT_STATUSES:
        await lock_administrator_continuity(db, str(current_user.organization_id))
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == current_user.organization_id)
        .where(User.deleted_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
        .options(selectinload(User.roles))
    )
    member = ensure_found(result.scalar_one_or_none(), "Member")

    # A status change can take an account out of service (or put one back),
    # so it gets the same ceiling as deleting or resetting it: a member
    # manager may not change the status of someone holding permissions they
    # lack. A return is the exception: it goes ahead without the rank and
    # positions that reach further (owner decision 2026-12-21), removed below.
    if not is_separated(member.status) or is_separated(new_status):
        await _enforce_account_reset_ceiling(
            current_user,
            member,
            db,
            action="member-status-change",
            detail="You cannot change the status of a member with privileges beyond your own.",
        )

    previous_status = (
        member.status.value
        if isinstance(member.status, UserStatus)
        else str(member.status)
    )

    # Prevent no-op
    if member.status == new_status:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Member is already {new_status.value}",
        )

    # Enforce the lifecycle state machine
    assert_transition_allowed(UserStatus(previous_status), new_status)

    # Back into service on probation, if that is where their membership stands.
    # A probationary member already in service is a different act: the officer
    # is ending the probation, and that is honoured.
    if (
        new_status == UserStatus.ACTIVE
        and UserStatus(previous_status) not in ACTIVE_ACCOUNT_STATUSES
    ):
        new_status = await MembershipTierService(db).status_on_return(member)

    # Every status outside ACTIVE_ACCOUNT_STATUSES fails the is_active check
    # that authentication requires, so this endpoint is the cheapest
    # single-request path to locking an organization out of its own admin
    # tools. Probationary is a current status that signs in (pitfall 32), so
    # moving the sole administrator there removes nobody (app-review ORU6-9).
    # Checked after the transition rules: if the change is not a legal one at
    # all, saying so is more useful than explaining who would be left holding
    # the keys.
    if new_status not in ACTIVE_ACCOUNT_STATUSES:
        try:
            await assert_not_last_administrator(
                db,
                str(current_user.organization_id),
                member.id,
                action=f"set to {new_status.value}",
            )
        except LastAdministratorError as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Length of service: leaving closes the current stint, coming back opens
    # a new one. Written before the status changes -- a rejoin infers the end
    # of any unrecorded earlier service from the status being left -- and
    # committed with it, so the history never disagrees with the status.
    history = MemberServiceHistoryService(db)
    previous = UserStatus(previous_status)
    service_credit = None
    standing_change: dict[str, str | None] = {}
    today = await resolve_org_today(db, current_user.organization_id)
    separation_date = None
    history_person_id = None
    removed_access = None
    if not is_separated(previous) and is_separated(new_status):
        separation_date = request.separation_date or today
        if separation_date > today:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The effective date cannot be in the future.",
            )
        try:
            await history.record_separation(
                member,
                new_status,
                separation_date,
                str(current_user.id),
                officer_dated=request.separation_date is not None,
            )
            history_person_id = await HistoryMemberSync(db).member_left(
                member,
                str(current_user.id),
                deceased=new_status == UserStatus.DECEASED,
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
    elif is_separated(previous) and not is_separated(new_status):
        removed_access = await _limit_returning_access(db, member, current_user)
        service_credit = request.service_credit or await history.get_rejoin_default(
            str(current_user.organization_id)
        )
        standing_before = member.member_status
        try:
            await history.record_rejoin(
                member,
                request.rejoin_date or today,
                service_credit,
                str(current_user.id),
                previous_service_end=request.previous_service_end,
                today=today,
                returning_as=new_status,
            )
            await HistoryMemberSync(db).member_returned(
                member, request.rejoin_date or today, str(current_user.id)
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        if member.member_status != standing_before:
            standing_change = {
                "previous_membership_status": standing_before,
                "new_membership_status": member.member_status,
            }

    # Update the status and record when it changed. status_changed_at stays
    # the moment of the change even when the separation is back-dated; the
    # clocks that should run from the day the member left -- the undo-drop
    # window and the property-return reminders -- derive that from the stint
    # closed above (effective_separation_at).
    member.status = new_status
    member.status_changed_at = datetime.now(timezone.utc)
    member.status_change_reason = request.reason
    await sync_cards_with_member_status(
        db,
        organization_id=str(current_user.organization_id),
        user_id=str(member.id),
        member_status=new_status,
        performed_by_id=str(current_user.id),
        performed_by_username=current_user.username,
    )
    closed_ip_exceptions = 0
    if new_status not in CURRENT_MEMBER_STATUSES:
        closed_ip_exceptions = (
            await ip_security_service.close_exceptions_for_departed_member(
                db,
                user_id=str(member.id),
                organization_id=str(current_user.organization_id),
                performed_by=str(current_user.id),
            )
        )
    await db.commit()
    if closed_ip_exceptions:
        await ip_security_service.clear_exception_caches()
    await db.refresh(member)
    if removed_access:
        await _finish_removed_access(db, user_id, current_user, removed_access)

    # Audit log
    await log_audit_event(
        db=db,
        event_type="member_status_changed",
        event_category="user_management",
        severity="warning" if "dropped" in new_status.value else "info",
        event_data={
            "target_user_id": str(user_id),
            "member_name": member.full_name,
            "previous_status": previous_status,
            "new_status": new_status.value,
            "reason": request.reason,
            **({"service_credit": service_credit.value} if service_credit else {}),
            **standing_change,
            **(
                {"separation_date": separation_date.isoformat()}
                if separation_date
                else {}
            ),
            **({"history_person_id": history_person_id} if history_person_id else {}),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # A status the department does not let work shifts means the member
    # cannot work the seats still ahead of them. Hand those back to the
    # roster. Run on every such change, not only on leaving active: it is
    # idempotent, and it also sweeps up anything rostered while the member
    # was already inactive. A suspension keeps them where the department lets
    # suspended members work shifts (app/services/suspension_policy.py).
    # An outreach seat is an event RSVP as well, so where the member may work
    # shifts but not attend events, only those seats are released.
    shift_policy = await load_suspension_policy(db, current_user.organization_id)
    may_work = new_status in shift_policy.shift_statuses()
    if not may_work or new_status not in shift_policy.event_statuses():
        await release_future_shift_commitments(
            db,
            organization_id=str(current_user.organization_id),
            user_id=str(user_id),
            reason=f"status_changed:{new_status.value}",
            performed_by_id=str(current_user.id),
            performed_by_username=current_user.username,
            outreach_only=may_work,
            # A suspension's release follows the saved policy, which a
            # settings save can change between two releases; recheck it, and
            # that the member is still suspended, before each one.
            still_forbidden=(
                suspension_release_check(
                    db, str(current_user.organization_id), str(user_id)
                )
                if new_status == UserStatus.SUSPENDED
                else None
            ),
        )

    response = MemberStatusChangeResponse(
        user_id=str(user_id),
        previous_status=previous_status,
        new_status=new_status.value,
        access_removed=removed_access is not None,
    )

    # --- Auto-generate property return report for drops ---
    if new_status in (UserStatus.DROPPED_VOLUNTARY, UserStatus.DROPPED_INVOLUNTARY):
        from app.services.property_return_service import PropertyReturnService

        # The letter and the departure clearance both count the return
        # deadline from the effective date, so they name the same due day.
        # This is effective_separation_at's moment for a drop recorded now:
        # the recording moved back by the days it was back-dated.
        dropped_at = datetime.now(timezone.utc)
        if separation_date is not None:
            dropped_at -= timedelta(days=(today - separation_date).days)

        # Read now: the rollback below expires both rows.
        organization_id = str(current_user.organization_id)
        officer_id = str(current_user.id)
        prs = PropertyReturnService(db)
        report_data = None
        # The drop is already committed. An error here used to answer the whole
        # request with a failure, so the officer was told a drop that had
        # happened had not.
        try:
            report_data, html_content = await prs.generate_report(
                user_id=str(user_id),
                organization_id=organization_id,
                drop_type=new_status.value,
                performed_by=officer_id,
                return_deadline_days=request.return_deadline_days,
                custom_instructions=request.custom_instructions,
                reason=request.reason,
                effective_date=separation_date,
            )
            doc = await prs.save_as_document(
                organization_id=organization_id,
                member_name=member.full_name,
                html_content=html_content,
                created_by=officer_id,
                member_id=str(user_id),
            )
        except Exception:
            logger.exception("No property return letter for member {}", user_id)
            await db.rollback()
            report_data = None
            response.property_return_error = PROPERTY_RETURN_LETTER_FAILED
        else:
            response.property_return_report = {
                "member_name": report_data["member_name"],
                "drop_type": report_data["drop_type_display"],
                "item_count": report_data["item_count"],
                "total_value": report_data["total_value"],
                "return_deadline": report_data["return_deadline"],
            }
            if doc:
                response.document_id = str(doc.id)

        # Auto-create departure clearance so items can be tracked and resolved
        try:
            from app.services.departure_clearance_service import (
                DepartureClearanceService,
            )

            clearance_svc = DepartureClearanceService(db)
            _clearance, _cl_err = await clearance_svc.initiate_clearance(
                user_id=str(user_id),
                organization_id=organization_id,
                initiated_by=officer_id,
                departure_type=new_status.value,
                return_deadline_days=request.return_deadline_days,
                notes=(
                    "Auto-created from status change to "
                    f"{new_status.value.replace('_', ' ')}"
                ),
                counted_from=dropped_at,
            )
            if _cl_err:
                logger.warning(f"Could not auto-create departure clearance: {_cl_err}")
        except Exception as _e:
            logger.error(f"Failed to auto-create departure clearance: {_e}")

        # Email the report to the member (with configurable CC and personal email)
        if (
            report_data is not None
            and request.send_property_return_email
            and member.email
        ):
            org_result = await db.execute(
                select(Organization).where(
                    Organization.id == current_user.organization_id
                )
            )
            organization = org_result.scalar_one_or_none()

            # Load drop notification settings from organization
            org_settings = (organization.settings or {}) if organization else {}
            drop_notif_config = org_settings.get("member_drop_notifications", {})
            cc_role_names = drop_notif_config.get("cc_roles", ADMIN_NOTIFY_ROLE_SLUGS)
            cc_static_emails = drop_notif_config.get("cc_emails", [])
            include_personal = drop_notif_config.get("include_personal_email", True)

            # Build CC list from roles
            cc_emails = list(cc_static_emails)  # start with static list
            if cc_role_names:
                cc_users_result = await db.execute(
                    select(User)
                    .where(
                        User.organization_id == current_user.organization_id,
                        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                        User.deleted_at.is_(None),
                    )
                    .options(selectinload(User.roles))
                )
                cc_users = cc_users_result.scalars().all()
                for u in cc_users:
                    if holds_any_position(u, cc_role_names):
                        if (
                            u.email
                            and u.email not in cc_emails
                            and u.id != str(user_id)
                        ):
                            cc_emails.append(u.email)

            # Build recipient list — primary email + optionally personal email
            to_emails = [member.email]
            personal_email = getattr(member, "personal_email", None)
            if include_personal and personal_email:
                if personal_email not in to_emails:
                    to_emails.append(personal_email)

            background_tasks.add_task(
                _send_property_return_email,
                organization_id=str(current_user.organization_id),
                to_emails=to_emails,
                cc_emails=cc_emails,
                report_data=report_data,
            )
            response.email_sent = True

    return response


class PropertyReturnPreviewItem(BaseModel):
    """One item the member would be asked to return, as the letter lists it."""

    name: str
    serial_number: str
    asset_tag: str
    condition: str
    value: float
    quantity: int
    # "assigned", "checked_out" or "issued"
    type: str
    # Already on the department's calendar, as the letter prints it.
    assigned_date: str


class PropertyReturnPreviewResponse(BaseModel):
    member_name: str
    item_count: int
    total_value: float
    items: list[PropertyReturnPreviewItem]
    html: str


@router.get(
    "/{user_id}/property-return-report",
    response_model=PropertyReturnPreviewResponse,
)
async def get_property_return_preview(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Preview the property-return report for a member without changing their status.
    Useful for reviewing what items are assigned before performing a drop.

    Read-only: nothing is saved to Documents, no email is sent, no departure
    clearance is opened and the member's status and service history are left
    alone. The items come from the same `PropertyReturnService.generate_report`
    the drop calls, so the preview lists exactly what the drop's letter would
    (CLAUDE.md pitfall #29) -- keep both on that one builder.

    Requires `members.manage` permission, the same grant as the drop.
    """
    from app.services.property_return_service import PropertyReturnService

    # Verify member exists in same org
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == current_user.organization_id)
        .where(User.deleted_at.is_(None))
    )
    ensure_found(result.scalar_one_or_none(), "Member")

    prs = PropertyReturnService(db)
    report_data, html_content = await prs.generate_report(
        user_id=str(user_id),
        organization_id=str(current_user.organization_id),
        drop_type="dropped_voluntary",
        performed_by=str(current_user.id),
    )

    return PropertyReturnPreviewResponse(
        member_name=report_data["member_name"],
        item_count=report_data["item_count"],
        total_value=float(report_data["total_value"]),
        items=[PropertyReturnPreviewItem(**item) for item in report_data["items"]],
        html=html_content,
    )


# ==================== Undo a mistaken drop (W15-3) ====================

# How long after a drop it can still be undone. The action erases the drop
# from the member's service history as though it never happened, which is
# right for a mistake caught soon after and wrong for somebody who really left
# and came back: that is a rejoin, recorded through the status change with its
# gap and its service-credit choice. A week covers "dropped the wrong Smith on
# Friday, noticed on Monday" without turning the undo into a backdating tool.
UNDO_DROP_WINDOW_DAYS = 7

DROPPED_STATUSES = frozenset(
    {UserStatus.DROPPED_VOLUNTARY, UserStatus.DROPPED_INVOLUNTARY}
)

# Where an undone drop may put the member back. Suspended is left out: a
# suspension is imposed by its own action, not restored by an undo.
UNDO_DROP_RESTORE_STATUSES = frozenset({UserStatus.ACTIVE, UserStatus.PROBATIONARY})


class UndoDropAvailability(BaseModel):
    available: bool
    available_until: datetime | None = None
    detail: str | None = None


class UndoDropRequest(BaseModel):
    restore_status: str = Field("active", description="active | probationary")
    reason: str | None = Field(None, max_length=500)


async def _undo_drop_availability(
    db: AsyncSession, member: User
) -> UndoDropAvailability:
    if member.status == UserStatus.DECEASED:
        # No window: a member recorded as deceased by mistake never left, so
        # there is no rejoin to record however late it is noticed.
        return UndoDropAvailability(available=True)
    if member.status not in DROPPED_STATUSES:
        return UndoDropAvailability(
            available=False, detail="Only a dropped member's drop can be undone."
        )
    changed = member.status_changed_at
    if changed is None:
        return UndoDropAvailability(
            available=False,
            detail="This drop has no recorded date, so it cannot be undone. "
            "Change the member's status instead.",
        )

    # The window counts from the drop's effective date, the day the member
    # actually left, not the day an officer recorded it (see
    # effective_separation_at, which the property-return reminders share).
    history = MemberServiceHistoryService(db)
    anchor = effective_separation_at(
        changed,
        await history.list_periods(member.organization_id, member.id),
        UserStatus(member.status),
        await resolve_scheduling_timezone(db, member.organization_id),
    )
    until = anchor + timedelta(days=UNDO_DROP_WINDOW_DAYS)
    if datetime.now(timezone.utc) > until:
        return UndoDropAvailability(
            available=False,
            available_until=until,
            detail=(
                f"A drop can be undone for {UNDO_DROP_WINDOW_DAYS} days. To bring "
                "this member back, change their status: that records a rejoin."
            ),
        )
    return UndoDropAvailability(available=True, available_until=until)


async def _load_member(
    db: AsyncSession, user_id: UUID, organization_id: str, *, for_update: bool
) -> User:
    query = (
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == organization_id)
        .where(User.deleted_at.is_(None))
        # The privilege ceiling reads them.
        .options(selectinload(User.positions))
    )
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    member: User | None = (await db.execute(query)).scalar_one_or_none()
    return ensure_found(member, "Member")


@router.get("/{user_id}/undo-drop", response_model=UndoDropAvailability)
async def get_undo_drop_availability(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Whether this member's drop can still be undone, and until when.

    A member recorded as deceased can be put back at any time.

    Requires `members.manage` permission.
    """
    member = await _load_member(
        db, user_id, current_user.organization_id, for_update=False
    )
    return await _undo_drop_availability(db, member)


@router.post("/{user_id}/undo-drop", response_model=MemberStatusChangeResponse)
async def undo_member_drop(
    user_id: UUID,
    request: UndoDropRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
    _stepup: User = Depends(require_stepup),
):
    """
    Undo a drop made by mistake (W15-3), or a member recorded as deceased.

    Within a week of a drop's effective date, or at any time for a member
    recorded as deceased, puts the member back in the status they should
    have (Active unless told otherwise) and reopens the service stint the drop
    closed, so their length of service runs on as if the drop had not
    happened. Unlike a rejoin, no gap and no new stint are recorded. The History
    record the drop started is removed, unless somebody has worked on it. The
    property return report and any departure clearance the drop created are
    left as they are, for the quartermaster to close.

    Requires `members.manage` permission.
    """
    try:
        restore = UserStatus(request.restore_status)
    except ValueError:
        restore = None
    if restore not in UNDO_DROP_RESTORE_STATUSES:
        allowed = ", ".join(sorted(s.value for s in UNDO_DROP_RESTORE_STATUSES))
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"An undone drop can restore the member to: {allowed}",
        )

    # Locked, populate_existing (Pitfall #27): two officers undoing the same
    # drop at once must not both reopen a stint.
    member = await _load_member(
        db, user_id, current_user.organization_id, for_update=True
    )
    # Undoing a drop puts the member's grants back in service, so it carries
    # the status route's ceiling (ORU2-5).
    await _enforce_account_reset_ceiling(
        current_user,
        member,
        db,
        action="member-undo-drop",
        detail="You cannot restore a member with privileges beyond your own.",
    )
    availability = await _undo_drop_availability(db, member)
    if not availability.available:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=availability.detail
        )

    dropped_as = UserStatus(member.status)
    # First, while the closed stint still holds the date the drop wrote.
    await HistoryMemberSync(db).drop_undone(member, str(current_user.id))
    await MemberServiceHistoryService(db).undo_separation(member, dropped_as)

    if restore == UserStatus.ACTIVE:
        restore = await MembershipTierService(db).status_on_return(member)
    member.status = restore
    member.status_changed_at = datetime.now(timezone.utc)
    member.status_change_reason = request.reason or (
        "Recorded as deceased by mistake"
        if dropped_as == UserStatus.DECEASED
        else "Drop undone"
    )
    await sync_cards_with_member_status(
        db,
        organization_id=str(current_user.organization_id),
        user_id=str(member.id),
        member_status=restore,
        performed_by_id=str(current_user.id),
        performed_by_username=current_user.username,
    )
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="member_drop_undone",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "member_name": member.full_name,
            "undone_status": dropped_as.value,
            "restored_status": restore.value,
            "reason": request.reason,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return MemberStatusChangeResponse(
        user_id=str(user_id),
        previous_status=dropped_as.value,
        new_status=restore.value,
    )


# ==================== Property Return Reminders ====================


@router.post("/property-return-reminders/process")
async def process_property_return_reminders(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Process property-return reminders for the organization.

    Scans all dropped members and sends 30-day and 90-day reminder emails
    to members who still have outstanding inventory items. Each reminder
    type is sent only once per member. Admin/quartermaster users also
    receive a notification for each reminder sent.

    This endpoint is designed to be called daily (via cron, scheduler,
    or manual trigger). Duplicate reminders are prevented automatically.

    Requires `members.manage` permission.
    """
    from app.services.property_return_reminder_service import (
        PropertyReturnReminderService,
    )

    service = PropertyReturnReminderService(db)
    result = await service.process_reminders(
        organization_id=str(current_user.organization_id),
    )
    return result


@router.get("/property-return-reminders/overdue")
async def get_overdue_property_returns(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Get a list of all dropped members who still have outstanding
    inventory items, sorted by oldest drop date first.

    Each entry includes: member name, drop date, days since drop,
    items outstanding with values, and which reminders have been sent.

    Requires `members.manage` permission.
    """
    from app.services.property_return_reminder_service import (
        PropertyReturnReminderService,
    )

    service = PropertyReturnReminderService(db)
    overdue_list = await service.get_overdue_returns(
        organization_id=str(current_user.organization_id),
    )
    return {
        "organization_id": str(current_user.organization_id),
        "overdue_count": len(overdue_list),
        "members": overdue_list,
    }


# ==================== Member Archive & Reactivation ====================


class ArchiveMemberRequest(BaseModel):
    """Request body for manually archiving a dropped member."""

    reason: str | None = Field(None, description="Reason for archiving")


class ReactivateMemberRequest(RejoinServiceOptions):
    """Request body for reactivating an archived member."""

    reason: str | None = Field(None, description="Reason for reactivation")


@router.post("/{user_id}/archive")
async def archive_member(
    user_id: UUID,
    request: ArchiveMemberRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
    _stepup: User = Depends(require_stepup),
):
    """
    Manually archive a dropped member.

    Members are automatically archived when they return all outstanding
    items. This endpoint allows leadership to manually archive a dropped
    member (e.g. items were written off, or the member had no items).

    Only members with a dropped status (`dropped_voluntary` or
    `dropped_involuntary`) can be archived. Use the reactivation
    endpoint to restore an archived member.

    Requires `members.manage` permission.
    """
    # Locked, as status changes, undo-drop and reactivate are: read unlocked,
    # an archive racing a reinstatement wrote ARCHIVED over the restored
    # member and left their service stint open (app-review ORU6-11).
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == current_user.organization_id)
        .where(User.deleted_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
        .options(selectinload(User.positions))
    )
    member = ensure_found(result.scalar_one_or_none(), "Member")

    await _enforce_account_reset_ceiling(
        current_user,
        member,
        db,
        action="member-archive",
        detail="You cannot archive a member with privileges beyond your own.",
    )

    if member.status not in (
        UserStatus.DROPPED_VOLUNTARY,
        UserStatus.DROPPED_INVOLUNTARY,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Only dropped members can be archived. Current status: "
                f"{member.status.value if member.status else 'unknown'}"
            ),
        )

    try:
        await assert_not_last_administrator(
            db,
            str(current_user.organization_id),
            member.id,
            action="archive",
        )
    except LastAdministratorError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    previous_status = member.status.value
    now = datetime.now(timezone.utc)
    member.status = UserStatus.ARCHIVED
    member.archived_at = now
    member.status_changed_at = now
    member.status_change_reason = request.reason or "Manually archived by leadership"
    await sync_cards_with_member_status(
        db,
        organization_id=str(current_user.organization_id),
        user_id=str(member.id),
        member_status=UserStatus.ARCHIVED,
        performed_by_id=str(current_user.id),
        performed_by_username=current_user.username,
    )
    closed_ip_exceptions = (
        await ip_security_service.close_exceptions_for_departed_member(
            db,
            user_id=str(member.id),
            organization_id=str(current_user.organization_id),
            performed_by=str(current_user.id),
        )
    )
    await db.commit()
    if closed_ip_exceptions:
        await ip_security_service.clear_exception_caches()

    # Audit log
    await log_audit_event(
        db=db,
        event_type="member_archived",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "member_name": member.full_name,
            "previous_status": previous_status,
            "new_status": UserStatus.ARCHIVED.value,
            "reason": request.reason or "Manually archived by leadership",
            "archived_by": str(current_user.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    await release_future_shift_commitments(
        db,
        organization_id=str(current_user.organization_id),
        user_id=str(user_id),
        reason="archived",
        performed_by_id=str(current_user.id),
        performed_by_username=current_user.username,
    )

    return {
        "user_id": str(user_id),
        "member_name": member.display_name,
        "previous_status": previous_status,
        "new_status": UserStatus.ARCHIVED.value,
        "archived_at": now.isoformat(),
    }


@router.post("/{user_id}/reactivate")
async def reactivate_member(
    user_id: UUID,
    request: ReactivateMemberRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
    _stepup: User = Depends(require_stepup),
):
    """
    Reactivate an archived member, restoring them to ACTIVE status, or to
    PROBATIONARY when they left while still on probation.

    Use this when a former member returns to the department and needs
    their account restored. The member's full profile history is
    preserved during archiving, so all prior data is still accessible.

    Where their old rank and roles go beyond the caller's own access they
    come back without them, as a regular member (`access_removed`).

    Requires `members.manage` permission.
    """
    from app.services.member_archive_service import reactivate_member as do_reactivate

    member = await _load_member(
        db, user_id, current_user.organization_id, for_update=True
    )
    # Removed in the same transaction the reactivation commits, under the row
    # lock taken here. A member who turns out not to be archived is refused
    # below, and nothing is saved.
    removed_access = (
        await _limit_returning_access(db, member, current_user)
        if member.status == UserStatus.ARCHIVED
        else None
    )

    async with handle_service_errors("Failed to reactivate member"):
        outcome = await do_reactivate(
            db=db,
            user_id=str(user_id),
            organization_id=str(current_user.organization_id),
            reactivated_by=str(current_user.id),
            reason=request.reason,
            service_credit=request.service_credit,
            rejoin_date=request.rejoin_date,
            previous_service_end=request.previous_service_end,
        )

    if removed_access:
        await _finish_removed_access(db, user_id, current_user, removed_access)
    return {**outcome, "access_removed": removed_access is not None}


@router.get("/archived")
async def get_archived_members(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    List all archived members in the organization.

    Returns archived members sorted by archive date (most recent first).
    Useful for leadership to review former members for legal requests
    or to identify members eligible for reactivation.

    Requires `members.manage` permission.
    """
    result = await db.execute(
        select(User)
        .where(
            User.organization_id == current_user.organization_id,
            User.status == UserStatus.ARCHIVED,
            User.deleted_at.is_(None),
        )
        .order_by(User.archived_at.desc())
    )
    members = result.scalars().all()

    return {
        "organization_id": str(current_user.organization_id),
        "archived_count": len(members),
        "members": [
            {
                "user_id": str(m.id),
                "name": m.display_name,
                "email": m.email,
                "membership_number": m.membership_number,
                "rank": m.rank,
                "archived_at": m.archived_at.isoformat() if m.archived_at else None,
                "status_change_reason": m.status_change_reason,
            }
            for m in members
        ],
    }


# ==================== Status Change Reason ====================


class StatusChangeRecord(BaseModel):
    """A member's most recent status change, as recorded on their account."""

    user_id: str
    status: str
    status_changed_at: datetime | None = None
    status_change_reason: str | None = None
    # The statuses PATCH /status will accept from this one, so the dialog
    # offers what the server takes rather than a copy of the rules (W11-14).
    allowed_next_statuses: list[str] = Field(default_factory=list)


class StatusChangeReasonUpdate(BaseModel):
    reason: str | None = Field(
        None,
        max_length=2000,
        description="The corrected reason; blank or null clears it",
    )


def _status_change_record(member: User) -> StatusChangeRecord:
    allowed = ALLOWED_STATUS_TRANSITIONS.get(UserStatus(member.status), frozenset())
    return StatusChangeRecord(
        user_id=str(member.id),
        status=getattr(member.status, "value", member.status),
        status_changed_at=member.status_changed_at,
        status_change_reason=member.status_change_reason,
        # In the enum's own order, which is the order the dialog lists them.
        allowed_next_statuses=[s.value for s in UserStatus if s in allowed],
    )


@router.get("/{user_id}/status-change", response_model=StatusChangeRecord)
async def get_status_change(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    When this member's status last changed, and the reason recorded for it.

    Requires `members.manage` permission.
    """
    member = await _load_member(
        db, user_id, current_user.organization_id, for_update=False
    )
    return _status_change_record(member)


@router.patch("/{user_id}/status-change-reason", response_model=StatusChangeRecord)
async def update_status_change_reason(
    user_id: UUID,
    request: StatusChangeReasonUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Correct the reason recorded for this member's most recent status change.

    Only the wording changes: the status, when it changed, and anything the
    change set in motion (service history, the property return report, the
    undo-drop window) are untouched. The reason as first written stays in the
    audit log's original `member_status_changed` entry, and this edit is
    logged alongside it with both versions.

    Requires `members.manage` permission.
    """
    member = await _load_member(
        db, user_id, current_user.organization_id, for_update=True
    )
    # A reason belongs to a change. With none on record there is nothing for
    # it to explain, and storing one would read as though a change happened.
    if member.status_changed_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This member has no recorded status change to give a reason for.",
        )

    previous_reason = member.status_change_reason
    new_reason = (request.reason or "").strip() or None
    if new_reason != previous_reason:
        member.status_change_reason = new_reason
        await db.commit()
        await db.refresh(member)
        await log_audit_event(
            db=db,
            event_type="member_status_reason_updated",
            event_category="user_management",
            severity="info",
            event_data={
                "target_user_id": str(member.id),
                "member_name": member.full_name,
                "status": getattr(member.status, "value", member.status),
                "previous_reason": previous_reason,
                "new_reason": new_reason,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return _status_change_record(member)


# ==================== Membership Tier Management ====================


class MembershipTypeChangeRequest(BaseModel):
    """Request body for changing a member's membership tier."""

    membership_type: str = Field(
        ...,
        min_length=1,
        max_length=50,
        description="New tier ID (e.g. 'senior', 'life')",
    )
    reason: str | None = Field(None, description="Reason for the tier change")

    @field_validator("membership_type")
    @classmethod
    def _not_retired(cls, value: str) -> str:
        if value.strip().lower() == MemberStatus.RETIRED:
            raise ValueError(RETIRED_IS_A_MARK)
        return value


@router.patch("/{user_id}/membership-type")
async def change_membership_type(
    user_id: UUID,
    request: MembershipTypeChangeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Change a member's membership tier.

    Leadership can promote or adjust a member's tier (e.g. probationary -> active,
    active -> life). The available tiers are configured in Organization Settings >
    membership_tiers.

    Requires `members.manage` permission.
    """
    # Validate the tier exists in org settings. Locked (Pitfall #27): this is
    # the same read-then-write shape as a capacity check, racing against
    # PUT /membership-tiers/config's own removal validation. Under InnoDB's
    # default REPEATABLE READ, a plain SELECT here would still be the
    # transaction's first read of the Organization row, but only a locking
    # read is guaranteed current if the two transactions interleave —
    # without it, this member can be set to a tier id that
    # update_membership_tier_config's own "occupied_and_gone" check missed
    # because this write hadn't committed yet, landing a member on a tier
    # that no longer exists in either transaction's eventual view of the
    # config.
    #
    # Taken BEFORE the member row lock below: Organization, then member, is
    # the order MembershipTierService.advance_all uses for its whole scan
    # (USR-10a). The opposite order here would let this request hold a member
    # the scan is waiting on while waiting on the Organization the scan holds.
    #
    # A move to the administrative class clears the member's rank, which the
    # continuity guard below checks; its lock comes before every row lock.
    if is_administrative(None, request.membership_type):
        await lock_administrator_continuity(db, str(current_user.organization_id))
    org_result = await db.execute(
        select(Organization)
        .where(Organization.id == current_user.organization_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    organization = ensure_found(org_result.scalar_one_or_none(), "Organization")

    # Locked, and locked here rather than only in the profile endpoint: this is
    # the other half of the same read-then-write. A request setting a rank and
    # this one setting the class to administrative can otherwise both read an
    # operational, rankless member, both pass, and each write only its own
    # column — leaving the row administrative *and* ranked. Both writers have to
    # take the lock or neither is serialized.
    #
    # populate_existing alongside the lock for the same reason as the profile
    # endpoint: a self-change shares this request's session with whatever
    # already loaded the caller's User row, and expire_on_commit=False leaves
    # that instance in the identity map -- without this a re-SELECT under the
    # lock can still return pre-lock column values.
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == current_user.organization_id)
        .where(User.deleted_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
        .options(selectinload(User.positions))
    )
    member = ensure_found(result.scalar_one_or_none(), "Member")
    if member.retired_on is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=RETURN_THEM_FIRST
        )

    tier_config = (organization.settings or {}).get("membership_tiers", {})
    valid_tier_ids = [t["id"] for t in tier_config.get("tiers", [])]
    # This column holds TWO vocabularies, so gating on one of them rejects half
    # of what it legitimately stores. `split_membership_type` spells it out:
    # `membership_type` carries the legacy class/status words AND
    # org-configurable tier ids.
    #
    # Gating on tiers alone made the rank-clearing below dead code. Nothing
    # in `valid_tier_ids` can ever satisfy `is_administrative` -- the one value
    # that does is "administrative", which this check was rejecting -- so the
    # enforcement that an administrative member drops the rank whose default
    # permissions union into their effective set never ran here. It survived
    # only for an organization with no ladder configured, because the
    # `valid_tier_ids and` guard skips the check entirely for those.
    accepted = set(valid_tier_ids) | LEGACY_MEMBERSHIP_TYPES
    # Still allow anything when no tiers are configured (freeform).
    if valid_tier_ids and request.membership_type not in accepted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "That membership tier is not on the department's list. It may "
                "have been removed; reload the page and choose another."
            ),
        )

    previous_type = member.membership_type or "active"
    if previous_type == request.membership_type:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The member is already at that membership tier.",
        )
    try:
        refuse_excusing_own_dues(
            organization.settings, member, current_user.id, request.membership_type
        )
    except SeparationOfDutiesError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
        ) from e

    now = datetime.now(timezone.utc)
    member.membership_type = request.membership_type
    member.membership_type_changed_at = now

    # An administrative member holds no operational rank. A rank is not
    # decoration — its default permissions are unioned into the member's
    # effective set — so leaving one behind would keep chain-of-command
    # authority live on somebody this call just moved out of the chain.
    #
    # The class has to be derived from the new value rather than read off
    # `member.member_class`: `_reconcile_membership` runs at flush, so the
    # column still holds the pre-change class at this point.
    previous_rank = member.rank
    cleared_rank = None
    if previous_rank and is_administrative(None, request.membership_type):
        # The sole administrator's access can rest on that rank alone, and
        # clearing it left nobody able to manage members (app-review ORU6-2).
        try:
            await assert_rank_change_retains_administrator(
                db,
                str(current_user.organization_id),
                member,
                None,
                action="move to the administrative class",
            )
        except LastAdministratorError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)
            ) from e
        member.rank = None
        cleared_rank = previous_rank

    # Applied here as well as at flush so the audit entry below can say what
    # moved. The flush listener finds nothing left to do. The standing is
    # passed explicitly because the ladder column is filled at flush, so the
    # stored one is still the rung the member is leaving.
    status_change = sync_account_status_with_membership(
        member,
        now=now,
        member_status=canonical_member_status(request.membership_type),
        ranks_as_by_tier=MembershipTierService.ranks_as_by_tier(organization),
    )

    await db.commit()

    await log_audit_event(
        db=db,
        event_type="membership_type_changed",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(user_id),
            "member_name": member.full_name,
            "previous_type": previous_type,
            "new_type": request.membership_type,
            "reason": request.reason,
            "cleared_rank": cleared_rank,
            **(
                {"previous_status": status_change[0], "new_status": status_change[1]}
                if status_change
                else {}
            ),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    if status_change:
        # Its own entry too, so the member's status history reads the move
        # the same way it reads one made from the Change Status dialog.
        await log_audit_event(
            db=db,
            event_type="member_status_changed",
            event_category="user_management",
            severity="info",
            event_data={
                "target_user_id": str(user_id),
                "member_name": member.full_name,
                "previous_status": status_change[0],
                "new_status": status_change[1],
                "reason": f"{STATUS_FOLLOWS_MEMBERSHIP_REASON} '{request.membership_type}'",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return {
        "user_id": str(user_id),
        "member_name": member.display_name,
        "previous_membership_type": previous_type,
        "new_membership_type": request.membership_type,
        "changed_at": now.isoformat(),
        "account_status": (
            member.status.value
            if isinstance(member.status, UserStatus)
            else member.status
        ),
    }


@router.post("/advance-membership-tiers")
async def advance_membership_tiers(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Auto-advance all eligible members to their next membership tier.

    Scans every active/probationary member, calculates their years of
    service from `hire_date`, and promotes them to the highest tier they
    qualify for based on the organization's `membership_tiers` settings.
    A tier with `requires_confirmation` is never reached this way: see
    `GET /membership-tiers/advancements`.

    This endpoint is idempotent and designed to be called periodically
    (e.g. daily, monthly, or on-demand by leadership).

    Requires `members.manage` permission.
    """
    service = MembershipTierService(db)
    result = await service.advance_all(
        organization_id=str(current_user.organization_id),
        performed_by=str(current_user.id),
    )
    return result


@router.get(
    "/membership-tiers/advancements",
    response_model=TierAdvancementsResponse,
)
async def list_tier_advancements(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Members who meet the years, hours or calls for a tier an officer confirms.

    A member set aside with "Not now" is included with a `deferral`, so the
    screen can list them apart and put them back.

    **Requires permission: members.manage**
    """
    organization_id = str(current_user.organization_id)
    organization = ensure_found(
        (
            await db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
        ).scalar_one_or_none(),
        "Organization",
    )
    waiting = await MembershipTierService(db).list_awaiting_confirmation(
        organization_id
    )
    officer_ids = {
        w.deferral.deferred_by for w in waiting if w.deferral and w.deferral.deferred_by
    }
    officers: dict[str, str] = {}
    if officer_ids:
        rows = await db.execute(
            select(User).where(
                User.id.in_(officer_ids), User.organization_id == organization_id
            )
        )
        officers = {str(u.id): u.display_name for u in rows.scalars().all()}
    return TierAdvancementsResponse(
        as_of=await resolve_org_today(db, organization_id),
        has_confirmed_tier=any(
            tier.get("requires_confirmation")
            for tier in configured_tiers(organization.settings)
        ),
        members=[
            TierAdvancement(
                user_id=str(w.member.id),
                name=w.member.display_name,
                membership_number=w.member.membership_number,
                current_tier=str(w.current_tier.get("name") or w.current_tier["id"]),
                tier_id=str(w.tier["id"]),
                tier_name=str(w.tier.get("name") or w.tier["id"]),
                years_required=int(w.tier.get("years_required") or 0),
                credited_years=w.credited_years,
                hours_required=w.tier.get("hours_required"),
                calls_required=w.tier.get("calls_required"),
                criteria_match=w.tier.get("criteria_match") or "all",
                credited_hours=w.totals.hours if w.totals else None,
                credited_calls=w.totals.calls if w.totals else None,
                hire_date=w.member.hire_date,
                deferral=(
                    TierDeferralInfo(
                        note=w.deferral.note,
                        by_name=officers.get(str(w.deferral.deferred_by)),
                        deferred_at=w.deferral.deferred_at,
                    )
                    if w.deferral
                    else None
                ),
            )
            for w in waiting
        ],
    )


@router.post("/{user_id}/tier-advancement", response_model=TierConfirmResponse)
async def confirm_tier_advancement(
    user_id: UUID,
    request: TierConfirmRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Confirm a member at the tier they have the years for.

    `granted_on` is the date the department granted it, today or earlier. A
    voting waiting period counts from it only when the caller also manages
    elections; otherwise the wait counts from the confirmation.

    **Requires permission: members.manage**
    """
    async with handle_service_errors("Failed to confirm the membership tier"):
        try:
            entry = await MembershipTierService(db).confirm_tier(
                str(current_user.organization_id),
                str(user_id),
                request.tier_id,
                request.granted_on,
                request.note,
                current_user,
            )
        except LookupError as e:
            raise HTTPException(status.HTTP_404_NOT_FOUND, str(e)) from e
    return TierConfirmResponse(
        user_id=str(user_id),
        previous_tier=entry["previous_tier"],
        new_tier=entry["new_tier"],
        granted_on=request.granted_on,
    )


@router.post(
    "/{user_id}/tier-advancement/deferral", status_code=status.HTTP_204_NO_CONTENT
)
async def defer_tier_advancement(
    user_id: UUID,
    request: TierDeferRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
) -> None:
    """
    Say "Not now": the member leaves the waiting list until put back.

    **Requires permission: members.manage**
    """
    async with handle_service_errors("Failed to set the member aside"):
        try:
            await MembershipTierService(db).defer_tier(
                str(current_user.organization_id),
                str(user_id),
                request.tier_id,
                request.note,
                current_user,
            )
        except LookupError as e:
            raise HTTPException(status.HTTP_404_NOT_FOUND, str(e)) from e


@router.delete(
    "/{user_id}/tier-advancement/deferral/{tier_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def resume_tier_advancement(
    user_id: UUID,
    tier_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
) -> None:
    """
    Put a member set aside with "Not now" back on the waiting list.

    **Requires permission: members.manage**
    """
    async with handle_service_errors("Failed to put the member back on the list"):
        try:
            await MembershipTierService(db).resume_tier(
                str(current_user.organization_id), str(user_id), tier_id, current_user
            )
        except LookupError as e:
            raise HTTPException(status.HTTP_404_NOT_FOUND, str(e)) from e


class MembershipTierName(BaseModel):
    """A rung of the department's ladder as every member may see it."""

    id: str
    name: str
    #: The built-in status the tier counts as, when the department set one.
    ranks_as: str | None = None


class MembershipTierNamesResponse(BaseModel):
    tiers: list[MembershipTierName]


@router.get(
    "/membership-tiers/names",
    response_model=MembershipTierNamesResponse,
)
async def get_membership_tier_names(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The department's membership tier names, in ladder order.

    Ids, display names and which built-in status each counts as, for any
    signed-in member (owner decision 2026-11-01, "Expose names read-only"): without them a member's directory
    filter and profile used the built-in labels ("Regular member") and had no
    entry at all for a department tier such as Senior. Advancement years,
    benefits and occupancy stay behind `members.manage` on
    `GET /membership-tiers/config`, which this mirrors -- including the
    shipped ladder for an organization that has not saved one, so a member
    and an officer read the same names.

    **Requires: an authenticated member of the organization.**
    """
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    organization = ensure_found(org_result.scalar_one_or_none(), "Organization")
    settings = organization.settings or {}
    section = (
        settings
        if "membership_tiers" in settings
        else {"membership_tiers": MembershipTierSettings().model_dump()}
    )
    ranks_as = ranks_as_from_tiers(configured_tiers(section))
    return MembershipTierNamesResponse(
        tiers=[
            MembershipTierName(
                id=str(tier["id"]),
                name=str(tier.get("name") or tier["id"]),
                ranks_as=ranks_as.get(canonical_member_status(tier["id"]) or ""),
            )
            for tier in configured_tiers(section)
            if tier.get("id")
        ]
    )


@router.get("/membership-tiers/config")
async def get_membership_tier_config(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Get the current membership tier configuration.

    Returns all tiers with their benefits (training exemptions, voting rules,
    attendance requirements, etc.).

    **Requires permission: members.manage**
    """
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    organization = ensure_found(org_result.scalar_one_or_none(), "Organization")

    settings = organization.settings or {}
    # An organization onboarded before the ladder was seeded at creation has no
    # `membership_tiers` key at all, and spreading that returned nothing but the
    # counts -- so the editor showed "No tiers configured" under its own copy
    # about the arrangement we ship, and a department could finish setup with no
    # ladder while every reader quietly answered "no" to whatever it was asked.
    #
    # Keyed on the section being absent, not on it being empty: a department
    # that deliberately saved a ladder with no rungs made a decision, and
    # resurrecting the defaults over it would be the same overreach in the other
    # direction.
    configured = "membership_tiers" in settings
    tier_config = (
        settings["membership_tiers"]
        if configured
        else MembershipTierSettings().model_dump()
    )
    return {
        **tier_config,
        # Whether the ladder above is stored or merely proposed.
        #
        # Synthesizing the defaults is what stops the editor reading "No tiers
        # configured" under its own copy about the arrangement we ship. But
        # `MembershipTierService._load_tiers` reads the stored section, and for
        # an organization that has none it still sees nothing — so advancement
        # does not run and no benefit applies. An editor that presented the
        # synthesized ladder as clean would show settings as current that no
        # reader honours, which is the same false report the fallback was added
        # to fix, moved one step along.
        #
        # Reported rather than written here: a GET does not persist. The editor
        # opens dirty on this and Save is what makes it real.
        "is_saved": configured,
        # How many members currently sit on each tier, so the editor can say so
        # beside the rung and refuse to remove one that is occupied. Reported
        # rather than left to the client to work out: `membership_type` also
        # holds the legacy non-tier values, and counting them as tiers is how
        # you get an editor that offers to delete "administrative".
        "member_counts": _counts_by_tier_id(
            await _tier_member_counts(db, str(current_user.organization_id)),
            [t.get("id") for t in tier_config.get("tiers", []) if t.get("id")],
        ),
    }


def _counts_by_tier_id(
    counts_by_standing: dict[str, int], tier_ids: list[str]
) -> dict[str, int]:
    """Re-key an occupancy count by the ladder's own tier ids.

    The editor reads ``member_counts[tier.id]``, and the shipped ladder spells
    its second rung ``active`` where the column stores ``regular``. Standings
    no rung claims (``honorary``, ``retired``) are reported under their own
    name so the editor can still see them.
    """
    by_tier: dict[str, int] = {}
    claimed: set[str] = set()
    for tier_id in tier_ids:
        standing = canonical_member_status(tier_id)
        if standing is None:
            continue
        by_tier[str(tier_id)] = counts_by_standing.get(standing, 0)
        claimed.add(standing)
    for standing, count in counts_by_standing.items():
        if standing not in claimed:
            by_tier[standing] = count
    return by_tier


async def _tier_member_counts(db: AsyncSession, organization_id: str) -> dict[str, int]:
    """Members per ladder standing, in canonical spelling, for the whole roster.

    Keyed on ``member_status`` because that is where a tier id lives for every
    class of member: an administrative member on the ``senior`` rung derives a
    legacy ``membership_type`` of ``administrative``, and a count keyed on the
    legacy column could not see them standing on the rung about to be removed.
    A row written before the ladder column existed is counted by the standing
    fused into its legacy value.

    Deleted members are excluded; every other status is counted. A retired or
    archived member still holds a tier, and removing the rung out from under
    them rewrites a historical record — ``split_membership_type`` returns
    ``(None, None)`` for a value it does not recognise rather than guessing, so
    they would fall out of the operational body and the electorate with nothing
    reporting it.

    Deliberately a plain read, not a locking one. `update_membership_tier_config`
    locks the organization row in a fresh transaction before calling this, and
    every writer of a tier — `change_membership_type` and
    `MembershipTierService.advance_all`, which holds that lock for its whole
    scan (USR-10a) — takes the same lock first and commits before releasing
    it. So the snapshot this read is answered from, taken after the lock is
    granted, already holds every such write. A locking count would instead
    take a row lock on every member, after the organization lock, against
    writers that lock a member first.
    """
    result = await db.execute(
        select(User.member_status, User.membership_type, func.count(User.id))
        .where(
            User.organization_id == organization_id,
            User.deleted_at.is_(None),
        )
        .group_by(User.member_status, User.membership_type)
    )
    counts: dict[str, int] = {}
    for member_status, membership_type, count in result.all():
        standing = canonical_member_status(member_status)
        if standing is None:
            standing = split_membership_type(membership_type)[1]
        if standing is None:
            standing = canonical_member_status(membership_type)
        if standing is None:
            continue
        counts[standing] = counts.get(standing, 0) + int(count)
    return counts


def _dues_right_changes(settings: Any, tiers: list[dict]) -> dict[str, dict[str, bool]]:
    """The tiers whose "No dues" right a save turns on or off, by tier id."""

    def excused(ladder: list[dict]) -> dict[str, bool]:
        return {
            str(t.get("id")): tier_benefits(t).get("dues_exempt") is True
            for t in ladder
        }

    was, now = excused(configured_tiers(settings)), excused(tiers)
    return {
        tier_id: {"from": was.get(tier_id, False), "to": now.get(tier_id, False)}
        for tier_id in sorted(was.keys() | now.keys())
        if was.get(tier_id, False) != now.get(tier_id, False)
    }


def _entry_criteria(tier: dict) -> tuple:
    """What a member needs to reach ``tier``, for telling two saves apart."""
    asks_more = uses_totals(tier)
    return (
        int(tier.get("years_required") or 0),
        int(tier.get("hours_required") or 0),
        int(tier.get("calls_required") or 0),
        # With one thing asked, "any" and "all" are the same rule.
        (tier.get("criteria_match") or "all") if asks_more else "all",
    )


def _advancement_rules(section: Any) -> list[tuple]:
    """Everything about a ladder that decides who the monthly run moves."""
    return sorted(
        (
            int(t.get("sort_order") or 0),
            str(t.get("id")),
            *_entry_criteria(t),
            bool(t.get("requires_confirmation")),
        )
        for t in configured_tiers({"membership_tiers": section})
    )


def _no_dues_entry_changes(settings: Any, tiers: list[dict]) -> list[str]:
    """The tiers that pay no dues, before and after a save, whose criteria or
    officer confirmation it changes: who is excused, by another setting."""

    def entry(ladder: list[dict]) -> dict[str, tuple]:
        return {
            str(t.get("id")): (
                *_entry_criteria(t),
                bool(t.get("requires_confirmation")),
            )
            for t in ladder
            if tier_benefits(t).get("dues_exempt") is True
        }

    was, now = entry(configured_tiers(settings)), entry(tiers)
    names = {str(t.get("id")): str(t.get("name") or t.get("id")) for t in tiers}
    return [
        names[tier_id]
        for tier_id in now
        if tier_id in was and was[tier_id] != now[tier_id]
    ]


def _automatic_no_dues(section: Any, years: set[int]) -> dict[str, set[tuple]]:
    """Per membership status a member may hold: the ``(years of service, tier id)`` at
    which the monthly run moves them onto a tier that pays no dues."""
    ladder = [
        {
            **t,
            "id": str(t.get("id")),
            "years_required": int(t.get("years_required") or 0),
            "sort_order": int(t.get("sort_order") or 0),
        }
        for t in configured_tiers({"membership_tiers": section})
    ]
    standing = {t["id"]: canonical_member_status(t["id"]) or t["id"] for t in ladder}
    reached: dict[str, set[tuple]] = {held: set() for held in standing.values()}
    if not ladder or not section.get("auto_advance", True):
        return reached
    for start in ladder:
        for served in years:
            target = MembershipTierService.next_rungs(ladder, start, served)[0]
            if target and tier_benefits(target).get("dues_exempt") is True:
                reached[standing[start["id"]]].add((served, target["id"]))
    return reached


def _newly_automatic_no_dues(
    settings: Any, section: dict, counts: dict[str, int]
) -> str | None:
    """The tier that pays no dues a save would start moving members onto.

    Asks the advancement rule itself rather than listing settings: the
    automatic switch, the order of the tiers and the confirmation on a tier
    below all decide who gets there. Members holding a status that was not on
    the ladder (``counts``) could not advance at all until the save adds it. A
    tier added for a status nobody holds is compared with every tier there was,
    since members can only be moved onto it from one of those.
    """
    names = {
        str(t["id"]): str(t["name"])
        for t in section["tiers"]
        if tier_benefits(t).get("dues_exempt") is True
    }
    if not names:
        return None
    stored = (settings or {}).get("membership_tiers") or {}
    # The comparison below tries each length of service. Hours and calls would
    # multiply that past what one save should cost, so on a ladder that uses
    # them any change to who advances is taken as one that could.
    if any(uses_totals(t) for t in [*configured_tiers(settings), *section["tiers"]]):
        unchanged = section.get("auto_advance", True) == stored.get(
            "auto_advance", True
        ) and _advancement_rules(section) == _advancement_rules(stored)
        automatic = [
            str(t["name"])
            for t in section["tiers"]
            if str(t["id"]) in names and not t.get("requires_confirmation")
        ]
        if unchanged or not section.get("auto_advance", True) or not automatic:
            return None
        return automatic[0]
    years = {
        int(t.get("years_required") or 0)
        for t in [*configured_tiers(settings), *section["tiers"]]
    }
    before = _automatic_no_dues(stored, years)
    anywhere = set().union(*before.values())
    for held, now in _automatic_no_dues(section, years).items():
        was = before.get(held, set() if counts.get(held) else anywhere)
        for _, tier_id in sorted(now - was):
            return names[tier_id]
    return None


@router.put("/membership-tiers/config")
async def update_membership_tier_config(
    config: dict,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Update membership tier configuration.

    The training officer, compliance officer, or secretary can edit the
    membership requirements for each tier/stage including:
    - `voting_eligible` — whether members at this tier can vote
    - `voting_requires_meeting_attendance` — require attendance % to vote
    - `voting_min_attendance_pct` — minimum attendance percentage (e.g. 50.0)
    - `voting_attendance_period_months` — look-back window for attendance
    - `training_exempt` / `training_exempt_types` — training exemptions
    - `can_hold_office` — office eligibility
    - `years_required` — years of service to reach the tier
    - `hours_required` / `calls_required` — total hours and calls to reach it
    - `criteria_match` — whether a member needs `all` of them or `any`

    **Requires permission: members.manage**
    """
    # Locked (Pitfall #27): serializes against change_membership_type's own
    # locking read of this same row. The "occupied_and_gone" check below
    # counts members against *this* transaction's view of the roster, and
    # that count is only trustworthy if a concurrent membership-type change
    # can't land a member on a tier this request is about to remove between
    # the count and the commit — which is exactly what an unlocked read here
    # would allow.
    #
    # The lock alone is not enough, because the count below is a plain read and
    # InnoDB answers a plain read from the snapshot taken at the transaction's
    # FIRST plain read — the auth dependency's own User lookup, before this
    # handler ran. A tier change or an advance_all scan (which holds this lock
    # for its whole run, USR-10a) that committed while this request waited for
    # the lock is invisible to that snapshot, and the occupied tier would be
    # removed anyway. Ending the read-only transaction here makes the lock the
    # first statement of a new one, so the count's snapshot is taken after the
    # lock is granted and sees every write the lock serialized against —
    # without taking per-member locks, whose order against the member-first
    # writers is what made a locking count unsafe.
    await db.commit()
    org_result = await db.execute(
        select(Organization)
        .where(Organization.id == current_user.organization_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    organization = ensure_found(org_result.scalar_one_or_none(), "Organization")

    # Validated by the model that defines the shape, not by hand. The ad-hoc
    # checks this replaces covered two fields of nine and let everything else
    # through verbatim: a `years_required` of -1, a `voting_attendance_period_months`
    # of 0, an unknown benefit key. Every reader is defensive `.get()` calls, so
    # a malformed rung does not raise — it silently answers "no" to whatever it
    # was asked, and the member is quietly out of the electorate.
    #
    # `member_counts` is reported by the GET and is not part of the stored
    # config; accepting it back would persist a snapshot that is wrong the
    # moment anyone joins.
    # `member_counts` and `is_saved` are both reported by the GET and neither is
    # part of the stored config: the first is a count of the roster, wrong the
    # moment anyone joins, and the second is a statement about whether this very
    # section exists. Storing either would be storing an answer about the
    # storage.
    submitted = {
        k: v for k, v in config.items() if k not in {"member_counts", "is_saved"}
    }
    try:
        validated = MembershipTierSettings.model_validate(submitted)
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid membership tier configuration: {exc.errors()[0]['msg']}",
        )

    tiers = [tier.model_dump() for tier in validated.tiers]

    # One pass, not a rescan of the whole list per tier: this endpoint is
    # reachable directly and `tiers` is only bounded by the schema's max_length.
    duplicate_ids = sorted(
        tier_id
        for tier_id, count in Counter(t["id"] for t in tiers).items()
        if count > 1
    )
    if duplicate_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Duplicate tier ids: {', '.join(duplicate_ids)}",
        )

    # Two ids can be one stored standing: "active", "regular" and
    # "administrative" are all kept as regular. Every reader then finds the
    # lower rung, so nobody could ever stand on the upper one.
    by_standing: dict[str, dict] = {}
    for tier in tiers:
        first = by_standing.setdefault(canonical_member_status(tier["id"]) or "", tier)
        if first is not tier:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"'{first['name']}' and '{tier['name']}' are stored as the "
                    "same membership status, so members could not be told apart "
                    "on them. Remove one, or add it again under another name."
                ),
            )

    # `sort_order` and `years_required` have to climb together, because two
    # different readers use one each and they must not disagree.
    # `resolve_tier` returns the qualifying rung with the greatest `sort_order`,
    # while qualification itself is by `years_required` -- so a ladder where a
    # lower threshold sits above a higher one makes the monthly `advance_all`
    # *demote*: reorder Life above Senior and a 25-year Life member qualifies
    # for both, resolves to Senior because its sort_order is now greater, and
    # is rewritten overnight. Nothing raises, and the member finds out at the
    # next election.
    #
    # Refused here rather than silently rewriting either field: which one the
    # department meant is not something to guess -- moving the rung and moving
    # the threshold are different intentions.
    #
    # A tier reached by hours or calls alone has no years to compare.
    by_order = sorted(
        (t for t in tiers if t["years_required"] or not uses_totals(t)),
        key=lambda t: t.get("sort_order", 0),
    )
    for higher, lower in zip(by_order, by_order[1:]):
        if lower.get("years_required", 0) < higher.get("years_required", 0):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"'{lower.get('name') or lower.get('id')}' is above "
                    f"'{higher.get('name') or higher.get('id')}' in the ladder but "
                    f"needs fewer years of service "
                    f"({lower.get('years_required', 0)} vs "
                    f"{higher.get('years_required', 0)}). Members are advanced by "
                    "years of service, so this order would move a long-serving "
                    "member down. Reorder the tiers or change their years."
                ),
            )

    # Excusing one member from dues takes finance.manage, so excusing a whole
    # tier does too.
    dues_changes = _dues_right_changes(organization.settings, tiers)
    if dues_changes and not user_has_permission(current_user, "finance.manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Changing which tiers pay no dues takes the Manage finances "
                "permission. Ask your Treasurer to change it, or put No dues "
                "back as it was and save the rest."
            ),
        )

    entry_changes = _no_dues_entry_changes(organization.settings, tiers)
    if entry_changes and not user_has_permission(current_user, "finance.manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"{entry_changes[0]} pays no dues, so changing its years of "
                "service, hours, calls or officer confirmation takes the Manage finances "
                "permission. Ask your Treasurer to change it, or put it back as "
                "it was and save the rest."
            ),
        )

    counts = await _tier_member_counts(db, str(current_user.organization_id))
    newly_automatic = _newly_automatic_no_dues(
        organization.settings,
        {"auto_advance": validated.auto_advance, "tiers": tiers},
        counts,
    )
    if newly_automatic and not user_has_permission(current_user, "finance.manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"{newly_automatic} pays no dues, and this change would let members "
                "advance onto it automatically who do not now. That takes the "
                "Manage finances permission. Ask your Treasurer to make it, or put "
                "back automatic advancement, the tiers, their order and the officer "
                "confirmations, and save the rest."
            ),
        )

    # A tier id is what `User.membership_type` stores, and nothing cascades a
    # rename or backfills a removal. Dropping a rung members are standing on
    # does not move them down it — `split_membership_type` refuses to guess a
    # class for an id it does not recognise, so they leave the operational body
    # and the ballot electorate at once, with nothing saying so. Refused here,
    # naming who, the way delete_rank does.
    existing_ids = {
        tier.get("id")
        for tier in (organization.settings or {})
        .get("membership_tiers", {})
        .get("tiers", [])
        if tier.get("id")
    }
    submitted_ids = {t["id"] for t in tiers}
    occupied_and_gone = sorted(
        tier_id
        for tier_id in existing_ids - submitted_ids
        if counts.get(canonical_member_status(tier_id) or "", 0) > 0
    )
    if occupied_and_gone:
        held = {
            tier_id: counts[canonical_member_status(tier_id) or ""]
            for tier_id in occupied_and_gone
        }
        detail = "; ".join(
            f"'{tier_id}' is held by {held[tier_id]} "
            f"{'member' if held[tier_id] == 1 else 'members'}"
            for tier_id in occupied_and_gone
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Cannot remove or rename a tier that members hold: {detail}. "
                "Move those members to another tier first."
            ),
        )

    # Update org settings
    settings = copy.deepcopy(organization.settings or {})
    settings["membership_tiers"] = validated.model_dump()
    organization.settings = settings
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="membership_tier_config_updated",
        event_category="user_management",
        severity="warning",
        event_data={
            "tier_count": len(tiers),
            "tier_ids": [t["id"] for t in tiers],
            "dues_exempt_changes": dues_changes,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "message": "Membership tier configuration updated",
        "tiers": tiers,
    }


class ComplianceExemptionRequest(BaseModel):
    """Request body for toggling a member's compliance exemption."""

    exempt: bool = Field(
        ..., description="True to exempt the member from compliance tracking"
    )
    reason: str | None = Field(None, description="Reason for the change")


@router.patch("/{user_id}/compliance-exempt")
async def set_compliance_exemption(
    user_id: UUID,
    request: ComplianceExemptionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """
    Mark or unmark a member as exempt from compliance tracking.

    Exempt members are not evaluated against training requirements,
    shift minimums, admin-hour targets, or certificate maintenance.
    They will not appear as non-compliant in reports or dashboards.

    Typical use: retired members, honorary members, or members on
    extended leave.

    Requires ``members.manage`` permission.
    """
    # Locked: marking a member Retired ticks this box, and a request that read
    # them just before could otherwise untick it just after.
    result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == current_user.organization_id)
        .where(User.deleted_at.is_(None))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    member = ensure_found(result.scalar_one_or_none(), "Member")

    if member.retired_on is not None and not request.exempt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=RETURN_THEM_FIRST
        )

    previous = bool(member.compliance_exempt)
    if previous == request.exempt:
        label = "exempt" if request.exempt else "not exempt"
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Member is already {label}",
        )

    member.compliance_exempt = request.exempt
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="compliance_exemption_changed",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "member_name": member.full_name,
            "previous_exempt": previous,
            "new_exempt": request.exempt,
            "reason": request.reason,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "user_id": str(user_id),
        "member_name": member.display_name,
        "compliance_exempt": request.exempt,
    }
