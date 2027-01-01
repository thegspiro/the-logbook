"""
Personal Data Export Service (data portability)

Builds a complete, machine-readable export of everything the system stores
about one member — the "download my data" right under privacy frameworks
(ISO/IEC 27701, HIPAA right of access for the medical-screening section,
GDPR-style portability). The export is self-service and self-scoped: a
member can only ever export their own records.

Section list is driven by _EXPORT_SECTIONS below; when a new model storing
member personal data is added, add a row there (and to the anonymization
service) — docs/COMPLIANCE.md tracks this obligation.
"""

import enum
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Result, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin_hours import AdminHoursEntry
from app.models.apparatus import ApparatusOperator, DriverException
from app.models.apparatus_event import ApparatusEventSeatRequest, EventApparatusSeat
from app.models.attendance_waiver import (
    AttendanceWaiverAttachment,
    AttendanceWaiverDeclineReminder,
    AttendanceWaiverRequest,
    AttendanceWaiverRequestAction,
)
from app.models.audit import AuditLog
from app.models.consent import UserConsent
from app.models.crr import CrrActivityMember
from app.models.event import EventAttendancePetition, EventRSVP, RSVPHistory
from app.models.external_shift_hours import ExternalShiftHours
from app.models.facilities import FacilityAccessKey
from app.models.finance import ExpenseLineItem, ExpenseReport, MemberDues
from app.models.forms import FormSubmission
from app.models.historical_import import ImportedSignupReview
from app.models.inventory import (
    CheckOutRecord,
    DepartureClearance,
    EquipmentRequest,
    ItemAssignment,
    ItemIssuance,
    MemberSizePreferences,
    NFPAExposureRecord,
    ReturnRequest,
)
from app.models.knowledge_test import KnowledgeTestAttempt, KnowledgeTestEvidence
from app.models.leave_request import LeaveRequest
from app.models.medical_screening import ScreeningRecord
from app.models.meeting import MeetingAttendee
from app.models.member_position_term import MemberPositionTerm
from app.models.member_rank_term import MemberRankTerm
from app.models.member_supervisor import MemberSupervisorAssignment
from app.models.notification import (
    DepartmentMessageRead,
    DepartmentMessageRecipient,
    NotificationLog,
)
from app.models.organization_officer import OrganizationOfficer
from app.models.qualification import MemberQualification
from app.models.reimbursement_request import ReimbursementRequest
from app.models.skills_testing import SkillTemplate, SkillTest
from app.models.staffing_hold import StaffingHold
from app.models.storefront import StoreOrder, StoreOrderItem
from app.models.suggestion import Suggestion
from app.models.training import (
    CourseCohortMember,
    InstructorQualification,
    MemberCompetency,
    ProgramEnrollment,
    RenewalTask,
    ShiftAssignment,
    ShiftAttendance,
    ShiftCompletionReport,
    ShiftSwapRequest,
    ShiftTimeOff,
    ShiftWaitlistEntry,
    StandingShiftClaim,
    TrainingEffectivenessEvaluation,
    TrainingRecord,
    TrainingRequirementOverride,
    TrainingSubmission,
    TrainingWaiver,
)
from app.models.user import (
    MemberLeaveOfAbsence,
    MemberServicePeriod,
    MembershipTierDeferral,
    User,
    user_positions,
)
from app.services.skills_testing_service import (
    redact_test_for_view,
    resolve_result_view,
)
from app.services.training_module_config_service import TrainingModuleConfigService

# Never exported, regardless of model: credentials, second factors, and
# unguessable tokens are security material, not personal data the subject
# needs back.
_EXCLUDED_COLUMNS = frozenset(
    {
        "password_hash",
        "mfa_secret",
        "mfa_backup_codes",
        "mfa_last_timestep",
        "password_reset_token",
        "password_reset_expires_at",
        "calendar_feed_token",
        "calendar_feed_token_hash",
        "oauth_subject",
        # A credential like the feed token: a file that leaves the system
        # must not carry a code that scans as the member at a station.
        "badge_code",
    }
)

# (section name, model, FK attribute pointing at the member)
_EXPORT_SECTIONS: list[tuple[str, type[Any], str]] = [
    ("training_records", TrainingRecord, "user_id"),
    ("program_enrollments", ProgramEnrollment, "user_id"),
    ("training_submissions", TrainingSubmission, "submitted_by"),
    ("training_waivers", TrainingWaiver, "user_id"),
    ("attendance_waiver_requests", AttendanceWaiverRequest, "user_id"),
    # Which sessions the member was reminded about after declining: a record
    # of their own answers (2026-11-30).
    (
        "attendance_waiver_decline_reminders",
        AttendanceWaiverDeclineReminder,
        "user_id",
    ),
    ("competencies", MemberCompetency, "user_id"),
    ("instructor_qualifications", InstructorQualification, "user_id"),
    ("shift_attendance", ShiftAttendance, "user_id"),
    ("shift_assignments", ShiftAssignment, "user_id"),
    # Imported sign-ups compared with recorded time, and each answer given.
    ("imported_signups", ImportedSignupReview, "user_id"),
    ("shift_time_off", ShiftTimeOff, "user_id"),
    ("event_rsvps", EventRSVP, "user_id"),
    ("meeting_attendance", MeetingAttendee, "user_id"),
    ("admin_hours", AdminHoursEntry, "user_id"),
    ("leaves_of_absence", MemberLeaveOfAbsence, "user_id"),
    ("staffing_holds", StaffingHold, "user_id"),
    ("medical_screening_records", ScreeningRecord, "user_id"),
    ("dues", MemberDues, "user_id"),
    ("size_preferences", MemberSizePreferences, "user_id"),
    ("equipment_assignments", ItemAssignment, "user_id"),
    ("equipment_checkouts", CheckOutRecord, "user_id"),
    ("equipment_issuances", ItemIssuance, "user_id"),
    ("departure_clearances", DepartureClearance, "user_id"),
    ("consents", UserConsent, "user_id"),
    ("service_periods", MemberServicePeriod, "user_id"),
    ("membership_tier_deferrals", MembershipTierDeferral, "user_id"),
    ("position_terms", MemberPositionTerm, "user_id"),
    ("rank_terms", MemberRankTerm, "user_id"),
    ("offices_held", OrganizationOfficer, "user_id"),
    ("supervisors", MemberSupervisorAssignment, "member_id"),
    ("qualifications", MemberQualification, "user_id"),
    ("apparatus_operator_records", ApparatusOperator, "user_id"),
    ("driver_exceptions", DriverException, "user_id"),
    ("requirement_exemptions", TrainingRequirementOverride, "user_id"),
    ("renewal_tasks", RenewalTask, "user_id"),
    ("class_enrollments", CourseCohortMember, "user_id"),
    ("knowledge_test_attempts", KnowledgeTestAttempt, "user_id"),
    ("knowledge_test_files", KnowledgeTestEvidence, "user_id"),
    ("training_evaluations", TrainingEffectivenessEvaluation, "user_id"),
    ("external_shift_hours", ExternalShiftHours, "user_id"),
    ("standing_shift_claims", StandingShiftClaim, "user_id"),
    ("shift_waitlist", ShiftWaitlistEntry, "user_id"),
    ("shift_swap_requests", ShiftSwapRequest, "requesting_user_id"),
    ("event_seats", EventApparatusSeat, "user_id"),
    ("event_seat_requests", ApparatusEventSeatRequest, "user_id"),
    ("rsvp_history", RSVPHistory, "user_id"),
    ("event_attendance_requests", EventAttendancePetition, "user_id"),
    ("community_risk_reduction_hours", CrrActivityMember, "user_id"),
    ("leave_requests", LeaveRequest, "user_id"),
    ("exposure_records", NFPAExposureRecord, "user_id"),
    ("equipment_requests", EquipmentRequest, "requester_id"),
    ("return_requests", ReturnRequest, "requester_id"),
    ("facility_access_keys", FacilityAccessKey, "assigned_to_user_id"),
    ("store_orders", StoreOrder, "user_id"),
    ("expense_reports", ExpenseReport, "submitted_by"),
    ("reimbursement_requests", ReimbursementRequest, "requested_by"),
    ("form_submissions", FormSubmission, "submitted_by"),
    # An anonymous suggestion has no author on record, so it cannot be here.
    ("suggestions", Suggestion, "submitted_by"),
    ("department_messages_received", DepartmentMessageRecipient, "user_id"),
    ("department_messages_read", DepartmentMessageRead, "user_id"),
    ("notifications", NotificationLog, "recipient_id"),
]

# Columns the member's own screens withhold, by table. A download must not be
# a way around them.
_SECTION_EXCLUDED: dict[type, frozenset[str]] = {
    # May be a door code, which would open the door for whoever has the file.
    FacilityAccessKey: frozenset({"key_identifier", "notes"}),
    # The integration result can name records the submission was matched to,
    # and a sensitive answer is not shown back to the member who gave it.
    FormSubmission: frozenset({"integration_result", "sensitive_data"}),
    # The paper and its marking carry the answer key.
    KnowledgeTestAttempt: frozenset(
        {"questions_snapshot", "question_results", "credit_note"}
    ),
    # An officer's remark, shown only to those who settle sign-ups.
    ImportedSignupReview: frozenset({"note"}),
    KnowledgeTestEvidence: frozenset({"file_path"}),
    # Only the officers' waiting list shows why a member was set aside.
    MembershipTierDeferral: frozenset({"note"}),
    StoreOrder: frozenset({"admin_notes"}),
    Suggestion: frozenset({"internal_note", "follow_up_key_hash"}),
    # What a supervisor observed, not the member's own answers.
    TrainingEffectivenessEvaluation: frozenset(
        {
            "behavior_observations",
            "behavior_rating",
            "results_metrics",
            "results_notes",
        }
    ),
}

# Sections built by their own query below rather than from the list above.
_OTHER_TABLES = frozenset(
    {
        user_positions.name,
        SkillTest.__tablename__,
        ShiftCompletionReport.__tablename__,
    }
)


def exported_tables() -> frozenset[str]:
    """Every table that names a member and is in their export."""
    return _OTHER_TABLES | {model.__table__.name for _, model, _ in _EXPORT_SECTIONS}


# Shift completion reports are evaluations ABOUT the trainee — subject-access
# material — but reviewer-internal notes concern the review process, not the
# subject, and stay out of the export.
_SHIFT_REPORT_EXCLUDED = frozenset({"reviewer_notes", "review_history"})

_SHIFT_REPORT_VISIBILITY_COLUMNS = {
    "show_performance_rating": "performance_rating",
    "show_officer_narrative": "officer_narrative",
    "show_areas_of_strength": "areas_of_strength",
    "show_areas_for_improvement": "areas_for_improvement",
    "show_skills_observed": "skills_observed",
}


def _serialize_value(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, enum.Enum):
        return value.value
    if isinstance(value, Decimal):
        return str(value)
    return value


def _utc_iso(value: datetime | None) -> str | None:
    """An aggregate skips the column's UTC typing, so MySQL's naive value
    needs its offset put back to read like every other time in the file."""
    if value is None:
        return None
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).isoformat()


def _row_to_dict(obj: Any, extra_excluded: frozenset = frozenset()) -> dict:
    """Serialize a model row column-by-column, skipping security material."""
    data: dict[str, Any] = {}
    for column in obj.__table__.columns:
        name = column.name
        if name in _EXCLUDED_COLUMNS or name in extra_excluded:
            continue
        data[name] = _serialize_value(getattr(obj, name, None))
    return data


class DataExportService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def export_user_data(self, user: User) -> dict:
        """Assemble the full personal-data export for one member."""
        # Load any expired/deferred attributes (e.g. server_default
        # timestamps right after an INSERT) up front — column access during
        # serialization must not trigger implicit lazy IO in async SQLAlchemy.
        await self.db.refresh(user)
        export: dict[str, Any] = {
            "export_format": "the-logbook/personal-data-export/v1",
            "generated_at": datetime.now(UTC).isoformat(),
            "profile": _row_to_dict(user),
        }

        for section, model, fk_attr in _EXPORT_SECTIONS:
            result: Result[Any] = await self.db.execute(
                select(model).where(getattr(model, fk_attr) == user.id)
            )
            hidden = _SECTION_EXCLUDED.get(model, frozenset())
            export[section] = [
                _row_to_dict(row, hidden) for row in result.scalars().all()
            ]

        export["store_order_items"] = await self._child_rows(
            StoreOrderItem,
            StoreOrderItem.order_id,
            [order["id"] for order in export["store_orders"]],
        )
        export["expense_report_items"] = await self._child_rows(
            ExpenseLineItem,
            ExpenseLineItem.expense_report_id,
            [report["id"] for report in export["expense_reports"]],
        )
        positions = await self.db.execute(
            select(user_positions).where(user_positions.c.user_id == user.id)
        )
        export["positions"] = [
            {name: _serialize_value(value) for name, value in row.items()}
            for row in positions.mappings().all()
        ]

        # The decision log of the member's own waiver requests, deciders'
        # notes included: the member already reads them on the request. Joined
        # through the request, because an action row names its actor, not the
        # member who asked: a note this member wrote as a decider on someone
        # else's request is about that person and stays out.
        actions_result = await self.db.execute(
            select(AttendanceWaiverRequestAction)
            .join(
                AttendanceWaiverRequest,
                AttendanceWaiverRequest.id == AttendanceWaiverRequestAction.request_id,
            )
            .where(
                AttendanceWaiverRequest.user_id == user.id,
                AttendanceWaiverRequestAction.organization_id
                == str(user.organization_id),
            )
            .order_by(
                AttendanceWaiverRequestAction.created_at,
                AttendanceWaiverRequestAction.id,
            )
        )
        export["attendance_waiver_request_actions"] = [
            _row_to_dict(row) for row in actions_result.scalars().all()
        ]
        # What the member filed with those requests: the record of each
        # document, not its bytes (the member downloads those from the
        # request), and not where it is stored on the server.
        files_result = await self.db.execute(
            select(AttendanceWaiverAttachment)
            .join(
                AttendanceWaiverRequest,
                AttendanceWaiverRequest.id == AttendanceWaiverAttachment.request_id,
            )
            .where(
                AttendanceWaiverRequest.user_id == user.id,
                AttendanceWaiverAttachment.organization_id == str(user.organization_id),
            )
            .order_by(
                AttendanceWaiverAttachment.request_id,
                AttendanceWaiverAttachment.ordinal,
            )
        )
        export["attendance_waiver_attachments"] = [
            _row_to_dict(row, frozenset({"file_path"}))
            for row in files_result.scalars().all()
        ]

        # An export must not provide a second path around the trainee-facing
        # report policy. Only officer-released reports are visible, and fields
        # disabled by the organization's visibility configuration stay hidden.
        config = await TrainingModuleConfigService(self.db).get_config(
            user.organization_id
        )
        export["skill_tests"] = await self._skill_tests(user, config)
        visibility = config.to_visibility_dict()
        # Fail closed, and do not restate the default. `to_visibility_dict`
        # always returns every key already coerced to a real boolean — its own
        # `_b()` encodes "officer narrative off, everything else on" — so the
        # second argument here is unreachable today. It was
        # `setting != "show_officer_narrative"`, a second copy of that policy
        # which would have defaulted a *missing* key to visible: an export is
        # the one path where silently revealing an officer's evaluation of a
        # trainee cannot be taken back. If a key ever does go missing, hide the
        # field and let the gap show up as an absence rather than a disclosure.
        hidden_report_columns = frozenset(
            column
            for setting, column in _SHIFT_REPORT_VISIBILITY_COLUMNS.items()
            if not visibility.get(setting, False)
        )
        report_result = await self.db.execute(
            select(ShiftCompletionReport).where(
                ShiftCompletionReport.organization_id == str(user.organization_id),
                ShiftCompletionReport.trainee_id == user.id,
                ShiftCompletionReport.review_status == "approved",
            )
        )
        export["shift_completion_reports"] = [
            _row_to_dict(row, _SHIFT_REPORT_EXCLUDED | hidden_report_columns)
            for row in report_result.scalars().all()
        ]

        # Audit rows are append-only security records, not subject data;
        # export a summary instead of the (potentially enormous) rows.
        audit_result = await self.db.execute(
            select(
                func.count(),
                func.min(AuditLog.timestamp),
                func.max(AuditLog.timestamp),
            ).where(AuditLog.user_id == str(user.id))
        )
        count, first_ts, last_ts = audit_result.one()
        export["audit_log_summary"] = {
            "entries": count,
            "first_entry_at": _utc_iso(first_ts),
            "last_entry_at": _utc_iso(last_ts),
        }

        return export

    async def _child_rows(
        self, model: type[Any], parent_column: Any, parent_ids: list[str]
    ) -> list[dict]:
        """Line items of records already limited to this member."""
        if not parent_ids:
            return []
        rows = await self.db.execute(select(model).where(parent_column.in_(parent_ids)))
        return [_row_to_dict(row) for row in rows.scalars().all()]

    async def _skill_tests(self, user: User, config: Any) -> list[dict]:
        """The member's skill tests, under the policy My Training applies.

        A department can withhold a result, release it later, or show the marks
        without the examiner's notes. The member is read as the person tested
        and nothing else, so holding an officer position does not lift the
        policy from their own result.
        """
        rows = await self.db.execute(
            select(SkillTest, SkillTemplate)
            .outerjoin(SkillTemplate, SkillTemplate.id == SkillTest.template_id)
            .where(
                SkillTest.organization_id == str(user.organization_id),
                SkillTest.candidate_id == user.id,
            )
        )
        exported = []
        for test, template in rows.all():
            view = resolve_result_view(
                test,
                template,
                config,
                is_officer=False,
                user_id=str(user.id),
                subject_only=True,
            )
            if view != "none":
                exported.append(redact_test_for_view(_row_to_dict(test), view))
        return exported
