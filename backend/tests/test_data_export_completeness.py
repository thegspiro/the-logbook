"""The personal-data download holds what the Privacy page says it holds.

Two promises are checked. Every table that names a member is either exported
or listed here with the reason it is not, so a new one cannot be forgotten.
And the file never shows a member what the screens withhold from them.
"""

import importlib
import pkgutil
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

import app.models
from app.core.audit import audit_logger
from app.core.database import Base
from app.models.facilities import (
    Facility,
    FacilityAccessKey,
    FacilityStatus,
    FacilityType,
    KeyType,
)
from app.models.notification import NotificationChannel, NotificationLog
from app.models.qualification import MemberQualification
from app.models.skills_testing import SkillTemplate, SkillTest
from app.models.storefront import StoreOrder, StoreOrderItem
from app.models.training import TrainingModuleConfig
from app.models.user import MemberServicePeriod, Organization, User
from app.services.data_export_service import DataExportService, exported_tables
from tests.clock_support import reread_each_test


def _clock() -> dict[str, Any]:
    now = datetime.now(UTC).replace(microsecond=0)
    return {"NOW": now}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)

# Columns that name the member a row is about, as opposed to the officer who
# approved, created or edited it.
SUBJECT_COLUMNS = {
    "assigned_to_user_id",
    "candidate_id",
    "member_id",
    "recipient_id",
    "requested_by",
    "requester_id",
    "requesting_user_id",
    "submitted_by",
    "trainee_id",
    "user_id",
}

SECURITY = "sign-in or security material"
WORKING = "the app's own working record, not information about the member"
DEPARTMENT = "department business the member handled, not a record about them"
OFFICERS = "an officer's assessment, shown to the member only on its own screen"
ELSEWHERE = "the same fact is in another section of the export"

NOT_EXPORTED = {
    "admin_hub_metric_preferences": WORKING,
    "ballot_send_jobs": WORKING,
    "blocked_access_attempts": SECURITY,
    "budget_requests": DEPARTMENT,
    "candidates": "election records are public to voters and ballots are secret",
    "check_requests": DEPARTMENT,
    "department_message_deliveries": WORKING,
    "directory_account_provisions": SECURITY,
    "donors": "a donor's record, kept by fundraising under its own rules",
    "evaluation_deletion_records": OFFICERS,
    "evaluations": OFFICERS,
    "event_audience_entries": WORKING,
    "external_training_imports": WORKING,
    "historical_members": "the department's history book, kept by its historian",
    "history_clearance_requests": DEPARTMENT,
    "inventory_item_pins": WORKING,
    "inventory_items": ELSEWHERE,
    "inventory_notification_queue": WORKING,
    "inventory_write_offs": DEPARTMENT,
    "ip_exceptions": SECURITY,
    "knowledge_test_retake_unlocks": WORKING,
    "mcp_oauth_authorizations": SECURITY,
    "mcp_oauth_grants": SECURITY,
    "medical_clearance_digest_sends": WORKING,
    "meeting_minutes": DEPARTMENT,
    "minutes_revisions": DEPARTMENT,
    "nfc_card_taps": SECURITY,
    "nfc_tags": SECURITY,
    "open_swap_notices": WORKING,
    "org_chart_node_holders": DEPARTMENT,
    "password_history": SECURITY,
    "property_return_reminders": WORKING,
    "prospect_assignments": DEPARTMENT,
    "purchase_requests": DEPARTMENT,
    "push_subscriptions": SECURITY,
    "reorder_requests": DEPARTMENT,
    "rolling_requirement_last_met": WORKING,
    "sessions": SECURITY,
    "shift_evaluation_links": WORKING,
    "shift_evaluations": OFFICERS,
    "shift_pre_work_sessions": DEPARTMENT,
    "skill_checkoffs": OFFICERS,
    "skill_test_viewers": WORKING,
    "station_codes": SECURITY,
    "station_pins": SECURITY,
    "station_return_points": WORKING,
    "suggestion_box_reviewers": DEPARTMENT,
    "suggestion_box_watchers": DEPARTMENT,
    "suggestion_forwards": DEPARTMENT,
    "suggestion_votes": WORKING,
    "template_change_logs": DEPARTMENT,
    "testing_checklist_entries": DEPARTMENT,
    "training_credit_duplicate_flags": WORKING,
    "training_unmet_since": WORKING,
    "user_passkeys": SECURITY,
    "voting_tokens": SECURITY,
    "webauthn_challenges": SECURITY,
    "xapi_statements": WORKING,
}

# Tables arriving with the combined migration branch (#5603), named here so
# that neither branch breaks the other whichever merges first.
NOT_EXPORTED_ONCE_ADDED = {
    "inventory_stock_movements": ELSEWHERE,
    "screening_awaiting_reminder_sends": WORKING,
}


def _tables_naming_a_member() -> set[str]:
    for module in pkgutil.iter_modules(app.models.__path__):
        importlib.import_module(f"app.models.{module.name}")
    return {
        table.name
        for table in Base.metadata.tables.values()
        for column in table.columns
        for key in column.foreign_keys
        if key.target_fullname == "users.id" and column.name in SUBJECT_COLUMNS
    }


@pytest.mark.unit
class TestEveryTableIsAccountedFor:
    def test_a_table_naming_a_member_is_exported_or_explained(self):
        explained = set(NOT_EXPORTED) | set(NOT_EXPORTED_ONCE_ADDED)
        missing = _tables_naming_a_member() - exported_tables() - explained

        assert missing == set(), (
            "These tables hold records about a member but are not in their "
            "personal-data download. Add a section to _EXPORT_SECTIONS, or a "
            "reason to NOT_EXPORTED."
        )

    def test_the_exceptions_are_current(self):
        named = set(NOT_EXPORTED)

        assert named - _tables_naming_a_member() == set()
        assert named & exported_tables() == set()


async def _org(db) -> Organization:
    org = Organization(name="Export FD", slug=f"export-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _member(db, org) -> User:
    suffix = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"member-{suffix}",
        email=f"member-{suffix}@example.org",
        first_name="Pat",
        last_name="Member",
    )
    db.add(user)
    await db.flush()
    return user


async def _skill_test(db, org, candidate, examiner, **overrides) -> SkillTest:
    template = SkillTemplate(organization_id=org.id, name="SCBA donning", sections=[])
    db.add(template)
    await db.flush()
    fields = {
        "status": "completed",
        "result": "fail",
        "overall_score": 41.0,
        "notes": "Struggled with the mask seal",
        "validated_at": NOW,
        "completed_at": NOW,
    }
    test = SkillTest(
        organization_id=org.id,
        template_id=template.id,
        candidate_id=candidate.id,
        examiner_id=examiner.id,
        **{**fields, **overrides},
    )
    db.add(test)
    await db.flush()
    return test


@pytest.mark.integration
class TestTheExport:
    async def test_it_holds_the_member_s_own_records_and_nobody_else_s(
        self, db_session
    ):
        org = await _org(db_session)
        user = await _member(db_session, org)
        other = await _member(db_session, org)
        kind = FacilityType(organization_id=org.id, name="Station")
        status = FacilityStatus(organization_id=org.id, name="Open")
        db_session.add_all([kind, status])
        await db_session.flush()
        facility = Facility(
            organization_id=org.id,
            name="Station 1",
            facility_type_id=kind.id,
            status_id=status.id,
        )
        db_session.add(facility)
        await db_session.flush()
        for owner in (user, other):
            db_session.add_all(
                [
                    MemberQualification(
                        organization_id=org.id,
                        user_id=owner.id,
                        qualification_code="driver",
                        granted_on=date(2026, 1, 5),
                    ),
                    MemberServicePeriod(
                        organization_id=org.id,
                        user_id=owner.id,
                        start_date=date(2019, 3, 1),
                    ),
                    NotificationLog(
                        organization_id=org.id,
                        recipient_id=owner.id,
                        channel=NotificationChannel.IN_APP,
                        subject="Drill moved",
                        delivered=True,
                    ),
                    FacilityAccessKey(
                        organization_id=org.id,
                        facility_id=facility.id,
                        key_type=KeyType.PHYSICAL_KEY,
                        key_identifier="4471#",
                        description=f"Bay door, {owner.username}",
                        assigned_to_user_id=owner.id,
                    ),
                ]
            )
        await db_session.flush()

        export = await DataExportService(db_session).export_user_data(user)

        for section in (
            "qualifications",
            "service_periods",
            "notifications",
            "facility_access_keys",
        ):
            assert len(export[section]) == 1, section
        assert export["service_periods"][0]["start_date"] == "2019-03-01"
        key = export["facility_access_keys"][0]
        assert key["description"] == f"Bay door, {user.username}"
        # A door code in a file on a home computer still opens the door.
        assert "4471#" not in str(export)

    async def test_a_store_order_comes_with_its_items_but_not_the_staff_note(
        self, db_session
    ):
        org = await _org(db_session)
        user = await _member(db_session, org)
        order = StoreOrder(
            organization_id=org.id,
            user_id=user.id,
            order_number="S-1",
            customer_name="Pat Member",
            customer_email=user.email,
            admin_notes="Always pays late",
            member_notes="Size runs small",
        )
        db_session.add(order)
        await db_session.flush()
        db_session.add(
            StoreOrderItem(
                organization_id=org.id,
                order_id=order.id,
                product_name="Job shirt",
                quantity=2,
                unit_price=40,
                line_total=80,
            )
        )
        await db_session.flush()

        export = await DataExportService(db_session).export_user_data(user)

        exported = export["store_orders"][0]
        assert exported["member_notes"] == "Size runs small"
        assert "admin_notes" not in exported
        assert [i["product_name"] for i in export["store_order_items"]] == ["Job shirt"]

    async def test_audit_times_say_which_time_zone_they_are_in(self, db_session):
        org = await _org(db_session)
        user = await _member(db_session, org)
        await audit_logger.create_log_entry(
            db_session,
            event_type="user_login",
            event_category="auth",
            severity="info",
            event_data={},
            user_id=user.id,
            organization_id=org.id,
        )

        export = await DataExportService(db_session).export_user_data(user)

        first = datetime.fromisoformat(export["audit_log_summary"]["first_entry_at"])
        assert first.utcoffset() == timedelta(0)


@pytest.mark.integration
class TestSkillTestResultsFollowTheDisclosurePolicy:
    async def _export(self, db, policy, **overrides):
        org = await _org(db)
        candidate = await _member(db, org)
        examiner = await _member(db, org)
        db.add(TrainingModuleConfig(organization_id=org.id, **policy))
        await _skill_test(db, org, candidate, examiner, **overrides)
        export = await DataExportService(db).export_user_data(candidate)
        return export["skill_tests"]

    async def test_a_result_the_department_withholds_is_not_in_the_file(
        self, db_session
    ):
        assert (
            await self._export(db_session, {"skills_result_disclosure": "none"}) == []
        )

    async def test_an_unreleased_result_is_not_in_the_file(self, db_session):
        policy = {"skills_result_release": "on_release"}

        assert await self._export(db_session, policy) == []

    async def test_a_result_awaiting_validation_shows_no_marks(self, db_session):
        (test,) = await self._export(db_session, {}, validated_at=None)

        assert test["result"] == "incomplete"
        assert test["overall_score"] is None
        assert test["notes"] is None

    async def test_scores_only_leaves_out_the_written_notes(self, db_session):
        policy = {"skills_result_disclosure": "scores"}

        (test,) = await self._export(db_session, policy)

        assert test["overall_score"] == 41.0
        assert test["notes"] is None

    async def test_full_disclosure_exports_the_whole_result(self, db_session):
        (test,) = await self._export(db_session, {})

        assert test["overall_score"] == 41.0
        assert test["notes"] == "Struggled with the mask seal"
