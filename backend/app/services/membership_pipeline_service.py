"""
Membership Pipeline Service

Business logic for prospective member pipeline management including
pipeline configuration, prospect tracking, step progression, and
transfer to full membership.
"""

import copy
import secrets
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import (
    AbstractSet,
    Any,
    Callable,
    Dict,
    Iterable,
    List,
    Optional,
    Set,
    Tuple,
)

from loguru import logger
from sqlalchemy import and_, delete
from sqlalchemy import false as sa_false
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.core.audit import log_audit_event
from app.core.constants import OFFICE_CATALOG, office_label
from app.core.event_audience import public_event_clause
from app.core.permissions import (
    POSITION_KIND_COMMITTEE,
    POSITION_KIND_OFFICE,
    POSITION_KIND_SYSTEM,
)
from app.core.security import email_fingerprints
from app.core.utils import list_within_detail_limit
from app.models.election import Election, ElectionStatus
from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.event import Event, EventExternalAttendee
from app.models.membership_pipeline import (
    PROSPECT_IDENTITY_FIELDS,
    ActionType,
    InterviewRecommendation,
    MembershipPipeline,
    MembershipPipelineStep,
    PipelineStepType,
    ProspectActivityLog,
    ProspectDocument,
    ProspectElectionPackage,
    ProspectEventLink,
    ProspectFormRequest,
    ProspectInterview,
    ProspectiveMember,
    ProspectStatus,
    ProspectStepProgress,
    RecruitmentHold,
    RecruitmentPauseMode,
    StepProgressStatus,
)
from app.models.pending_file_deletion import PendingDeletionReason
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    Organization,
    Role,
    User,
    UserStatus,
    generate_uuid,
)
from app.schemas.election import (
    APPLICANT_ITEM_ID_PREFIX,
    BALLOT_ITEM_DESCRIPTION_MAX,
    VALID_VICTORY_CONDITIONS,
)
from app.schemas.membership_pipeline import resolve_conversion_outcome
from app.services import file_storage_service as file_storage
from app.services import form_files, pending_file_deletions
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    recipients_for,
)
from app.services.file_storage_service import StorageArea
from app.services.integration_services.directory_common import DirectoryProviderInfo
from app.services.pending_file_deletions import (
    enqueue as enqueue_pending_file_deletions,
)
from app.services.prospect_assignment_service import ProspectAssignmentService
from app.services.prospect_reference_service import reference_check_progress
from app.utils.counted import counted
from app.utils.held_positions import held_position_slugs
from app.utils.membership import (
    ADMINISTRATIVE_RANK_MESSAGE,
    DEACTIVATED_EMAIL_MESSAGE,
    MemberStatus,
    canonical_member_status,
    configured_tiers,
    is_administrative,
    tier_for_status,
)
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org, is_in_org
from app.utils.org_timezone import format_in_org_timezone, scheduling_timezone
from app.utils.prospect_fields import FIELD_TYPE_MAP as _SHARED_FIELD_TYPE_MAP
from app.utils.prospect_fields import LABEL_MAP as _SHARED_LABEL_MAP
from app.utils.prospect_fields import (
    REQUIRED_PROSPECT_FIELDS as _SHARED_REQUIRED_FIELDS,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

# The starting statuses a pipeline's conversion rule may name
# (``ConversionStatus``); any other starting status must be one of the
# department's own tiers.
CONVERSION_STARTING_STATUSES = frozenset(
    {MemberStatus.PROBATIONARY, MemberStatus.REGULAR}
)


def normalize_document_type(value: Any) -> str:
    """The form two document type labels are compared in.

    Labels are coordinator-defined free text, so the configured ones and the
    filed ones are both graded through this, while what is shown keeps the
    configured spelling.
    """
    return unicodedata.normalize("NFKC", str(value)).strip().casefold()


def applicant_document_types(step: Any) -> List[str]:
    """The documents this stage lets the applicant upload themselves.

    ``applicant_document_types`` in the stage's config, less anything the
    stage no longer requires. Empty for any other kind of stage, and for one
    whose documents are signed through Documenso. A stage that names none
    takes no uploads from the applicant.
    """
    config = getattr(step, "config", None) or {}
    if (
        effective_step_type(step) != PipelineStepType.DOCUMENT_UPLOAD
        or config.get("signing_provider") == "documenso"
    ):
        return []
    offered = config.get("applicant_document_types")
    required = config.get("required_document_types")
    if not isinstance(offered, list) or not isinstance(required, list):
        return []
    allowed = {normalize_document_type(name) for name in offered}
    found: Dict[str, str] = {}
    for name in required:
        key = normalize_document_type(name)
        if key and key in allowed:
            found.setdefault(key, str(name).strip())
    return list(found.values())


def prospect_document_path(file_path: Any, organization_id: Any) -> Optional[str]:
    """Real path of a stored applicant document, confined to its organization.

    Applicant files are stored by ``FileStorageService`` under the
    organization's applicants area. Returns None for anything outside it (or
    outside the legacy ``prospect-documents/<organization_id>/`` tree) —
    including another organization's directory under the same root, which a
    root-level check would accept. Every path this service writes, removes or
    serves goes through here.
    """
    return file_storage.resolve(file_path, organization_id, StorageArea.APPLICANTS)


# The tab on every email the pipeline sends an applicant. One constant so the
# three senders cannot drift apart, and so the stage editor's preview
# (AutomatedEmailConfig.tsx) has one wording to mirror.
_APPLICATION_UPDATE_CHIP = "Application update"


@dataclass(frozen=True)
class _ActivityEvent:
    """A validated activity entry staged with a pipeline state change."""

    action: str
    details: Optional[Dict[str, Any]] = None


# A status other than ACTIVE is a stop: on hold pauses the workflow, and
# rejected / withdrawn / inactive / approved / transferred are terminal.
# Every progression path is gated on it so a stop actually stops — an
# integration webhook, a screening result or an approver's sign-off must not
# walk a paused or closed applicant forward behind the coordinator's back,
# and a transferred prospect must never re-enter the transfer path.
_MOVABLE_STATUS = ProspectStatus.ACTIVE

_STATUS_BLOCK_REASON = {
    ProspectStatus.ON_HOLD: "on hold",
    ProspectStatus.APPROVED: "already approved",
    ProspectStatus.REJECTED: "rejected",
    ProspectStatus.WITHDRAWN: "withdrawn",
    ProspectStatus.INACTIVE: "inactive",
    ProspectStatus.TRANSFERRED: "already a member",
}


# A closed application is one no further pipeline work will happen on:
# rejected and withdrawn end it by decision, inactive by neglect, and
# transferred because the applicant is a member now. It is a narrower set
# than "not movable" on purpose — on hold is a pause the coordinator intends
# to lift, and approved still owes a conversion, so both remain open
# applications and stay on the board.
#
# Closed applications are dropped from the pipeline: off the kanban and the
# applicant table, and refused for the work that only makes sense on an open
# application (an election package, a place on a ballot, an interview).
# Reactivating one puts it back at the stage it left from.
CLOSED_PROSPECT_STATUSES = frozenset(
    {
        ProspectStatus.REJECTED,
        ProspectStatus.WITHDRAWN,
        ProspectStatus.INACTIVE,
        ProspectStatus.TRANSFERRED,
    }
)


# ProspectElectionPackage.status is a five-state contract, only two of whose
# states a caller may set directly through the generic update endpoint:
# "draft" (default, still being assembled) and "ready" (coordinator marks it
# ready for a ballot). The other three are derived and system-only —
# assign_package_to_election sets "added_to_ballot", and election_service
# tallies the vote to set "elected"/"not_elected" — the same shape as
# ProspectStatus.TRANSFERRED above: a status the system derives must not be
# forgeable, or clearable, through the generic update.
ELECTION_PACKAGE_CALLER_STATUSES = frozenset({"draft", "ready"})
ELECTION_PACKAGE_SYSTEM_STATUSES = frozenset(
    {"added_to_ballot", "elected", "not_elected"}
)


# The parts of a stage's stored result that vouch for the applicant: a
# Multi-Signer Approval stage's signatures and a checklist stage's ticks.
_SIGN_OFF_KEYS = frozenset({"approvals", "completed_items"})

# Best last, so a stage's minimum accepts anything at or above it.
_RECOMMENDATION_RANK: Dict[str, int] = {
    InterviewRecommendation.DO_NOT_RECOMMEND.value: 0,
    InterviewRecommendation.UNDECIDED.value: 1,
    InterviewRecommendation.RECOMMEND_WITH_RESERVATIONS.value: 2,
    InterviewRecommendation.RECOMMEND.value: 3,
}


def _recommendation_label(value: Any) -> str:
    return str(value or "").replace("_", " ").capitalize()


class ElectionStageAmbiguousError(ValueError):
    """No single election_vote stage can be named for a package's PII policy.

    A ValueError so every caller that already treats validation failures as
    a 400 keeps working; the explicit package endpoint maps it to 422 to say
    the request itself is missing the field that would disambiguate it
    (MP-26, owner decision 2026-10-05).
    """


# Auto-purge grace period bounds, in days. They match the settings screen's
# own input limits (PipelineSettingsPage), and a stored value outside them is
# clamped on read rather than trusted: the setting permanently deletes records.
AUTO_PURGE_MIN_DAYS = 30
AUTO_PURGE_MAX_DAYS = 1095
# Coordinators are emailed this many days before an application is
# auto-purged (owner decision, 2026-10-08). Below AUTO_PURGE_MIN_DAYS, so
# every enabled pipeline has a warning window.
AUTO_PURGE_WARNING_DAYS = 7
AUTO_PURGE_WARNING_ACTION = "auto_purge_warning_sent"
# Written by the server into a pipeline's inactivity_config: the earliest moment
# the current Auto-Purge setting may delete anything.
AUTO_PURGE_NOT_BEFORE_KEY = "auto_purge_not_before"


# The detailed duplicate-match message names the existing member and their
# email. /transfer redacts it deliberately (see transfer_prospect); the
# completion paths must too — /approve-step is reachable by any member holding
# a stage's approval role, not just members.manage holders.
DUPLICATE_MEMBER_REFUSAL = (
    "An existing member matches this applicant, so the final stage cannot "
    "convert them automatically. Review the existing members list, then "
    "convert or reactivate from there."
)


class DuplicateApplicantError(Exception):
    """An active applicant already holds the email an officer typed.

    Raised by :meth:`MembershipPipelineService.create_prospect` only when the
    caller asks for it (``reject_duplicate=True``). The staff form must not
    report "added" for a record it did not create, while the public
    application form keeps returning the existing applicant silently. Not a
    ValueError, so the staff endpoint's 400 handler cannot swallow it.
    """

    def __init__(self, existing: ProspectiveMember) -> None:
        super().__init__("An active applicant already uses this email")
        self.existing = existing


class RecruitmentPausedError(ValueError):
    """The pipeline is paused and is taking no new applications.

    Raised by :meth:`MembershipPipelineService.create_prospect` for a pipeline
    paused in ``closed`` mode. A ValueError, so a caller that does not handle
    it by name still answers 400 rather than 500.
    """

    def __init__(self, pipeline: MembershipPipeline) -> None:
        super().__init__("Recruitment is paused and is not taking applications")
        self.pipeline = pipeline


def describe_existing_applicant(prospect: ProspectiveMember) -> Dict[str, Any]:
    """Name an existing applicant for the officer about to add a duplicate.

    Only what the pipeline board already shows staff — name, pipeline and
    stage. The email is left out because the caller has just typed it. Reads
    ``pipeline`` and ``current_step``, which ``_find_active_prospect_by_email``
    eager-loads.
    """
    pipeline = prospect.pipeline
    step = prospect.current_step
    return {
        "prospect_id": str(prospect.id),
        "name": f"{prospect.first_name} {prospect.last_name}".strip(),
        "pipeline_name": pipeline.name if pipeline is not None else None,
        "stage_name": step.name if step is not None else None,
    }


def duplicate_applicant_message(summary: Dict[str, Any]) -> str:
    """The refusal the staff create endpoint returns for an existing applicant."""
    where = (
        f" in the {summary['pipeline_name']} pipeline"
        if summary.get("pipeline_name")
        else ""
    )
    stage = f" (stage: {summary['stage_name']})" if summary.get("stage_name") else ""
    return (
        f"{summary['name']} is already an active applicant{where}{stage}. "
        "A second applicant can't be added with the same email."
    )


def effective_step_type(step: MembershipPipelineStep) -> PipelineStepType:
    """The stage type a step behaves as, resolving the legacy ``action`` shape.

    Before the typed stages existed, a document, meeting or email stage was
    stored as ``step_type='action'`` with the kind in ``action_type``. Those
    rows are still live — the stage editor renders them as their modern
    equivalent (``mapStepTypeToFrontend``) and only rewrites ``step_type`` when
    somebody saves the stage — so any code that dispatches on ``step_type``
    alone silently treats them as untyped.

    That matters twice here. A trigger matched against an exact type stops
    advancing a legacy document stage that used to advance on upload; and a
    legacy meeting stage skips the attendance gate entirely, which is the very
    bug this module was changed to close. Both dispatch through this instead.

    Only the unambiguous ``action_type`` mapping is resolved. The frontend also
    guesses at ELECTION_VOTE / STATUS_PAGE_TOGGLE / FORM_SUBMISSION from the
    shape of ``config``; those are presentation heuristics, and none of them
    carries a completion gate, so they are deliberately not replicated into a
    decision about whether an applicant may move. The status-page shape does
    carry behaviour, and ``is_status_page_stage`` recognises it separately.
    """
    if step.step_type != PipelineStepType.ACTION:
        return step.step_type

    action = step.action_type
    raw = action.value if isinstance(action, ActionType) else action
    return {
        ActionType.SEND_EMAIL.value: PipelineStepType.AUTOMATED_EMAIL,
        ActionType.SCHEDULE_MEETING.value: PipelineStepType.MEETING,
        ActionType.COLLECT_DOCUMENT.value: PipelineStepType.DOCUMENT_UPLOAD,
    }.get(raw or "", PipelineStepType.ACTION)


def is_status_page_stage(step: MembershipPipelineStep) -> bool:
    """Whether ``step`` is an Enable Status Page stage.

    Besides the typed stage, this accepts the legacy shape the stage editor
    also shows as one (``mapStepTypeToFrontend`` in the prospective-members
    ``services/api.ts``): an ``action`` row with no recognised
    ``action_type`` whose config carries ``enable_public_status``. Unlike the
    editor's other shape heuristics this one now has behaviour behind it, so
    a stage a coordinator sees as "Enable Status Page" must act as one.
    """
    step_type = effective_step_type(step)
    if step_type == PipelineStepType.STATUS_PAGE_TOGGLE:
        return True
    return step_type == PipelineStepType.ACTION and "enable_public_status" in (
        step.config or {}
    )


def status_page_stage_enables(step: MembershipPipelineStep) -> bool:
    """Whether an Enable Status Page stage turns the page on (False: off).

    The stage editor seeds ``enable_public_status: true``, so a stage whose
    config lacks the key was built as an enabling stage. Only an explicit
    ``false`` disables — config is unvalidated JSON (pitfall #19).
    """
    return (step.config or {}).get("enable_public_status", True) is not False


def _applicant_name(prospect: ProspectiveMember) -> str:
    return " ".join(p for p in (prospect.first_name, prospect.last_name) if p)


def _inactivity_notify_flags(prospect: ProspectiveMember) -> Dict[str, bool]:
    """The pipeline's two inactivity "Notify" boxes, as the settings show them.

    A pipeline with no stored inactivity settings shows the defaults
    (coordinator on, applicant off), so that is what it gets here; a stored
    value is free-form JSON and only a real boolean True switches a box on.
    """
    config = (prospect.pipeline.inactivity_config if prospect.pipeline else None) or {}
    if not isinstance(config, dict):
        config = {}
    return {
        "notify_coordinator": config.get("notify_coordinator", True) is True,
        "notify_applicant": config.get("notify_applicant", False) is True,
    }


def public_status_enabled_for(prospect: ProspectiveMember) -> bool:
    """Whether ``prospect``'s public status page is switched on.

    The latest Enable Status Page stage the applicant has reached (their
    current stage or any before it) decides for them. An applicant who has
    reached none follows the pipeline-wide ``public_status_enabled`` switch,
    which is what every applicant followed before the stage had a reader.
    Deriving it from position rather than storing it means moving an
    applicant back before the stage undoes it, with no second copy to drift.

    Requires ``prospect.pipeline.steps`` loaded.
    """
    pipeline = prospect.pipeline
    if not pipeline:
        return False
    if not prospect.current_step_id:
        return bool(pipeline.public_status_enabled)

    steps = sorted(pipeline.steps or [], key=lambda s: s.sort_order)
    current_idx = next(
        (i for i, s in enumerate(steps) if str(s.id) == str(prospect.current_step_id)),
        None,
    )
    if current_idx is not None:
        for step in reversed(steps[: current_idx + 1]):
            if is_status_page_stage(step):
                return status_page_stage_enables(step)

    return bool(pipeline.public_status_enabled)


def meeting_config_matches_event(config: Dict[str, Any], event: Event) -> bool:
    """Whether a meeting stage's config accepts ``event`` as its meeting.

    The type the coordinator actually chose wins, and the pinned id is the
    fallback for a stage built without one. Grading the pinned id first would
    strand every recurring stage the moment that occurrence passed — an
    applicant at March's business meeting would not satisfy a stage pinned to
    January's.

    A stage naming **neither** matches nothing, and this is the part that is
    easy to get backwards. It used to take any recorded attendance, on the
    reasoning that a stage which names no event cannot discriminate — but that
    assumes the only attendance a prospect can accrue is at the meeting the
    stage is about, and guest check-in is org-wide. The events departments
    actually enable it on are the public ones: open houses, fundraisers,
    public education. So a stage reading "Meeting with the Fire Chief"
    advanced on a pancake breakfast.

    That shape is not exotic, it is the stage builder's default:
    ``DEFAULT_STAGE_CONFIGS.meeting`` sets only ``meeting_type`` and
    ``meeting_description``, and "Auto-Link Event Type" starts at None. The
    ``meeting_type`` the coordinator picks (``chief_meeting``,
    ``president_meeting``) names the stage's purpose and is read by nothing
    here — it is a label, not a matcher, so it cannot stand in for the event
    type (CLAUDE.md Pitfall #19).

    Matching nothing only withholds the *automated* advance. A coordinator who
    watched the applicant walk in still advances by hand, ungated — the same
    escape hatch :meth:`_assert_meeting_attended` documents for attendance
    that was never recorded.

    Lives here rather than on ``GuestCheckInService`` because two callers need
    it: the check-in hook that offers an advance, and the stage gate that
    decides whether an advance has its evidence. Both must answer identically
    or one will offer what the other refuses.
    """
    linked_event_type = config.get("linked_event_type")
    if linked_event_type:
        event_type = (
            event.event_type.value
            if hasattr(event.event_type, "value")
            else event.event_type
        )
        if str(event_type) != str(linked_event_type):
            return False
        linked_category = config.get("linked_event_category")
        return not linked_category or event.custom_category == linked_category

    linked_event_id = config.get("linked_event_id")
    if linked_event_id:
        return str(linked_event_id) == str(event.id)

    return False


# The meeting gate's refusals reach a single Advance through
# safe_error_detail, which replaces any message over 300 characters with a
# generic error, so the coordinator saw no reason and no remedy. The fixed text
# is kept short for that reason, and the names spliced into it are clipped:
# an event title may run to 200 characters and a stage name to 255.
_MESSAGE_NAME_LIMIT = 50


def _name_for_message(name: Optional[str]) -> str:
    name = name or ""
    if len(name) <= _MESSAGE_NAME_LIMIT:
        return name
    return name[: _MESSAGE_NAME_LIMIT - 1].rstrip() + "…"


def meeting_stage_names_an_event(config: Dict[str, Any]) -> bool:
    """Whether a meeting stage identifies the event its applicants must attend.

    This is what separates the two kinds of stage the one ``meeting`` type has
    always covered. "Meet with the Chief" is an arrangement between two people:
    nothing records it, and the coordinator's word is the only evidence there
    will ever be. "Attend a business meeting" names an event the department
    runs, check-in produces a record of who was in the room, and the department
    that configured it meant it as a condition of proceeding.

    Only the second can be graded, so only the second is enforced — on every
    path, a hand advance and a drag across the board included. Before, the gate
    read the *caller* rather than the stage, so it applied to a bulk advance and
    not to the same coordinator advancing the same applicant one card at a
    time; the stage read "Attend a business meeting" either way.

    A refusal here is never a dead end. The remedies, in the order a
    coordinator should reach for them: record the attendance that happened (add
    the applicant to the event's attendees and check them in, which makes the
    record true rather than working around it); un-tick Required on the stage
    and Skip it; or clear the stage's Auto-Link Event Type, which is the
    department deciding this stage is an arrangement after all.
    """
    return bool(config.get("linked_event_type") or config.get("linked_event_id"))


def _incomplete_required_steps(
    prospect: ProspectiveMember, completing_step_id: Optional[str] = None
) -> List[str]:
    """Names of the prospect's required stages not yet completed, in order.

    Conversion is where the department admits the applicant, so every stage
    it marked Required has to be finished first. Nothing checked this: a
    Multi-Signer Approval stage requiring the Chief and the President could
    be converted past by the coordinator alone, with neither signature on
    file (workflow review W16-1).

    A skipped stage does not count. Skip already refuses a required stage;
    one skipped while it was optional and made required afterwards has to
    be completed like any other. ``completing_step_id`` is the stage the
    conversion itself finishes, which is graded separately: the automatic
    path converts before it records the final stage's completion, and a
    manual Convert is how a coordinator finishes the stage the applicant is
    on (see ``_do_transfer``).

    A stage added behind the applicant is waived for them (owner decision,
    MP2-32): they were never offered it. It is recognised by having no
    progress row, since an application gets one for every stage its pipeline
    has on arrival, and by coming before the stage they are on, wherever it
    was added or dragged to. Moving them back onto it makes it theirs.

    ``required`` is nullable; a NULL reads as not required, which is how
    ``skip_current_step`` reads it too.
    """
    steps = prospect.pipeline.steps if prospect.pipeline else []
    offered = {str(p.step_id) for p in (prospect.step_progress or [])}
    position = next(
        (
            s.sort_order
            for s in steps
            if str(s.id) == str(prospect.current_step_id or completing_step_id)
        ),
        None,
    )
    completed = {
        str(p.step_id)
        for p in (prospect.step_progress or [])
        if p.status == StepProgressStatus.COMPLETED
    }
    return [
        step.name
        for step in sorted(steps, key=lambda s: s.sort_order)
        if step.required
        and str(step.id) not in completed
        and str(step.id) != str(completing_step_id)
        and not (
            position is not None
            and step.sort_order < position
            and str(step.id) not in offered
        )
    ]


def _required_steps_refusal(names: List[str]) -> str:
    noun = "stage is" if len(names) == 1 else "stages are"
    return list_within_detail_limit(
        f"This applicant cannot be converted yet: the required {noun} not "
        "complete: ",
        [f"'{n}'" for n in names],
        ".",
    )


def _approval_roles_held(member: Any) -> set[str]:
    """Every approval-role name this member answers to.

    Casefolded. A position is known by its slug and its name; stage presets
    store office keys ("chief") while the matching default position is
    slugged differently ("fire_chief"), so the office catalog is resolved
    too and a Fire Chief is recognized as holding the "chief" role. Shared by
    the sign-off itself and the list of sign-offs waiting on a member, so the
    two cannot disagree about who may sign.
    """
    positions = list(member.positions or [])
    roles = {
        value.casefold()
        for position in positions
        for value in (position.slug, position.name)
        if value
    }
    slugs = {slug.casefold() for slug in held_position_slugs(member)}
    roles |= slugs
    for office in OFFICE_CATALOG:
        position_slugs = office.get("position_slugs")
        office_slugs = (
            {str(slug).casefold() for slug in position_slugs}
            if isinstance(position_slugs, list)
            else set()
        )
        if slugs & office_slugs:
            roles.add(str(office["key"]).casefold())
            roles.add(str(office["label"]).casefold())
    return roles


def _required_approver_roles(config: Optional[Dict[str, Any]]) -> List[str]:
    """A multi-approval stage's configured approver roles, as matched.

    The stage editor stores what was typed, so " chief" is a value a stage can
    hold, and compared verbatim it matches no holder — the stage can never
    complete. Stripping here is the single point every approval check reads
    through. Blank entries are kept, not dropped: a role nobody can hold keeps
    the stage closed, whereas dropping it could leave a stage with no required
    approvers, which would let it complete without any sign-off at all.
    """
    return [str(r).strip() for r in (config or {}).get("required_approvers") or []]


def _signed_in_order(config: Optional[Dict[str, Any]]) -> bool:
    return (config or {}).get("approval_order") == "sequential"


def _roles_before(required: List[str], role: str, approved: Set[str]) -> List[str]:
    """The roles listed ahead of ``role`` that have not signed yet."""
    earlier: List[str] = []
    for listed in required:
        if listed.casefold() == role.casefold():
            break
        if listed.casefold() not in approved:
            earlier.append(listed)
    return earlier


def _approval_note_missing(
    config: Optional[Dict[str, Any]], notes: Optional[str]
) -> bool:
    return (config or {}).get("require_notes") is True and not (notes or "").strip()


def _required_interviewer_positions(config: Optional[Dict[str, Any]]) -> List[str]:
    """An interview stage's required interviewer positions, as matched.

    Stripped and blank-keeping for the reason :func:`_required_approver_roles`
    gives: a blank entry nobody can hold keeps the stage closed rather than
    quietly dropping a requirement.
    """
    raw = (config or {}).get("required_interviewer_positions") or []
    if not isinstance(raw, list):
        return []
    return [str(p).strip() for p in raw]


# Office over committee over platform position, before priority is compared.
# A position with no kind predates the column and is an office.
_TITLE_KIND_RANK = {
    POSITION_KIND_OFFICE: 2,
    POSITION_KIND_COMMITTEE: 1,
    POSITION_KIND_SYSTEM: 0,
}


def interviewer_title(positions: Iterable[Any]) -> Optional[str]:
    """The title an interviewer signs an interview with, from their positions.

    The most senior office, then committee, by ``priority``; a platform
    position (a rank mirror, the owner) only when the member holds nothing
    else. The baseline ``member`` position is never a title: every member
    holds it, so it says nothing about who conducted the interview.
    """
    candidates = [
        p for p in positions if p.name and (p.slug or "").casefold() != "member"
    ]
    if not candidates:
        return None
    best = max(
        candidates,
        key=lambda p: (_TITLE_KIND_RANK.get(p.kind, 2), p.priority or 0),
    )
    return str(best.name)


def _normalize_checklist_key(value: Any) -> str:
    return unicodedata.normalize("NFKC", str(value or "")).strip().casefold()


def _checklist_keys(item: Any) -> Set[str]:
    """What a tick may name a checklist item by, normalized: its id or its label.

    Items are stored as a bare label or as ``{"id", "label"}``. The screen
    ticks by label; an API client may send the id.
    """
    if isinstance(item, dict):
        values = [item.get("id"), item.get("label")]
    else:
        values = [item]
    return {key for key in map(_normalize_checklist_key, values) if key}


def _assert_movable(prospect: ProspectiveMember, action: str) -> None:
    """Raise unless the prospect's status permits pipeline movement.

    ``action`` is the verb shown to the coordinator ("advanced", "moved
    back"), so the refusal names both what was attempted and why it was
    refused rather than failing silently.
    """
    status = prospect.status
    if status == _MOVABLE_STATUS:
        return
    reason = _STATUS_BLOCK_REASON.get(
        status, str(getattr(status, "value", status) or "not active")
    )
    raise ValueError(
        f"This applicant is {reason} and cannot be {action}. "
        f"Reactivate the application first."
    )


def _assert_open(prospect: ProspectiveMember, action: str) -> None:
    """Raise unless the application is still open.

    Weaker than :func:`_assert_movable` on purpose: this gates work that is
    legitimate on a paused application (an interview held while a candidate
    sorts out a scheduling conflict) but not on a closed one. ``action`` is
    the verb shown to the coordinator, as above.
    """
    status = prospect.status
    if status not in CLOSED_PROSPECT_STATUSES:
        return
    reason = _STATUS_BLOCK_REASON.get(
        status, str(getattr(status, "value", status) or "closed")
    )
    # A transferred applicant is a member now, so "reactivate the
    # application" is not the way out of this one — it would be advice to
    # re-run somebody through the pipeline they already completed.
    remedy = (
        ""
        if status == ProspectStatus.TRANSFERRED
        else " Reactivate the application first."
    )
    raise ValueError(f"This applicant is {reason} and cannot be {action}.{remedy}")


TARGET_ROLE_SET_BY_KEY = "target_role_set_by"


def _with_target_role_setter(
    metadata: Dict[str, Any], target_role_id: Any, set_by: Optional[str]
) -> Dict[str, Any]:
    """``metadata`` with the target-role setter recorded by the server.

    Automatic conversion applies a stored target role only while the member
    who chose it may grant it (see ``_target_role_setter_may_grant``), so the
    record of who chose it must not be writable by anyone else. Client metadata
    reaches ``create_prospect`` verbatim -- a public form submission's answers
    land at its top level -- so any incoming value is discarded and the key is
    rewritten on every write of ``target_role_id``, the only way that column is
    set.
    """
    result = copy.deepcopy(metadata)
    result.pop(TARGET_ROLE_SET_BY_KEY, None)
    if target_role_id and set_by:
        result[TARGET_ROLE_SET_BY_KEY] = str(set_by)
    return result


def _vote_stage_percentage(value: Any) -> Optional[int]:
    """A vote stage's supermajority percentage as the whole number a ballot
    item holds (``BallotItem.victory_percentage`` is an int), or None when
    none was set.

    JSON has one number type, so ``75.0`` is the 75 the editor typed and is
    accepted. Anything else — a fraction, a string, a boolean, a value
    outside 1-100 — raises ``ValueError``.
    """
    if value is None:
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 100:
        raise ValueError(
            "A vote stage's required percentage must be a whole number " "from 1 to 100"
        )
    return value


def _assert_document_stage_config(step_type: Any, config: Any) -> None:
    """Refuse a required document whose name no upload could be filed under."""
    if (
        getattr(step_type, "value", step_type) != PipelineStepType.DOCUMENT_UPLOAD.value
        or not isinstance(config, dict)
        or not isinstance(config.get("required_document_types"), list)
    ):
        return
    limit = ProspectDocument.document_type.type.length
    for name in config["required_document_types"]:
        if len(str(name).strip()) > limit:
            raise ValueError(f"A document name can be up to {limit} characters long.")


def _assert_vote_stage_config(step_type: Any, config: Any) -> None:
    """Refuse a vote stage config whose pass rule no ballot item can carry.

    Only Supermajority reads the percentage. The editor keeps one typed under
    it when the coordinator switches rule, so a leftover on any other rule is
    ignored here as it is at assignment (``_stage_pass_rule``).
    """
    if str(getattr(step_type, "value", step_type)) != (
        PipelineStepType.ELECTION_VOTE.value
    ):
        return
    if isinstance(config, dict) and config.get("victory_condition") == "supermajority":
        _vote_stage_percentage(config.get("victory_percentage"))


class ApplicantEmailInUseError(ValueError):
    """Another active applicant in the organization already has this email."""


def _stage_entry_time() -> datetime:
    """Now, to the whole second.

    MySQL rounds a DATETIME to the nearest second, so the raw time could be
    stored up to half a second ahead and read back as -1 days in stage.
    """
    return datetime.now(timezone.utc).replace(microsecond=0)


def _ballot_statement(config: Optional[Dict[str, Any]]) -> str:
    """The package's supporting statement, refused if a ballot can't hold it.

    A longer one stored on a ballot would fail every later read of the
    election, because the response schema has the same limit.
    """
    statement = str((config or {}).get("supporting_statement") or "").strip()
    if len(statement) > BALLOT_ITEM_DESCRIPTION_MAX:
        raise ValueError(
            "The supporting statement is longer than the "
            f"{BALLOT_ITEM_DESCRIPTION_MAX:,} characters a ballot can show"
        )
    return statement


class MembershipPipelineService:
    """Service for membership pipeline management"""

    # Ceiling on cards returned by the kanban board. Well above any real
    # department's active pipeline, so it is a guard against an unbounded
    # response rather than a paging size — per-column counts stay exact even
    # when it bites.
    MAX_KANBAN_CARDS = 500

    def __init__(self, db: AsyncSession):
        self.db = db

    # =========================================================================
    # Pipeline CRUD
    # =========================================================================

    async def list_pipelines(
        self, organization_id: str, include_templates: bool = True
    ) -> List[MembershipPipeline]:
        """List all pipelines for an organization"""
        query = (
            select(MembershipPipeline)
            .where(MembershipPipeline.organization_id == organization_id)
            .options(selectinload(MembershipPipeline.steps))
            .order_by(
                MembershipPipeline.is_default.desc(), MembershipPipeline.created_at
            )
        )
        if not include_templates:
            query = query.where(MembershipPipeline.is_template.is_(False))
        result = await self.db.execute(query)
        pipelines = list(result.scalars().all())

        # Count prospects per pipeline with one aggregate query instead of
        # eager-loading the full `prospects` relationship — a years-old
        # pipeline can carry thousands of historical applicants, and the
        # endpoint only ever calls len() on the collection. Materializing
        # every full ProspectiveMember row (all PII columns included) on
        # every GET /pipelines was an unbounded read with no caller benefit.
        await self._attach_applicant_counts(pipelines)
        return pipelines

    async def _attach_applicant_counts(
        self, pipelines: List[MembershipPipeline]
    ) -> None:
        """Set how many applicants each pipeline has, and how many are open.

        Non-mapped attributes, same pattern as ``pipeline_name`` on
        ProspectiveMember (see get_prospect). Open is active or on hold: the
        applications a change to the stages affects, and the ones that stop a
        pipeline being deleted.
        """
        for p in pipelines:
            p.prospect_count = 0
            p.open_prospect_count = 0
        if not pipelines:
            return
        rows = await self.db.execute(
            select(
                ProspectiveMember.pipeline_id,
                ProspectiveMember.status,
                func.count(ProspectiveMember.id),
            )
            .where(ProspectiveMember.pipeline_id.in_([p.id for p in pipelines]))
            .group_by(ProspectiveMember.pipeline_id, ProspectiveMember.status)
        )
        by_id = {str(p.id): p for p in pipelines}
        for pipeline_id, status, count in rows.all():
            pipeline = by_id[str(pipeline_id)]
            pipeline.prospect_count += count
            if status in (ProspectStatus.ACTIVE, ProspectStatus.ON_HOLD):
                pipeline.open_prospect_count += count

    async def get_pipeline_with_counts(
        self, pipeline_id: str, organization_id: str
    ) -> Optional[MembershipPipeline]:
        """A pipeline as the settings screen shows it, applicants counted."""
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if pipeline is not None:
            await self._attach_applicant_counts([pipeline])
        return pipeline

    async def get_pipeline(
        self,
        pipeline_id: str,
        organization_id: str,
        *,
        lock_for_update: bool = False,
    ) -> Optional[MembershipPipeline]:
        """Get a single pipeline by ID.

        ``lock_for_update`` takes a row lock on the pipeline itself, which is
        what serializes work that reads the step list and then writes a value
        derived from it (see ``add_step``'s sort_order allocation). The lock is
        on the parent row only — ``steps`` is loaded by a separate SELECT — so
        it orders those allocations against each other without locking every
        step against unrelated reads.
        """
        query = (
            select(MembershipPipeline)
            .where(
                and_(
                    MembershipPipeline.id == pipeline_id,
                    MembershipPipeline.organization_id == organization_id,
                )
            )
            .options(selectinload(MembershipPipeline.steps))
            # Refresh identity-map instances so a pipeline read after
            # add_step/reorder in the same session sees the current steps
            # collection, not the one cached at creation time.
            .execution_options(populate_existing=True)
        )
        if lock_for_update:
            query = query.with_for_update(of=MembershipPipeline)
        result = await self.db.execute(query)
        return result.scalars().first()

    async def create_pipeline(
        self,
        organization_id: str,
        name: str,
        description: Optional[str] = None,
        is_template: bool = False,
        is_default: bool = False,
        is_active: bool = True,
        auto_transfer_on_approval: bool = False,
        inactivity_config: Optional[Dict[str, Any]] = None,
        steps: Optional[List[Dict[str, Any]]] = None,
        conversion_config: Optional[Dict[str, Any]] = None,
        created_by: Optional[str] = None,
        public_status_enabled: bool = False,
        public_show_future_stages: bool = True,
    ) -> MembershipPipeline:
        """Create a new pipeline with optional initial steps"""
        # If setting as default, unset other defaults first
        if is_default:
            await self._unset_default_pipeline(organization_id)

        pipeline = MembershipPipeline(
            id=generate_uuid(),
            organization_id=organization_id,
            name=name,
            description=description,
            is_template=is_template,
            is_default=is_default,
            is_active=is_active,
            auto_transfer_on_approval=auto_transfer_on_approval,
            inactivity_config=self._with_purge_start(inactivity_config, None),
            conversion_config=conversion_config,
            created_by=created_by,
            public_status_enabled=public_status_enabled,
            public_show_future_stages=public_show_future_stages,
        )
        self.db.add(pipeline)
        await self.db.flush()

        if steps:
            # Supplied positions are honoured only if they are usable as a set:
            # every entry carrying one, and no two the same. That keeps a
            # duplicated pipeline's exact numbering, gaps included. The moment
            # they collide they are not an ordering at all, and under the
            # unique index a single duplicate is an IntegrityError that loses
            # the whole pipeline — so fall back to the list order, which is the
            # real intent whether the steps came from a template or from
            # duplicate_pipeline reading a source in sort_order.
            requested_orders = [step_data.get("sort_order") for step_data in steps]
            honour_requested = None not in requested_orders and len(
                set(requested_orders)
            ) == len(requested_orders)

            for i, step_data in enumerate(steps):
                sort_order = requested_orders[i] if honour_requested else i
                await self._assert_email_template_in_org(
                    step_data.get("email_template_id"), organization_id
                )
                await self._assert_form_in_org(step_data.get("config"), organization_id)
                _assert_vote_stage_config(
                    step_data.get("step_type"), step_data.get("config")
                )
                step = MembershipPipelineStep(
                    id=generate_uuid(),
                    pipeline_id=pipeline.id,
                    name=step_data["name"],
                    description=step_data.get("description"),
                    step_type=step_data.get("step_type", "checkbox"),
                    action_type=step_data.get("action_type"),
                    is_first_step=step_data.get("is_first_step", i == 0),
                    is_final_step=step_data.get("is_final_step", False),
                    sort_order=sort_order,
                    email_template_id=step_data.get("email_template_id"),
                    required=step_data.get("required", True),
                    config=self._new_stage_config(
                        step_data.get("step_type"), step_data.get("config")
                    ),
                    inactivity_timeout_days=step_data.get("inactivity_timeout_days"),
                    notify_prospect_on_completion=step_data.get(
                        "notify_prospect_on_completion", False
                    ),
                    public_visible=step_data.get("public_visible", True),
                )
                self.db.add(step)

        await self.db.commit()

        # As add_step does: a stage naming a form makes that form one that
        # creates applicants.
        for step_data in steps or []:
            form_id = (step_data.get("config") or {}).get("form_id")
            if form_id:
                await self._ensure_membership_form_integration(form_id, organization_id)

        created = await self.get_pipeline(pipeline.id, organization_id)
        if created is None:
            raise RuntimeError(f"Pipeline {pipeline.id} not found after commit")
        return created

    @staticmethod
    def _new_stage_config(step_type: Any, config: Any) -> Dict[str, Any]:
        """A new stage's own copy of its settings, with stored defaults filled.

        A Follow-up Form stage advances on submission unless the department
        unticks it. Stored rather than read as a default because
        ``_try_auto_advance_step`` treats a missing key as off.
        """
        stored = copy.deepcopy(config) if isinstance(config, dict) else {}
        if (
            getattr(step_type, "value", step_type)
            == PipelineStepType.FOLLOW_UP_FORM.value
        ):
            stored.setdefault("auto_advance", True)
        return stored

    # Fields that may never be set via the generic update dict
    _PIPELINE_PROTECTED_FIELDS = frozenset(
        {
            "id",
            "organization_id",
            "created_by",
            "created_at",
            "updated_at",
            "steps",
            "prospects",
            # Pausing freezes applicants and re-opening releases them, so
            # these move only through RecruitmentPauseService.
            "recruitment_paused",
            "recruitment_pause_mode",
            "recruitment_pause_freezes_applicants",
            "recruitment_pause_message",
            "recruitment_paused_at",
            "recruitment_paused_by",
            "recruitment_reopens_at",
            "recruitment_hold_retention_days",
        }
    )

    async def update_pipeline(
        self, pipeline_id: str, organization_id: str, data: Dict[str, Any]
    ) -> Optional[MembershipPipeline]:
        """Update a pipeline's properties"""
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if not pipeline:
            return None

        if data.get("is_default") and not pipeline.is_default:
            await self._unset_default_pipeline(organization_id)

        if "inactivity_config" in data:
            data = {
                **data,
                "inactivity_config": self._with_purge_start(
                    data["inactivity_config"], pipeline.inactivity_config
                ),
            }
        apply_updates(pipeline, data, skip=self._PIPELINE_PROTECTED_FIELDS)

        await self.db.commit()
        return await self.get_pipeline(pipeline_id, organization_id)

    async def delete_pipeline(self, pipeline_id: str, organization_id: str) -> bool:
        """Delete a pipeline.

        Raises ``ValueError`` if active or on-hold prospects still
        reference this pipeline.  Cascades to steps; prospects with
        terminal statuses have their ``pipeline_id`` set to NULL.
        """
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if not pipeline:
            return False

        # Guard: refuse to delete if active prospects are attached.
        active_count_result = await self.db.execute(
            select(func.count()).where(
                ProspectiveMember.pipeline_id == pipeline_id,
                ProspectiveMember.status.in_(
                    [
                        ProspectStatus.ACTIVE,
                        ProspectStatus.ON_HOLD,
                    ]
                ),
            )
        )
        active_count = active_count_result.scalar() or 0
        if active_count > 0:
            raise ValueError(
                "Cannot delete pipeline — "
                f"{counted(active_count, 'active or on-hold prospect is', 'active or on-hold prospects are')} "
                f"still assigned to it. Move or resolve "
                f"them before deleting."
            )

        await self.db.delete(pipeline)
        await self.db.commit()
        return True

    async def duplicate_pipeline(
        self,
        pipeline_id: str,
        organization_id: str,
        new_name: str,
        created_by: Optional[str] = None,
    ) -> Optional[MembershipPipeline]:
        """Duplicate a pipeline (useful for creating from templates)"""
        source = await self.get_pipeline(pipeline_id, organization_id)
        if not source:
            return None

        steps = [
            {
                "name": step.name,
                "description": step.description,
                "step_type": (
                    step.step_type.value
                    if isinstance(step.step_type, PipelineStepType)
                    else step.step_type
                ),
                "action_type": (
                    step.action_type.value
                    if step.action_type and hasattr(step.action_type, "value")
                    else step.action_type
                ),
                "is_first_step": step.is_first_step,
                "is_final_step": step.is_final_step,
                "sort_order": step.sort_order,
                "email_template_id": step.email_template_id,
                "required": step.required,
                "config": step.config or {},
                "inactivity_timeout_days": step.inactivity_timeout_days,
                "notify_prospect_on_completion": step.notify_prospect_on_completion,
                "public_visible": step.public_visible,
            }
            for step in source.steps
        ]

        source_step_ids = [str(step.id) for step in source.steps]
        source_groups = copy.deepcopy(source.report_stage_groups or [])

        created = await self.create_pipeline(
            organization_id=organization_id,
            name=new_name,
            description=source.description,
            is_template=False,
            is_default=False,
            is_active=bool(source.is_active),
            auto_transfer_on_approval=bool(source.auto_transfer_on_approval),
            inactivity_config=copy.deepcopy(source.inactivity_config),
            conversion_config=copy.deepcopy(source.conversion_config),
            steps=steps,
            created_by=created_by,
            public_status_enabled=bool(source.public_status_enabled),
            public_show_future_stages=bool(source.public_show_future_stages),
        )
        if not source_groups:
            return created

        # The report's groups name stages by id, and the copy's stages have
        # their own. Both lists are in stage order, so position matches them.
        new_ids = dict(zip(source_step_ids, (str(step.id) for step in created.steps)))
        created.report_stage_groups = [
            {
                **group,
                "step_ids": [
                    new_ids[str(sid)]
                    for sid in group.get("step_ids", [])
                    if str(sid) in new_ids
                ],
            }
            for group in source_groups
        ]
        await self.db.commit()
        return await self.get_pipeline(created.id, organization_id)

    async def _unset_default_pipeline(self, organization_id: str):
        """Unset the current default pipeline for an organization"""
        await self.db.execute(
            update(MembershipPipeline)
            .where(
                and_(
                    MembershipPipeline.organization_id == organization_id,
                    MembershipPipeline.is_default.is_(True),
                )
            )
            .values(is_default=False)
        )

    # =========================================================================
    # Step CRUD
    # =========================================================================

    async def _assert_email_template_in_org(
        self, email_template_id: Any, organization_id: str
    ) -> None:
        # MP-5 (XC-1): a step's email_template_id is a client-supplied FK to the
        # org-scoped EmailTemplate used when the stage email fires. Validate it
        # belongs to the caller's org (optional — a step need not send email).
        await assert_in_org(
            self.db,
            EmailTemplate,
            email_template_id,
            organization_id,
            allow_none=True,
            label="email template",
        )
        if not email_template_id:
            return
        # Only a custom template is written for an applicant. A system one
        # (a password reset, a shift reminder) expects its own recipient and
        # variables, and would reach the prospect with its blanks unfilled.
        template_type = await self.db.scalar(
            select(EmailTemplate.template_type).where(
                EmailTemplate.id == str(email_template_id),
                EmailTemplate.organization_id == organization_id,
            )
        )
        if template_type != EmailTemplateType.CUSTOM:
            raise ValueError(
                "Only a custom email template can be linked to a pipeline stage"
            )

    async def _assert_form_in_org(
        self, config: Optional[Dict[str, Any]], organization_id: str
    ) -> None:
        # A step's config.form_id is a client-supplied FK to an org-scoped
        # Form. This must reject the write *before* the step is persisted —
        # _ensure_membership_form_integration (below) runs afterward, only
        # best-effort stamps the form's integration_type, and logs-and-returns
        # rather than raising when its own org-scoped lookup fails, so it
        # cannot be relied on to gate a cross-tenant form_id out of storage.
        from app.models.forms import Form

        form_id = config.get("form_id") if isinstance(config, dict) else None
        await assert_in_org(
            self.db, Form, form_id, organization_id, allow_none=True, label="form"
        )
        # A Follow-up Form stage names its form under its own key. Sharing
        # `form_id` would run _ensure_membership_form_integration on it, and
        # every follow-up submission would then file a new applicant.
        follow_up_id = (
            config.get("follow_up_form_id") if isinstance(config, dict) else None
        )
        await assert_in_org(
            self.db,
            Form,
            follow_up_id,
            organization_id,
            allow_none=True,
            label="follow-up form",
        )

    async def add_step(
        self, pipeline_id: str, organization_id: str, data: Dict[str, Any]
    ) -> Optional[MembershipPipelineStep]:
        """Add a step to a pipeline"""
        # Locked, because the sort_order allocation below reads the step list
        # and writes a value derived from it. Two coordinators adding a stage
        # at once — or one of them double-clicking, or two API clients — both
        # read the same steps and compute the same max+1. The lock is what
        # makes the second one read the first one's committed row and pick the
        # next slot; the unique index on (pipeline_id, sort_order) is only the
        # backstop, and reaching it means somebody gets an error instead of a
        # stage. The lock is released by the commit at the end of this method.
        pipeline = await self.get_pipeline(
            pipeline_id, organization_id, lock_for_update=True
        )
        if not pipeline:
            return None

        await self._assert_email_template_in_org(
            data.get("email_template_id"), organization_id
        )
        await self._assert_form_in_org(data.get("config"), organization_id)
        _assert_vote_stage_config(data.get("step_type"), data.get("config"))
        _assert_document_stage_config(data.get("step_type"), data.get("config"))

        # Determine sort_order if not provided — or if the one provided would
        # collide. sort_order is not just display order: "the next stage" is
        # an index into the steps sorted by it, so two stages sharing a value
        # make both the column order and the destination of an advance depend
        # on how the sort happened to break the tie. The builder used to send
        # ``stages.length``, which collides with a live stage the moment any
        # earlier stage has been deleted (deletion left gaps). An explicit,
        # non-colliding value is still honoured, so the API is unchanged for
        # callers that pick their own order.
        # Locked and current. The pipeline-row lock orders two adds against
        # each other, but `pipeline.steps` still comes off this transaction's
        # snapshot — so a stage committed by someone else after the snapshot
        # opened was invisible here, and max+1 landed on a value it already
        # held. That reached the unique index as an IntegrityError rather than
        # the silent duplicate it used to be, which is better but still a 500.
        taken = {s.sort_order for s in await self._load_steps_for_update(pipeline_id)}
        if (
            "sort_order" not in data
            or data["sort_order"] is None
            or data["sort_order"] in taken
        ):
            max_order = max(taken, default=-1)
            data["sort_order"] = max_order + 1

        data["config"] = self._new_stage_config(
            data.get("step_type"), data.get("config")
        )

        step = MembershipPipelineStep(
            id=generate_uuid(),
            pipeline_id=pipeline_id,
            name=data["name"],
            description=data.get("description"),
            step_type=data.get("step_type", "checkbox"),
            action_type=data.get("action_type"),
            is_first_step=data.get("is_first_step", False),
            is_final_step=data.get("is_final_step", False),
            sort_order=data["sort_order"],
            email_template_id=data.get("email_template_id"),
            required=data.get("required", True),
            config=data.get("config", {}),
            inactivity_timeout_days=data.get("inactivity_timeout_days"),
            notify_prospect_on_completion=data.get(
                "notify_prospect_on_completion", False
            ),
            public_visible=data.get("public_visible", True),
        )
        self.db.add(step)
        await self.db.commit()
        await self.db.refresh(step)

        # If the step references a form, ensure a MEMBERSHIP_INTEREST
        # FormIntegration exists so form submissions auto-create prospects.
        config = data.get("config") or {}
        form_id = config.get("form_id")
        if form_id:
            await self._ensure_membership_form_integration(form_id, organization_id)

        return step

    _STEP_PROTECTED_FIELDS = frozenset(
        {
            "id",
            "pipeline_id",
            "created_at",
            "updated_at",
            "pipeline",
            "progress_records",
            # Reordering is its own operation. The generic update accepted a
            # sort_order and wrote it verbatim, so a PUT naming a value another
            # stage already held created a duplicate — the ambiguous ordering
            # every other path is careful to avoid, reachable in one request.
            # Under the unique index it would be an IntegrityError instead,
            # which is no better a way to find out. `reorder_steps` is the
            # supported way to move a stage, and it is what the builder's
            # drag already calls. Mirrors training_program_service, which
            # strips phase_number from its own update for the same reason.
            "sort_order",
        }
    )

    async def update_step(
        self, step_id: str, pipeline_id: str, organization_id: str, data: Dict[str, Any]
    ) -> Optional[MembershipPipelineStep]:
        """Update a pipeline step"""
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if not pipeline:
            return None

        step = next((s for s in pipeline.steps if s.id == step_id), None)
        if not step:
            return None

        if "email_template_id" in data:
            await self._assert_email_template_in_org(
                data.get("email_template_id"), organization_id
            )
        if "config" in data:
            await self._assert_form_in_org(data.get("config"), organization_id)
            _assert_vote_stage_config(
                data.get("step_type") or step.step_type, data.get("config")
            )
            _assert_document_stage_config(
                data.get("step_type") or step.step_type, data.get("config")
            )

        # Capture the old form_id before applying updates so we can clean up
        # the integration if the step is being reassigned to a different form.
        old_config = step.config if isinstance(step.config, dict) else {}
        old_form_id = old_config.get("form_id")

        apply_updates(step, data, skip=self._STEP_PROTECTED_FIELDS)

        await self.db.commit()
        await self.db.refresh(step)

        # If the updated config references a form, ensure a
        # MEMBERSHIP_INTEREST FormIntegration exists.
        new_config = data.get("config") or (step.config if step.config else {})
        new_form_id = (
            new_config.get("form_id") if isinstance(new_config, dict) else None
        )
        if new_form_id:
            await self._ensure_membership_form_integration(new_form_id, organization_id)

        # If the form changed, clean up the old form's integration (if no
        # other step still references it).
        if old_form_id and old_form_id != new_form_id:
            await self._cleanup_orphaned_form_integration(old_form_id, organization_id)

        return step

    async def delete_step(
        self, step_id: str, pipeline_id: str, organization_id: str
    ) -> bool:
        """Remove a step from a pipeline.

        If any active/on-hold prospects have this step as their
        ``current_step_id``, they are automatically advanced to the
        next step (or to the previous step if this is the last one)
        before the step is deleted.
        """
        # Locked for the same reason ``add_step`` is, and then some: the
        # gap-closing renumber at the end writes a value to every survivor,
        # derived from a step list read here. Two coordinators deleting
        # different stages at once would otherwise both read the same
        # collection, and the second one's survivor list would still hold the
        # stage the first one has since deleted — so the renumber's UPDATE
        # names a row that is gone and SQLAlchemy raises StaleDataError,
        # failing an otherwise valid deletion with a 500. This lock orders the
        # two deletions; it is not on its own enough to make the step list
        # current, which is what ``_load_steps_for_update`` below is for.
        pipeline = await self.get_pipeline(
            pipeline_id, organization_id, lock_for_update=True
        )
        if not pipeline:
            return False

        # Locked and current; `pipeline.steps` is neither. See
        # `_load_steps_for_update`.
        locked_steps = await self._load_steps_for_update(pipeline_id)

        step = next((s for s in locked_steps if str(s.id) == str(step_id)), None)
        if not step:
            return False

        # Auto-advance any prospects sitting on this step.
        #
        # Locking, for the reason `_load_steps_for_update` exists: locking the
        # steps did nothing for this read. A locking read does not advance the
        # transaction's read view, so a plain SELECT here still answers from
        # the snapshot the transaction opened with — set by the auth query,
        # long before this method runs. Two coordinators deleting adjacent
        # stages is the case that bites: the first moves a prospect off stage A
        # onto stage B and commits, and the second, deleting B, cannot see them
        # there. It finds nobody stranded, deletes B, and `current_step_id` is
        # a FK with ON DELETE SET NULL — so the prospect is silently left on no
        # stage at all, which is exactly how someone disappears off the board.
        #
        # Scoped by organization_id as well, and not only for the usual reason:
        # `current_step_id` carries no index, so a bare FOR UPDATE on it scans
        # the table and next-key-locks every row it touches — every prospect in
        # every organization, for the length of a stage deletion. With the org
        # and status columns in the predicate this uses idx_prospect_org_status
        # and locks a narrow range instead.
        stranded_result = await self.db.execute(
            select(ProspectiveMember)
            .where(
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.current_step_id == step_id,
                ProspectiveMember.status.in_(
                    [
                        ProspectStatus.ACTIVE,
                        ProspectStatus.ON_HOLD,
                    ]
                ),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        stranded = list(stranded_result.scalars().all())
        fallback_step: Optional[MembershipPipelineStep] = None

        if stranded:
            sorted_steps = locked_steps
            step_idx = next(
                (i for i, s in enumerate(sorted_steps) if s.id == step_id),
                -1,
            )
            # Pick the next step, or the previous one if we're last.
            if step_idx >= 0 and step_idx < len(sorted_steps) - 1:
                fallback_step = sorted_steps[step_idx + 1]
            elif step_idx > 0:
                fallback_step = sorted_steps[step_idx - 1]
            else:
                fallback_step = None

            # Prospect ids are needed to repoint their progress rows below.
            stranded_ids = [str(p.id) for p in stranded]
            progress_rows: List[ProspectStepProgress] = []
            if fallback_step is not None and stranded_ids:
                # Deliberately not a locking read. (prospect_id, step_id) is
                # unique here, so a stale miss on this lookup would take the
                # `row is None` branch below and insert a duplicate — but once
                # the stranded read above is locking, there is no interleaving
                # that produces one. Whoever last moved this prospect wrote a
                # progress row for the stage they landed on, and that stage is
                # where the locking read now finds them, never the fallback
                # this deletion is about to pick. Adding a lock here would be
                # guarding a case that cannot arise.
                progress_result = await self.db.execute(
                    select(ProspectStepProgress).where(
                        ProspectStepProgress.prospect_id.in_(stranded_ids),
                        ProspectStepProgress.step_id == fallback_step.id,
                    )
                )
                progress_rows = list(progress_result.scalars().all())
            progress_by_prospect = {str(r.prospect_id): r for r in progress_rows}

            for prospect in stranded:
                prospect.current_step_id = fallback_step.id if fallback_step else None
                # Moving the pointer is not enough: the stage the applicant
                # lands on has to read as the one they are working. Left alone,
                # a backward fallback put them on a stage still stamped
                # completed (a green tick on the stage they are sitting in),
                # and a forward fallback on a stage still pending, which the
                # drawer filters out of the history entirely — so the progress
                # track disagreed with the Current Stage panel either way.
                if fallback_step is not None:
                    self._mark_stage_entered(
                        prospect,
                        fallback_step,
                        progress_by_prospect.get(str(prospect.id)),
                    )
                    await self.ensure_election_package_on_entry(prospect, fallback_step)
                await self._log_activity(
                    prospect_id=prospect.id,
                    action="step_deleted_auto_moved",
                    details={
                        "deleted_step_id": step_id,
                        "deleted_step_name": step.name,
                        "moved_to_step_id": (
                            fallback_step.id if fallback_step else None
                        ),
                    },
                )

            await self.db.flush()

        # Capture form_id before deleting so we can clean up the integration.
        config = step.config if isinstance(step.config, dict) else {}
        form_id = config.get("form_id")
        was_final = bool(step.is_final_step)

        await self.db.delete(step)
        await self.db.flush()

        # Close the gap the delete leaves. Left sparse, the next stage the
        # builder adds is numbered from the *count* of stages and so lands on
        # a value a survivor already holds — and a tie makes both the column
        # order and the destination of an advance arbitrary. Renumbering here
        # is what keeps that from ever arising; relative order is preserved.
        survivors = [s for s in locked_steps if str(s.id) != str(step_id)]
        await self._renumber_steps_densely(survivors)

        # The final mark goes to the new last stage, as reorder_steps moves
        # it. Lost with the deleted stage, "convert on approval" would stay
        # switched on with no stage left to trigger it.
        if was_final and survivors and not any(s.is_final_step for s in survivors):
            survivors[-1].is_final_step = True

        await self.db.commit()

        # If the deleted step referenced a form, remove the auto-created
        # MEMBERSHIP integration — but only if no other step still uses it.
        if form_id:
            await self._cleanup_orphaned_form_integration(form_id, organization_id)

        if fallback_step is not None:
            await self._announce_moved_prospects(
                stranded, fallback_step, organization_id
            )

        return True

    async def _announce_moved_prospects(
        self,
        prospects: List[ProspectiveMember],
        step: MembershipPipelineStep,
        organization_id: str,
    ) -> None:
        """Send the arrival emails for applicants a stage deletion moved.

        Runs after the deletion is committed. Sent inside it, a deletion that
        then failed had already emailed applicants a follow-up link that no
        longer existed and told case managers of a move that never happened,
        and the pipeline stayed locked while every email went out.

        Each applicant is committed on their own, and a failure is logged
        rather than raised: the stage is already gone, so an error here must
        not report the deletion as failed.
        """
        step_id = str(step.id)
        for prospect_id in [str(p.id) for p in prospects]:
            try:
                # Read again: a coordinator may have moved the applicant on
                # since the locks were released.
                prospect = (
                    await self.db.execute(
                        select(ProspectiveMember)
                        .where(
                            ProspectiveMember.id == prospect_id,
                            ProspectiveMember.organization_id == str(organization_id),
                            ProspectiveMember.current_step_id == step_id,
                        )
                        .execution_options(populate_existing=True)
                    )
                ).scalar_one_or_none()
                if prospect is None:
                    continue
                # A savepoint, not a rollback of the session: that would expire
                # every loaded row, the caller's signed-in user included, and
                # reading an expired row fails under the async driver.
                async with self.db.begin_nested():
                    await self._send_follow_up_on_entry(prospect, step)
                    await self._notify_case_managers_on_entry(prospect, step)
                await self.db.commit()
            except Exception as e:
                logger.error(
                    "Stage-arrival emails failed for prospect {} moved to stage {}: {}",
                    prospect_id,
                    step_id,
                    e,
                )

    async def _load_steps_for_update(
        self, pipeline_id: str
    ) -> List[MembershipPipelineStep]:
        """A pipeline's stages as of latest committed state, locked, in order.

        ``get_pipeline(..., lock_for_update=True)`` locks the pipeline row and
        so orders writers against each other, but ``steps`` arrives on a
        *separate* SELECT that takes no lock — and under InnoDB's default
        REPEATABLE READ a plain SELECT answers from the snapshot the
        transaction opened with. A coordinator whose transaction was already
        open when another coordinator's deletion committed therefore still
        finds the deleted stage in ``pipeline.steps``, hands it to
        ``_renumber_steps_densely``, and the flush UPDATEs a row that is gone:
        SQLAlchemy raises StaleDataError and a valid deletion 500s. That was
        the whole failure, and the parent-row lock alone did not prevent it.

        A locking read ignores the snapshot and returns latest committed rows,
        and ``populate_existing`` refreshes any stale instance already in the
        identity map rather than handing back the cached one. Rows a concurrent
        writer holds block here until it commits, which is the serialization
        the renumber needs. Always call this *after* the pipeline row lock, so
        every writer takes the two in the same order and none can deadlock.
        """
        result = await self.db.execute(
            select(MembershipPipelineStep)
            .where(MembershipPipelineStep.pipeline_id == pipeline_id)
            .order_by(MembershipPipelineStep.sort_order)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    async def _renumber_steps_densely(
        self, ordered_steps: List[MembershipPipelineStep]
    ) -> None:
        """Assign 0..n-1 to ``ordered_steps``, in the order given.

        Two passes, because ``(pipeline_id, sort_order)`` is unique and MySQL
        checks that per statement with no deferral: every final value a step
        is about to take may still be held by another step in the same set, so
        a single pass collides partway through and takes the whole transaction
        with it. Parking on negatives first vacates the entire 0..n-1 range
        before anything claims a slot in it.

        Negatives are safe to park on — the column has no CHECK, and the
        schema's ``ge=0`` lives on the request models rather than the row — but
        they must never outlive this call, which is why the flush between the
        passes is not optional and why callers commit immediately after.

        Ordering the writes instead of parking would work for a pure downward
        compaction and nothing else: a reorder moves values both ways. And the
        emission order is not the loop's to choose anyway — the unit of work
        sorts persistent instances by primary key, which here is a random
        UUID, so a single pass fails or survives on a coin toss rather than
        deterministically. This mirrors ``reorder_program_phases``, which
        solved the same problem behind the same kind of unique constraint.
        """
        for offset, step in enumerate(ordered_steps):
            step.sort_order = -(offset + 1)
        await self.db.flush()
        for index, step in enumerate(ordered_steps):
            step.sort_order = index
        await self.db.flush()

    async def reorder_steps(
        self, pipeline_id: str, organization_id: str, step_ids: List[str]
    ) -> Optional[List[MembershipPipelineStep]]:
        """Reorder steps in a pipeline.

        ``step_ids`` must name every step of the pipeline exactly once. It was
        previously applied verbatim, so a short or repeated list renumbered a
        subset and left the rest where they were — silently producing the
        duplicate ordering the rest of this service works to prevent, and
        returning 200. Validated here rather than trusted, the same way
        ``reorder_program_phases`` validates its own permutation.
        """
        # Locked like ``add_step`` and ``delete_step``: this reads the step
        # list and writes a position to every member of it, so a concurrent
        # delete would leave a stale step in ``steps_by_id`` and the renumber
        # would UPDATE a deleted row. Ordering the writers is this lock's job;
        # making the list current is ``_load_steps_for_update``'s.
        pipeline = await self.get_pipeline(
            pipeline_id, organization_id, lock_for_update=True
        )
        if not pipeline:
            return None

        # Locked and current; `pipeline.steps` is neither. The permutation
        # check below therefore compares against the stages that actually
        # exist, not the ones this transaction's snapshot remembers.
        steps_by_id = {
            str(s.id): s for s in await self._load_steps_for_update(pipeline_id)
        }
        ordered_ids = [str(step_id) for step_id in step_ids]
        if set(ordered_ids) != set(steps_by_id) or len(ordered_ids) != len(steps_by_id):
            raise ValueError(
                "The stage list must include every stage of this pipeline "
                "exactly once."
            )

        # ORM attribute mutation, not the Core UPDATEs this used to issue: the
        # two-phase renumber needs a flush between the passes, and the objects
        # are already loaded and are what the is_final_step normalization below
        # reads back.
        await self._renumber_steps_densely([steps_by_id[sid] for sid in ordered_ids])

        # is_final_step marks the approval stage whose completion may
        # auto-transfer the prospect to full membership. It is positional in
        # intent (templates and the UI flag the last stage), so after a
        # reorder the flag must follow the new last position — otherwise a
        # stage still flagged final can sit mid-pipeline and completing it
        # converts the prospect while later stages remain. Pipelines with no
        # final stage configured are left as-is: normalization must not
        # invent an auto-transfer trigger the admin never set up.
        ordered = await self.db.execute(
            select(
                MembershipPipelineStep.id,
                MembershipPipelineStep.is_final_step,
            )
            .where(MembershipPipelineStep.pipeline_id == pipeline_id)
            .order_by(MembershipPipelineStep.sort_order)
        )
        rows = ordered.all()
        if rows and any(row.is_final_step for row in rows):
            last_id = rows[-1].id
            await self.db.execute(
                update(MembershipPipelineStep)
                .where(
                    and_(
                        MembershipPipelineStep.pipeline_id == pipeline_id,
                        MembershipPipelineStep.id != last_id,
                    )
                )
                .values(is_final_step=False)
            )
            await self.db.execute(
                update(MembershipPipelineStep)
                .where(
                    and_(
                        MembershipPipelineStep.pipeline_id == pipeline_id,
                        MembershipPipelineStep.id == last_id,
                    )
                )
                .values(is_final_step=True)
            )
            await self.db.flush()

        # Re-query steps from the database instead of refreshing individual
        # attributes on existing ORM objects.  In async SQLAlchemy, Core
        # UPDATE statements can leave other column attributes expired, and
        # partial refresh (only sort_order) doesn't reload them.  Accessing
        # those expired attributes during Pydantic response serialization
        # then triggers a lazy load which is unsupported in async contexts,
        # causing a MissingGreenlet / Internal Server Error.
        result = await self.db.execute(
            select(MembershipPipelineStep)
            .where(MembershipPipelineStep.pipeline_id == pipeline_id)
            .order_by(MembershipPipelineStep.sort_order)
        )
        return list(result.scalars().all())

    # =========================================================================
    # Prospect CRUD
    # =========================================================================

    @staticmethod
    def _apply_prospect_exclusions(
        query,
        exclude_prospect_ids: Optional[Iterable[str]],
        only_prospect_ids: Optional[Iterable[str]] = None,
    ):
        """Drop specific prospect rows from a query over ``ProspectiveMember``.

        ``exclude_prospect_ids`` keeps a caller's own prospective-membership
        record out of the lists, boards and counts they can see (see
        app/api/prospect_privacy.py). ``only_prospect_ids`` keeps everything
        but the applicants they are assigned to out, for a member without
        ``prospective_members.view_all`` (app/services/prospect_access.py):
        None means no such limit, and an empty collection means none at all.
        """
        ids = [str(i) for i in (exclude_prospect_ids or []) if i]
        if ids:
            query = query.where(ProspectiveMember.id.notin_(ids))
        if only_prospect_ids is not None:
            only = [str(i) for i in only_prospect_ids if i]
            query = query.where(ProspectiveMember.id.in_(only) if only else sa_false())
        return query

    @staticmethod
    def _prospect_search_filter(search: str) -> ColumnElement[bool]:
        """Build the name/email search predicate for a prospect list query.

        Each whitespace-separated term must match somewhere, so "smith john"
        finds the same person as "john smith" — coordinators type the full
        name far more often than a single field, and matching the raw string
        against each column individually never hits.
        """

        terms = [t for t in search.split() if t]
        if not terms:
            terms = [search]

        clauses = []
        for term in terms:
            pattern = like_pattern(term)
            clauses.append(
                or_(
                    ProspectiveMember.first_name.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    ProspectiveMember.last_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    # Encrypted at rest: only a complete address matches.
                    ProspectiveMember.email_hash.in_(email_fingerprints(term)),
                )
            )
        return and_(*clauses)

    @staticmethod
    def _prospect_scope_clauses(
        organization_id: str,
        pipeline_id: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        event_id: Optional[str] = None,
        open_only: bool = False,
    ) -> List[ColumnElement[bool]]:
        """The WHERE clauses selecting a population of prospects.

        Shared by :meth:`list_prospects` and :meth:`get_pipeline_stats` so the
        stat header and the list it sits above cannot describe two different
        populations (CLAUDE.md #29). Before this existed the header counted the
        whole pipeline while the table counted the filtered set, so a search or
        a "came from" filter that matched nothing still rendered "Total Active:
        2" over an empty table, with no way to tell a filtered-out applicant
        from a missing one.

        Callers must have already confirmed ``event_id`` belongs to
        *organization_id*; the org clause below stops a foreign id returning
        rows, but it would read as "no applicants" rather than as the
        wrong-org id it is.
        """
        clauses: List[ColumnElement[bool]] = [
            ProspectiveMember.organization_id == organization_id
        ]
        if pipeline_id:
            clauses.append(ProspectiveMember.pipeline_id == pipeline_id)
        if status:
            clauses.append(ProspectiveMember.status == status)
        if open_only:
            clauses.append(
                ProspectiveMember.status.notin_(sorted(CLOSED_PROSPECT_STATUSES))
            )
        if event_id:
            clauses.append(
                or_(
                    ProspectiveMember.metadata_["source_event_id"].as_string()
                    == str(event_id),
                    select(ProspectEventLink.id)
                    .where(
                        ProspectEventLink.prospect_id == ProspectiveMember.id,
                        ProspectEventLink.event_id == str(event_id),
                    )
                    .exists(),
                )
            )
        if search:
            clauses.append(MembershipPipelineService._prospect_search_filter(search))
        return clauses

    async def list_prospects(
        self,
        organization_id: str,
        pipeline_id: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        event_id: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
        open_only: bool = False,
        only_prospect_ids: Optional[Iterable[str]] = None,
    ) -> tuple[List[ProspectiveMember], int]:
        """List prospects with filters.

        ``event_id`` narrows to prospects whose creation metadata names that
        event as their source or who have an explicit event link. Callers must
        have already confirmed
        the event belongs to *organization_id*; the prospect scope below stops
        a foreign id leaking rows, but it would read as "no applicants" rather
        than as the wrong-org id it is.

        ``open_only`` drops every closed application
        (:data:`CLOSED_PROSPECT_STATUSES`), which is what the pipeline board
        and applicant table want: a rejected applicant is out of the pipeline,
        not a card in the stage they were rejected at. It defaults off so the
        archive views can still ask for one closed status at a time.
        """
        query = (
            select(ProspectiveMember)
            .where(
                *self._prospect_scope_clauses(
                    organization_id=organization_id,
                    pipeline_id=pipeline_id,
                    status=status,
                    search=search,
                    event_id=event_id,
                    open_only=open_only,
                )
            )
            .options(
                selectinload(ProspectiveMember.current_step),
                selectinload(ProspectiveMember.pipeline),
                selectinload(ProspectiveMember.step_progress),
                # _prospect_list_item reads the target role's name, and both
                # the list and the kanban board go through it -- a lazy load
                # out of the async response path raises MissingGreenlet.
                selectinload(ProspectiveMember.target_role),
            )
        )
        query = self._apply_prospect_exclusions(
            query, exclude_prospect_ids, only_prospect_ids
        )

        # Count query
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Data query
        query = (
            query.order_by(ProspectiveMember.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        result = await self.db.execute(query)
        prospects = list(result.scalars().all())

        return prospects, total

    @staticmethod
    def enrich_prospect_list_item(
        prospect: ProspectiveMember, now: datetime
    ) -> Dict[str, Any]:
        """Compute derived fields for a prospect list response.

        Returns a dict with stage_entered_at, days_in_stage,
        days_in_pipeline, days_since_activity, inactivity_alert_level,
        and inactivity_timeout_days.  Called by the list_prospects
        endpoint to keep business logic out of the endpoint layer.
        """

        def _ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
            if dt is not None and dt.tzinfo is None:
                return dt.replace(tzinfo=timezone.utc)
            return dt

        stage_entered_at = None
        if prospect.current_step_id and prospect.step_progress:
            for sp in prospect.step_progress:
                if sp.step_id == prospect.current_step_id:
                    stage_entered_at = sp.entered_at
                    break
        if stage_entered_at is None:
            stage_entered_at = prospect.created_at

        stage_entered_at = _ensure_utc(stage_entered_at)
        p_created_at = _ensure_utc(prospect.created_at)
        p_updated_at = _ensure_utc(prospect.updated_at)

        days_in_stage = (now - stage_entered_at).days if stage_entered_at else 0
        days_in_pipeline = (now - p_created_at).days if p_created_at else 0
        last_activity = p_updated_at or p_created_at
        days_since_activity, timeout_days, inactivity_alert_level = (
            MembershipPipelineService.inactivity_standing(prospect, now)
        )
        # Only an active application is swept, so only one is near a timeout.
        if prospect.status != ProspectStatus.ACTIVE:
            inactivity_alert_level = "normal"

        return {
            "stage_entered_at": stage_entered_at,
            "days_in_stage": days_in_stage,
            "days_in_pipeline": days_in_pipeline,
            "days_since_activity": days_since_activity,
            "last_activity": last_activity,
            "inactivity_alert_level": inactivity_alert_level,
            "inactivity_timeout_days": timeout_days,
        }

    async def get_prospect(
        self,
        prospect_id: str,
        organization_id: str,
        *,
        lock_for_update: bool = False,
    ) -> Optional[ProspectiveMember]:
        """Get a single prospect with full details"""
        query = (
            select(ProspectiveMember)
            .where(
                and_(
                    ProspectiveMember.id == prospect_id,
                    ProspectiveMember.organization_id == organization_id,
                )
            )
            .options(
                selectinload(ProspectiveMember.current_step),
                selectinload(ProspectiveMember.pipeline).selectinload(
                    MembershipPipeline.steps
                ),
                selectinload(ProspectiveMember.step_progress).selectinload(
                    ProspectStepProgress.step
                ),
                # `_validate_step_completion` counts these when the step is an
                # interview_requirement. It is a lazy backref, so without it the
                # read happens mid-await and SQLAlchemy raises MissingGreenlet —
                # surfacing as a 500 from advance/complete rather than anything
                # the endpoint's ValueError handling can turn into a 4xx.
                # Interview is the third stage of the default pipeline, so this
                # blocked advancing anyone past it, including in bulk.
                selectinload(ProspectiveMember.interviews),
                selectinload(ProspectiveMember.target_role),
                selectinload(ProspectiveMember.referrer),
            )
            # Refresh identity-map instances: the prospect's pipeline/steps
            # may already be cached in this session from an earlier call, and
            # advance/complete logic must see the committed collections.
            .execution_options(populate_existing=True)
        )
        if lock_for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        prospect = result.scalars().first()
        if prospect is not None:
            # MP2 (BXC-2): ProspectResponse declares a flat pipeline_name that the
            # ORM row doesn't have, so it was always null on the detail / create /
            # update / advance / regress paths (only the list path built it) — and
            # the applicant detail view renders it. The pipeline relationship is
            # eager-loaded above, so populate it here (the single fetch every one
            # of those paths returns through). Non-mapped attribute; never persisted.
            prospect.pipeline_name = (
                prospect.pipeline.name if prospect.pipeline else None
            )
            # Same shape, same reason: ProspectResponse declares a flat
            # target_role_name that no column backs. Resolved from the
            # relationship rather than stored, so renaming a position does not
            # leave a stale copy on every application that wanted it.
            prospect.target_role_name = (
                prospect.target_role.name if prospect.target_role else None
            )
            # The drawer shows who referred the applicant, and a member id is
            # not a name. Only an in-org referrer is named: rows written
            # before referred_by was validated may point at another
            # department's member, whose name must not cross over (XC-1).
            referrer = prospect.referrer
            prospect.referred_by_name = (
                referrer.display_name
                if referrer is not None
                and str(referrer.organization_id) == str(prospect.organization_id)
                else None
            )
        return prospect

    async def attach_completer_names(self, prospect: ProspectiveMember) -> None:
        """Name who completed each stage, for the drawer's stage history.

        A query of its own, not a loader option on ``get_prospect``: that read
        refreshes every row it touches, and the member who completed a stage
        is often the signed-in one, whose loaded positions it would discard.
        """
        ids = {str(p.completed_by) for p in prospect.step_progress if p.completed_by}
        if not ids:
            return
        rows = await self.db.execute(
            select(User).where(
                User.id.in_(ids),
                User.organization_id == prospect.organization_id,
            )
        )
        names = {str(user.id): user.display_name for user in rows.scalars()}
        for progress in prospect.step_progress:
            progress.completed_by_name = names.get(str(progress.completed_by))

    async def check_existing_members(
        self,
        organization_id: str,
        email: str,
        first_name: Optional[str] = None,
        last_name: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        Check if an email or name matches any existing users in the organization,
        including archived members. Returns a list of matches with their status
        so leadership can decide whether to reactivate instead of creating new.
        """
        from sqlalchemy import or_

        conditions = [
            User.organization_id == organization_id,
            User.deleted_at.is_(None),
        ]

        # Match by email or by first+last name
        match_conditions: List[ColumnElement[bool]] = [
            User.email_hash.in_(email_fingerprints(email))
        ]
        if first_name and last_name:
            match_conditions.append(
                and_(
                    func.lower(User.first_name) == first_name.lower(),
                    func.lower(User.last_name) == last_name.lower(),
                )
            )

        conditions.append(or_(*match_conditions))

        result = await self.db.execute(select(User).where(*conditions))
        matches = result.scalars().all()

        return [
            {
                "user_id": str(m.id),
                # Legal name: the match was made on legal first/last name, and
                # staff compare it against the applicant's legal name.
                "name": m.full_name,
                "email": m.email,
                "status": getattr(m.status, "value", str(m.status)),
                "membership_number": m.membership_number,
                "archived_at": m.archived_at.isoformat() if m.archived_at else None,
                "match_type": (
                    "email" if m.email_hash in email_fingerprints(email) else "name"
                ),
            }
            for m in matches
        ]

    async def create_prospect(
        self,
        organization_id: str,
        data: Dict[str, Any],
        created_by: Optional[str] = None,
        *,
        reject_duplicate: bool = False,
        bypass_recruitment_pause: bool = False,
        hold_when_closed: bool = False,
    ) -> ProspectiveMember:
        """Create a new prospective member.

        A paused pipeline (see ``RecruitmentPauseService``) either refuses the
        application with :class:`RecruitmentPausedError` or keeps it on file:
        on hold, marked ``recruitment_hold``, with none of the entry emails,
        until recruitment re-opens. ``bypass_recruitment_pause=True`` is for an
        officer adding an applicant by hand, which a pause does not stop. It
        defaults to False so a new caller is held by a pause unless it says
        otherwise.

        ``hold_when_closed=True`` keeps the application on file in ``closed``
        mode too. It is for a form submission that is already stored: the form
        refuses one before storing it, so one that gets here lost a race with
        the officer who closed recruitment, and its sender was thanked. Held,
        it is on the pipeline board where a coordinator sees it.

        If an active prospect with the same email already exists in this
        organization, a duplicate notification email is sent to the
        applicant (with the department BCC'd) and the existing prospect
        is returned instead of creating a new record.

        ``reject_duplicate=True`` raises :class:`DuplicateApplicantError`
        instead, without emailing the applicant: an officer's refused entry is
        not a re-submitted application. The flag rather than a second lookup in
        the caller, because the decision is made here — including when the
        unique index catches a concurrent insert the preflight missed.
        """
        email = data.get("email", "").strip().lower()
        if email:
            existing = await self._find_active_prospect_by_email(organization_id, email)
            if existing and reject_duplicate:
                raise DuplicateApplicantError(existing)
            if existing:
                # Fire-and-forget: send duplicate notification email
                await self._notify_duplicate_application(existing, organization_id)
                # The prospect's id, not the applicant's address (pitfall #33).
                logger.info(
                    "Duplicate application in org {} — returning existing "
                    "prospect {}",
                    organization_id,
                    existing.id,
                )
                return existing

        pipeline_id = data.get("pipeline_id")

        # Validate a client-supplied pipeline_id belongs to the caller's org.
        # An unvalidated foreign id would seed current_step_id / step_progress
        # from another org's pipeline and leak its step names/config back in the
        # prospect response.
        if pipeline_id:
            if await self.get_pipeline(pipeline_id, organization_id) is None:
                raise ValueError("Invalid pipeline")

        # Same reasoning for the referring member. It is copied onto the User
        # record at transfer (see _do_transfer), so an unvalidated id does not
        # just dangle on the prospect — it lands in the members table as a
        # cross-tenant reference that outlives the application.
        await assert_in_org(
            self.db,
            User,
            data.get("referred_by"),
            organization_id,
            allow_none=True,
            label="referring member",
        )

        # The target role is copied onto the User at transfer (_do_transfer's
        # role_ids), so an unvalidated id does not merely dangle on the
        # application -- it grants a position from another organization to a
        # brand-new member. XC-1 / CLAUDE.md pitfall #14c.
        await assert_in_org(
            self.db,
            Role,
            data.get("target_role_id"),
            organization_id,
            allow_none=True,
            label="target role",
        )

        # Use org default pipeline if none specified
        if not pipeline_id:
            default_pipeline = await self._get_default_pipeline(organization_id)
            if default_pipeline:
                pipeline_id = default_pipeline.id

        paused_pipeline: Optional[MembershipPipeline] = None
        if pipeline_id and not bypass_recruitment_pause:
            paused_pipeline = await self.paused_pipeline(
                pipeline_id, organization_id, lock=True
            )
        if paused_pipeline is not None:
            if (
                paused_pipeline.recruitment_pause_mode
                == RecruitmentPauseMode.CLOSED.value
                and not hold_when_closed
            ):
                raise RecruitmentPausedError(paused_pipeline)
            # A second application from an address the pause already holds
            # would collide with the first when both are released.
            already_held = (
                await self._find_active_prospect_by_email(
                    organization_id, email, held_for_pause=True
                )
                if email
                else None
            )
            if already_held is not None:
                return already_held

        # Get first step of the pipeline
        first_step_id = None
        if pipeline_id:
            first_step_id = await self._get_first_step_id(pipeline_id)

        prospect = ProspectiveMember(
            id=generate_uuid(),
            organization_id=organization_id,
            pipeline_id=pipeline_id,
            first_name=data["first_name"],
            last_name=data["last_name"],
            # Store the same canonical value used by duplicate detection and
            # the active-email uniqueness constraint.
            email=email,
            phone=data.get("phone"),
            mobile=data.get("mobile"),
            date_of_birth=data.get("date_of_birth"),
            address_street=data.get("address_street"),
            address_city=data.get("address_city"),
            address_state=data.get("address_state"),
            address_zip=data.get("address_zip"),
            interest_reason=data.get("interest_reason"),
            referral_source=data.get("referral_source"),
            referred_by=data.get("referred_by"),
            desired_membership_type=data.get("desired_membership_type"),
            target_role_id=data.get("target_role_id"),
            current_step_id=first_step_id,
            status=(
                ProspectStatus.ON_HOLD
                if paused_pipeline is not None
                else ProspectStatus.ACTIVE
            ),
            recruitment_hold=(
                RecruitmentHold.NEW.value if paused_pipeline is not None else None
            ),
            metadata_=_with_target_role_setter(
                data.get("metadata_") or {},
                data.get("target_role_id"),
                created_by,
            ),
            form_submission_id=data.get("form_submission_id"),
            notes=data.get("notes"),
            status_token=secrets.token_urlsafe(32),
            status_token_created_at=datetime.now(timezone.utc),
        )
        try:
            # Scope a duplicate-key race to this insert so unrelated caller
            # work survives in the surrounding transaction.
            async with self.db.begin_nested():
                self.db.add(prospect)
                await self.db.flush()
        except IntegrityError:
            # The preflight lookup is intentionally only a friendly fast path;
            # the unique index is the concurrency boundary. A simultaneous
            # public submission may win after our SELECT, in which case return
            # that durable application rather than surfacing a database 500.
            existing = await self._find_active_prospect_by_email(
                organization_id, email, current_read=True
            )
            if existing and reject_duplicate:
                raise DuplicateApplicantError(existing)
            if existing:
                await self._notify_duplicate_application(existing, organization_id)
                return existing
            raise

        # Initialize step progress records for all steps in the pipeline
        if pipeline_id:
            await self._initialize_step_progress(
                prospect.id, pipeline_id, first_step_id
            )

        # Log the creation
        creation_details: Dict[str, Any] = {
            "source": (
                "manual" if not data.get("form_submission_id") else "form_submission"
            )
        }
        if paused_pipeline is not None:
            creation_details["held_for_recruitment_pause"] = True
        await self._log_activity(
            prospect_id=prospect.id,
            action="prospect_created",
            details=creation_details,
            performed_by=created_by,
        )

        await self.db.commit()
        created = await self.get_prospect(prospect.id, organization_id)

        if paused_pipeline is not None:
            # Held: the stage's own entry work waits for the re-opening
            # (start_held_application). The applicant hears only that the
            # application is on file.
            if created is None:
                raise RuntimeError(f"Prospect {prospect.id} not found after commit")
            from app.services.recruitment_pause_service import RecruitmentPauseService

            # Read first: a failed send rolls the session back, which expires
            # these rows.
            held_id = str(prospect.id)
            await RecruitmentPauseService(self.db).send_received_while_paused(
                created, paused_pipeline
            )
            held = await self.get_prospect(held_id, organization_id)
            if held is None:
                raise RuntimeError(f"Prospect {held_id} not found after commit")
            return held

        # A pipeline can open on a stage that acts on arrival: its vote, a
        # welcome email, a follow-up form. Done after the commit, on the
        # reloaded record, because the snapshot reads server-defaulted columns
        # (created_at) the unflushed insert does not yet hold; the application
        # is durable either way.
        if created is not None and created.current_step is not None:
            created = await self._enter_first_stage(created, created_by)
        if created is None:
            raise RuntimeError(f"Prospect {prospect.id} not found after commit")
        return created

    # Fields that may never be set via the generic update dict
    _PROSPECT_PROTECTED_FIELDS = frozenset(
        {
            "id",
            "organization_id",
            "pipeline_id",
            "current_step_id",
            "transferred_user_id",
            "transferred_at",
            "identity_edited_by_applicant_at",
            "form_submission_id",
            "created_at",
            "updated_at",
            "step_progress",
            "activity_log",
            "pipeline",
            "current_step",
            "referrer",
            "transferred_user",
            "documents",
            "election_packages",
            # Written only by _stamp_lifecycle, on the status-change path.
            # ProspectUpdate does not declare them either, so this is the
            # second of two locks rather than the only one.
            "deactivated_at",
            "deactivated_reason",
            "reactivated_at",
            "withdrawn_at",
            "withdrawal_reason",
            "inactive_since",
            "target_role",
        }
    )

    # MP-6: fields whose plaintext values must NOT be written into the
    # activity log (returned by GET /prospects/{id}/activity). For these we
    # record only that the field changed, not the sensitive old/new values.
    _SENSITIVE_ACTIVITY_FIELDS = frozenset(
        {
            "date_of_birth",
            "address_street",
            "address_city",
            "address_state",
            "address_zip",
        }
    )

    async def update_prospect(
        self,
        prospect_id: str,
        organization_id: str,
        data: Dict[str, Any],
        updated_by: Optional[str] = None,
    ) -> Optional[ProspectiveMember]:
        """Update a prospect's information"""
        # Locked for the same reason set_prospect_status is: this method's
        # own TRANSFERRED guard below reads prospect.status, and a plain
        # SELECT can read that value from a snapshot older than a concurrent
        # transfer_to_membership's commit (CLAUDE.md Pitfall #27). Without
        # the lock, this update's status write can silently overwrite a
        # transfer that committed in the gap between this read and this
        # transaction's own commit -- reopening the double-transfer bug
        # transfer_to_membership's own lock (pass 2) exists to prevent, via
        # this generic update instead of the transfer endpoint.
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            return None

        # referred_by and target_role_id are the client-supplied foreign keys
        # this update accepts; every other FK is in
        # _PROSPECT_PROTECTED_FIELDS.
        if "referred_by" in data:
            await assert_in_org(
                self.db,
                User,
                data.get("referred_by"),
                organization_id,
                allow_none=True,
                label="referring member",
            )
        if "target_role_id" in data:
            await assert_in_org(
                self.db,
                Role,
                data.get("target_role_id"),
                organization_id,
                allow_none=True,
                label="target role",
            )
            # Only a change re-records who chose the role. The applicant drawer
            # re-sends target_role_id on every save, and re-recording then
            # would hand the choice to whoever last edited a phone number --
            # who may not be able to grant it -- and silently drop the role at
            # automatic conversion. Reassigned, not mutated: metadata_ is a
            # plain JSON column (pitfall #12).
            new_role = data.get("target_role_id")
            current_role = prospect.target_role_id
            if (str(new_role) if new_role else None) != (
                str(current_role) if current_role else None
            ):
                prospect.metadata_ = _with_target_role_setter(
                    prospect.metadata_ or {}, new_role, updated_by
                )

        # TRANSFERRED is derived, not chosen (see _apply_status_change) — the
        # dedicated status endpoint refuses to set or clear it. This generic
        # update reaches the same status column and must refuse it the same
        # way, or it is a second, unguarded path to the exact bypass that
        # guard exists to close.
        if data.get("status") is not None:
            target = self._parse_status(data["status"])
            if (
                target == ProspectStatus.TRANSFERRED
                or prospect.status == ProspectStatus.TRANSFERRED
            ):
                raise ValueError(
                    "Transferred is set by converting the applicant to a "
                    "member and cannot be set or cleared through this update."
                )

        if data.get("email"):
            # As create_prospect stores it.
            data["email"] = data["email"].strip().lower()
        if data.get("email") or data.get("status") is not None:
            final_status = (
                self._parse_status(data["status"])
                if data.get("status") is not None
                else prospect.status
            )
            if final_status == ProspectStatus.ACTIVE and (
                prospect.status != ProspectStatus.ACTIVE
                or data.get("email") not in (None, prospect.email)
            ):
                await self._assert_email_not_in_use(
                    prospect, data.get("email") or prospect.email
                )

        # Old values captured before the write, for the activity-log diff
        # below. exclude_unset upstream means every key here was explicitly
        # sent by the caller, so apply_updates must not drop an explicit
        # null the way `if value is not None` used to (CLAUDE.md Pitfall #1):
        # a client clearing e.g. referred_by got a 200 with the old value
        # left in place.
        updates = {
            k: v for k, v in data.items() if k not in self._PROSPECT_PROTECTED_FIELDS
        }
        old_values = {k: getattr(prospect, k, None) for k in updates}
        held: Optional[str] = None
        target_status: Optional[ProspectStatus] = None
        previous_status = None
        if updates.get("status") is not None:
            held = prospect.recruitment_hold
            previous_status = (
                prospect.status.value
                if hasattr(prospect.status, "value")
                else str(prospect.status)
            )

        written = apply_updates(prospect, updates)

        # A status written through this generic update is still a transition,
        # so it is stamped like one; otherwise an application deactivated here
        # would carry no inactive_since and never be auto-purged, and one
        # reactivated here would keep a running purge clock.
        if (
            "status" in written
            and updates.get("status") is not None
            and previous_status is not None
        ):
            raw_status = updates["status"]
            target_status = self._parse_status(getattr(raw_status, "value", raw_status))
            if target_status.value != previous_status:
                self._stamp_lifecycle(prospect, previous_status, target_status, None)
                await self._take_off_ballot_if_closed(
                    prospect, target_status, updated_by
                )
                # As in _apply_status_change.
                prospect.recruitment_hold = self._hold_after_status_change(
                    held, target_status
                )

        changes: Dict[str, Dict[str, Any]] = {}
        for key in written:
            new_value = getattr(prospect, key)
            old_value = old_values.get(key)
            if old_value != new_value:
                if key in self._SENSITIVE_ACTIVITY_FIELDS:
                    changes[key] = {"changed": True}
                else:
                    changes[key] = {"from": str(old_value), "to": str(new_value)}

        # A coordinator's correction makes these the department's values
        # again, so the self-access guard may trust them (ADV2-10, owner
        # decision 2026-11-21).
        if PROSPECT_IDENTITY_FIELDS.intersection(changes):
            prospect.identity_edited_by_applicant_at = None

        if changes:
            await self._log_activity(
                prospect_id=prospect_id,
                action="prospect_updated",
                details={"changes": changes},
                performed_by=updated_by,
            )

        await self.db.commit()
        if target_status is not None:
            # As set_prospect_status does: an application held as it arrived
            # and resumed here would otherwise sit on its first stage with its
            # form answers stored and the stage never completed.
            await self._start_if_taken_off_pause_hold(
                prospect_id, organization_id, held, target_status
            )
        return await self.get_prospect(prospect_id, organization_id)

    # =========================================================================
    # Step Progression
    # =========================================================================

    @staticmethod
    def _effective_action_result(
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        submitted: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Merge the action_result submitted with a completion request over
        the stored progress row's value.

        The stored row is only ever written by complete_step itself, so a
        gate that graded the stored value alone rejected every first
        legitimate completion of a checklist or multi-approval
        stage. Submitted keys win so the caller's payload is
        what gets graded; stored keys survive so any previously recorded
        progress is not lost.
        """
        progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(step.id)),
            None,
        )
        stored = (
            progress.action_result
            if progress and isinstance(progress.action_result, dict)
            else {}
        )
        return {**stored, **(submitted or {})}

    async def _validate_step_completion(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        action_result: Optional[Dict[str, Any]] = None,
        *,
        automated: bool = False,
        notes: Optional[str] = None,
    ) -> None:
        """
        Validate that stage-specific requirements are met before allowing
        step completion. Raises ValueError if requirements are not satisfied.

        ``action_result`` is the payload submitted with the completion
        request; gates that read action_result grade it merged over the
        stored progress row (see _effective_action_result).

        ``automated`` marks a completion with no per-applicant judgement behind
        it — an integration webhook, a check-in hook, a screening result, or a
        bulk advance. Ticking thirty cards is not a judgement about any one of
        them, which is why the bulk path sets this.

        For a meeting stage it decides only *how much* the stage has to name
        before the attendance gate applies, because a stage that names the
        event its applicants must attend is now gated on every path — see
        :func:`meeting_stage_names_an_event`.
        """
        config = step.config or {}
        # Resolved, not raw: a legacy ``action`` + ``schedule_meeting`` stage is
        # a meeting stage, and dispatching on step_type alone would hand it the
        # no-gate path the MEETING branch below exists to remove.
        step_type = effective_step_type(step)

        if step_type == PipelineStepType.INTERVIEW_REQUIREMENT:
            progress = await self.interview_requirement_progress(prospect, step)
            required_count = progress["required_count"]
            recorded = progress["recorded_count"]
            if recorded < required_count:
                raise ValueError(
                    f"This step requires interviews by at least "
                    f"{counted(required_count, 'member', 'different members')}; only {recorded} recorded."
                )
            if progress["recommendation_met"] is False:
                raise ValueError(
                    f"This step requires {counted(required_count, 'interviewer')} with a "
                    f"'{_recommendation_label(progress['required_recommendation'])}' "
                    f"recommendation or better; only "
                    f"{progress['recommended_count']} so far."
                )
            missing_positions = [
                p["label"] for p in progress["positions"] if not p["satisfied"]
            ]
            if missing_positions:
                raise ValueError(
                    list_within_detail_limit(
                        "An interview is still needed from: ",
                        missing_positions,
                        ".",
                    )
                )

        elif step_type == PipelineStepType.CHECKLIST:
            items = config.get("items", [])
            require_all = config.get("require_all", True)
            if require_all and items:
                completed_items = self._effective_action_result(
                    prospect, step, action_result
                ).get("completed_items", [])
                # Matched, not counted: three copies of one tick, or ticks of
                # items since renamed, passed a three-item checklist (MP2-16).
                # Items are stored as labels or {"label": ...}; the screen
                # sends the labels it ticked.
                configured = [keys for keys in map(_checklist_keys, items) if keys]
                ticked = {
                    _normalize_checklist_key(tick)
                    for tick in (
                        completed_items if isinstance(completed_items, list) else []
                    )
                }
                done = sum(1 for keys in configured if keys & ticked)
                if done < len(configured):
                    raise ValueError(
                        f"All {len(configured)} checklist items must be "
                        f"completed; only {done} done."
                    )

        elif step_type == PipelineStepType.MANUAL_APPROVAL:
            if _approval_note_missing(config, notes):
                raise ValueError(
                    "Add a note: this stage requires one with the approval."
                )

        elif step_type == PipelineStepType.MULTI_APPROVAL:
            required_approvers = _required_approver_roles(config)
            if required_approvers:
                approvals = self._effective_action_result(
                    prospect, step, action_result
                ).get("approvals", [])
                approved_roles = {
                    str(a.get("role", "")).casefold()
                    for a in approvals
                    if isinstance(a, dict)
                }
                missing = [
                    r for r in required_approvers if r.casefold() not in approved_roles
                ]
                if missing:
                    raise ValueError(
                        list_within_detail_limit(
                            "Approval still needed from: ",
                            [office_label(r) for r in missing],
                            ".",
                        )
                    )

        elif step_type == PipelineStepType.REFERENCE_CHECK:
            # The recorded rows, never a list sent with the request: a
            # reference counts once somebody has recorded when it was
            # contacted and what was said (MP2-18).
            standing = await reference_check_progress(self.db, prospect, step)
            if standing["required_before_advance"] and not standing["complete"]:
                raise ValueError(
                    f"This step requires at least "
                    f"{counted(standing['required_count'], 'reference')}; only {standing['answered_count']} recorded "
                    "with an outcome."
                )
            # An unfavorable reference is for a person to weigh, so it stops
            # the paths nobody weighs it on. A coordinator can still advance.
            if automated and standing["unfavorable_count"]:
                raise ValueError(
                    "A reference was unfavorable. Review it on the applicant's "
                    "page and advance them from there."
                )

        elif step_type == PipelineStepType.DOCUMENT_UPLOAD:
            # The stage editor starts with one empty row, and one saved that way
            # names a document nobody can upload.
            required_document_types = [
                document_type
                for document_type in config.get("required_document_types") or []
                if str(document_type).strip()
            ]
            if required_document_types:
                result = await self.db.execute(
                    select(ProspectDocument).where(
                        and_(
                            ProspectDocument.prospect_id == prospect.id,
                            ProspectDocument.step_id == step.id,
                        )
                    )
                )
                uploaded_types = {
                    normalize_document_type(document.document_type)
                    for document in result.scalars().all()
                }
                missing = [
                    str(document_type)
                    for document_type in required_document_types
                    if normalize_document_type(document_type) not in uploaded_types
                ]
                if missing:
                    raise ValueError(
                        list_within_detail_limit(
                            "Missing required documents: ", missing, "."
                        )
                    )

        elif step_type == PipelineStepType.MEDICAL_SCREENING:
            screening = await self.medical_requirement_progress(prospect, step)
            missing = [
                s["screening_type"] for s in screening["screenings"] if not s["passed"]
            ]
            if screening["enforced"] and missing:
                raise ValueError(
                    list_within_detail_limit(
                        "Medical screenings not yet passed: ", missing, "."
                    )
                )

        elif step_type == PipelineStepType.ELECTION_VOTE:
            await self._assert_election_decided(prospect)

        elif step_type == PipelineStepType.MEETING:
            # A stage that names its event is an attendance requirement, so it
            # is graded whoever is advancing; one that names none can only be
            # graded on a path where nobody formed a view about this applicant.
            if automated or meeting_stage_names_an_event(config):
                await self._assert_meeting_attended(prospect, step, action_result)

    # The two election-package states that are provably not a pass. "draft"
    # and "ready" are deliberately absent, and their absence is the whole
    # shape of this gate: a department that holds its vote at a meeting and
    # records the outcome by hand never assigns a package to a ballot, so
    # those two states have to keep advancing exactly as they did before this
    # gate existed. Only a package that actually reached a ballot is graded.
    _ELECTION_BLOCK_REASON = {
        "added_to_ballot": (
            "is on a ballot and the vote has not been decided yet. Advance "
            "once the election is closed and the result has been recorded."
        ),
        "not_elected": (
            "was not elected by the membership vote and cannot be advanced. "
            "Reject or withdraw the application, or hold a new vote."
        ),
    }
    _REVOTE_PENDING_REASON = (
        "was not elected by the membership vote, and the new election package "
        "has not been voted on yet. Put it on a ballot, then advance once "
        "that vote is recorded."
    )

    async def _election_block_reason(
        self, prospect: ProspectiveMember
    ) -> Optional[str]:
        """The reason a pending/failed election vote blocks this applicant, if any.

        ``ProspectElectionPackage.status`` is system-derived and already
        authoritative: ``assign_package_to_election`` sets "added_to_ballot",
        and ``election_service._sync_package_statuses`` tallies the closed
        ballot into "elected"/"not_elected". This is the single read both
        doors that can make an applicant a member share — the stage-completion
        gate (:meth:`_assert_election_decided`, for advancing off an
        ``election_vote`` stage) and the manual transfer path
        (:meth:`_do_transfer`, callable directly on any stage) — so a
        not-elected applicant cannot become a member through one door because
        only the other was taught to check (CLAUDE.md Pitfall #29).

        The package graded here is selected exactly as
        :meth:`get_election_package` selects the one the coordinator is shown
        in the applicant drawer — latest by ``created_at``, not filtered by
        ``step_id``. Re-deriving "which package counts" differently here would
        let the drawer read "was not elected" beside an action that works.

        A package that has not reached a ballot decides nothing, so it does
        not undo an earlier "not elected" vote: only a new, decided ballot
        does (owner decision, MP2-19).
        """
        rows = await self.db.execute(
            select(ProspectElectionPackage.status)
            .where(ProspectElectionPackage.prospect_id == prospect.id)
            .order_by(ProspectElectionPackage.created_at.desc())
        )
        statuses = [str(status) for status in rows.scalars().all()]
        if not statuses:
            return None
        if statuses[0] in ELECTION_PACKAGE_CALLER_STATUSES:
            decided = next((s for s in statuses if s in ("elected", "not_elected")), "")
            return self._REVOTE_PENDING_REASON if decided == "not_elected" else None
        return self._ELECTION_BLOCK_REASON.get(statuses[0])

    async def _latest_election_package_status(
        self, prospect: ProspectiveMember
    ) -> Optional[str]:
        """Status of the package the drawer shows, or None when there is none."""
        result = await self.db.execute(
            select(ProspectElectionPackage.status)
            .where(ProspectElectionPackage.prospect_id == prospect.id)
            .order_by(ProspectElectionPackage.created_at.desc())
            .limit(1)
        )
        status = result.scalars().first()
        return str(status) if status is not None else None

    async def _assert_election_decided(self, prospect: ProspectiveMember) -> None:
        """Refuse an advance off an election stage the vote has not cleared.

        Nothing read ``ProspectElectionPackage.status`` when deciding whether
        an applicant could move, so the one stage whose entire purpose is to
        make the membership vote binding was the one stage with no gate — an
        applicant the department had voted *down* advanced on a click, and on
        a pipeline with ``auto_transfer_on_approval`` a final election stage
        converted them into a member. See :meth:`_election_block_reason` for
        what is actually graded.
        """
        reason = await self._election_block_reason(prospect)
        if reason:
            raise ValueError(f"This applicant {reason}")
        # The department's rule: no package, no advance. Entering the stage
        # creates one (ensure_election_package_on_entry), so this refuses only
        # an applicant who reached the stage before that existed, or whose
        # package was deleted -- the drawer's Create Package fixes either.
        # Deliberately checked here and not in _election_block_reason: that
        # read also gates transfer on every stage, and an applicant in a
        # pipeline with no vote at all never has a package.
        if await self._latest_election_package_status(prospect) is None:
            raise ValueError(
                "This applicant has no election package for this vote. Create "
                "one from the applicant's Election Package section, then "
                "advance once the vote is recorded."
            )

    async def _assert_meeting_attended(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        action_result: Optional[Dict[str, Any]],
    ) -> None:
        """Refuse an advance off a meeting this applicant did not attend.

        A meeting stage had no gate at all, so anything reaching complete_step
        completed it: a stage whose box reads "auto-advance when attendance is
        recorded" advanced on a document upload, on a recorded interview, and
        on a booking made for a meeting weeks away. The box named attendance;
        nothing ever looked for any.

        Two things count as attendance, and no third:

        * a check-in — an ``EventExternalAttendee`` row for this applicant with
          ``checked_in`` set, at an event this stage accepts whose **check-in
          window has opened**, which **had not already closed when the
          applicant's record was created**, and whose **attendance is settled**
          (:func:`~app.services.event_service.attendance_is_settled`);
        * a Cal.com ``MEETING_ENDED`` webhook, for a stage that schedules
          through Cal.com. That payload is built by the signature-verified
          receiver, never by a client, and Cal.com only sends it once the
          booked meeting is over.

        The window, rather than the start time, is what separates presence from
        paperwork. A kiosk sign-in can only happen inside it, so it is no
        constraint there — but a staff check-in is written by hand at any time,
        and the window is what stops a coordinator entering next Monday's
        expected guests from advancing all of them today. Grading on
        ``start_datetime`` instead looked equivalent and was not: FLEXIBLE and
        WINDOW policies open check-in 15–60 minutes early, so an applicant who
        arrived on time and signed in before the hour was refused, and since
        nobody checks in twice, no later event ever retried the gate — real
        attendance, stage stuck.

        The second half of the window test is what keeps the applicant's own
        history out of it. Attendance is per-prospect and unbounded in time, so
        a check-in from before the application existed graded exactly like one
        from last week: an applicant the kiosk opened at a business meeting
        carries a matching business-meeting attendance from the moment their
        record exists, which satisfied a later "attend a business meeting"
        stage without their ever attending a second one. Measured against the
        window's *close* rather than the check-in instant, deliberately — the
        kiosk writes the prospect and the attendance within milliseconds of
        each other, in an order neither this nor any caller should depend on,
        and the meeting that opened the record is the one attendance a
        department does mean to count.

        Settled, not merely recorded, because a sign-in at the door is not the
        final roster. Finalizing is the department saying who was actually
        there: it locks the attendance writes, derives the durations and lands
        the hours. Until then a guest can be signed in and struck off, and an
        applicant advanced on the door record would have moved on a number the
        department had not stood behind. Since finalizing is a human act that
        routinely never happens, ``attendance_is_settled`` also takes an event
        far enough past its end as settled by default — see its docstring for
        why that half is load-bearing rather than a convenience.

        Deliberately *not* evidence: ``ProspectEventLink``. Entering a meeting
        stage auto-links the next matching *future* event
        (``_auto_link_event_for_step``), so treating the link as attendance
        would re-create the bug in a new place.

        A stage that names no event at all matches nothing — see
        :func:`meeting_config_matches_event` — so it is refused here with its
        own message. That is a stage-configuration problem, not a missing
        attendance record, and the two have different remedies. Such a stage
        only reaches here on an automated path
        (:func:`meeting_stage_names_an_event` is what gates the rest), so the
        message it gets names the hand advance that is still open to the
        coordinator rather than only the configuration change.
        """
        # Local import: event_service imports no pipeline code today, but this
        # module is imported by guest_check_in_service, which imports both.
        from app.services.event_service import EventService, attendance_is_settled

        config = step.config or {}

        if (
            config.get("scheduling_provider") == "calcom"
            and (action_result or {}).get("source") == "calcom"
        ):
            return

        now = datetime.now(timezone.utc)
        result = await self.db.execute(
            select(Event)
            .join(EventExternalAttendee, EventExternalAttendee.event_id == Event.id)
            .where(
                EventExternalAttendee.prospect_id == str(prospect.id),
                EventExternalAttendee.checked_in.is_(True),
                Event.organization_id == prospect.organization_id,
                Event.is_cancelled.is_(False),
            )
        )

        # A prospect loaded through get_prospect always carries one; an
        # unflushed object would not, and an absent timestamp is not grounds to
        # discard attendance the applicant really has.
        applied_at = prospect.created_at
        if applied_at is not None and applied_at.tzinfo is None:
            applied_at = applied_at.replace(tzinfo=timezone.utc)

        def _is_this_applicant_s_attendance(event: Event) -> bool:
            """Their check-in, at this stage's meeting, on this application."""
            check_in_start, check_in_end = EventService._get_check_in_window(event)
            if now < check_in_start:
                return False
            return applied_at is None or check_in_end >= applied_at

        # An event they attended whose record the department has not settled
        # yet. Kept rather than discarded because it is a different refusal
        # with a different remedy — the applicant did everything asked of
        # them, and what is missing is the organizer closing the event out.
        awaiting_finalization: Optional[Event] = None

        for event in result.scalars():
            if not meeting_config_matches_event(config, event):
                continue
            if not _is_this_applicant_s_attendance(event):
                continue
            if attendance_is_settled(event, now):
                return
            awaiting_finalization = awaiting_finalization or event

        # A stage naming no event can never satisfy the match above, so say
        # that rather than asking for attendance it would ignore anyway. The
        # remedy is a change to the stage, not to the applicant's record.
        if not meeting_stage_names_an_event(config):
            raise ValueError(
                f"'{step.name}' has no linked event, so no attendance can "
                "advance it automatically. Advance the applicant by hand, or "
                "set an Auto-Link Event Type on the stage if attendance is "
                "meant to be what advances it."
            )

        if awaiting_finalization is not None:
            raise ValueError(
                "Checked in at "
                f"'{_name_for_message(awaiting_finalization.title)}', but that "
                "event's attendance has not been finalized, so "
                f"'{_name_for_message(step.name)}' cannot advance yet. Finalize "
                "the event (End Event or Finalize Attendance) and they advance "
                "on their own."
            )

        raise ValueError(
            "No attendance has been recorded for "
            f"'{_name_for_message(step.name)}' since this application was "
            "opened. Check them in on the event and finalize its attendance; "
            "otherwise un-tick Required on the stage to skip it, or clear its "
            "Auto-Link Event Type."
        )

    async def _authorized_multi_approval_result(
        self,
        organization_id: str,
        completed_by: Optional[str],
        action_result: Optional[Dict[str, Any]],
    ) -> Optional[Dict[str, Any]]:
        """Replace client-claimed approval identities with the authenticated signer."""
        if not action_result or "approvals" not in action_result:
            return action_result

        approvals = action_result.get("approvals")
        if not isinstance(approvals, list) or not approvals:
            raise ValueError("At least one approval role must be supplied")
        if len(approvals) != 1:
            raise ValueError("Each approval must be submitted by its own signer")

        result = await self.db.execute(
            select(User)
            .where(
                User.id == completed_by,
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
            .options(selectinload(User.positions))
        )
        signer = result.scalar_one_or_none()
        if signer is None:
            raise ValueError("The approval signer is not an active organization member")

        signer_roles = _approval_roles_held(signer)

        authorized: List[Dict[str, str]] = []
        for approval in approvals:
            role = approval.get("role") if isinstance(approval, dict) else None
            if not isinstance(role, str) or role.casefold() not in signer_roles:
                raise ValueError("You may only approve for a role you currently hold")
            authorized.append({"role": role, "approved_by": str(signer.id)})

        return {**action_result, "approvals": authorized}

    @staticmethod
    def _signed_roles(
        prospect: ProspectiveMember, step: MembershipPipelineStep
    ) -> Set[str]:
        """The roles, casefolded, whose approval this stage already holds."""
        progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(step.id)),
            None,
        )
        stored = (
            progress.action_result
            if progress and isinstance(progress.action_result, dict)
            else {}
        )
        return {
            str(a.get("role", "")).casefold()
            for a in stored.get("approvals") or []
            if isinstance(a, dict)
        }

    def _accumulate_approvals(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        action_result: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Merge the authenticated approval into the stored approvals list.

        Approvals are signed one per request — each signer signs only for
        themselves — so a submission must ADD to previously recorded
        sign-offs, never replace them. A plain ``{**stored, **submitted}``
        merge replaces the whole ``approvals`` list, which made stages
        requiring two or more roles impossible to complete. Keyed by role
        (casefolded): re-approving a role updates that entry.
        """
        progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(step.id)),
            None,
        )
        stored = (
            progress.action_result
            if progress and isinstance(progress.action_result, dict)
            else {}
        )
        # One member, one required position (owner decision, MP2-23): two
        # offices held by the same person are not two approvals. Signing the
        # same position again only refreshes it.
        for signed in stored.get("approvals") or []:
            for new in action_result.get("approvals") or []:
                if (
                    isinstance(signed, dict)
                    and signed.get("approved_by") == new["approved_by"]
                    and str(signed.get("role", "")).casefold() != new["role"].casefold()
                ):
                    raise ValueError(
                        "You have already signed this stage as "
                        f"{office_label(str(signed.get('role')))}. Another member "
                        f"has to sign as {office_label(new['role'])}."
                    )
        merged: Dict[str, Dict[str, Any]] = {}
        for approval in list(stored.get("approvals") or []) + list(
            action_result.get("approvals") or []
        ):
            if isinstance(approval, dict) and approval.get("role"):
                merged[str(approval["role"]).casefold()] = approval
        return {**stored, **action_result, "approvals": list(merged.values())}

    async def _record_partial_approval(
        self,
        prospect_id: str,
        organization_id: str,
        prospect: ProspectiveMember,
        step_id: str,
        recorded_by: Optional[str],
        action_result: Dict[str, Any],
        notes: Optional[str],
        missing_roles: List[str],
    ) -> Optional[ProspectiveMember]:
        """Persist an approval that does not yet complete the stage.

        Separately signed approvals have to accumulate across requests, so
        an incomplete set is recorded progress, not a validation error — the
        stage stays current and completes when the last required role signs.
        """
        progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(step_id)),
            None,
        )
        if not progress:
            progress = ProspectStepProgress(
                id=generate_uuid(),
                prospect_id=prospect_id,
                step_id=step_id,
                status=StepProgressStatus.IN_PROGRESS,
                notes=notes,
                action_result=action_result,
            )
            self.db.add(progress)
        else:
            progress.status = StepProgressStatus.IN_PROGRESS
            if notes:
                progress.notes = notes
            # Fresh dict reassignment so the JSON column registers the change.
            progress.action_result = action_result
        await self._log_activity(
            prospect_id=prospect_id,
            action="approval_recorded",
            details={
                "step_id": str(step_id),
                "missing_roles": missing_roles,
                "notes": notes,
            },
            performed_by=recorded_by,
        )
        await self.db.commit()
        return await self.get_prospect(prospect_id, organization_id)

    async def list_pending_sign_offs(
        self, organization_id: str, user_id: str
    ) -> List[Dict[str, Any]]:
        """Multi-Signer Approval stages waiting on this member's signature.

        Active applicants whose current stage is a multi-approval stage that
        asks for a role this member holds and has not yet been signed for
        that role. The signers a stage names (the Chief, the President) rarely
        hold prospective_members access, so this is how they find what is
        waiting on them; ``record_step_approval`` is how they sign.

        Deliberately minimal — name, pipeline, stage and roles — for the same
        reason /approve-step returns no prospect record: holding an approval
        role is not a grant to read the applicant's file.
        """
        result = await self.db.execute(
            select(User)
            .where(
                User.id == user_id,
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
            .options(selectinload(User.positions))
        )
        member = result.scalar_one_or_none()
        if member is None:
            return []
        held = _approval_roles_held(member)
        if not held:
            return []

        rows = await self.db.execute(
            select(ProspectiveMember, MembershipPipelineStep)
            .join(
                MembershipPipelineStep,
                MembershipPipelineStep.id == ProspectiveMember.current_step_id,
            )
            .where(
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.status == ProspectStatus.ACTIVE,
                MembershipPipelineStep.step_type == PipelineStepType.MULTI_APPROVAL,
            )
            .options(
                selectinload(ProspectiveMember.step_progress),
                selectinload(ProspectiveMember.pipeline),
            )
            .order_by(ProspectiveMember.created_at)
        )

        waiting: List[Dict[str, Any]] = []
        for prospect, step in rows.all():
            required = _required_approver_roles(step.config)
            progress = next(
                (p for p in prospect.step_progress if str(p.step_id) == str(step.id)),
                None,
            )
            stored = (
                progress.action_result
                if progress and isinstance(progress.action_result, dict)
                else {}
            )
            # Having signed one position here, the member may not sign another
            # (see _accumulate_approvals), so nothing is waiting on them.
            if any(
                isinstance(a, dict) and a.get("approved_by") == str(user_id)
                for a in stored.get("approvals") or []
            ):
                continue
            signed = self._signed_roles(prospect, step)
            in_order = _signed_in_order(step.config)
            to_sign = [
                r
                for r in required
                if r.casefold() in held
                and r.casefold() not in signed
                and not (in_order and _roles_before(required, r, signed))
            ]
            if not to_sign:
                continue
            waiting.append(
                {
                    "prospect_id": str(prospect.id),
                    "first_name": prospect.first_name,
                    "last_name": prospect.last_name,
                    "pipeline_name": (
                        prospect.pipeline.name if prospect.pipeline else None
                    ),
                    "step_id": str(step.id),
                    "step_name": step.name,
                    "step_description": step.description,
                    "requires_note": (step.config or {}).get("require_notes") is True,
                    "roles_to_sign": [
                        {"role": r, "label": office_label(r)} for r in to_sign
                    ],
                    "required_roles": [
                        {
                            "role": r,
                            "label": office_label(r),
                            "signed": r.casefold() in signed,
                        }
                        for r in required
                    ],
                }
            )
        return waiting

    async def record_step_approval(
        self,
        prospect_id: str,
        organization_id: str,
        step_id: str,
        signer_id: str,
        role: str,
        notes: Optional[str] = None,
    ) -> Optional[ProspectiveMember]:
        """Signer-accessible approval path — multi-approval steps only.

        The complete-step endpoint is manager-gated, but the members who
        hold a stage's required approval roles do not necessarily hold
        members.manage. This records the caller's one authenticated
        sign-off; the step-type guard keeps the ungated endpoint from
        completing any other kind of stage.
        """
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return None
        pipeline_steps = prospect.pipeline.steps if prospect.pipeline else []
        step = next(
            (s for s in pipeline_steps if str(s.id) == str(step_id)),
            None,
        )
        if not step:
            raise ValueError("Step does not belong to this prospect's pipeline")
        if step.step_type != PipelineStepType.MULTI_APPROVAL:
            raise ValueError("Only multi-approval steps accept signer approvals")
        # This route is deliberately not manager-gated — the roles a stage
        # asks for are rarely held by members.manage holders. The caller's
        # authority therefore comes entirely from the stage asking for a role
        # they hold, so a role the stage never requested is not an approval at
        # all: without this check any member could write their own position
        # into any prospect's workflow (with arbitrary notes, receiving the
        # full prospect record back), and a stage with no configured approvers
        # would leave nothing "missing" — completing and advancing the
        # prospect outright.
        required = _required_approver_roles(step.config)
        if not required:
            raise ValueError("This step has no approver roles configured")
        if role.casefold() not in {r.casefold() for r in required}:
            raise ValueError("This step does not require approval from that role")
        return await self.complete_step(
            prospect_id=prospect_id,
            organization_id=organization_id,
            step_id=step_id,
            completed_by=signer_id,
            notes=notes,
            action_result={"approvals": [{"role": role}]},
        )

    async def complete_step(
        self,
        prospect_id: str,
        organization_id: str,
        step_id: str,
        completed_by: Optional[str],
        notes: Optional[str] = None,
        action_result: Optional[Dict[str, Any]] = None,
        *,
        skip_requirements: bool = False,
        automated: bool = False,
        additional_activity: Optional[_ActivityEvent] = None,
    ) -> Optional[ProspectiveMember]:
        """Mark a step as completed for a prospect.

        ``automated`` says no per-applicant human judgement stands behind this
        completion: the auto-advance helper, the integration webhook path, and
        a bulk advance, which is a click but not a click about *this*
        applicant. It is read by the meeting gate in
        :meth:`_validate_step_completion`, and defaults to False so a single
        deliberate Advance keeps the exemption that gate grants it.
        """
        # Serialize progression for this prospect. Without a row lock, two
        # coordinators can both validate the same current stage and create two
        # completion/audit records before either transaction observes the
        # other's transition.
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            return None

        # Checked under the row lock, and before any gate or write: every
        # forward path funnels through here (advance, skip, an approver's
        # sign-off, an integration auto-advance), so this is the one place a
        # non-active status has to stop them. Without it a rejected applicant
        # could be walked to a final stage and — on a pipeline with
        # auto_transfer_on_approval — converted into a full member.
        _assert_movable(prospect, "advanced")

        # MP-5: reject a step_id that isn't part of this prospect's pipeline
        # so a client can't write a ProspectStepProgress row referencing a
        # foreign or nonexistent step (dangling-FK / integrity).
        pipeline_steps = prospect.pipeline.steps if prospect.pipeline else []
        step = next(
            (s for s in pipeline_steps if str(s.id) == str(step_id)),
            None,
        )
        if not step:
            raise ValueError("Step does not belong to this prospect's pipeline")
        if str(prospect.current_step_id) != str(step_id):
            raise ValueError("Only the prospect's current step can be completed")

        # Approval evidence is a server-authenticated sign-off, not arbitrary
        # audit data supplied by the client.  In particular, never accept a
        # claimed approver identity or a role the current user does not hold.
        if not skip_requirements and step.step_type == PipelineStepType.MULTI_APPROVAL:
            action_result = await self._authorized_multi_approval_result(
                organization_id, completed_by, action_result
            )
            if action_result and "approvals" in action_result:
                required = _required_approver_roles(step.config)
                # An approval for a role the stage never asked for is not an
                # approval — recording it would store misleading sign-off
                # evidence against the prospect's file.
                if required:
                    wanted = {r.casefold() for r in required}
                    for approval in action_result.get("approvals") or []:
                        role_name = (
                            approval.get("role") if isinstance(approval, dict) else None
                        )
                        if str(role_name or "").casefold() not in wanted:
                            raise ValueError(
                                "This step does not require approval from that role"
                            )
                if _approval_note_missing(step.config, notes):
                    raise ValueError(
                        "Add a note: this stage requires one with each approval."
                    )
                if _signed_in_order(step.config):
                    signed = self._signed_roles(prospect, step)
                    for approval in action_result["approvals"]:
                        waiting_for = _roles_before(required, approval["role"], signed)
                        if waiting_for:
                            raise ValueError(
                                list_within_detail_limit(
                                    "This stage is signed in order. Still to sign "
                                    "first: ",
                                    [office_label(r) for r in waiting_for],
                                    ".",
                                )
                            )
                # Each request carries exactly one authenticated approval;
                # merge it over the stored list so separately signed
                # approvals accumulate instead of replacing each other.
                action_result = self._accumulate_approvals(
                    prospect, step, action_result
                )
                approved_roles = {
                    str(a.get("role", "")).casefold()
                    for a in action_result.get("approvals", [])
                    if isinstance(a, dict)
                }
                missing = [
                    r for r in required if str(r).casefold() not in approved_roles
                ]
                if missing:
                    # Not a validation failure: record the sign-off and keep
                    # the stage current until the remaining roles sign.
                    return await self._record_partial_approval(
                        prospect_id=prospect_id,
                        organization_id=organization_id,
                        prospect=prospect,
                        step_id=step_id,
                        recorded_by=completed_by,
                        action_result=action_result,
                        notes=notes,
                        missing_roles=missing,
                    )

        # Only the dedicated coordinator skip path may bypass a stage gate.
        # Keeping this server-side avoids accepting a client-controlled
        # ``skipped`` flag on the ordinary completion endpoint.
        if not skip_requirements:
            await self._validate_step_completion(
                prospect, step, action_result, automated=automated, notes=notes
            )

        # A skip is a coordinator bypass, not an approval — it must never
        # convert the prospect to a member, even if a stage flagged
        # is_final_step ended up mid-pipeline through reordering.
        will_auto_transfer = (
            not skip_requirements
            and step.is_final_step
            and bool(prospect.pipeline and prospect.pipeline.auto_transfer_on_approval)
        )

        # Convert first, then record the completion — not the other way round.
        # _do_transfer reports a refusal (an existing member holds this email,
        # an archived record to reactivate instead) by *returning*
        # success=False rather than raising, and it reads nothing the staging
        # below writes. Running it after the progress row, the activity entry
        # and the applicant's completion email were staged meant a refusal had
        # to unwind them — and _try_auto_advance_step swallows this ValueError,
        # so an event-driven caller's own commit would have persisted a final
        # stage marked complete with nobody converted, plus an email already
        # sent saying so. Ordering it first leaves nothing to undo.
        transfer: Optional[Dict[str, Any]] = None
        if will_auto_transfer:
            # The final stage passed its own gate above; the others must be
            # complete too (see _incomplete_required_steps).
            incomplete = _incomplete_required_steps(
                prospect, completing_step_id=step_id
            )
            if incomplete:
                raise ValueError(_required_steps_refusal(incomplete))

            from app.services.email_service import welcome_email_can_send

            # The generated password reaches the new member only by the welcome
            # email, so send one whenever email can go out; it is deferred until
            # after the commit below (see _deliver_auto_transfer_welcome).
            transfer = await self._do_transfer(
                prospect,
                completed_by,
                completing_step_id=step_id,
                send_welcome_email=await welcome_email_can_send(
                    self.db, organization_id
                ),
            )
            if isinstance(transfer, dict) and not transfer.get("success"):
                # The detailed message names the matched member and their
                # email. /transfer redacts it deliberately and so must this:
                # /approve-step reaches here for any member holding a stage's
                # approval role, not only members.manage holders.
                # Ids only: the message itself names the member (pitfall #33).
                logger.warning(
                    "Auto-transfer refused for prospect {}; matched member {}",
                    prospect_id,
                    (transfer.get("existing_member_match") or {}).get("user_id"),
                )
                raise ValueError(
                    DUPLICATE_MEMBER_REFUSAL
                    if transfer.get("existing_member_match")
                    else "The applicant could not be converted to a member."
                )

        # Find or create the progress record
        progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(step_id)),
            None,
        )

        completion_status = (
            StepProgressStatus.SKIPPED
            if skip_requirements
            else StepProgressStatus.COMPLETED
        )
        if not progress:
            progress = ProspectStepProgress(
                id=generate_uuid(),
                prospect_id=prospect_id,
                step_id=step_id,
                status=completion_status,
                completed_at=datetime.now(timezone.utc),
                completed_by=completed_by,
                notes=notes,
                action_result=action_result,
            )
            self.db.add(progress)
        else:
            progress.status = completion_status
            progress.completed_at = datetime.now(timezone.utc)
            progress.completed_by = completed_by
            if notes:
                progress.notes = notes
            if action_result:
                # Persist the same merged view the gate graded, so stored
                # incremental progress is not clobbered by a partial payload.
                # Reassigning a fresh dict (never mutating in place) is what
                # lets SQLAlchemy detect the JSON column change.
                stored = (
                    progress.action_result
                    if isinstance(progress.action_result, dict)
                    else {}
                )
                progress.action_result = {**stored, **action_result}

        # Whoever completes the first stage has done the work a released
        # application still owed. Cleared in this commit so the hourly task
        # cannot do it again.
        if prospect.recruitment_hold == RecruitmentHold.STARTING.value:
            prospect.recruitment_hold = None

        activity_action = "step_skipped" if skip_requirements else "step_completed"
        await self._log_activity(
            prospect_id=prospect_id,
            action=activity_action,
            details={"step_id": str(step_id), "notes": notes},
            performed_by=completed_by,
        )

        # Notify the prospect that this step is completed, if configured
        if (
            not skip_requirements
            and step.notify_prospect_on_completion
            and prospect.email
        ):
            await self._send_step_completion_notification(prospect, step)

        # Check if the completed step is the final step and auto-transfer is
        # on. A skip is a coordinator bypass, not an approval — it must never
        # convert the prospect to a member, even if a stage flagged
        # is_final_step ended up mid-pipeline through reordering.
        finished_on_arrival: Optional[Tuple[str, str]] = None
        if not will_auto_transfer:
            # Advance to next step. The transfer, when there is one, already
            # ran above and moved the prospect out of the pipeline.
            finished_on_arrival = await self._advance_current_step(
                prospect, step_id, entered_by=completed_by
            )

        # Some explicit operations have a domain-level audit event in addition
        # to the step-level event above.  Stage both before committing so the
        # state transition can never be persisted without its audit record.
        if additional_activity:
            await self._log_activity(
                prospect_id=prospect_id,
                action=additional_activity.action,
                details=additional_activity.details,
                performed_by=completed_by,
            )

        await self.db.commit()

        if isinstance(transfer, dict) and transfer.get("success"):
            notify_skip = transfer.pop("_notify_enrollment_skipped", None)
            if notify_skip is not None:
                # After the commit, like the welcome email; never raises into
                # the approval it follows.
                try:
                    await notify_skip()
                except Exception:
                    logger.exception(
                        f"Enrollment-skipped notice failed for prospect {prospect_id}"
                    )
            tell_not_cleared = transfer.pop("_tell_not_cleared", None)
            await self._deliver_auto_transfer_welcome(prospect, transfer, completed_by)
            if tell_not_cleared is not None:
                await tell_not_cleared()
                await self.db.refresh(prospect)

        # An automated-email stage has nothing left for anyone to do once its
        # email has gone out, and an Enable Status Page stage none once it has
        # acted, so each completes itself rather than sitting "in progress"
        # until a coordinator clicks past it. This runs after the commit above
        # so the stage being left is durable whatever happens here, and it
        # goes back through complete_step so the completion gets the same
        # gates, activity entry and optional notice as a manual one — and
        # chains, when the next stage finishes on arrival too.
        if finished_on_arrival:
            finished_step_id, trigger = finished_on_arrival
            return await self._complete_on_arrival_step(
                prospect_id, organization_id, finished_step_id, trigger
            )
        return await self.get_prospect(prospect_id, organization_id)

    async def _deliver_auto_transfer_welcome(
        self,
        prospect: ProspectiveMember,
        transfer: Dict[str, Any],
        approved_by: Optional[str],
    ) -> None:
        """Send an auto-transfer's welcome email, or say plainly that none went.

        Runs after the approval has committed, so the member it announces
        exists. Without the email the new member holds a password nobody
        knows, and the approval gave no sign of it: record that on the
        applicant's activity log and, when a person approved, tell them in-app.
        An automated conversion has no approver to tell, so the activity log
        is where it shows. Failures here are logged, never raised: the
        approval they follow is already durable.
        """
        try:
            # No welcome email to carry the Google password: the account is
            # still created, and its password goes out on its own.
            provision_account = transfer.get("_provision_directory_account")
            if provision_account is not None:
                await provision_account()

            send = transfer.get("_send_welcome_email")
            if send is not None and await send():
                return

            reason = (
                "No welcome email was sent because email is not set up for this "
                "department"
                if send is None
                else "The welcome email could not be sent"
            ) + (
                ", so the new member has no password they know. Set one with "
                "Reset Password in Member Management before they can sign in."
            )
            user_id = str(transfer["user_id"])
            await self._log_activity(
                prospect_id=prospect.id,
                action="welcome_email_not_sent",
                details={"user_id": user_id, "reason": reason},
                performed_by=approved_by,
            )
            await self.db.commit()

            if approved_by:
                from app.models.notification import (
                    NotificationCategory,
                    NotificationChannel,
                )
                from app.services.notifications_service import NotificationsService

                name = f"{prospect.first_name} {prospect.last_name}".strip()
                await NotificationsService(self.db).log_notification(
                    organization_id=prospect.organization_id,
                    log_data={
                        "recipient_id": approved_by,
                        "channel": NotificationChannel.IN_APP,
                        "category": NotificationCategory.MEMBERS,
                        "subject": f"Set a password for {name}",
                        "message": reason,
                        "action_url": f"/members/{user_id}",
                        "delivered": True,
                        "sent_at": datetime.now(timezone.utc),
                    },
                )
        except Exception:
            logger.exception(
                "Could not deliver or report the welcome email for auto-transferred "
                f"prospect {prospect.id}"
            )
            # Leave the session usable: complete_step reads the prospect back
            # after this returns.
            await self.db.rollback()

    # What a stage that finishes itself on arrival records, per trigger.
    _ON_ARRIVAL_COMPLETIONS: Dict[str, Tuple[str, Dict[str, Any]]] = {
        "stage_email_sent": (
            "Completed automatically when the stage email was sent",
            {"email_sent": True},
        ),
        "status_page_applied": (
            "Completed automatically when the status page stage was applied",
            {},
        ),
    }

    async def _enter_first_stage(
        self, prospect: ProspectiveMember, entered_by: Optional[str]
    ) -> Optional[ProspectiveMember]:
        """Run the entry work of the stage a committed application starts on."""
        prospect_id = str(prospect.id)
        organization_id = str(prospect.organization_id)
        step = prospect.current_step
        if step is None:
            return prospect
        arrival = await self._run_stage_entry(prospect, step, entered_by)
        await self.db.commit()
        if arrival is not None:
            return await self._complete_on_arrival_step(
                prospect_id, organization_id, *arrival
            )
        return await self.get_prospect(prospect_id, organization_id)

    async def _complete_on_arrival_step(
        self,
        prospect_id: str,
        organization_id: str,
        step_id: str,
        trigger: str,
    ) -> Optional[ProspectiveMember]:
        """Complete a stage that did its work as the applicant arrived.

        ``completed_by`` is None: the system acted, and the coordinator whose
        action reached this stage did not complete it. A refusal from the
        stage gate leaves the stage in progress for a coordinator, exactly as
        it stood before this existed.
        """
        notes, extra = self._ON_ARRIVAL_COMPLETIONS[trigger]
        try:
            return await self.complete_step(
                prospect_id=prospect_id,
                organization_id=organization_id,
                step_id=step_id,
                completed_by=None,
                notes=notes,
                action_result={"auto_advanced": True, "trigger": trigger, **extra},
                automated=True,
            )
        except ValueError as e:
            logger.warning(
                f"Stage {step_id} acted on arrival for prospect {prospect_id} "
                f"({trigger}) but was left open: {e}"
            )
            return await self.get_prospect(prospect_id, organization_id)

    async def skip_current_step(
        self,
        prospect_id: str,
        organization_id: str,
        skipped_by: str,
        notes: Optional[str] = None,
    ) -> Optional[ProspectiveMember]:
        """Explicitly bypass the current stage while preserving an audit trail."""
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return None
        if not prospect.pipeline or not prospect.current_step_id:
            raise ValueError("Prospect has no current stage to skip")
        # Asserted here as well as inside complete_step so that a hold, a
        # rejection or a withdrawal is what the coordinator is told about,
        # rather than the required-stage refusal below — a stopped applicant
        # is not being kept in place by the stage's own rules.
        _assert_movable(prospect, "skipped")
        steps = sorted(prospect.pipeline.steps, key=lambda step: step.sort_order)
        if steps and str(prospect.current_step_id) == str(steps[-1].id):
            raise ValueError(
                "The final stage cannot be skipped; convert or reject instead"
            )

        # ``required`` was written, stored and badged in the stage list, and
        # read by exactly one line of this service — a serializer. Skip ignored
        # it entirely, so a stage a department had marked required could be
        # stepped over with two clicks and the badge meant nothing. A required
        # stage is now completed or it is not passed; a department that wants
        # to bypass one un-ticks Required on the stage first, which is a
        # deliberate, auditable change to the pipeline rather than a quiet
        # exception for one applicant.
        current_step = next(
            (s for s in steps if str(s.id) == str(prospect.current_step_id)),
            None,
        )
        if current_step is not None and current_step.required:
            raise ValueError(
                f"'{current_step.name}' is a required stage and cannot be "
                "skipped. Complete it, or un-tick Required on the stage first."
            )

        return await self.complete_step(
            prospect_id=prospect_id,
            organization_id=organization_id,
            step_id=str(prospect.current_step_id),
            completed_by=skipped_by,
            notes=notes,
            action_result={"skipped": True},
            skip_requirements=True,
        )

    async def assign_stage(
        self,
        prospect_id: str,
        organization_id: str,
        step_id: str,
        assigned_by: str,
        notes: Optional[str] = None,
    ) -> Optional[ProspectiveMember]:
        """Put an applicant who is on no stage back onto one.

        Recovery, not movement. ``current_step_id`` is nullable and gets nulled
        for real: ``delete_step`` moves stranded prospects to the next stage, or
        the previous one when the deleted stage was last, and sets
        ``fallback_step = None`` when neither exists — so deleting a pipeline's
        last stage leaves every prospect on it with no stage at all. Nothing
        could then put them back. Advance, Back and Skip all need a current
        stage to work from, and ``current_step_id`` is in
        ``_PROSPECT_PROTECTED_FIELDS`` so the generic update cannot set one
        either. The board showed these applicants and offered nothing to do
        about them.

        Deliberately refuses an applicant who already has a stage. Every other
        way of moving one runs a gate — the meeting-attendance check, the
        required-stage rule, one stage at a time — and a general "set them to
        any stage" action would be a way around all three. This one only fills
        a hole; it cannot move anybody along.
        """
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            return None

        # Status first, so a rejected or withdrawn applicant is told that
        # rather than something about stages: being stopped is the reason they
        # cannot be placed, and it is the thing the coordinator has to undo.
        _assert_movable(prospect, "placed on a stage")

        if prospect.current_step_id:
            raise ValueError(
                "This applicant is already on a stage. Use Advance or Back to "
                "move them."
            )
        if not prospect.pipeline:
            raise ValueError("This applicant is not on a pipeline.")

        # Resolving against the prospect's own pipeline is the scoping too:
        # get_prospect is already organization-scoped, so a stage id belonging
        # to another department — or to another of this department's pipelines
        # — matches nothing here and is refused.
        step = next(
            (s for s in prospect.pipeline.steps if str(s.id) == str(step_id)),
            None,
        )
        if step is None:
            raise ValueError("That stage is not part of this applicant's pipeline.")

        prospect.current_step_id = step.id

        # The stage they land on has to read as the one they are working.
        # Without this an applicant placed on a stage that had been completed
        # earlier would sit on it wearing a green tick, which is the same
        # disagreement between the progress track and the Current Stage panel
        # that delete_step's fallback and regress_prospect both correct.
        progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(step.id)),
            None,
        )
        self._mark_stage_entered(prospect, step, progress)

        # Every other stage becomes theirs too, as it does on arrival. An
        # applicant is left with no stage when a pipeline lost its last one,
        # so what is there now was added since; without a row, a required
        # stage before this one would read as added behind them and be waived
        # (see _incomplete_required_steps).
        offered = {str(p.step_id) for p in prospect.step_progress}
        for other in prospect.pipeline.steps:
            if str(other.id) not in offered and str(other.id) != str(step.id):
                self.db.add(
                    ProspectStepProgress(
                        id=generate_uuid(),
                        prospect_id=prospect.id,
                        step_id=other.id,
                        status=StepProgressStatus.PENDING,
                    )
                )

        arrival = await self._run_stage_entry(prospect, step, assigned_by)

        await self._log_activity(
            prospect_id=prospect.id,
            action="stage_assigned",
            details={
                "step_id": str(step.id),
                "step_name": step.name,
                "notes": notes,
            },
            performed_by=assigned_by,
        )

        await self.db.commit()
        if arrival is not None:
            return await self._complete_on_arrival_step(
                prospect_id, organization_id, *arrival
            )
        return await self.get_prospect(prospect_id, organization_id)

    async def complete_current_step_for_integration_event(
        self,
        organization_id: str,
        emails: List[str],
        *,
        step_type: str,
        provider_key: str,
        provider_value: str,
        reference_config_key: str,
        event_reference: str,
        completed_by: Optional[str] = None,
        action_result: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, str]]:
        """Auto-advance a prospect when an integration event arrives.

        ``completed_by`` must be a real ``users.id`` or None: it lands on
        ``ProspectStepProgress.completed_by`` and on the activity log, both
        foreign keys to that table. The receivers used to pass a descriptive
        sentinel ("integration:calcom"), which no user row can satisfy — so on
        MySQL the advance died on the constraint and the webhook silently did
        nothing. Which integration acted is recorded in ``action_result`` and
        in the audit event instead; that is the same resolution
        ``forms_service._auto_advance_pipeline_step`` documents for its own
        system-triggered advance.

        Finds an active prospect in the org whose email matches one of
        ``emails`` and whose current step is of ``step_type`` configured with
        ``config[provider_key] == provider_value`` and whose configured
        template/event reference matches the webhook. Requiring the reference
        prevents a different booking or document involving the same email from
        completing the stage.

        Returns ``{"prospect_id", "step_id"}`` on success, or None when nothing
        matched (unknown email, wrong current stage, or already advanced) — a
        no-match is a normal, non-error outcome for a public webhook.
        """
        normalized = {e.strip().lower() for e in emails if e and e.strip()}
        if not normalized:
            return None
        event_reference = event_reference.strip()
        if not event_reference:
            return None

        query = (
            select(ProspectiveMember)
            .where(
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.status == ProspectStatus.ACTIVE,
                ProspectiveMember.email_hash.in_(
                    [fp for address in normalized for fp in email_fingerprints(address)]
                ),
            )
            .options(
                selectinload(ProspectiveMember.current_step),
                selectinload(ProspectiveMember.pipeline).selectinload(
                    MembershipPipeline.steps
                ),
            )
        )
        result = await self.db.execute(query)
        prospects = result.scalars().all()

        for prospect in prospects:
            step = prospect.current_step
            if not step:
                continue
            # Resolved rather than raw, matching every other dispatch on stage
            # type here: a legacy ``action`` + ``schedule_meeting`` row is a
            # meeting stage, and comparing step_type alone left one unreachable
            # from the webhook that is supposed to advance it.
            resolved = effective_step_type(step)
            if getattr(resolved, "value", resolved) != step_type:
                continue
            if (step.config or {}).get(provider_key) != provider_value:
                continue
            expected_reference = str(
                (step.config or {}).get(reference_config_key) or ""
            ).strip()
            # Cal.com stages store the public booking URL, while webhooks send
            # the event-type slug. Documenso template IDs compare directly.
            expected_reference = expected_reference.rstrip("/").split("/")[-1]
            expected_reference = expected_reference.split("?", 1)[0]
            if not expected_reference or expected_reference != event_reference:
                continue
            # A stage gate refusing the step (its other requirements are not
            # met) is an answer, not a failure. Raised, it reached the webhook
            # as a 500 and the provider retried a delivery that will be
            # refused every time. The gate raises before anything is written.
            try:
                await self.complete_step(
                    prospect_id=str(prospect.id),
                    organization_id=organization_id,
                    step_id=str(step.id),
                    completed_by=completed_by,
                    action_result=action_result,
                    automated=True,
                )
            except ValueError:
                logger.info(
                    "Integration event did not advance prospect {} on step {}: "
                    "the stage gate refused it",
                    prospect.id,
                    step.id,
                )
                continue
            return {"prospect_id": str(prospect.id), "step_id": str(step.id)}

        return None

    async def advance_prospect(
        self,
        prospect_id: str,
        organization_id: str,
        advanced_by: str,
        notes: Optional[str] = None,
        *,
        unobserved: bool = False,
        completed_items: Optional[List[str]] = None,
    ) -> Optional[ProspectiveMember]:
        """Complete the current step and advance a prospect.

        ``completed_items`` carries the ticks of a checklist stage, which is
        graded on the same call that completes it.

        Advancement used to move ``current_step_id`` directly.  That bypassed
        every stage gate enforced by :meth:`complete_step` (interviews,
        checklists, approvals, references, and medical screening) and left the
        departed step marked in progress.  Keep one progression path so the
        configured workflow and its audit record cannot diverge.

        ``unobserved`` says no per-applicant judgement stands behind this
        particular advance — it is set by the bulk path. See
        :meth:`complete_step`'s ``automated``, which it feeds.
        """
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect or not prospect.pipeline:
            return None

        sorted_steps = sorted(prospect.pipeline.steps, key=lambda s: s.sort_order)
        current_idx = next(
            (
                i
                for i, s in enumerate(sorted_steps)
                if str(s.id) == str(prospect.current_step_id)
            ),
            -1,
        )

        # Report a no-op as a no-op. Returning the untouched prospect made
        # "advance" indistinguishable from "advanced": the caller got a 200,
        # the UI reported success, and an audit entry claimed a movement that
        # never happened — which matters for a log kept to reconstruct who
        # moved whom through membership.
        if current_idx < 0:
            raise ValueError("Prospect has no current stage to advance from")
        if current_idx >= len(sorted_steps) - 1:
            raise ValueError("Prospect is already at the final stage")

        next_step = sorted_steps[current_idx + 1]
        return await self.complete_step(
            prospect_id=prospect_id,
            organization_id=organization_id,
            step_id=str(sorted_steps[current_idx].id),
            completed_by=advanced_by,
            notes=notes,
            action_result=(
                {"completed_items": list(completed_items)}
                if completed_items is not None
                else None
            ),
            automated=unobserved,
            additional_activity=_ActivityEvent(
                action="prospect_advanced",
                details={
                    "to_step_id": str(next_step.id),
                    "to_step_name": next_step.name,
                    "notes": notes,
                },
            ),
        )

    # =========================================================================
    # Bulk Actions
    # =========================================================================

    async def _bulk_apply(
        self,
        prospect_ids: Iterable[str],
        organization_id: str,
        apply,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Run ``apply`` over each prospect id, itemizing per-id outcomes.

        One failure never aborts the rest — a coordinator acting on thirty
        applicants should not lose twenty-nine because one is at the final
        stage. ``apply`` owns its own commit, so each prospect is durable
        before the next is attempted; a rejected one is refused before it
        writes anything.

        ``exclude_prospect_ids`` carries the caller's own prospect record
        (see app/api/prospect_privacy.py). Bulk ids arrive in the request
        body, so the router's path-parameter guard cannot see them; they are
        reported as "not found", identical to an id that does not exist, so
        the response discloses nothing either way.
        """
        # Local import: app.api imports the service layer, so a module-level
        # import here would close the cycle.
        from app.api.prospect_privacy import normalize_prospect_id

        hidden = {str(i) for i in (exclude_prospect_ids or []) if i}
        results: List[Dict[str, Any]] = []

        for raw_id in prospect_ids:
            prospect_id = str(raw_id)
            if normalize_prospect_id(prospect_id) in hidden:
                results.append(
                    {
                        "prospect_id": prospect_id,
                        "name": None,
                        "succeeded": False,
                        "error": "Prospect not found",
                    }
                )
                continue

            prospect = await self.get_prospect(prospect_id, organization_id)
            if not prospect:
                results.append(
                    {
                        "prospect_id": prospect_id,
                        "name": None,
                        "succeeded": False,
                        "error": "Prospect not found",
                    }
                )
                continue

            name = prospect.full_name
            try:
                await apply(prospect)
            except ValueError as exc:
                # apply() may have already acquired a FOR UPDATE row lock
                # (bulk_set_prospect_status's own locked re-fetch) before
                # raising -- without ending the transaction here that lock
                # would sit held for the rest of this loop, blocking every
                # other write against the same row until a later item's own
                # commit or request end released it, and two overlapping
                # batches processed in opposite orders could deadlock on
                # each other's held locks (Codex review, PR #2405).
                #
                # commit(), not rollback(): every current `apply` callback
                # (advance_prospect, _apply_status_change) raises its
                # ValueError from a guard clause before making any change,
                # so there is nothing pending to discard, and commit() ends
                # the transaction the same way a successful item already
                # does two lines below in each closure. rollback() looks
                # more "correct" for a rejected item in the abstract, but is
                # not safe to call here: this session can be bound to an
                # externally-managed connection with
                # join_transaction_mode="create_savepoint" (every test using
                # the db_session fixture is exactly this), and a raw
                # rollback() on that combination leaves the session's
                # async/greenlet bridge unable to run the next query
                # (`MissingGreenlet: greenlet_spawn has not been called`) --
                # confirmed against tests/test_prospect_bulk_actions.py's
                # existing bulk_advance_prospects coverage, which exercises
                # this exact except branch already. If a future `apply`
                # callback can raise ValueError *after* writing something,
                # it must roll that back itself before raising, since this
                # branch cannot safely do it for the whole session.
                await self.db.commit()
                results.append(
                    {
                        "prospect_id": prospect_id,
                        "name": name,
                        "succeeded": False,
                        "error": str(exc),
                    }
                )
                continue
            except Exception as exc:  # pragma: no cover - defensive
                # Leave the session usable for the ids still queued behind
                # this one, rather than failing the whole batch.
                await self.db.rollback()
                logger.exception(
                    f"Bulk action failed for prospect {prospect_id}: {exc}"
                )
                results.append(
                    {
                        "prospect_id": prospect_id,
                        "name": name,
                        "succeeded": False,
                        "error": "Action failed",
                    }
                )
                continue

            results.append(
                {
                    "prospect_id": prospect_id,
                    "name": name,
                    "succeeded": True,
                    "error": None,
                }
            )

        return results

    async def bulk_advance_prospects(
        self,
        prospect_ids: Iterable[str],
        organization_id: str,
        advanced_by: str,
        notes: Optional[str] = None,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Advance several prospects, reporting each one's outcome.

        Marked ``unobserved``, which is what subjects a bulk selection to the
        meeting-attendance gate that a single Advance is exempt from. The
        exemption is justified per applicant — "a coordinator who watched
        somebody walk in is better evidence of attendance than any record" —
        and that justification does not survive a selection: the board lets
        cards be ticked across every column, so a bulk set routinely spans
        stages and nobody made a judgement about any one of them. Every other
        gate already refuses per item here and is reported in the response;
        the meeting gate was the only one a bulk advance walked through.
        """

        async def _advance(prospect: ProspectiveMember) -> None:
            await self.advance_prospect(
                prospect_id=str(prospect.id),
                organization_id=organization_id,
                advanced_by=advanced_by,
                notes=notes,
                unobserved=True,
            )

        return await self._bulk_apply(
            prospect_ids, organization_id, _advance, exclude_prospect_ids
        )

    async def bulk_set_prospect_status(
        self,
        prospect_ids: Iterable[str],
        organization_id: str,
        status: str,
        changed_by: str,
        reason: Optional[str] = None,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Set the status of several prospects, reporting each one's outcome.

        ``reason`` is written to the activity log only. The previous bulk
        path sent it through ``update_prospect`` as ``notes``, which
        *overwrote* the coordinator notes on every selected record — a bulk
        rejection silently destroyed whatever had been written about each
        applicant.
        """
        target = self._parse_status(status)

        async def _set_status(prospect: ProspectiveMember) -> None:
            # _bulk_apply's own fetch (below) is unlocked -- it exists only
            # to report "not found" per id and to read prospect.full_name
            # for the result row. Re-fetch locked here, immediately before
            # the status guard/write, for the same race set_prospect_status
            # guards against: an unlocked read of prospect.status can be
            # stale by the time this transaction commits, letting a bulk
            # status change silently clobber a transfer that lands in the
            # gap (CLAUDE.md Pitfall #27).
            locked = await self.get_prospect(
                str(prospect.id), organization_id, lock_for_update=True
            )
            if not locked:
                raise ValueError("Prospect not found")
            held = locked.recruitment_hold
            await self._apply_status_change(
                locked, target, changed_by, reason, bulk=True
            )
            await self.db.commit()
            await self._start_if_taken_off_pause_hold(
                str(prospect.id), organization_id, held, target
            )

        return await self._bulk_apply(
            prospect_ids, organization_id, _set_status, exclude_prospect_ids
        )

    @staticmethod
    def _parse_status(status: str) -> ProspectStatus:
        try:
            return ProspectStatus(status)
        except ValueError:
            raise ValueError(f"Invalid status: {status}")

    @staticmethod
    def _stamp_lifecycle(
        prospect: ProspectiveMember,
        previous: str,
        target: ProspectStatus,
        reason: Optional[str],
    ) -> None:
        """Record when an application left the active board, and why.

        These are historical stamps rather than flags mirroring ``status``, and
        the drawer is what settles that: its Details block renders
        "Deactivated:" and "Last reactivated:" whatever the application's
        status is now, and its inactive banner expects to show a *prior*
        reactivation on a record that has gone inactive again. So nothing here
        clears a stamp — a later transition overwrites its own, and leaves the
        others as the history they are. `20260924_1540_77d4aa7798dd` backfilled
        existing rows from the activity log on exactly this rule.

        ``inactive_since`` is the one exception, and deliberately: it is the
        auto-purge clock, not history, so it follows ``status`` — set on entry
        into inactive, cleared on every exit. An application reactivated and
        later deactivated again starts a fresh grace period.

        Called from ``_apply_status_change`` (every chosen transition, single
        and bulk) and from ``update_prospect``'s generic status write. The
        inactivity sweep and the transfer path set status without a chosen
        target and stamp the same columns inline; keep all four in step.
        """
        now = datetime.now(timezone.utc)
        prospect.inactive_since = now if target == ProspectStatus.INACTIVE else None
        if target == ProspectStatus.WITHDRAWN:
            prospect.withdrawn_at = now
            prospect.withdrawal_reason = reason
        elif target == ProspectStatus.INACTIVE:
            prospect.deactivated_at = now
            prospect.deactivated_reason = reason
        elif (
            target == ProspectStatus.ACTIVE
            and previous == ProspectStatus.INACTIVE.value
        ):
            prospect.reactivated_at = now

    async def _take_off_ballot_if_closed(
        self,
        prospect: ProspectiveMember,
        target: ProspectStatus,
        changed_by: Optional[str],
    ) -> None:
        """Call off a withdrawn or rejected applicant's membership vote.

        Owner decision (MP2-23): off the ballot before voting opens, left out
        of the tally once it has. The caller holds the prospect lock and
        commits, so the status and the ballot change together.
        """
        if target not in (ProspectStatus.WITHDRAWN, ProspectStatus.REJECTED):
            return
        # Election before package, the order a closing election takes them in.
        # The package read is the locking one: it is what sees an assignment
        # or a decision that committed while this waited (pitfall #27).
        await self.db.execute(
            select(Election.id)
            .where(Election.organization_id == prospect.organization_id)
            .where(
                Election.id.in_(
                    select(ProspectElectionPackage.election_id).where(
                        ProspectElectionPackage.prospect_id == prospect.id,
                        ProspectElectionPackage.status == "added_to_ballot",
                    )
                )
            )
            .order_by(Election.id)
            .with_for_update(of=Election)
        )
        on_ballot = await self.db.execute(
            select(ProspectElectionPackage)
            .where(ProspectElectionPackage.prospect_id == prospect.id)
            .where(ProspectElectionPackage.status == "added_to_ballot")
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        from app.services.election_service import ElectionService

        for package in on_ballot.scalars().all():
            election = await ElectionService(self.db).take_applicant_off_ballot(
                package, prospect.organization_id
            )
            if election is None:
                continue
            await self._log_activity(
                prospect_id=str(prospect.id),
                action="election_package_withdrawn",
                details={
                    "package_id": str(package.id),
                    "election_id": str(election.id),
                    "election_title": election.title,
                    "voting_was_open": election.status == ElectionStatus.OPEN,
                },
                performed_by=changed_by,
            )

    @staticmethod
    def _hold_after_status_change(
        held: Optional[str], target: ProspectStatus
    ) -> Optional[str]:
        """What ``recruitment_hold`` becomes when the status changes.

        An application that arrived during a pause still has its entry work to
        do when it goes active, so it is marked as starting in the same commit
        that activates it. Without the marker, a worker that stopped between
        the two left it on its first stage for good, and nothing could tell it
        from an application waiting on a coordinator.
        """
        if held == RecruitmentHold.NEW.value and target == ProspectStatus.ACTIVE:
            return RecruitmentHold.STARTING.value
        return None

    async def _apply_status_change(
        self,
        prospect: ProspectiveMember,
        target: ProspectStatus,
        changed_by: Optional[str],
        reason: Optional[str],
        bulk: bool,
        by_applicant: bool = False,
    ) -> None:
        """Move one prospect to ``target``, recording ``reason`` as activity.

        ``by_applicant`` marks a change the applicant made themselves from the
        public status page, which has no ``changed_by`` user to attribute it
        to — without the flag it would read as an unattributed system change.

        The reason is deliberately kept out of ``prospect.notes``: it is the
        coordinator's running record of the applicant, and writing a
        rejection reason over it destroys whatever was there — which is
        exactly what the pre-2026-08 bulk path did, and what the single-record
        reject / hold / withdraw path kept doing through the update endpoint
        afterwards. Both now come through here.
        """
        # TRANSFERRED is derived, not chosen: transfer_prospect sets it as it
        # creates the User and stamps transferred_user_id / transferred_at.
        # Setting it here would close the application, remove it from the
        # pipeline and count it as a conversion in the stats with no member
        # anywhere behind it; clearing it would put somebody who is already a
        # member back on the board, under the active-email unique index.
        # Neither direction is a status change, so neither is offered here.
        if target == ProspectStatus.TRANSFERRED:
            raise ValueError(
                "Transferred is set by converting the applicant to a member. "
                "Use the transfer endpoint rather than a status change."
            )
        if prospect.status == ProspectStatus.TRANSFERRED:
            raise ValueError(
                "This applicant is already a member, so their application "
                "cannot be reopened from here."
            )

        previous = (
            prospect.status.value
            if hasattr(prospect.status, "value")
            else str(prospect.status)
        )
        if previous == target.value:
            raise ValueError(f"Prospect is already {target.value}")
        if target == ProspectStatus.ACTIVE:
            await self._assert_email_not_in_use(prospect, prospect.email)
        prospect.status = target
        # A status somebody chose supersedes the pause's hold: re-opening
        # must not reactivate an applicant a coordinator has since rejected,
        # nor email one they already took off hold.
        prospect.recruitment_hold = self._hold_after_status_change(
            prospect.recruitment_hold, target
        )
        self._stamp_lifecycle(prospect, previous, target, reason)
        await self._take_off_ballot_if_closed(prospect, target, changed_by)
        details: Dict[str, Any] = {
            "from": previous,
            "to": target.value,
            "reason": reason,
            "bulk": bulk,
        }
        if by_applicant:
            details["by_applicant"] = True
        await self._log_activity(
            prospect_id=str(prospect.id),
            action="prospect_status_changed",
            details=details,
            performed_by=changed_by,
        )

    async def set_prospect_status(
        self,
        prospect_id: str,
        organization_id: str,
        status: str,
        changed_by: Optional[str] = None,
        reason: Optional[str] = None,
    ) -> Optional[ProspectiveMember]:
        """Set one prospect's status, logging ``reason`` to its activity log.

        Returns None when the prospect is not in the caller's organization,
        so the endpoint can answer 404 rather than leaking its existence.
        """
        target = self._parse_status(status)
        # Locked for the same reason complete_step/regress_prospect/
        # transfer_to_membership are: _apply_status_change's TRANSFERRED
        # guard below reads prospect.status, and without the lock a plain
        # SELECT can read that value from a snapshot older than a
        # concurrent transfer_to_membership's commit. The UPDATE this
        # method issues at commit has no WHERE on the old status, so an
        # unlocked read lets this write silently clobber a transfer that
        # landed in the gap -- reopening the double-transfer bug
        # transfer_to_membership's own lock (pass 2) exists to prevent.
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            return None

        held = prospect.recruitment_hold
        await self._apply_status_change(
            prospect, target, changed_by, reason, bulk=False
        )
        await self.db.commit()
        await self._start_if_taken_off_pause_hold(
            prospect_id, organization_id, held, target
        )
        return await self.get_prospect(prospect_id, organization_id)

    async def _start_if_taken_off_pause_hold(
        self,
        prospect_id: str,
        organization_id: str,
        held: Optional[str],
        target: ProspectStatus,
    ) -> None:
        """Start an application a coordinator resumed ahead of the re-opening.

        An application that arrived during a pause never had its entry work
        done; resumed by hand it would otherwise sit on its first stage with
        its form answers stored and the stage incomplete. No "re-opened" email
        goes out: recruitment has not re-opened.
        """
        if held == RecruitmentHold.NEW.value and target == ProspectStatus.ACTIVE:
            await self.start_held_application(prospect_id, organization_id)

    async def regress_prospect(
        self,
        prospect_id: str,
        organization_id: str,
        regressed_by: str,
        notes: Optional[str] = None,
    ) -> Optional[ProspectiveMember]:
        """Move a prospect back to the previous step."""
        # Regression mutates the same progression state as completion and must
        # participate in the same per-prospect serialization discipline.
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect or not prospect.pipeline:
            return None

        _assert_movable(prospect, "moved back")

        sorted_steps = sorted(prospect.pipeline.steps, key=lambda s: s.sort_order)
        current_idx = next(
            (
                i
                for i, s in enumerate(sorted_steps)
                if str(s.id) == str(prospect.current_step_id)
            ),
            -1,
        )

        # Report a no-op as a no-op, the same way advance_prospect does.
        # Returning the untouched prospect made "moved back" indistinguishable
        # from "did nothing": a 200, a success toast, and a stage pointer that
        # never moved — and for a stale current_step_id (index -1) the applicant
        # stayed stuck with no indication of why Back had no effect.
        if current_idx < 0:
            raise ValueError("Prospect has no current stage to move back from")
        if current_idx == 0:
            raise ValueError("Prospect is already at the first stage")

        current_step = sorted_steps[current_idx]
        prev_step = sorted_steps[current_idx - 1]
        prospect.current_step_id = prev_step.id

        # The step being left has not been reached any more, so put its progress
        # row back to pending. Leaving it in_progress made an applicant read as
        # working on a stage they had been pulled back out of, and the drawer's
        # progress track drew the stage ahead of them as live.
        current_progress = next(
            (
                p
                for p in prospect.step_progress
                if str(p.step_id) == str(current_step.id)
            ),
            None,
        )
        if current_progress:
            current_progress.status = StepProgressStatus.PENDING
            current_progress.completed_at = None
            current_progress.completed_by = None
            current_progress.entered_at = None

        # Reopening the previous step un-completes it. Without this the stage
        # the applicant is *currently sitting on* kept its completion stamp, so
        # the drawer counted it in "N of 6 stages completed" and drew it
        # with a green tick — an applicant at stage four reading as four
        # stages done, and a Back click that visibly changed nothing.
        prev_progress = next(
            (p for p in prospect.step_progress if str(p.step_id) == str(prev_step.id)),
            None,
        )
        self._mark_stage_entered(prospect, prev_step, prev_progress)

        # Signatures and ticks vouch for the applicant as they stood. Moving
        # back reopens this stage and everything after it, so each is signed
        # and ticked again (owner decision, MP2-23). Uploaded documents,
        # references and the rest of the stage's record are kept.
        reopened_ids = {str(s.id) for s in sorted_steps[current_idx - 1 :]}
        cleared: List[str] = []
        for progress in prospect.step_progress:
            result = progress.action_result
            if str(progress.step_id) not in reopened_ids or not isinstance(
                result, dict
            ):
                continue
            kept = {k: v for k, v in result.items() if k not in _SIGN_OFF_KEYS}
            if len(kept) != len(result):
                # A new dict: the plain JSON column does not see a mutation.
                progress.action_result = kept
                cleared.append(str(progress.step_id))

        await self.ensure_election_package_on_entry(prospect, prev_step, regressed_by)
        await self._send_follow_up_on_entry(prospect, prev_step)
        await self._notify_case_managers_on_entry(prospect, prev_step)

        await self._log_activity(
            prospect_id=prospect_id,
            action="prospect_regressed",
            details={
                "to_step_id": str(prev_step.id),
                "to_step_name": prev_step.name,
                "notes": notes,
                "sign_offs_cleared_step_ids": cleared,
            },
            performed_by=regressed_by,
        )

        await self.db.commit()
        return await self.get_prospect(prospect_id, organization_id)

    async def _advance_current_step(
        self,
        prospect: ProspectiveMember,
        completed_step_id: str,
        *,
        entered_by: Optional[str] = None,
    ) -> Optional[Tuple[str, str]]:
        """After completing a step, move current_step_id to the next step.

        Returns ``(stage id, trigger)`` when the stage moved onto finishes
        itself on arrival — an automated-email stage whose email was sent, or
        an Enable Status Page stage that has done its work — so the caller can
        complete it once its own transaction is committed. Returns None
        otherwise, including when a send failed, which leaves the stage open
        so a coordinator sees that the applicant never received it.
        """
        if not prospect.pipeline:
            return None

        sorted_steps = sorted(prospect.pipeline.steps, key=lambda s: s.sort_order)
        current_idx = next(
            (
                i
                for i, s in enumerate(sorted_steps)
                if str(s.id) == str(completed_step_id)
            ),
            -1,
        )

        if current_idx >= 0 and current_idx < len(sorted_steps) - 1:
            next_step = sorted_steps[current_idx + 1]
            prospect.current_step_id = next_step.id

            # A stage added to the pipeline after this applicant applied has no
            # progress row yet, so arriving on it is what creates one.
            next_progress = next(
                (
                    p
                    for p in prospect.step_progress
                    if str(p.step_id) == str(next_step.id)
                ),
                None,
            )
            self._mark_stage_entered(prospect, next_step, next_progress)

            return await self._run_stage_entry(prospect, next_step, entered_by)
        return None

    async def _run_stage_entry(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        entered_by: Optional[str],
    ) -> Optional[Tuple[str, str]]:
        """Everything a stage does when an applicant arrives at it.

        Runs on every forward move, on creation and on being assigned a stage
        (owner decision, MP2-22). Moving back runs only the parts
        ``regress_prospect`` names: an applicant sent back a stage is not
        emailed its email again. Returns what _advance_current_step returns.
        """
        # Auto-link event if the new step requires meeting attendance
        await self._auto_link_event_for_step(prospect, step)

        # Every forward move lands here, so this is what gives a bulk
        # advance, a skip or an automated advance onto a vote stage the
        # same package a single Advance gets.
        await self.ensure_election_package_on_entry(prospect, step, entered_by)

        # Send automated email if the step is an automated_email stage
        # (or a legacy action step with action_type=send_email)
        if self._is_email_step(step):
            await self.db.flush()
            sent = await self._send_stage_email(prospect, step)
            # A stage flagged final is where the department approves the
            # applicant (and, with auto_transfer_on_approval, converts
            # them). Sending an email is not that approval, so a final
            # email stage stays for a coordinator to complete.
            if sent and not step.is_final_step:
                return (str(step.id), "stage_email_sent")

        await self._send_follow_up_on_entry(prospect, step)
        await self._notify_case_managers_on_entry(prospect, step)

        if is_status_page_stage(step):
            await self.db.flush()
            done = await self._apply_status_page_stage(prospect, step)
            # Same rule as the email stage: a final stage is where the
            # department approves the applicant, which this is not.
            if done and not step.is_final_step:
                return (str(step.id), "status_page_applied")
        return None

    # =========================================================================
    # Transfer to Membership
    # =========================================================================

    async def transfer_to_membership(
        self,
        prospect_id: str,
        organization_id: str,
        transferred_by: str,
        username: Optional[str] = None,
        membership_id: Optional[str] = None,
        rank: Optional[str] = None,
        station: Optional[str] = None,
        role_ids: Optional[List[str]] = None,
        send_welcome_email: bool = False,
        department_email: Optional[str] = None,
        middle_name: Optional[str] = None,
        hire_date=None,
        emergency_contacts: Optional[List[Dict[str, Any]]] = None,
        membership_type: Optional[str] = None,
        initial_password: Optional[str] = None,
        member_class: Optional[str] = None,
        member_status: Optional[str] = None,
        notes: Optional[str] = None,
        confirm_name_match: bool = False,
    ) -> Optional[Dict[str, Any]]:
        """Transfer a prospect to a full User record"""
        # Serialize on the prospect row: without the lock, two concurrent
        # transfer requests can both observe ACTIVE before either commits and
        # each create a User record for the same prospect, with the loser's
        # write merely overwriting transferred_user_id (Codex review on this
        # PR; same read-then-write shape as Pitfall #27's capacity checks).
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            return None

        if prospect.status == ProspectStatus.TRANSFERRED:
            return {
                "success": False,
                "message": "Prospect has already been transferred",
            }
        # Rejected, withdrawn, on-hold and inactive applications are refused,
        # as every other forward move refuses them (MP2-13).
        _assert_movable(prospect, "converted to a member")

        return await self._do_transfer(
            prospect,
            transferred_by,
            username,
            membership_id,
            rank,
            station,
            role_ids,
            send_welcome_email=send_welcome_email,
            department_email=department_email,
            middle_name=middle_name,
            hire_date=hire_date,
            emergency_contacts=emergency_contacts,
            membership_type=membership_type,
            initial_password=initial_password,
            member_class=member_class,
            member_status=member_status,
            notes=notes,
            confirm_name_match=confirm_name_match,
        )

    async def _target_role_setter_may_grant(self, prospect: ProspectiveMember) -> bool:
        """Whether the member who chose ``prospect.target_role_id`` may grant it.

        The same ceiling ``_enforce_role_grant_ceiling`` applies to a person
        assigning a role directly: every permission the role carries must be
        within the setter's own effective permissions. Checked now rather than
        only when the role was saved, so a setter who has since lost authority
        (or left) no longer vouches for it. A role saved before the setter was
        recorded has nobody to vouch for it and is not applied.
        """
        setter_id = (prospect.metadata_ or {}).get(TARGET_ROLE_SET_BY_KEY)
        if not setter_id or not prospect.target_role_id:
            return False

        from app.api.dependencies import _collect_user_permissions
        from app.core.permissions import permission_matches
        from app.models.user import Role

        setter = (
            await self.db.execute(
                select(User)
                .where(
                    User.id == str(setter_id),
                    User.organization_id == prospect.organization_id,
                    User.is_active,
                )
                .options(selectinload(User.positions))
            )
        ).scalar_one_or_none()
        role = (
            await self.db.execute(
                select(Role).where(
                    Role.id == str(prospect.target_role_id),
                    Role.organization_id == prospect.organization_id,
                )
            )
        ).scalar_one_or_none()
        if setter is None or role is None:
            return False

        granted = _collect_user_permissions(setter)
        return all(permission_matches(p, granted) for p in role.permissions or [])

    async def _conversion_outcome(self, prospect: ProspectiveMember) -> Tuple[str, str]:
        """The pipeline's ``(member_class, member_status)`` for this applicant.

        Read by column rather than through ``prospect.pipeline``: callers reach
        here with the prospect loaded different ways, and a lazy load of the
        relationship raises under async.
        """
        config = None
        if prospect.pipeline_id:
            config = (
                await self.db.execute(
                    select(MembershipPipeline.conversion_config).where(
                        MembershipPipeline.id == prospect.pipeline_id,
                        MembershipPipeline.organization_id == prospect.organization_id,
                    )
                )
            ).scalar_one_or_none()
        return resolve_conversion_outcome(config, prospect.desired_membership_type)

    async def _relink_screenings_to_member(
        self, prospect: ProspectiveMember, user_id: str
    ) -> int:
        """File the applicant's screening records under the new member too.

        Departments that screen before the membership election record those
        screenings against the prospect; left there, the new member reads as
        owing every one of them again (W71b-2). ``prospect_id`` is kept so the
        pipeline's history of the applicant is unchanged; a record created
        afterwards names only one subject, so "both ids" marks exactly the
        records a transfer re-linked (migration ``beedcad5b36a`` relies on
        this for its downgrade, and member anonymization scrubs them with the
        member). Runs after the new user row is flushed: ``user_id`` is a
        foreign key.
        """
        from app.models.medical_screening import ScreeningRecord
        from app.utils.sql_results import rows_affected

        result = await self.db.execute(
            update(ScreeningRecord)
            .where(
                ScreeningRecord.organization_id == prospect.organization_id,
                ScreeningRecord.prospect_id == prospect.id,
                ScreeningRecord.user_id.is_(None),
            )
            .values(user_id=user_id)
            .execution_options(synchronize_session=False)
        )
        relinked = rows_affected(result)
        if relinked:
            logger.info(
                "Re-linked {} screening record(s) of prospect {} to member {}",
                relinked,
                prospect.id,
                user_id,
            )
        return relinked

    async def _starting_status_or_none(
        self, organization_id: str, member_status: str
    ) -> Optional[str]:
        """A converted applicant's chosen starting status, canonically spelled,
        or None when this department does not offer it.

        The two built-in starting statuses (the pipeline outcomes' own
        vocabulary), or a tier on the organization's ladder -- the Convert
        dialog lists the department's tiers (owner decision 2026-11-01). The
        Organization row is locked first, as ``_accepted_member_status_or_400``
        does for the profile, so the tier editor cannot remove the rung
        between this check and the commit (Pitfall #27).
        """
        canonical = canonical_member_status(member_status)
        if canonical is None:
            return None
        if canonical in CONVERSION_STARTING_STATUSES:
            return canonical
        org = (
            await self.db.execute(
                select(Organization)
                .where(Organization.id == organization_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        tiers = configured_tiers(org.settings if org else None)
        return canonical if tier_for_status(tiers, canonical) else None

    async def _do_transfer(
        self,
        prospect: ProspectiveMember,
        transferred_by: Optional[str],
        username: Optional[str] = None,
        membership_id: Optional[str] = None,
        rank: Optional[str] = None,
        station: Optional[str] = None,
        role_ids: Optional[List[str]] = None,
        send_welcome_email: bool = False,
        department_email: Optional[str] = None,
        middle_name: Optional[str] = None,
        hire_date=None,
        emergency_contacts: Optional[List[Dict[str, Any]]] = None,
        membership_type: Optional[str] = None,
        initial_password: Optional[str] = None,
        completing_step_id: Optional[str] = None,
        member_class: Optional[str] = None,
        member_status: Optional[str] = None,
        notes: Optional[str] = None,
        confirm_name_match: bool = False,
    ) -> Dict[str, Any]:
        """Internal method to perform the actual transfer.

        The new member's class and status are, in order of precedence: an
        explicit ``member_class``/``member_status`` pair (the Convert dialog,
        pre-filled from the pipeline's rule); a legacy ``membership_type``
        (API callers written before the rule existed, unchanged); otherwise the
        pipeline's conversion outcome for the applicant's track -- which is the
        automatic path, and what makes an elected administrative applicant an
        administrative member rather than a probationary operational one.

        ``initial_password`` is one the coordinator chose (already checked by
        the endpoint); without it a random one is generated and never shown to
        anyone. The welcome email carries a set-password link, not a password.

        The welcome email is never sent from here. When one was asked for, the
        result carries ``"_send_welcome_email"``, a coroutine function to await
        once the transfer is durable: sending first could announce an account
        whose transaction then rolls back.
        """

        # The manual "Convert" action is the documented, ordinary way to
        # complete a pipeline's final stage (see skip_current_step's own
        # refusal message: "convert or reject instead") and the frontend
        # routes it here directly — POST /prospects/{id}/transfer, calling
        # transfer_to_membership -> _do_transfer, with no trip through
        # complete_step at all. So the election_vote stage gate in
        # _validate_step_completion, which exists specifically to keep a
        # not-elected applicant from becoming a member, protected only the
        # auto-transfer-on-approval door and not this one: a coordinator
        # (or a compromised members.manage session) could transfer an
        # applicant the department voted down, or one still awaiting a
        # ballot result, regardless of which stage they were actually on.
        # Checked here, at the one place every transfer — manual or
        # automatic — has to pass through, rather than re-derived per caller.
        election_block = await self._election_block_reason(prospect)
        if election_block:
            return {
                "success": False,
                "message": f"This applicant {election_block}",
            }

        # Every required stage has to be finished before the department admits
        # the applicant (see _incomplete_required_steps). The automatic path
        # names the stage whose completion triggered it, which has already
        # passed its gate. The manual Convert *is* how a coordinator finishes
        # the stage the applicant is on, so that stage is graded here with the
        # same gate Advance uses — a Multi-Signer Approval stage refuses until
        # every required role has signed — and the rest must be complete.
        # The automatic path's caller, complete_step, records its stage's
        # completion itself; the manual Convert has to record it here.
        converting_by_hand = completing_step_id is None
        if completing_step_id is None and prospect.current_step_id:
            current = next(
                (
                    s
                    for s in (prospect.pipeline.steps if prospect.pipeline else [])
                    if str(s.id) == str(prospect.current_step_id)
                ),
                None,
            )
            if current is not None and current.required:
                try:
                    await self._validate_step_completion(
                        prospect, current, None, notes=notes
                    )
                except ValueError as exc:
                    return {
                        "success": False,
                        "message": (
                            "This applicant cannot be converted yet: "
                            f"'{current.name}' is not complete. {exc}"
                        ),
                    }
            completing_step_id = str(prospect.current_step_id)
        incomplete = _incomplete_required_steps(prospect, completing_step_id)
        if incomplete:
            return {"success": False, "message": _required_steps_refusal(incomplete)}

        outcome: Optional[Tuple[str, str]]
        if member_class and member_status:
            starting_status = await self._starting_status_or_none(
                str(prospect.organization_id), member_status
            )
            if starting_status is None:
                return {
                    "success": False,
                    "message": (
                        f"'{member_status}' is not a starting status this "
                        "department offers. Choose Probationary, Regular or "
                        "one of the department's membership tiers."
                    ),
                }
            outcome = (member_class, starting_status)
        elif membership_type:
            outcome = None
        else:
            outcome = await self._conversion_outcome(prospect)

        # A rank that matches nothing the department has configured resolves to
        # no eligible seats and no default permissions, so the new member is
        # created unable to sign up for anything with nothing to explain why.
        # Refused here rather than reported later, in the same words the user
        # endpoints use.
        if rank and str(rank).strip():
            from app.services.operational_rank_service import (
                OperationalRankService,
                rank_not_configured_message,
            )

            rank_service = OperationalRankService(self.db)
            try:
                canonical = await rank_service.resolve_rank_code(
                    str(prospect.organization_id), str(rank)
                )
            except ValueError as exc:  # a retired rank
                return {"success": False, "message": str(exc)}
            if canonical is None:
                return {
                    "success": False,
                    "message": rank_not_configured_message(str(rank)),
                }
            # Store the canonical spelling, not the caller's. The conversion UI
            # suggests display-cased values ("Firefighter"), which would match
            # no dictionary key downstream and leave the new member with no
            # permissions and no eligible seats.
            rank = canonical

            # An administrative member holds no operational rank — its default
            # permissions would put somebody outside the chain of command into
            # it. The conversion screen offers both in one step, so refuse the
            # pair rather than silently drop the rank the operator typed.
            if is_administrative(outcome[0] if outcome else None, membership_type):
                return {
                    "success": False,
                    "message": ADMINISTRATIVE_RANK_MESSAGE,
                }

        # The same email is the same person and always refused. The same name
        # alone is a warning: two members may share one, so an officer who has
        # checked can go ahead (owner decision, MP2-23).
        existing_matches = await self.check_existing_members(
            organization_id=prospect.organization_id,
            email=prospect.email,
            first_name=prospect.first_name,
            last_name=prospect.last_name,
        )
        email_matches = [m for m in existing_matches if m["match_type"] == "email"]
        if existing_matches and not email_matches:
            if not confirm_name_match:
                match = existing_matches[0]
                return {
                    "success": False,
                    "existing_member_match": match,
                    "name_match_only": True,
                    "message": (
                        f"A member with this name already exists: "
                        f"{match['name']} (status: {match['status']})."
                    ),
                }
            await self._log_activity(
                prospect_id=str(prospect.id),
                action="name_match_confirmed",
                details={"matched_user_ids": [m["user_id"] for m in existing_matches]},
                performed_by=transferred_by,
            )
        existing_matches = email_matches
        if existing_matches:
            archived = [m for m in existing_matches if m["status"] == "archived"]
            active_or_other = [m for m in existing_matches if m["status"] != "archived"]

            if archived:
                # Archived member found — recommend reactivation
                match = archived[0]
                return {
                    "success": False,
                    "existing_member_match": match,
                    "message": (
                        f"A previously archived member matches this prospect: "
                        f"{match['name']} ({match['email']}). "
                        "Reactivate them from Former Members instead of "
                        "converting this application."
                    ),
                }
            elif active_or_other:
                # Active or other status — block duplicate
                match = active_or_other[0]
                return {
                    "success": False,
                    "existing_member_match": match,
                    "message": (
                        f"A member with this email already exists: "
                        f"{match['name']} (status: {match['status']}). "
                        f"Cannot create a duplicate user record."
                    ),
                }

        if not username:
            username = await self._generate_unique_username(
                prospect.first_name,
                prospect.last_name,
                prospect.organization_id,
            )
        else:
            # Validate manually-provided username is unique
            existing = await self.db.execute(
                select(func.count())
                .select_from(User)
                .where(
                    User.organization_id == prospect.organization_id,
                    User.username == username,
                )
            )
            if (existing.scalar() or 0) > 0:
                raise ValueError(f"Username '{username}' is already taken")

        # Auto-assign membership ID if not manually provided; a typed one gets
        # the same checks Add Member applies, or a duplicate fails the insert.
        from app.services.organization_service import OrganizationService

        org_service = OrganizationService(self.db)
        if not membership_id:
            membership_id = await org_service.generate_next_membership_id(
                prospect.organization_id
            )
        else:
            await org_service.ensure_membership_number_available(
                prospect.organization_id, membership_id
            )

        # Only the hash is kept: a generated password is known to nobody, and
        # the member chooses their own through the welcome email's link.
        from app.core.security import generate_temporary_password, hash_password

        password_hash = hash_password(initial_password or generate_temporary_password())

        # Use explicit override, or auto-generate from org settings; keep
        # prospect's personal email as a secondary contact address.
        if not department_email:
            department_email = await self._generate_department_email(
                prospect.first_name,
                prospect.last_name,
                prospect.organization_id,
            )
        primary_email = department_email or prospect.email
        personal_email = prospect.email if department_email else None

        # The account email must be free across every member row, deactivated
        # ones included -- the unique index counts them, and the duplicate
        # check above deliberately ignores them (it also matches by name, and
        # a deactivated namesake must not block a conversion). Without this a
        # clash failed the insert as a bare 500.
        holder = (
            await self.db.execute(
                select(User.deleted_at)
                .where(
                    User.organization_id == prospect.organization_id,
                    User.email_hash.in_(email_fingerprints(primary_email)),
                )
                .limit(1)
            )
        ).first()
        if holder is not None:
            return {
                "success": False,
                "message": (
                    DEACTIVATED_EMAIL_MESSAGE
                    if holder.deleted_at is not None
                    else "A member already uses this email address"
                ),
            }

        # Records created before referred_by was validated on write may carry a
        # referrer from another org. Drop it rather than fail the transfer —
        # legacy data must not block a member being elected — but do not let it
        # cross into the users table, where it would outlive the application.
        referred_by = prospect.referred_by
        if referred_by and not await is_in_org(
            self.db, User, referred_by, prospect.organization_id
        ):
            logger.warning(
                f"Dropping out-of-org referred_by {referred_by} while "
                f"transferring prospect {prospect.id}"
            )
            referred_by = None

        user_id = generate_uuid()
        new_user = User(
            id=user_id,
            organization_id=prospect.organization_id,
            username=username,
            email=primary_email,
            personal_email=personal_email,
            password_hash=password_hash,
            first_name=prospect.first_name,
            middle_name=middle_name,
            last_name=prospect.last_name,
            phone=prospect.phone,
            mobile=prospect.mobile,
            date_of_birth=prospect.date_of_birth,
            hire_date=hire_date,
            address_street=prospect.address_street,
            address_city=prospect.address_city,
            address_state=prospect.address_state,
            address_zip=prospect.address_zip,
            emergency_contacts=emergency_contacts or [],
            membership_number=membership_id,
            rank=rank,
            station=station,
            status=UserStatus.ACTIVE,
            # Class and status win over membership_type at flush (see
            # User._reconcile_membership), which is what lets an outcome the
            # legacy field cannot spell -- a probationary administrative
            # member -- survive.
            **(
                {"member_class": outcome[0], "member_status": outcome[1]}
                if outcome
                else {"membership_type": membership_type}
            ),
            must_change_password=True,
            password_changed_at=datetime.now(timezone.utc),
            # Preserve referral data from prospect
            referral_source=prospect.referral_source,
            interest_reason=prospect.interest_reason,
            referred_by_user_id=referred_by,
        )
        self.db.add(new_user)

        # Assign initial roles/positions. An explicit `role_ids` from the
        # caller wins; otherwise the application's own target role is used.
        #
        # The fallback is the point of the column. Before it, the target role
        # was displayed on the applicant and on the conversion summary and then
        # dropped on the way through: ConversionModal sent an id nothing had
        # ever populated, so `role_ids` was always empty and every converted
        # member came out with the default `member` position alone -- silently,
        # since the fallback below still grants that one. It also reaches the
        # automatic path at _complete_step's _do_transfer call, which passes no
        # roles at all and so could never have honoured the applicant's role.
        #
        # Already validated in-org: create_prospect and update_prospect assert
        # target_role_id belongs to the organization before storing it, and the
        # query below re-filters on organization_id regardless.
        #
        # SEC: the fallback is applied only while whoever chose the role still
        # holds every permission it grants. An explicit role_ids is checked
        # against the converting caller at the /transfer endpoint, which also
        # passes the stored role explicitly there; this fallback is otherwise
        # reached only by automatic conversion, where no one's authority is
        # checked at the moment of conversion. Without this, anyone able to
        # store a target role could have an administrator account minted on
        # auto-transfer.
        if not role_ids and prospect.target_role_id:
            if await self._target_role_setter_may_grant(prospect):
                role_ids = [str(prospect.target_role_id)]
            else:
                await self._log_activity(
                    prospect_id=prospect.id,
                    action="target_role_not_applied",
                    details={
                        "target_role_id": str(prospect.target_role_id),
                        "reason": (
                            "The member who chose this position no longer holds "
                            "every permission it grants, or who chose it was not "
                            "recorded. Assign the position to the new member "
                            "manually."
                        ),
                    },
                    performed_by=transferred_by,
                )

        assigned: List[Any] = []
        if role_ids:
            from app.models.user import Role

            role_result = await self.db.execute(
                select(Role)
                .where(Role.id.in_([str(rid) for rid in role_ids]))
                .where(Role.organization_id == prospect.organization_id)
            )
            roles = list(role_result.scalars().all())
            if roles:
                # Refresh before assigning, exactly as the member-role branch
                # below does. The query above autoflushes, so new_user is
                # persistent by now and assigning to the collection has to
                # load the existing one to diff it -- a lazy load, and so a
                # MissingGreenlet under async.
                await self.db.refresh(new_user, ["positions"])
                new_user.positions = roles
                assigned = roles

        # Ensure default "member" role is always assigned
        from app.core.constants import ROLE_MEMBER
        from app.models.user import Role

        # Read from the list just assigned rather than back off the
        # relationship. The query above autoflushes, so by this point new_user
        # is persistent and `new_user.roles` is a lazy load -- which raises
        # MissingGreenlet under async. That was latent while role_ids was
        # always empty (the branch above never ran, so new_user was still
        # pending here); the target-role fallback makes the branch the normal
        # case, which is what surfaced it.
        assigned_slugs = {r.slug for r in assigned}
        if ROLE_MEMBER not in assigned_slugs:
            member_result = await self.db.execute(
                select(Role).where(
                    Role.organization_id == prospect.organization_id,
                    Role.slug == ROLE_MEMBER,
                )
            )
            member_role = member_result.scalar_one_or_none()
            if member_role:
                await self.db.refresh(new_user, ["positions"])
                new_user.positions.append(member_role)

        # Update prospect record
        prospect.status = ProspectStatus.TRANSFERRED
        prospect.inactive_since = None
        prospect.transferred_user_id = user_id
        prospect.transferred_at = datetime.now(timezone.utc)

        # Converting is how a coordinator finishes the stage the applicant is
        # on, so that stage is recorded complete, as complete_step records it,
        # rather than left in progress on a closed application.
        if converting_by_hand and completing_step_id is not None:
            progress = next(
                (
                    p
                    for p in prospect.step_progress
                    if str(p.step_id) == str(completing_step_id)
                ),
                None,
            )
            if progress is None:
                progress = ProspectStepProgress(
                    id=generate_uuid(),
                    prospect_id=prospect.id,
                    step_id=completing_step_id,
                )
                self.db.add(progress)
            if progress.status not in (
                StepProgressStatus.COMPLETED,
                StepProgressStatus.SKIPPED,
            ):
                progress.status = StepProgressStatus.COMPLETED
                progress.completed_at = prospect.transferred_at
                progress.completed_by = transferred_by

        transfer_details: Dict[str, Any] = {"user_id": user_id, "username": username}
        if membership_id:
            transfer_details["membership_number"] = membership_id
        # The Convert dialog's notes have nowhere else to live: the prospect is
        # closed by this transfer, and its activity log is the record the
        # coordinator's reasoning is read back from.
        if notes and notes.strip():
            transfer_details["notes"] = notes.strip()

        await self._log_activity(
            prospect_id=prospect.id,
            action="transferred_to_membership",
            details=transfer_details,
            performed_by=transferred_by,
        )

        await self.db.flush()

        await self._relink_screenings_to_member(prospect, user_id)

        from app.services.clearance_training import tell_new_member
        from app.services.staffing_clearance_service import StaffingClearanceService

        starts_not_cleared = await StaffingClearanceService(self.db).start_new_member(
            new_user
        )

        # Auto-enroll into probationary training pipeline if one exists
        enrollment_result = await self._auto_enroll_probationary(
            user_id=user_id,
            organization_id=prospect.organization_id,
            enrolled_by=transferred_by,
        )

        result_msg = (
            f"Prospect {prospect.full_name} transferred to membership as {username}"
        )
        if starts_not_cleared:
            result_msg += ". They start not cleared to staff and will be emailed why"
        skipped_enrollment: Optional[Dict[str, Any]] = None
        if enrollment_result and enrollment_result.get("missing_prerequisites"):
            skipped_enrollment = enrollment_result
            result_msg += (
                f". Not enrolled in training program "
                f"{skipped_enrollment['program_name']}: must first complete "
                f"{', '.join(skipped_enrollment['missing_prerequisites'])}. "
                "Training officers will be emailed"
            )
        elif enrollment_result:
            prog = enrollment_result["program_name"]
            result_msg += f". Auto-enrolled in training program: {prog}"

        # Staged in this transaction so the record outlives a crash between
        # the commit and the directory's API call; the call itself runs only
        # after the caller commits (see DirectoryAccountService).
        from app.models.directory_account import DirectoryAccountStatus
        from app.services.directory_account_service import (
            DirectoryAccountService,
            provider_info,
        )

        directory_service = DirectoryAccountService(self.db)
        directory_row = await directory_service.stage_for_transfer(
            organization_id=prospect.organization_id,
            user_id=user_id,
            department_email=department_email,
            created_by=transferred_by,
        )
        directory_provision_id: Optional[str] = None
        if directory_row is not None:
            await self.db.flush()
            # A row staged as already failed (an address off the Workspace
            # domain) creates no mailbox, so nothing below changes for it: the
            # welcome email still goes to the department address, immediately.
            if directory_row.status == DirectoryAccountStatus.PENDING.value:
                directory_provision_id = directory_row.id
        directory_info = (
            provider_info(directory_row.provider) if directory_row is not None else None
        )

        async def provision_directory_account() -> Optional[str]:
            if directory_provision_id is None:
                return None
            try:
                return await directory_service.provision(
                    directory_provision_id, prospect.organization_id
                )
            except Exception:
                logger.exception(
                    f"Directory account provisioning crashed for user {user_id}"
                )
                # A rollback expires every loaded instance, and the welcome
                # email that follows still reads the prospect.
                await self.db.rollback()
                await self.db.refresh(prospect)
                return None

        # The welcome email goes to the primary (department) email, the address
        # the member will actually log in with -- unless The Logbook is
        # creating that mailbox now, in which case it cannot receive the
        # password that opens it, and the personal address does.
        welcome_recipient = primary_email
        if directory_provision_id is not None and personal_email:
            welcome_recipient = personal_email

        async def send_welcome() -> bool:
            password = await provision_directory_account()
            sent = await self._send_transfer_welcome_email(
                prospect=prospect,
                user_id=user_id,
                username=username,
                organization_id=prospect.organization_id,
                recipient_email=welcome_recipient,
                directory_account=(
                    (directory_info, primary_email, password)
                    if password and directory_info is not None
                    else None
                ),
            )
            if sent and password and directory_provision_id is not None:
                await directory_service.mark_credentials_sent(
                    directory_provision_id, prospect.organization_id
                )
            return sent

        async def provision_directory_account_without_welcome() -> None:
            password = await provision_directory_account()
            if password and directory_provision_id is not None:
                await directory_service.send_credentials_email(
                    directory_provision_id, prospect.organization_id, password
                )

        result: Dict[str, Any] = {
            "success": True,
            "prospect_id": prospect.id,
            "user_id": user_id,
            "membership_number": membership_id,
            "email": primary_email,
            "personal_email": personal_email,
            "department_email_generated": department_email is not None,
            "message": result_msg,
            "auto_enrollment": enrollment_result,
            # Set by whichever caller sends it, after the commit.
            "welcome_email_sent": False,
            # The response key predates other directories; the screen reads it.
            "google_account": (
                {
                    "provider": directory_row.provider,
                    "provider_name": (
                        directory_info.product if directory_info else None
                    ),
                    "status": directory_row.status,
                    "email": directory_row.primary_email,
                }
                if directory_row is not None
                else None
            ),
        }
        # Sent once the member is durable, by whichever caller commits —
        # the same reason as the deferred welcome email.
        # Read now: a failed delivery before these run rolls back, which
        # expires the applicant.
        org_id = str(prospect.organization_id)
        if skipped_enrollment is not None:
            skipped = skipped_enrollment

            async def notify_enrollment_skipped() -> None:
                from app.services.training_program_service import (
                    TrainingProgramService,
                )

                await TrainingProgramService(
                    self.db
                ).notify_officers_enrollment_skipped(
                    organization_id=org_id,
                    member_name=skipped["member_name"],
                    program_id=skipped["program_id"],
                    program_name=skipped["program_name"],
                    missing_names=skipped["missing_prerequisites"],
                )

            result["_notify_enrollment_skipped"] = notify_enrollment_skipped
        # The same: the member is told once they exist.
        if starts_not_cleared:

            async def tell_not_cleared() -> None:
                await tell_new_member(self.db, org_id, user_id)

            result["_tell_not_cleared"] = tell_not_cleared
        # A directory account cannot be created before the commit either, so
        # its credentials travel with the welcome email or go out on their own.
        if send_welcome_email:
            result["_send_welcome_email"] = send_welcome
        elif directory_provision_id is not None:
            result["_provision_directory_account"] = (
                provision_directory_account_without_welcome
            )
        return result

    async def _auto_enroll_probationary(
        self,
        user_id: str,
        organization_id: str,
        enrolled_by: Optional[str],
    ) -> Optional[Dict[str, Any]]:
        """
        Auto-enroll a newly converted member into the organization's
        default probationary training program if one exists.

        The org setting `auto_enroll_program_id` in `settings.training` points
        to the default probationary training program. If not set, looks for a
        program with "probationary" in the name.
        """
        try:
            from app.models.training import TrainingProgram
            from app.models.user import Organization

            # Check org settings for auto-enroll program
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return None

            training_settings = (org.settings or {}).get("training", {})
            auto_program_id = training_settings.get("auto_enroll_program_id")

            if auto_program_id:
                program_result = await self.db.execute(
                    select(TrainingProgram).where(
                        TrainingProgram.id == auto_program_id,
                        TrainingProgram.organization_id == organization_id,
                        # Nobody can finish a pipeline that has been switched
                        # off, and manual enrollment refuses one too.
                        TrainingProgram.active.is_(True),
                    )
                )
                program = program_result.scalar_one_or_none()
            else:
                # Look for a program with "probationary" in the name
                program_result = await self.db.execute(
                    select(TrainingProgram)
                    .where(
                        TrainingProgram.organization_id == organization_id,
                        TrainingProgram.name.ilike(
                            "%probationary%", escape=LIKE_ESCAPE_CHAR
                        ),
                        TrainingProgram.active.is_(True),
                    )
                    .limit(1)
                )
                program = program_result.scalar_one_or_none()

            if not program:
                return None

            # The same prerequisite gate as every manual enrollment path
            # (TrainingProgramService.missing_prerequisites). A member who has
            # not finished a prerequisite is left out of this pipeline only;
            # the conversion goes ahead, and the training officers are emailed
            # once it has committed (``notify_enrollment_skipped`` in
            # _do_transfer) so they can enroll the member by hand later.
            from app.services.training_program_service import (
                TrainingProgramService,
            )

            training = TrainingProgramService(self.db)
            missing = await training.missing_prerequisites(
                program.prerequisite_program_ids, [user_id], organization_id
            )
            if missing:
                missing_names = next(iter(missing.values()))
                member = (
                    await self.db.execute(
                        select(User).where(
                            User.id == user_id,
                            User.organization_id == organization_id,
                        )
                    )
                ).scalar_one_or_none()
                logger.info(
                    f"Auto-enrollment of user {user_id} in '{program.name}' "
                    f"(program_id={program.id}) skipped: prerequisites not "
                    f"completed: {', '.join(missing_names)}"
                )
                return {
                    "program_id": str(program.id),
                    "program_name": program.name,
                    "member_name": (member.display_name if member else None)
                    or "A new member",
                    "missing_prerequisites": list(missing_names),
                }

            # The same rows a manual enrollment writes: progress per
            # requirement, the first phase and the deadlines. A bare
            # enrollment showed no requirements and could never finish a phase.
            enrollment = await training.add_enrollment_rows(
                program, user_id, organization_id, enrolled_by=enrolled_by
            )
            if enrollment is None:
                return None  # Already enrolled

            logger.info(
                f"Auto-enrolled user {user_id} in probationary program "
                f"'{program.name}' (program_id={program.id})"
            )

            return {
                "enrollment_id": str(enrollment.id),
                "program_id": str(program.id),
                "program_name": program.name,
            }

        except ValueError as e:
            logger.warning(f"Auto-enrollment skipped for user {user_id}: {e}")
            return None
        except Exception as e:
            logger.opt(exception=True).error(
                f"Auto-enrollment failed for user {user_id}: {e}",
            )
            raise

    @staticmethod
    def _is_email_step(step: MembershipPipelineStep) -> bool:
        """Return True if the step should trigger an automated email.

        Matches both the modern ``automated_email`` step type and the
        legacy pattern of ``action`` + ``action_type='send_email'`` — which is
        what :func:`effective_step_type` resolves, so the legacy mapping is
        written once rather than once per caller that needs it.
        """
        return effective_step_type(step) == PipelineStepType.AUTOMATED_EMAIL

    async def _fetch_meeting_details(
        self,
        organization_id: str,
        event_type: Optional[str] = None,
        event_id: Optional[str] = None,
        html: bool = True,
        organization: Optional[Organization] = None,
    ) -> List[str]:
        """Fetch upcoming event details for the meeting section of a stage email.

        Returns a list of formatted detail strings (HTML-escaped if *html* is True).
        If no qualifying event is found, returns an empty list.

        The stage editor saves the event that was next *when the stage was
        configured* as ``event_id``. That event is used while it is still
        upcoming; once it has started, been cancelled or deleted, the next
        upcoming event of ``event_type`` stands in. Without the fallback a
        stage configured before one meeting silently dropped the section for
        every applicant who arrived after it.
        """
        import html as _html

        from app.models.event import Event

        def _upcoming():
            return (
                select(Event)
                .options(selectinload(Event.location_obj))
                .where(
                    Event.organization_id == str(organization_id),
                    Event.start_datetime >= datetime.now(timezone.utc),
                    Event.is_cancelled.is_(False),
                    or_(Event.is_draft.is_(None), Event.is_draft.is_(False)),
                    public_event_clause(),
                )
            )

        try:
            event = None
            if event_id:
                result = await self.db.execute(
                    _upcoming().where(Event.id == str(event_id))
                )
                event = result.scalar_one_or_none()
            if event is None and event_type:
                if event_id:
                    logger.info(
                        "Saved meeting event {} for org {} is no longer upcoming;"
                        " using the next {} event",
                        event_id,
                        organization_id,
                        event_type,
                    )
                result = await self.db.execute(
                    _upcoming()
                    .where(Event.event_type == event_type)
                    .order_by(Event.start_datetime)
                    .limit(1)
                )
                event = result.scalar_one_or_none()
            if not event:
                return []

            title = event.title or ""
            start = event.start_datetime
            loc = self._format_event_location(event, organization_id)

            parts: List[str] = []
            if title:
                parts.append(_html.escape(title) if html else title)
            if start:
                fmt = format_in_org_timezone(
                    start, organization, "%A, %B %d, %Y at %I:%M %p"
                )
                parts.append(_html.escape(fmt) if html else fmt)
            if loc:
                parts.append(_html.escape(loc) if html else loc)
            return parts
        except Exception as e:
            logger.warning("Failed to fetch meeting event details: {}", e)
            return []

    @staticmethod
    def _format_event_location(event: Any, organization_id: str) -> str:
        """One line naming where an event is: the named location, else free text.

        Events created against the locations directory carry ``location_id``
        and leave the free-text ``location`` empty, so reading only the latter
        left the meeting's place out of every email. A location belonging to
        another organization is never printed, however the event came to
        reference it.
        """
        name, address = MembershipPipelineService._event_location_parts(
            event, organization_id
        )
        return " — ".join(filter(None, [name, address]))

    @staticmethod
    def _event_location_parts(event: Any, organization_id: str) -> Tuple[str, str]:
        """``(name, street address)`` for an event's place, either may be empty.

        The named location wins; the free-text ``location`` stands in as the
        name when there is none. A location belonging to another organization
        is never returned, however the event came to reference it.
        """
        location = getattr(event, "location_obj", None)
        if location is not None and str(location.organization_id) == str(
            organization_id
        ):
            city_state = ", ".join(filter(None, [location.city, location.state]))
            if city_state and location.zip:
                city_state += f" {location.zip}"
            address = ", ".join(filter(None, [location.address, city_state]))
            return location.name or "", address
        return getattr(event, "location", None) or "", ""

    async def _resolve_stage_template(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
    ) -> Optional[EmailTemplate]:
        """The custom template linked to an email stage, if it can be sent.

        ``None`` when the stage links none, and also when the link can no
        longer be honoured — the template was switched off, deleted (the FK
        is SET NULL, but a row written before that can still dangle) or is
        not a custom one. Those cases fall back to the stage's own sections,
        so the applicant still hears from the department, and the fallback
        is recorded on the prospect so a coordinator can see why the email
        did not look like the template.
        """
        if not step.email_template_id:
            return None
        result = await self.db.execute(
            select(EmailTemplate).where(
                EmailTemplate.id == str(step.email_template_id),
                EmailTemplate.organization_id == prospect.organization_id,
            )
        )
        template = result.scalar_one_or_none()
        if template is None:
            reason = "missing"
        elif template.template_type != EmailTemplateType.CUSTOM:
            reason = "not_custom"
        elif not template.is_active:
            reason = "inactive"
        else:
            return template
        logger.warning(
            "Stage {} linked email template {} is {}; sending the stage's"
            " own sections to prospect {}",
            step.id,
            step.email_template_id,
            reason,
            prospect.id,
        )
        await self._log_activity(
            prospect_id=prospect.id,
            action="stage_email_template_unavailable",
            details={
                "step_id": str(step.id),
                "step_name": step.name,
                "email_template_id": str(step.email_template_id),
                "reason": reason,
            },
        )
        return None

    async def _send_stage_email(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
    ) -> bool:
        """Send the automated email configured on a pipeline stage.

        With a usable linked template, the template is the email and the
        stage's enabled sections follow its body. Without one, the sections
        are the email, as they always were.
        """
        try:
            import html as _html

            from app.services.email_service import EmailService, wrap_email_body
            from app.services.email_template_service import EmailTemplateService
            from app.services.email_theme import ACCENT_BLUE, action

            config: Dict[str, Any] = step.config or {}
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == prospect.organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                logger.error("Cannot send stage email: organization not found")
                return False

            first_name = _html.escape(prospect.first_name or "")

            status_url = ""
            if prospect.status_token and public_status_enabled_for(prospect):
                from app.core.config import settings as app_settings

                frontend_url = getattr(app_settings, "FRONTEND_URL", "") or ""
                status_url = (
                    f"{frontend_url}/application-status/{prospect.status_token}"
                )
                # The link lapses after _STATUS_TOKEN_TTL_DAYS without a view;
                # one being emailed now must open, as the status-page stage
                # already ensures (MP2-17).
                if config.get("include_status_tracker"):
                    prospect.status_token_created_at = datetime.now(timezone.utc)

            # Resolved once so the HTML and plain-text bodies cannot name
            # different events.
            meeting_lines: List[str] = []
            if config.get("include_next_meeting"):
                event_type_filter = config.get("next_meeting_event_type")
                event_id = config.get("next_meeting_event_id")
                if event_type_filter or event_id:
                    meeting_lines = await self._fetch_meeting_details(
                        prospect.organization_id,
                        event_type=event_type_filter,
                        event_id=event_id,
                        html=False,
                        organization=org,
                    )
                    if not meeting_lines:
                        logger.warning(
                            "Stage {} email for prospect {} found no upcoming"
                            " {} event for its Next Meeting section",
                            step.id,
                            prospect.id,
                            event_type_filter or "linked",
                        )
                        await self._log_activity(
                            prospect_id=prospect.id,
                            action="stage_email_meeting_missing",
                            details={
                                "step_id": str(step.id),
                                "step_name": step.name,
                                "event_type": event_type_filter,
                            },
                        )
                if config.get("next_meeting_details"):
                    meeting_lines.append(config["next_meeting_details"])

            custom_by_id: Dict[str, Dict[str, Any]] = {
                s["id"]: s for s in config.get("custom_sections", []) if s.get("id")
            }
            # Default section order for backward compatibility
            section_order = config.get("section_order") or (
                ["welcome", "faq_link", "next_meeting", "status_tracker"]
                + list(custom_by_id.keys())
            )

            # Each enabled section as an (html, text) pair, in section_order.
            sections: List[Tuple[str, str]] = []
            for sid in section_order:
                if sid == "welcome":
                    message = config.get("welcome_message")
                    if config.get("include_welcome") and message:
                        sections.append((f"<p>{_html.escape(message)}</p>", message))
                elif sid == "faq_link":
                    faq_url = config.get("faq_url")
                    if config.get("include_faq_link") and faq_url:
                        sections.append(
                            (
                                action(_html.escape(faq_url), "View Membership FAQ"),
                                f"View Membership FAQ: {faq_url}",
                            )
                        )
                elif sid == "next_meeting":
                    if meeting_lines:
                        sections.append(
                            (
                                '<div class="details">'
                                "<strong>Next Meeting</strong><br>"
                                + "<br>".join(
                                    _html.escape(line) for line in meeting_lines
                                )
                                + "</div>",
                                "Next Meeting:\n" + "\n".join(meeting_lines),
                            )
                        )
                elif sid == "status_tracker":
                    if config.get("include_status_tracker") and status_url:
                        sections.append(
                            (
                                action(
                                    _html.escape(status_url), "Track Your Application"
                                ),
                                f"Track your application: {status_url}",
                            )
                        )
                else:
                    custom = custom_by_id.get(sid)
                    title = (custom or {}).get("title", "")
                    content = (custom or {}).get("content", "")
                    if title or content:
                        heading = (
                            f"<strong>{_html.escape(title)}</strong><br>"
                            if title
                            else ""
                        )
                        sections.append(
                            (
                                f'<div class="details">{heading}'
                                f"{_html.escape(content)}</div>",
                                f"{title}\n{content}" if title else content,
                            )
                        )

            template = await self._resolve_stage_template(prospect, step)
            text_body: Optional[str]
            if template is not None:
                context = {
                    "first_name": prospect.first_name or "",
                    "last_name": prospect.last_name or "",
                    "prospect_name": _applicant_name(prospect),
                    "stage_name": step.name or "",
                    "status_url": status_url,
                }
                subject, html_body, text_body = EmailTemplateService.render_static(
                    template,
                    context,
                    organization=org,
                    appendix_html="\n".join(h for h, _ in sections) or None,
                    appendix_text="\n\n".join(t for _, t in sections) or None,
                )
            else:
                subject = (
                    str(config.get("email_subject") or "").strip()
                    or "Update on Your Membership Application"
                ).replace("{{organization_name}}", org.name or "The Logbook")
                body_html = (
                    "\n".join(h for h, _ in sections)
                    or "<p>Your membership application has been updated.</p>"
                )
                html_body = wrap_email_body(
                    org,
                    subject,
                    f"<p>Hi {first_name},</p>{body_html}",
                    footer_text=(
                        f"This email was sent by {org.name or 'The Logbook'}."
                    ),
                    header_color=ACCENT_BLUE,
                    chip=_APPLICATION_UPDATE_CHIP,
                )
                text_body = "\n\n".join(
                    [f"Hi {prospect.first_name},"]
                    + [t for _, t in sections]
                    + [f"This email was sent by {org.name or 'The Logbook'}."]
                )

            email_svc = EmailService(org)
            success, _ = await email_svc.send_email(
                to_emails=[prospect.email],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
                template_type="pipeline_stage",
            )
            if success:
                logger.info(
                    "Stage email sent to prospect {} for step {}", prospect.id, step.id
                )
            return success > 0
        except Exception as e:
            logger.error(
                "Failed to send stage email to prospect {}: {}", prospect.id, e
            )
            return False

    async def _send_step_completion_notification(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
    ) -> bool:
        """Send a notification email when a pipeline step is completed."""
        try:
            from app.services.email_service import EmailService

            org_result = await self.db.execute(
                select(Organization).where(Organization.id == prospect.organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return False

            sent = await EmailService(org).send_application_step_completed_email(
                to_email=prospect.email,
                first_name=prospect.first_name or "",
                applicant_name=_applicant_name(prospect),
                step_name=step.name or "",
                db=self.db,
                organization_id=str(org.id),
            )
            if sent:
                logger.info(
                    "Step-completion notification sent to prospect {} for step {}",
                    prospect.id,
                    step.id,
                )
            return sent
        except Exception as e:
            logger.error(
                "Failed to send step-completion notification to prospect {}: {}",
                prospect.id,
                e,
            )
            return False

    async def _apply_status_page_stage(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
    ) -> bool:
        """Act on an Enable Status Page stage the applicant has just reached.

        Access needs no write here: ``public_status_enabled_for`` reads the
        stage from the applicant's position. What an enabling stage must do is
        deliver the link. Returns True when nothing is left to do at the
        stage — a disabling stage, or an enabling one whose email went out —
        and False when the link could not be sent, which leaves the stage open
        so a coordinator sees the applicant never received it.
        """
        if not status_page_stage_enables(step):
            return True
        if not prospect.status_token or not prospect.email:
            return False

        # The link lapses after _STATUS_TOKEN_TTL_DAYS without a view, and an
        # applicant can reach this stage long after applying; the link being
        # sent now must open.
        prospect.status_token_created_at = datetime.now(timezone.utc)
        return await self._send_status_page_link_email(prospect, step)

    async def _send_status_page_link_email(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
    ) -> bool:
        """Email the applicant the link to their public status page."""
        try:
            from app.core.config import settings as app_settings
            from app.services.email_service import EmailService

            org_result = await self.db.execute(
                select(Organization).where(Organization.id == prospect.organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                logger.error("Cannot send status page link: organization not found")
                return False

            frontend_url = getattr(app_settings, "FRONTEND_URL", "") or ""
            sent = await EmailService(org).send_application_status_link_email(
                to_email=prospect.email,
                first_name=prospect.first_name or "",
                applicant_name=_applicant_name(prospect),
                status_url=(
                    f"{frontend_url}/application-status/{prospect.status_token}"
                ),
                custom_message=(step.config or {}).get("custom_message") or "",
                db=self.db,
                organization_id=str(org.id),
            )
            if sent:
                logger.info(
                    "Status page link sent to prospect {} for step {}",
                    prospect.id,
                    step.id,
                )
            return sent
        except Exception as e:
            logger.error(
                "Failed to send status page link to prospect {}: {}", prospect.id, e
            )
            return False

    async def _send_transfer_welcome_email(
        self,
        prospect: ProspectiveMember,
        user_id: str,
        username: str,
        organization_id: str,
        recipient_email: Optional[str] = None,
        directory_account: Optional[Tuple[DirectoryProviderInfo, str, str]] = None,
    ) -> bool:
        """Send a transferred member their username and a set-password link.

        Called only once the member is committed. The link's token is committed
        before the email goes out, so the link works when it arrives.

        ``directory_account`` is ``(provider, address, temporary password)``
        for a directory account created for the member, added as its own card.
        """
        from app.services.email_service import EmailService, describe_send_failure
        from app.services.oauth_service import sign_in_button_for

        try:
            from app.core.config import settings

            org_result = await self.db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return False

            org_name = org.name or "The Logbook"
            login_url = (
                f"{settings.FRONTEND_URL}/login"
                if hasattr(settings, "FRONTEND_URL") and settings.FRONTEND_URL
                else "/login"
            )

            to_email = recipient_email or prospect.email
            from app.services.auth_service import (
                AuthService,
                provider_sign_in_block_html,
                provider_sign_in_block_text,
                set_password_block_html,
                set_password_block_text,
            )

            token = await AuthService(self.db).create_set_password_token(
                user_id, organization_id
            )
            if token is None:
                return False
            # The account's own address: the one a provider will present, which
            # is not always the one this email goes to.
            member_email = str(
                (
                    await self.db.execute(
                        select(User.email).where(
                            User.id == user_id, User.organization_id == organization_id
                        )
                    )
                ).scalar_one()
            )
            await self.db.commit()
            # A fragment, as in the reset email: never sent to a server or
            # written to an access log.
            link = f"{settings.FRONTEND_URL}/reset-password#token={token}"
            appended_html = set_password_block_html(link)
            appended_text = set_password_block_text(link)
            button = sign_in_button_for(org, member_email)
            if button:
                appended_html = (
                    provider_sign_in_block_html(button, member_email) + appended_html
                )
                appended_text = (
                    provider_sign_in_block_text(button, member_email) + appended_text
                )
            if directory_account is not None:
                from app.services.directory_account_service import (
                    credentials_html,
                    credentials_text,
                )

                appended_html += credentials_html(*directory_account)
                appended_text += credentials_text(*directory_account)
            email_svc = EmailService(org)
            sent = await email_svc.send_welcome_email(
                to_email=to_email,
                first_name=prospect.first_name,
                last_name=prospect.last_name,
                username=username,
                temp_password="Choose your own with the link below",
                organization_name=org_name,
                login_url=login_url,
                # Without the session the department's own Welcome template
                # (its wording and attachments) was never loaded, and every
                # converted applicant got the built-in default.
                db=self.db,
                organization_id=organization_id,
                appended_html=appended_html,
                appended_text=appended_text,
            )
            return bool(sent)
        except Exception as e:
            logger.error(
                "Failed to send welcome email to prospect {}: {}",
                prospect.id,
                describe_send_failure(e),
            )
            return False

    @staticmethod
    def _sanitize_name_for_identifier(name: str) -> str:
        """See :func:`department_email.sanitize_name_for_identifier`."""
        from app.services.department_email import sanitize_name_for_identifier

        return sanitize_name_for_identifier(name)

    async def _generate_unique_username(
        self, first_name: str, last_name: str, organization_id: str
    ) -> str:
        """Generate a username guaranteed unique within the organization.

        Starts with 'flastname' (e.g. 'jsmith'), then tries 'jsmith1',
        'jsmith2', etc. until an unused name is found.
        """
        first = self._sanitize_name_for_identifier(first_name)
        last = self._sanitize_name_for_identifier(last_name)
        if not first or not last:
            raise ValueError(
                "First name and last name are required for username generation"
            )
        base = f"{first[0]}{last}"
        candidate = base

        # Deactivated members count: their usernames stay in the org-scoped
        # unique index, so generating one of them fails the insert.
        max_attempts = 1000
        suffix = 0
        for _ in range(max_attempts):
            result = await self.db.execute(
                select(func.count())
                .select_from(User)
                .where(
                    User.organization_id == organization_id,
                    User.username == candidate,
                )
            )
            if (result.scalar() or 0) == 0:
                return candidate
            suffix += 1
            candidate = f"{base}{suffix}"

        raise ValueError(
            f"Cannot generate unique username after {max_attempts} attempts "
            f"(base='{base}')"
        )

    async def _generate_department_email(
        self,
        first_name: str,
        last_name: str,
        organization_id: str,
    ) -> Optional[str]:
        """Generate a unique department email based on org settings.

        Returns None when the feature is disabled or no domain is configured,
        letting callers fall back to the prospect's personal email.
        """
        from app.services.department_email import generate_department_email

        return await generate_department_email(
            self.db, organization_id, first_name, last_name
        )

    # =========================================================================
    # Kanban Board
    # =========================================================================

    async def get_kanban_board(
        self,
        pipeline_id: str,
        organization_id: str,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
        only_prospect_ids: Optional[Iterable[str]] = None,
    ) -> Optional[Dict[str, Any]]:
        """Get the kanban board view for a pipeline.

        Card loading is capped at :data:`MAX_KANBAN_CARDS`; the per-column
        ``count`` values come from a separate aggregate, so a truncated board
        still reports the true size of every column rather than quietly
        under-reporting it. ``truncated`` says whether any card was withheld.
        """
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if not pipeline:
            return None

        scope = and_(
            ProspectiveMember.organization_id == organization_id,
            ProspectiveMember.pipeline_id == pipeline_id,
            ProspectiveMember.status == ProspectStatus.ACTIVE,
        )

        # True per-column totals, independent of how many cards are loaded.
        count_query = self._apply_prospect_exclusions(
            select(
                ProspectiveMember.current_step_id,
                func.count(ProspectiveMember.id),
            ).where(scope),
            exclude_prospect_ids,
            only_prospect_ids,
        ).group_by(ProspectiveMember.current_step_id)
        count_rows = (await self.db.execute(count_query)).all()
        counts = {
            (str(step_id) if step_id else None): (count or 0)
            for step_id, count in count_rows
        }
        total_prospects = sum(counts.values())

        query = (
            select(ProspectiveMember)
            .where(scope)
            # Same eager loads as the prospect list: the card projection reads
            # pipeline name and step progress, and a lazy load out of the async
            # response path raises MissingGreenlet rather than just being slow.
            .options(
                selectinload(ProspectiveMember.current_step),
                selectinload(ProspectiveMember.pipeline),
                selectinload(ProspectiveMember.step_progress),
                # _prospect_list_item reads the target role's name, and both
                # the list and the kanban board go through it -- a lazy load
                # out of the async response path raises MissingGreenlet.
                selectinload(ProspectiveMember.target_role),
            )
            .order_by(ProspectiveMember.created_at)
            .limit(self.MAX_KANBAN_CARDS)
        )
        query = self._apply_prospect_exclusions(
            query, exclude_prospect_ids, only_prospect_ids
        )
        result = await self.db.execute(query)
        prospects = list(result.scalars().all())

        # Group prospects by current step
        columns = []
        for step in sorted(pipeline.steps, key=lambda s: s.sort_order):
            step_prospects = [
                p for p in prospects if str(p.current_step_id) == str(step.id)
            ]
            columns.append(
                {
                    "step": step,
                    "prospects": step_prospects,
                    "count": counts.get(str(step.id), 0),
                }
            )

        # Add column for prospects with no current step
        unassigned = [p for p in prospects if not p.current_step_id]
        unassigned_count = counts.get(None, 0)
        if unassigned or unassigned_count:
            columns.insert(
                0,
                {
                    "step": None,
                    "prospects": unassigned,
                    "count": unassigned_count,
                },
            )

        return {
            "pipeline": pipeline,
            "columns": columns,
            "total_prospects": total_prospects,
            "returned_prospects": len(prospects),
            "truncated": total_prospects > len(prospects),
        }

    # =========================================================================
    # Activity Log
    # =========================================================================

    async def get_activity_log(
        self, prospect_id: str, organization_id: str, limit: int = 50
    ) -> List[ProspectActivityLog]:
        """Get activity log for a prospect"""
        # Verify the prospect belongs to the organization
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return []

        query = (
            select(ProspectActivityLog)
            .where(ProspectActivityLog.prospect_id == prospect_id)
            .options(selectinload(ProspectActivityLog.performer))
            .order_by(ProspectActivityLog.created_at.desc())
            .limit(limit)
        )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _log_activity(
        self,
        prospect_id: str,
        action: str,
        details: Optional[Dict[str, Any]] = None,
        performed_by: Optional[str] = None,
    ):
        """Log an activity for a prospect"""
        log = ProspectActivityLog(
            id=generate_uuid(),
            prospect_id=prospect_id,
            action=action,
            details=details,
            performed_by=performed_by,
        )
        self.db.add(log)

    async def _try_auto_advance_step(
        self,
        prospect_id: str,
        organization_id: str,
        step_id: str,
        completed_by: Optional[str],
        trigger: str,
        for_step_types: AbstractSet[PipelineStepType],
        action_result: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """
        Attempt to auto-advance a prospect past the given step.

        Checks whether the step has ``auto_advance`` enabled in its config
        and whether the prospect is currently on that step.  If both
        conditions are met, calls ``complete_step`` which will validate
        step-specific requirements before advancing.

        ``for_step_types`` names the stage types this trigger is evidence for,
        and is not optional. Without it this helper was type-blind — it asked
        only "is auto_advance set, and is this the current stage?" — so a
        document upload or a recorded interview completed a *meeting* stage
        whose checkbox reads "auto-advance when attendance is recorded". The
        frontend feeds it directly: uploads send the applicant's current stage
        id whatever that stage is, and an interview with no stage id defaults
        to the current one. A trigger now advances only the kind of stage it
        actually says something about.

        Returns True if auto-advance succeeded, False otherwise.
        """
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect or not prospect.pipeline:
            return False

        # A hold, a rejection or a withdrawal is a stop the coordinator set;
        # an event arriving from another module must not step over it. Checked
        # here as well as in complete_step so a paused applicant is a quiet
        # "nothing to do" for an event-driven caller rather than a raised
        # error inside somebody else's screening or attendance write.
        if prospect.status != _MOVABLE_STATUS:
            return False

        step = next(
            (s for s in prospect.pipeline.steps if str(s.id) == str(step_id)),
            None,
        )
        if (
            not step
            or effective_step_type(step) not in for_step_types
            or not (step.config or {}).get("auto_advance")
            or str(prospect.current_step_id) != str(step_id)
        ):
            return False

        try:
            result = {"auto_advanced": True, "trigger": trigger}
            if action_result:
                result.update(action_result)
            await self.complete_step(
                prospect_id=prospect_id,
                organization_id=organization_id,
                step_id=step_id,
                completed_by=completed_by,
                notes=f"Auto-advanced on {trigger}",
                action_result=result,
                automated=True,
            )
            logger.info(
                f"Auto-advanced prospect {prospect_id} "
                f"past step '{step.name}' on {trigger}"
            )
            return True
        except ValueError as e:
            # The stage gate is not satisfied yet — two of three screenings
            # passed, one of two interviews recorded. For an event-driven
            # advance that is the ordinary case, not a fault: the stage stays
            # put and the next event re-tries. Logging it at ERROR buried the
            # real failures below in routine noise.
            logger.debug(
                f"Auto-advance for prospect {prospect_id} on {trigger} "
                f"deferred; stage requirements not met yet: {e}"
            )
            return False
        except Exception as e:
            logger.error(
                f"Failed to auto-advance prospect " f"{prospect_id} on {trigger}: {e}"
            )
            return False

    async def try_auto_advance_step(
        self,
        prospect_id: str,
        organization_id: str,
        step_id: str,
        *,
        step_type: PipelineStepType,
        trigger: str,
        completed_by: Optional[str] = None,
        action_result: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """Auto-advance past one named stage of ``step_type``.

        For evidence that names its stage — a follow-up form belongs to the
        stage that sent it — where :meth:`try_auto_advance_current_step` would
        have to guess it from the current one. The same gates apply: the
        stage's ``auto_advance`` box, the applicant being on that stage, and
        the stage's own completion check.
        """
        return await self._try_auto_advance_step(
            prospect_id=prospect_id,
            organization_id=organization_id,
            step_id=step_id,
            completed_by=completed_by,
            trigger=trigger,
            for_step_types={step_type},
            action_result=action_result,
        )

    async def try_auto_advance_current_step(
        self,
        prospect_id: str,
        organization_id: str,
        *,
        step_type: PipelineStepType,
        trigger: str,
        completed_by: Optional[str] = None,
        action_result: Optional[Dict[str, Any]] = None,
        config_matches: Optional[Callable[[Dict[str, Any]], bool]] = None,
    ) -> bool:
        """Auto-advance a prospect whose current stage is of ``step_type``.

        Completion evidence often arrives from another module — a medical
        screening result, an attendance record — which knows the event that
        happened but not which pipeline stage, if any, is waiting on it. Resolve
        the prospect's current stage here, require it to be a type this event
        can satisfy, and let :meth:`_try_auto_advance_step` apply the
        ``auto_advance`` opt-in and the stage's own completion gate.

        ``config_matches`` narrows further on the stage config, so an attendance
        record only advances a meeting stage pointed at *that* event.

        Returns True only if the prospect actually advanced.
        """
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect or not prospect.pipeline or not prospect.current_step_id:
            return False

        step = next(
            (
                s
                for s in prospect.pipeline.steps
                if str(s.id) == str(prospect.current_step_id)
            ),
            None,
        )
        if step is None or effective_step_type(step) != step_type:
            return False
        if config_matches and not config_matches(step.config or {}):
            return False

        return await self._try_auto_advance_step(
            prospect_id=prospect_id,
            organization_id=organization_id,
            step_id=str(step.id),
            completed_by=completed_by,
            trigger=trigger,
            for_step_types={step_type},
            action_result=action_result,
        )

    # =========================================================================
    # Helpers
    # =========================================================================

    async def _get_default_pipeline(
        self, organization_id: str
    ) -> Optional[MembershipPipeline]:
        """The pipeline an applicant with no explicit pipeline is placed on.

        The organization's default pipeline; failing that, its first active,
        non-template pipeline by creation time. Without the fallback a
        department whose only pipeline was never marked default collected
        guest sign-ins on no board at all (W23-1, owner decision). The
        stranded rows were placed by migration e1a5bfe7a2ed, which inlines
        this same rule.
        """
        query = (
            select(MembershipPipeline)
            .where(
                and_(
                    MembershipPipeline.organization_id == organization_id,
                    MembershipPipeline.is_default.is_(True),
                )
            )
            .order_by(MembershipPipeline.created_at, MembershipPipeline.id)
            .options(selectinload(MembershipPipeline.steps))
        )
        result = await self.db.execute(query)
        default: Optional[MembershipPipeline] = result.scalars().first()
        if default is not None:
            return default
        fallback = await self.db.execute(
            select(MembershipPipeline)
            .where(
                MembershipPipeline.organization_id == organization_id,
                MembershipPipeline.is_active.is_(True),
                or_(
                    MembershipPipeline.is_template.is_(False),
                    MembershipPipeline.is_template.is_(None),
                ),
            )
            .order_by(MembershipPipeline.created_at, MembershipPipeline.id)
            .limit(1)
            .options(selectinload(MembershipPipeline.steps))
        )
        first_active: Optional[MembershipPipeline] = fallback.scalars().first()
        return first_active

    async def _get_first_step_id(self, pipeline_id: str) -> Optional[str]:
        """Get the first step ID for a pipeline"""
        query = (
            select(MembershipPipelineStep)
            .where(MembershipPipelineStep.pipeline_id == pipeline_id)
            .order_by(MembershipPipelineStep.sort_order)
            .limit(1)
        )
        result = await self.db.execute(query)
        step = result.scalars().first()
        return step.id if step else None

    def _mark_stage_entered(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        progress: Optional[ProspectStepProgress],
    ) -> None:
        """Record that ``prospect`` has just moved onto ``step``.

        Every move to another stage goes through here, so the stage they
        land on always reads as in progress, with no completion left over from
        an earlier visit, and is dated from this arrival.

        ``progress`` is the existing row for the stage, if there is one. It is
        the caller's to look up: ``delete_step`` moves many applicants at once
        and does not have their ``step_progress`` loaded.
        """
        if progress is None:
            progress = ProspectStepProgress(
                id=generate_uuid(), prospect_id=prospect.id, step_id=step.id
            )
            self.db.add(progress)
        progress.status = StepProgressStatus.IN_PROGRESS
        progress.completed_at = None
        progress.completed_by = None
        progress.entered_at = _stage_entry_time()

    async def _initialize_step_progress(
        self, prospect_id: str, pipeline_id: str, first_step_id: Optional[str]
    ):
        """Create step progress records for all steps in a pipeline"""
        query = (
            select(MembershipPipelineStep)
            .where(MembershipPipelineStep.pipeline_id == pipeline_id)
            .order_by(MembershipPipelineStep.sort_order)
        )
        result = await self.db.execute(query)
        steps = result.scalars().all()

        for step in steps:
            is_first = str(step.id) == str(first_step_id)
            progress = ProspectStepProgress(
                id=generate_uuid(),
                prospect_id=prospect_id,
                step_id=step.id,
                status=(
                    StepProgressStatus.IN_PROGRESS
                    if is_first
                    else StepProgressStatus.PENDING
                ),
                entered_at=_stage_entry_time() if is_first else None,
            )
            self.db.add(progress)

    # =========================================================================
    # Duplicate Detection
    # =========================================================================

    async def find_existing_applicant(
        self, organization_id: str, email: str
    ) -> Optional[Dict[str, Any]]:
        """Summarize the active applicant holding ``email``, if any.

        The staff form's pre-check. "Active" is the same status set
        :meth:`create_prospect` treats as a duplicate (and the
        ``uq_prospect_org_active_email`` index enforces), so the warning and
        the refusal can never disagree about who blocks an email.
        """
        normalized = email.strip().lower()
        if not normalized:
            return None
        existing = await self._find_active_prospect_by_email(
            organization_id, normalized
        )
        return describe_existing_applicant(existing) if existing else None

    async def find_active_prospect_by_email(
        self, organization_id: str, email: str
    ) -> Optional[ProspectiveMember]:
        """Public wrapper over :meth:`_find_active_prospect_by_email`.

        Callers that create prospects from a non-application context — a guest
        signing in at a room kiosk, say — need to know whether one already
        exists *before* calling :meth:`create_prospect`, whose duplicate path
        emails the applicant a "we already have your application" notice. That
        notice is right for a re-submitted application and wrong for someone
        who merely walked into a second interest meeting.
        """
        return await self._find_active_prospect_by_email(organization_id, email)

    async def _assert_email_not_in_use(
        self, prospect: ProspectiveMember, email: Optional[str]
    ) -> None:
        """Refuse to make ``prospect`` a second active applicant with ``email``.

        The unique index refuses it too, but only as a database error at the
        commit, which reaches the coordinator as "an unexpected error".
        """
        if not email:
            return
        holder = await self._find_active_prospect_by_email(
            str(prospect.organization_id), email, current_read=True
        )
        if holder is None or str(holder.id) == str(prospect.id):
            return
        summary = describe_existing_applicant(holder)
        where = (
            f" in the {summary['pipeline_name']} pipeline"
            if summary["pipeline_name"]
            else ""
        )
        raise ApplicantEmailInUseError(
            f"{summary['name']} is already an active applicant{where} with this "
            "email, and two active applications can't share one."
        )

    async def _find_active_prospect_by_email(
        self,
        organization_id: str,
        email: str,
        *,
        current_read: bool = False,
        held_for_pause: bool = False,
    ) -> Optional[ProspectiveMember]:
        """Return an existing active/pending prospect with the given email.

        ``held_for_pause`` looks instead for an application a recruitment
        pause is holding, which is on hold and so invisible to the active
        lookup.

        Eager-loads the same relationships :meth:`get_prospect` does, because
        ``create_prospect`` returns this instance straight to the client when it
        detects a duplicate. ``ProspectResponse`` reads ``current_step`` and
        ``step_progress``, and resolving those lazily from the async response
        path raises ``MissingGreenlet`` rather than merely being slow — so
        without this the duplicate path answered **500** instead of returning
        the existing applicant, which is the whole point of detecting one.
        """
        query = (
            select(ProspectiveMember)
            .where(
                and_(
                    ProspectiveMember.organization_id == organization_id,
                    ProspectiveMember.email_hash.in_(email_fingerprints(email)),
                    (
                        and_(
                            ProspectiveMember.status == ProspectStatus.ON_HOLD,
                            ProspectiveMember.recruitment_hold.is_not(None),
                        )
                        if held_for_pause
                        else ProspectiveMember.status.in_(
                            [
                                ProspectStatus.ACTIVE,
                            ]
                        )
                    ),
                )
            )
            .options(
                selectinload(ProspectiveMember.current_step),
                selectinload(ProspectiveMember.pipeline).selectinload(
                    MembershipPipeline.steps
                ),
                selectinload(ProspectiveMember.step_progress).selectinload(
                    ProspectStepProgress.step
                ),
            )
            .order_by(ProspectiveMember.created_at)
            .limit(1)
        )
        if current_read:
            # MySQL locking reads use the latest committed state rather than
            # the REPEATABLE READ snapshot established by the preflight query.
            query = query.with_for_update()
        result = await self.db.execute(query)
        return result.scalars().first()

    # =========================================================================
    # Recruitment pause: the per-applicant half. The pipeline-level half
    # (pausing, re-opening, the emails) is RecruitmentPauseService.
    # =========================================================================

    async def paused_pipeline(
        self, pipeline_id: str, organization_id: str, *, lock: bool = False
    ) -> Optional[MembershipPipeline]:
        """The pipeline, if it is in the caller's organization and paused.

        ``lock`` makes it a shared locking read, for a caller that acts on
        the answer: an application must see a pause committed after its
        transaction's first read, which a plain SELECT under REPEATABLE READ
        does not (pitfall #27). Shared, so applications do not queue behind
        one another; a pause's exclusive lock waits for them, and they for it.
        """
        query = select(MembershipPipeline).where(
            MembershipPipeline.id == pipeline_id,
            MembershipPipeline.organization_id == organization_id,
            MembershipPipeline.recruitment_paused.is_(True),
        )
        if lock:
            query = query.with_for_update(read=True)
        result = await self.db.execute(query)
        return result.scalars().first()

    async def pipeline_for_new_application(
        self, organization_id: str
    ) -> Optional[MembershipPipeline]:
        """The pipeline an application that names none would join."""
        return await self._get_default_pipeline(organization_id)

    async def freeze_for_recruitment_pause(
        self, pipeline_id: str, organization_id: str, paused_by: Optional[str]
    ) -> int:
        """Put the pipeline's active applicants on hold for a pause.

        Staged in the caller's transaction, so the pause and its freeze commit
        together. Returns how many were frozen.
        """
        result = await self.db.execute(
            select(ProspectiveMember)
            .where(
                ProspectiveMember.pipeline_id == pipeline_id,
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.status == ProspectStatus.ACTIVE,
            )
            .with_for_update()
        )
        prospects = list(result.scalars().all())
        for prospect in prospects:
            # Released by the last re-opening but not started yet: it goes back
            # to being a new application, so the next re-opening starts it.
            not_started = prospect.recruitment_hold == RecruitmentHold.STARTING.value
            await self._apply_status_change(
                prospect,
                ProspectStatus.ON_HOLD,
                paused_by,
                "Recruitment paused",
                bulk=True,
            )
            prospect.recruitment_hold = (
                RecruitmentHold.NEW.value
                if not_started
                else RecruitmentHold.IN_PROGRESS.value
            )
        return len(prospects)

    async def release_recruitment_hold(
        self, prospect_id: str, organization_id: str, released_by: Optional[str]
    ) -> Optional[Tuple[ProspectiveMember, str]]:
        """Reactivate one application a pause was holding, and commit.

        Returns the applicant and the kind of hold it had (a RecruitmentHold
        value), or None when there was nothing to release: the hold was
        already lifted, or an active application now uses the same email, in
        which case this one stays on hold for a coordinator to settle and the
        activity log says why.
        """
        # An officer can pause again while a release is working through the
        # list, and the caller checked the flag only once, before it began.
        # So the pipeline's flag is re-read here as a locking read: a plain
        # SELECT would answer from this transaction's snapshot and could miss
        # the new pause (pitfall #27). The shared lock is taken before the
        # applicant's row lock because pausing locks the pipeline and then
        # the applicants; taking them in the other order could deadlock with
        # a pause that is freezing applicants.
        pipeline_id = (
            await self.db.execute(
                select(ProspectiveMember.pipeline_id).where(
                    ProspectiveMember.id == prospect_id,
                    ProspectiveMember.organization_id == organization_id,
                )
            )
        ).scalar_one_or_none()
        paused = (
            await self.db.execute(
                select(MembershipPipeline.recruitment_paused)
                .where(
                    MembershipPipeline.id == pipeline_id,
                    MembershipPipeline.organization_id == organization_id,
                )
                .with_for_update(read=True)
            )
        ).scalar_one_or_none()
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if (
            prospect is None
            or not prospect.recruitment_hold
            # Already released; only its start is still owed.
            or prospect.recruitment_hold == RecruitmentHold.STARTING.value
            or paused
            # Moved to another pipeline since: that pipeline's release
            # decides, not this one.
            or str(prospect.pipeline_id) != str(pipeline_id)
        ):
            await self.db.commit()
            return None
        hold = prospect.recruitment_hold
        try:
            async with self.db.begin_nested():
                await self._apply_status_change(
                    prospect,
                    ProspectStatus.ACTIVE,
                    released_by,
                    "Recruitment re-opened",
                    bulk=True,
                )
                await self.db.flush()
        except (IntegrityError, ApplicantEmailInUseError):
            # Somebody added this person by hand during the pause.
            prospect = await self.get_prospect(
                prospect_id, organization_id, lock_for_update=True
            )
            if prospect is not None:
                prospect.recruitment_hold = None
                await self._log_activity(
                    prospect_id=prospect_id,
                    action="recruitment_release_skipped",
                    details={"reason": "duplicate_active_application"},
                    performed_by=released_by,
                )
            await self.db.commit()
            return None
        await self.db.commit()
        released = await self.get_prospect(prospect_id, organization_id)
        return (released, hold) if released is not None else None

    async def start_held_application(
        self, prospect_id: str, organization_id: str
    ) -> None:
        """Do the entry work a held application skipped when it arrived.

        A form application stored its answers on the form stage without
        completing it (the applicant was on hold), so that stage is completed
        now, which sends the pipeline's next email. Any other first stage gets
        what :meth:`create_prospect` does on entry.

        The application carries the ``starting`` marker until the commit that
        records this work, so one that fails or is interrupted is found and
        finished by the hourly task. The marker is read under the row lock:
        of two runs that meet on one application, the second finds it cleared
        and does nothing.
        """
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if (
            prospect is None
            or prospect.recruitment_hold != RecruitmentHold.STARTING.value
        ):
            await self.db.commit()
            return
        if prospect.current_step is None:
            prospect.recruitment_hold = None
            await self.db.commit()
            return
        step = prospect.current_step
        if effective_step_type(step) == PipelineStepType.FORM_SUBMISSION:
            progress = next(
                (p for p in prospect.step_progress if p.step_id == step.id), None
            )
            answers = progress.action_result if progress is not None else None
            if (
                isinstance(answers, dict)
                and answers.get("form_submission_id")
                and (step.config or {}).get("auto_advance", True)
            ):
                try:
                    await self.complete_step(
                        prospect_id=prospect_id,
                        organization_id=organization_id,
                        step_id=str(step.id),
                        completed_by=None,
                        notes="Auto-completed: form submitted",
                        action_result=answers,
                        automated=True,
                    )
                except ValueError as e:
                    # A stage gate refused it; the coordinator advances.
                    logger.info(
                        "Held application {} released without advancing: {}",
                        prospect_id,
                        e,
                    )
                    prospect = await self.get_prospect(
                        prospect_id, organization_id, lock_for_update=True
                    )
                else:
                    return
            if prospect is not None:
                prospect.recruitment_hold = None
            await self.db.commit()
            return
        # Cleared in the commit that records the entry work, inside.
        prospect.recruitment_hold = None
        await self._enter_first_stage(prospect, None)

    async def finish_starting_applications(self, organization_id: str) -> int:
        """Start the released applications whose start did not finish.

        Run hourly. Not limited to open pipelines: one paused again without
        its freeze lets released applicants carry on. Returns how many were
        started; one that fails keeps its marker for the next run.
        """
        found = await self.db.execute(
            select(ProspectiveMember.id)
            .where(
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.status == ProspectStatus.ACTIVE,
                ProspectiveMember.recruitment_hold == RecruitmentHold.STARTING.value,
            )
            .order_by(ProspectiveMember.created_at)
        )
        started = 0
        for prospect_id in [str(row) for row in found.scalars().all()]:
            try:
                await self.start_held_application(prospect_id, organization_id)
                started += 1
            except Exception as e:
                await self.db.rollback()
                logger.error(
                    "Could not start released application {}: {}", prospect_id, e
                )
        return started

    async def _notify_duplicate_application(
        self, existing_prospect: ProspectiveMember, organization_id: str
    ) -> None:
        """Send a duplicate-application notification email to the applicant.

        The organization's contact email is BCC'd so leadership is aware.
        """
        try:
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return

            from app.services.email_service import EmailService

            email_svc = EmailService(org)

            # Format the original application date
            original_date = "unknown"
            if existing_prospect.created_at:
                original_date = format_in_org_timezone(
                    existing_prospect.created_at, org, "%B %d, %Y"
                )

            applicant_name = (
                f"{existing_prospect.first_name} {existing_prospect.last_name}"
            )

            # BCC the department's email so they know a duplicate came in
            bcc = [org.email] if org.email else None

            await email_svc.send_duplicate_application_email(
                to_email=existing_prospect.email,
                applicant_name=applicant_name,
                organization_name=org.name or "the department",
                original_date=original_date,
                bcc_emails=bcc,
                db=self.db,
                organization_id=organization_id,
            )

            # Log the duplicate attempt on the existing prospect's activity
            await self._log_activity(
                prospect_id=existing_prospect.id,
                action="duplicate_application_detected",
                details={
                    "notification_sent_to": existing_prospect.email,
                    "department_bcc": bool(bcc),
                },
            )
            await self.db.commit()

        except Exception as e:
            logger.warning(
                "Failed to send duplicate application notification for "
                "prospect {}: {}",
                existing_prospect.id,
                type(e).__name__,
            )

    # -- Label-to-prospect-field mapping (shared source of truth) --
    # Re-exported from app.utils.prospect_fields as class attrs so
    # that existing references (e.g. FormsService._LABEL_MAP) still work.
    _LABEL_MAP: Dict[str, str] = _SHARED_LABEL_MAP
    _FIELD_TYPE_MAP: Dict[str, str] = _SHARED_FIELD_TYPE_MAP
    _REQUIRED_PROSPECT_FIELDS: set[str] = _SHARED_REQUIRED_FIELDS

    @classmethod
    def _map_form_fields(
        cls, fields: List[Any]
    ) -> tuple[Dict[str, Dict[str, str]], set[str]]:
        """Map form fields to prospect fields using label then field_type.

        Returns (mapped, used_targets) where mapped is
        {target: {field_id, label, method}} and used_targets is the set
        of prospect field names that were successfully matched.
        Shared by validate_form_for_pipeline and the legacy
        FormIntegration repair path.
        """
        mapped: Dict[str, Dict[str, str]] = {}
        used_targets: set[str] = set()

        for field in fields:
            normalised = field.label.strip().lower()
            target = cls._LABEL_MAP.get(normalised)
            if target and target not in used_targets:
                mapped[target] = {
                    "field_id": str(field.id),
                    "label": field.label,
                    "method": "label",
                }
                used_targets.add(target)

        for field in fields:
            if str(field.id) in {m["field_id"] for m in mapped.values()}:
                continue
            ft = field.field_type
            if hasattr(ft, "value"):
                ft = ft.value
            target = cls._FIELD_TYPE_MAP.get(ft)
            if target and target not in used_targets:
                mapped[target] = {
                    "field_id": str(field.id),
                    "label": field.label,
                    "method": "field_type",
                }
                used_targets.add(target)

        return mapped, used_targets

    async def validate_form_for_pipeline(self, form_id: str) -> Dict[str, Any]:
        """Check whether a form's fields can be mapped to prospect data.

        Returns a dict describing which prospect fields are mapped,
        which required ones are missing, and suggestions for fixing any
        gaps.  The frontend calls this when the user picks a form in the
        pipeline-stage config modal so they get immediate feedback.
        """
        from app.models.forms import FormField

        fields_result = await self.db.execute(
            select(FormField).where(FormField.form_id == str(form_id))
        )
        fields = list(fields_result.scalars().all())

        if not fields:
            return {
                "valid": False,
                "mapped_fields": {},
                "missing_required": sorted(self._REQUIRED_PROSPECT_FIELDS),
                "suggestions": [
                    "This form has no fields. Add fields for First Name, "
                    "Last Name, and Email before using it in a pipeline."
                ],
            }

        mapped, used_targets = self._map_form_fields(fields)
        missing = sorted(self._REQUIRED_PROSPECT_FIELDS - used_targets)
        suggestions: list[str] = []
        if missing:
            friendly = {
                "first_name": "First Name",
                "last_name": "Last Name",
                "email": "Email",
            }
            names = [friendly.get(f, f) for f in missing]
            suggestions.append(
                f"Add or rename fields so the form includes: "
                f"{', '.join(names)}. "
                f"Recognized labels include: "
                + ", ".join(
                    f'"{lbl}"'
                    for lbl, tgt in sorted(self._LABEL_MAP.items())
                    if tgt in missing
                )
                + "."
            )

        return {
            "valid": len(missing) == 0,
            "mapped_fields": mapped,
            "missing_required": missing,
            "suggestions": suggestions,
        }

    async def _ensure_membership_form_integration(
        self, form_id: str, organization_id: str
    ) -> None:
        """Mark *form_id* as a membership-interest form.

        Preferred path: set ``form.integration_type`` directly so the
        forms service uses label-based mapping at submission time
        without needing a ``FormIntegration`` record.

        Legacy fallback: if the form already has a ``FormIntegration``
        for membership, ensure its ``field_mappings`` are healthy.
        """
        from app.models.forms import (
            Form,
            FormField,
            FormIntegration,
            IntegrationTarget,
            IntegrationType,
        )

        # ---- Direct path: stamp integration_type on the form ----
        # Org-scope the lookup: form_id arrives from client-supplied step config,
        # so without the org filter an admin could stamp/mutate another org's
        # form (XC-1 cross-tenant write). Fail closed if it isn't in-org.
        form_result = await self.db.execute(
            select(Form).where(
                Form.id == str(form_id),
                Form.organization_id == str(organization_id),
            )
        )
        form = form_result.scalars().first()
        if form is None:
            logger.warning(
                f"Cannot set integration_type for form {form_id}: "
                "form not found in organization"
            )
            return

        if not form.integration_type:
            form.integration_type = IntegrationType.MEMBERSHIP_INTEREST
            await self.db.commit()
            logger.info(f"Set integration_type=membership_interest on form {form_id}")
            return

        if form.integration_type == IntegrationType.MEMBERSHIP_INTEREST:
            return  # Already configured — nothing to do.

        # ---- Legacy fallback: repair FormIntegration if present ----
        existing_result = await self.db.execute(
            select(FormIntegration).where(
                and_(
                    FormIntegration.form_id == str(form_id),
                    FormIntegration.target_module == IntegrationTarget.MEMBERSHIP,
                )
            )
        )
        existing_integration = existing_result.scalars().first()

        fields_result = await self.db.execute(
            select(FormField).where(FormField.form_id == str(form_id))
        )
        fields = list(fields_result.scalars().all())
        if not fields:
            logger.warning(
                f"Cannot auto-create membership integration for form {form_id}: "
                "form has no fields"
            )
            return

        mapped, used_targets = self._map_form_fields(fields)
        field_mappings: Dict[str, str] = {
            m["field_id"]: target for target, m in mapped.items()
        }

        if not field_mappings:
            logger.warning(
                f"Cannot auto-create membership integration for form {form_id}: "
                "could not map any fields to prospect fields"
            )
            return

        missing = {"first_name", "last_name", "email"} - used_targets

        if existing_integration is not None:
            current_mappings = existing_integration.field_mappings or {}
            current_field_ids = set(current_mappings.keys())
            form_field_ids = {str(f.id) for f in fields}
            current_targets = set(current_mappings.values())
            covers_required = self._REQUIRED_PROSPECT_FIELDS <= current_targets
            has_valid_ids = (
                bool(current_field_ids) and current_field_ids <= form_field_ids
            )

            if covers_required and has_valid_ids:
                return

            existing_integration.field_mappings = field_mappings
            await self.db.commit()
            logger.info(
                f"Repaired MEMBERSHIP_INTEREST integration for form {form_id}: "
                f"updated field_mappings ({len(current_mappings)} → "
                f"{len(field_mappings)} mapping(s))"
            )
            return

        if missing:
            logger.warning(
                f"Auto-created membership integration for form {form_id} is "
                f"missing required mappings: {missing}. Prospects will not be "
                "auto-created until the integration field_mappings are updated."
            )

        integration = FormIntegration(
            id=generate_uuid(),
            form_id=str(form_id),
            organization_id=organization_id,
            target_module=IntegrationTarget.MEMBERSHIP,
            integration_type=IntegrationType.MEMBERSHIP_INTEREST,
            field_mappings=field_mappings,
            is_active=True,
        )
        self.db.add(integration)
        try:
            await self.db.commit()
        except IntegrityError:
            # A concurrent call may have created the integration between our
            # existence check and this INSERT (the unique constraint on
            # (form_id, target_module) prevents duplicates).  Roll back and
            # let the other copy stand.
            await self.db.rollback()
            logger.info(
                f"MEMBERSHIP_INTEREST integration for form {form_id} already "
                "created by a concurrent request — skipping."
            )
            return

        logger.info(
            f"Auto-created MEMBERSHIP_INTEREST integration for form {form_id} "
            f"with {len(field_mappings)} field mapping(s)"
        )

    async def _cleanup_orphaned_form_integration(
        self, form_id: str, organization_id: str
    ) -> None:
        """Remove the MEMBERSHIP_INTEREST FormIntegration for *form_id* if no
        other pipeline step still references it in its config.

        Both queries are org-scoped: form_id comes from client-supplied step
        config, so an unscoped delete could remove another org's FormIntegration
        (XC-1 cross-tenant write). The step-usage check is likewise limited to
        the caller's org.
        """
        from app.models.forms import FormIntegration, IntegrationTarget

        # Check if any remaining step in THIS org still references this form_id
        # via a targeted JSON query (MySQL JSON_UNQUOTE(JSON_EXTRACT(...))).
        # Steps are org-scoped through their parent pipeline.
        str_form_id = str(form_id)
        step_count_result = await self.db.execute(
            select(func.count(MembershipPipelineStep.id))
            .join(
                MembershipPipeline,
                MembershipPipelineStep.pipeline_id == MembershipPipeline.id,
            )
            .where(
                func.json_unquote(
                    func.json_extract(MembershipPipelineStep.config, "$.form_id")
                )
                == str_form_id,
                MembershipPipeline.organization_id == str(organization_id),
            )
        )
        if (step_count_result.scalar() or 0) > 0:
            return  # Another step still uses this form — keep the integration.

        result = await self.db.execute(
            select(FormIntegration).where(
                and_(
                    FormIntegration.form_id == str(form_id),
                    FormIntegration.organization_id == str(organization_id),
                    FormIntegration.target_module == IntegrationTarget.MEMBERSHIP,
                )
            )
        )
        integration = result.scalars().first()
        if integration is not None:
            await self.db.delete(integration)
            await self.db.commit()
            logger.info(
                f"Removed orphaned MEMBERSHIP_INTEREST integration for form {form_id}"
            )

    # =========================================================================
    # Pipeline Statistics
    # =========================================================================

    async def get_pipeline_stats(
        self,
        pipeline_id: str,
        organization_id: str,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
        search: Optional[str] = None,
        event_id: Optional[str] = None,
        only_prospect_ids: Optional[Iterable[str]] = None,
    ) -> Optional[Dict[str, Any]]:
        """Get statistics for a pipeline.

        ``search``, ``event_id`` and ``only_prospect_ids`` narrow the counted
        population exactly as they narrow :meth:`list_prospects`, so the stat
        header and the tab badges describe the same applicants the list below
        them is showing. All default to off, which reproduces the
        whole-pipeline counts this returned before they existed.

        Deliberately *not* filtered by status: the caller's status filter
        applies to the open-pipeline view only, and folding it in here would
        zero the Rejected / Withdrawn / Converted badges the same response
        feeds.

        Callers must have already confirmed ``event_id`` belongs to
        *organization_id* — see :meth:`_prospect_scope_clauses`.
        """
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if not pipeline:
            return None

        # One grouped query per axis rather than one per status and one per
        # step: a 12-stage pipeline previously cost ~20 round trips to render
        # a single stat header.
        base_scope = and_(
            *self._prospect_scope_clauses(
                organization_id=organization_id,
                pipeline_id=pipeline_id,
                search=search,
                event_id=event_id,
            )
        )

        status_query = self._apply_prospect_exclusions(
            select(
                ProspectiveMember.status,
                func.count(ProspectiveMember.id),
            ).where(base_scope),
            exclude_prospect_ids,
            only_prospect_ids,
        ).group_by(ProspectiveMember.status)
        status_rows = (await self.db.execute(status_query)).all()

        status_counts = {s.value: 0 for s in ProspectStatus}
        for status_val, count in status_rows:
            key = status_val.value if hasattr(status_val, "value") else str(status_val)
            status_counts[key] = count or 0

        total = sum(status_counts.values())

        step_query = self._apply_prospect_exclusions(
            select(
                ProspectiveMember.current_step_id,
                func.count(ProspectiveMember.id),
            ).where(
                # Both, because deleting a stage moves both (delete_step), and
                # its warning reads this count (MP2-31).
                and_(
                    base_scope,
                    ProspectiveMember.status.in_(
                        (ProspectStatus.ACTIVE, ProspectStatus.ON_HOLD)
                    ),
                )
            ),
            exclude_prospect_ids,
            only_prospect_ids,
        ).group_by(ProspectiveMember.current_step_id)
        step_rows = (await self.db.execute(step_query)).all()
        step_counts = {str(step_id): count or 0 for step_id, count in step_rows}

        by_step = [
            {
                "stage_id": step.id,
                "stage_name": step.name,
                "count": step_counts.get(str(step.id), 0),
            }
            for step in sorted(pipeline.steps, key=lambda s: s.sort_order)
        ]

        activity_rows = (
            await self.db.execute(
                self._apply_prospect_exclusions(
                    select(
                        ProspectiveMember.current_step_id,
                        ProspectiveMember.updated_at,
                        ProspectiveMember.created_at,
                    ).where(
                        and_(
                            base_scope,
                            ProspectiveMember.status == ProspectStatus.ACTIVE,
                        )
                    ),
                    exclude_prospect_ids,
                    only_prospect_ids,
                )
            )
        ).all()
        stage_timeouts = {str(s.id): s.inactivity_timeout_days for s in pipeline.steps}
        now = datetime.now(timezone.utc)
        warning_count = sum(
            self._standing(
                pipeline.inactivity_config,
                stage_timeouts.get(str(step_id)),
                updated_at or created_at,
                now,
            )[2]
            != "normal"
            for step_id, updated_at, created_at in activity_rows
        )

        # Calculate avg days to transfer
        avg_days = None
        transferred_count = status_counts.get("transferred", 0)
        if transferred_count > 0:
            avg_query = self._apply_prospect_exclusions(
                select(
                    func.avg(
                        func.datediff(
                            ProspectiveMember.transferred_at,
                            ProspectiveMember.created_at,
                        )
                    )
                ).where(
                    and_(
                        base_scope,
                        ProspectiveMember.status == ProspectStatus.TRANSFERRED,
                        ProspectiveMember.transferred_at.isnot(None),
                    )
                ),
                exclude_prospect_ids,
                only_prospect_ids,
            )
            result = await self.db.execute(avg_query)
            avg_days = result.scalar()

        # Conversion is measured against decided applications. Active, held,
        # inactive, and voluntarily withdrawn records have not produced a
        # positive/negative hiring decision and must not depress the rate.
        decided_count = transferred_count + status_counts.get("rejected", 0)
        conversion_rate = (
            round(transferred_count / decided_count * 100, 1)
            if decided_count > 0
            else None
        )

        return {
            "pipeline_id": pipeline_id,
            "total_prospects": total,
            "active_count": status_counts.get("active", 0),
            "on_hold_count": status_counts.get("on_hold", 0),
            "inactive_count": status_counts.get("inactive", 0),
            "approved_count": status_counts.get("approved", 0),
            "rejected_count": status_counts.get("rejected", 0),
            "withdrawn_count": status_counts.get("withdrawn", 0),
            "transferred_count": transferred_count,
            "warning_count": warning_count,
            "by_step": by_step,
            "avg_days_to_transfer": (float(avg_days) if avg_days is not None else None),
            "conversion_rate": conversion_rate,
        }

    # =========================================================================
    # Purge Inactive Prospects
    # =========================================================================

    async def purge_inactive_prospects(
        self,
        pipeline_id: str,
        organization_id: str,
        prospect_ids: Optional[List[str]] = None,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
    ) -> int:
        """Permanently delete inactive prospects from a pipeline.

        Only ``INACTIVE`` applications are purged: this backs the Inactive
        Applications tab, and matching WITHDRAWN here instead is what made the
        tab's Purge button delete nothing while reporting success. Ids outside
        the pipeline, or not inactive, are left alone; the returned count says
        how many were actually deleted.

        Uploaded documents are still removed from disk before the row delete,
        unlike ``delete_prospect_document``, which queues its file on
        ``pending_file_deletions`` and removes it after the commit; a commit
        that fails after these removals leaves rows naming files already gone
        (docs/KNOWN_LIMITATIONS.md, "A Document Delete Can Lose the File If the
        Commit Fails"). The row delete below cascades to
        ``prospect_documents`` in the database but not to the files, so without
        this every purged applicant's ID photos and background checks stayed on
        the server. A file that exists but cannot be removed raises before any
        row is deleted, so a retry can finish the job; files already removed by
        then are treated as gone on the retry.

        ``exclude_prospect_ids`` carries the caller's own prospect record (see
        app/api/prospect_privacy.py): a coordinator whose own application is
        inactive must not be able to destroy the file other members wrote
        about them, whether by naming its id or by purging the whole tab.
        """
        pipeline = await self.get_pipeline(pipeline_id, organization_id)
        if not pipeline:
            return 0
        ids = await self._delete_inactive_prospects(
            pipeline_id,
            organization_id,
            prospect_ids=prospect_ids,
            exclude_prospect_ids=exclude_prospect_ids,
        )
        if ids:
            await self.db.commit()
        return len(ids)

    async def _delete_inactive_prospects(
        self,
        pipeline_id: str,
        organization_id: str,
        prospect_ids: Optional[List[str]] = None,
        inactive_before: Optional[datetime] = None,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
    ) -> List[str]:
        """Delete the matching inactive applications and their files; no commit.

        Shared by the manual purge and the scheduled auto-purge so the two
        cannot drift on what may be deleted or how the files go. The caller
        commits, which lets auto-purge write its audit entry in the same
        transaction as the delete. ``inactive_before`` restricts the purge to
        applications whose current inactive spell began at or before it; a
        NULL ``inactive_since`` never matches, which is what keeps an
        application with no known start date out of auto-purge.
        """
        conditions = [
            ProspectiveMember.pipeline_id == pipeline_id,
            ProspectiveMember.organization_id == organization_id,
            ProspectiveMember.status == ProspectStatus.INACTIVE,
        ]
        if prospect_ids:
            conditions.append(ProspectiveMember.id.in_(prospect_ids))
        if inactive_before is not None:
            conditions.append(ProspectiveMember.inactive_since.isnot(None))
            conditions.append(ProspectiveMember.inactive_since <= inactive_before)

        query = self._apply_prospect_exclusions(
            select(ProspectiveMember.id).where(and_(*conditions)),
            exclude_prospect_ids,
        )
        # Locked so an applicant reactivated mid-purge is either purged before
        # the reactivation or not at all.
        ids = list((await self.db.execute(query.with_for_update())).scalars().all())
        if not ids:
            return []

        paths = (
            (
                await self.db.execute(
                    select(ProspectDocument.file_path).where(
                        ProspectDocument.prospect_id.in_(ids)
                    )
                )
            )
            .scalars()
            .all()
        )
        for stored_path in paths:
            confined = prospect_document_path(stored_path, organization_id)
            if stored_path and confined is None:
                logger.warning(
                    "Purge is not removing a prospect document whose stored "
                    f"path is outside organization {organization_id}'s storage"
                )
                continue
            if confined and not await file_storage.delete(confined):
                logger.error(f"Failed to remove prospect document file {stored_path}")
                raise ValueError(
                    "Could not delete an applicant's document file, so "
                    "nothing was purged; please try again"
                )

        # A follow-up form's submission belongs to the application alone, but
        # sits in the Forms module, linked only through the request row the
        # cascade below removes. Deleted first, or the answers — sensitive ones
        # included — would outlive the application they were collected for.
        from app.models.forms import FormSubmission

        follow_up_submissions = (
            (
                await self.db.execute(
                    select(ProspectFormRequest.submission_id).where(
                        ProspectFormRequest.prospect_id.in_(ids),
                        ProspectFormRequest.submission_id.isnot(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        if follow_up_submissions:
            await form_files.delete_for_submissions(
                self.db, [str(s) for s in follow_up_submissions], organization_id
            )
            await self.db.execute(
                delete(FormSubmission).where(
                    FormSubmission.id.in_(list(follow_up_submissions)),
                    FormSubmission.organization_id == organization_id,
                )
            )

        # Cascade handles the dependent rows.
        await self.db.execute(
            delete(ProspectiveMember).where(ProspectiveMember.id.in_(ids))
        )
        return [str(i) for i in ids]

    @staticmethod
    def auto_purge_threshold_days(inactivity_config: Any) -> Optional[int]:
        """The pipeline's auto-purge grace period in days, or None to skip it.

        ``inactivity_config`` is unvalidated JSON (CLAUDE.md pitfall #19), so
        only an explicit ``auto_purge_enabled: true`` turns purging on, and a
        missing or non-numeric ``purge_days_after_inactive`` skips the pipeline
        rather than guessing a period that permanently deletes records. A
        numeric value is clamped to the settings screen's own bounds, so a
        hand-edited 1 cannot purge an application the day after it goes
        inactive.
        """
        if not isinstance(inactivity_config, dict):
            return None
        if inactivity_config.get("auto_purge_enabled") is not True:
            return None
        days = inactivity_config.get("purge_days_after_inactive")
        if isinstance(days, bool):
            return None
        if isinstance(days, float) and days.is_integer():
            days = int(days)
        if not isinstance(days, int):
            return None
        return max(AUTO_PURGE_MIN_DAYS, min(AUTO_PURGE_MAX_DAYS, days))

    @classmethod
    def _with_purge_start(
        cls, new_config: Optional[Dict[str, Any]], old_config: Any
    ) -> Dict[str, Any]:
        """The config to store, with the start of its Auto-Purge setting.

        Turning Auto-Purge on, or shortening its period, can put applications
        that have been inactive for months straight past the limit. Without a
        start date the next daily run would delete them with no warning at all.

        The key is the server's: whatever the request carries under it is
        dropped, and a save that does not bring any deletion forward keeps the
        date already stored.
        """
        config = copy.deepcopy(new_config or {})
        config.pop(AUTO_PURGE_NOT_BEFORE_KEY, None)
        days = cls.auto_purge_threshold_days(config)
        if days is None:
            return config
        old_days = cls.auto_purge_threshold_days(old_config)
        if old_days is None or days < old_days:
            start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(
                days=AUTO_PURGE_WARNING_DAYS
            )
            config[AUTO_PURGE_NOT_BEFORE_KEY] = start.isoformat()
        elif old_config.get(AUTO_PURGE_NOT_BEFORE_KEY) is not None:
            config[AUTO_PURGE_NOT_BEFORE_KEY] = old_config[AUTO_PURGE_NOT_BEFORE_KEY]
        return config

    @staticmethod
    def auto_purge_not_before(inactivity_config: Any) -> Optional[datetime]:
        """The stored start of the Auto-Purge setting, or None if it has none."""
        if not isinstance(inactivity_config, dict):
            return None
        stored = inactivity_config.get(AUTO_PURGE_NOT_BEFORE_KEY)
        if not isinstance(stored, str):
            return None
        try:
            start = datetime.fromisoformat(stored)
        except ValueError:
            return None
        return start if start.tzinfo else start.replace(tzinfo=timezone.utc)

    async def auto_purge_inactive_prospects(
        self, organization_id: str, now: Optional[datetime] = None
    ) -> Dict[str, Any]:
        """Purge each auto-purge pipeline's applications past its grace period.

        Runs from the daily scheduled task. For every pipeline in the
        organization whose inactivity config enables auto-purge, deletes the
        ``inactive`` applications whose ``inactive_since`` is at least
        ``purge_days_after_inactive`` days old, measured in UTC, through the
        same delete the manual Purge button uses. Each pipeline is its own
        transaction and its own audit entry; one that fails is rolled back to
        its savepoint and reported without stopping the rest.

        The candidate read inside the delete is a locking read, so a
        concurrent manual purge or a second run of this job blocks on the same
        rows and then finds them gone rather than deleting them twice, and an
        application reactivated while the purge waits is no longer inactive
        when the lock is granted.
        """
        now = now or datetime.now(timezone.utc)
        pipelines = (
            await self.db.execute(
                select(
                    MembershipPipeline.id, MembershipPipeline.inactivity_config
                ).where(MembershipPipeline.organization_id == organization_id)
            )
        ).all()

        purged = 0
        pipelines_purged = 0
        errors: List[Dict[str, str]] = []
        for pipeline_id, config in pipelines:
            days = self.auto_purge_threshold_days(config)
            if days is None:
                continue
            not_before = self.auto_purge_not_before(config)
            if not_before is not None and now < not_before:
                continue
            cutoff = now - timedelta(days=days)
            # A savepoint per pipeline rather than a session rollback: a failed
            # pipeline undoes only its own work, whereas a full rollback would
            # expire every object the scheduler's shared session holds (the
            # organization rows _for_each_org iterates), which then cannot
            # lazy-load outside the async context.
            ids: List[str] = []
            try:
                async with self.db.begin_nested():
                    ids = await self._delete_inactive_prospects(
                        str(pipeline_id), organization_id, inactive_before=cutoff
                    )
                    if ids:
                        await log_audit_event(
                            db=self.db,
                            event_type="membership_pipeline.prospects_purged",
                            event_category="membership",
                            severity="warning",
                            event_data={
                                "pipeline_id": str(pipeline_id),
                                "purged_count": len(ids),
                                "purged_ids": ids,
                                "trigger": "auto_purge",
                                "purge_days_after_inactive": days,
                                "inactive_before": cutoff.isoformat(),
                            },
                            username="system",
                            organization_id=organization_id,
                        )
            except Exception as exc:
                logger.error(
                    f"Auto-purge failed for pipeline {pipeline_id} in "
                    f"organization {organization_id}: {exc}"
                )
                errors.append({"pipeline_id": str(pipeline_id), "error": str(exc)})
                ids = []
            # Commits the deletion together with its audit entry, and in every
            # case ends the transaction, so the candidate read's row locks are
            # released before the next pipeline.
            await self.db.commit()
            if ids:
                purged += len(ids)
                pipelines_purged += 1

        if purged or errors:
            logger.info(
                f"Auto-purge for organization {organization_id}: purged "
                f"{purged} inactive application(s) from {pipelines_purged} "
                f"pipeline(s); {len(errors)} pipeline(s) failed"
            )
        return {
            "purged": purged,
            "pipelines_purged": pipelines_purged,
            "errors": errors,
        }

    async def warn_upcoming_auto_purges(
        self, organization_id: str, now: Optional[datetime] = None
    ) -> int:
        """Email the coordinators about applications auto-purge will delete soon.

        Owner decision: the department's prospect coordinators are told
        ``AUTO_PURGE_WARNING_DAYS`` before an application is purged, so one
        worth keeping can be reactivated first. An application is listed once
        per inactive spell: the daily run picks every application whose purge
        falls within the window and has no ``auto_purge_warning_sent`` entry
        dated on or after its current ``inactive_since``. A missed run is made
        up by the next one rather than skipped, and an application that is
        reactivated and goes inactive again is warned again. The window and
        the purge date use the same clamped grace period and the same clock
        as ``auto_purge_inactive_prospects``, so the date in the email is the
        date it acts on.

        Recipients are the members the withdrawal notice goes to (Membership
        Coordinator / Assistant, else whoever can manage prospective members).
        Each gets a bell entry; those whose email preferences allow it also get
        the email. When there is an email to send, nothing is marked as warned
        unless it was accepted, so a failed send is retried next run. Returns
        how many applications were included in the warning.
        """
        import html as _html

        now = now or datetime.now(timezone.utc)
        pipelines = (
            await self.db.execute(
                select(
                    MembershipPipeline.id,
                    MembershipPipeline.name,
                    MembershipPipeline.inactivity_config,
                ).where(MembershipPipeline.organization_id == organization_id)
            )
        ).all()

        # (prospect id, name, pipeline name, purge date)
        due: List[tuple] = []
        for pipeline_id, pipeline_name, config in pipelines:
            days = self.auto_purge_threshold_days(config)
            if days is None:
                continue
            purge_cutoff = now - timedelta(days=days)
            warn_cutoff = now - timedelta(days=days - AUTO_PURGE_WARNING_DAYS)
            not_before = self.auto_purge_not_before(config)
            # An application is warned about once per inactive spell, unless the
            # setting was turned on or shortened since: an older warning named a
            # date that no longer holds.
            warned_since = [
                ProspectActivityLog.created_at >= ProspectiveMember.inactive_since
            ]
            if not_before is not None:
                warned_since.append(
                    ProspectActivityLog.created_at
                    >= not_before - timedelta(days=AUTO_PURGE_WARNING_DAYS)
                )
            due_window = [ProspectiveMember.inactive_since <= warn_cutoff]
            if not_before is None or now >= not_before:
                # Already due: the purge, not a warning, comes next. Until the
                # setting starts nothing is due, however long it has been.
                due_window.append(ProspectiveMember.inactive_since > purge_cutoff)
            already_warned = (
                select(ProspectActivityLog.id)
                .where(
                    ProspectActivityLog.prospect_id == ProspectiveMember.id,
                    ProspectActivityLog.action == AUTO_PURGE_WARNING_ACTION,
                    *warned_since,
                )
                .exists()
            )
            rows = (
                await self.db.execute(
                    select(
                        ProspectiveMember.id,
                        ProspectiveMember.first_name,
                        ProspectiveMember.last_name,
                        ProspectiveMember.inactive_since,
                    )
                    .where(
                        ProspectiveMember.pipeline_id == str(pipeline_id),
                        ProspectiveMember.organization_id == organization_id,
                        ProspectiveMember.status == ProspectStatus.INACTIVE,
                        ProspectiveMember.inactive_since.isnot(None),
                        *due_window,
                        ~already_warned,
                    )
                    .order_by(ProspectiveMember.inactive_since, ProspectiveMember.id)
                )
            ).all()
            for prospect_id, first, last, inactive_since in rows:
                # The query excludes NULL inactive_since.
                if inactive_since is None:
                    continue
                if inactive_since.tzinfo is None:
                    inactive_since = inactive_since.replace(tzinfo=timezone.utc)
                purge_at = inactive_since + timedelta(days=days)
                if not_before is not None:
                    purge_at = max(purge_at, not_before)
                due.append(
                    (
                        str(prospect_id),
                        f"{first or ''} {last or ''}".strip(),
                        pipeline_name,
                        purge_at,
                    )
                )
        if not due:
            return 0

        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
        ).scalar_one_or_none()
        if org is None:
            return 0
        coordinators = await self._withdrawal_notice_recipients(organization_id)
        if not coordinators:
            logger.warning(
                f"Auto-purge warning: {len(due)} application(s) in org "
                f"{organization_id} are due for purge and no coordinator can be "
                "told; the purge will still run"
            )
            return 0
        recipients = recipients_for(
            coordinators,
            EmailKind.MEMBERSHIP_ADMIN,
            department_required_kinds(org),
        )

        from app.core.config import settings as app_settings
        from app.services.email_service import EmailService, build_email_logo_html

        frontend_url = getattr(app_settings, "FRONTEND_URL", "") or ""
        queue_url = f"{frontend_url}/prospective-members?status=inactive"

        def _on(purge_at: datetime) -> str:
            return format_in_org_timezone(purge_at, org, "%B %d, %Y")

        count = len(due)
        subject = (
            f"{count} inactive application{'s' if count != 1 else ''} will be "
            f"deleted within {AUTO_PURGE_WARNING_DAYS} days"
        )
        items_html = "".join(
            f"<li>{_html.escape(name)} ({_html.escape(pipeline)}) — deleted on "
            f"{_html.escape(_on(purge_at))}</li>"
            for _, name, pipeline, purge_at in due
        )
        items_text = "\n".join(
            f"- {name} ({pipeline}) — deleted on {_on(purge_at)}"
            for _, name, pipeline, purge_at in due
        )
        explain = (
            "Auto-Purge is on for these pipelines, so these inactive "
            "applications, with their uploaded documents, will be permanently "
            "deleted on the date shown. To keep one, reactivate it before then."
        )
        html_body = f"""<div style="font-family:Arial,sans-serif;max-width:600px;">
{build_email_logo_html(org)}
<p>{_html.escape(explain)}</p>
<ul>
{items_html}
</ul>
<p><a href="{_html.escape(queue_url)}">Open the inactive applications</a></p>
</div>"""
        text_body = f"{explain}\n\n{items_text}\n\n{queue_url}\n"

        # Every coordinator gets a bell entry, emailed or not. Refreshed in
        # place while unread, so a retry after a failed send adds no second one.
        from app.services.officer_alert_copies import add_in_app_copies

        shown = [f"{name} ({_on(purge_at)})" for _, name, _, purge_at in due[:5]]
        await add_in_app_copies(
            self.db,
            organization_id=str(organization_id),
            recipient_ids=[str(u.id) for u in coordinators],
            category="prospect_auto_purge",
            subject=subject,
            message=(
                "These inactive applications will be permanently deleted unless "
                "reactivated first: "
                + ", ".join(shown)
                + (f", and {count - len(shown)} more" if count > len(shown) else "")
                + "."
            ),
            action_url="/prospective-members?status=inactive",
            replace_unread=True,
        )
        await self.db.commit()

        if recipients:
            success, _ = await EmailService(org).send_email(
                to_emails=[u.email for u in recipients],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
            )
            if not success:
                logger.warning(
                    f"Auto-purge warning email for org {organization_id} was not "
                    "sent; it will be retried on the next run"
                )
                return 0

        for prospect_id, _, _, purge_at in due:
            await self._log_activity(
                prospect_id=prospect_id,
                action=AUTO_PURGE_WARNING_ACTION,
                details={
                    "purge_on": purge_at.isoformat(),
                    "recipient_count": len(recipients),
                    "in_app_count": len(coordinators),
                },
            )
        await self.db.commit()
        return count

    # =========================================================================
    # Document Management
    # =========================================================================

    async def get_prospect_documents(
        self, prospect_id: str, organization_id: str
    ) -> List[ProspectDocument]:
        """Get all documents for a prospect"""
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return []

        query = (
            select(ProspectDocument)
            .where(ProspectDocument.prospect_id == prospect_id)
            .order_by(ProspectDocument.created_at.desc())
        )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _assert_document_slot_free(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
        document_type: str,
    ) -> None:
        """Refuse a second file of one type where the stage allows only one."""
        if (
            step.step_type != PipelineStepType.DOCUMENT_UPLOAD
            or (step.config or {}).get("allow_multiple") is not False
        ):
            return
        filed = await self._filed_document_types(prospect, step)
        if normalize_document_type(document_type) in filed:
            raise ValueError(
                f"{document_type} is already on file, and this stage takes one file "
                "of each type. Remove it first to replace it."
            )

    async def add_prospect_document(
        self,
        prospect_id: str,
        organization_id: str,
        document_type: str,
        file_name: str,
        file_path: str,
        file_size: int = 0,
        mime_type: Optional[str] = None,
        step_id: Optional[str] = None,
        uploaded_by: Optional[str] = None,
        by_applicant: bool = False,
    ) -> Optional[ProspectDocument]:
        """Add a document to a prospect"""
        import os

        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return None

        # MP-5 (XC-1): a client-supplied step_id must belong to this prospect's
        # own (org-scoped) pipeline — the same guard create_interview /
        # create_election_package apply. Without it a foreign/other-pipeline
        # step id persists as a dangling FK on the document (and would drive the
        # auto-advance below off a step that isn't the prospect's).
        if step_id:
            steps = prospect.pipeline.steps if prospect.pipeline else []
            step = next((s for s in steps if str(s.id) == str(step_id)), None)
            if step is None:
                raise ValueError("Step does not belong to this prospect's pipeline")
            await self._assert_document_slot_free(prospect, step, document_type)

        # Validate file_path: must resolve inside this organization's own
        # applicant-document subtree. The whole uploads volume is not a safe
        # boundary — it holds every module's files for every organization.
        resolved = prospect_document_path(file_path, organization_id)
        if resolved is None:
            raise ValueError(
                "Invalid file_path: must be inside this organization's "
                "applicant document storage"
            )

        # Sanitise file_name to prevent path injection through the file name
        safe_file_name = os.path.basename(file_name)

        doc = ProspectDocument(
            id=generate_uuid(),
            prospect_id=prospect_id,
            step_id=step_id,
            document_type=document_type,
            file_name=safe_file_name,
            file_path=resolved,
            file_size=file_size,
            mime_type=mime_type,
            uploaded_by=uploaded_by,
            uploaded_by_applicant=by_applicant,
        )
        self.db.add(doc)

        await self._log_activity(
            prospect_id=prospect_id,
            action="document_uploaded",
            details={
                "document_type": document_type,
                "file_name": safe_file_name,
                **({"by_applicant": True} if by_applicant else {}),
            },
            performed_by=uploaded_by,
        )

        await self.db.commit()

        # Auto-advance if the step has auto_advance enabled. The document is
        # committed by now and names its file, so nothing here may fail the
        # upload: the endpoint removes the stored file on any exception from
        # this call, which would leave the committed row pointing at nothing.
        # _try_auto_advance_step already absorbs a refused or failed stage
        # completion; this also covers its re-read of the prospect.
        if step_id:
            try:
                await self._try_auto_advance_step(
                    prospect_id=prospect_id,
                    organization_id=organization_id,
                    step_id=step_id,
                    completed_by=uploaded_by,
                    trigger="document upload",
                    for_step_types={PipelineStepType.DOCUMENT_UPLOAD},
                    action_result={"document_id": doc.id},
                )
            except Exception:
                logger.exception(
                    "Auto-advance after document {} for prospect {} failed",
                    doc.id,
                    prospect_id,
                )

        return doc

    async def applicant_upload_target(
        self, token: str, document_type: str, stage_id: str, *, lock: bool = False
    ) -> Optional[Tuple[ProspectiveMember, str]]:
        """The applicant behind ``token`` and the document they may upload now.

        None wherever the status page would not open or would not offer the
        document, so the endpoint answers 404 and says nothing the page does
        not. ``stage_id`` is the stage whose card the applicant used: a page left
        open while they were moved on must not file under a later stage that
        asks for the same document. Raises ValueError when the document is already on file: one of
        each, because nobody but the department can take a file back out.

        With ``lock`` the applicant's row is held until the caller commits, so
        two uploads of the same document cannot both find it missing. Anything
        pending is committed first: the lock is then the transaction's first
        read, and the count of what is on file sees an upload that finished
        while this one waited. A locking count would see it too, but its gap
        lock on ``prospect_id`` can deadlock two different applicants.
        """
        if lock:
            await self.db.commit()
        prospect = await self._load_prospect_for_status_page(token, lock=lock)
        if prospect is None or prospect.status != ProspectStatus.ACTIVE:
            return None
        step = prospect.current_step
        if (
            step is None
            or str(step.id) != stage_id
            or not self._current_stage_shown(prospect)
        ):
            return None
        wanted = normalize_document_type(document_type)
        name = next(
            (
                offered
                for offered in applicant_document_types(step)
                if normalize_document_type(offered) == wanted
            ),
            None,
        )
        if name is None:
            return None
        if wanted in await self._filed_document_types(prospect, step):
            raise ValueError(
                "The department already has this document. "
                "Contact them if you need to replace it."
            )
        return prospect, name

    async def _filed_document_types(
        self, prospect: ProspectiveMember, step: Any
    ) -> set[str]:
        """What is on file for this stage, as :func:`normalize_document_type`."""
        result = await self.db.execute(
            select(ProspectDocument.document_type).where(
                ProspectDocument.prospect_id == prospect.id,
                ProspectDocument.step_id == step.id,
            )
        )
        return {normalize_document_type(name) for name in result.scalars()}

    async def notify_applicant_document(
        self, prospect: ProspectiveMember, document_type: str
    ) -> None:
        """Email the coordinators and case managers that a document came in.

        The people a follow-up form's notice reaches. After the commit and
        best-effort: the document is on file whether or not this goes out.
        """
        from app.core.config import settings
        from app.services.email_service import EmailService
        from app.services.prospect_assignment_service import ATTENTION_EVENTS

        told: List[str] = []
        try:
            org = await self.db.get(Organization, prospect.organization_id)
            if org is None:
                return
            recipients = recipients_for(
                await self._withdrawal_notice_recipients(str(org.id)),
                EmailKind.MEMBERSHIP_ADMIN,
                department_required_kinds(org),
            )
            if not recipients:
                logger.warning(
                    "No coordinator to notify of a document from prospect {}",
                    prospect.id,
                )
            email_service = EmailService(org)
            for user in recipients:
                if await email_service.send_applicant_needs_attention_email(
                    to_email=user.email,
                    recipient_name=user.full_name,
                    applicant_name=prospect.full_name,
                    event_summary=ATTENTION_EVENTS["document_received"].format(
                        applicant=prospect.full_name, detail=document_type
                    ),
                    applicant_url=f"{settings.FRONTEND_URL}/prospective-members",
                    db=self.db,
                    organization_id=str(org.id),
                ):
                    told.append(str(user.id))
        except Exception:
            logger.exception(
                "Failed to notify coordinators of a document from prospect {}",
                prospect.id,
            )
        await ProspectAssignmentService(self.db).notify_case_managers(
            prospect, "document_received", detail=document_type, already_told=told
        )

    async def delete_prospect_document(
        self,
        document_id: str,
        prospect_id: str,
        organization_id: str,
        deleted_by: Optional[str] = None,
    ) -> bool:
        """Delete a prospect document"""
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return False

        query = select(ProspectDocument).where(
            and_(
                ProspectDocument.id == document_id,
                ProspectDocument.prospect_id == prospect_id,
            )
        )
        result = await self.db.execute(query)
        doc = result.scalars().first()
        if not doc:
            return False

        # The file goes only after the row's delete has committed, and the
        # commit carries a pending_file_deletions row naming it.
        #
        # Removing the file first, as this did, kept the row as the record of
        # a PII file still to remove when the removal failed, but a COMMIT
        # that failed after the removal (a connection or server lost
        # mid-commit, or the process killed) left the row naming a file that
        # was gone. The queued row now does the recording: it commits with the
        # delete, so a failed commit leaves the row, the file and no queue
        # entry, and a removal that fails after the commit leaves the queued
        # row for the hourly PendingFileDeletionSweep instead of a file
        # nothing records. A file another row still names is kept.
        #
        # A stored path outside this organization's subtree is never queued
        # or unlinked: the row goes, the foreign file stays where it is.
        queued: List[str] = []
        stored_path = doc.file_path
        if stored_path:
            confined = prospect_document_path(stored_path, organization_id)
            if confined is None:
                logger.warning(
                    "Not removing prospect document {}: stored path is outside "
                    "organization {}'s storage",
                    document_id,
                    organization_id,
                )
            else:
                queued = enqueue_pending_file_deletions(
                    self.db,
                    str(organization_id),
                    {confined: StorageArea.APPLICANTS},
                    PendingDeletionReason.PROSPECT_DOCUMENT_DELETED,
                )

        await self._log_activity(
            prospect_id=prospect_id,
            action="document_deleted",
            details={"document_type": doc.document_type, "file_name": doc.file_name},
            performed_by=deleted_by,
        )
        await self.db.delete(doc)
        await self.db.commit()

        await self._remove_queued_document_file(queued, organization_id, document_id)
        return True

    async def _remove_queued_document_file(
        self, ids: List[str], organization_id: str, document_id: str
    ) -> None:
        """Remove the file *ids* queued, once the document's delete committed.

        Never raises: what cannot be removed stays queued for the hourly
        sweep, and a failure here must not turn a completed delete into an
        error response.
        """
        if not ids:
            return
        removal = await pending_file_deletions.process(
            self.db, str(organization_id), ids, areas=(StorageArea.APPLICANTS,)
        )
        try:
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            logger.exception(
                "Could not record the file removal after deleting prospect "
                "document {}",
                document_id,
            )
            return
        if removal.not_deleted:
            logger.warning(
                "File of deleted prospect document {} left queued for the sweep",
                document_id,
            )

    # =========================================================================
    # Election Package Management
    # =========================================================================

    async def get_election_package(
        self,
        prospect_id: str,
        organization_id: str,
        *,
        lock_for_update: bool = False,
    ) -> Optional[ProspectElectionPackage]:
        """Get the election package for a prospect.

        ``lock_for_update`` makes this the locking read a status-changing
        caller (assign_package_to_election) must use — see CLAUDE.md
        Pitfall #27: the row has to be locked *and* the check that decides
        whether to write has to be the locking read itself, not a plain
        SELECT taken before the lock.
        """
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return None

        query = (
            select(ProspectElectionPackage)
            .where(ProspectElectionPackage.prospect_id == prospect_id)
            .order_by(ProspectElectionPackage.created_at.desc())
            .limit(1)
        )
        if lock_for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        return result.scalars().first()

    async def create_election_package(
        self,
        prospect_id: str,
        organization_id: str,
        pipeline_id: Optional[str] = None,
        step_id: Optional[str] = None,
        coordinator_notes: Optional[str] = None,
        package_config: Optional[Dict[str, Any]] = None,
        created_by: Optional[str] = None,
    ) -> Optional[ProspectElectionPackage]:
        """Create, or regenerate, the election package for a prospect.

        Regenerating replaces: any draft or ready package the prospect
        already has is deleted in the same transaction (MP-10, owner decision
        2026-10-05), so each application holds at most one package still
        being assembled, however often it is regenerated. Packages already
        on a ballot or decided are election history and are left alone.
        """
        # The prospect row lock serializes two regenerations of one applicant
        # (CLAUDE.md Pitfall #27): without it both read "nothing to replace"
        # and both insert, which is the unbounded growth MP-10 closes.
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            return None

        # A package is the material the membership votes on. Building one for
        # an application that has already been closed puts a rejected or
        # withdrawn applicant in front of the members for a vote.
        _assert_open(prospect, "put forward for election")

        # MP-5: validate any client-supplied pipeline_id / step_id are in-org
        # and consistent, so the package can't persist a foreign/dangling FK.
        effective_pipeline = prospect.pipeline
        if pipeline_id and str(pipeline_id) != str(prospect.pipeline_id or ""):
            effective_pipeline = await self.get_pipeline(
                str(pipeline_id), organization_id
            )
            if not effective_pipeline:
                raise ValueError("Pipeline does not belong to this organization")
        if step_id:
            steps = effective_pipeline.steps if effective_pipeline else []
            if not any(str(s.id) == str(step_id) for s in steps):
                raise ValueError("Step does not belong to the selected pipeline")

        # The election-vote stage's config.package_fields (ElectionVoteConfig
        # on the frontend) lets a coordinator opt specific PII out of the
        # snapshot — but nothing on the backend ever read it, so every flag
        # was silently ignored and the full set was captured regardless
        # (CLAUDE.md Pitfall #19: a config switch shipped with no reader).
        # A step whose config was never touched has no package_fields key at
        # all, so `package_fields is None` here preserves the prior
        # capture-everything behavior for every pipeline that hasn't
        # configured this — this only takes effect where a coordinator has
        # actually saved field choices.
        #
        # Resolved from a step, never trusted as *given* by the client:
        # step_id is optional and, even when supplied, is only checked above
        # for being *some* step of the (also client-overridable)
        # effective_pipeline — not for being an election_vote step at all.
        # Trusting it directly let a caller silently defeat a coordinator's
        # configured PII minimization just by omitting step_id or naming a
        # different step, with no error and no sign anything was skipped
        # (MP-08 pass 4 Codex).
        #
        # Preferred source: prospect.current_step. `current_step_id` is
        # server-only — set by create_prospect/advance_prospect/regress_prospect,
        # protected from the generic update path (_PROSPECT_PROTECTED_FIELDS)
        # — so it names the stage the applicant has actually, currently
        # reached with nothing here for a client to steer. That distinction
        # matters once a pipeline has *more than one* election_vote step
        # (add_step has no uniqueness constraint on step_type, so this is a
        # reachable configuration): the first-found step below can be an
        # earlier, more permissive stage than the one this package is
        # actually for, silently over-capturing PII the applicant's real
        # stage was configured to exclude (MP-08 round 2 Codex).
        election_step = None
        current_step = prospect.current_step
        effective_steps = effective_pipeline.steps if effective_pipeline else []
        if (
            current_step is not None
            and current_step.step_type == PipelineStepType.ELECTION_VOTE
            and any(str(s.id) == str(current_step.id) for s in effective_steps)
        ):
            election_step = current_step

        # MP-08 pass 4 round 2 (Codex, second finding): a caller reads the
        # applicant's stage, then makes a *separate* request to create the
        # package, naming that stage as step_id (the frontend store's
        # advanceApplicant did this until stage entry began creating packages
        # server-side; the drawer's Create package action still does) —
        # between those two requests, current_step can change again
        # (a regression, or another advance landing in the gap). If that
        # happens, the policy above would already be resolved from the new
        # current_step while the package below still stored the *request's*
        # stale step_id verbatim — labeling the package for one stage while a
        # different stage's package_fields actually governed the snapshot.
        # Reject rather than silently mixing the two: this only fires when a
        # step_id was supplied AND current_step is itself the election_vote
        # step whose policy just governed (never for the "named step isn't
        # the pipeline's election step" case the pass-4 tests cover, and
        # never when step_id is omitted). The caller re-fetches and retries,
        # which is correct — the applicant genuinely moved.
        # `current_step is not None` matters: an applicant whose stage was
        # deleted has neither, and `None is None` would otherwise fire this.
        if (
            current_step is not None
            and election_step is current_step
            and step_id is not None
            and str(step_id) != str(current_step.id)
        ):
            raise ValueError(
                "The applicant's pipeline stage changed since this request "
                "was made. Refresh the applicant and try again."
            )

        # MP-08 pass 4 round 4 (Codex): before guessing by sort_order, prefer
        # a caller-supplied step_id if it names an election_vote step of
        # this exact pipeline — a check not performed above. MP-5 already
        # confirmed step_id belongs to the pipeline; it never checked
        # step_type, so the guess below used to discard that validated
        # information even when it was the one signal actually naming the
        # stage this package is for. This matters for the same race MP-24
        # guards on the current_step-governed side: the frontend caller sends
        # step_id as the election_vote stage the applicant is on, and if an
        # advance moves current_step
        # past every election_vote stage before this request lands, the old
        # fallback discarded that step_id and guessed whichever
        # election_vote step sorts first — which can be an earlier, more
        # permissive stage than the one the applicant, and this request,
        # actually just passed through. A step_id naming a real, in-pipeline
        # step of the *wrong* type (the pass-4 "wrong step_id" case) is left
        # alone here and still falls through to the guess below — this only
        # trusts step_id once it is confirmed to be an election_vote step,
        # never merely because MP-5 accepted it as *some* step of the
        # pipeline.
        if election_step is None and step_id is not None:
            named_step = next(
                (s for s in effective_steps if str(s.id) == str(step_id)),
                None,
            )
            if (
                named_step is not None
                and named_step.step_type == PipelineStepType.ELECTION_VOTE
            ):
                election_step = named_step

        # Neither the prospect's current step nor a type-checked step_id
        # identifies an election_vote step — e.g. a package requested after
        # the applicant already advanced past every vote stage, or under a
        # pipeline_id override. With one such stage in the pipeline there is
        # nothing to guess, and the lookup below is exact. With more than
        # one, picking by sort_order could let an earlier, more permissive
        # stage's package_fields govern a package meant for a stricter one,
        # so the caller must name the stage instead (MP-26, owner decision
        # 2026-10-05: require step_id only in this case, 422 otherwise).
        if election_step is None:
            election_stage_count = sum(
                1
                for s in effective_steps
                if s.step_type == PipelineStepType.ELECTION_VOTE
            )
            if election_stage_count > 1:
                raise ElectionStageAmbiguousError(
                    "This pipeline has more than one election vote stage and "
                    "the applicant is not on any of them. Choose which "
                    "election vote stage this package is for."
                )
            election_step = next(
                (
                    s
                    for s in effective_steps
                    if s.step_type == PipelineStepType.ELECTION_VOTE
                    and isinstance(s.config, dict)
                    and isinstance(s.config.get("package_fields"), dict)
                ),
                None,
            )

        # MP-10: regenerating replaces the package still being assembled
        # rather than stacking another PII-bearing snapshot beside it. Only
        # draft/ready packages go — a package on a ballot or already decided
        # is the record of a vote, and the system statuses guard it the same
        # way update_election_package does. Locking read: Pitfall #27.
        replaced_result = await self.db.execute(
            select(ProspectElectionPackage)
            .where(
                ProspectElectionPackage.prospect_id == prospect.id,
                ProspectElectionPackage.status.in_(
                    sorted(ELECTION_PACKAGE_CALLER_STATUSES)
                ),
            )
            .order_by(ProspectElectionPackage.created_at.desc())
            .with_for_update()
        )
        replaced = list(replaced_result.scalars().all())
        if replaced:
            # What a coordinator typed is not part of the snapshot being
            # refreshed, so it survives the regenerate unless the request
            # supplies its own. Deep-copied: Pitfall #12.
            newest = replaced[0]
            if coordinator_notes is None:
                coordinator_notes = newest.coordinator_notes
            carried_config = copy.deepcopy(newest.package_config or {})
            carried_config.update(package_config or {})
            package_config = carried_config
            for old in replaced:
                await self.db.delete(old)
            await self.db.flush()

        pkg = await self._stage_election_package(
            prospect,
            election_step,
            pipeline_id=pipeline_id or prospect.pipeline_id,
            step_id=step_id,
            coordinator_notes=coordinator_notes,
            package_config=package_config,
            created_by=created_by,
            activity_details=(
                {"replaced_package_ids": [str(old.id) for old in replaced]}
                if replaced
                else None
            ),
        )

        await self.db.commit()
        # `created_at` / `updated_at` are server-side defaults, so the INSERT
        # leaves them expired. The endpoint serialises this object through a
        # response_model that requires both, and Pydantic's attribute read is
        # synchronous — the lazy reload it triggers raises MissingGreenlet and
        # the POST 500s on a package it did create. Load them here instead.
        await self.db.refresh(pkg)
        return pkg

    async def _stage_election_package(
        self,
        prospect: ProspectiveMember,
        election_step: Optional[MembershipPipelineStep],
        *,
        pipeline_id: Optional[str],
        step_id: Optional[str],
        coordinator_notes: Optional[str] = None,
        package_config: Optional[Dict[str, Any]] = None,
        created_by: Optional[str] = None,
        activity_details: Optional[Dict[str, Any]] = None,
    ) -> ProspectElectionPackage:
        """Build an election package and add it to the session, uncommitted.

        The one place a package's snapshot is assembled, shared by the
        explicit endpoint (:meth:`create_election_package`) and stage entry
        (:meth:`ensure_election_package_on_entry`), so the two cannot drift in
        what they capture. ``election_step`` is the stage whose
        ``package_fields`` govern the snapshot; resolving it is the caller's
        job, because the two callers know it in different ways. The caller
        owns the commit.
        """
        package_fields: Optional[Dict[str, Any]] = None
        if (
            election_step
            and isinstance(election_step.config, dict)
            and isinstance(election_step.config.get("package_fields"), dict)
        ):
            package_fields = election_step.config["package_fields"]

        def _field_enabled(key: str, default: bool) -> bool:
            if package_fields is None:
                return True
            value = package_fields.get(key, default)
            return bool(value) if isinstance(value, bool) else default

        include_documents = _field_enabled("include_documents", True)
        include_stage_history = _field_enabled("include_stage_history", True)

        # Eagerly load documents so the snapshot captures attached files —
        # skipped entirely when the stage config excludes them.
        documents: List[ProspectDocument] = []
        if include_documents:
            doc_query = (
                select(ProspectDocument)
                .where(ProspectDocument.prospect_id == prospect.id)
                .order_by(ProspectDocument.created_at)
            )
            doc_result = await self.db.execute(doc_query)
            documents = list(doc_result.scalars().all())

        # Build stage history from completed step progress, in pipeline order —
        # `step_progress` comes back in whatever order the database hands it
        # over, which put the stages of an election package's summary in an
        # arbitrary sequence for the members reading it before a vote.
        #
        # Read from the database rather than ``prospect.step_progress``: when
        # the package is made on stage entry (:meth:`ensure_election_package_on_entry`)
        # the completion that moved the applicant was staged in this very
        # transaction, and a progress row created there is not in the loaded
        # collection — the stage they had just finished would be missing from
        # the history the members read. The flush makes it visible to the read.
        stage_history: List[Dict[str, Any]] = []
        if include_stage_history:
            await self.db.flush()
            progress_result = await self.db.execute(
                select(ProspectStepProgress)
                .where(ProspectStepProgress.prospect_id == prospect.id)
                .options(selectinload(ProspectStepProgress.step))
            )
            for sp in sorted(
                progress_result.scalars().all(),
                key=lambda p: (p.step.sort_order if p.step else 0, p.created_at),
            ):
                if sp.status == StepProgressStatus.COMPLETED and sp.step:
                    stage_history.append(
                        {
                            "stage_name": sp.step.name,
                            "completed_at": (
                                str(sp.completed_at) if sp.completed_at else None
                            ),
                        }
                    )

        # Build applicant snapshot — capture all relevant prospect data so
        # the election package is self-contained even if the prospect record
        # is later modified. Fields with a package_fields toggle (email,
        # phone, address, date of birth, documents, stage history) are
        # included per that configuration; fields with no toggle on the
        # stage-config UI (name, interest reason, notes, ...) are always
        # captured, unaffected by this.
        snapshot: Dict[str, Any] = {
            "first_name": prospect.first_name,
            "last_name": prospect.last_name,
            "interest_reason": prospect.interest_reason,
            "referral_source": prospect.referral_source,
            "desired_membership_type": prospect.desired_membership_type,
            "notes": prospect.notes,
            "created_at": str(prospect.created_at) if prospect.created_at else None,
            "documents": [
                {
                    "name": doc.file_name,
                    "document_type": doc.document_type,
                }
                for doc in documents
            ],
            "stage_history": stage_history,
        }
        if _field_enabled("include_email", True):
            snapshot["email"] = prospect.email
        if _field_enabled("include_phone", False):
            snapshot["phone"] = prospect.phone
            snapshot["mobile"] = prospect.mobile
        if _field_enabled("include_address", False):
            snapshot["address_street"] = prospect.address_street
            snapshot["address_city"] = prospect.address_city
            snapshot["address_state"] = prospect.address_state
            snapshot["address_zip"] = prospect.address_zip
        if _field_enabled("include_date_of_birth", False):
            snapshot["date_of_birth"] = (
                str(prospect.date_of_birth) if prospect.date_of_birth else None
            )
        # Only when the stage asks for it: a stage configured before this
        # setting existed has no package_fields to say so, and _field_enabled
        # reads that as "everything" -- which must not start copying answers
        # into packages that never carried them.
        if (
            package_fields is not None
            and package_fields.get("include_follow_up_answers") is True
        ):
            from app.services.follow_up_form_service import FollowUpFormService

            snapshot["follow_up_forms"] = await FollowUpFormService(
                self.db
            ).package_answers(str(prospect.id), str(prospect.organization_id))

        pkg = ProspectElectionPackage(
            id=generate_uuid(),
            prospect_id=prospect.id,
            pipeline_id=pipeline_id,
            step_id=step_id,
            status="draft",
            applicant_snapshot=snapshot,
            coordinator_notes=coordinator_notes,
            package_config=package_config or {},
        )
        self.db.add(pkg)

        await self._log_activity(
            prospect_id=prospect.id,
            action="election_package_created",
            details={"package_id": pkg.id, **(activity_details or {})},
            performed_by=created_by,
        )
        return pkg

    async def _send_follow_up_on_entry(
        self, prospect: ProspectiveMember, step: Optional[MembershipPipelineStep]
    ) -> bool:
        """Email the follow-up form of a Follow-up Form stage just entered.

        Called beside ensure_election_package_on_entry on every path onto a
        stage, so the applicant gets the link however they arrive. Only the
        first arrival sends; the stage stays open until the applicant submits
        (FollowUpFormService.submit). Returns True when a request was written,
        for a caller that commits on its own.
        """
        if step is None or effective_step_type(step) != PipelineStepType.FOLLOW_UP_FORM:
            return False
        from app.services.follow_up_form_service import FollowUpFormService

        await self.db.flush()
        request, _ = await FollowUpFormService(self.db).send_for_stage(
            prospect, step, only_if_unsent=True
        )
        return request is not None

    # The stages that wait on people other than the coordinators, so arriving
    # at one is news to the applicant's case managers.
    _CASE_MANAGER_ENTRY_NOTICES = {
        PipelineStepType.INTERVIEW_REQUIREMENT: "interview_stage",
        PipelineStepType.MULTI_APPROVAL: "approval_stage",
    }

    async def _notify_case_managers_on_entry(
        self, prospect: ProspectiveMember, step: Optional[MembershipPipelineStep]
    ) -> int:
        """Tell the applicant's case managers they reached an interview or
        sign-off stage, and ask their interviewers to interview them at an
        interview stage.

        Called beside _send_follow_up_on_entry on every path that moves an
        existing applicant onto a stage. Creation is not one of them: nobody
        can be assigned to an applicant before the applicant exists. Sent
        within the entry, as the stage's own emails are; best-effort, so a
        mail failure never undoes the move. A member who is both interviewer
        and case manager gets the interview request only: it is the more
        specific ask. Returns how many case managers were told.
        """
        if step is None:
            return 0
        step_type = effective_step_type(step)
        event = self._CASE_MANAGER_ENTRY_NOTICES.get(step_type)
        if event is None or prospect.status != ProspectStatus.ACTIVE:
            return 0
        assignments = ProspectAssignmentService(self.db)
        asked: List[str] = []
        if step_type == PipelineStepType.INTERVIEW_REQUIREMENT:
            asked = await assignments.notify_interviewers(
                prospect, str(step.id), step.name
            )
        return await assignments.notify_case_managers(
            prospect, event, detail=step.name, already_told=asked
        )

    async def ensure_election_package_on_entry(
        self,
        prospect: ProspectiveMember,
        step: Optional[MembershipPipelineStep],
        created_by: Optional[str] = None,
    ) -> Optional[ProspectElectionPackage]:
        """Create the package for an Election Vote stage the applicant just entered.

        Called by every path that moves ``current_step_id`` — the advance
        inside :meth:`complete_step` (single advance, bulk advance, skip, an
        approver's sign-off, an integration auto-advance), Back, placing a
        stageless applicant, a stage deletion's fallback, and creation on a
        pipeline whose first stage is a vote. It used to be created only by
        the frontend store after a single Advance click, in a separate
        request, so every other route onto the stage left the applicant with
        nothing to put on a ballot. Deciding it here makes the arrival and the
        package one transaction, whatever moved the applicant.

        Idempotent per applicant and stage: a package already made for this
        stage — or one with no stage recorded, which predates step tracking
        or lost its stage to a deletion — is left alone, so moving back and
        forth across the vote never stacks up drafts. A second vote on the
        same stage is a coordinator's decision and goes through the explicit
        endpoint. The caller holds the prospect row lock (or has just created
        the row), and the existence check is itself a locking read, so two
        movements of one applicant cannot both decide there is none
        (CLAUDE.md Pitfall #27).

        Returns the staged package, or None when there was nothing to do; the
        caller commits.
        """
        if step is None or step.step_type != PipelineStepType.ELECTION_VOTE:
            return None
        # A closed application is not put in front of the members; the
        # explicit endpoint refuses the same (see _assert_open there). Entry
        # paths already require an active applicant, so this is a backstop.
        if prospect.status in CLOSED_PROSPECT_STATUSES:
            return None

        existing = await self.db.execute(
            select(ProspectElectionPackage.id)
            .where(
                ProspectElectionPackage.prospect_id == prospect.id,
                or_(
                    ProspectElectionPackage.step_id == step.id,
                    ProspectElectionPackage.step_id.is_(None),
                ),
            )
            .limit(1)
            .with_for_update()
        )
        if existing.scalars().first() is not None:
            return None

        return await self._stage_election_package(
            prospect,
            step,
            pipeline_id=prospect.pipeline_id,
            step_id=str(step.id),
            created_by=created_by,
            activity_details={"step_id": str(step.id), "trigger": "stage_entered"},
        )

    _ELECTION_PKG_PROTECTED_FIELDS = frozenset(
        {
            "id",
            "prospect_id",
            "pipeline_id",
            "election_id",
            "created_at",
            "updated_at",
            "prospect",
            "pipeline",
            "step",
        }
    )

    async def update_election_package(
        self,
        prospect_id: str,
        organization_id: str,
        updates: Dict[str, Any],
        updated_by: Optional[str] = None,
    ) -> Optional[ProspectElectionPackage]:
        """Update an election package for a prospect"""
        # Locked for the same reason as assign_package_to_election (CLAUDE.md
        # Pitfall #27): the state-machine check just below reads pkg.status
        # to decide whether the write is allowed, so the read and the
        # decision must be the same locking statement. An unlocked read here
        # would let this method's status reset (e.g. "added_to_ballot" ->
        # "ready") race a concurrent assign, validating against a stale
        # snapshot of pkg.status and reopening the exact compounding
        # scenario that state-machine check exists to prevent.
        pkg = await self.get_election_package(
            prospect_id, organization_id, lock_for_update=True
        )
        if not pkg:
            return None

        applied = dict(updates)

        # ELECTION_PACKAGE_SYSTEM_STATUSES are derived, not chosen (see the
        # constant's docstring above) — this generic update must not become
        # a second, unguarded path to set or clear them, the same class of
        # bug MP-9 fixed for ProspectStatus.TRANSFERRED. Without this, a
        # caller could reset an already-assigned package from
        # "added_to_ballot" back to "ready" and call assign again, landing
        # the same applicant on a second ballot with no race required.
        if applied.get("status") is not None:
            if (
                applied["status"] not in ELECTION_PACKAGE_CALLER_STATUSES
                or pkg.status in ELECTION_PACKAGE_SYSTEM_STATUSES
            ):
                raise ValueError(
                    "Package status can only be set to 'draft' or 'ready' "
                    "here. 'added_to_ballot', 'elected' and 'not_elected' "
                    "are set automatically — by assigning the package to an "
                    "election or tallying the vote — and cannot be set or "
                    "reverted through this update."
                )

        if isinstance(applied.get("package_config"), dict):
            # Merge into existing config to avoid wiping previously stored
            # keys (documents, stage_summary, etc.) — a partial config dict
            # adds to what is there rather than replacing it. An explicit
            # null still falls through to apply_updates and clears the column.
            merged = copy.deepcopy(pkg.package_config or {})
            merged.update(applied["package_config"])
            applied["package_config"] = merged

        # Checked here and not only on the ballot: once the package is ready
        # its editor is gone, so a refusal at assignment came too late for the
        # coordinator to shorten the statement.
        _ballot_statement(applied.get("package_config", pkg.package_config))

        apply_updates(pkg, applied, skip=self._ELECTION_PKG_PROTECTED_FIELDS)

        await self._log_activity(
            prospect_id=prospect_id,
            action="election_package_updated",
            details={"updates": list(updates.keys())},
            performed_by=updated_by,
        )

        await self.db.commit()
        await self.db.refresh(pkg)
        return pkg

    async def list_election_packages(
        self,
        organization_id: str,
        pipeline_id: Optional[str] = None,
        status_filter: Optional[str] = None,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
        include_closed: bool = False,
    ) -> List[ProspectElectionPackage]:
        """List election packages, optionally filtered by pipeline and status.

        Packages belonging to closed applications are omitted unless
        ``include_closed`` is set. This list is what an election officer picks
        a ballot from, so a rejected applicant's still-"ready" package
        appearing in it is an invitation to hold a vote on somebody the
        department already declined.
        """
        query = (
            select(ProspectElectionPackage)
            .join(
                ProspectiveMember,
                ProspectElectionPackage.prospect_id == ProspectiveMember.id,
            )
            .where(ProspectiveMember.organization_id == organization_id)
        )
        if not include_closed:
            query = query.where(
                ProspectiveMember.status.notin_(sorted(CLOSED_PROSPECT_STATUSES))
            )
        query = self._apply_prospect_exclusions(query, exclude_prospect_ids)
        if pipeline_id:
            query = query.where(ProspectElectionPackage.pipeline_id == pipeline_id)
        if status_filter:
            query = query.where(ProspectElectionPackage.status == status_filter)

        query = query.order_by(ProspectElectionPackage.created_at.desc())
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _stage_pass_rule(
        self, step_id: Optional[str], organization_id: str
    ) -> Tuple[Optional[str], Optional[int]]:
        """The victory condition and percentage an election-vote stage sets.

        ``(None, None)`` — "use the election's rule" — when the package has no
        stage, the stage is gone or is not a vote stage, or its stored rule is
        not one the tally knows. ``threshold`` is excluded because the stage
        cannot supply the vote count it needs. The stage's voting method is
        deliberately not returned: a membership item is a Yes/No question,
        one answer per voter whatever the method, and an ``approval`` method
        on it would make the paper tally treat the whole ballot as
        multi-select.
        """
        if not step_id:
            return None, None
        result = await self.db.execute(
            select(MembershipPipelineStep)
            .join(
                MembershipPipeline,
                MembershipPipeline.id == MembershipPipelineStep.pipeline_id,
            )
            .where(
                MembershipPipelineStep.id == step_id,
                MembershipPipeline.organization_id == organization_id,
            )
        )
        step = result.scalars().first()
        if not step or step.step_type != PipelineStepType.ELECTION_VOTE:
            return None, None
        stage = step.config or {}
        condition = stage.get("victory_condition")
        if condition not in VALID_VICTORY_CONDITIONS or condition == "threshold":
            return None, None
        if condition != "supermajority":
            return condition, None
        # The stage editor shows 67 when no percentage was typed, so that is
        # the bar the coordinator saw and saved. A stored value that is not a
        # whole percentage is refused rather than replaced: swapping a saved
        # 75.5 for 67 would carry an applicant the stage meant to stop.
        percentage = _vote_stage_percentage(stage.get("victory_percentage"))
        return condition, 67 if percentage is None else percentage

    async def assign_package_to_election(
        self,
        prospect_id: str,
        organization_id: str,
        election_id: str,
        assigned_by: Optional[str] = None,
    ) -> ProspectElectionPackage:
        """Assign a ready election package to a draft election as a ballot item.

        Creates a membership_approval ballot item from the package snapshot
        and appends it to the election's ballot_items JSON. Updates the
        package status to 'added_to_ballot' and links it to the election.

        Raises ValueError if the package is not ready or the election is
        not in DRAFT status.

        Locking: two concurrent assignment calls for the same package (to
        the same election or, worse, two different ones) would otherwise
        both read status == "ready" before either commits, and both append
        a ballot item — landing the applicant on two ballots with the
        second write to pkg.election_id silently overwriting the first
        (CLAUDE.md Pitfall #27). The package row is the one thing both
        calls contend on, so it is locked here and the "ready" check below
        runs against that locked read rather than a plain SELECT taken
        before the lock.
        """
        # The applicant first: withdrawing or rejecting them locks that row
        # and then looks for a package on a ballot, so without this an
        # assignment landing in between put a closed application to a vote.
        prospect = await self.get_prospect(
            prospect_id, organization_id, lock_for_update=True
        )
        if not prospect:
            raise ValueError("Prospect not found")
        pkg = await self.get_election_package(
            prospect_id, organization_id, lock_for_update=True
        )
        if not pkg:
            raise ValueError("Election package not found")

        # The package's own status is not enough: it is a snapshot taken when
        # the applicant reached the election stage, and it stays "ready" after
        # the application is closed. Without this, a rejected applicant could
        # still be added to a ballot and voted on.
        _assert_open(prospect, "added to a ballot")

        if pkg.status != "ready":
            raise ValueError(
                "Mark this election package as ready before adding it to a ballot."
                if pkg.status == "draft"
                else "This election package has already been added to a ballot."
            )

        # Also lock the election row: two different packages assigned to the
        # same election concurrently would otherwise race the same
        # read-modify-write on ballot_items, and the loser's ballot item
        # would be silently lost to the last commit rather than appended.
        election_result = await self.db.execute(
            select(Election)
            .where(
                Election.id == election_id,
                Election.organization_id == organization_id,
            )
            .with_for_update()
        )
        election = election_result.scalars().first()
        if not election:
            raise ValueError("Election not found")
        if election.status != ElectionStatus.DRAFT:
            raise ValueError("Election must be in DRAFT status to add ballot items")

        snapshot = pkg.applicant_snapshot or {}
        first_name = snapshot.get("first_name", "")
        last_name = snapshot.get("last_name", "")
        full_name = f"{first_name} {last_name}".strip() or "Applicant"
        membership_type = (
            snapshot.get("desired_membership_type", "regular") or "regular"
        )

        # Build a ballot item title from the appropriate template
        if membership_type == "administrative":
            title = f"Accept {full_name} as Administrative Member"
            description = (
                f"Vote to accept {full_name} into the organization "
                f"as an administrative member."
            )
            eligible_voter_types = ["all"]
        else:
            title = f"Approve {full_name} for Membership"
            description = (
                f"Vote to accept {full_name} into the organization as a new member."
            )
            eligible_voter_types = ["regular", "life"]

        # Use stage config overrides if available
        config = pkg.package_config or {}
        recommended = config.get("recommended_ballot_item") or {}
        # What the coordinator wrote for voters, in place of the stock sentence.
        statement = _ballot_statement(config)
        if recommended.get("victory_condition"):
            victory_condition = recommended.get("victory_condition")
            victory_percentage = recommended.get("victory_percentage")
        else:
            # The vote stage is where a coordinator sets how an applicant
            # carries, and nothing copies that onto the package — so without
            # this the item reached the ballot with no rule and the tally fell
            # back to the election's, letting a two-thirds stage pass on a
            # plurality. Read when the item is built, so the ballot carries
            # the rule in force when the applicant was put on it.
            victory_condition, victory_percentage = await self._stage_pass_rule(
                pkg.step_id, organization_id
            )
        ballot_item_id = f"{APPLICANT_ITEM_ID_PREFIX}{pkg.id[:8]}_{generate_uuid()[:8]}"

        ballot_item = {
            "id": ballot_item_id,
            "type": "membership_approval",
            "title": recommended.get("title") or title,
            "description": recommended.get("description") or statement or description,
            "eligible_voter_types": (
                recommended.get("eligible_voter_types") or eligible_voter_types
            ),
            "vote_type": "approval",
            "require_attendance": recommended.get("require_attendance", True),
            "victory_condition": victory_condition,
            "victory_percentage": victory_percentage,
            "voting_method": recommended.get("voting_method"),
            "prospect_package_id": pkg.id,
        }

        # Append to election's ballot_items JSON (deep-copy to avoid
        # SQLAlchemy change-tracking issues with shared references).
        existing_items = copy.deepcopy(election.ballot_items or [])
        existing_items.append(ballot_item)
        election.ballot_items = existing_items

        # Link the package to this election and advance status
        pkg.election_id = election_id
        pkg.status = "added_to_ballot"
        updated_config = copy.deepcopy(pkg.package_config or {})
        updated_config["ballot_item_id"] = ballot_item_id
        if statement and ballot_item["description"] == statement:
            # What anonymizing the member has to take off the ballot again. Kept
            # apart from supporting_statement, which can still be edited.
            updated_config["ballot_statement"] = statement
        updated_config["assigned_by"] = assigned_by
        updated_config["assigned_at"] = datetime.now(timezone.utc).isoformat()
        pkg.package_config = updated_config

        await self._log_activity(
            prospect_id=prospect_id,
            action="election_package_assigned",
            details={
                "package_id": pkg.id,
                "election_id": election_id,
                "election_title": election.title,
                "ballot_item_id": ballot_item_id,
            },
            performed_by=assigned_by,
        )

        await self.db.commit()
        await self.db.refresh(pkg)
        return pkg

    # =========================================================================
    # Public Status Check
    # =========================================================================

    # Status tokens expire after 30 days to limit exposure if leaked.
    _STATUS_TOKEN_TTL_DAYS = 30

    # An applicant may withdraw only an application that is still open. An
    # approved one is the department's decision awaiting conversion, and the
    # closed statuses have nothing left to withdraw from.
    _SELF_WITHDRAWABLE_STATUSES = frozenset(
        {ProspectStatus.ACTIVE.value, ProspectStatus.ON_HOLD.value}
    )

    def _status_token_usable(self, prospect: ProspectiveMember) -> bool:
        """Whether ``prospect``'s status token may still unlock the public page.

        Shared by the read and the withdrawal so the two cannot disagree about
        which links are live: an expired token, or a page that is switched
        off for this applicant (see ``public_status_enabled_for``), grants
        neither.  Requires ``prospect.pipeline.steps`` loaded.
        """
        if prospect.status_token_created_at:
            age = datetime.now(timezone.utc) - prospect.status_token_created_at
            if age > timedelta(days=self._STATUS_TOKEN_TTL_DAYS):
                logger.info(
                    f"Status token for prospect {prospect.id} expired "
                    f"({age.days} days old)"
                )
                return False

        return public_status_enabled_for(prospect)

    @classmethod
    def _can_self_withdraw(cls, prospect: ProspectiveMember) -> bool:
        status = getattr(prospect.status, "value", prospect.status)
        return status in cls._SELF_WITHDRAWABLE_STATUSES

    async def withdraw_prospect_by_token(
        self, token: str, reason: Optional[str] = None
    ) -> Optional[ProspectiveMember]:
        """Withdraw the application behind a public status token, at the
        applicant's own request.

        Returns None when the token would not unlock the status page (unknown,
        expired, or the pipeline is not public), so the endpoint answers 404
        exactly as the read does. Raises ValueError when the application is no
        longer open.

        The row is locked for the reason set_prospect_status locks it: the
        status guard below must not read a snapshot older than a concurrent
        transfer or coordinator decision, or this write would clobber it.
        """
        result = await self.db.execute(
            select(ProspectiveMember)
            .where(
                ProspectiveMember.status_token_hash
                == ProspectiveMember.hash_status_token(token)
            )
            .options(
                selectinload(ProspectiveMember.pipeline).selectinload(
                    MembershipPipeline.steps
                ),
                selectinload(ProspectiveMember.current_step),
            )
            .with_for_update()
        )
        prospect = result.scalars().first()
        if not prospect or not self._status_token_usable(prospect):
            return None

        if not self._can_self_withdraw(prospect):
            raise ValueError(
                "This application is no longer open, so it cannot be withdrawn. "
                "Please contact the department."
            )

        await self._apply_status_change(
            prospect,
            ProspectStatus.WITHDRAWN,
            changed_by=None,
            reason=reason,
            bulk=False,
            by_applicant=True,
        )
        await self.db.commit()
        told = await self._notify_coordinators_of_withdrawal(prospect, reason)
        await ProspectAssignmentService(self.db).notify_case_managers(
            prospect, "withdrew", already_told=told
        )
        await self._confirm_withdrawal_to_applicant(prospect)
        return prospect

    # The seeded positions whose holders run the applicant pipeline.
    _MEMBERSHIP_COORDINATOR_SLUGS = frozenset(
        {"membership_coordinator", "assistant_membership_coordinator"}
    )

    async def _withdrawal_notice_recipients(self, organization_id: str) -> List[User]:
        """Members to tell that an applicant withdrew.

        Holders of the Membership Coordinator or Assistant Membership
        Coordinator position. A department may leave both empty, so when nobody
        holds either the notice goes to every member who can manage prospective
        members instead — a withdrawal must never be announced to no one, since
        nothing else tells the department.
        """
        from app.core.permissions import pick_duty_holders

        result = await self.db.execute(
            select(User)
            .where(User.organization_id == organization_id)
            .where(User.is_active)
            .where(User.email.isnot(None))
            .options(selectinload(User.positions))
        )
        users = [u for u in result.scalars().all() if u.email]

        coordinators = [
            u
            for u in users
            if any(
                p.slug in self._MEMBERSHIP_COORDINATOR_SLUGS for p in u.positions or []
            )
        ]
        if coordinators:
            return coordinators

        return pick_duty_holders(
            users,
            ("prospective_members.manage",),
            lambda user: {
                p
                for position in user.positions or []
                for p in position.permissions or []
            },
        )

    async def _confirm_withdrawal_to_applicant(
        self, prospect: ProspectiveMember
    ) -> None:
        """Email the applicant that their withdrawal went through.

        Best-effort and after the commit, like the coordinator notice, and
        independent of it: either email failing must not stop the other, and
        neither may undo a withdrawal the applicant has already made.
        """
        try:
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == prospect.organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return

            from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

            from app.services.email_service import EmailService

            try:
                tz = ZoneInfo(org.timezone or "UTC")
            except (ZoneInfoNotFoundError, ValueError):
                tz = ZoneInfo("UTC")
            # _apply_status_change stamped this in the same transaction.
            withdrawn_at = prospect.withdrawn_at or datetime.now(timezone.utc)
            withdrawal_date = withdrawn_at.astimezone(tz).strftime("%B %d, %Y")

            sent = await EmailService(org).send_application_withdrawn_email(
                to_email=prospect.email,
                applicant_name=f"{prospect.first_name} {prospect.last_name}".strip(),
                organization_name=org.name or "the department",
                withdrawal_date=withdrawal_date,
                db=self.db,
                organization_id=str(prospect.organization_id),
            )

            await self._log_activity(
                prospect_id=str(prospect.id),
                action="withdrawal_confirmation_sent",
                details={"delivered": bool(sent)},
            )
            await self.db.commit()
        except Exception as e:
            logger.warning(
                f"Failed to confirm withdrawal to prospect {prospect.id}: {e}"
            )

    async def _notify_coordinators_of_withdrawal(
        self, prospect: ProspectiveMember, reason: Optional[str]
    ) -> List[str]:
        """Tell the membership coordinators that an applicant withdrew: a bell
        entry for each, and the email for those who receive it.

        Best-effort and after the withdrawal has committed: the applicant's
        decision stands whether or not the email goes out, so a mail failure is
        logged rather than raised back to the public status page. Returns the
        ids of the members emailed, so the case managers' notice can skip
        them.
        """
        import html as _html

        try:
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == prospect.organization_id)
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return []

            coordinators = await self._withdrawal_notice_recipients(
                str(prospect.organization_id)
            )
            if not coordinators:
                logger.warning(
                    f"No coordinator to notify of withdrawal by prospect "
                    f"{prospect.id} in org {prospect.organization_id}"
                )
                return []

            from app.core.config import settings as app_settings
            from app.services.email_service import EmailService, build_email_logo_html
            from app.services.officer_alert_copies import add_in_app_copies

            applicant_name = f"{prospect.first_name} {prospect.last_name}".strip()
            pipeline_name = prospect.pipeline.name if prospect.pipeline else None
            stage_name = prospect.current_step.name if prospect.current_step else None
            frontend_url = getattr(app_settings, "FRONTEND_URL", "") or ""
            pipeline_url = f"{frontend_url}/prospective-members"

            subject = f"Application withdrawn: {applicant_name}"

            # Every coordinator gets a bell entry, emailed or not: the email is
            # optional, and nothing else tells the department.
            await add_in_app_copies(
                self.db,
                organization_id=str(prospect.organization_id),
                recipient_ids=[str(u.id) for u in coordinators],
                category="prospect_withdrawn",
                subject=subject,
                message=(
                    f"{applicant_name} withdrew their application. It is in the "
                    "Withdrawn tab and can be reactivated there."
                ),
                action_url="/prospective-members",
                metadata={"prospect_id": str(prospect.id)},
            )
            recipients = recipients_for(
                coordinators,
                EmailKind.MEMBERSHIP_ADMIN,
                department_required_kinds(org),
            )
            if not recipients:
                await self._log_activity(
                    prospect_id=str(prospect.id),
                    action="withdrawal_notice_sent",
                    details={
                        "recipient_count": 0,
                        "in_app_count": len(coordinators),
                        "delivered": 0,
                    },
                )
                await self.db.commit()
                return []

            e_name = _html.escape(applicant_name)
            rows = [f"<li><strong>Applicant:</strong> {e_name}</li>"]
            text_lines = [f"Applicant: {applicant_name}"]
            if pipeline_name:
                rows.append(
                    f"<li><strong>Pipeline:</strong> {_html.escape(pipeline_name)}</li>"
                )
                text_lines.append(f"Pipeline: {pipeline_name}")
            if stage_name:
                rows.append(
                    f"<li><strong>Stage at withdrawal:</strong> "
                    f"{_html.escape(stage_name)}</li>"
                )
                text_lines.append(f"Stage at withdrawal: {stage_name}")
            rows.append(
                "<li><strong>Reason given:</strong> "
                f"{_html.escape(reason) if reason else '<em>None given</em>'}</li>"
            )
            text_lines.append(f"Reason given: {reason or 'None given'}")

            html_body = f"""<div style="font-family:Arial,sans-serif;max-width:600px;">
{build_email_logo_html(org)}
<p>An applicant has withdrawn their application from their application status page.</p>
<ul>
{"".join(rows)}
</ul>
<p>The application is now in the Withdrawn tab and can be reactivated there if needed.</p>
<p><a href="{_html.escape(pipeline_url)}">Open Prospective Members</a></p>
</div>"""
            text_body = (
                "An applicant has withdrawn their application from their "
                "application status page.\n\n"
                + "\n".join(text_lines)
                + "\n\nThe application is now in the Withdrawn tab and can be "
                f"reactivated there if needed.\n\n{pipeline_url}\n"
            )

            success, _ = await EmailService(org).send_email(
                to_emails=[u.email for u in recipients],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=self.db,
            )

            await self._log_activity(
                prospect_id=str(prospect.id),
                action="withdrawal_notice_sent",
                details={
                    "recipient_count": len(recipients),
                    "in_app_count": len(coordinators),
                    "delivered": success,
                },
            )
            await self.db.commit()
            return [str(u.id) for u in recipients] if success else []
        except Exception as e:
            logger.warning(
                f"Failed to notify coordinators of withdrawal by prospect "
                f"{prospect.id}: {e}"
            )
            return []

    @staticmethod
    def _build_current_stage_action(step: Any) -> Optional[Dict[str, Any]]:
        """Derive an applicant-facing action from the current step's config.

        Surfaces integration-backed affordances on the public status page:
        a Cal.com self-scheduling link for meeting stages, or an e-signature
        note for document stages configured to use Documenso. Only a
        coordinator-configured public booking URL is ever echoed — no
        credentials or internal identifiers.
        """
        config = getattr(step, "config", None) or {}
        raw_type = getattr(step, "step_type", None)
        step_type = getattr(raw_type, "value", raw_type)

        if step_type == "meeting" and config.get("scheduling_provider") == "calcom":
            url = config.get("calcom_booking_url") or ""
            # Only surface a link we can trust as an external http(s) URL.
            if isinstance(url, str) and url.lower().startswith(("http://", "https://")):
                return {
                    "type": "calcom_scheduling",
                    "label": "Schedule Your Meeting",
                    "url": url,
                    "message": "Pick a time that works for you.",
                }
            return None

        if (
            step_type == "document_upload"
            and config.get("signing_provider") == "documenso"
        ):
            return {
                "type": "documenso_signature",
                "label": "Documents Sent for Signature",
                "message": (
                    "The department will send your documents to sign "
                    "electronically. Watch your email for a signing request."
                ),
            }

        return None

    async def _document_upload_action(
        self, prospect: ProspectiveMember
    ) -> Optional[Dict[str, Any]]:
        """The status page's upload card: each document, and whether it is in."""
        step = prospect.current_step
        names = applicant_document_types(step)
        if step is None or not names:
            return None
        filed = await self._filed_document_types(prospect, step)
        return {
            "type": "document_upload",
            "stage_id": str(step.id),
            "label": "Upload Your Documents",
            "message": "Send these to the department from this page.",
            "documents": [
                {"name": name, "received": normalize_document_type(name) in filed}
                for name in names
            ],
        }

    async def _status_page_meeting(
        self,
        prospect: ProspectiveMember,
        public_step_ids: AbstractSet[str],
        show_future: bool,
    ) -> Optional[Tuple[MembershipPipelineStep, Event]]:
        """The meeting an applicant should attend next, if the page may say so.

        The first meeting stage from the applicant's current one onward that
        names an event type and is not yet behind them decides it — so the
        card appears from the day they apply and goes once they have attended.
        Within that stage, an open event they are already linked to wins; past
        that, the next open event of the stage's type. A missed meeting is
        therefore replaced on the page the moment it ends, while the record of
        the miss waits for the nightly :meth:`roll_forward_missed_meeting`.

        The card is withheld when that stage is hidden from applicants, and,
        for a pipeline hiding stages not yet reached, until the applicant is on
        it: naming the meeting would announce the stage.
        """
        if prospect.status != ProspectStatus.ACTIVE or prospect.pipeline is None:
            return None
        current = prospect.current_step
        current_order = current.sort_order if current is not None else None
        behind = {
            str(sp.step_id)
            for sp in prospect.step_progress or []
            if sp.status in (StepProgressStatus.COMPLETED, StepProgressStatus.SKIPPED)
        }
        for step in sorted(prospect.pipeline.steps, key=lambda s: s.sort_order or 0):
            if current_order is not None and (step.sort_order or 0) < current_order:
                continue
            if effective_step_type(step) != PipelineStepType.MEETING:
                continue
            config = step.config or {}
            if not config.get("linked_event_type") or str(step.id) in behind:
                continue
            if str(step.id) not in public_step_ids:
                return None
            if not show_future and (current is None or str(current.id) != str(step.id)):
                return None
            event = await self._linked_open_meeting_event(
                str(prospect.id), prospect.organization_id, config
            ) or await self._next_event_for_meeting_config(
                prospect.organization_id, config
            )
            return (step, event) if event is not None else None
        return None

    async def _public_meeting_payload(
        self, prospect: ProspectiveMember, event: Event
    ) -> Dict[str, Any]:
        """Applicant-safe fields for the status page's meeting card."""
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == prospect.organization_id)
            )
        ).scalar_one_or_none()
        name, address = self._event_location_parts(event, prospect.organization_id)

        def _utc_iso(value: Optional[datetime]) -> Optional[str]:
            if value is None:
                return None
            if value.tzinfo is None:
                value = value.replace(tzinfo=timezone.utc)
            return value.astimezone(timezone.utc).isoformat()

        return {
            "title": event.title,
            "start_datetime": _utc_iso(event.start_datetime),
            "end_datetime": _utc_iso(event.end_datetime),
            # The page is public, so it cannot read the department's zone from
            # a signed-in profile; without this it would show the time in
            # whatever zone the applicant's browser happens to be in.
            "timezone": scheduling_timezone(org).key,
            "location_name": name or None,
            "location_address": address or None,
        }

    async def get_next_meeting_ics(self, token: str) -> Optional[Tuple[str, str]]:
        """``(filename, ics body)`` for the meeting the status page names.

        Served under the same token and the same switches as the page itself:
        None wherever the page would 404 or show no meeting card. Does not
        refresh the token's inactivity timestamp — downloading a calendar file
        is not the applicant checking on their application.
        """
        from app.services.integration_services.ical_service import (
            generate_ical_feed,
        )

        prospect = await self._load_prospect_for_status_page(token)
        if prospect is None or prospect.pipeline is None:
            return None
        public_step_ids = {
            str(s.id) for s in prospect.pipeline.steps or [] if s.public_visible
        }
        show_future = prospect.pipeline.public_show_future_stages is not False
        found = await self._status_page_meeting(prospect, public_step_ids, show_future)
        if found is None:
            return None
        _, event = found
        payload = await self._public_meeting_payload(prospect, event)
        location = ", ".join(
            filter(None, [payload["location_name"], payload["location_address"]])
        )
        org_name = (
            await self.db.execute(
                select(Organization.name).where(
                    Organization.id == prospect.organization_id
                )
            )
        ).scalar_one_or_none() or "The Logbook"
        body = generate_ical_feed(
            [
                {
                    "id": str(event.id),
                    "title": event.title,
                    "start_time": event.start_datetime,
                    "end_time": event.end_datetime,
                    "location": location,
                }
            ],
            org_name=org_name,
            timezone_name=payload["timezone"],
        )
        return "next-meeting.ics", body

    @staticmethod
    def _current_stage_shown(prospect: ProspectiveMember) -> bool:
        """Whether the status page names the applicant's current stage.

        Its action card, and what that card lets them do, go with it.
        """
        pipeline = prospect.pipeline
        step = prospect.current_step
        return bool(
            pipeline is not None
            and pipeline.public_show_future_stages is not False
            and step is not None
            and step.public_visible
        )

    async def _load_prospect_for_status_page(
        self, token: str, *, lock: bool = False
    ) -> Optional[ProspectiveMember]:
        """The applicant a status token opens, or None if the page is off.

        ``lock`` holds the row, for a write that depends on the stage the
        applicant is on.
        """
        query = (
            select(ProspectiveMember)
            .where(
                ProspectiveMember.status_token_hash
                == ProspectiveMember.hash_status_token(token)
            )
            .options(
                selectinload(ProspectiveMember.current_step),
                selectinload(ProspectiveMember.pipeline).selectinload(
                    MembershipPipeline.steps
                ),
                selectinload(ProspectiveMember.step_progress).selectinload(
                    ProspectStepProgress.step
                ),
            )
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        prospect = result.scalars().first()
        if not prospect or not self._status_token_usable(prospect):
            return None
        return prospect

    async def get_prospect_by_token(self, token: str) -> Optional[Dict[str, Any]]:
        """Look up a prospect by their public status token. Returns limited public-safe fields.

        Returns None if the page is switched off for this applicant (the
        pipeline setting, or the latest Enable Status Page stage they have
        reached), if the token has expired, or if no match is found.
        Only steps with public_visible=True are included in the timeline.
        When the pipeline's ``public_show_future_stages`` is off, the timeline
        is limited to completed stages, and the current stage, its action and
        ``total_stages`` are all None.

        Successful lookups refresh the token's inactivity timestamp. The
        bearer token itself is never reflected into the response.
        """
        prospect = await self._load_prospect_for_status_page(token)
        if prospect is None:
            return None

        # Keep the token stable — it is the credential embedded in the
        # status link emailed to the prospect, so it must survive repeat
        # views (refreshes, bookmarks, revisits). Rotating it on read made
        # the emailed link single-use: the caller never receives the new
        # token, so the next request 404'd. Refresh only the timestamp so
        # the TTL slides forward on each check — the link expires after
        # _STATUS_TOKEN_TTL_DAYS of inactivity rather than a fixed window
        # from when the application was submitted (which a multi-week
        # pipeline would routinely outlast).
        # Written around the ORM so ``updated_at`` stays put: the inactivity
        # sweep reads it, and looking at the page is not activity (owner
        # decision, MP2-33).
        await self.db.execute(
            update(ProspectiveMember)
            .where(ProspectiveMember.id == prospect.id)
            .values(
                status_token_created_at=datetime.now(timezone.utc),
                updated_at=ProspectiveMember.updated_at,
            )
            .execution_options(synchronize_session=False)
        )

        # Collect IDs of steps marked as public_visible
        public_step_ids = set()
        if prospect.pipeline and prospect.pipeline.steps:
            for step in prospect.pipeline.steps:
                if step.public_visible:
                    public_step_ids.add(str(step.id))

        pipeline = prospect.pipeline
        if pipeline is None:
            # _status_token_usable already refused a pipeline-less applicant.
            return None
        show_future = pipeline.public_show_future_stages is not False

        # Build stage timeline — only include public-visible steps
        completed_stages = []
        if prospect.step_progress:
            # Pipeline position, not created_at. Progress rows for an applicant
            # who moves several stages in quick succession share a timestamp to
            # the second, and the DATETIME tie then renders the applicant's own
            # status page with its stages in an arbitrary order.
            for sp in sorted(
                prospect.step_progress,
                key=lambda p: (
                    p.step.sort_order if p.step else 0,
                    p.created_at,
                ),
            ):
                if str(sp.step_id) not in public_step_ids:
                    continue
                # Progress rows exist for every stage from the moment the
                # prospect is created, so without this filter the pending
                # rows are exactly the stages still ahead of the applicant.
                stage_status = (
                    sp.status.value if hasattr(sp.status, "value") else sp.status
                )
                if (
                    not show_future
                    and stage_status != StepProgressStatus.COMPLETED.value
                ):
                    continue
                completed_stages.append(
                    {
                        "stage_name": sp.step.name if sp.step else "Unknown",
                        "status": stage_status,
                        "completed_at": (
                            sp.completed_at.isoformat() if sp.completed_at else None
                        ),
                    }
                )

        # The count alone tells an applicant how many stages remain, which is
        # the thing a department hiding future stages has chosen not to say.
        total_public_stages = len(public_step_ids) if show_future else None

        # Current stage name — only show if it's public_visible, and only when
        # the department shows stages beyond the completed ones. Its action
        # card goes with it: the card is labelled by the stage it belongs to.
        current_stage_name = None
        current_stage_action = None
        if prospect.current_step and self._current_stage_shown(prospect):
            current_stage_name = prospect.current_step.name
            current_stage_action = self._build_current_stage_action(
                prospect.current_step
            )
            if (
                current_stage_action is None
                and effective_step_type(prospect.current_step)
                == PipelineStepType.FOLLOW_UP_FORM
            ):
                from app.services.follow_up_form_service import FollowUpFormService

                current_stage_action = await FollowUpFormService(
                    self.db
                ).status_page_action(prospect)
            if (
                current_stage_action is None
                and prospect.status == ProspectStatus.ACTIVE
            ):
                current_stage_action = await self._document_upload_action(prospect)

        next_meeting = None
        found = await self._status_page_meeting(prospect, public_step_ids, show_future)
        if found is not None:
            meeting_step, meeting_event = found
            next_meeting = await self._public_meeting_payload(prospect, meeting_event)
            next_meeting["stage_name"] = meeting_step.name

        await self.db.commit()

        return {
            "first_name": prospect.first_name,
            "last_name": prospect.last_name,
            "status": (
                prospect.status.value
                if hasattr(prospect.status, "value")
                else prospect.status
            ),
            "current_stage_name": current_stage_name,
            "current_stage_action": current_stage_action,
            "next_meeting": next_meeting,
            "pipeline_name": prospect.pipeline.name if prospect.pipeline else None,
            "total_stages": total_public_stages,
            "stage_timeline": completed_stages,
            "applied_at": (
                prospect.created_at.isoformat() if prospect.created_at else None
            ),
            "can_withdraw": self._can_self_withdraw(prospect),
        }

    # =========================================================================
    # Inactivity Detection
    # =========================================================================

    @staticmethod
    def _standing(
        config: Optional[Dict[str, Any]],
        stage_timeout_days: Optional[int],
        last_activity: Optional[datetime],
        now: datetime,
    ) -> Tuple[int, Optional[int], str]:
        """``(days since activity, timeout in days, alert level)``.

        The one place the timeout is worked out, so the board and its count
        warn about the applications the daily sweep is about to act on. The
        level is ``critical`` once the timeout has passed, ``warning`` from
        the pipeline's threshold, else ``normal``. No timeout means never.
        """
        config = config or {}
        timeout_days: Optional[int] = None
        if stage_timeout_days:
            timeout_days = stage_timeout_days
        elif config:
            preset = config.get("timeout_preset", "3_months")
            if preset == "custom":
                # The settings box opens on 90, and a coordinator who leaves it
                # there may have saved no number at all.
                timeout_days = config.get("custom_timeout_days") or 90
            else:
                timeout_days = {"3_months": 90, "6_months": 180, "1_year": 365}.get(
                    preset
                )

        if last_activity is None:
            return 0, timeout_days, "normal"
        if last_activity.tzinfo is None:
            last_activity = last_activity.replace(tzinfo=timezone.utc)
        days_inactive = max((now - last_activity).days, 0)
        if not timeout_days or timeout_days < 0:
            return days_inactive, None, "normal"

        if days_inactive >= timeout_days:
            return days_inactive, timeout_days, "critical"
        warning_pct = config.get("warning_threshold_percent", 80)
        if days_inactive >= int(timeout_days * warning_pct / 100):
            return days_inactive, timeout_days, "warning"
        return days_inactive, timeout_days, "normal"

    @staticmethod
    def inactivity_standing(
        prospect: ProspectiveMember, now: datetime
    ) -> Tuple[int, Optional[int], str]:
        """:meth:`_standing` for an applicant with its stage and pipeline loaded."""
        return MembershipPipelineService._standing(
            prospect.pipeline.inactivity_config if prospect.pipeline else None,
            (
                prospect.current_step.inactivity_timeout_days
                if prospect.current_step
                else None
            ),
            prospect.updated_at or prospect.created_at,
            now,
        )

    async def check_inactivity(self, organization_id: str) -> List[Dict[str, Any]]:
        """
        Find all active prospects that have exceeded their pipeline or step
        inactivity thresholds. Returns a list of prospects with their alert level.
        """

        # Get all active prospects for this org
        query = (
            select(ProspectiveMember)
            .where(
                and_(
                    ProspectiveMember.organization_id == organization_id,
                    ProspectiveMember.status == ProspectStatus.ACTIVE,
                )
            )
            .options(
                selectinload(ProspectiveMember.pipeline),
                selectinload(ProspectiveMember.current_step),
            )
        )
        result = await self.db.execute(query)
        prospects = list(result.scalars().all())

        warnings = []
        now = datetime.now(timezone.utc)

        for prospect in prospects:
            days_inactive, timeout_days, alert_level = self.inactivity_standing(
                prospect, now
            )
            if alert_level == "normal":
                continue

            warnings.append(
                {
                    "prospect_id": str(prospect.id),
                    "prospect_name": prospect.full_name,
                    "prospect_first_name": prospect.first_name or "",
                    "prospect_email": prospect.email,
                    **_inactivity_notify_flags(prospect),
                    "current_stage": (
                        prospect.current_step.name if prospect.current_step else None
                    ),
                    "pipeline_name": (
                        prospect.pipeline.name if prospect.pipeline else None
                    ),
                    "days_inactive": days_inactive,
                    "timeout_days": timeout_days,
                    "alert_level": alert_level,
                }
            )

        return warnings

    async def process_inactivity_warnings(
        self, organization_id: str, processed_by: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Process inactivity warnings: mark critical prospects as inactive and
        record an ``inactivity_warning_sent`` activity entry for the rest,
        emailing the membership coordinators and/or the applicant as the
        pipeline's ``notify_coordinator`` / ``notify_applicant`` boxes say.
        Returns count of warnings and actions taken.

        Prior-activity lookups are batched rather than run per prospect: this
        runs over every stale prospect in the organization, so a department
        with a long-neglected pipeline paid one SELECT per prospect plus one
        UPDATE each just to decide it had nothing new to do.
        """
        warnings = await self.check_inactivity(organization_id)
        if not warnings:
            return {"warnings_sent": 0, "marked_inactive": 0, "total_checked": 0}

        critical = [w for w in warnings if w["alert_level"] == "critical"]
        warned = [w for w in warnings if w["alert_level"] != "critical"]

        # Marked before is not marked now: a coordinator may have reactivated
        # the application since, and it must be marked again when it goes
        # idle again (MP2-15). A mark counts only if it postdates the last
        # reactivation.
        critical_ids = [w["prospect_id"] for w in critical]
        last_marked_at = await self._latest_action_times(
            critical_ids, "marked_inactive_by_system"
        )
        reactivated_at: Dict[str, Optional[datetime]] = {}
        if critical_ids:
            rows = await self.db.execute(
                select(ProspectiveMember.id, ProspectiveMember.reactivated_at).where(
                    ProspectiveMember.id.in_(critical_ids),
                    ProspectiveMember.organization_id == organization_id,
                )
            )
            for prospect_id, stamp in rows.all():
                if stamp is not None and stamp.tzinfo is None:
                    stamp = stamp.replace(tzinfo=timezone.utc)
                reactivated_at[str(prospect_id)] = stamp
        already_marked = set()
        for pid, marked in last_marked_at.items():
            reactivated = reactivated_at.get(pid)
            # Strictly after: both are stored to the second, and a mark can
            # only follow a reactivation by the whole inactivity timeout.
            if reactivated is None or marked > reactivated:
                already_marked.add(pid)
        last_warned_at = await self._latest_action_times(
            [w["prospect_id"] for w in warned], "inactivity_warning_sent"
        )

        now = datetime.now(timezone.utc)
        warning_count = 0
        inactive_count = 0

        to_mark = [w for w in critical if w["prospect_id"] not in already_marked]
        if to_mark:
            # One UPDATE for the whole batch instead of one per prospect. It
            # bypasses _stamp_lifecycle, so it stamps the same columns that
            # would: without inactive_since an application the sweep
            # deactivated would never reach auto-purge. The status guard keeps
            # it from re-stamping a row a coordinator moved in the meantime.
            await self.db.execute(
                update(ProspectiveMember)
                .where(
                    ProspectiveMember.id.in_([w["prospect_id"] for w in to_mark]),
                    ProspectiveMember.organization_id == organization_id,
                    ProspectiveMember.status == ProspectStatus.ACTIVE,
                )
                .values(
                    status=ProspectStatus.INACTIVE,
                    deactivated_at=now,
                    deactivated_reason=None,
                    inactive_since=now,
                )
            )
            for w in to_mark:
                await self._log_activity(
                    prospect_id=w["prospect_id"],
                    action="marked_inactive_by_system",
                    details={
                        "days_inactive": w["days_inactive"],
                        "timeout_days": w["timeout_days"],
                    },
                    performed_by=processed_by,
                )
            inactive_count = len(to_mark)

        to_email: List[Dict[str, Any]] = []
        for w in warned:
            previous = last_warned_at.get(w["prospect_id"])
            # Warn at most once per 7-day period.
            if previous is not None and (now - previous).days < 7:
                continue
            to_email.append(w)
            await self._log_activity(
                prospect_id=w["prospect_id"],
                action="inactivity_warning_sent",
                details={
                    "days_inactive": w["days_inactive"],
                    "timeout_days": w["timeout_days"],
                    "alert_level": w["alert_level"],
                },
                performed_by=processed_by,
            )
            warning_count += 1

        # Sent before the commit that records them: a reminder, so if the
        # commit fails the next run warning again is a nuisance, where a
        # warning that never went out is the thing the coordinator asked for
        # and did not get.
        if to_email:
            await self._email_inactivity_warnings(organization_id, to_email, now)

        if warning_count > 0 or inactive_count > 0:
            await self.db.commit()

        return {
            "warnings_sent": warning_count,
            "marked_inactive": inactive_count,
            "total_checked": len(warnings),
        }

    async def _email_inactivity_warnings(
        self, organization_id: str, warnings: List[Dict[str, Any]], now: datetime
    ) -> None:
        """Send this run's inactivity warnings, as each pipeline is set to:
        a bell entry for each coordinator, and the email for those who receive it.

        Best-effort: a mail failure is logged and the sweep carries on, since
        the activity entry and the inactive marking are the record.
        """
        from zoneinfo import ZoneInfo

        from app.core.config import settings as app_settings
        from app.services.email_service import EmailService
        from app.services.officer_alert_copies import add_in_app_copies

        try:
            org = (
                await self.db.execute(
                    select(Organization).where(Organization.id == organization_id)
                )
            ).scalar_one_or_none()
            if not org:
                return
            email_svc = EmailService(org)
            org_zone = ZoneInfo(org.timezone or "America/New_York")
            pipeline_url = (
                f"{getattr(app_settings, 'FRONTEND_URL', '') or ''}"
                "/prospective-members"
            )

            all_coordinators: Optional[List[User]] = None
            coordinators: List[User] = []
            for w in warnings:
                if w.get("notify_coordinator"):
                    if all_coordinators is None:
                        all_coordinators = await self._withdrawal_notice_recipients(
                            organization_id
                        )
                        coordinators = recipients_for(
                            all_coordinators,
                            EmailKind.MEMBERSHIP_ADMIN,
                            department_required_kinds(org),
                        )
                    # A bell entry for every coordinator, emailed or not;
                    # committed with the sweep's activity entries. Refreshed
                    # while unread, so next week's warning for the same
                    # applicant does not stack a second one.
                    prospect_name = w.get("prospect_name") or "An applicant"
                    await add_in_app_copies(
                        self.db,
                        organization_id=str(organization_id),
                        recipient_ids=[str(u.id) for u in all_coordinators],
                        category="prospect_inactivity",
                        subject=f"Application going inactive: {prospect_name}",
                        message=(
                            f"{prospect_name} has had no activity for "
                            f"{w['days_inactive']} days and will be marked "
                            f"inactive at {w['timeout_days']}."
                        ),
                        action_url="/prospective-members",
                        metadata={"prospect_id": str(w.get("prospect_id"))},
                        replace_unread=True,
                        dedupe_key=str(w.get("prospect_id")),
                    )
                    for coordinator in coordinators:
                        await email_svc.send_inactivity_warning_email(
                            to_email=coordinator.email,
                            coordinator_name=coordinator.preferred_name
                            or coordinator.first_name
                            or "",
                            prospect_name=w.get("prospect_name") or "",
                            days_inactive=w["days_inactive"],
                            timeout_days=w["timeout_days"],
                            pipeline_stage=w.get("current_stage") or "",
                            prospect_url=pipeline_url,
                            db=self.db,
                            organization_id=organization_id,
                        )
                if w.get("notify_applicant") and w.get("prospect_email"):
                    remaining = max(w["timeout_days"] - w["days_inactive"], 0)
                    inactive_on = (now + timedelta(days=remaining)).astimezone(org_zone)
                    await email_svc.send_application_going_inactive_email(
                        to_email=w["prospect_email"],
                        first_name=w.get("prospect_first_name") or "",
                        applicant_name=w.get("prospect_name") or "",
                        days_inactive=w["days_inactive"],
                        inactive_date=inactive_on.strftime("%B %d, %Y"),
                        db=self.db,
                        organization_id=organization_id,
                    )
        except Exception as e:
            logger.error(
                "Inactivity warning emails failed for org {}: {}", organization_id, e
            )

    async def _latest_action_times(
        self, prospect_ids: List[str], action: str
    ) -> Dict[str, datetime]:
        """Most recent ``action`` timestamp per prospect, as aware UTC."""
        if not prospect_ids:
            return {}
        result = await self.db.execute(
            select(
                ProspectActivityLog.prospect_id,
                func.max(ProspectActivityLog.created_at),
            )
            .where(
                ProspectActivityLog.prospect_id.in_(prospect_ids),
                ProspectActivityLog.action == action,
            )
            .group_by(ProspectActivityLog.prospect_id)
        )
        times: Dict[str, datetime] = {}
        for prospect_id, created_at in result.all():
            if created_at is None:
                continue
            # func.max() can come back naive depending on the driver, and the
            # comparison below is against an aware "now".
            if created_at.tzinfo is None:
                created_at = created_at.replace(tzinfo=timezone.utc)
            times[str(prospect_id)] = created_at
        return times

    # =========================================================================
    # Interview Management
    # =========================================================================

    async def _interviewer_roles_by_interview(
        self, interviews: List[ProspectInterview], organization_id: str
    ) -> Dict[str, set[str]]:
        """The roles each interview counts for, keyed by interview id.

        An interview logged since the snapshot column existed counts for what
        its interviewer held that day. An older one has no snapshot and counts
        for what its interviewer holds now, which is the only evidence left;
        an interviewer since removed from the department counts for nothing.
        """
        unsnapshotted = {
            str(i.interviewer_id)
            for i in interviews
            if i.interviewer_positions is None and i.interviewer_id
        }
        current: Dict[str, set[str]] = {}
        if unsnapshotted:
            result = await self.db.execute(
                select(User)
                .where(
                    User.id.in_(unsnapshotted),
                    User.organization_id == organization_id,
                    User.deleted_at.is_(None),
                )
                .options(selectinload(User.positions))
            )
            current = {
                str(u.id): _approval_roles_held(u) for u in result.scalars().all()
            }
        held: Dict[str, set[str]] = {}
        for interview in interviews:
            if interview.interviewer_positions is not None:
                held[str(interview.id)] = {
                    str(r).casefold() for r in interview.interviewer_positions if r
                }
            else:
                held[str(interview.id)] = current.get(
                    str(interview.interviewer_id), set()
                )
        return held

    async def _position_labels(
        self, organization_id: str, keys: List[str]
    ) -> Dict[str, str]:
        """Display labels for required-position keys, keyed as stored.

        An office key reads as the catalog label ("chief" -> "Chief"); a
        department position as its own name ("board_of_directors" -> "Board
        of Directors"); anything else is humanized by :func:`office_label`.
        """
        office_keys = {str(o["key"]).casefold() for o in OFFICE_CATALOG}
        wanted = {k.casefold() for k in keys if k and k.casefold() not in office_keys}
        names: Dict[str, str] = {}
        if wanted:
            result = await self.db.execute(
                select(Role.slug, Role.name).where(
                    Role.organization_id == organization_id,
                    func.lower(Role.slug).in_(wanted),
                )
            )
            names = {str(slug).casefold(): str(name) for slug, name in result.all()}
        labels: Dict[str, str] = {}
        for key in keys:
            folded = key.casefold()
            if folded in office_keys or folded not in names:
                labels[key] = office_label(key) if key else "(blank position)"
            else:
                labels[key] = names[folded]
        return labels

    async def medical_requirement_progress(
        self, prospect: ProspectiveMember, step: MembershipPipelineStep
    ) -> Dict[str, Any]:
        """Which of a Medical Screening stage's screenings the applicant passed.

        The single grading of the stage, as interview_requirement_progress is
        of an interview stage: completion refuses on exactly what this reports
        as not passed. Says only passed or not. Why a screening is not passed
        is the medical coordinator's to share. ``enforced`` is False on a
        stage set not to insist on them.
        """
        from app.models.medical_screening import ScreeningRecord, ScreeningStatus

        config = step.config or {}
        required = [str(s) for s in config.get("required_screenings") or []]
        enforced = bool(required) and bool(config.get("require_all_passed", True))
        passed: Set[str] = set()
        if required:
            # Scoped through the prospect, already resolved in-org.
            result = await self.db.execute(
                select(ScreeningRecord).where(
                    ScreeningRecord.prospect_id == prospect.id
                )
            )
            # The status and the type are ciphertext (MS-18), so the cleared
            # results are picked here rather than in the query.
            cleared = (ScreeningStatus.PASSED, ScreeningStatus.COMPLETED)
            passed = {
                record.screening_type.value
                for record in result.scalars().all()
                if record.status in cleared
            }
        return {
            "step_id": str(step.id),
            "enforced": enforced,
            "screenings": [
                {"screening_type": s, "passed": s in passed} for s in required
            ],
            "complete": not enforced or all(s in passed for s in required),
        }

    async def interview_requirement_progress(
        self, prospect: ProspectiveMember, step: MembershipPipelineStep
    ) -> Dict[str, Any]:
        """Where an Interview Requirement stage stands for this applicant.

        The single grading of the stage: completion (_validate_step_completion)
        refuses on exactly what this reports as unmet, and the applicant's
        page shows this, so the two cannot disagree about what is missing.
        Only interviews logged against this stage count.

        Interviewers are counted, not interviews: a second interview by the
        same member is not a second opinion. Where the stage asks for a
        recommendation, each interviewer it counts has to have given one that
        good, and an interviewer's latest recommendation is the one that
        stands (owner decision, MP2-20). Interviews whose interviewer's
        account was deleted cannot be told apart, so together they count once.
        """
        config = step.config or {}
        try:
            required_count = int(config.get("required_count", 1) or 0)
        except (TypeError, ValueError):
            required_count = 1
        required_rec = config.get("required_recommendation") or None
        interviews = [
            i
            for i in getattr(prospect, "interviews", [])
            if str(i.step_id) == str(step.id)
        ]

        interviewers = {str(i.interviewer_id or "") for i in interviews}
        recommended_count: Optional[int] = None
        recommendation_met: Optional[bool] = None
        if required_rec:
            standing: Dict[str, int] = {}
            for i in sorted(
                (i for i in interviews if i.recommendation),
                key=lambda i: (i.created_at, str(i.id)),
            ):
                standing[str(i.interviewer_id or "")] = _RECOMMENDATION_RANK.get(
                    i.recommendation.value, 0
                )
            bar = _RECOMMENDATION_RANK.get(str(required_rec), len(_RECOMMENDATION_RANK))
            recommended_count = sum(1 for rank in standing.values() if rank >= bar)
            # At least one even where the stage asks for no number, as before.
            recommendation_met = recommended_count >= max(required_count, 1)

        required_positions = _required_interviewer_positions(config)
        positions: List[Dict[str, Any]] = []
        if required_positions:
            organization_id = str(prospect.organization_id)
            held = await self._interviewer_roles_by_interview(
                interviews, organization_id
            )
            labels = await self._position_labels(organization_id, required_positions)
            for key in required_positions:
                folded = key.casefold()
                positions.append(
                    {
                        "position": key,
                        "label": labels[key],
                        # A blank key matches nothing: no role is ever "".
                        "satisfied": bool(folded)
                        and any(folded in roles for roles in held.values()),
                    }
                )

        return {
            "step_id": str(step.id),
            "required_count": required_count,
            "recorded_count": len(interviewers),
            "required_recommendation": required_rec,
            "recommended_count": recommended_count,
            "recommendation_met": recommendation_met,
            "positions": positions,
            "complete": len(interviewers) >= required_count
            and recommendation_met is not False
            and all(p["satisfied"] for p in positions),
        }

    async def list_interviews(
        self,
        prospect_id: str,
        organization_id: str,
    ) -> List[ProspectInterview]:
        """List all interviews for a prospect."""
        # Verify prospect belongs to org
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            raise ValueError("Prospect not found")

        result = await self.db.execute(
            select(ProspectInterview)
            .where(ProspectInterview.prospect_id == prospect_id)
            .options(selectinload(ProspectInterview.interviewer))
            .order_by(ProspectInterview.created_at.desc())
        )
        return list(result.scalars().all())

    async def get_interview(
        self,
        interview_id: str,
        organization_id: str,
    ) -> Optional[ProspectInterview]:
        """Get a single interview by ID, verifying org access."""
        result = await self.db.execute(
            select(ProspectInterview)
            .join(
                ProspectiveMember,
                ProspectInterview.prospect_id == ProspectiveMember.id,
            )
            .where(
                ProspectInterview.id == interview_id,
                ProspectiveMember.organization_id == organization_id,
            )
            .options(selectinload(ProspectInterview.interviewer))
        )
        return result.scalar_one_or_none()

    async def create_interview(
        self,
        prospect_id: str,
        organization_id: str,
        interviewer_id: str,
        notes: Optional[str] = None,
        recommendation: Optional[str] = None,
        recommendation_notes: Optional[str] = None,
        interviewer_role: Optional[str] = None,
        interview_date: Optional[datetime] = None,
        step_id: Optional[str] = None,
    ) -> ProspectInterview:
        """Create an interview record for a prospect."""
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            raise ValueError("Prospect not found")

        _assert_open(prospect, "interviewed")

        # MP-5: reject a client-supplied step_id that isn't in this prospect's
        # pipeline (integrity — prevents a dangling step FK on the interview).
        if step_id:
            steps = prospect.pipeline.steps if prospect.pipeline else []
            if not any(str(s.id) == str(step_id) for s in steps):
                raise ValueError("Step does not belong to this prospect's pipeline")

        rec_enum = None
        if recommendation:
            try:
                rec_enum = InterviewRecommendation(recommendation)
            except ValueError:
                raise ValueError(
                    f"Invalid recommendation: {recommendation}. "
                    "Must be one of: recommend, recommend_with_reservations, "
                    "do_not_recommend, undecided"
                )

        interviewer = await self.db.scalar(
            select(User)
            .where(User.id == interviewer_id, User.organization_id == organization_id)
            .options(selectinload(User.positions))
        )
        # What the interviewer held today, so a stage naming required
        # positions grades this interview by the office it was given in.
        interviewer_positions = (
            sorted(_approval_roles_held(interviewer)) if interviewer else []
        )

        interview = ProspectInterview(
            id=generate_uuid(),
            prospect_id=prospect_id,
            pipeline_id=str(prospect.pipeline_id) if prospect.pipeline_id else None,
            step_id=step_id
            or (str(prospect.current_step_id) if prospect.current_step_id else None),
            interviewer_id=interviewer_id,
            interviewer_role=interviewer_role,
            interviewer_positions=interviewer_positions,
            notes=notes,
            recommendation=rec_enum,
            recommendation_notes=recommendation_notes,
            interview_date=interview_date or datetime.now(timezone.utc),
        )
        self.db.add(interview)

        await self._log_activity(
            prospect_id=prospect_id,
            action="interview_submitted",
            details={
                "interviewer_id": interviewer_id,
                "interviewer_role": interviewer_role,
                "recommendation": recommendation,
            },
            performed_by=interviewer_id,
        )

        await self.db.commit()

        # Auto-advance if the step has auto_advance enabled
        effective_step_id = step_id or (
            str(prospect.current_step_id) if prospect.current_step_id else None
        )
        if effective_step_id and organization_id:
            await self._try_auto_advance_step(
                prospect_id=prospect_id,
                organization_id=organization_id,
                step_id=effective_step_id,
                completed_by=interviewer_id,
                trigger="interview submission",
                for_step_types={PipelineStepType.INTERVIEW_REQUIREMENT},
                action_result={"interview_id": interview.id},
            )

        # Re-fetch to get relationships loaded
        interview_loaded = await self.get_interview(interview.id, organization_id)
        if interview_loaded is None:
            raise ValueError(
                f"Failed to re-fetch interview {interview.id} immediately after creation"
            )
        return interview_loaded

    # Identity and provenance of an interview: who conducted it, for whom and
    # at which stage. None of these are editable after the fact, and none are
    # in InterviewUpdate, but the skip list is what keeps a future schema
    # field from quietly re-attributing an interview.
    _INTERVIEW_PROTECTED_FIELDS = frozenset(
        {
            "id",
            "prospect_id",
            "pipeline_id",
            "step_id",
            "interviewer_id",
            "created_at",
            "updated_at",
        }
    )

    async def update_interview(
        self,
        interview_id: str,
        organization_id: str,
        interviewer_id: str,
        updates: Dict[str, Any],
    ) -> Optional[ProspectInterview]:
        """Update an interview. Only the original interviewer can update.

        ``updates`` is ``InterviewUpdate.model_dump(exclude_unset=True)``: a
        key that is absent is left alone, and a key present as None clears the
        column (CLAUDE.md Pitfall #1). Skipping None here is what used to make
        a cleared note come back behind a success toast.
        """
        interview = await self.get_interview(interview_id, organization_id)
        if not interview:
            raise ValueError("Interview not found")

        if str(interview.interviewer_id) != str(interviewer_id):
            raise ValueError("Only the original interviewer can update this interview")

        updates = dict(updates)
        recommendation = updates.get("recommendation")
        if recommendation is not None:
            try:
                updates["recommendation"] = InterviewRecommendation(recommendation)
            except ValueError:
                raise ValueError(f"Invalid recommendation: {recommendation}")

        apply_updates(interview, updates, skip=self._INTERVIEW_PROTECTED_FIELDS)

        await self._log_activity(
            prospect_id=str(interview.prospect_id),
            action="interview_updated",
            details={
                "interview_id": interview_id,
                "interviewer_id": interviewer_id,
            },
            performed_by=interviewer_id,
        )

        prospect_id = str(interview.prospect_id)
        interview_step_id = str(interview.step_id) if interview.step_id else None
        await self.db.commit()

        # An edit can turn an interview that was already counted for this
        # stage into one that satisfies its recommendation gate.  Retry only
        # after committing so complete_step grades the durable interview
        # values (and retain its current-step and auto-advance protections).
        if interview_step_id:
            await self._try_auto_advance_step(
                prospect_id=prospect_id,
                organization_id=organization_id,
                step_id=interview_step_id,
                completed_by=interviewer_id,
                trigger="interview update",
                for_step_types={PipelineStepType.INTERVIEW_REQUIREMENT},
                action_result={"interview_id": interview_id},
            )

        return await self.get_interview(interview_id, organization_id)

    async def delete_interview(
        self,
        interview_id: str,
        organization_id: str,
        deleted_by: str,
    ) -> bool:
        """Delete an interview record."""
        interview = await self.get_interview(interview_id, organization_id)
        if not interview:
            return False

        prospect_id = str(interview.prospect_id)
        await self.db.execute(
            delete(ProspectInterview).where(ProspectInterview.id == interview_id)
        )

        await self._log_activity(
            prospect_id=prospect_id,
            action="interview_deleted",
            details={"interview_id": interview_id},
            performed_by=deleted_by,
        )

        await self.db.commit()
        return True

    # =========================================================================
    # Event Links
    # =========================================================================

    # Enough to fill a filter dropdown without turning it into a scroll.
    MAX_SOURCE_EVENTS = 100

    async def list_source_events(
        self,
        organization_id: str,
        limit: int = MAX_SOURCE_EVENTS,
        exclude_prospect_ids: Optional[Iterable[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Events that produced applicants, newest first, with their counts.

        This backs the "came from" filter, so it lists only events explicitly
        recorded in prospect creation metadata. General event links represent
        invitations or future meetings, not provenance. Offering every event
        on the calendar would bury
        the two open houses that matter among a year of business meetings, and
        most of the choices would return nothing.

        Both sides of the join are organization-scoped. Prospect exclusions
        suppress confidential records from both counts and returned events.
        """
        query = (
            select(
                Event.id,
                Event.title,
                Event.event_type,
                Event.start_datetime,
                func.count(func.distinct(ProspectiveMember.id)).label("prospect_count"),
            )
            .join(
                ProspectiveMember,
                ProspectiveMember.metadata_["source_event_id"].as_string() == Event.id,
            )
            .where(
                Event.organization_id == organization_id,
                ProspectiveMember.organization_id == organization_id,
            )
            .group_by(Event.id, Event.title, Event.event_type, Event.start_datetime)
            .order_by(Event.start_datetime.desc())
            .limit(limit)
        )
        query = self._apply_prospect_exclusions(query, exclude_prospect_ids)
        rows = (await self.db.execute(query)).all()
        return [
            {
                "event_id": str(row.id),
                "title": row.title,
                "event_type": (
                    row.event_type.value
                    if hasattr(row.event_type, "value")
                    else row.event_type
                ),
                "start_datetime": row.start_datetime,
                "prospect_count": row.prospect_count or 0,
            }
            for row in rows
        ]

    async def list_event_links(
        self,
        prospect_id: str,
        organization_id: str,
    ) -> List[Dict[str, Any]]:
        """List all event links for a prospect, enriched with event details."""
        # Verify prospect belongs to org
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            raise ValueError("Prospect not found")

        query = (
            select(ProspectEventLink)
            .where(ProspectEventLink.prospect_id == prospect_id)
            .order_by(ProspectEventLink.created_at.desc())
        )
        result = await self.db.execute(query)
        links = list(result.scalars().all())

        # Batch-fetch every referenced Event/User once instead of a query per
        # link (was a 2N+1 shape — one Event and, when set, one User lookup
        # per row).
        event_ids = {link.event_id for link in links if link.event_id}
        events_by_id: Dict[str, Event] = {}
        if event_ids:
            events_result = await self.db.execute(
                select(Event)
                .where(Event.id.in_(event_ids))
                .options(selectinload(Event.location_obj))
            )
            events_by_id = {e.id: e for e in events_result.scalars().all()}

        linker_ids = {link.linked_by for link in links if link.linked_by}
        linkers_by_id: Dict[str, User] = {}
        if linker_ids:
            linkers_result = await self.db.execute(
                select(User).where(User.id.in_(linker_ids))
            )
            linkers_by_id = {u.id: u for u in linkers_result.scalars().all()}

        enriched: List[Dict[str, Any]] = []
        for link in links:
            event = events_by_id.get(link.event_id)

            linker_name = None
            if link.linked_by:
                linker = linkers_by_id.get(link.linked_by)
                if linker:
                    linker_name = linker.display_name

            enriched.append(
                {
                    "id": link.id,
                    "prospect_id": link.prospect_id,
                    "event_id": link.event_id,
                    "event_title": event.title if event else None,
                    "event_type": (
                        event.event_type.value if event and event.event_type else None
                    ),
                    "custom_category": (event.custom_category if event else None),
                    "event_start": event.start_datetime if event else None,
                    "event_end": event.end_datetime if event else None,
                    "event_location": (
                        self._format_event_location(event, organization_id) or None
                        if event
                        else None
                    ),
                    "is_cancelled": event.is_cancelled if event else False,
                    "notes": link.notes,
                    "linked_by": link.linked_by,
                    "linked_by_name": linker_name,
                    "created_at": link.created_at,
                }
            )
        return enriched

    async def link_event(
        self,
        prospect_id: str,
        event_id: str,
        organization_id: str,
        linked_by: str,
        notes: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Link an event to a prospect."""
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            raise ValueError("Prospect not found")

        # Verify event exists and belongs to same org
        event_result = await self.db.execute(
            select(Event)
            .where(
                and_(
                    Event.id == event_id,
                    Event.organization_id == organization_id,
                )
            )
            .options(selectinload(Event.location_obj))
        )
        event = event_result.scalar_one_or_none()
        if not event:
            raise ValueError("Event not found")

        # Check for duplicate link
        existing = await self.db.execute(
            select(ProspectEventLink).where(
                and_(
                    ProspectEventLink.prospect_id == prospect_id,
                    ProspectEventLink.event_id == event_id,
                )
            )
        )
        if existing.scalar_one_or_none():
            raise ValueError("Event is already linked to this prospect")

        link = ProspectEventLink(
            id=generate_uuid(),
            prospect_id=prospect_id,
            event_id=event_id,
            notes=notes,
            linked_by=linked_by,
        )
        # The check above cannot see a link a concurrent request has not yet
        # committed, so two coordinators linking the same event at once both
        # pass it and the second insert hits idx_prospect_event_link_unique.
        # The SAVEPOINT confines that failure to the insert, leaving the
        # session usable, and the duplicate is answered as the 400 the check
        # would have given, not a 500.
        try:
            async with self.db.begin_nested():
                self.db.add(link)
                await self.db.flush()
        except IntegrityError:
            # Only the duplicate is a 400. Any other integrity failure (the
            # prospect or event deleted concurrently) is re-raised. A locking
            # read, because a plain SELECT answers from this transaction's
            # snapshot, taken before the other insert committed (pitfall #27).
            recheck = await self.db.execute(
                select(ProspectEventLink.id)
                .where(
                    ProspectEventLink.prospect_id == prospect_id,
                    ProspectEventLink.event_id == event_id,
                )
                .with_for_update()
            )
            if recheck.scalars().first() is None:
                raise
            raise ValueError("This event is already linked to the applicant")

        await self._log_activity(
            prospect_id=prospect_id,
            action="event_linked",
            details={
                "event_id": event_id,
                "event_title": event.title,
            },
            performed_by=linked_by,
        )

        await self.db.commit()

        # The commit expired every attribute on `link`, and the response below
        # reads several of them — including the server-side `created_at`. Those
        # reads are synchronous, so the lazy reload they trigger raises
        # MissingGreenlet and the POST 500s on a link it did create.
        await self.db.refresh(link)

        # Return enriched response
        linker_result = await self.db.execute(select(User).where(User.id == linked_by))
        linker = linker_result.scalar_one_or_none()
        linker_name = linker.display_name if linker else None

        return {
            "id": link.id,
            "prospect_id": link.prospect_id,
            "event_id": link.event_id,
            "event_title": event.title,
            "event_type": (event.event_type.value if event.event_type else None),
            "custom_category": event.custom_category,
            "event_start": event.start_datetime,
            "event_end": event.end_datetime,
            "event_location": (
                self._format_event_location(event, organization_id) or None
            ),
            "is_cancelled": event.is_cancelled,
            "notes": link.notes,
            "linked_by": link.linked_by,
            "linked_by_name": linker_name,
            "created_at": link.created_at,
        }

    async def unlink_event(
        self,
        prospect_id: str,
        link_id: str,
        organization_id: str,
        unlinked_by: str,
    ) -> bool:
        """Remove an event link from a prospect."""
        prospect = await self.get_prospect(prospect_id, organization_id)
        if not prospect:
            return False

        result = await self.db.execute(
            select(ProspectEventLink).where(
                and_(
                    ProspectEventLink.id == link_id,
                    ProspectEventLink.prospect_id == prospect_id,
                )
            )
        )
        link = result.scalar_one_or_none()
        if not link:
            return False

        event_id = link.event_id
        await self.db.execute(
            delete(ProspectEventLink).where(ProspectEventLink.id == link_id)
        )

        await self._log_activity(
            prospect_id=prospect_id,
            action="event_unlinked",
            details={"event_id": event_id, "link_id": link_id},
            performed_by=unlinked_by,
        )

        await self.db.commit()
        return True

    @staticmethod
    def _open_meeting_event_conditions(organization_id: str) -> List[Any]:
        """An event an applicant can still go to: in this org, not over, live.

        "Not over" is ``end_datetime`` rather than the start, so a meeting in
        progress is still the one to name — an applicant reading the page at
        7:15 for a 7:00 meeting should be told to come, not sent to next month.
        """
        return [
            Event.organization_id == str(organization_id),
            Event.end_datetime > datetime.now(timezone.utc),
            Event.is_cancelled.is_(False),
            or_(Event.is_draft.is_(None), Event.is_draft.is_(False)),
            # An applicant is never in a restricted meeting's audience.
            public_event_clause(),
        ]

    async def _next_event_for_meeting_config(
        self, organization_id: str, config: Dict[str, Any]
    ) -> Optional[Event]:
        """The next open event a meeting stage's linked type and category accept.

        One definition shared by the stage's auto-link and the applicant's
        status page, so the page never names a meeting the coordinator's view
        does not link (CLAUDE.md Pitfall #29).
        """
        event_type = config.get("linked_event_type")
        if not event_type:
            return None
        conditions = self._open_meeting_event_conditions(organization_id)
        conditions.append(Event.event_type == event_type)
        event_category = config.get("linked_event_category")
        if event_category:
            conditions.append(Event.custom_category == event_category)
        result = await self.db.execute(
            select(Event)
            .options(selectinload(Event.location_obj))
            .where(and_(*conditions))
            .order_by(Event.start_datetime.asc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def _linked_open_meeting_event(
        self, prospect_id: str, organization_id: str, config: Dict[str, Any]
    ) -> Optional[Event]:
        """The earliest open event this applicant is linked to for the stage."""
        result = await self.db.execute(
            select(Event)
            .options(selectinload(Event.location_obj))
            .join(ProspectEventLink, ProspectEventLink.event_id == Event.id)
            .where(
                ProspectEventLink.prospect_id == str(prospect_id),
                *self._open_meeting_event_conditions(organization_id),
            )
            .order_by(Event.start_datetime.asc())
        )
        for event in result.scalars():
            if meeting_config_matches_event(config, event):
                return event
        return None

    async def _auto_link_event_for_step(
        self,
        prospect: ProspectiveMember,
        step: MembershipPipelineStep,
    ) -> bool:
        """
        Auto-link the next upcoming event when a prospect enters a meeting
        step that has a linked_event_type configured.

        The event is selected based on the current date (not when the prospect
        entered the pipeline), so even if months have passed, it always finds
        the *next* upcoming event matching the type and optional category.
        Returns whether a new link was made.
        """
        if not step.config or not isinstance(step.config, dict):
            return False

        event_type = step.config.get("linked_event_type")
        if not event_type:
            return False

        event_category = step.config.get("linked_event_category")
        event = await self._next_event_for_meeting_config(
            prospect.organization_id, step.config
        )
        if not event:
            return False

        # Check if already linked
        existing = await self.db.execute(
            select(ProspectEventLink).where(
                and_(
                    ProspectEventLink.prospect_id == prospect.id,
                    ProspectEventLink.event_id == event.id,
                )
            )
        )
        if existing.scalar_one_or_none():
            return False

        link = ProspectEventLink(
            id=generate_uuid(),
            prospect_id=prospect.id,
            event_id=event.id,
            notes=f"Auto-linked: next {event_type}"
            + (f" ({event_category})" if event_category else ""),
        )
        # A concurrent link of the same event (a coordinator's, or a second
        # advance) can land between the check above and this insert. The
        # SAVEPOINT keeps that duplicate from failing the caller's advance,
        # which commits after this returns: the applicant is linked either way.
        try:
            async with self.db.begin_nested():
                self.db.add(link)
                await self.db.flush()
        except IntegrityError:
            recheck = await self.db.execute(
                select(ProspectEventLink.id)
                .where(
                    ProspectEventLink.prospect_id == prospect.id,
                    ProspectEventLink.event_id == event.id,
                )
                .with_for_update()
            )
            if recheck.scalars().first() is None:
                raise
            return False

        await self._log_activity(
            prospect_id=prospect.id,
            action="event_auto_linked",
            details={
                "event_id": event.id,
                "event_title": event.title,
                "step_id": step.id,
                "step_name": step.name,
            },
            performed_by=None,
        )
        return True

    async def roll_forward_missed_meeting(
        self, prospect_id: str, organization_id: str
    ) -> bool:
        """Record a missed meeting and link the applicant to the next one.

        A meeting stage links its applicant to one event, once, on arrival
        (:meth:`_auto_link_event_for_step`). An applicant who misses it was
        left linked to a meeting in the past, with nothing on their record to
        say so and nothing pointing them at the next. The status page already
        names the next meeting the moment the missed one ends; this brings the
        record into line.

        Missed means: a linked event the stage accepts, over, its attendance
        **settled** (:func:`~app.services.event_service.attendance_is_settled`),
        and no check-in by this applicant there. Settled rather than merely
        over, because an organizer may still add the check-in at the door they
        forgot — recording a miss before then would put a false mark on the
        applicant's record. Any check-in at a linked event, settled or not,
        stops the pass: attending is the advance pass's business, not this one.

        Safe to run twice (CLAUDE.md Pitfall #36): an open linked event means
        there is nothing to do, a miss is recorded once per event (keyed on the
        event id in the activity log), and the link itself is unique on
        ``(prospect_id, event_id)``. Returns whether anything was written.
        """
        from app.services.event_service import attendance_is_settled

        prospect = (
            await self.db.execute(
                select(ProspectiveMember)
                .where(
                    ProspectiveMember.id == str(prospect_id),
                    ProspectiveMember.organization_id == str(organization_id),
                )
                .options(selectinload(ProspectiveMember.current_step))
                # The nightly pass shares one session across applicants; read
                # the stage they are on now, not a copy cached earlier in it.
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if prospect is None or prospect.status != ProspectStatus.ACTIVE:
            return False
        step = prospect.current_step
        if step is None or effective_step_type(step) != PipelineStepType.MEETING:
            return False
        config = step.config or {}
        if not config.get("linked_event_type"):
            return False

        if await self._linked_open_meeting_event(
            str(prospect.id), str(organization_id), config
        ):
            return False

        linked = [
            event
            for event in (
                await self.db.execute(
                    select(Event)
                    .join(ProspectEventLink, ProspectEventLink.event_id == Event.id)
                    .where(
                        ProspectEventLink.prospect_id == str(prospect.id),
                        Event.organization_id == str(organization_id),
                        Event.is_cancelled.is_(False),
                    )
                )
            ).scalars()
            if meeting_config_matches_event(config, event)
        ]
        attended = set(
            (
                await self.db.execute(
                    select(EventExternalAttendee.event_id).where(
                        EventExternalAttendee.prospect_id == str(prospect.id),
                        EventExternalAttendee.checked_in.is_(True),
                    )
                )
            ).scalars()
        )
        if any(str(event.id) in attended for event in linked):
            return False

        now = datetime.now(timezone.utc)
        if not all(attendance_is_settled(event, now) for event in linked):
            return False

        recorded = {
            str((log.details or {}).get("event_id"))
            for log in (
                await self.db.execute(
                    select(ProspectActivityLog).where(
                        ProspectActivityLog.prospect_id == str(prospect.id),
                        ProspectActivityLog.action == "meeting_missed",
                    )
                )
            ).scalars()
        }
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()

        wrote = False
        for event in sorted(linked, key=lambda e: e.start_datetime):
            if str(event.id) in recorded:
                continue
            when = format_in_org_timezone(
                event.start_datetime, org, "%B %d, %Y at %I:%M %p"
            )
            await self._log_activity(
                prospect_id=str(prospect.id),
                action="meeting_missed",
                details={
                    "event_id": str(event.id),
                    "event_title": event.title,
                    "step_id": str(step.id),
                    "step_name": step.name,
                    "notes": f"Not checked in at {event.title} on {when}.",
                },
            )
            wrote = True

        return await self._auto_link_event_for_step(prospect, step) or wrote
