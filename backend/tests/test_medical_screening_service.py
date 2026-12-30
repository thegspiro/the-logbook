"""
Medical Screening Service Unit Tests

Tests for MedicalScreeningService business logic using mocked database sessions.

Covers:
  - Compliance calculation (fully compliant, partial, expired)
  - Expiring-soon logic (date boundaries, days calculation)
  - CRUD delegation (create_requirement, create_record, etc.)
"""

from datetime import date, timedelta
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.schemas.medical_screening import ScreeningSubject, ScreeningSubjects
from app.services.medical_screening_service import MedicalScreeningService


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    monkeypatch.setattr(
        "app.services.medical_screening_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


# ============================================
# Fixtures
# ============================================


@pytest.fixture
def mock_db():
    """Create a mock async database session."""
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.flush = AsyncMock()
    db.delete = AsyncMock()
    db.execute = AsyncMock()
    return db


@pytest.fixture
def service(mock_db):
    """Create a MedicalScreeningService with a mocked db."""
    return MedicalScreeningService(mock_db)


@pytest.fixture
def org_id():
    return str(uuid4())


@pytest.fixture
def user_id():
    return str(uuid4())


# ============================================
# Helper Factories
# ============================================


def make_requirement(
    org_id,
    screening_type=ScreeningType.PHYSICAL_EXAM,
    frequency_months=12,
    is_active=True,
    name="Annual Physical",
    grace_period_days=0,
):
    req = MagicMock(spec=ScreeningRequirement)
    req.id = str(uuid4())
    req.organization_id = org_id
    req.name = name
    req.screening_type = screening_type
    req.frequency_months = frequency_months
    req.is_active = is_active
    # No grace by default: these tests pin the due-date boundary itself. The
    # grace period's own tests set one (MS-16 wired it on 2026-11-04; the old
    # default of 30 was inert until then).
    req.grace_period_days = grace_period_days
    req.hard_limit_months = None
    return req


def make_record(
    org_id,
    screening_type=ScreeningType.PHYSICAL_EXAM,
    status=ScreeningStatus.PASSED,
    completed_date=None,
    expiration_date=None,
    user_id=None,
    prospect_id=None,
    requirement=None,
):
    rec = MagicMock(spec=ScreeningRecord)
    rec.id = str(uuid4())
    rec.organization_id = org_id
    # A record counts only toward the requirement it is linked to (owner
    # decision 2026-11-01).
    rec.requirement_id = requirement.id if requirement is not None else None
    rec.screening_type = screening_type
    rec.status = status
    rec.completed_date = completed_date or date.today()
    rec.expiration_date = expiration_date
    rec.user_id = user_id
    rec.prospect_id = prospect_id
    rec.follow_up_needed = None
    rec.follow_up_due = None
    return rec


# ============================================
# Compliance Calculation Tests
# ============================================


_NO_NAMES = {"users": {}, "prospects": {}, "requirements": {}}


class TestComplianceStatus:
    """Tests for get_compliance_status."""

    @pytest.fixture(autouse=True)
    def _stub_names(self, service):
        # These tests exercise compliance counting/date math, not the MS-2
        # name resolution (which hits the DB and is covered in TestResolveNames).
        with patch.object(service, "_resolve_names", return_value=_NO_NAMES):
            yield

    async def test_fully_compliant_no_requirements(self, service, org_id, user_id):
        """When there are no requirements, the user is fully compliant."""
        with patch.object(service, "list_requirements", return_value=[]), patch.object(
            service, "list_records", return_value=[]
        ):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is True
        assert summary.total_requirements == 0
        assert summary.compliant_count == 0
        assert summary.non_compliant_count == 0

    async def test_fully_compliant_with_passing_records(self, service, org_id, user_id):
        """User with passing records for all requirements is fully compliant."""
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.PASSED,
            expiration_date=date.today() + timedelta(days=180),
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is True
        assert summary.compliant_count == 1
        assert summary.non_compliant_count == 0

    async def test_non_compliant_when_no_records(self, service, org_id, user_id):
        """User with requirements but no records is non-compliant."""
        req = make_requirement(org_id)

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is False
        assert summary.compliant_count == 0
        assert summary.non_compliant_count == 1

    async def test_non_compliant_when_record_expired(self, service, org_id, user_id):
        """User with expired screening record is non-compliant."""
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.PASSED,
            expiration_date=date.today() - timedelta(days=10),
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is False
        assert summary.non_compliant_count == 1

    async def test_expiring_soon_counted_when_within_30_days(
        self, service, org_id, user_id
    ):
        """Records expiring within 30 days are counted as expiring soon."""
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.PASSED,
            expiration_date=date.today() + timedelta(days=15),
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.expiring_soon_count == 1
        assert summary.is_fully_compliant is True  # still compliant

    async def test_a_screening_expiring_today_counts_as_expiring_soon(
        self, service, org_id, user_id
    ):
        """Day zero is the day it matters most, and the list already shows it.

        The boundary was ``0 < days_until_exp <= 30``, so a screening whose
        expiration date is today was compliant (``expiration_date >= today``)
        and simultaneously absent from ``expiring_soon_count``. Meanwhile
        ``get_expiring_soon`` selects ``expiration_date >= today``, so the list
        the summary links to *did* name it. The two surfaces disagreed about
        the same member on the single day the warning is most useful.
        """
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.PASSED,
            expiration_date=date.today(),
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.expiring_soon_count == 1
        # Still compliant today — it has not lapsed until tomorrow.
        assert summary.is_fully_compliant is True
        assert summary.items[0].days_until_expiration == 0

    async def test_an_expired_screening_is_not_merely_expiring_soon(
        self, service, org_id, user_id
    ):
        """The other side of the same boundary, so widening it stays honest.

        An already-lapsed screening is reported by ``non_compliant_count``; it
        must not also be counted as "expiring soon", which would read as though
        there were still time to act.
        """
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.PASSED,
            expiration_date=date.today() - timedelta(days=1),
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.expiring_soon_count == 0
        assert summary.non_compliant_count == 1
        assert summary.is_fully_compliant is False

    async def test_no_expiration_means_always_compliant(self, service, org_id, user_id):
        """A passing record with no expiration date is considered indefinitely compliant."""
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.COMPLETED,
            expiration_date=None,
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is True
        assert summary.expiring_soon_count == 0

    async def test_multiple_requirements_partial_compliance(
        self, service, org_id, user_id
    ):
        """Only some requirements met yields partial compliance."""
        req1 = make_requirement(
            org_id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            name="Physical",
        )
        req2 = make_requirement(
            org_id,
            screening_type=ScreeningType.DRUG_SCREENING,
            name="Drug Test",
        )
        rec = make_record(
            org_id,
            user_id=user_id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.PASSED,
            expiration_date=date.today() + timedelta(days=180),
            requirement=req1,
        )

        with patch.object(
            service, "list_requirements", return_value=[req1, req2]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is False
        assert summary.compliant_count == 1
        assert summary.non_compliant_count == 1
        assert summary.total_requirements == 2

    async def test_waived_record_counts_as_compliant(self, service, org_id, user_id):
        """A waived screening record is treated as compliant."""
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            status=ScreeningStatus.WAIVED,
            expiration_date=None,
        )

        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_compliance_status(org_id, user_id=user_id)

        assert summary.is_fully_compliant is True


# ============================================
# Expiring Soon Tests
# ============================================


class TestExpiringSoon:
    """Tests for get_expiring_soon."""

    @pytest.fixture
    def req(self, org_id):
        return make_requirement(org_id)

    @pytest.fixture(autouse=True)
    def _stub_names(self, service, req):
        # Focus these on the window/day math; name resolution is a separate
        # DB round-trip covered in TestResolveNames. The list reads the active
        # requirements first: only a record linked to one is listed.
        with patch.object(
            service, "_resolve_names", return_value=_NO_NAMES
        ), patch.object(service, "list_requirements", return_value=[req]):
            yield

    async def test_returns_empty_when_no_expiring_records(
        self, service, mock_db, org_id
    ):
        """No expiring records returns empty list."""
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = []
        mock_db.execute.return_value = mock_result

        result = await service.get_expiring_soon(org_id, days=30)
        assert result == []

    async def test_calculates_days_until_expiration(
        self, service, mock_db, org_id, req
    ):
        """Days until expiration is correctly calculated."""
        exp_date = date.today() + timedelta(days=15)
        record = make_record(
            org_id,
            status=ScreeningStatus.PASSED,
            expiration_date=exp_date,
            user_id=str(uuid4()),
            requirement=req,
        )

        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = [record]
        mock_db.execute.return_value = mock_result
        roster = ScreeningSubjects(
            members=[ScreeningSubject(id=record.user_id, name="Pat Member")],
            prospects=[],
        )

        with patch.object(service, "list_subjects", return_value=roster):
            result = await service.get_expiring_soon(org_id, days=30)

        assert len(result) == 1
        assert result[0].days_until_expiration == 15
        assert result[0].expiration_date == exp_date

    async def test_includes_records_up_to_days_parameter(
        self, service, mock_db, org_id
    ):
        """The days parameter controls the expiration window."""
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = []
        mock_db.execute.return_value = mock_result

        await service.get_expiring_soon(org_id, days=60)

        # Verify the query was executed (details depend on SQLAlchemy mock)
        assert mock_db.execute.called


# ============================================
# Name Resolution Tests (MS-2)
# ============================================


class TestResolveNames:
    """Tests for _resolve_names — the MS-2 batch name lookup.

    Each entity type is one org-scoped query; a missing/out-of-org id is simply
    absent from its map (callers get None, never a cross-org name).
    """

    async def test_composes_full_names_and_keys_by_id(self, service, mock_db, org_id):
        # Members carry a preferred name, which wins over the first name.
        user_row = (str(uuid4()), "Dana", "Reyes", "Dee")
        plain_row = (str(uuid4()), "Ana", "Ortiz", None)
        prospect_row = (str(uuid4()), "Sam", "Okafor")
        req_row = (str(uuid4()), "Annual Physical")

        # One execute() per non-empty id set, in call order: users, prospects,
        # requirements.
        results = []
        for rows in ([user_row, plain_row], [prospect_row], [req_row]):
            r = MagicMock()
            r.all.return_value = rows
            results.append(r)
        mock_db.execute.side_effect = results

        out = await service._resolve_names(
            org_id,
            user_ids={user_row[0], plain_row[0]},
            prospect_ids={prospect_row[0]},
            requirement_ids={req_row[0]},
        )

        assert out["users"][user_row[0]] == "Dee Reyes"
        assert out["users"][plain_row[0]] == "Ana Ortiz"
        assert out["prospects"][prospect_row[0]] == "Sam Okafor"
        assert out["requirements"][req_row[0]] == "Annual Physical"

    async def test_skips_queries_for_empty_id_sets(self, service, mock_db, org_id):
        out = await service._resolve_names(
            org_id, user_ids=set(), prospect_ids=set(), requirement_ids=set()
        )
        assert out == {"users": {}, "prospects": {}, "requirements": {}}
        mock_db.execute.assert_not_called()

    async def test_missing_id_is_absent_not_an_error(self, service, mock_db, org_id):
        # A queried id that returns no row (out-of-org, deleted) just isn't in
        # the map — .get() yields None for it.
        r = MagicMock()
        r.all.return_value = []  # the id resolved to nothing in this org
        mock_db.execute.return_value = r

        out = await service._resolve_names(
            org_id, user_ids={str(uuid4())}, prospect_ids=set(), requirement_ids=set()
        )
        assert out["users"] == {}


# ============================================
# Record Name Enrichment Tests (MS2-4)
# ============================================


class TestAttachRecordNames:
    """Tests for attach_record_names — the MS2-4 fix.

    The ORM row has no user_name/prospect_name/reviewer_name/requirement_name,
    so without this the /records list and detail responses serialize them as
    null and the UI shows "Unknown" for every record. Uses real ScreeningRecord
    instances because the fix relies on setting non-mapped instance attributes
    that Pydantic reads via from_attributes.
    """

    def _record(self, org_id, **kwargs):
        return ScreeningRecord(
            id=str(uuid4()),
            organization_id=org_id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.PASSED,
            **kwargs,
        )

    async def test_populates_all_four_name_fields(self, service, org_id):
        uid, pid, rid, reviewer_id = (str(uuid4()) for _ in range(4))
        member_rec = self._record(
            org_id, user_id=uid, requirement_id=rid, reviewed_by=reviewer_id
        )
        prospect_rec = self._record(org_id, prospect_id=pid)
        names = {
            "users": {uid: "Dana Reyes", reviewer_id: "Chief Adams"},
            "prospects": {pid: "Sam Okafor"},
            "requirements": {rid: "Annual Physical"},
        }
        with patch.object(
            service, "_resolve_names", return_value=names
        ) as mock_resolve:
            await service.attach_record_names(org_id, [member_rec, prospect_rec])

        assert member_rec.user_name == "Dana Reyes"
        assert member_rec.requirement_name == "Annual Physical"
        # The reviewer is a User, resolved through the same user lookup.
        assert member_rec.reviewer_name == "Chief Adams"
        assert member_rec.prospect_name is None
        assert prospect_rec.prospect_name == "Sam Okafor"
        assert prospect_rec.user_name is None

        # Reviewer ids are folded into the single user_ids batch, not a 4th query.
        _, kwargs = mock_resolve.call_args
        assert uid in kwargs["user_ids"]
        assert reviewer_id in kwargs["user_ids"]

    async def test_empty_list_makes_no_query(self, service, org_id):
        with patch.object(service, "_resolve_names") as mock_resolve:
            await service.attach_record_names(org_id, [])
        mock_resolve.assert_not_called()

    async def test_unresolved_id_yields_none_not_error(self, service, org_id):
        # A user id that resolves to nothing (out-of-org / deleted) leaves the
        # name None rather than crossing an org boundary or raising.
        rec = self._record(org_id, user_id=str(uuid4()))
        with patch.object(service, "_resolve_names", return_value=_NO_NAMES):
            await service.attach_record_names(org_id, [rec])
        assert rec.user_name is None
        assert rec.prospect_name is None
        assert rec.reviewer_name is None
        assert rec.requirement_name is None


# ============================================
# CRUD Tests
# ============================================


class TestCRUD:
    """Tests for basic CRUD operations."""

    async def test_create_requirement_adds_to_db(self, service, mock_db, org_id):
        """Creating a requirement adds it to the session."""
        from app.schemas.medical_screening import ScreeningRequirementCreate

        data = ScreeningRequirementCreate(
            name="Annual Physical",
            screening_type="physical_exam",
            is_active=True,
            grace_period_days=30,
        )

        result = await service.create_requirement(org_id, data)

        assert mock_db.add.called
        assert result.name == "Annual Physical"
        assert result.organization_id == org_id

    async def test_delete_requirement_returns_false_when_not_found(
        self, service, org_id
    ):
        """Deleting a non-existent requirement returns False."""
        with patch.object(service, "get_requirement", return_value=None):
            result = await service.delete_requirement("bad-id", org_id)
        assert result is False

    async def test_delete_requirement_returns_true_on_success(
        self, service, mock_db, org_id
    ):
        """Deleting an existing requirement returns True."""
        req = make_requirement(org_id)
        # The link is ciphertext with no foreign key (MS-18), so the delete
        # unlinks the requirement's records itself, in this org.
        unlink = AsyncMock(return_value=0)
        with (
            patch.object(service, "get_requirement", return_value=req),
            patch.object(service, "unlink_records_from_requirement", unlink),
        ):
            result = await service.delete_requirement(req.id, org_id)
        assert result is True
        assert mock_db.delete.called
        unlink.assert_awaited_once_with(str(req.id), org_id)

    async def test_create_record_adds_to_db(self, service, mock_db, org_id):
        """Creating a record adds it to the session."""
        from app.schemas.medical_screening import ScreeningRecordCreate

        data = ScreeningRecordCreate(
            screening_type="drug_screening",
            status="scheduled",
            user_id=str(uuid4()),
        )

        # A new booking has no charge yet. The bare AsyncMock would answer the
        # charge lookup with a coroutine, which is no charge at all; the
        # charge's own handling has integration coverage
        # (test_screening_charges.py).
        no_rows = MagicMock()
        no_rows.scalar_one_or_none.return_value = None
        mock_db.execute.return_value = no_rows

        # The in-org check on the subject needs a real query; it has its own
        # integration coverage (MS-3).
        with patch("app.services.medical_screening_service.assert_in_org", AsyncMock()):
            result = await service.create_record(org_id, data)

        assert mock_db.add.called
        assert result.organization_id == org_id

    async def test_update_record_returns_none_when_not_found(self, service, org_id):
        """Updating a non-existent record returns None."""
        from app.schemas.medical_screening import ScreeningRecordUpdate

        data = ScreeningRecordUpdate(status="passed")
        with patch.object(service, "get_record", return_value=None):
            result = await service.update_record("bad-id", org_id, data)
        assert result is None


class TestRequestEnumValidation:
    """MS2-5: request schemas reject out-of-enum screening_type/status before the
    value can reach the strict MySQL ENUM column and 500 there."""

    def test_record_create_rejects_bad_status(self):
        from pydantic import ValidationError

        from app.schemas.medical_screening import ScreeningRecordCreate

        with pytest.raises(ValidationError):
            ScreeningRecordCreate(
                screening_type="physical_exam", status="bogus", user_id="u-1"
            )

    def test_record_create_rejects_bad_screening_type(self):
        from pydantic import ValidationError

        from app.schemas.medical_screening import ScreeningRecordCreate

        with pytest.raises(ValidationError):
            ScreeningRecordCreate(
                screening_type="not_a_type", status="passed", user_id="u-1"
            )

    def test_record_create_normalizes_case(self):
        from app.schemas.medical_screening import ScreeningRecordCreate

        data = ScreeningRecordCreate(
            screening_type="PHYSICAL_EXAM", status="Passed", user_id="u-1"
        )
        assert data.screening_type == "physical_exam"
        assert data.status == "passed"

    def test_record_update_allows_omitted_fields(self):
        from app.schemas.medical_screening import ScreeningRecordUpdate

        data = ScreeningRecordUpdate(notes="follow-up")
        assert data.screening_type is None
        assert data.status is None

    def test_record_update_rejects_bad_status(self):
        from pydantic import ValidationError

        from app.schemas.medical_screening import ScreeningRecordUpdate

        with pytest.raises(ValidationError):
            ScreeningRecordUpdate(status="definitely_not_valid")

    def test_requirement_create_rejects_bad_type(self):
        from pydantic import ValidationError

        from app.schemas.medical_screening import ScreeningRequirementCreate

        with pytest.raises(ValidationError):
            ScreeningRequirementCreate(name="X", screening_type="bad_type")

    def test_requirement_update_rejects_bad_type(self):
        from pydantic import ValidationError

        from app.schemas.medical_screening import ScreeningRequirementUpdate

        with pytest.raises(ValidationError):
            ScreeningRequirementUpdate(screening_type="bad_type")


# ============================================
# Self-Service Compliance Summary Tests
# ============================================


class TestMyComplianceSummary:
    """Tests for get_my_compliance_summary — what a member's own dashboard reads."""

    @pytest.fixture(autouse=True)
    def _stub_names(self, service):
        # The database here is a mock, so the department's member view and the
        # duty clearance (2026-12-14) are stubbed: these tests grade counts
        # under the default view, which is what the page showed before.
        with patch.object(service, "_resolve_names", return_value=_NO_NAMES), patch(
            "app.services.medical_screening_service.get_member_view",
            AsyncMock(return_value="standing"),
        ), patch.object(service, "duty_clearance", AsyncMock(return_value={})):
            yield

    async def test_no_requirements_reports_nothing_outstanding(
        self, service, org_id, user_id
    ):
        """A department that tracks no screenings contributes no findings."""
        with patch.object(service, "list_requirements", return_value=[]), patch.object(
            service, "list_records", return_value=[]
        ):
            summary = await service.get_my_compliance_summary(org_id, user_id=user_id)

        assert summary.total_requirements == 0
        assert summary.non_compliant_count == 0
        assert summary.expiring_soon_count == 0
        assert summary.days_until_next_expiration is None

    async def test_counts_an_overdue_screening(self, service, org_id, user_id):
        """An expired screening is counted as non-compliant."""
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            expiration_date=date.today() - timedelta(days=3),
        )
        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_my_compliance_summary(org_id, user_id=user_id)

        assert summary.non_compliant_count == 1
        assert summary.is_fully_compliant is False

    async def test_reports_days_until_the_soonest_lapse(self, service, org_id, user_id):
        """With several valid screenings, the nearest expiry is the one reported."""
        reqs = [
            make_requirement(org_id, screening_type=ScreeningType.PHYSICAL_EXAM),
            make_requirement(org_id, screening_type=ScreeningType.DRUG_SCREENING),
        ]
        recs = [
            make_record(
                org_id,
                screening_type=ScreeningType.PHYSICAL_EXAM,
                user_id=user_id,
                expiration_date=date.today() + timedelta(days=90),
                requirement=reqs[0],
            ),
            make_record(
                org_id,
                screening_type=ScreeningType.DRUG_SCREENING,
                user_id=user_id,
                expiration_date=date.today() + timedelta(days=20),
                requirement=reqs[1],
            ),
        ]
        with patch.object(
            service, "list_requirements", return_value=reqs
        ), patch.object(service, "list_records", return_value=recs):
            summary = await service.get_my_compliance_summary(org_id, user_id=user_id)

        assert summary.days_until_next_expiration == 20
        assert summary.expiring_soon_count == 1

    async def test_never_reports_a_negative_countdown(self, service, org_id, user_id):
        """An already-lapsed screening is a count, not a negative countdown.

        Passing one through would render as "expires in -3 days".
        """
        req = make_requirement(org_id)
        rec = make_record(
            org_id,
            requirement=req,
            user_id=user_id,
            expiration_date=date.today() - timedelta(days=3),
        )
        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_my_compliance_summary(org_id, user_id=user_id)

        assert summary.days_until_next_expiration is None
        assert summary.non_compliant_count == 1

    async def test_carries_no_screening_detail(self, service, org_id, user_id):
        """Counts only — never which screening, its type, dates or findings.

        The dashboard renders this on tablets left at stations, so naming the
        screening would disclose it to whoever walks past. This asserts the
        shape, because the detail is one attribute access away in the summary
        this is built from.
        """
        req = make_requirement(
            org_id,
            screening_type=ScreeningType.PSYCHOLOGICAL,
            name="Psychological Evaluation",
        )
        rec = make_record(
            org_id,
            requirement=req,
            screening_type=ScreeningType.PSYCHOLOGICAL,
            status=ScreeningStatus.FAILED,
            user_id=user_id,
            expiration_date=date.today() - timedelta(days=1),
        )
        with patch.object(
            service, "list_requirements", return_value=[req]
        ), patch.object(service, "list_records", return_value=[rec]):
            summary = await service.get_my_compliance_summary(org_id, user_id=user_id)

        serialized = summary.model_dump()
        assert "items" not in serialized
        blob = str(serialized).lower()
        for leaked in ("psychological", "evaluation", "failed", str(date.today().year)):
            assert leaked not in blob
