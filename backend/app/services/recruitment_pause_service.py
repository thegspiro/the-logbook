"""
Recruitment Pause Service

A department can pause recruitment on a membership pipeline for a while. While
paused, a new application is either kept on file ("hold") or not taken at all
("closed"), and applicants already in the pipeline are frozen where the
department chose that. Re-opening, by an officer or on the date the pause was
given, releases every application the pause was holding and emails those
applicants.

This is the pipeline-level half. What a pause does to a single application
lives in ``MembershipPipelineService``: ``create_prospect`` holds or refuses a
new one, and ``freeze_for_recruitment_pause`` / ``release_recruitment_hold`` /
``start_held_application`` move the existing ones.

Email is the only channel used (CLAUDE.md pitfall #18), and each of the two
emails is a department-editable template that can be switched off.
"""

import html
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.forms import Form, IntegrationType
from app.models.membership_pipeline import (
    MembershipPipeline,
    ProspectActivityLog,
    ProspectiveMember,
    ProspectStatus,
    RecruitmentHold,
    RecruitmentPauseMode,
)
from app.models.user import Organization
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    recipients_for,
)
from app.services.forms_service import FormsService
from app.services.membership_pipeline_service import MembershipPipelineService
from app.utils.org_timezone import format_in_org_timezone, scheduling_timezone

MAX_PAUSE_MESSAGE_LENGTH = 1000

# How long a pause may keep an application on file. The floor leaves room for
# the coordinators' warning; the ceiling is two years.
MIN_HOLD_RETENTION_DAYS = 30
MAX_HOLD_RETENTION_DAYS = 730
# Coordinators are told this many days before an application reaches the limit.
HOLD_EXPIRY_WARNING_DAYS = 7
HOLD_EXPIRY_WARNING_ACTION = "recruitment_hold_expiry_warning_sent"
HOLD_EXPIRED_ACTION = "recruitment_hold_expired"

# What the public application form says when the department wrote nothing.
DEFAULT_PAUSE_MESSAGES = {
    RecruitmentPauseMode.HOLD.value: (
        "We are not processing new applications right now. You can still "
        "apply: we will keep your application on file and contact you when "
        "recruitment re-opens."
    ),
    RecruitmentPauseMode.CLOSED.value: (
        "We are not accepting applications right now. Please check back later."
    ),
}

HELD_SUBMISSION_MESSAGE = (
    "Thank you. Your application has been received and will be kept on file "
    "until recruitment re-opens."
)

_DATE_FORMAT = "%B %d, %Y"


# The markers a re-opening releases. "starting" is not one: that application is
# already active, and only its entry work is owed.
_PAUSE_HOLDS = (RecruitmentHold.NEW.value, RecruitmentHold.IN_PROGRESS.value)


class PauseStateChangedError(ValueError):
    """The pipeline was paused or re-opened since the caller read it."""

    def __init__(self, paused: bool) -> None:
        super().__init__(
            "Someone else paused recruitment while you were on this screen. "
            "Nothing was changed."
            if paused
            else "Someone else re-opened recruitment while you were on this "
            "screen. Nothing was changed."
        )


def pause_message(pipeline: MembershipPipeline) -> str:
    """The department's message for the public form, or the built-in one."""
    written = (pipeline.recruitment_pause_message or "").strip()
    if written:
        return written
    return DEFAULT_PAUSE_MESSAGES.get(
        pipeline.recruitment_pause_mode,
        DEFAULT_PAUSE_MESSAGES[RecruitmentPauseMode.HOLD.value],
    )


def public_pause_notice(pipeline: MembershipPipeline) -> Dict[str, Any]:
    """What an anonymous visitor to the application form may be told."""
    return {
        "mode": pipeline.recruitment_pause_mode,
        "message": pause_message(pipeline),
        "reopens_at": pipeline.recruitment_reopens_at,
    }


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _to_minute(value: datetime) -> datetime:
    return value.replace(second=0, microsecond=0)


class RecruitmentPauseService:
    """Pause and re-open recruitment on a membership pipeline."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.pipelines = MembershipPipelineService(db)

    # ------------------------------------------------------------------
    # Reading
    # ------------------------------------------------------------------

    async def status(
        self, pipeline_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """The pipeline's pause settings and how many applicants they touch."""
        pipeline = await self.pipelines.get_pipeline(pipeline_id, organization_id)
        if pipeline is None:
            return None
        return await self._status_of(pipeline)

    async def _status_of(self, pipeline: MembershipPipeline) -> Dict[str, Any]:
        held_rows = await self.db.execute(
            select(ProspectiveMember.recruitment_hold, func.count(ProspectiveMember.id))
            .where(
                ProspectiveMember.pipeline_id == pipeline.id,
                ProspectiveMember.organization_id == pipeline.organization_id,
                ProspectiveMember.recruitment_hold.is_not(None),
            )
            .group_by(ProspectiveMember.recruitment_hold)
        )
        held = {kind: count for kind, count in held_rows.all()}
        active = await self.db.scalar(
            select(func.count(ProspectiveMember.id)).where(
                ProspectiveMember.pipeline_id == pipeline.id,
                ProspectiveMember.organization_id == pipeline.organization_id,
                ProspectiveMember.status == ProspectStatus.ACTIVE,
            )
        )
        return {
            "pipeline_id": pipeline.id,
            "paused": bool(pipeline.recruitment_paused),
            "mode": pipeline.recruitment_pause_mode,
            "freeze_applicants": bool(pipeline.recruitment_pause_freezes_applicants),
            "message": pipeline.recruitment_pause_message,
            "effective_message": pause_message(pipeline),
            "paused_at": pipeline.recruitment_paused_at,
            "reopens_at": pipeline.recruitment_reopens_at,
            "retention_days": pipeline.recruitment_hold_retention_days,
            "held_new_count": held.get(RecruitmentHold.NEW.value, 0),
            "held_in_progress_count": held.get(RecruitmentHold.IN_PROGRESS.value, 0),
            "active_count": active or 0,
        }

    async def pause_for_form(self, form: Form) -> Optional[MembershipPipeline]:
        """The paused pipeline a submission of ``form`` would apply to, if any.

        None for a form that is not an application form, and for one whose
        pipeline is open. Resolves the pipeline the way a submission does:
        the pipeline whose stage names the form, else the default.
        """
        if not _is_application_form(form):
            return None
        organization_id = str(form.organization_id)
        pipeline_id = await FormsService(self.db)._resolve_pipeline_for_form(
            str(form.id), organization_id
        )
        if pipeline_id is None:
            default = await self.pipelines.pipeline_for_new_application(organization_id)
            pipeline_id = default.id if default is not None else None
        if pipeline_id is None:
            return None
        return await self.pipelines.paused_pipeline(pipeline_id, organization_id)

    async def closed_to_new_applicants(self, organization_id: str) -> bool:
        """Whether an application that names no pipeline would be refused."""
        default = await self.pipelines.pipeline_for_new_application(organization_id)
        return bool(
            default is not None
            and default.recruitment_paused
            and default.recruitment_pause_mode == RecruitmentPauseMode.CLOSED.value
        )

    # ------------------------------------------------------------------
    # Pausing
    # ------------------------------------------------------------------

    async def pause(
        self,
        pipeline_id: str,
        organization_id: str,
        *,
        mode: str,
        freeze_applicants: bool,
        message: Optional[str],
        reopens_at: Optional[datetime],
        paused_by: Optional[str],
        retention_days: Optional[int] = None,
        expect_paused: Optional[bool] = None,
    ) -> Optional[Dict[str, Any]]:
        """Pause recruitment, or change the settings of a pause in force.

        Returns the new status, or None when the pipeline is not in the
        caller's organization. While paused, the mode, message, re-opening
        date and retention limit can be changed; whether applicants are
        frozen cannot, because un-freezing is what re-opening does.

        ``expect_paused`` is whether the caller's screen showed recruitment as
        paused. When it no longer matches, :class:`PauseStateChangedError` is
        raised and nothing changes: saving the settings of a pause another
        officer has ended would otherwise start a new one.
        """
        if retention_days is not None and not (
            MIN_HOLD_RETENTION_DAYS <= retention_days <= MAX_HOLD_RETENTION_DAYS
        ):
            raise ValueError(
                "Applications can be kept on file for between "
                f"{MIN_HOLD_RETENTION_DAYS} and {MAX_HOLD_RETENTION_DAYS} days"
            )
        try:
            mode = RecruitmentPauseMode(mode).value
        except ValueError:
            raise ValueError("Pause mode must be 'hold' or 'closed'")
        message = (message or "").strip() or None
        if message and len(message) > MAX_PAUSE_MESSAGE_LENGTH:
            raise ValueError(
                f"The message can be at most {MAX_PAUSE_MESSAGE_LENGTH} characters"
            )
        now = datetime.now(timezone.utc)
        if reopens_at is not None:
            reopens_at = _as_utc(reopens_at)

        # Locked so two officers pausing at once freeze the applicants once.
        pipeline = await self.pipelines.get_pipeline(
            pipeline_id, organization_id, lock_for_update=True
        )
        if pipeline is None:
            return None
        if pipeline.is_template:
            raise ValueError("A template pipeline takes no applications to pause")
        if expect_paused is not None and expect_paused != bool(
            pipeline.recruitment_paused
        ):
            raise PauseStateChangedError(bool(pipeline.recruitment_paused))
        if reopens_at is not None and reopens_at <= now:
            # A pause whose date has passed waits up to an hour for the
            # scheduled task to re-open it, and its settings screen sends the
            # date back with every save. Refusing it then refused any edit to
            # the message or mode. The stored date, unchanged, is kept as it
            # is; it is compared to the minute because the screen's
            # date-and-time box carries no seconds.
            stored = pipeline.recruitment_reopens_at
            if not (
                pipeline.recruitment_paused
                and stored is not None
                and _to_minute(_as_utc(stored)) == _to_minute(reopens_at)
            ):
                raise ValueError("The re-opening date must be in the future")
            reopens_at = stored

        if pipeline.recruitment_paused:
            if freeze_applicants != bool(pipeline.recruitment_pause_freezes_applicants):
                raise ValueError(
                    "Whether applicants in progress are frozen cannot be "
                    "changed during a pause. Re-open recruitment first."
                )
        else:
            pipeline.recruitment_paused = True
            pipeline.recruitment_paused_at = now
            pipeline.recruitment_paused_by = paused_by
            pipeline.recruitment_pause_freezes_applicants = freeze_applicants
            if freeze_applicants:
                frozen = await self.pipelines.freeze_for_recruitment_pause(
                    pipeline_id, organization_id, paused_by
                )
                logger.info(
                    "Recruitment pause on pipeline {} froze {} applicants",
                    pipeline_id,
                    frozen,
                )
        pipeline.recruitment_pause_mode = mode
        pipeline.recruitment_pause_message = message
        pipeline.recruitment_reopens_at = reopens_at
        pipeline.recruitment_hold_retention_days = retention_days
        await self.db.commit()
        return await self.status(pipeline_id, organization_id)

    # ------------------------------------------------------------------
    # Re-opening
    # ------------------------------------------------------------------

    async def reopen(
        self, pipeline_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """Mark recruitment open again, and commit.

        Only the flag: the held applications are released by
        :meth:`release_held_applicants`, which the caller runs after this
        (the endpoint in the background, the scheduled task inline). Returns
        the status, or None when the pipeline is not in the caller's
        organization. Raises ValueError when recruitment is not paused.
        """
        pipeline = await self.pipelines.get_pipeline(
            pipeline_id, organization_id, lock_for_update=True
        )
        if pipeline is None:
            return None
        if not pipeline.recruitment_paused:
            await self.db.commit()
            raise ValueError("Recruitment is not paused")
        pipeline.recruitment_paused = False
        pipeline.recruitment_paused_at = None
        pipeline.recruitment_paused_by = None
        pipeline.recruitment_reopens_at = None
        await self.db.commit()
        return await self.status(pipeline_id, organization_id)

    async def release_held_applicants(
        self,
        pipeline_id: str,
        organization_id: str,
        released_by: Optional[str] = None,
    ) -> Dict[str, int]:
        """Release every application a finished pause is still holding.

        Safe to run twice (pitfall #36): an application is released by
        clearing ``recruitment_hold`` under a row lock, so a second run, or a
        run racing this one, finds nothing left to release. Each application
        is released and committed before its email is sent, so a crash
        between the two leaves an applicant released and un-notified rather
        than notified twice; the pipeline's own next email still reaches
        them. A release that fails is left held, and the hourly task tries
        it again. One that was released but not started keeps a ``starting``
        marker, which the hourly task finishes without a second email.
        """
        summary = {"released": 0, "emailed": 0, "failed": 0}
        pipeline = await self.pipelines.get_pipeline(pipeline_id, organization_id)
        if pipeline is None or pipeline.recruitment_paused:
            return summary
        organization = await self._organization(organization_id)
        result = await self.db.execute(
            select(ProspectiveMember.id)
            .where(
                ProspectiveMember.pipeline_id == pipeline_id,
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.recruitment_hold.in_(_PAUSE_HOLDS),
            )
            .order_by(ProspectiveMember.created_at)
        )
        prospect_ids: List[str] = [str(row) for row in result.scalars().all()]
        for prospect_id in prospect_ids:
            try:
                outcome = await self.pipelines.release_recruitment_hold(
                    prospect_id, organization_id, released_by
                )
                if outcome is None:
                    continue
                prospect, hold = outcome
                summary["released"] += 1
                if await self._send_reopened(prospect, organization):
                    summary["emailed"] += 1
                if hold == RecruitmentHold.NEW.value:
                    await self.pipelines.start_held_application(
                        prospect_id, organization_id
                    )
            except Exception as e:
                summary["failed"] += 1
                await self.db.rollback()
                # The rollback expired it, and it cannot lazy-load here.
                organization = await self._organization(organization_id)
                logger.error(
                    "Could not release held application {} on pipeline {}: {}",
                    prospect_id,
                    pipeline_id,
                    e,
                )
        return summary

    async def process_due(self, organization_id: str) -> int:
        """The hourly pass: re-open pauses whose date has come, then release.

        Also releases anything a pipeline that is already open still holds,
        which is how a release interrupted part-way is finished, and starts
        any application that was released but not started.
        """
        now = datetime.now(timezone.utc)
        due = await self.db.execute(
            select(MembershipPipeline.id).where(
                MembershipPipeline.organization_id == organization_id,
                MembershipPipeline.recruitment_paused.is_(True),
                MembershipPipeline.recruitment_reopens_at.is_not(None),
                MembershipPipeline.recruitment_reopens_at <= now,
            )
        )
        handled = 0
        for pipeline_id in [str(row) for row in due.scalars().all()]:
            try:
                await self.reopen(pipeline_id, organization_id)
                handled += 1
                logger.info("Recruitment re-opened on schedule: {}", pipeline_id)
            except ValueError:
                # An officer re-opened it between the query and the lock.
                continue

        leftover = await self.db.execute(
            select(ProspectiveMember.pipeline_id)
            .join(
                MembershipPipeline,
                MembershipPipeline.id == ProspectiveMember.pipeline_id,
            )
            .where(
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.recruitment_hold.in_(_PAUSE_HOLDS),
                MembershipPipeline.recruitment_paused.is_(False),
            )
            .distinct()
        )
        for pipeline_id in [str(row) for row in leftover.scalars().all()]:
            summary = await self.release_held_applicants(pipeline_id, organization_id)
            handled += summary["released"]
        # After the releases, so one whose own start just failed is tried
        # again here rather than in an hour.
        handled += await self.pipelines.finish_starting_applications(organization_id)
        return handled

    # ------------------------------------------------------------------
    # Retention of applications kept on file
    # ------------------------------------------------------------------

    async def _retention_pipelines(self, organization_id: str) -> List[Any]:
        """Paused pipelines with a retention limit: (id, name, days)."""
        rows = await self.db.execute(
            select(
                MembershipPipeline.id,
                MembershipPipeline.name,
                MembershipPipeline.recruitment_hold_retention_days,
            ).where(
                MembershipPipeline.organization_id == organization_id,
                MembershipPipeline.recruitment_paused.is_(True),
                MembershipPipeline.recruitment_hold_retention_days.is_not(None),
            )
        )
        return list(rows.all())

    async def expire_held_applications(
        self, organization_id: str, now: Optional[datetime] = None
    ) -> int:
        """Make inactive the applications a pause has kept past its limit.

        Only applications that arrived during the pause, measured from the day
        they arrived. An applicant the pause froze part-way is never expired.
        Nothing is deleted here: the application becomes ``inactive``, where a
        coordinator can reactivate it and where the pipeline's own Auto-Purge
        setting, if on, decides whether it is later removed.

        Safe to run twice (pitfall #36): the status change clears
        ``recruitment_hold`` under a row lock, and that marker is what selects
        an application, so a second run finds nothing. Returns how many were
        made inactive.
        """
        now = now or datetime.now(timezone.utc)
        expired = 0
        for pipeline_id, _, days in await self._retention_pipelines(organization_id):
            cutoff = now - timedelta(days=days)
            due = await self.db.execute(
                select(ProspectiveMember.id).where(
                    ProspectiveMember.pipeline_id == str(pipeline_id),
                    ProspectiveMember.organization_id == organization_id,
                    ProspectiveMember.recruitment_hold == RecruitmentHold.NEW.value,
                    ProspectiveMember.status == ProspectStatus.ON_HOLD,
                    ProspectiveMember.created_at <= cutoff,
                )
            )
            for prospect_id in [str(row) for row in due.scalars().all()]:
                try:
                    prospect = await self.pipelines.get_prospect(
                        prospect_id, organization_id, lock_for_update=True
                    )
                    if (
                        prospect is None
                        or prospect.recruitment_hold != RecruitmentHold.NEW.value
                    ):
                        # Released or settled by a coordinator meanwhile.
                        await self.db.commit()
                        continue
                    await self.pipelines._apply_status_change(
                        prospect,
                        ProspectStatus.INACTIVE,
                        None,
                        f"Kept on file for {days} days while recruitment was paused",
                        bulk=True,
                    )
                    await self.pipelines._log_activity(
                        prospect_id=prospect_id,
                        action=HOLD_EXPIRED_ACTION,
                        details={"retention_days": days},
                    )
                    await self.db.commit()
                    expired += 1
                except Exception as e:
                    await self.db.rollback()
                    logger.error(
                        "Could not expire held application {} on pipeline {}: {}",
                        prospect_id,
                        pipeline_id,
                        e,
                    )
        if expired:
            logger.info(
                "Recruitment pause retention made {} held applications inactive "
                "in organization {}",
                expired,
                organization_id,
            )
        return expired

    async def _warned_dates(self, prospect_ids: List[str]) -> Set[Tuple[str, str]]:
        """(application, date it was said to become inactive) already warned of."""
        if not prospect_ids:
            return set()
        rows = await self.db.execute(
            select(ProspectActivityLog.prospect_id, ProspectActivityLog.details).where(
                ProspectActivityLog.prospect_id.in_(prospect_ids),
                ProspectActivityLog.action == HOLD_EXPIRY_WARNING_ACTION,
            )
        )
        return {
            (str(prospect_id), str((details or {}).get("inactive_on")))
            for prospect_id, details in rows.all()
        }

    async def warn_expiring_held_applications(
        self, organization_id: str, now: Optional[datetime] = None
    ) -> int:
        """Tell the coordinators which held applications reach the limit soon.

        One email, and a bell entry each, listing every application within
        ``HOLD_EXPIRY_WARNING_DAYS`` of its limit that has not been listed
        for that date before. Lengthening the limit, which the email offers as
        a way to keep an application, gives it a new date and so a new warning.
        An application is marked as warned only once the email was
        accepted, so a failed send is retried on the next run; a missed run
        is made up by the next one. The applicant is not written to. Returns
        how many applications the warning covered.
        """
        now = now or datetime.now(timezone.utc)
        # (prospect id, name, pipeline name, the day it becomes inactive)
        due: List[tuple] = []
        for pipeline_id, pipeline_name, days in await self._retention_pipelines(
            organization_id
        ):
            rows = await self.db.execute(
                select(
                    ProspectiveMember.id,
                    ProspectiveMember.first_name,
                    ProspectiveMember.last_name,
                    ProspectiveMember.created_at,
                )
                .where(
                    ProspectiveMember.pipeline_id == str(pipeline_id),
                    ProspectiveMember.organization_id == organization_id,
                    ProspectiveMember.recruitment_hold == RecruitmentHold.NEW.value,
                    ProspectiveMember.status == ProspectStatus.ON_HOLD,
                    ProspectiveMember.created_at
                    <= now - timedelta(days=days - HOLD_EXPIRY_WARNING_DAYS),
                    # Already due: it is made inactive next, not warned about.
                    ProspectiveMember.created_at > now - timedelta(days=days),
                )
                .order_by(ProspectiveMember.created_at, ProspectiveMember.id)
            )
            nearing = rows.all()
            warned = await self._warned_dates([str(row[0]) for row in nearing])
            for prospect_id, first, last, created_at in nearing:
                # The query compares created_at, which excludes NULL.
                if created_at is None:
                    continue
                expires = _as_utc(created_at) + timedelta(days=days)
                if (str(prospect_id), expires.isoformat()) in warned:
                    continue
                due.append(
                    (
                        str(prospect_id),
                        f"{first or ''} {last or ''}".strip(),
                        pipeline_name,
                        expires,
                    )
                )
        if not due:
            return 0

        organization = await self._organization(organization_id)
        if organization is None:
            return 0
        coordinators = await self.pipelines._withdrawal_notice_recipients(
            organization_id
        )
        if not coordinators:
            logger.warning(
                "Recruitment pause retention: {} held applications in "
                "organization {} are near their limit and no coordinator can "
                "be told; they will still be made inactive",
                len(due),
                organization_id,
            )
            return 0
        recipients = recipients_for(
            coordinators,
            EmailKind.MEMBERSHIP_ADMIN,
            department_required_kinds(organization),
        )

        from app.core.config import settings as app_settings
        from app.services.email_service import EmailService, build_email_logo_html
        from app.services.officer_alert_copies import add_in_app_copies

        def _on(expires: datetime) -> str:
            return format_in_org_timezone(expires, organization, "%B %d, %Y")

        count = len(due)
        subject = (
            f"{count} application{'s' if count != 1 else ''} kept on file will "
            f"become inactive within {HOLD_EXPIRY_WARNING_DAYS} days"
        )
        explain = (
            "Recruitment is paused, and these applications have been kept on "
            "file almost as long as the pause allows. On the date shown each "
            "becomes inactive and is no longer released when recruitment "
            "re-opens. To keep one, re-open recruitment, resume that applicant, "
            "or lengthen the limit in Pipeline Settings before then."
        )
        queue_url = (
            f"{getattr(app_settings, 'FRONTEND_URL', '') or ''}/prospective-members"
        )
        items_html = "".join(
            f"<li>{html.escape(name)} ({html.escape(pipeline)}): inactive on "
            f"{html.escape(_on(expires))}</li>"
            for _, name, pipeline, expires in due
        )
        items_text = "\n".join(
            f"- {name} ({pipeline}): inactive on {_on(expires)}"
            for _, name, pipeline, expires in due
        )
        html_body = f"""<div style="font-family:Arial,sans-serif;max-width:600px;">
{build_email_logo_html(organization)}
<p>{html.escape(explain)}</p>
<ul>
{items_html}
</ul>
<p><a href="{html.escape(queue_url)}">Open prospective members</a></p>
</div>"""
        text_body = f"{explain}\n\n{items_text}\n\n{queue_url}\n"

        # Refreshed in place while unread, so a retry adds no second entry.
        shown = [f"{name} ({_on(expires)})" for _, name, _, expires in due[:5]]
        await add_in_app_copies(
            self.db,
            organization_id=organization_id,
            recipient_ids=[str(u.id) for u in coordinators],
            category="prospect_hold_expiry",
            subject=subject,
            message=(
                "These applications kept on file become inactive unless "
                "recruitment re-opens first: "
                + ", ".join(shown)
                + (f", and {count - len(shown)} more" if count > len(shown) else "")
                + "."
            ),
            action_url="/prospective-members",
            replace_unread=True,
        )
        await self.db.commit()

        if recipients:
            success, _ = await EmailService(organization).send_email(
                to_emails=[u.email for u in recipients],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
            )
            if not success:
                logger.warning(
                    "Recruitment pause retention warning for organization {} "
                    "was not sent; it will be retried on the next run",
                    organization_id,
                )
                return 0

        for prospect_id, _, _, expires in due:
            await self.pipelines._log_activity(
                prospect_id=prospect_id,
                action=HOLD_EXPIRY_WARNING_ACTION,
                details={
                    "inactive_on": expires.isoformat(),
                    "recipient_count": len(recipients),
                    "in_app_count": len(coordinators),
                },
            )
        await self.db.commit()
        return count

    # ------------------------------------------------------------------
    # Emails
    # ------------------------------------------------------------------

    async def _organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == organization_id)
        )
        return result.scalar_one_or_none()

    async def send_received_while_paused(
        self, prospect: ProspectiveMember, pipeline: MembershipPipeline
    ) -> None:
        """Email an applicant that their application is on file for now.

        Best-effort and after the application is committed: a mail failure
        must not lose an application the department has already stored.
        """
        # Read now: the rollback below expires the row, and an expired
        # attribute cannot load from here.
        prospect_id = str(prospect.id)
        try:
            organization = await self._organization(str(prospect.organization_id))
            if organization is None or not prospect.email:
                return
            from app.services.email_service import EmailService

            zone = scheduling_timezone(organization)
            received = prospect.created_at or datetime.now(timezone.utc)
            reopen_date = ""
            if pipeline.recruitment_reopens_at is not None:
                reopen_date = (
                    _as_utc(pipeline.recruitment_reopens_at)
                    .astimezone(zone)
                    .strftime(_DATE_FORMAT)
                )
            sent = await EmailService(organization).send_recruitment_paused_email(
                to_email=prospect.email,
                first_name=prospect.first_name,
                applicant_name=f"{prospect.first_name} {prospect.last_name}".strip(),
                organization_name=organization.name or "the department",
                received_date=_as_utc(received).astimezone(zone).strftime(_DATE_FORMAT),
                reopen_date=reopen_date,
                db=self.db,
                organization_id=str(prospect.organization_id),
            )
            await self.pipelines._log_activity(
                prospect_id=prospect_id,
                action="recruitment_paused_notice_sent",
                details={"delivered": bool(sent)},
            )
            await self.db.commit()
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not send the recruitment-paused notice to prospect {}: {}",
                prospect_id,
                e,
            )

    async def _send_reopened(
        self, prospect: ProspectiveMember, organization: Optional[Organization]
    ) -> bool:
        """Email one released applicant; never raises into the release."""
        if organization is None or not prospect.email:
            return False
        prospect_id = str(prospect.id)
        try:
            from app.services.email_service import EmailService

            sent = await EmailService(organization).send_recruitment_reopened_email(
                to_email=prospect.email,
                first_name=prospect.first_name,
                applicant_name=f"{prospect.first_name} {prospect.last_name}".strip(),
                organization_name=organization.name or "the department",
                db=self.db,
                organization_id=str(prospect.organization_id),
            )
            await self.pipelines._log_activity(
                prospect_id=prospect_id,
                action="recruitment_reopened_notice_sent",
                details={"delivered": bool(sent)},
            )
            await self.db.commit()
            return bool(sent)
        except Exception as e:
            await self.db.rollback()
            logger.warning(
                "Could not send the recruitment-reopened notice to prospect {}: {}",
                prospect_id,
                e,
            )
            return False


async def release_held_in_background(
    pipeline_id: str, organization_id: str, released_by: Optional[str]
) -> None:
    """``BackgroundTasks`` entrypoint for the release that follows a re-open.

    Runs after the response, so it opens its own session rather than reuse
    the request's, and never raises. Anything it does not finish, the hourly
    ``membership_recruitment_reopen`` task does.
    """
    from app.core.database import async_session_factory

    try:
        async with async_session_factory() as db:
            summary = await RecruitmentPauseService(db).release_held_applicants(
                pipeline_id, organization_id, released_by
            )
        logger.info(
            "Recruitment re-opened on pipeline {}: {} released, {} emailed, {} failed",
            pipeline_id,
            summary["released"],
            summary["emailed"],
            summary["failed"],
        )
    except Exception as e:
        logger.error(
            "Releasing held applications on pipeline {} failed: {}", pipeline_id, e
        )


def _is_application_form(form: Form) -> bool:
    """Whether submitting ``form`` opens a membership application.

    Mirrors ``FormsService._process_integrations``: the form-level marker
    counts unless every integration row of that type was switched off, and an
    active legacy row counts on its own.
    """
    wanted = IntegrationType.MEMBERSHIP_INTEREST.value
    rows = [
        row
        for row in (form.integrations or [])
        if getattr(row.integration_type, "value", row.integration_type) == wanted
    ]
    marker = getattr(form.integration_type, "value", form.integration_type)
    if marker == wanted:
        return not rows or any(row.is_active for row in rows)
    return any(row.is_active for row in rows)
