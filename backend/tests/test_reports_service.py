"""
Tests for the Reports Service

Unit tests for report generation logic.
"""

from datetime import date
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.models.user import UserStatus
from app.services.reports_service import ReportsService, _is_valid_stage_groups


@pytest.fixture
def mock_db_session():
    """Create a mock async session for reports tests."""
    session = AsyncMock()
    return session


@pytest.fixture
def service(mock_db_session):
    """Create a ReportsService instance with a mock db."""
    return ReportsService(mock_db_session)


@pytest.fixture
def org_id():
    return uuid4()


def _scalars_all(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _scalar(value):
    r = MagicMock()
    r.scalar.return_value = value
    return r


class TestIsValidStageGroups:
    """pipeline_overview's `filters.stage_groups` is client-supplied,
    unvalidated JSON (ReportRequest.filters is Dict[str, Any]) used in place
    of the pipeline's saved config. A malformed override must fall back
    rather than crash the report (RPT2-29-1)."""

    def test_missing_is_invalid(self):
        assert _is_valid_stage_groups(None) is False

    def test_empty_list_is_invalid(self):
        assert _is_valid_stage_groups([]) is False

    def test_non_list_is_invalid(self):
        assert _is_valid_stage_groups({"name": "x"}) is False

    def test_list_of_strings_is_invalid(self):
        assert _is_valid_stage_groups(["x", "y"]) is False

    def test_entry_missing_name_is_invalid(self):
        assert _is_valid_stage_groups([{"step_ids": ["s1"]}]) is False

    def test_entry_missing_step_ids_is_invalid(self):
        assert _is_valid_stage_groups([{"name": "Early"}]) is False

    def test_entry_with_wrong_types_is_invalid(self):
        assert _is_valid_stage_groups([{"name": 123, "step_ids": "s1"}]) is False

    def test_non_string_step_id_is_invalid(self):
        """A dict inside step_ids passes a container-type-only check but is
        unhashable, so set.update(group_step_ids) downstream would still
        raise TypeError — this must be rejected here, not just the container."""
        assert _is_valid_stage_groups([{"name": "Early", "step_ids": [{}]}]) is False

    def test_well_formed_list_is_valid(self):
        assert (
            _is_valid_stage_groups([{"name": "Early", "step_ids": ["s1", "s2"]}])
            is True
        )


class TestGenerateReport:
    """Tests for the report routing method."""

    async def test_unknown_report_type_returns_error(self, service, org_id):
        result = await service.generate_report(org_id, "nonexistent_type")
        assert "error" in result
        assert "Unknown report type" in result["error"]

    async def test_valid_report_type_dispatches(self, service, org_id):
        """Valid report types should call the appropriate generator."""
        # Just verify the dispatch mechanism works by checking known types
        valid_types = [
            "member_roster",
            "training_summary",
            "event_attendance",
            "training_progress",
            "annual_training",
            "department_overview",
            "admin_hours",
            "position_hours",
            "certification_expiration",
            "apparatus_status",
            "inventory_status",
            "compliance_status",
            "call_volume",
        ]
        for report_type in valid_types:
            # Patch the specific generator to avoid DB calls
            generator_name = f"_generate_{report_type}"
            mock_gen = AsyncMock(
                return_value={"report_type": report_type, "entries": []}
            )
            setattr(service, generator_name, mock_gen)

            result = await service.generate_report(org_id, report_type)
            assert result["report_type"] == report_type
            mock_gen.assert_called_once()


class TestGetAvailableReports:
    """Tests for the available reports listing."""

    async def test_returns_all_report_types(self, service):
        result = await service.get_available_reports()
        reports = result["available_reports"]

        assert isinstance(reports, list)
        assert len(reports) >= 10  # We have at least 12 report types

        # Check required fields
        for report in reports:
            assert "id" in report
            assert "title" in report
            assert "description" in report
            assert "category" in report
            assert "available" in report

    async def test_includes_new_report_types(self, service):
        result = await service.get_available_reports()
        report_ids = [r["id"] for r in result["available_reports"]]

        assert "certification_expiration" in report_ids
        assert "apparatus_status" in report_ids
        assert "inventory_status" in report_ids
        assert "compliance_status" in report_ids
        assert "call_volume" in report_ids

    async def test_lists_the_admin_hours_report(self, service):
        # W72: generate_report ran admin_hours, but the catalog never listed it,
        # so the PII filter on /available and the Saved Reports picker never saw
        # it.
        reports = {
            r["id"]: r
            for r in (await service.get_available_reports())["available_reports"]
        }

        assert reports["admin_hours"]["category"] == "admin"
        assert reports["admin_hours"]["usesDateRange"] is True

    async def test_new_reports_are_available(self, service):
        result = await service.get_available_reports()
        new_reports = {
            r["id"]: r
            for r in result["available_reports"]
            if r["id"]
            in [
                "certification_expiration",
                "apparatus_status",
                "inventory_status",
                "compliance_status",
                "call_volume",
            ]
        }

        for report_id, report in new_reports.items():
            assert report["available"] is True, f"{report_id} should be available"

    async def test_lists_the_position_hours_report(self, service):
        # Saved Reports builds its picker from this list, and /available
        # hides an entry from a caller without its source permission.
        reports = {
            r["id"]: r
            for r in (await service.get_available_reports())["available_reports"]
        }

        assert reports["position_hours"]["title"] == "Hours by Position"
        assert reports["position_hours"]["category"] == "operations"
        assert reports["position_hours"]["usesDateRange"] is True

    async def test_categories_include_operations(self, service):
        result = await service.get_available_reports()
        categories = {r["category"] for r in result["available_reports"]}
        assert "operations" in categories


class TestMemberRosterActiveTally:
    """CLAUDE.md Pitfall #32: a probationary account is a current member and
    must not read as "inactive" in the roster's own Active/Inactive stat
    cards, the same way every by-id and by-query gate in this file treats it."""

    @staticmethod
    def _user(status, **overrides):
        user = MagicMock()
        user.status = status
        user.first_name = "Pat"
        user.last_name = "Doe"
        user.email = "pat@example.org"
        user.membership_number = None
        user.rank = None
        user.station = None
        user.created_at = None
        user.roles = []
        for key, value in overrides.items():
            setattr(user, key, value)
        return user

    async def test_probationary_member_counts_as_active_not_inactive(
        self, service, org_id
    ):
        users = [
            self._user(UserStatus.ACTIVE, id="u-active"),
            self._user(UserStatus.PROBATIONARY, id="u-probationary"),
            self._user(UserStatus.SUSPENDED, id="u-suspended"),
        ]
        org_result = MagicMock()
        org_result.scalar_one_or_none.return_value = None
        users_result = _scalars_all(users)
        rank_result = MagicMock()
        rank_result.__iter__.return_value = iter([])
        service.db.execute = AsyncMock(
            side_effect=[org_result, users_result, rank_result]
        )

        result = await service._generate_member_roster(org_id)

        assert result["total_members"] == 3
        # Active + Probationary are both current; only Suspended is inactive.
        assert result["active_members"] == 2
        assert result["inactive_members"] == 1
        statuses = {m["id"]: m["status"] for m in result["members"]}
        assert statuses == {
            "u-active": "active",
            "u-probationary": "probationary",
            "u-suspended": "suspended",
        }


class TestCertificationExpirationReport:
    """Tests for certification expiration report generation."""

    async def test_handles_empty_records(self, service, org_id):
        # Mock empty results
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = []
        service.db.execute = AsyncMock(return_value=mock_result)

        result = await service._generate_certification_expiration(org_id)

        assert result["report_type"] == "certification_expiration"
        assert result["total_certifications"] == 0
        assert result["expired_count"] == 0
        assert result["expiring_soon_count"] == 0


class TestCallVolumeReport:
    """Tests for call volume report generation."""

    async def test_handles_no_shift_reports(self, service, org_id):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = []
        service.db.execute = AsyncMock(return_value=mock_result)

        result = await service._generate_call_volume(org_id)

        assert result["report_type"] == "call_volume"
        assert result["summary"]["total_calls"] == 0
        assert result["summary"]["avg_calls_per_day"] == 0
        assert result["entries"] == []

    async def test_uses_provided_date_range(self, service, org_id):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = []
        service.db.execute = AsyncMock(return_value=mock_result)

        start = date(2025, 1, 1)
        end = date(2025, 6, 30)
        result = await service._generate_call_volume(
            org_id, start_date=start, end_date=end
        )

        assert result["period_start"] == "2025-01-01"
        assert result["period_end"] == "2025-06-30"


class TestTrainingSummaryCompletionRate:
    """RPT-5: completion_rate divides completed by records attributed to a
    tracked member, not by all records (which include departed/exempt members'
    records and skewed the rate low)."""

    async def test_untracked_records_excluded_from_denominator(self, org_id):
        from types import SimpleNamespace

        from app.models.training import TrainingStatus

        user = SimpleNamespace(id="u1", first_name="A", last_name="B", status=None)

        def rec(user_id, status_value):
            return SimpleNamespace(
                user_id=user_id,
                status=SimpleNamespace(value=status_value),
                hours_completed=None,
                course_id=None,
                course_name=None,
                completion_date=None,
            )

        records = [
            rec("u1", TrainingStatus.COMPLETED.value),  # tracked + completed
            rec("u1", "in_progress"),  # tracked + not completed
            rec("ghost", TrainingStatus.COMPLETED.value),  # untracked -> excluded
        ]

        db = AsyncMock()
        # Sequence with no requirements: records, current users, members who
        # have left (none), course-count, requirements.
        db.execute = AsyncMock(
            side_effect=[
                _scalars_all(records),
                _scalars_all([user]),
                _scalars_all([]),
                _scalar(5),
                _scalars_all([]),
            ]
        )
        out = await ReportsService(db)._generate_training_summary(org_id)
        # 1 completed / 2 tracked records = 50.0 (not 1/3 = 33.3 over all records).
        assert out["completion_rate"] == 50.0


class TestComplianceStatusReport:
    """Tests for compliance status report generation."""

    async def test_handles_no_requirements(self, service, org_id):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = []

        mock_unique_result = MagicMock()
        mock_unique_result.scalars.return_value.unique.return_value.all.return_value = (
            []
        )

        # rank_map query returns iterable of rows
        mock_rank_result = MagicMock()
        mock_rank_result.__iter__ = MagicMock(return_value=iter([]))

        # Call order: requirements, users, rank_map, enrollments
        service.db.execute = AsyncMock(
            side_effect=[mock_result, mock_result, mock_rank_result, mock_unique_result]
        )
        # load_tier_exemptions reads Organization.settings by db.scalar, not
        # db.execute; a bare AsyncMock().scalar() resolves to another
        # AsyncMock, and from_settings() then calls a sync .get() on it,
        # leaving an unawaited coroutine. An org with no settings is the
        # common, realistic case.
        service.db.scalar = AsyncMock(return_value=None)

        result = await service._generate_compliance_status(org_id)

        assert result["report_type"] == "compliance_status"
        assert result["total_members"] == 0
        assert result["fully_compliant_count"] == 0

    async def test_member_nothing_grades_is_not_applicable(self, service, org_id):
        """TR4-4: a member no requirement grades has no percentage, sits in
        no compliance bucket, and is left out of the overall rate — which
        used to average them in at 100%."""
        from types import SimpleNamespace

        def user(uid, membership_type):
            return SimpleNamespace(
                id=uid,
                first_name=uid,
                last_name="",
                username=uid,
                rank=None,
                membership_type=membership_type,
                positions=[],
                hire_date=None,
                created_at=None,
            )

        reserve_only = SimpleNamespace(
            id="r1",
            name="Reserve Hours",
            applies_to_all=False,
            required_membership_types=["reserve"],
            required_roles=None,
            existing_member_deadline=None,
            applies_to_joined_before=None,
            new_member_cutoff_date=None,
        )

        rank_result = MagicMock()
        rank_result.__iter__ = MagicMock(return_value=iter([]))
        enrollments = MagicMock()
        enrollments.scalars.return_value.unique.return_value.all.return_value = []
        service.db.execute = AsyncMock(
            side_effect=[
                _scalars_all([reserve_only]),
                _scalars_all([user("regular", "active"), user("reservist", "reserve")]),
                rank_result,
                enrollments,
            ]
        )
        # See test_handles_no_requirements: load_tier_exemptions reads
        # Organization.settings by db.scalar, not db.execute.
        service.db.scalar = AsyncMock(return_value=None)
        # Leave is looked up for the members listed; none here.
        service._leave_periods_by_member = AsyncMock(return_value={})

        async def _today(*_a, **_kw):
            return date(2026, 10, 21)

        with patch("app.services.reports_service.resolve_org_today", _today):
            result = await service._generate_compliance_status(org_id)

        by_id = {e["member_id"]: e for e in result["entries"]}
        assert by_id["regular"]["compliance_percentage"] is None
        assert by_id["reservist"]["compliance_percentage"] == 0.0
        assert result["not_applicable_count"] == 1
        assert result["fully_compliant_count"] == 0
        assert result["non_compliant_count"] == 1
        # The reservist alone, not (100 + 0) / 2.
        assert result["overall_compliance_rate"] == 0.0
        # Not-applicable members sort last.
        assert result["entries"][-1]["member_id"] == "regular"
