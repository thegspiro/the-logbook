"""Shared stations, driven through the real API with a screen and a phone.

The screen and the phone are two HTTP clients with their own cookie jars, since
who holds which cookie is what these rules are made of.
"""

import hashlib
import re
import uuid
from datetime import date, datetime, timedelta, timezone

import httpx
import pyotp
import pytest
from fastapi import FastAPI
from sqlalchemy import func, select, update

from app.api.v1.api import api_router
from app.core.config import settings
from app.core.database import get_db
from app.core.security import hash_password
from app.core.station_areas import STATION_AREAS, normalize_areas, station_allows
from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    EvocLevel,
)
from app.models.audit import AuditLog
from app.models.compliance_config import ComplianceConfig
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.integration import Integration
from app.models.inventory import (
    DepartureClearance,
    DepartureType,
    InventoryCategory,
    InventoryItem,
    InventoryLot,
)
from app.models.location import Location
from app.models.nfc_tag import NfcTag, NfcTagStatus
from app.models.operational_rank import OperationalRank
from app.models.passkey import UserPasskey
from app.models.skills_testing import SkillTemplate, SkillTest
from app.models.station import Station, StationCode, StationReturnPoint
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    Shift,
    ShiftCompletionReport,
    ShiftTimeOff,
    SubmissionStatus,
    TrainingProgram,
    TrainingRecord,
    TrainingSubmission,
    TrainingType,
)
from app.models.user import LeaveType, MemberLeaveOfAbsence, Organization, Role
from app.models.user import Session as UserSession
from app.models.user import User, UserStatus
from app.services import event_check_in_code
from app.services.auth_service import AuthService
from app.services.member_badge_service import MemberBadgeService
from app.services.member_supervisor_service import MemberSupervisorService
from app.services.nfc_tag_service import hash_tag_uid
from app.services.station_pin_service import StationPinService, is_easy_pin
from app.services.station_service import (
    MAX_PENDING_SETUPS,
    StationError,
    StationService,
    clean_return_path,
    normalize_setup_code,
)
from app.services.training_session_service import TrainingSessionService

PASSWORD = "Quarter-Master-42!"
V1 = "/api/v1"


# ---------------------------------------------------------------------------
# Rules that need no database
# ---------------------------------------------------------------------------


# Fixed, so a parametrized test keeps its name from run to run.
A_TEST = "3f1c9a52-7f0e-4c1b-9b59-6d2a8f0c1e11"


@pytest.mark.unit
class TestAreas:
    def test_an_area_opens_its_own_endpoints(self):
        assert station_allows(["inventory"], "GET", f"{V1}/inventory/items")
        assert station_allows(["inventory"], "POST", f"{V1}/inventory/checkout")

    def test_another_area_stays_closed(self):
        assert not station_allows(["inventory"], "GET", f"{V1}/scheduling/shifts")

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/meetings/waiver-requests/series-eligibility"),
            ("POST", "/meetings/waiver-requests"),
            ("POST", "/meetings/waiver-requests/series"),
            ("POST", "/training/waivers/requests"),
        ],
    )
    def test_replying_to_an_event_can_ask_to_be_excused(self, method, path):
        assert station_allows(["events"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            # Saved needs can be medical; a reply sends them without showing them.
            ("GET", "/users/me/event-needs"),
            ("PUT", "/users/me/event-needs"),
            ("PUT", "/meetings/waiver-requests/policy"),
            ("GET", "/meetings/waiver-requests"),
            ("GET", "/meetings/waiver-requests/report"),
            ("POST", "/meetings/waiver-requests/some-id/approve"),
        ],
    )
    def test_deciding_those_requests_stays_closed(self, method, path):
        assert not station_allows(["events"], method, V1 + path)

    @pytest.mark.parametrize(
        "path",
        [
            "/users/me",
            "/auth/step-up",
            "/auth/passkeys",
            "/auth/session/kiosk",
            "/stations",
            "/station-sign-in/approve",
            "/settings",
            "/inventory-something-new",
            "/something-nobody-has-listed",
        ],
    )
    def test_everything_unlisted_is_closed_whatever_the_areas(self, path):
        assert not station_allows(list(STATION_AREAS), "GET", V1 + path)
        assert not station_allows(list(STATION_AREAS), "POST", V1 + path)

    @pytest.mark.parametrize(
        "path",
        [
            "/apparatus/evoc-levels",
            "/apparatus/evoc-levels/l-1",
            "/apparatus/maintenance-types/t-1",
            "/apparatus/statuses/s-1",
            "/apparatus/types/t-1",
            "/compliance/config",
            "/compliance/config/profiles/p-1",
            "/crr/activity-types",
            "/crr/activity-types/t-1/measures",
            "/crr/measures/m-1",
            "/crr/settings",
            "/crr/tags/t-1",
            "/equipment-checks/compartments/c-1",
            "/equipment-checks/compartments/c-1/items/bulk-delete",
            "/equipment-checks/inventory-links/undo",
            "/equipment-checks/items/i-1",
            "/equipment-checks/templates",
            "/equipment-checks/templates/t-1",
            "/equipment-checks/templates/t-1/compartments/replace",
            "/events/settings",
            "/inventory/allowances",
            "/inventory/allowances/a-1",
            "/inventory/setup/category-presets",
            "/scheduling/eligibility/settings",
            "/scheduling/external-hours/agencies/a-1",
            "/scheduling/settings",
            "/scheduling/shift-settings",
            "/training/certifications/alert-settings",
            "/training/module-config/config",
            "/training/shift-evaluation-templates",
            "/training/shift-evaluation-templates/settings",
            "/training/shift-evaluation-templates/t-1",
            "/training/submissions/config",
            "/training/waivers/requests/policy",
        ],
    )
    def test_department_settings_can_be_read_but_not_changed(self, path):
        areas = list(STATION_AREAS)
        assert station_allows(areas, "GET", V1 + path)
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            assert not station_allows(areas, method, V1 + path)

    @pytest.mark.parametrize("area", ["scheduling", "apparatus"])
    def test_a_driver_exception_is_asked_for_here_but_decided_elsewhere(self, area):
        base = f"{V1}/apparatus/driver-exceptions"
        assert station_allows([area], "POST", base)
        assert station_allows([area], "GET", f"{base}/approvers")
        for method, path in (
            ("GET", base),
            ("GET", f"{base}/"),
            ("GET", f"{base}/e-1"),
            ("POST", f"{base}/e-1/review"),
            ("POST", f"{base}/e-1/revoke"),
        ):
            assert not station_allows(list(STATION_AREAS), method, path)

    def test_a_repair_needs_a_station_with_apparatus(self):
        """It is filed on the rig's own record, whatever check it came from."""
        path = f"{V1}/equipment-checks/checks/c-1/repair"
        assert not station_allows(["inventory"], "POST", path)
        assert station_allows(["inventory", "apparatus"], "POST", path)

    def test_a_rule_for_one_record_does_not_open_the_lists_beside_it(self):
        for area, path in (
            ("events", "/scheduling/shifts/open"),
            ("events", "/scheduling/shifts/needing-closeout"),
            ("inventory", "/medical-supplies/items/export"),
            ("inventory", "/medical-supplies/items/import-template"),
        ):
            assert not station_allows([area], "GET", V1 + path), path
            one = path.rsplit("/", 1)[0] + f"/{uuid.uuid4()}"
            assert station_allows([area], "GET", V1 + one), one

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/checks"),
            ("PUT", "/checks/c-1/complete"),
            ("POST", "/checks/c-1/items/i-1/photos"),
            ("POST", "/shifts/s-1/checks"),
            ("POST", "/items/i-1/used"),
            ("DELETE", "/items/i-1/used"),
            ("PUT", "/items/i-1/quantity"),
            ("PUT", "/items/i-1/deployed-lots/l-1"),
            ("POST", "/items/i-1/swap"),
        ],
    )
    def test_checks_are_still_done_at_an_inventory_station(self, method, path):
        assert station_allows(["inventory"], method, f"{V1}/equipment-checks{path}")

    @pytest.mark.parametrize("method", ["GET", "POST"])
    @pytest.mark.parametrize(
        "path",
        [
            # Opens without a sign-in, from anywhere, until it is reset.
            "/scheduling/calendar-feed",
            "/scheduling/calendar-feed/rotate",
            "/training/shift-evaluations/preceptor-links/e-1",
            "/training/shift-evaluations/preceptor-links/e-1/send",
            # Lists of members' email addresses.
            "/scheduling/history-import",
            "/scheduling/history-import/i-1",
            "/training/external/providers",
            "/training/external/providers/p-1/user-mappings",
            # A reason that can name a diagnosis or treatment.
            "/training/waivers",
            "/training/waivers/w-1",
            "/training/waivers/requests/r-1",
            "/training/waivers/requests/r-1/attachments/a-1",
            "/training/waivers/requests/r-1/approve",
            "/training/waivers/requests/report",
            "/training/waivers/requests/report/export",
            "/training/requirements/r-1/overrides",
            "/training/requirements/r-1/overrides/o-1/revoke",
            "/scheduling/time-off/t-1/review",
            "/users/leaves-of-absence",
            # What a member's protective gear was exposed to, and at which call.
            "/inventory/items/i-1/exposures",
            # How every member stands, on one screen.
            "/compliance/annual-report",
            "/compliance/contributed-hours",
            "/compliance/incomplete-records",
            "/compliance/iso-readiness",
            "/compliance/record-completeness",
            "/training/certifications/expiring",
            "/training/competency/department",
            "/training/compliance-matrix",
            "/training/dashboard-summary",
            "/training/expiring-certifications",
            "/training/programs/programs/p-1/eligibility",
            "/training/programs/programs/p-1/enrollments",
            "/training/records/member-status",
            "/training/reports/compliance-forecast",
            "/scheduling/reports/member-hours",
            "/scheduling/reports/compliance",
            "/inventory/items/i-1/exposures/e-1/decon",
        ],
    )
    def test_some_pages_of_an_area_stay_closed(self, method, path):
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/training/reports/export"),
            ("POST", "/compliance/annual-report/export"),
            ("GET", "/training/module-config/my-training/export"),
            ("GET", "/training/programs/programs/p-1/export"),
            ("GET", "/training/skills-testing/tests/export/csv"),
            ("GET", "/equipment-checks/reports/export/csv"),
            ("GET", "/equipment-checks/reports/export/pdf"),
            ("GET", "/inventory/items/export"),
            ("GET", "/inventory/nfc-tags/export"),
            ("GET", "/inventory/not-seen/export"),
            ("POST", "/inventory/impact-planner/pdf"),
            ("GET", "/medical-supplies/items/export"),
            ("GET", "/medical-supplies/lots/export"),
            ("POST", "/events/e-1/rsvps/export-record"),
            ("GET", "/events/e-1/attachments/a-1/download"),
            ("GET", "/training/records/r-1/attachments/a-1/download"),
            ("GET", "/training/submissions/s-1/attachments/a-1/download"),
            ("GET", "/training/knowledge-tests/attempts/t-1/evidence/e-1/download"),
            ("GET", "/apparatus/a-1/documents/d-1/file"),
            ("GET", "/inventory/items/import-template"),
            ("GET", "/medical-supplies/items/import-template"),
            ("GET", "/equipment-checks/csv-sample"),
        ],
    )
    def test_no_area_sends_a_file(self, method, path):
        """A saved file would outlive the sign-out."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("area", "path"),
        [
            ("events", "/events/e-1/attachments"),
            ("training", "/training/records/r-1/attachments"),
            ("apparatus", "/apparatus/a-1/documents"),
            ("apparatus", "/apparatus/a-1/photos/p-1/file"),
        ],
    )
    def test_file_lists_and_photos_still_show(self, area, path):
        assert station_allows([area], "GET", V1 + path)

    @pytest.mark.parametrize(
        "path",
        [
            "/inventory/items/import",
            "/medical-supplies/items/import",
            "/events/import-csv",
            "/inventory/items/bulk",
            "/inventory/items/create-variants",
            "/inventory/items/i-1/bulk-issue",
            "/medical-supplies/items/bulk-retire",
            "/inventory/impact-planner",
            "/inventory/impact-planner/issue",
            "/inventory/impact-planner/reorder",
            "/inventory/impact-planner/request-sizes",
            "/inventory/impact-planner/plans",
            "/inventory/vendors/v-1/merge",
        ],
    )
    def test_no_area_changes_a_whole_list_at_once(self, path):
        """One request from a screen left open must not reach that far."""
        assert not station_allows(list(STATION_AREAS), "POST", V1 + path)

    @pytest.mark.parametrize(
        ("area", "path"),
        [
            ("inventory", "/inventory/items"),
            ("inventory", "/inventory/items/i-1/issue"),
            ("inventory", "/inventory/lots/bulk"),
            ("inventory", "/inventory/batch-return"),
            ("inventory", "/inventory/vendors"),
            ("medical_supplies", "/medical-supplies/items"),
            ("medical_supplies", "/medical-supplies/items/i-1/retire"),
            ("medical_supplies", "/medical-supplies/lots/bulk"),
            ("events", "/events/e-1/bulk-add-attendees"),
            ("medical_supplies", "/medical-supplies/recalls"),
        ],
    )
    def test_what_is_at_the_counter_still_works(self, area, path):
        assert station_allows([area], "POST", V1 + path)

    @pytest.mark.parametrize(
        "path",
        [
            "/events/e-1/notify",
            "/events/e-1/volunteer-call",
            "/apparatus-events/events/e-1/crew-message",
            "/apparatus-events/events/e-1/seat-call",
        ],
    )
    def test_nothing_is_written_to_the_membership_there(self, path):
        """The next person's words would go out under the officer's name."""
        assert not station_allows(list(STATION_AREAS), "POST", V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/events/e-1/cancel"),
            ("POST", "/events/e-1/cancel-series"),
            ("POST", "/events/e-1/postpone"),
            ("DELETE", "/events/e-1"),
            ("DELETE", "/events/e-1/series"),
            ("POST", "/scheduling/shifts/s-1/cancel"),
            ("DELETE", "/scheduling/shifts/s-1"),
        ],
    )
    def test_nothing_is_called_off_there(self, method, path):
        """The reason goes to everybody who was coming, in the officer's name."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/events/e-1"),
            ("DELETE", "/events/e-1/rsvps/u-1"),
            ("PATCH", "/scheduling/shifts/s-1"),
            ("DELETE", "/scheduling/shifts/s-1/signup"),
        ],
    )
    def test_the_event_or_shift_itself_still_opens(self, method, path):
        assert station_allows(["events", "scheduling"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/events"),
            ("POST", "/events/recurring"),
            ("PATCH", "/events/e-1"),
            ("PATCH", "/events/e-1/update-future"),
            ("POST", "/events/e-1/publish"),
            ("POST", "/events/e-1/duplicate"),
            ("POST", "/events/e-1/transfer"),
            ("POST", "/events/templates"),
            ("POST", "/events/templates/starters/drill"),
            ("PATCH", "/events/templates/t-1"),
            ("DELETE", "/events/templates/t-1"),
            ("POST", "/events/e-1/attachments"),
            ("DELETE", "/events/e-1/attachments/a-1"),
            ("POST", "/meetings/from-event/e-1"),
            ("POST", "/apparatus-events/templates"),
            ("PUT", "/apparatus-events/templates/t-1"),
            ("DELETE", "/apparatus-events/templates/t-1"),
            ("POST", "/apparatus-events/templates/t-1/schedule"),
            ("PUT", "/apparatus-events/events/e-1/plan"),
            ("DELETE", "/apparatus-events/events/e-1/plan"),
            ("POST", "/training/sessions"),
            ("POST", "/training/sessions/recurring"),
            ("POST", "/training/sessions/by-event/e-1"),
            ("PATCH", "/training/sessions/t-1"),
            ("PUT", "/training/sessions/t-1/attendance-requirements"),
        ],
    )
    def test_an_event_is_not_set_up_changed_or_handed_over_there(self, method, path):
        """Everybody invited is told, and a new organizer keeps the authority."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/events/templates"),
            ("GET", "/events/e-1/attachments"),
            ("POST", "/events/e-1/rsvp"),
            ("POST", "/events/e-1/rsvp-series"),
            ("POST", "/events/e-1/self-check-in"),
            ("POST", "/events/e-1/check-in"),
            ("POST", "/events/e-1/add-attendee"),
            ("PATCH", "/events/e-1/rsvps/u-1/override"),
            ("POST", "/events/e-1/promote-waitlist"),
            ("POST", "/events/e-1/record-times"),
            ("POST", "/events/e-1/end-event"),
            ("POST", "/events/e-1/finalize-attendance"),
            ("POST", "/events/e-1/reopen-attendance"),
            ("PUT", "/events/e-1/guest-headcount"),
            ("PUT", "/events/e-1/outreach-closeout"),
            ("POST", "/events/e-1/external-attendees"),
            ("PATCH", "/events/e-1/external-attendees/a-1"),
            ("PATCH", "/events/e-1/external-attendees/a-1/check-in"),
            ("DELETE", "/events/e-1/external-attendees/a-1"),
            ("POST", "/events/e-1/guest-check-in-link"),
            ("POST", "/events/e-1/guest-check-in-link/rotate"),
            ("PUT", "/apparatus-events/events/e-1/seats/s-1/assignment"),
            ("POST", "/apparatus-events/events/e-1/seats/s-1/claim"),
            ("POST", "/apparatus-events/events/e-1/seats/s-1/release"),
            ("POST", "/apparatus-events/events/e-1/requests/r-1/approve"),
            ("POST", "/apparatus-events/events/e-1/requests/r-1/withdraw"),
        ],
    )
    def test_running_an_event_stays_open(self, method, path):
        assert station_allows(["events"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/nfc-activity/event-taps"),
            ("GET", "/users/property-return-reminders/overdue"),
            ("POST", "/users/property-return-reminders/process"),
        ],
    )
    def test_histories_about_members_stay_off_it(self, method, path):
        """Who tapped in where and when, and who left still holding what."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    def test_a_reminder_to_everybody_is_not_sent_there(self):
        """Every press writes to the members again, under the officer's name."""
        path = f"{V1}/events/e-1/send-reminders"
        assert not station_allows(list(STATION_AREAS), "POST", path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/training/effectiveness/evaluations"),
            ("POST", "/training/effectiveness/evaluations"),
            ("GET", f"/training/effectiveness/summary/{A_TEST}"),
        ],
    )
    def test_what_members_said_of_a_course_stays_off_it(self, method, path):
        """An officer is given every member's ratings, scores and comments."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        "path",
        [
            "/training/cohorts",
            f"/training/cohorts/{A_TEST}",
            f"/training/cohorts/{A_TEST}/members/{A_TEST}/missed-classes",
            "/training/competency/matrices",
            f"/training/competency/members/{A_TEST}",
            "/training/course-links",
            "/training/course-links/history",
            "/training/double-credit",
            "/training/multi-agency",
            "/training/recertification/pathways",
            "/training/skill-evaluations",
            "/training/skill-evaluations/pending-signoffs",
            f"/training/skill-evaluations/{A_TEST}",
            "/training/submissions/pending/count",
            "/scheduling/seat-hours",
        ],
    )
    def test_a_page_a_station_hides_is_not_read_by_its_address(self, path):
        assert not station_allows(list(STATION_AREAS), "GET", V1 + path)

    def test_a_recall_is_not_lifted_there(self):
        """Lifting one makes the held stock usable again."""
        path = f"{V1}/medical-supplies/recalls/r-1/lift"
        assert not station_allows(list(STATION_AREAS), "POST", path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/events/attendance-petitions/pending"),
            ("GET", "/events/e-1/attendance-petitions"),
            ("POST", "/events/e-1/attendance-petitions/p-1/approve"),
            ("POST", "/events/e-1/attendance-petitions/p-1/reject"),
            ("GET", "/signup-reviews"),
            ("GET", "/signup-reviews/members"),
            ("POST", "/signup-reviews/bulk"),
            ("POST", "/signup-reviews/r-1/record"),
            ("POST", "/signup-reviews/r-1/covered"),
            ("POST", "/signup-reviews/r-1/reopen"),
        ],
    )
    def test_settling_who_was_there_waits_for_the_officers_device(self, method, path):
        """The next person at the screen could settle their own."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/events/e-1/attendance-petitions"),
            ("GET", "/events/e-1/attendance-petitions/mine"),
            ("DELETE", "/events/e-1/attendance-petitions/mine"),
        ],
    )
    def test_a_member_can_still_say_they_were_there(self, method, path):
        assert station_allows(["events"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/training/knowledge-test-library/categories"),
            ("GET", f"/training/knowledge-test-library/banks/{A_TEST}"),
            ("GET", "/training/knowledge-tests/review-queue"),
            ("GET", f"/training/knowledge-tests/{A_TEST}/usage"),
            ("POST", "/training/knowledge-tests"),
            ("PATCH", f"/training/knowledge-tests/{A_TEST}"),
            ("DELETE", f"/training/knowledge-tests/{A_TEST}"),
            ("POST", f"/training/knowledge-tests/{A_TEST}/questions"),
            ("POST", f"/training/knowledge-tests/{A_TEST}/retake-unlocks"),
            ("POST", f"/training/knowledge-tests/attempts/{A_TEST}/review"),
        ],
    )
    def test_writing_and_grading_knowledge_tests_stay_closed(self, method, path):
        """Both show the answers."""
        assert not station_allows(["training"], method, V1 + path)

    @pytest.mark.parametrize("area", ["training", "scheduling"])
    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/training/shift-reports/all"),
            ("GET", "/training/shift-reports/by-status"),
            ("GET", "/training/shift-reports/pending-review"),
            ("GET", "/training/shift-reports/flagged"),
            ("GET", f"/training/shift-reports/trainee/{A_TEST}"),
            ("GET", f"/training/shift-reports/trainee/{A_TEST}/stats"),
            ("POST", f"/training/shift-reports/{A_TEST}/review"),
            ("POST", "/training/shift-reports/batch-review"),
            ("GET", f"/training/shift-evaluations/members/{A_TEST}"),
            ("GET", "/training/submissions/pending"),
            ("GET", "/training/submissions/all"),
            ("POST", f"/training/submissions/{A_TEST}/review"),
            ("POST", f"/training/submissions/{A_TEST}/reverse-approval"),
            ("POST", f"/training/submissions/crew/{A_TEST}/approve"),
            ("GET", "/scheduling/external-hours"),
            ("POST", f"/scheduling/external-hours/{A_TEST}/approve"),
            ("POST", f"/scheduling/external-hours/{A_TEST}/reject"),
            ("POST", f"/scheduling/external-hours/{A_TEST}/restore"),
            ("GET", f"/scheduling/members/{A_TEST}/shift-history"),
            ("GET", f"/scheduling/members/{A_TEST}/hours-history"),
            ("GET", "/scheduling/pre-shift-work/pending"),
            ("GET", "/compliance/attestations"),
            ("POST", "/compliance/attestations"),
            ("GET", "/compliance/reports"),
            ("DELETE", f"/compliance/reports/{A_TEST}"),
            ("POST", f"/compliance/reports/{A_TEST}/email"),
            ("POST", "/compliance/monthly-emails/preview"),
        ],
    )
    def test_office_work_about_everybody_stays_closed(self, area, method, path):
        assert not station_allows([area], method, V1 + path)

    @pytest.mark.parametrize("area", ["training", "scheduling"])
    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/training/shift-reports/my-reports"),
            ("GET", "/training/shift-reports/by-officer"),
            ("GET", "/training/shift-reports/drafts"),
            ("POST", "/training/shift-reports/batch"),
            ("PUT", f"/training/shift-reports/{A_TEST}"),
            ("POST", f"/training/shift-reports/{A_TEST}/acknowledge"),
        ],
    )
    def test_an_officers_own_reports_stay_open(self, area, method, path):
        assert station_allows([area], method, V1 + path)

    @pytest.mark.parametrize(
        ("area", "method", "path"),
        [
            ("scheduling", "POST", "/scheduling/external-hours"),
            ("scheduling", "GET", "/scheduling/external-hours/my"),
            ("scheduling", "GET", "/scheduling/external-hours/apparatus-options"),
            ("scheduling", "PATCH", f"/scheduling/external-hours/{A_TEST}"),
            ("scheduling", "DELETE", f"/scheduling/external-hours/{A_TEST}"),
            ("scheduling", "GET", "/scheduling/my-shift-history"),
            ("training", "POST", "/training/submissions"),
            ("training", "GET", "/training/submissions/my"),
            ("training", "POST", f"/training/submissions/{A_TEST}/submit"),
            ("training", "POST", "/training/submissions/crew"),
        ],
    )
    def test_logging_ones_own_hours_and_training_stays_open(self, area, method, path):
        assert station_allows([area], method, V1 + path)

    def test_everybodys_waiver_requests_stay_closed(self):
        assert not station_allows(
            ["training"], "GET", f"{V1}/training/waivers/requests"
        )

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/training/waivers/requests/mine"),
            ("GET", "/training/waivers/requests/eligibility"),
            ("GET", "/training/waivers/requests/attention"),
            ("POST", "/training/waivers/requests"),
            ("POST", "/training/waivers/requests/r-1/respond"),
            ("POST", "/training/waivers/requests/r-1/withdraw"),
            ("POST", "/training/waivers/requests/r-1/confirm"),
            ("POST", "/training/waivers/requests/series/b-1/withdraw"),
        ],
    )
    def test_a_members_own_waiver_requests_stay_open(self, method, path):
        """My Training lists them, and answers the officer's question there."""
        assert station_allows(["training"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/inventory/nfc-tags"),
            ("GET", "/inventory/nfc-tags/move-targets"),
            ("POST", "/inventory/nfc-tags/bulk-status"),
            ("POST", "/inventory/nfc-tags/t-1/move"),
            ("PATCH", "/inventory/nfc-tags/t-1"),
            ("DELETE", "/inventory/nfc-tags/t-1"),
            ("POST", "/inventory/kiosk/identify"),
            ("POST", "/inventory/kiosk/checkout"),
            ("POST", "/inventory/kiosk/return"),
        ],
    )
    def test_the_tag_register_and_the_kiosk_stay_off_stations(self, method, path):
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/training/courses"),
            ("PATCH", "/training/courses/c-1"),
            ("POST", "/training/courses/c-1/classes"),
            ("POST", "/training/records"),
            ("POST", "/training/records/bulk"),
            ("POST", "/training/records/import-csv"),
            ("PATCH", "/training/records/r-1"),
            ("DELETE", "/training/records/r-1"),
            ("POST", "/training/course-links"),
            ("POST", "/training/course-links/link-suggested"),
            ("POST", "/training/course-links/l-1/undo"),
            ("POST", "/training/double-credit/f-1/keep-both"),
            ("POST", "/training/sessions/approve/some-token"),
            ("POST", "/training/sessions/t-1/finalize"),
            ("POST", "/training/sessions/t-1/reopen"),
            (
                "POST",
                "/training/cohorts/c-1/members/m-1/missed-classes/k-1/credit",
            ),
        ],
    )
    def test_credit_that_can_certify_a_member_is_given_elsewhere(self, method, path):
        """A course can carry a qualification, which its completions then grant."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/training/courses"),
            ("GET", "/training/records"),
            ("POST", "/training/records/r-1/attachments"),
            ("POST", "/training/submissions"),
            ("POST", "/training/submissions/crew"),
            ("PATCH", "/training/submissions/s-1"),
            ("POST", "/training/submissions/s-1/submit"),
            ("DELETE", "/training/submissions/s-1/attachments/a-1"),
            ("GET", "/training/programs/enrollments/me"),
            ("GET", "/training/cohorts/mine"),
            ("GET", "/training/competency/me"),
            ("GET", "/training/recertification/tasks/me"),
            ("GET", "/training/sessions/by-event/e-1"),
            ("POST", "/training/skills-testing/tests"),
            ("PUT", "/training/skills-testing/tests/t-1"),
            ("POST", "/training/skills-testing/tests/t-1/complete"),
            ("DELETE", "/training/skills-testing/tests/t-1/discard"),
            ("POST", "/training/shift-reports"),
        ],
    )
    def test_training_that_certifies_nobody_stays_open(self, method, path):
        assert station_allows(["training"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/training/programs/enrollments"),
            ("POST", "/training/programs/enrollments/e-1/complete"),
            ("POST", "/training/programs/enrollments/e-1/advance-phase"),
            ("POST", "/training/programs/enrollments/e-1/withdraw"),
            ("PATCH", "/training/programs/progress/p-1"),
            ("POST", "/training/programs/apply-training-record"),
            ("POST", "/training/programs/programs/p-1/bulk-enroll"),
            ("PATCH", "/training/programs/programs/p-1"),
            ("POST", "/training/requirements"),
            ("POST", "/training/categories"),
            ("POST", "/training/cohorts/c-1/members"),
            (
                "POST",
                "/training/cohorts/c-1/members/m-1/missed-classes/k-1/makeup",
            ),
            ("POST", "/training/recertification/generate-tasks"),
            ("PATCH", "/training/competency/matrices/m-1"),
            ("POST", "/training/skill-evaluations"),
            ("POST", "/training/skill-evaluations/pending-signoffs/k-1"),
            ("PUT", "/training/skills-testing/templates/t-1"),
            ("POST", "/training/skills-testing/tests/bulk-validate"),
            ("POST", "/training/skills-testing/tests/t-1/validate"),
            ("POST", "/training/skills-testing/tests/t-1/release"),
            ("POST", "/training/skills-testing/tests/t-1/void"),
            ("DELETE", "/training/skills-testing/tests/t-1"),
            ("POST", "/training/something-added-later"),
        ],
    )
    def test_officers_training_decisions_stay_off_stations(self, method, path):
        """Completing a program can make a member an operator."""
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/scheduling/pre-shift-work/pending"),
            ("GET", "/scheduling/shifts/s-1/pre-shift-work"),
            ("POST", "/scheduling/pre-shift-work/w-1/review"),
            ("GET", "/scheduling/outreach-credit"),
            ("POST", "/scheduling/outreach-credit"),
        ],
    )
    def test_crediting_other_members_hours_stays_off_stations(self, method, path):
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/scheduling/platoons/bulk-assign"),
            ("POST", "/scheduling/patterns"),
            ("PATCH", "/scheduling/patterns/p-1"),
            ("POST", "/scheduling/patterns/p-1/generate"),
            ("DELETE", "/scheduling/templates/t-1"),
            ("POST", "/scheduling/apparatus"),
            ("PATCH", "/scheduling/apparatus/a-1"),
            ("POST", "/scheduling/something-added-later"),
        ],
    )
    def test_what_shapes_many_shifts_stays_off_stations(self, method, path):
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/scheduling/platoons/overview"),
            ("GET", "/scheduling/templates"),
            ("POST", "/scheduling/shifts"),
            ("PATCH", "/scheduling/shifts/s-1"),
            ("POST", "/scheduling/shifts/s-1/finalize"),
            ("POST", "/scheduling/shifts/s-1/assignments"),
            ("PATCH", "/scheduling/assignments/a-1"),
            ("PATCH", "/scheduling/attendance/a-1"),
            ("PATCH", "/scheduling/calls/c-1"),
            ("PUT", "/scheduling/dashboard/widget-preferences"),
            ("POST", "/scheduling/standing-shifts"),
            ("POST", "/scheduling/swap-requests/r-1/respond"),
            ("POST", "/scheduling/time-off"),
        ],
    )
    def test_running_and_staffing_one_shift_stays_open(self, method, path):
        assert station_allows(["scheduling"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", "/scheduling/pre-shift-work/eligible-shifts"),
            ("GET", "/scheduling/pre-shift-work/active"),
            ("POST", "/scheduling/pre-shift-work"),
            ("POST", "/scheduling/pre-shift-work/w-1/end"),
        ],
    )
    def test_timing_ones_own_pre_shift_work_stays_open(self, method, path):
        assert station_allows(["scheduling"], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("PUT", "/inventory/write-offs/w-1/review"),
            ("PUT", "/inventory/issuances/i-1/charge"),
            ("GET", "/inventory/charges"),
            ("POST", "/training/import/parse"),
            ("POST", "/training/import/confirm"),
            ("POST", "/training/certifications/process-alerts"),
            ("POST", "/training/certifications/process-alerts/all-orgs"),
            ("POST", "/training/xapi/statements"),
            ("GET", "/event-requests"),
            ("GET", "/event-requests/r-1"),
            ("POST", "/event-requests"),
            ("PATCH", "/event-requests/r-1/status"),
            ("POST", "/event-requests/r-1/send-email"),
        ],
    )
    def test_losses_money_imports_and_outreach_requests_stay_off_stations(
        self, method, path
    ):
        assert not station_allows(list(STATION_AREAS), method, V1 + path)

    @pytest.mark.parametrize(
        "path",
        [
            "/apparatus/operators",
            "/apparatus/operators/o-1",
            "/training/instructors/qualifications",
            "/training/instructors/qualifications/q-1",
            "/qualifications/department",
            "/qualifications/department/q-1",
        ],
    )
    def test_who_may_drive_or_teach_can_be_read_but_not_changed(self, path):
        areas = list(STATION_AREAS)
        assert station_allows(areas, "GET", V1 + path)
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            assert not station_allows(areas, method, V1 + path)

    @pytest.mark.parametrize(
        ("area", "method", "path"),
        [
            ("inventory", "GET", "/inventory/write-offs"),
            ("inventory", "POST", "/inventory/write-offs"),
            ("inventory", "POST", "/inventory/issuances/i-1/return"),
            ("events", "GET", "/event-requests/outreach-roles"),
            ("events", "POST", "/events/e-1/staffing"),
        ],
    )
    def test_the_hands_on_part_of_that_work_stays_open(self, area, method, path):
        assert station_allows([area], method, V1 + path)

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/inventory/nfc/resolve"),
            ("POST", "/inventory/nfc/put-away"),
            ("GET", "/inventory/items/i-1/nfc-tags"),
            ("POST", "/inventory/items/i-1/nfc-tags"),
        ],
    )
    def test_using_a_tag_and_adding_one_stay_open(self, method, path):
        assert station_allows(["inventory"], method, V1 + path)

    def test_what_an_area_prints_exists(self):
        from app.services.label_service import MODULE_LABELS
        from app.services.print_document_service import MODULE_DOCUMENTS

        printed = {name for area in STATION_AREAS.values() for name in area.prints}
        assert printed <= MODULE_LABELS.keys() | MODULE_DOCUMENTS.keys()

    def test_paths_outside_the_api_are_closed(self):
        assert not station_allows(["inventory"], "GET", "/inventory/items")

    def test_a_scanned_item_is_looked_up_only_where_inventory_opens(self):
        lookup = f"{V1}/inventory/lookup"
        assert station_allows(["inventory"], "GET", lookup)
        assert not station_allows(["events", "medical_supplies"], "GET", lookup)

    def test_a_retired_area_opens_nothing(self):
        assert not station_allows(["gone"], "GET", f"{V1}/inventory/items")

    def test_stored_areas_have_one_shape(self):
        keys = list(STATION_AREAS)
        assert normalize_areas(reversed(keys + keys)) == keys

    @pytest.mark.parametrize(
        ("areas", "message"),
        [([], "at least one"), (["kitchen"], "cannot be opened at a station")],
    )
    def test_no_areas_or_an_unknown_one_is_refused(self, areas, message):
        with pytest.raises(ValueError, match=message):
            normalize_areas(areas)


@pytest.mark.unit
class TestReturnPath:
    @pytest.mark.parametrize(
        "path", ["/inventory/items", "/inventory/items?search=boots#top"]
    )
    def test_a_page_of_the_app_is_kept(self, path):
        assert clean_return_path(path) == path

    @pytest.mark.parametrize(
        "path",
        ["//evil.example", "/\\evil.example", "https://evil.example", "", "/\t/evil"],
    )
    def test_anything_that_could_leave_the_site_is_dropped(self, path):
        assert clean_return_path(path) is None

    def test_a_path_too_long_for_the_column_is_dropped(self):
        assert clean_return_path("/" + "a" * 500) is None


@pytest.mark.unit
def test_a_setup_code_can_be_typed_any_way():
    assert normalize_setup_code("abcd-2345") == normalize_setup_code(" ABCD 2345 ")


# ---------------------------------------------------------------------------
# Through the API
# ---------------------------------------------------------------------------


@pytest.fixture
async def department(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Station Test Department",
        slug=f"station-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(db, org, *permissions, **fields) -> User:
    user_id = str(uuid.uuid4())
    user = User(
        id=user_id,
        organization_id=org.id,
        username=f"st-{user_id[:8]}",
        email=f"st-{user_id[:8]}@example.org",
        first_name=fields.pop("first_name", "Sam"),
        last_name="Jones",
        password_hash=hash_password(PASSWORD),
        password_changed_at=datetime.now(timezone.utc),
        status=UserStatus.ACTIVE,
        **fields,
    )
    if permissions:
        user.positions = [
            Role(
                organization_id=org.id,
                name=f"Position {user_id[:8]}",
                slug=f"position-{user_id[:8]}",
                permissions=list(permissions),
            )
        ]
    db.add(user)
    await db.flush()
    return user


@pytest.fixture
async def manager(db_session, department):
    return await _member(db_session, department, "*", first_name="Ira")


@pytest.fixture
async def member(db_session, department):
    return await _member(db_session, department)


@pytest.fixture
def client(db_session, monkeypatch):
    """Makes HTTP clients, each with its own cookies, all on this test's rows."""
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    app = FastAPI()
    app.include_router(api_router, prefix=V1)

    async def _db():
        yield db_session

    app.dependency_overrides[get_db] = _db

    def make() -> httpx.AsyncClient:
        async def csrf(request):
            jar = request.headers.get("cookie", "")
            for part in jar.split("; "):
                if part.startswith("csrf_token="):
                    request.headers["X-CSRF-Token"] = part.partition("=")[2]

        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="https://logbook.test" + V1,
            event_hooks={"request": [csrf]},
        )

    return make


async def _sign_in(db, browser, user) -> None:
    access, refresh = await AuthService(db).create_user_tokens(user)
    browser.cookies.set("access_token", access)
    browser.cookies.set("refresh_token", refresh)
    browser.cookies.set("csrf_token", "phone-csrf")


async def _registered(client, db, manager, name="Quartermaster's office", **extra):
    """A screen that has been set up as a station."""
    screen = client()
    code = (await screen.post("/station-device/setup")).json()["code"]
    office = client()
    await _sign_in(db, office, manager)
    made = await office.post(
        "/stations",
        json={"setup_code": code, "name": name, "areas": ["inventory"], **extra},
    )
    assert made.status_code == 201, made.text
    ready = await screen.post("/station-device/setup/check")
    assert ready.json() == {"state": "ready", "station_name": name}
    return screen, made.json(), office


async def _claimed(client, db, screen, user):
    """A phone, signed in as ``user``, holding the screen's code."""
    code = (await screen.post("/station-device/sign-in-code")).json()["code"]
    phone = client()
    await _sign_in(db, phone, user)
    taken = await phone.post("/station-sign-in/claim", json={"code": code})
    assert taken.status_code == 200, taken.text
    return phone, code


async def _opened(client, db, screen, user):
    phone, _ = await _claimed(client, db, screen, user)
    approved = await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
    assert approved.status_code == 200, approved.text
    opened = await screen.post("/station-device/open")
    assert opened.status_code == 200, opened.text
    return phone, opened.json()


async def _state(screen) -> str:
    return (await screen.get("/station-device/status")).json()["state"]


@pytest.mark.integration
class TestSettingUp:
    async def test_a_screen_becomes_a_station(
        self, client, db_session, manager, department
    ):
        screen = client()
        assert await _state(screen) == "unregistered"
        # Read by the Pi's launcher: how long an outage a session can outlive.
        status = (await screen.get("/station-device/status")).json()
        assert (
            status["idle_seconds"] == settings.SESSION_STATION_IDLE_TIMEOUT_MINUTES * 60
        )
        code = (await screen.post("/station-device/setup")).json()["code"]
        waiting = await screen.post("/station-device/setup/check")
        assert waiting.json()["state"] == "waiting"

        room = Location(organization_id=department.id, name="Supply room")
        db_session.add(room)
        await db_session.flush()
        office = client()
        await _sign_in(db_session, office, manager)
        made = await office.post(
            "/stations",
            json={
                "setup_code": code.lower(),
                "name": "  Quartermaster's office ",
                "areas": ["inventory"],
                "location_id": room.id,
            },
        )

        assert made.status_code == 201, made.text
        assert made.json()["name"] == "Quartermaster's office"
        assert made.json()["location_name"] == "Supply room"
        assert made.json()["device_connected"] is False
        ready = await screen.post("/station-device/setup/check")
        assert ready.json()["state"] == "ready"
        assert await _state(screen) == "waiting"

    async def test_setting_it_up_signs_out_whoever_was_using_the_browser(
        self, client, db_session, manager, member
    ):
        screen = client()
        await _sign_in(db_session, screen, member)
        token = screen.cookies["access_token"]
        headers = {"X-CSRF-Token": screen.cookies["csrf_token"]}
        code = (await screen.post("/station-device/setup", headers=headers)).json()
        office = client()
        await _sign_in(db_session, office, manager)
        made = await office.post(
            "/stations",
            json={"setup_code": code["code"], "name": "Hall", "areas": ["inventory"]},
        )
        assert made.status_code == 201, made.text
        ready = await screen.post("/station-device/setup/check", headers=headers)
        assert ready.json()["state"] == "ready"
        cleared = " ".join(ready.headers.get_list("set-cookie"))
        for cookie in ("access_token", "refresh_token", "csrf_token"):
            assert f'{cookie}=""' in cleared
        assert await AuthService(db_session).get_session_for_token(token) is None
        # The IT Manager's own computer is not the station.
        assert (await office.get("/auth/me")).status_code == 200

    async def test_the_device_secret_is_stored_only_as_a_hash_and_hidden_from_scripts(
        self, client, db_session, manager
    ):
        screen, made, _ = await _registered(client, db_session, manager)
        secret = screen.cookies.get("station_device", path=f"{V1}/")
        station = await db_session.get(Station, made["id"])
        assert secret
        assert secret != station.device_secret_hash

        code = await screen.post("/station-device/sign-in-code")
        cookies = [
            c
            for c in code.headers.get_list("set-cookie")
            if c.startswith("station_device=")
        ]
        assert all("HttpOnly" in c for c in cookies)
        # Sent to every address, so each can refuse an ordinary session. Lax
        # because another site can open the sign-in ones: Strict left the cookie
        # off, and a station looked like any other computer.
        assert {
            re.search(r"Path=([^;]+)", c)[1]: re.search(r"SameSite=(\w+)", c)[1]
            for c in cookies
        } == {"/api/v1/": "lax"}

    async def test_an_ordinary_session_put_back_after_setup_opens_nothing(
        self, client, db_session, manager, member
    ):
        """A refresh already on its way when setup finished restores cookies."""
        screen, _, _ = await _registered(client, db_session, manager)
        elsewhere = client()
        await _sign_in(db_session, elsewhere, member)
        await _sign_in(db_session, screen, member)
        token = screen.cookies["access_token"]
        headers = {"X-CSRF-Token": screen.cookies["csrf_token"]}

        for path in ("/auth/me", "/inventory/categories", "/users"):
            assert (await screen.get(path)).status_code == 401, path

        refused = await screen.post("/auth/refresh", headers=headers)
        assert refused.status_code == 401
        assert await AuthService(db_session).get_session_for_token(token) is None
        # Trying the ended session again is not read as a stolen token, which
        # would sign the member out everywhere.
        again = await screen.post("/auth/refresh", headers=headers)
        assert again.status_code == 401
        assert (await elsewhere.get("/auth/me")).status_code == 200

    async def test_a_station_session_still_refreshes(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        renewed = await screen.post(
            "/auth/refresh",
            headers={"X-CSRF-Token": screen.cookies["csrf_token"]},
        )
        assert renewed.status_code == 200, renewed.text
        assert (await screen.get("/auth/me")).status_code == 200

    async def test_an_ordinary_sign_in_is_refused_at_a_station(
        self, client, db_session, manager, member
    ):
        screen, made, office = await _registered(client, db_session, manager)
        login = {"username": member.username, "password": PASSWORD}
        attempts = [
            ("POST", "/auth/login", login),
            ("POST", "/auth/mfa/login", {"mfa_token": "x", "code": "123456"}),
            ("GET", "/auth/oauth/google", None),
            ("GET", "/auth/oauth/microsoft", None),
            ("GET", "/auth/oauth/authentik", None),
            ("GET", "/auth/oauth/google/callback?code=x&state=y", None),
            ("GET", "/auth/oauth/microsoft/callback?code=x&state=y", None),
            ("GET", "/auth/oauth/authentik/callback?code=x&state=y", None),
        ]
        for method, path, body in attempts:
            refused = await screen.request(method, path, json=body)
            assert refused.status_code == 409, path
            assert "shared station" in refused.json()["detail"]
            assert not refused.headers.get_list("set-cookie")
        # Anybody else's browser is not a station.
        assert (await client().post("/auth/login", json=login)).status_code == 200

        # Turned off it is still a station; removed, it is an ordinary computer.
        off = await office.post(f"/stations/{made['id']}/turn-off")
        assert off.status_code == 200, off.text
        assert (await screen.post("/auth/login", json=login)).status_code == 409
        assert (await office.delete(f"/stations/{made['id']}")).status_code == 204
        assert (await screen.post("/auth/login", json=login)).status_code == 200

    async def test_a_setup_code_works_once(self, client, db_session, manager):
        screen = client()
        code = (await screen.post("/station-device/setup")).json()["code"]
        office = client()
        await _sign_in(db_session, office, manager)
        body = {"setup_code": code, "name": "Hall", "areas": ["inventory"]}
        assert (await office.post("/stations", json=body)).status_code == 201
        again = await office.post("/stations", json={**body, "name": "Hall 2"})
        assert again.status_code == 400

    async def test_an_expired_setup_code_is_refused(self, client, db_session, manager):
        screen = client()
        code = (await screen.post("/station-device/setup")).json()["code"]
        await db_session.execute(
            update(StationCode).values(
                expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)
            )
        )
        office = client()
        await _sign_in(db_session, office, manager)
        made = await office.post(
            "/stations",
            json={"setup_code": code, "name": "Hall", "areas": ["inventory"]},
        )
        assert made.status_code == 400
        gone = await screen.post("/station-device/setup/check")
        assert gone.json()["state"] == "expired"

    async def test_another_screen_cannot_collect_the_secret(
        self, client, db_session, manager
    ):
        screen, other = client(), client()
        code = (await screen.post("/station-device/setup")).json()["code"]
        await other.post("/station-device/setup")
        office = client()
        await _sign_in(db_session, office, manager)
        await office.post(
            "/stations",
            json={"setup_code": code, "name": "Hall", "areas": ["inventory"]},
        )
        assert (await other.post("/station-device/setup/check")).json()[
            "state"
        ] == "waiting"

    async def test_two_stations_cannot_share_a_name(self, client, db_session, manager):
        await _registered(client, db_session, manager, name="Hall")
        screen = client()
        code = (await screen.post("/station-device/setup")).json()["code"]
        office = client()
        await _sign_in(db_session, office, manager)
        made = await office.post(
            "/stations",
            json={"setup_code": code, "name": "hall", "areas": ["inventory"]},
        )
        assert made.status_code == 400
        assert "already has that name" in made.json()["detail"]

    async def test_a_room_of_another_department_is_refused(
        self, client, db_session, manager
    ):
        other = Organization(
            id=str(uuid.uuid4()), name="Other", slug=uuid.uuid4().hex, timezone="UTC"
        )
        db_session.add(other)
        await db_session.flush()
        room = Location(organization_id=other.id, name="Elsewhere")
        db_session.add(room)
        await db_session.flush()
        screen = client()
        code = (await screen.post("/station-device/setup")).json()["code"]
        office = client()
        await _sign_in(db_session, office, manager)
        made = await office.post(
            "/stations",
            json={
                "setup_code": code,
                "name": "Hall",
                "areas": ["inventory"],
                "location_id": room.id,
            },
        )
        assert made.status_code == 400

    async def test_many_waiting_codes_do_not_keep_a_new_screen_out(
        self, client, db_session
    ):
        """Anybody can ask for a code, so the oldest make way for the newest."""
        now = datetime.now(timezone.utc)
        db_session.add_all(
            StationCode(
                kind="setup",
                code_hash=f"{n:064d}",
                status="shown",
                created_at=now - timedelta(minutes=5, seconds=-n % 60),
                expires_at=now + timedelta(minutes=5),
            )
            for n in range(MAX_PENDING_SETUPS)
        )
        await db_session.flush()
        screen = client()
        assert (await screen.post("/station-device/setup")).status_code == 200
        check = await screen.post("/station-device/setup/check")
        assert check.json()["state"] == "waiting"
        kept = await db_session.scalar(
            select(func.count())
            .select_from(StationCode)
            .where(StationCode.kind == "setup")
        )
        assert kept == MAX_PENDING_SETUPS

    async def test_managing_stations_needs_the_permission(
        self, client, db_session, department, manager
    ):
        _, made, _ = await _registered(client, db_session, manager)
        chief = await _member(db_session, department, "settings.manage", "security.*")
        browser = client()
        await _sign_in(db_session, browser, chief)
        path = f"/stations/{made['id']}"
        for method, url in [
            ("GET", "/stations"),
            ("GET", "/stations/areas"),
            ("POST", f"{path}/turn-off"),
            ("DELETE", path),
        ]:
            assert (await browser.request(method, url)).status_code == 403, url

    async def test_a_station_of_another_department_is_not_found(
        self, client, db_session, manager
    ):
        _, made, _ = await _registered(client, db_session, manager)
        other = Organization(
            id=str(uuid.uuid4()), name="Other", slug=uuid.uuid4().hex, timezone="UTC"
        )
        db_session.add(other)
        await db_session.flush()
        stranger = await _member(db_session, other, "*")
        browser = client()
        await _sign_in(db_session, browser, stranger)
        assert (await browser.get("/stations")).json() == []
        path = f"/stations/{made['id']}"
        assert (await browser.post(f"{path}/turn-off")).status_code == 404
        assert (await browser.patch(path, json={"name": "X"})).status_code == 404
        assert (await browser.delete(path)).status_code == 404


@pytest.mark.integration
class TestSigningIn:
    async def test_a_phone_opens_the_station(self, client, db_session, manager, member):
        screen, made, office = await _registered(client, db_session, manager)
        phone, code = await _claimed(client, db_session, screen, member)
        assert await _state(screen) == "claimed"
        approved = await phone.post(
            "/station-sign-in/approve", json={"password": PASSWORD}
        )
        assert approved.json()["station_name"] == "Quartermaster's office"
        assert await _state(screen) == "approved"

        opened = await screen.post("/station-device/open")

        assert opened.status_code == 200
        body = opened.json()
        assert body["user"]["id"] == member.id
        assert body["user"]["station"] == {
            "id": made["id"],
            "name": "Quartermaster's office",
            "areas": ["inventory"],
        }
        assert body["return_path"] is None
        me = (await screen.get("/auth/me")).json()
        for seen in (body["user"], me):
            # Nothing here for whoever stands at a screen left open.
            assert (seen["username"], seen["email"]) == ("", "")
            assert (seen["mfa_enabled"], seen["passkey_count"]) == (False, 0)
            assert seen["display_name"] == "Sam Jones"
        assert me["station"]["id"] == made["id"]
        # The phone keeps its own, ordinary session.
        own = (await phone.get("/auth/me")).json()
        assert own["station"] is None
        assert (own["username"], own["email"]) == (member.username, member.email)
        listed = (await office.get("/stations")).json()[0]
        assert listed["signed_in_name"] == member.display_name
        logged = await db_session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.user_id == member.id, AuditLog.event_type == "login")
        )
        assert logged == 1

    async def test_the_session_can_be_collected_once(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        screen.cookies.delete("access_token")
        screen.cookies.delete("csrf_token")
        assert (await screen.post("/station-device/open")).status_code == 409

    async def test_a_copy_of_the_device_cookie_cannot_collect_a_sign_in(
        self, client, db_session, manager, member
    ):
        """It lasts for months, so whoever copied it once would only have to wait."""
        screen, _, _ = await _registered(client, db_session, manager)
        copied = client()
        copied.cookies.set("station_device", screen.cookies["station_device"])
        phone, _ = await _claimed(client, db_session, screen, member)
        ok = await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        assert ok.status_code == 200
        assert await _state(copied) == "approved"

        taken = await copied.post("/station-device/open")

        assert taken.status_code == 409
        assert "access_token" not in copied.cookies
        opened = await screen.post("/station-device/open")
        assert opened.json()["user"]["id"] == member.id
        assert "station_collector" not in screen.cookies

    async def test_the_key_of_another_code_cannot_collect_a_sign_in(
        self, client, db_session, manager, member
    ):
        """A copy can ask for a code of its own, but nobody scanned that one."""
        screen, _, _ = await _registered(client, db_session, manager)
        copied = client()
        copied.cookies.set("station_device", screen.cookies["station_device"])
        assert (await copied.post("/station-device/sign-in-code")).is_success
        phone, _ = await _claimed(client, db_session, screen, member)
        await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        assert (await copied.post("/station-device/open")).status_code == 409
        assert (await screen.post("/station-device/open")).status_code == 200

    async def test_a_code_scanned_as_it_changes_still_opens(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        code = (await screen.post("/station-device/sign-in-code")).json()["code"]
        after = await screen.post("/station-device/sign-in-code")
        cookie = next(
            c
            for c in after.headers.get_list("set-cookie")
            if c.startswith("station_collector=")
        )
        assert "HttpOnly" in cookie
        assert "SameSite=strict" in cookie
        assert "Path=/api/v1/station-device/" in cookie
        phone = client()
        await _sign_in(db_session, phone, member)
        assert (
            await phone.post("/station-sign-in/claim", json={"code": code})
        ).is_success
        await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        assert (await screen.post("/station-device/open")).status_code == 200

    async def test_a_screen_keeps_only_its_last_few_keys(
        self, client, db_session, manager
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        for _ in range(6):
            assert (await screen.post("/station-device/sign-in-code")).is_success
        assert len(screen.cookies["station_collector"].split(".")) == 4

    async def test_a_code_belongs_to_the_first_phone(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        phone, code = await _claimed(client, db_session, screen, member)
        second = client()
        refused = await second.post("/station-sign-in/claim", json={"code": code})
        assert refused.status_code == 410
        # Reloading the page on the phone that holds it is not a second phone.
        again = await phone.post("/station-sign-in/claim", json={"code": code})
        assert again.status_code == 200

    async def test_a_photographed_code_expires(self, client, db_session, manager):
        screen, _, _ = await _registered(client, db_session, manager)
        code = (await screen.post("/station-device/sign-in-code")).json()["code"]
        await db_session.execute(
            update(StationCode).values(
                expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)
            )
        )
        refused = await client().post("/station-sign-in/claim", json={"code": code})
        assert refused.status_code == 410

    async def test_the_code_before_this_one_still_opens(
        self, client, db_session, manager
    ):
        """One scanned just as the screen changes to the next."""
        screen, _, _ = await _registered(client, db_session, manager)
        first = (await screen.post("/station-device/sign-in-code")).json()["code"]
        second = (await screen.post("/station-device/sign-in-code")).json()["code"]
        taken = await client().post("/station-sign-in/claim", json={"code": first})
        assert taken.status_code == 200
        late = await client().post("/station-sign-in/claim", json={"code": second})
        assert late.status_code == 410

    async def test_a_wrong_password_opens_nothing_and_can_be_retried(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, member)
        wrong = await phone.post("/station-sign-in/approve", json={"password": "nope"})
        assert wrong.status_code == 400
        assert await _state(screen) == "claimed"
        right = await phone.post(
            "/station-sign-in/approve", json={"password": PASSWORD}
        )
        assert right.status_code == 200

    async def test_a_member_with_an_authenticator_cannot_use_the_password(
        self, client, db_session, manager, department
    ):
        secret = pyotp.random_base32()
        member = await _member(
            db_session,
            department,
            mfa_enabled=True,
            mfa_secret=secret,
        )
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, member)
        refused = await phone.post(
            "/station-sign-in/approve", json={"password": PASSWORD}
        )
        assert refused.status_code == 400
        code = pyotp.TOTP(secret).now()
        approved = await phone.post("/station-sign-in/approve", json={"code": code})
        assert approved.status_code == 200

    async def test_approving_needs_a_signed_in_member(
        self, client, db_session, manager
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        code = (await screen.post("/station-device/sign-in-code")).json()["code"]
        phone = client()
        await phone.post("/station-sign-in/claim", json={"code": code})
        held = await phone.get("/station-sign-in/claim")
        assert held.json()["station_name"] == "Quartermaster's office"
        refused = await phone.post(
            "/station-sign-in/approve", json={"password": PASSWORD}
        )
        assert refused.status_code == 401

    async def test_a_member_of_another_department_cannot_open_it(
        self, client, db_session, manager
    ):
        other = Organization(
            id=str(uuid.uuid4()), name="Other", slug=uuid.uuid4().hex, timezone="UTC"
        )
        db_session.add(other)
        await db_session.flush()
        stranger = await _member(db_session, other)
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, stranger)
        refused = await phone.post(
            "/station-sign-in/approve", json={"password": PASSWORD}
        )
        assert refused.status_code == 410

    async def test_cancel_on_the_screen_ends_it_for_the_phone(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, member)
        assert (await screen.post("/station-device/cancel")).status_code == 204
        assert await _state(screen) == "waiting"
        late = await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        assert late.status_code == 410

    async def test_an_account_closed_after_approving_is_not_signed_in(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, member)
        await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        member.status = UserStatus.DROPPED_VOLUNTARY
        await db_session.flush()
        assert (await screen.post("/station-device/open")).status_code == 409

    async def test_the_next_member_replaces_the_last(
        self, client, db_session, manager, member, department
    ):
        screen, made, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        for name in ("access_token", "refresh_token", "csrf_token"):
            screen.cookies.delete(name)
        await _opened(client, db_session, screen, await _member(db_session, department))
        open_sessions = await db_session.scalar(
            select(func.count())
            .select_from(UserSession)
            .where(UserSession.station_id == made["id"])
        )
        assert open_sessions == 1


@pytest.mark.integration
class TestAtTheStation:
    async def test_only_its_areas_are_open(
        self, client, db_session, manager, department
    ):
        """The manager holds every permission, and still cannot leave them."""
        screen, made, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, manager)
        assert (await screen.get("/inventory/categories")).status_code == 200
        for method, url in [
            ("GET", "/users"),
            ("GET", "/stations"),
            ("POST", f"/stations/{made['id']}/turn-off"),
            ("POST", "/auth/step-up"),
            ("GET", "/auth/passkeys"),
            ("GET", "/scheduling/shifts"),
        ]:
            refused = await screen.request(method, url)
            assert refused.status_code == 403, url
            assert "shared station" in refused.json()["detail"], url

    async def test_it_prints_only_its_own_areas_labels(
        self, client, db_session, manager
    ):
        """A member's label is their badge, whose code signs them in elsewhere."""
        screen, _, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, manager)
        for module in ("membership", "prospective_members", "facilities", "apparatus"):
            body = {"module": module, "ids": [manager.id]}
            for action in ("preview", "generate", "print"):
                refused = await screen.post(f"/labels/{action}", json=body)
                assert refused.status_code == 403, (module, action)
                assert "shared station" in refused.json()["detail"]
            refused = await screen.get(f"/label-preset/{module}")
            assert refused.status_code == 403, module
            refused = await screen.put(
                f"/label-preset/{module}", json={"preset": "dymo_30252"}
            )
            assert refused.status_code == 403, module
        for action in ("preview", "print"):
            refused = await screen.post(
                f"/station-documents/{action}",
                json={"document": "shift_roster", "record_id": "x"},
            )
            assert refused.status_code == 403
            assert "shared station" in refused.json()["detail"]
        # The rule is the station's, not the member's.
        own = {"module": "inventory", "ids": ["x"]}
        assert (await screen.post("/labels/preview", json=own)).status_code != 403
        kept = {"preset": "dymo_30252"}
        saved = await screen.put("/label-preset/inventory", json=kept)
        assert saved.status_code == 200, saved.text
        again = await screen.get("/label-preset/inventory")
        assert again.json()["preset"] == "dymo_30252"
        badge = {"module": "membership", "ids": [manager.id]}
        assert (await office.post("/labels/preview", json=badge)).status_code == 200

    async def test_the_member_list_is_only_what_picking_a_name_needs(
        self, client, db_session, department, manager, member
    ):
        """Whoever is standing at an open screen can read what it can fetch."""
        department.settings = {
            "contact_info_visibility": {
                "enabled": True,
                "show_email": True,
                "show_phone": True,
                "show_mobile": True,
            }
        }
        member.phone = member.mobile = "555-0100"
        member.hire_date = date(2020, 1, 1)
        member.retired_on = date(2026, 1, 31)
        gone = await _member(db_session, department, first_name="Gone")
        gone.status = UserStatus.DECEASED
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events"]
        )
        await _opened(client, db_session, screen, manager)

        shown = {row["id"]: row for row in (await screen.get("/users")).json()}
        assert gone.id not in shown
        row = shown[member.id]
        assert row["full_name"] == "Sam Jones"
        assert row["username"] == ""
        for field in ("email", "phone", "mobile", "hire_date", "retired_on"):
            assert row[field] is None, field

        # The same person, away from the station.
        full = {row["id"]: row for row in (await office.get("/users")).json()}
        assert gone.id in full
        assert full[member.id]["email"] == member.email
        assert full[member.id]["username"] == member.username
        assert full[member.id]["hire_date"] == "2020-01-01"
        assert full[member.id]["retired_on"] == "2026-01-31"

    async def test_work_screens_name_members_without_their_email(
        self, client, db_session, department, manager, member
    ):
        department.settings = {
            "contact_info_visibility": {"enabled": True, "show_email": True}
        }
        member.membership_number = "42"
        now = datetime.now(timezone.utc)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            title="Pancake breakfast",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=now - timedelta(hours=1),
            end_datetime=now + timedelta(hours=1),
            created_by=manager.id,
        )
        db_session.add(event)
        await db_session.flush()
        db_session.add(
            EventRSVP(
                organization_id=department.id,
                event_id=event.id,
                user_id=member.id,
                status=RSVPStatus.GOING,
                checked_in=True,
                checked_in_at=now,
            )
        )
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events", "scheduling"]
        )
        await _opened(client, db_session, screen, manager)
        day = now.date().isoformat()
        reads = [
            ("GET", f"/events/{event.id}/eligible-members", None),
            ("GET", f"/events/{event.id}/rsvps", None),
            ("GET", f"/events/{event.id}/check-in-monitoring", None),
            ("GET", f"/scheduling/availability?start_date={day}&end_date={day}", None),
        ]
        for method, path, body in reads:
            here = await screen.request(method, path, json=body)
            away = await office.request(method, path, json=body)
            assert here.status_code == away.status_code == 200, (path, here.text)
            assert member.id in here.text, path
            assert member.email not in here.text, path
            # The same person, away from the station.
            assert member.email in away.text, path

        eligible = (await screen.get(reads[0][1])).json()
        assert {m["id"]: m for m in eligible}[member.id]["membership_number"] == "42"

    async def test_time_off_lists_only_the_members_own(
        self, client, db_session, department, manager, member
    ):
        """An officer sees everyone's reasons away from the station, not at it."""
        day = datetime.now(timezone.utc).date()
        mine, theirs = [
            ShiftTimeOff(
                id=str(uuid.uuid4()),
                organization_id=department.id,
                user_id=person.id,
                start_date=day,
                end_date=day,
                reason=reason,
            )
            for person, reason in ((manager, "Moving house"), (member, "Surgery"))
        ]
        db_session.add_all([mine, theirs])
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["scheduling"]
        )
        await _opened(client, db_session, screen, manager)

        for query in ("", f"?user_id={member.id}"):
            page = (await screen.get(f"/scheduling/time-off{query}")).json()
            assert [row["id"] for row in page["items"]] == [mine.id], query
            assert page["total"] == 1
        away = (await office.get("/scheduling/time-off")).json()
        assert {row["id"] for row in away["items"]} == {mine.id, theirs.id}

        one = f"/scheduling/time-off/{theirs.id}"
        assert (await screen.get(one)).status_code == 404
        assert (await office.get(one)).json()["reason"] == "Surgery"
        own = await screen.get(f"/scheduling/time-off/{mine.id}")
        assert own.json()["id"] == mine.id
        assert "Moving house" not in own.text
        listed = await screen.get("/scheduling/time-off")
        assert "Moving house" not in listed.text
        assert "Moving house" in (await office.get("/scheduling/time-off")).text

        decision = {"status": "approved"}
        refused = await screen.post(f"{one}/review", json=decision)
        assert refused.status_code == 403
        decided = await office.post(f"{one}/review", json=decision)
        assert decided.status_code == 200, decided.text

    async def test_a_members_own_leave_gives_only_its_dates(
        self, client, db_session, department, manager, member
    ):
        """The shift board reads it to mark the days, not to say why."""
        day = datetime.now(timezone.utc).date()
        db_session.add(
            MemberLeaveOfAbsence(
                id=str(uuid.uuid4()),
                organization_id=department.id,
                user_id=member.id,
                leave_type=LeaveType.MEDICAL,
                reason="Surgery",
                start_date=day,
            )
        )
        await db_session.flush()
        screen, _, _ = await _registered(
            client, db_session, manager, areas=["scheduling"]
        )
        phone, _ = await _opened(client, db_session, screen, member)

        mine = "/users/leaves-of-absence/me"
        [away] = (await phone.get(mine)).json()
        assert (away["reason"], away["leave_type"]) == ("Surgery", "medical")
        [shown] = (await screen.get(mine)).json()
        assert shown["start_date"] == day.isoformat()
        assert shown["reason"] is None
        assert shown["leave_type"] == "leave_of_absence"

    async def test_a_supervisor_sees_only_their_own_time_off(
        self, client, db_session, department, manager, member, monkeypatch
    ):
        async def crew(*_args):
            return [str(member.id)]

        monkeypatch.setattr(MemberSupervisorService, "current_crew_ids", crew)
        day = datetime.now(timezone.utc).date()
        theirs = ShiftTimeOff(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            user_id=member.id,
            start_date=day,
            end_date=day,
            reason="Surgery",
        )
        db_session.add(theirs)
        supervisor = await _member(db_session, department, "scheduling.view")
        screen, _, _ = await _registered(
            client, db_session, manager, areas=["scheduling"]
        )
        phone, _ = await _opened(client, db_session, screen, supervisor)

        assert (await phone.get("/scheduling/time-off")).json()["total"] == 1
        assert (await screen.get("/scheduling/time-off")).json()["total"] == 0
        one = f"/scheduling/time-off/{theirs.id}"
        assert (await phone.get(one)).status_code == 200
        assert (await screen.get(one)).status_code == 404

    async def test_attendees_medical_answers_stay_off_the_roster(
        self, client, db_session, department, manager, member
    ):
        now = datetime.now(timezone.utc)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            title="Pancake breakfast",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=now - timedelta(hours=1),
            end_datetime=now + timedelta(hours=1),
            created_by=manager.id,
        )
        db_session.add(event)
        await db_session.flush()
        db_session.add(
            EventRSVP(
                organization_id=department.id,
                event_id=event.id,
                user_id=member.id,
                status=RSVPStatus.GOING,
                dietary_restrictions="Celiac disease",
                accessibility_needs="Recovering from knee surgery",
            )
        )
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events"]
        )
        await _opened(client, db_session, screen, manager)
        roster = ("GET", f"/events/{event.id}/rsvps", None)
        check_in = ("POST", f"/events/{event.id}/check-in", {"user_id": member.id})
        for method, path, body in (roster, check_in):
            here = await screen.request(method, path, json=body)
            assert here.status_code == 200, here.text
            assert member.id in here.text
            assert "Celiac" not in here.text, path
            assert "surgery" not in here.text, path
            assert member.email not in here.text, path
        away = await office.get(roster[1])
        assert "Celiac" in away.text
        assert "surgery" in away.text

    @pytest.mark.parametrize("typed", [None, "Shellfish"])
    async def test_a_reply_sends_saved_needs_without_showing_them(
        self, client, db_session, department, manager, typed
    ):
        now = datetime.now(timezone.utc)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            title="Pancake breakfast",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=now + timedelta(days=1),
            end_datetime=now + timedelta(days=1, hours=2),
            requires_rsvp=True,
            allowed_rsvp_statuses=["going", "not_going"],
            ask_dietary_restrictions=True,
            created_by=manager.id,
        )
        db_session.add(event)
        diner = await _member(
            db_session,
            department,
            "events.view",
            event_dietary_restrictions="Celiac disease",
            event_accessibility_needs="Recovering from knee surgery",
        )
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events"]
        )
        await _opened(client, db_session, screen, diner)
        assert (await screen.get("/users/me/event-needs")).status_code == 403

        body = {"status": "going"}
        if typed:
            body["dietary_restrictions"] = typed
        sent = await screen.post(f"/events/{event.id}/rsvp", json=body)
        assert sent.status_code == 200, sent.text
        assert "Celiac" not in sent.text
        assert "surgery" not in sent.text

        [reply] = (await office.get(f"/events/{event.id}/rsvps")).json()
        assert reply["dietary_restrictions"] == (typed or "Celiac disease")
        assert reply["accessibility_needs"] == "Recovering from knee surgery"

        # What another event's reply saved since then is not this reply's answer.
        diner.event_accessibility_needs = "Front row seat"
        diner.event_dietary_restrictions = None
        await db_session.flush()
        again = await screen.post(f"/events/{event.id}/rsvp", json={"status": "going"})
        assert again.status_code == 200, again.text
        [kept] = (await office.get(f"/events/{event.id}/rsvps")).json()
        assert kept["dietary_restrictions"] == (typed or "Celiac disease")
        assert kept["accessibility_needs"] == "Recovering from knee surgery"

        event.start_datetime = now - timedelta(minutes=5)
        await db_session.flush()
        arrived = await screen.post(
            f"/events/{event.id}/self-check-in",
            json={"check_in_pass": event_check_in_code.issue_pass(event.id, diner.id)},
        )
        assert arrived.status_code == 200, arrived.text
        assert arrived.json()["checked_in"] is True
        assert "surgery" not in arrived.text

    @pytest.mark.parametrize(
        "areas", [["inventory"], ["inventory", "medical_supplies"]]
    )
    async def test_an_inventory_station_only_names_medical_supplies(
        self, client, db_session, department, manager, areas
    ):
        """A checklist needs the name; the rest is the other area's."""
        department.settings = {"modules": {"medical_supplies": True}}
        category = InventoryCategory(
            organization_id=department.id, name="Airway", item_type="medical"
        )
        db_session.add(category)
        await db_session.flush()
        item = InventoryItem(
            organization_id=department.id,
            category_id=category.id,
            name="BVM",
            size="Adult",
            tracking_type="pool",
            quantity=7,
            purchase_price=1234.56,
            purchase_order="PO-9981",
            vendor="Acme Medical",
            notes="Locked cabinet",
        )
        db_session.add(item)
        await db_session.flush()
        screen, _, office = await _registered(client, db_session, manager, areas=areas)
        await _opened(client, db_session, screen, manager)
        path = "/medical-supplies/items"
        again = {"name": "BVM", "category_id": category.id, "tracking_type": "pool"}
        headers = {"X-CSRF-Token": screen.cookies["csrf_token"]}

        for method, url, body in (
            ("GET", path, None),
            ("GET", f"{path}/{item.id}", None),
            ("POST", f"{path}/create-if-absent", again),
        ):
            answer = await screen.request(method, url, json=body, headers=headers)
            assert answer.status_code == 200, answer.text
            for named in (item.id, "BVM", "Adult", "pool"):
                assert named in answer.text, url
            for detail in ("1234.56", "PO-9981", "Acme Medical", "Locked cabinet"):
                assert (detail in answer.text) == (len(areas) == 2), (url, detail)
        assert "PO-9981" in (await office.get(path)).text

    @pytest.mark.parametrize("area", ["inventory", "medical_supplies"])
    async def test_expired_stock_is_not_made_usable_there(
        self, client, db_session, department, manager, area
    ):
        """A later expiry date puts the lot back among those handed out."""
        department.settings = {"modules": {"medical_supplies": True}}
        category = InventoryCategory(
            organization_id=department.id, name="Drugs", item_type="medical"
        )
        db_session.add(category)
        await db_session.flush()
        item = InventoryItem(
            organization_id=department.id,
            category_id=category.id,
            name="Naloxone",
            tracking_type="pool",
            quantity=4,
        )
        db_session.add(item)
        await db_session.flush()
        lot = InventoryLot(
            organization_id=department.id,
            inventory_item_id=item.id,
            lot_number="N-1",
            quantity=4,
            expiration_date=date(2026, 1, 31),
        )
        db_session.add(lot)
        await db_session.flush()
        screen, _, office = await _registered(client, db_session, manager, areas=[area])
        await _opened(client, db_session, screen, manager)
        path = f"/{area.replace('_', '-')}/lots/{lot.id}"

        for later in ("2099-01-31", None):
            refused = await screen.patch(path, json={"expiration_date": later})
            assert refused.status_code == 403, refused.text
            assert "expiry date" in refused.json()["detail"]
        same = {"lot_number": "N-2", "expiration_date": "2026-01-31"}
        assert (await screen.patch(path, json=same)).status_code == 200
        sooner = await screen.patch(path, json={"expiration_date": "2025-12-31"})
        assert sooner.status_code == 200, sooner.text
        later = await office.patch(path, json={"expiration_date": "2099-01-31"})
        assert later.status_code == 200, later.text

    async def test_a_google_member_is_not_asked_for_a_password_at_a_station(
        self, client, db_session, manager
    ):
        """The station's session stands in for the phone's own sign-in."""
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, manager)
        manager.must_change_password = True
        await db_session.flush()
        access, _ = await AuthService(db_session).create_user_tokens(
            manager, sign_in_provider="google"
        )
        phone.cookies.set("access_token", access)
        proof = {"password": PASSWORD}
        approved = await phone.post("/station-sign-in/approve", json=proof)
        assert approved.status_code == 200, approved.text

        opened = await screen.post("/station-device/open")

        assert opened.status_code == 200, opened.text
        assert opened.json()["user"]["must_change_password"] is False
        # Which account they sign in with is not for the next person to read.
        assert opened.json()["user"]["sign_in_provider"] is None
        me = await screen.get("/auth/me")
        assert me.json()["must_change_password"] is False
        page = await screen.get("/inventory/categories")
        assert page.status_code == 200, page.text

    @pytest.mark.parametrize("kind", [EventType.TRAINING, EventType.BUSINESS_MEETING])
    async def test_a_training_event_is_not_closed_out_there(
        self, client, db_session, department, manager, member, kind
    ):
        """Closing one out writes completed training records, in the name of
        whoever left the station signed in."""
        begins = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(hours=4)
        ends = begins + timedelta(hours=2)
        event = Event(
            organization_id=department.id,
            title="Pump class",
            event_type=kind,
            start_datetime=begins,
            end_datetime=ends,
            created_by=manager.id,
        )
        db_session.add(event)
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events"]
        )
        await _opened(client, db_session, screen, manager)
        at = f"/events/{event.id}"
        steps = [
            (
                "PATCH",
                f"{at}/rsvps/{member.id}/override",
                {"add_member": True, "override_check_in_at": begins.isoformat()},
            ),
            ("POST", f"{at}/finalize-attendance", None),
            ("POST", f"{at}/reopen-attendance", {}),
            ("POST", f"{at}/record-times", {"actual_end_time": ends.isoformat()}),
            ("POST", f"{at}/reopen-attendance", {}),
        ]
        closed = kind == EventType.TRAINING
        for method, path, body in steps:
            here = await screen.request(method, path, json=body)
            assert here.status_code == (403 if closed else 200), (path, here.text)
            if closed:
                assert "your own phone or computer" in here.json()["detail"]
        ended = await screen.post(f"{at}/end-event")
        assert ("your own phone or computer" in ended.text) is closed

        records = select(func.count(TrainingRecord.id)).where(
            TrainingRecord.user_id == member.id
        )
        assert await db_session.scalar(records) == 0
        if closed:
            for method, path, body in steps[:2]:
                away = await office.request(method, path, json=body)
                assert away.status_code == 200, away.text
            assert await db_session.scalar(records) == 1

    async def test_an_events_guests_are_listed_without_contact_details(
        self, client, db_session, department, manager
    ):
        begins = datetime.now(timezone.utc).replace(microsecond=0)
        event = Event(
            organization_id=department.id,
            title="Open house",
            event_type=EventType.OTHER,
            start_datetime=begins,
            end_datetime=begins + timedelta(hours=2),
            created_by=manager.id,
        )
        db_session.add(event)
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events"]
        )
        await _opened(client, db_session, screen, manager)
        path = f"/events/{event.id}/external-attendees"
        details = {
            "email": "visitor@example.org",
            "phone": "555-0100",
            "notes": "Uses a wheelchair",
        }
        added = await screen.post(path, json={"name": "Robin Vale", **details})
        assert added.status_code == 201, added.text
        guest = f"{path}/{added.json()['id']}"
        renamed = await screen.patch(guest, json={"name": "Robin Vance"})
        assert renamed.status_code == 200, renamed.text
        listed = await screen.get(path)
        assert listed.json()[0]["name"] == "Robin Vance"
        for answer in (added.json(), renamed.json(), listed.json()[0]):
            assert {key: answer[key] for key in details} == dict.fromkeys(details)
        kept = (await office.get(path)).json()[0]
        assert {key: kept[key] for key in details} == details

    async def test_a_residents_details_stay_off_the_screen(
        self, client, db_session, department
    ):
        """Recording a visit still stores them; no answer shows them back."""
        lead = await _member(db_session, department, "*")
        screen, _, office = await _registered(
            client, db_session, lead, areas=["events"]
        )
        await _opened(client, db_session, screen, lead)
        options = (await screen.get("/crr/form-options")).json()
        assert options["can_view_contact"] is False
        assert (await office.get("/crr/form-options")).json()["can_view_contact"]
        details = {
            "street_address": "12 Elm Street",
            "resident_name": "Robin Vale",
            "resident_phone": "555-0100",
            "resident_email": "resident@example.org",
            "notes": "Dog in the yard",
        }
        when = datetime.now(timezone.utc) - timedelta(hours=1)
        visit = {
            "activity_type_id": options["activity_types"][0]["id"],
            "occurred_at": when.isoformat(),
            "zip_code": "22046",
            "has_resident_details": True,
            **details,
        }
        added = await screen.post("/crr/activities", json=visit)
        assert added.status_code == 200, added.text
        path = f"/crr/activities/{added.json()['id']}"
        moved = await screen.patch(path, json={"city": "Falls Church"})
        assert moved.status_code == 200, moved.text
        listed = (await screen.get("/crr/activities")).json()["items"][0]
        opened = (await screen.get(path)).json()
        for answer in (added.json(), moved.json(), listed, opened):
            assert {key: answer[key] for key in details} == dict.fromkeys(details)
            assert answer["earlier_visits"] is None
            assert answer["has_resident_details"] is True

        for change in ({"notes": None}, {"resident_name": None}):
            assert (await screen.patch(path, json=change)).status_code == 403
        home = {"street_address": "12 Elm Street", "zip_code": "22046"}
        looked_up = await screen.post("/crr/repeat-visits", json=home)
        assert looked_up.status_code == 403
        kept = (await office.get(path)).json()
        assert {key: kept[key] for key in details} == details

    async def test_an_outreach_visit_gives_and_takes_no_hours_there(
        self, client, db_session, department
    ):
        """The next person could name themselves, or delete somebody's hours."""
        lead = await _member(db_session, department, "*")
        screen, _, office = await _registered(
            client, db_session, lead, areas=["events"]
        )
        await _opened(client, db_session, screen, lead)
        options = (await screen.get("/crr/form-options")).json()
        when = datetime.now(timezone.utc) - timedelta(hours=1)
        visit = {
            "activity_type_id": options["activity_types"][0]["id"],
            "occurred_at": when.isoformat(),
        }
        named = {**visit, "members": {str(lead.id): 1440}}
        refused = await screen.post("/crr/activities", json=named)
        assert refused.status_code == 403, refused.text
        assert "phone or computer" in refused.json()["detail"]

        plain = await screen.post("/crr/activities", json=visit)
        assert plain.status_code == 200, plain.text
        assert plain.json()["members"] == []
        credited = await office.post("/crr/activities", json=named)
        assert credited.status_code == 200, credited.text

        path = "/crr/activities/"
        kept = await screen.delete(path + credited.json()["id"])
        assert kept.status_code == 403, kept.text
        assert (await screen.delete(path + plain.json()["id"])).status_code == 204
        gone = await office.delete(path + credited.json()["id"])
        assert gone.status_code == 204, gone.text

    async def test_a_rig_is_taken_out_of_service_here_but_not_put_back(
        self, client, db_session, department
    ):
        lead = await _member(db_session, department, "*")
        org = department.id
        kind = ApparatusType(organization_id=org, name="Engine", code="ENG")
        ready = ApparatusStatus(organization_id=org, name="Ready", code="RDY")
        down, shop = (
            ApparatusStatus(
                organization_id=org, name=name, code=code, is_available=False
            )
            for name, code in (("Down", "DWN"), ("At the shop", "SHP"))
        )
        db_session.add_all([kind, ready, down, shop])
        await db_session.flush()
        rig = Apparatus(
            organization_id=org,
            unit_number="E-1",
            apparatus_type_id=kind.id,
            status_id=ready.id,
        )
        db_session.add(rig)
        await db_session.flush()
        path = f"/apparatus/{rig.id}"
        down_id, ready_id, shop_id = down.id, ready.id, shop.id
        screen, _, office = await _registered(
            client, db_session, lead, areas=["apparatus"]
        )
        await _opened(client, db_session, screen, lead)

        for taken in (
            await screen.patch(path, json={"statusId": down_id}),
            await screen.post(f"{path}/status", json={"statusId": shop_id}),
            await screen.patch(path, json={"statusId": shop_id, "description": "x"}),
        ):
            assert taken.status_code == 200, taken.text
        for back in (
            await screen.patch(path, json={"statusId": ready_id}),
            await screen.post(f"{path}/status", json={"statusId": ready_id}),
        ):
            assert back.status_code == 403, back.text
            assert "back in service" in back.json()["detail"]
        assert (await screen.get(path)).json()["statusId"] == shop_id
        assert (await screen.post(f"{path}/archive", json={})).status_code == 403
        assert (await screen.delete(path)).status_code == 403

        fixed = await office.patch(path, json={"statusId": ready_id})
        assert fixed.status_code == 200, fixed.text

    async def test_who_may_drive_a_rig_is_not_decided_here(
        self, client, db_session, department
    ):
        lead = await _member(db_session, department, "*")
        org = department.id
        level = EvocLevel(organization_id=org, level_number=2, name="Engine", code="E2")
        kind = ApparatusType(organization_id=org, name="Engine", code="ENG")
        ready = ApparatusStatus(organization_id=org, name="Ready", code="RDY")
        db_session.add_all([level, kind, ready])
        await db_session.flush()
        rig = Apparatus(
            organization_id=org,
            unit_number="E-1",
            apparatus_type_id=kind.id,
            status_id=ready.id,
            required_evoc_level_id=level.id,
        )
        db_session.add(rig)
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, lead, areas=["events", "apparatus"]
        )
        await _opened(client, db_session, screen, lead)
        path = f"/apparatus/{rig.id}"
        dropped = await screen.patch(path, json={"requiredEvocLevelId": None})
        assert dropped.status_code == 403, dropped.text
        same = {"requiredEvocLevelId": level.id, "description": "Rear pumper"}
        saved = await screen.patch(path, json=same)
        assert saved.status_code == 200, saved.text
        assert saved.json()["description"] == "Rear pumper"

    @pytest.mark.parametrize("areas", [["events"], ["events", "scheduling"]])
    async def test_an_events_station_reaches_only_sign_up_sheets(
        self, client, db_session, department, manager, member, areas
    ):
        """A crew's shift opens where the station has Scheduling."""
        begins = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=3)
        sheet, duty = (
            Shift(
                organization_id=department.id,
                shift_date=begins.date(),
                start_time=begins,
                end_time=begins + timedelta(hours=2),
                is_outreach=is_outreach,
            )
            for is_outreach in (True, False)
        )
        db_session.add_all([sheet, duty])
        await db_session.flush()
        screen, _, _ = await _registered(client, db_session, manager, areas=areas)
        await _opened(client, db_session, screen, manager)

        async def calls(shift):
            path = f"/scheduling/shifts/{shift.id}"
            for method, url, body in (
                ("GET", path, None),
                ("GET", f"{path}/standing-claim", None),
                ("GET", f"{path}/trade-candidates", None),
                ("POST", f"{path}/signup", {}),
                ("DELETE", f"{path}/signup", None),
                ("POST", f"{path}/waitlist", {"outreach_role": "guide"}),
                (
                    "POST",
                    f"{path}/assignments",
                    {"user_id": member.id, "position": "volunteer"},
                ),
                (
                    "POST",
                    "/scheduling/swap-requests",
                    {"offering_shift_id": shift.id},
                ),
            ):
                answer = await screen.request(method, url, json=body)
                yield url, "shared station" in answer.text

        assert [url async for url, refused in calls(sheet) if refused] == []
        open_to_duty = [url async for url, refused in calls(duty) if not refused]
        assert len(open_to_duty) == (8 if "scheduling" in areas else 0), open_to_duty

    async def test_a_seats_rules_are_not_waived_here(
        self, client, db_session, department, member
    ):
        """The next person could seat themselves past a clearance they lack."""
        lead = await _member(db_session, department, "*")
        begins = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=3)
        shift = Shift(
            organization_id=department.id,
            shift_date=begins.date(),
            start_time=begins,
            end_time=begins + timedelta(hours=2),
        )
        member.rank = "firefighter"
        db_session.add_all(
            [
                shift,
                OperationalRank(
                    organization_id=department.id,
                    rank_code="firefighter",
                    display_name="Firefighter",
                    eligible_positions=["firefighter"],
                ),
            ]
        )
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, lead, areas=["scheduling"]
        )
        await _opened(client, db_session, screen, lead)
        seats = f"/scheduling/shifts/{shift.id}/assignments"
        seat = {"user_id": member.id, "position": "firefighter"}
        waivers = (
            {"override_seat_eligibility": True, "override_reason": "Short"},
            {
                "override_medical_clearance": True,
                "override_medical_clearance_reason": "Short",
            },
        )

        for waiver in waivers:
            refused = await screen.post(seats, json={**seat, **waiver})
            assert refused.status_code == 403, refused.text
            assert "your own phone or computer" in refused.json()["detail"]
        made = await screen.post(seats, json=seat)
        assert made.status_code == 201, made.text

        mine = f"/scheduling/assignments/{made.json()['id']}"
        for waiver in waivers:
            assert (await screen.patch(mine, json=waiver)).status_code == 403
            allowed = await office.patch(mine, json=waiver)
            assert allowed.status_code == 200, allowed.text
        kept = await screen.patch(mine, json={"notes": "Bring keys"})
        assert kept.status_code == 200, kept.text

        trade = f"/scheduling/swap-requests/{uuid.uuid4()}/review"
        waived = {"status": "approved", "override_qualification": True}
        assert (await screen.post(trade, json=waived)).status_code == 403
        assert (await office.post(trade, json=waived)).status_code != 403

    async def test_an_officer_opens_only_their_own_training_submissions(
        self, client, db_session, department, manager, member
    ):
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        await _opened(client, db_session, screen, manager)
        for person, status in ((manager, 200), (member, 403)):
            entry = TrainingSubmission(
                organization_id=department.id,
                submitted_by=person.id,
                course_name="Wildland refresher",
                training_type=TrainingType.CONTINUING_EDUCATION,
                completion_date=date(2026, 12, 1),
                hours_completed=4,
                status=SubmissionStatus.PENDING_REVIEW,
            )
            db_session.add(entry)
            await db_session.flush()
            path = f"/training/submissions/{entry.id}"
            for address in (path, f"{path}/attachments"):
                assert (await screen.get(address)).status_code == status
                assert (await office.get(address)).status_code == 200

    async def test_a_skills_test_finished_at_a_station_waits_for_an_officer(
        self, client, db_session, department, manager, member
    ):
        """Whoever finds the officer's screen could pass themselves otherwise."""
        criterion = {
            "id": "c-1",
            "label": "Checks the seal",
            "type": "pass_fail",
            "required": True,
            "sort_order": 0,
        }
        template = SkillTemplate(
            organization_id=department.id,
            name="SCBA donning",
            sections=[
                {
                    "id": "s-1",
                    "name": "Donning",
                    "sort_order": 0,
                    "criteria": [criterion],
                }
            ],
            status="published",
        )
        db_session.add(template)
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        await _opened(client, db_session, screen, manager)

        for browser, waits in ((screen, True), (office, False)):
            test = SkillTest(
                organization_id=department.id,
                template_id=template.id,
                candidate_id=member.id,
                examiner_id=manager.id,
                status="in_progress",
                started_at=datetime.now(timezone.utc),
                section_results=[
                    {
                        "section_id": "section-0",
                        "section_name": "Donning",
                        "criteria_results": [
                            {
                                "criterion_id": "criterion-0-0",
                                "criterion_label": "Checks the seal",
                                "passed": True,
                            }
                        ],
                    }
                ],
            )
            db_session.add(test)
            await db_session.flush()
            done = await browser.post(
                f"/training/skills-testing/tests/{test.id}/complete"
            )
            assert done.status_code == 200, done.text
            assert done.json()["result"] == "pass"
            assert done.json()["pending_validation"] is waits
            await db_session.refresh(test)
            assert (test.validated_at is None) is waits

    async def test_an_officer_opens_only_their_own_shift_reports(
        self, client, db_session, department, manager, member
    ):
        """``training.manage`` opens everybody's on the officer's own device."""
        other = await _member(db_session, department, "training.manage")

        def report(officer, status):
            return ShiftCompletionReport(
                organization_id=department.id,
                shift_date=date(2026, 12, 1),
                trainee_id=member.id,
                officer_id=officer.id if officer else None,
                hours_on_shift=12,
                review_status=status,
                officer_narrative="Froze on the ladder.",
            )

        mine, theirs = report(manager, "draft"), report(other, "draft")
        filed, nobodys = report(other, "pending_review"), report(None, "draft")
        db_session.add_all([mine, theirs, filed, nobodys])
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["scheduling"]
        )
        await _opened(client, db_session, screen, manager)
        reports = "/training/shift-reports"

        for browser, seen in (
            (screen, {mine.id}),
            (office, {mine.id, theirs.id, nobodys.id}),
        ):
            drafts = await browser.get(f"{reports}/drafts")
            assert drafts.status_code == 200, drafts.text
            assert {row["id"] for row in drafts.json()} == seen
        assert (await screen.get(f"{reports}/{mine.id}")).status_code == 200
        for row in (theirs, filed, nobodys):
            assert (await screen.get(f"{reports}/{row.id}")).status_code == 404
            assert (await office.get(f"{reports}/{row.id}")).status_code == 200
        change = {"officer_narrative": "Did well."}
        saved = await screen.put(f"{reports}/{mine.id}", json=change)
        assert saved.status_code == 200, saved.text
        refused = await screen.put(f"{reports}/{nobodys.id}", json=change)
        assert refused.status_code == 400, refused.text

        everyone = f"{reports}/officer-analytics?scope=department"
        assert (await screen.get(everyone)).status_code == 403
        assert (await office.get(everyone)).status_code == 200
        access = f"{reports}/review-access"
        assert (await screen.get(access)).json()["can_review"] is False
        assert (await office.get(access)).json()["can_review"] is True

    async def test_an_officer_sits_a_knowledge_test_and_sees_no_answers(
        self, client, db_session, manager
    ):
        """An officer's own view of a test, and of an attempt, holds the key."""
        tests = "/training/knowledge-tests"
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        ids = []
        for name in ("Hazmat Awareness", "Draft"):
            made = await office.post(
                tests, json={"name": name, "show_correct_answers": True}
            )
            assert made.status_code == 201, made.text
            ids.append(made.json()["id"])
        test_id, draft_id = ids
        question = {
            "prompt": "Placard colour for flammable liquids?",
            "question_type": "single_choice",
            "options": [
                {"text": "Red", "correct": True},
                {"text": "Green", "correct": False},
            ],
            "explanation": "Class 3 placards are red.",
        }
        added = await office.post(f"{tests}/{test_id}/questions", json=question)
        assert added.status_code == 201, added.text
        live = await office.patch(f"{tests}/{test_id}", json={"status": "published"})
        assert live.status_code == 200, live.text
        await _opened(client, db_session, screen, manager)

        shown = await screen.get(f"{tests}/{test_id}")
        assert shown.status_code == 200, shown.text
        assert "questions" not in shown.json()
        assert [t["id"] for t in (await screen.get(tests)).json()] == [test_id]
        assert (await screen.get(f"{tests}/{draft_id}")).status_code == 404

        started = await screen.post(f"{tests}/{test_id}/attempts")
        assert started.status_code == 201, started.text
        attempt = f"{tests}/attempts/{started.json()['id']}"
        [asked] = started.json()["questions"]
        saved = await screen.put(
            f"{attempt}/answers",
            json={"answers": {asked["id"]: [asked["options"][0]["id"]]}},
        )
        assert saved.status_code == 200, saved.text
        for reply in (
            await screen.post(f"{attempt}/submit"),
            await screen.get(attempt),
        ):
            assert reply.status_code == 200, reply.text
            assert reply.json()["status"] == "submitted"
            assert reply.json()["review"] is None
            assert "Class 3" not in reply.text
        assert (await office.get(attempt)).json()["review"]

    async def test_a_station_opens_no_other_members_attempt(
        self, client, db_session, manager, member
    ):
        tests = "/training/knowledge-tests"
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        test_id = (await office.post(tests, json={"name": "Ladders"})).json()["id"]
        question = {
            "prompt": "Ladders lean at 75 degrees.",
            "question_type": "true_false",
            "options": [
                {"text": "True", "correct": True},
                {"text": "False", "correct": False},
            ],
        }
        await office.post(f"{tests}/{test_id}/questions", json=question)
        await office.patch(f"{tests}/{test_id}", json={"status": "published"})
        phone = client()
        await _sign_in(db_session, phone, member)
        theirs = await phone.post(f"{tests}/{test_id}/attempts")
        assert theirs.status_code == 201, theirs.text
        attempt = f"{tests}/attempts/{theirs.json()['id']}"
        await _opened(client, db_session, screen, manager)

        assert (await screen.get(attempt)).status_code == 404
        assert (await screen.get(f"{tests}/{test_id}/attempts")).json() == []
        assert (await office.get(attempt)).status_code == 200

    async def test_an_officer_opens_one_members_records_at_a_time(
        self, client, db_session, department, manager, member
    ):
        db_session.add_all(
            [
                TrainingRecord(
                    organization_id=department.id,
                    user_id=user.id,
                    course_name=f"Ladders for {user.first_name}",
                    training_type=TrainingType.CONTINUING_EDUCATION,
                    hours_completed=2,
                )
                for user in (manager, member)
            ]
        )
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        await _opened(client, db_session, screen, manager)

        async def whose(browser, query=""):
            answer = await browser.get(f"/training/records{query}")
            assert answer.status_code == 200, answer.text
            return {record["user_id"] for record in answer.json()}

        assert await whose(office) == {manager.id, member.id}
        assert await whose(screen) == {manager.id}
        assert await whose(screen, f"?user_id={member.id}") == {member.id}

    async def test_officers_notes_on_a_program_stay_off_it(
        self, client, db_session, department, manager, member
    ):
        program = TrainingProgram(organization_id=department.id, name="Driver")
        db_session.add(program)
        await db_session.flush()
        enrollment = ProgramEnrollment(
            organization_id=department.id,
            user_id=member.id,
            program_id=program.id,
            status=EnrollmentStatus.COMPLETED,
            completion_reason="Passed on a second look.",
        )
        db_session.add(enrollment)
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        await _opened(client, db_session, screen, manager)

        for path in (
            f"/training/programs/enrollments/{enrollment.id}",
            f"/training/programs/enrollments/user/{member.id}",
        ):
            here, away = await screen.get(path), await office.get(path)
            assert here.status_code == away.status_code == 200, (here.text, away.text)
            assert str(enrollment.id) in here.text
            assert "second look" not in here.text
            assert "second look" in away.text

    async def test_a_training_approval_names_attendees_without_their_email(
        self, client, db_session, manager, member, monkeypatch
    ):
        now = datetime.now(timezone.utc)

        async def approval(self, token, organization_id):
            ids = {
                key: str(uuid.uuid4())
                for key in ("id", "training_session_id", "event_id")
            }
            return {
                **ids,
                "status": "pending",
                "approval_deadline": now,
                "event_title": "Ladder drill",
                "event_start_datetime": now,
                "event_end_datetime": now,
                "course_name": "Ladders",
                "credit_hours": 2,
                "attendees": [
                    {
                        "user_id": member.id,
                        "user_name": "Robin Vale",
                        "user_email": member.email,
                        "checked_in_at": now,
                        "checked_out_at": now,
                        "calculated_duration_minutes": 120,
                    }
                ],
                "approved_by": None,
                "approved_at": None,
                "approval_notes": None,
                "created_at": now,
            }, None

        monkeypatch.setattr(
            TrainingSessionService, "get_training_approval_by_token", approval
        )

        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        await _opened(client, db_session, screen, manager)
        path = "/training/sessions/approve/some-token"
        here, away = await screen.get(path), await office.get(path)
        assert here.status_code == away.status_code == 200, (here.text, away.text)
        assert "Robin Vale" in here.text
        assert member.email not in here.text
        assert member.email in away.text

    async def test_event_codes_that_outlive_the_visit_stay_off_it(
        self, client, db_session, department, manager
    ):
        """It works later, from anywhere, for whoever copied it."""
        now = datetime.now(timezone.utc)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            title="Drill night",
            event_type=EventType.TRAINING,
            start_datetime=now - timedelta(minutes=5),
            end_datetime=now + timedelta(hours=1),
            created_by=manager.id,
        )
        db_session.add(event)
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["events"]
        )
        await _opened(client, db_session, screen, manager)
        path = f"/events/{event.id}/qr-check-in-data"
        here, away = await screen.get(path), await office.get(path)
        assert here.status_code == away.status_code == 200, (here.text, away.text)
        assert here.json()["nfc_tag_key"] is None
        assert away.json()["nfc_tag_key"]
        # The door code changes by itself, so a screen in the room may show it.
        assert here.json()["check_in_code"]

    @pytest.mark.parametrize(
        ("path", "decision", "return_in_hand"),
        [
            ("items/{line}/resolve", {"disposition": "written_off"}, None),
            (
                "items/{line}/resolve",
                {"disposition": "waived"},
                {"disposition": "returned", "return_condition": "good"},
            ),
            ("complete", {"force_close": True}, {"force_close": False}),
        ],
    )
    async def test_a_leaving_members_gear_is_returned_here_but_forgiven_elsewhere(
        self, client, db_session, manager, path, decision, return_in_hand
    ):
        """Neither record exists, so what is let through answers 400."""
        screen, _, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, manager)
        address = f"/inventory/clearances/{uuid.uuid4()}/" + path.format(
            line=uuid.uuid4()
        )
        refused = await screen.post(address, json=decision)
        assert refused.status_code == 403, refused.text
        assert "shared station" in refused.json()["detail"]
        assert (await office.post(address, json=decision)).status_code == 400
        if return_in_hand:
            assert (await screen.post(address, json=return_in_hand)).status_code == 400

    async def test_why_a_member_left_is_not_shown(
        self, client, db_session, department, manager
    ):
        leaver = await _member(db_session, department)
        clearance = DepartureClearance(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            user_id=leaver.id,
            departure_type=DepartureType.DROPPED_INVOLUNTARY,
            notes="Dismissed after the hearing",
        )
        db_session.add(clearance)
        await db_session.flush()
        screen, _, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, manager)
        for path in (
            f"/inventory/clearances/{clearance.id}",
            f"/inventory/users/{leaver.id}/clearance",
        ):
            here, away = await screen.get(path), await office.get(path)
            assert here.status_code == away.status_code == 200, (here.text, away.text)
            assert here.json()["departure_type"] is here.json()["notes"] is None
            assert away.json()["departure_type"] == "dropped_involuntary"
            assert away.json()["notes"] == "Dismissed after the hearing"
        path = "/inventory/clearances"
        [here] = (await screen.get(path)).json()["clearances"]
        [away] = (await office.get(path)).json()["clearances"]
        assert here["departure_type"] is None
        assert here["member_name"] == away["member_name"] == "Sam Jones"
        assert away["departure_type"] == "dropped_involuntary"
        closed = await screen.post(f"{path}/{clearance.id}/complete", json={})
        assert closed.status_code == 200, closed.text
        assert closed.json()["departure_type"] is closed.json()["notes"] is None

    async def test_an_administrator_brings_no_room_codes_or_server_names(
        self, client, db_session, department, manager
    ):
        """A room's display code opens its public pages without a sign-in."""
        room = Location(
            id=str(uuid.uuid4()),
            organization_id=department.id,
            name="Meeting hall",
            display_code="HALL2345",
        )
        db_session.add(room)
        department.settings = {
            "email_service": {
                "enabled": True,
                "platform": "selfhosted",
                "smtp_host": "mail.internal.example",
                "smtp_user": "mailer",
            }
        }
        await db_session.flush()
        screen, _, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, manager)
        for path, name, private in [
            ("/locations", "Meeting hall", "HALL2345"),
            ("/organization/settings", "email_service", "mail.internal.example"),
        ]:
            here, away = await screen.get(path), await office.get(path)
            assert here.status_code == away.status_code == 200, here.text
            assert name in here.text
            assert private not in here.text, path
            assert private in away.text, path

    @pytest.mark.parametrize(
        "section",
        [
            "scheduling",
            "scheduling_assignment",
            "shift_reminders",
            "equipment_check_alerts",
        ],
    )
    async def test_the_addresses_copied_on_notices_stay_off_the_screen(
        self, client, db_session, department, manager, section
    ):
        department.settings = {
            section: {"send_email": True, "cc_emails": ["copied@example.org"]}
        }
        await db_session.flush()
        screen, _, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, manager)
        here = await screen.get("/organization/settings")
        away = await office.get("/organization/settings")
        assert here.status_code == away.status_code == 200, here.text
        assert "copied@example.org" not in here.text
        assert here.json()[section]["cc_emails"] == []
        assert here.json()[section]["send_email"] is True
        assert away.json()[section]["cc_emails"] == ["copied@example.org"]

    async def test_who_is_emailed_compliance_reports_stays_off_the_screen(
        self, client, db_session, department, manager
    ):
        db_session.add(
            ComplianceConfig(
                id=str(uuid.uuid4()),
                organization_id=department.id,
                report_email_recipients=["state@example.org"],
            )
        )
        await db_session.flush()
        screen, _, office = await _registered(
            client, db_session, manager, areas=["training"]
        )
        await _opened(client, db_session, screen, manager)
        here = await screen.get("/compliance/config")
        away = await office.get("/compliance/config")
        assert here.status_code == away.status_code == 200, here.text
        assert here.json()["reportEmailRecipients"] is None
        assert away.json()["reportEmailRecipients"] == ["state@example.org"]

    async def test_the_station_does_not_add_to_what_a_member_may_do(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        refused = await screen.post("/inventory/categories", json={"name": "Boots"})
        assert refused.status_code == 403
        assert "shared station" not in refused.json()["detail"]

    async def test_it_reports_and_enforces_the_five_minute_idle(
        self, client, db_session, manager, member
    ):
        screen, made, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        limits = (await screen.get("/auth/session-settings")).json()
        assert limits["session_timeout_minutes"] == 5
        session = await db_session.scalar(
            select(UserSession).where(UserSession.station_id == made["id"])
        )
        session.last_activity = datetime.now(timezone.utc) - timedelta(minutes=6)
        await db_session.flush()
        assert (await screen.get("/auth/me")).status_code == 401
        assert (await screen.post("/auth/refresh")).status_code == 401

    async def test_only_a_touch_of_the_screen_counts_as_activity(
        self, client, db_session, manager, member
    ):
        """A page left open that reloads itself does not keep a station open."""
        screen, made, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        session = await db_session.scalar(
            select(UserSession).where(UserSession.station_id == made["id"])
        )
        token = screen.cookies["access_token"]
        last_touch = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(
            minutes=4
        )

        async def last_activity_after(call):
            session.last_activity = last_touch
            await db_session.flush()
            await call
            await db_session.refresh(session)
            return session.last_activity.replace(tzinfo=timezone.utc)

        for call in (
            screen.get("/auth/me"),
            screen.get("/inventory/items"),
            # The live inventory connection, which names no path.
            AuthService(db_session).get_user_from_token(token),
        ):
            assert await last_activity_after(call) == last_touch
        # What the screen's idle timer sends when somebody touches it.
        touched = await last_activity_after(screen.get("/auth/session-settings"))
        assert touched > last_touch

    async def test_an_edit_reaches_the_screen_while_somebody_is_signed_in(
        self, client, db_session, manager, member
    ):
        screen, made, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        edited = await office.patch(
            f"/stations/{made['id']}",
            json={"name": "Hall", "areas": ["inventory", "events"]},
        )
        assert edited.status_code == 200
        told = (await screen.get("/auth/session-settings")).json()["station"]
        assert told["name"] == "Hall"
        assert set(told["areas"]) == {"inventory", "events"}

    async def test_renewing_keeps_it_a_station_session(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        assert (await screen.post("/auth/refresh")).status_code == 200
        assert (await screen.get("/auth/me")).json()["station"] is not None
        assert (await screen.get("/users")).status_code == 403

    async def test_turning_the_station_off_ends_the_session(
        self, client, db_session, manager, member
    ):
        screen, made, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        off = await office.post(f"/stations/{made['id']}/turn-off")
        assert off.json()["is_active"] is False
        assert (await screen.get("/auth/me")).status_code == 401
        screen.cookies.delete("access_token")
        screen.cookies.delete("csrf_token")
        assert await _state(screen) == "off"
        assert (await screen.post("/station-device/sign-in-code")).status_code == 409
        await office.post(f"/stations/{made['id']}/turn-on")
        assert await _state(screen) == "waiting"

    async def test_a_replaced_device_stops_working(
        self, client, db_session, manager, member
    ):
        old, made, office = await _registered(client, db_session, manager)
        new = client()
        code = (await new.post("/station-device/setup")).json()["code"]
        moved = await office.post(
            f"/stations/{made['id']}/connect", json={"setup_code": code}
        )
        assert moved.status_code == 200
        assert await _state(old) == "unregistered"
        await new.post("/station-device/setup/check")
        assert await _state(new) == "waiting"

    async def test_a_screen_replaced_before_it_started_cannot_take_over(
        self, client, db_session, manager
    ):
        _, made, office = await _registered(client, db_session, manager)
        late, latest = client(), client()
        for screen in (late, latest):
            code = (await screen.post("/station-device/setup")).json()["code"]
            moved = await office.post(
                f"/stations/{made['id']}/connect", json={"setup_code": code}
            )
            assert moved.status_code == 200
        await latest.post("/station-device/setup/check")
        check = await late.post("/station-device/setup/check")
        assert check.json()["state"] == "expired"
        assert await _state(latest) == "waiting"

    async def test_removing_the_station_ends_the_session(
        self, client, db_session, manager, member
    ):
        screen, made, office = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        assert (await office.delete(f"/stations/{made['id']}")).status_code == 204
        assert (await screen.get("/auth/me")).status_code == 401

    @pytest.mark.parametrize("ended_by", ["phone", "turn-off", "remove", "replace"])
    async def test_ending_it_elsewhere_leaves_the_phone_signed_in(
        self, client, db_session, manager, member, ended_by
    ):
        """The screen still holds its cookies then, and tries to renew them."""
        screen, made, office = await _registered(client, db_session, manager)
        phone, _ = await _opened(client, db_session, screen, member)
        if ended_by == "phone":
            mine = (await phone.get("/station-sign-in/sessions")).json()
            done = await phone.delete(f"/station-sign-in/sessions/{mine[0]['id']}")
        elif ended_by == "turn-off":
            done = await office.post(f"/stations/{made['id']}/turn-off")
        elif ended_by == "remove":
            done = await office.delete(f"/stations/{made['id']}")
        else:
            setup = (await client().post("/station-device/setup")).json()["code"]
            done = await office.post(
                f"/stations/{made['id']}/connect", json={"setup_code": setup}
            )
        assert done.is_success, done.text

        assert (await screen.post("/auth/refresh")).status_code == 401
        assert (await phone.get("/auth/me")).status_code == 200

    async def test_a_replayed_station_token_ends_the_station_session_only(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _opened(client, db_session, screen, member)
        stolen = client()
        stolen.cookies.set("refresh_token", screen.cookies["refresh_token"])
        assert (await screen.post("/auth/refresh")).status_code == 200

        assert (await stolen.post("/auth/refresh")).status_code == 401
        assert (await screen.get("/auth/me")).status_code == 401
        assert (await phone.get("/auth/me")).status_code == 200

    async def test_replacing_the_screen_drops_a_waiting_approval(
        self, client, db_session, manager, member
    ):
        screen, made, office = await _registered(client, db_session, manager)
        phone, _ = await _claimed(client, db_session, screen, member)
        ok = await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        assert ok.status_code == 200
        new_screen = client()
        setup = (await new_screen.post("/station-device/setup")).json()["code"]
        moved = await office.post(
            f"/stations/{made['id']}/connect", json={"setup_code": setup}
        )
        assert moved.is_success, moved.text
        await new_screen.post("/station-device/setup/check")

        assert await _state(new_screen) == "waiting"
        assert not (await new_screen.post("/station-device/open")).is_success

    async def test_the_member_can_end_it_from_their_phone(
        self, client, db_session, manager, member, department
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        phone, _ = await _opened(client, db_session, screen, member)
        mine = (await phone.get("/station-sign-in/sessions")).json()
        assert [s["station_name"] for s in mine] == ["Quartermaster's office"]
        url = f"/station-sign-in/sessions/{mine[0]['id']}"

        stranger = client()
        await _sign_in(db_session, stranger, await _member(db_session, department))
        assert (await stranger.delete(url)).status_code == 404

        assert (await phone.delete(url)).status_code == 204
        assert (await screen.get("/auth/me")).status_code == 401
        assert (await phone.get("/auth/me")).status_code == 200


@pytest.mark.integration
class TestComingBack:
    async def _leave(self, screen, path, automatic):
        saved = await screen.put("/station-session/return-point", json={"path": path})
        assert saved.status_code == 204
        out = await screen.post("/auth/logout", params={"automatic": automatic})
        assert out.status_code == 200
        for name in ("access_token", "refresh_token", "csrf_token"):
            if screen.cookies.get(name):
                screen.cookies.delete(name)

    async def test_an_idle_sign_out_returns_to_the_page_once(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        await self._leave(screen, "/inventory/admin/items?search=boots", True)
        _, back = await _opened(client, db_session, screen, member)
        assert back["return_path"] == "/inventory/admin/items?search=boots"
        await screen.post("/auth/logout")
        for name in ("access_token", "refresh_token", "csrf_token"):
            if screen.cookies.get(name):
                screen.cookies.delete(name)
        _, third = await _opened(client, db_session, screen, member)
        assert third["return_path"] is None

    async def test_done_forgets_the_page(self, client, db_session, manager, member):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        await self._leave(screen, "/inventory/items", False)
        _, back = await _opened(client, db_session, screen, member)
        assert back["return_path"] is None

    async def test_another_member_does_not_get_it(
        self, client, db_session, manager, member, department
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        await self._leave(screen, "/inventory/items", True)
        other = await _member(db_session, department)
        _, opened = await _opened(client, db_session, screen, other)
        assert opened["return_path"] is None

    async def test_it_is_gone_after_half_an_hour(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _opened(client, db_session, screen, member)
        await self._leave(screen, "/inventory/items", True)
        left = await db_session.scalar(select(StationReturnPoint.expires_at))
        half_hour = datetime.now(timezone.utc) + timedelta(minutes=30)
        assert abs(left.replace(tzinfo=timezone.utc) - half_hour) < timedelta(minutes=1)
        await db_session.execute(
            update(StationReturnPoint).values(
                expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)
            )
        )
        _, back = await _opened(client, db_session, screen, member)
        assert back["return_path"] is None

    async def test_an_ordinary_session_has_no_page_to_keep(
        self, client, db_session, member
    ):
        browser = client()
        await _sign_in(db_session, browser, member)
        refused = await browser.put(
            "/station-session/return-point", json={"path": "/inventory"}
        )
        assert refused.status_code == 400


@pytest.mark.integration
@pytest.mark.real_stepup
async def test_a_station_is_told_to_use_a_phone_rather_than_asked_to_confirm(
    db_session, department, manager
):
    """No prompt could succeed there: the step-up endpoint itself is closed."""
    from app.api.dependencies import ensure_stepup
    from app.core.error_codes import CodedHTTPException, ErrorCode

    station = Station(
        organization_id=department.id, name="Hall", areas=normalize_areas(["inventory"])
    )
    db_session.add(station)
    await db_session.flush()
    token, _ = await AuthService(db_session).create_user_tokens(
        manager, station_id=station.id
    )
    with pytest.raises(CodedHTTPException) as refused:
        await ensure_stepup(db_session, token)
    assert refused.value.error_code == ErrorCode.AUTH_STATION_RESTRICTED


@pytest.mark.integration
async def test_changing_a_station_needs_a_recent_confirmation(
    client, db_session, manager
):
    """Registering, moving, widening and switching on all go through step-up."""
    from app.api.dependencies import require_stepup
    from app.api.v1.endpoints import stations

    guarded = {
        (method, route.path)
        for route in stations.router.routes
        for method in route.methods
        if any(d.call is require_stepup for d in route.dependant.dependencies)
    }
    assert guarded == {
        ("POST", "/stations"),
        ("PATCH", "/stations/{station_id}"),
        ("POST", "/stations/{station_id}/connect"),
        ("POST", "/stations/{station_id}/turn-on"),
        ("PUT", "/station-sign-in/pin"),
    }


@pytest.mark.integration
async def test_two_phones_scanning_together_leave_one_holder(
    client, db_session, manager
):
    screen, _, _ = await _registered(client, db_session, manager)
    code = (await screen.post("/station-device/sign-in-code")).json()["code"]
    service = StationService(db_session)
    _, secret = await service.claim(code, None)
    assert secret
    with pytest.raises(StationError):
        await service.claim(code, "some-other-phone")


# ---------------------------------------------------------------------------
# A member card and a PIN
# ---------------------------------------------------------------------------

PIN = "482913"


@pytest.mark.unit
class TestEasyPins:
    @pytest.mark.parametrize(
        "pin", ["111111", "121212", "123123", "123456", "654321", "890123", "210987"]
    )
    def test_the_first_ones_anybody_tries_are_refused(self, pin):
        assert is_easy_pin(pin, None)

    @pytest.mark.parametrize("number", ["1042", "FD-1042", "001042"])
    def test_so_is_the_number_printed_on_the_card(self, number):
        assert is_easy_pin("001042", number)

    @pytest.mark.parametrize(
        ("pin", "number"),
        [
            ("202601", "2026-014"),
            ("026014", "2026-014"),
            ("201900", "NOFR-2019-0041"),
            ("190041", "NOFR-2019-0041"),
            ("104200", "1042"),
        ],
    )
    def test_so_is_any_six_digits_of_it_or_it_filled_up_with_zeros(self, pin, number):
        assert is_easy_pin(pin, number)

    @pytest.mark.parametrize("number", [None, "", "FD", "1042", "NOFR-2019-0041"])
    def test_an_ordinary_one_is_not(self, number):
        assert not is_easy_pin(PIN, number)


async def _with_pin(db, user, pin=PIN, provider=None) -> str:
    """Gives ``user`` a PIN; returns the code on their ID card."""
    await StationPinService(db).set(user, pin, provider)
    return user.badge_code


async def _present(screen, card, pin=PIN):
    return await screen.post(
        "/station-device/card-sign-in", json={"card": card, "pin": pin}
    )


@pytest.fixture
def notices(monkeypatch):
    sent = []

    async def notify(db, user, *, subject, **_):
        sent.append((user.id, subject))

    monkeypatch.setattr("app.api.v1.endpoints.stations.notify_security_event", notify)
    return sent


@pytest.mark.integration
class TestCardSignIn:
    async def test_a_card_and_pin_open_the_station_as_its_member(
        self, client, db_session, manager, member
    ):
        screen, station, _ = await _registered(client, db_session, manager)
        card = await _with_pin(db_session, member)

        # As a reader types it: lower case, with a line end.
        opened = await _present(screen, f"{card.lower()}\r\n")

        assert opened.status_code == 200, opened.text
        assert opened.json()["user"]["id"] == member.id
        assert opened.json()["user"]["station"]["id"] == station["id"]
        assert (await screen.get("/inventory/summary")).status_code != 401
        session = (
            await db_session.scalars(
                select(UserSession).where(UserSession.user_id == member.id)
            )
        ).one()
        assert session.station_id == station["id"]
        signed_in = (
            await db_session.scalars(
                select(AuditLog).where(
                    AuditLog.user_id == member.id, AuditLog.event_type == "login"
                )
            )
        ).one()
        assert signed_in.event_data["method"] == "station_card"
        assert signed_in.event_data["proof"] == "id_card_and_pin"

    async def test_a_registered_nfc_card_works_while_the_department_uses_them(
        self, client, db_session, manager, member, department
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _with_pin(db_session, member)
        serial = "04:A2:24:B1:C2:D3:80"
        tag = NfcTag(
            organization_id=department.id,
            user_id=member.id,
            uid_hash=hash_tag_uid(serial),
            uid_preview="D380",
        )
        db_session.add(tag)
        await db_session.flush()

        assert (await _present(screen, serial)).status_code == 400
        db_session.add(
            Integration(
                organization_id=department.id,
                integration_type="nfc-id-cards",
                name="NFC ID Cards",
                category="Other",
                status="connected",
                enabled=True,
            )
        )
        await db_session.flush()
        # A desk reader types the same number without the colons.
        assert (await _present(screen, serial.replace(":", ""))).status_code == 200

        tag.status = NfcTagStatus.LOST
        await db_session.flush()
        assert (await _present(screen, serial)).status_code == 400

    async def test_five_wrong_pins_turn_it_off_until_a_new_one_is_set(
        self, client, db_session, manager, member, notices
    ):
        screen, station, _ = await _registered(client, db_session, manager)
        card = await _with_pin(db_session, member)
        account = client()
        await _sign_in(db_session, account, member)

        for _ in range(4):
            assert (await _present(screen, card, "000001")).status_code == 400
        # A right one starts the count again.
        assert (await _present(screen, card)).status_code == 200
        await screen.post("/auth/logout")
        for tries in range(5):
            assert notices == [], tries
            assert (await _present(screen, card, "000001")).status_code == 400
        assert notices == [(member.id, "Card sign-in was turned off for you")]

        assert (await _present(screen, card)).status_code == 400
        mine = (await account.get("/station-sign-in/pin")).json()
        assert mine["state"] == "off"

        changed = await account.put("/station-sign-in/pin", json={"pin": "739105"})
        assert changed.status_code == 200, changed.text
        assert changed.json()["state"] == "on"
        assert (await _present(screen, card)).status_code == 400
        assert (await _present(screen, card, "739105")).status_code == 200

    async def test_every_refusal_reads_the_same(
        self, client, db_session, manager, member, department
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        no_pin = await _member(db_session, department)
        gone = await _member(db_session, department)
        card_of_gone = await _with_pin(db_session, gone)
        gone.status = UserStatus.DROPPED_VOLUNTARY
        member.membership_number = "FD-7"
        card = await _with_pin(db_session, member)
        await db_session.flush()

        answers = [
            await _present(screen, *tried)
            for tried in (
                (card, "000001"),
                (no_pin.badge_code,),
                (card_of_gone,),
                ("MB-23456789AB",),
                # What the directory shows to everybody, and older cards carry.
                ("FD-7",),
                (member.id.replace("-", "")[:12],),
                (f'{{"type": "member_id", "id": "{member.id}"}}',),
            )
        ]
        assert {answer.status_code for answer in answers} == {400}
        assert len({answer.text for answer in answers}) == 1

    async def test_a_card_from_another_department_opens_nothing(
        self, client, db_session, manager
    ):
        elsewhere = Organization(
            id=str(uuid.uuid4()),
            name="Elsewhere",
            slug=f"else-{uuid.uuid4().hex[:8]}",
            timezone="UTC",
        )
        db_session.add(elsewhere)
        await db_session.flush()
        stranger = await _member(db_session, elsewhere)
        card = await _with_pin(db_session, stranger)
        screen, _, _ = await _registered(client, db_session, manager)
        assert (await _present(screen, card)).status_code == 400

    async def test_it_works_only_at_a_station_that_takes_cards(
        self, client, db_session, manager, member
    ):
        card = await _with_pin(db_session, member)
        assert (await _present(client(), card)).status_code == 409

        screen, station, office = await _registered(client, db_session, manager)
        status = (await screen.get("/station-device/status")).json()
        assert status["card_sign_in"] is True
        changed = await office.patch(
            f"/stations/{station['id']}", json={"card_sign_in": False}
        )
        assert changed.json()["card_sign_in"] is False
        status = (await screen.get("/station-device/status")).json()
        assert status["card_sign_in"] is False
        assert (await _present(screen, card)).status_code == 400

        await office.post(f"/stations/{station['id']}/turn-off")
        assert (await _present(screen, card)).status_code == 409

    async def test_a_new_card_code_stops_the_old_card(
        self, client, db_session, manager, member, department
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        old = await _with_pin(db_session, member)
        await MemberBadgeService(db_session).reissue(department.id, member.id)
        assert (await _present(screen, old)).status_code == 400
        assert (await _present(screen, member.badge_code)).status_code == 200

    async def test_a_phone_part_way_through_is_too_late(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        card = await _with_pin(db_session, member)
        phone, _ = await _claimed(client, db_session, screen, manager)
        assert (await _present(screen, card)).status_code == 200
        late = await phone.post("/station-sign-in/approve", json={"password": PASSWORD})
        assert late.status_code == 410

    async def test_it_goes_back_to_the_page_an_idle_sign_out_interrupted(
        self, client, db_session, manager, member
    ):
        screen, station, _ = await _registered(client, db_session, manager)
        card = await _with_pin(db_session, member)
        await StationService(db_session).remember_page(
            station["id"], member.id, "/inventory/items"
        )
        opened = await _present(screen, card)
        assert opened.json()["return_path"] == "/inventory/items"

    async def test_a_member_who_signs_in_with_google_is_not_asked_for_a_password(
        self, client, db_session, manager, member
    ):
        """Their Logbook password may have run out without their ever using it."""
        screen, _, _ = await _registered(client, db_session, manager)
        member.must_change_password = True
        card = await _with_pin(db_session, member, provider="google")
        opened = await _present(screen, card)
        assert opened.json()["user"]["must_change_password"] is False

    @pytest.mark.parametrize(
        "owes", ["a new password", "an expired password", "two-factor"]
    )
    async def test_an_account_that_owes_something_first_is_told_what(
        self, client, db_session, manager, member, department, monkeypatch, owes
    ):
        """Every page would be refused, and no station has the page to settle it."""
        screen, _, _ = await _registered(client, db_session, manager)
        card = await _with_pin(db_session, member)
        long_ago = datetime.now(timezone.utc) - timedelta(days=900)
        if owes == "a new password":
            member.must_change_password = True
        elif owes == "an expired password":
            monkeypatch.setattr(settings, "HIPAA_MAXIMUM_PASSWORD_AGE_DAYS", 90)
            member.password_changed_at = long_ago
            member.password_expiry_notified_at = long_ago
        else:
            department.settings = {"security": {"mfa_required": True}}
        await db_session.flush()

        refused = await _present(screen, card)
        assert refused.status_code == 400
        what = (
            "set up two-factor authentication"
            if owes == "two-factor"
            else "change your password"
        )
        assert what in refused.json()["detail"]
        assert await _state(screen) == "waiting"
        opened = select(UserSession).where(UserSession.user_id == member.id)
        assert (await db_session.scalars(opened)).all() == []
        # Nobody learns it from the card alone.
        wrong = await _present(screen, card, "000001")
        assert what not in wrong.json()["detail"]


@pytest.mark.integration
class TestMyStationPin:
    async def test_setting_one_needs_a_recent_confirmation(
        self, client, db_session, member, monkeypatch
    ):
        async def stale(db, token):
            return False

        monkeypatch.setattr("app.api.dependencies._stepup_is_fresh", stale)
        account = client()
        await _sign_in(db_session, account, member)
        refused = await account.put("/station-sign-in/pin", json={"pin": PIN})
        assert refused.status_code == 403
        assert await StationPinService(db_session).get(member.id) is None

    async def test_it_can_be_set_and_removed(
        self, client, db_session, manager, member, notices
    ):
        account = client()
        await _sign_in(db_session, account, member)
        assert (await account.get("/station-sign-in/pin")).json() == {
            "state": "none",
            "set_at": None,
            "stations_take_cards": False,
        }
        await _registered(client, db_session, manager)
        assert (await account.put("/station-sign-in/pin", json={"pin": PIN})).json()[
            "stations_take_cards"
        ] is True
        assert notices == [(member.id, "Your station PIN was set")]
        row = await StationPinService(db_session).get(member.id)
        assert PIN not in row.pin_hash

        assert (await account.delete("/station-sign-in/pin")).status_code == 204
        assert (await account.get("/station-sign-in/pin")).json()["state"] == "none"

    async def test_it_can_be_changed_ten_times_in_ten_minutes(
        self, client, db_session, member, manager, notices, monkeypatch
    ):
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        account = client()
        await _sign_in(db_session, account, member)
        for _ in range(10):
            kept = await account.put("/station-sign-in/pin", json={"pin": PIN})
            assert kept.status_code == 200, kept.text
        refused = await account.put("/station-sign-in/pin", json={"pin": PIN})
        assert refused.status_code == 429
        assert len(notices) == 10

        # Counted for the member, not for the address they share with others.
        other = client()
        await _sign_in(db_session, other, manager)
        kept = await other.put("/station-sign-in/pin", json={"pin": PIN})
        assert kept.status_code == 200, kept.text

    @pytest.mark.parametrize("way", ["changed", "reset by email"])
    async def test_a_new_password_removes_it(self, client, db_session, member, way):
        """Whoever held the account may have set it, and may hold the card."""
        await _with_pin(db_session, member)
        new = "Another-Safe-Phrase-58!"
        auth = AuthService(db_session)
        if way == "changed":
            done, error = await auth.change_password(member, PASSWORD, new)
        else:
            token = "emailed-link"
            member.password_reset_token = hashlib.sha256(token.encode()).hexdigest()
            member.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(
                minutes=10
            )
            await db_session.flush()
            done, error = await auth.reset_password_with_token(token, new)
        assert done, error
        assert await StationPinService(db_session).get(member.id) is None

    @pytest.mark.parametrize("pin", ["48291", "4829133", "48291a", "４８２９１３"])
    async def test_only_six_digits_are_taken(self, client, db_session, member, pin):
        account = client()
        await _sign_in(db_session, account, member)
        refused = await account.put("/station-sign-in/pin", json={"pin": pin})
        assert refused.status_code == 400
        assert refused.json()["detail"] == "A PIN is six digits."

    async def test_it_cannot_be_changed_from_a_station(
        self, client, db_session, manager, member
    ):
        screen, _, _ = await _registered(client, db_session, manager)
        await _present(screen, await _with_pin(db_session, member))
        for answer in (
            await screen.get("/station-sign-in/pin"),
            await screen.put("/station-sign-in/pin", json={"pin": "739105"}),
            await screen.delete("/station-sign-in/pin"),
        ):
            assert answer.status_code == 403

    @pytest.mark.parametrize("what", ["reset-password", "reset-mfa"])
    async def test_an_administrator_resetting_the_account_drops_it(
        self, client, db_session, manager, member, what, monkeypatch
    ):
        async def notify(*_, **__):
            return None

        monkeypatch.setattr("app.api.v1.endpoints.users.notify_security_event", notify)
        member.mfa_enabled = True
        await _with_pin(db_session, member)
        office = client()
        await _sign_in(db_session, office, manager)
        done = await office.post(
            f"/users/{member.id}/{what}",
            json={"new_password": "Different-Horse-42-Staple!"},
        )
        assert done.status_code == 200, done.text
        assert await StationPinService(db_session).get(member.id) is None

    async def test_so_does_removing_a_lost_phones_passkey(
        self, client, db_session, manager, member, monkeypatch
    ):
        """Whoever has the phone could have set the PIN and read the card's code."""

        async def notify(*_, **__):
            return None

        monkeypatch.setattr("app.api.v1.endpoints.users.notify_security_event", notify)
        passkey = UserPasskey(
            user_id=member.id,
            organization_id=member.organization_id,
            credential_id="bG9zdC1waG9uZQ",
            credential_id_hash=hashlib.sha256(b"lost-phone").hexdigest(),
            rp_id="testserver",
            public_key="cHVibGljLWtleQ",
            sign_count=0,
            name="Lost phone",
        )
        db_session.add(passkey)
        await _with_pin(db_session, member)
        office = client()
        await _sign_in(db_session, office, manager)
        done = await office.delete(f"/users/{member.id}/passkeys/{passkey.id}")
        assert done.status_code == 200, done.text
        assert await StationPinService(db_session).get(member.id) is None


@pytest.mark.integration
class TestRoomCheckIn:
    """The waiting screen's code for the event in the station's room."""

    async def _room(self, db, org, **fields) -> Location:
        values = {"name": "Meeting hall", "display_code": uuid.uuid4().hex[:8]}
        room = Location(organization_id=org.id, **{**values, **fields})
        db.add(room)
        await db.flush()
        return room

    async def _event(self, db, manager, room, title="Monthly drill", **fields):
        now = datetime.now(timezone.utc)
        event = Event(
            **{
                "id": str(uuid.uuid4()),
                "organization_id": manager.organization_id,
                "title": title,
                "event_type": EventType.PUBLIC_EDUCATION,
                "start_datetime": now - timedelta(minutes=30),
                "end_datetime": now + timedelta(hours=1),
                "location_id": room.id,
                "created_by": manager.id,
                **fields,
            }
        )
        db.add(event)
        await db.flush()
        return event

    async def _shown(self, screen) -> dict:
        answer = await screen.get("/station-device/check-in")
        assert answer.status_code == 200, answer.text
        return answer.json()

    async def test_shows_a_code_that_checks_members_in(
        self, client, db_session, department, manager
    ):
        room = await self._room(db_session, department)
        event = await self._event(db_session, manager, room)
        screen, made, _ = await _registered(
            client, db_session, manager, location_id=room.id, show_check_in=True
        )
        assert made["show_check_in"] is True
        status = (await screen.get("/station-device/status")).json()
        assert status["show_check_in"] is True

        shown = await self._shown(screen)
        assert [e["event_name"] for e in shown["events"]] == ["Monthly drill"]
        assert event_check_in_code.admits(shown["events"][0]["check_in_code"], event)
        assert shown["events"][0]["guest_display_code"] is None
        assert shown["timezone"] == department.timezone

    async def test_a_guest_code_needs_an_event_that_takes_guests(
        self, client, db_session, department, manager
    ):
        room = await self._room(db_session, department)
        await self._event(db_session, manager, room, allow_guest_check_in=True)
        screen, _, _ = await _registered(
            client, db_session, manager, location_id=room.id, show_check_in=True
        )
        [event] = (await self._shown(screen))["events"]
        assert event["guest_display_code"] == room.display_code

    async def test_only_what_is_open_in_that_room_is_shown(
        self, client, db_session, department, manager
    ):
        room = await self._room(db_session, department)
        elsewhere = await self._room(db_session, department, name="Bay")
        later = datetime.now(timezone.utc) + timedelta(hours=8)
        await self._event(db_session, manager, elsewhere, "In the bay")
        await self._event(db_session, manager, room, "Draft", is_draft=True)
        await self._event(db_session, manager, room, "Called off", is_cancelled=True)
        await self._event(
            db_session,
            manager,
            room,
            "Tonight",
            start_datetime=later,
            end_datetime=later + timedelta(hours=1),
        )
        screen, _, _ = await _registered(
            client, db_session, manager, location_id=room.id, show_check_in=True
        )
        assert (await self._shown(screen))["events"] == []

    async def test_nothing_is_shown_until_an_it_manager_turns_it_on(
        self, client, db_session, department, manager
    ):
        room = await self._room(db_session, department)
        await self._event(db_session, manager, room)
        screen, made, office = await _registered(
            client, db_session, manager, location_id=room.id
        )
        assert made["show_check_in"] is False
        assert (await self._shown(screen))["events"] == []

        path = f"/stations/{made['id']}"
        on = await office.patch(path, json={"show_check_in": True})
        assert on.status_code == 200, on.text
        assert len((await self._shown(screen))["events"]) == 1

        await office.patch(path, json={"location_id": None})
        status = (await screen.get("/station-device/status")).json()
        assert status["show_check_in"] is False
        assert (await self._shown(screen))["events"] == []

    async def test_an_archived_room_shows_nothing(
        self, client, db_session, department, manager
    ):
        room = await self._room(db_session, department)
        await self._event(db_session, manager, room)
        screen, _, _ = await _registered(
            client, db_session, manager, location_id=room.id, show_check_in=True
        )
        room.is_active = False
        await db_session.flush()
        assert (await self._shown(screen))["events"] == []

    async def test_only_a_station_that_is_on_is_answered(
        self, client, db_session, department, manager
    ):
        room = await self._room(db_session, department)
        await self._event(db_session, manager, room)
        screen, made, office = await _registered(
            client, db_session, manager, location_id=room.id, show_check_in=True
        )
        # A phone, even an IT Manager's, is not a station.
        assert (await office.get("/station-device/check-in")).status_code == 409
        await office.post(f"/stations/{made['id']}/turn-off")
        assert (await screen.get("/station-device/check-in")).status_code == 409
