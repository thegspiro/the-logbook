"""The course-to-qualification link, and the writer it gives member_qualifications.

``member_qualifications`` is read by shift eligibility and had no writer: a
training officer recorded the class that happened, then had to grant the
qualification again on another screen. ``TrainingCourse.grants_qualification``
closes that, so completing a course grants the qualification with the record's
own completion and expiry dates.

These cover the API surface and the sync rule. The seats a qualification
clears are asserted in tests/test_qualification_service.py.
"""

import re
from datetime import date
from pathlib import Path

import pydantic
import pytest

from app.schemas.training import TrainingCourseCreate, TrainingCourseUpdate
from app.services.qualification_service import QUALIFICATIONS


def _course(**kwargs):
    return TrainingCourseCreate(
        name="Paramedic", training_type="certification", **kwargs
    )


class TestGrantsQualificationValidation:
    def test_omitted_is_none(self):
        # A course that confers no seat is the norm, not an error: most
        # continuing education teaches something without qualifying anyone.
        assert _course().grants_qualification is None

    def test_accepted_and_normalized(self):
        assert (
            _course(grants_qualification="Paramedic").grants_qualification
            == "paramedic"
        )
        assert _course(grants_qualification="  EMT  ").grants_qualification == "emt"

    def test_a_shift_seat_is_not_a_qualification(self):
        # The two vocabularies are different on purpose: "ems" is a seat, and
        # which seats a qualification clears is the backend's mapping, not
        # something a course states.
        with pytest.raises(pydantic.ValidationError):
            _course(grants_qualification="ems")

    def test_blank_clears_rather_than_storing_empty(self):
        # An emptied form field means "no seat", not a target_position of "".
        assert _course(grants_qualification="   ").grants_qualification is None

    def test_unknown_value_is_rejected(self):
        # The failure this guards is silent: an unresolvable value is stored,
        # shown back as configured, and confers nothing -- so the training
        # officer believes the seat is wired when it is not.
        with pytest.raises(
            pydantic.ValidationError, match="grants_qualification must be one of"
        ):
            _course(grants_qualification="medic")

    @pytest.mark.parametrize("value", sorted(QUALIFICATIONS))
    def test_every_resolvable_value_is_accepted(self, value):
        # The validator and the resolver must agree in both directions: a
        # value the service can resolve must not be refused at the door.
        assert _course(grants_qualification=value).grants_qualification == value

    def test_update_accepts_an_explicit_null_to_clear_the_grant(self):
        # model_dump(exclude_unset=True) keeps an explicitly-passed None, so
        # this reaches the column and revokes the seat.
        payload = TrainingCourseUpdate(grants_qualification=None)
        assert "grants_qualification" in payload.model_dump(exclude_unset=True)

    def test_update_omitting_the_field_leaves_it_alone(self):
        assert "grants_qualification" not in TrainingCourseUpdate().model_dump(
            exclude_unset=True
        )


class TestTheCourseFormOffersOnlyKnownQualifications:
    """A qualification the form offers and the API refuses is a dead option.

    Parsed from source in the manner of ``test_position_slots.py``: the two
    lists live in different languages and nothing else makes them agree, so a
    value added to the dropdown alone would 422 on save, and one the backend
    vocabulary has no entry for would save and certify nothing.
    """

    def _offered(self):
        source = (
            Path(__file__).resolve().parents[2]
            / "frontend"
            / "src"
            / "constants"
            / "enums.ts"
        ).read_text()
        block = re.search(
            r"export const COURSE_QUALIFICATIONS[^=]*=\s*\[(.*?)\n\];",
            source,
            re.S,
        )
        assert block, "COURSE_QUALIFICATIONS not found in enums.ts"
        values = re.findall(r"value:\s*'([^']+)'", block.group(1))
        assert values, "no target values parsed"
        return values

    def test_every_offered_value_is_a_known_qualification(self):
        offered = set(self._offered())
        assert offered <= set(QUALIFICATIONS), (
            "the course form offers qualification codes the API rejects: "
            f"{sorted(offered - set(QUALIFICATIONS))}"
        )

    def test_every_known_qualification_is_offered(self):
        # The reverse: a qualification the backend knows and the form never
        # offers cannot be attached to a course through the UI at all, so it
        # can only ever be granted by hand.
        missing = set(QUALIFICATIONS) - set(self._offered())
        assert missing == set(), (
            "these qualifications exist but no course can certify them "
            f"through the form: {sorted(missing)}"
        )


@pytest.mark.integration
class TestSyncFromTrainingRecord:
    """Completing a course grants the qualification it certifies.

    Verified against a real database rather than a mocked session: the whole
    point of this path is the row it writes, and a fake that accepts any
    ``add`` would pass whether or not the grant landed.

    Marked ``integration`` because of that: CI's unit job runs
    ``-m "not integration"`` with no database service, and ``db_session``
    cannot connect there. The validation and enum-sync classes above are pure
    logic and deliberately stay in the fast job, so a course form that drifts
    out of the backend vocabulary still fails without waiting for a database.
    """

    async def _org_and_member(self, db):
        import uuid

        from sqlalchemy import text

        org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
        await db.execute(
            text("INSERT INTO organizations (id, name, slug) VALUES (:i, :n, :s)"),
            {"i": org_id, "n": "Sync Org", "s": "sync-" + org_id[:8]},
        )
        await db.execute(
            text(
                "INSERT INTO users (id, organization_id, username, email) "
                "VALUES (:i, :o, :u, :e)"
            ),
            {
                "i": user_id,
                "o": org_id,
                "u": "m-" + user_id[:8],
                "e": user_id[:8] + "@example.test",
            },
        )
        await db.flush()
        return org_id, user_id

    async def _course(self, db, org_id, grants):
        import uuid

        from app.models.training import TrainingCourse, TrainingType

        course = TrainingCourse(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Paramedic Academy",
            training_type=TrainingType.CERTIFICATION,
            grants_qualification=grants,
        )
        db.add(course)
        await db.flush()
        return course

    @staticmethod
    def _record(org_id, user_id, course, *, status, completion=None, expiry=None):
        import uuid

        from app.models.training import TrainingRecord, TrainingType

        return TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            user_id=user_id,
            course_id=course.id,
            course_name=course.name,
            training_type=TrainingType.CERTIFICATION,
            hours_completed=40.0,
            status=status,
            completion_date=completion,
            expiration_date=expiry,
        )

    async def test_a_completed_record_grants_the_qualification(self, db_session):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id = await self._org_and_member(db_session)
        course = await self._course(db_session, org_id, "paramedic")
        record = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            completion=date(2026, 1, 5),
            expiry=date(2029, 1, 5),
        )
        db_session.add(record)
        await db_session.flush()

        service = QualificationService(db_session)
        granted = await service.sync_from_training_record(record)

        assert granted is not None
        assert granted.qualification_code == "paramedic"
        assert granted.granted_on == date(2026, 1, 5)
        assert granted.expires_on == date(2029, 1, 5)

        # ...and it is what the eligibility reader will see.
        held = await service.get_current_by_member(org_id)
        assert held[user_id] == [{"code": "paramedic", "expires_on": date(2029, 1, 5)}]

    async def test_an_unfinished_record_grants_nothing(self, db_session):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id = await self._org_and_member(db_session)
        course = await self._course(db_session, org_id, "paramedic")
        for status in (
            TrainingStatus.SCHEDULED,
            TrainingStatus.IN_PROGRESS,
            TrainingStatus.FAILED,
            TrainingStatus.CANCELLED,
        ):
            record = self._record(org_id, user_id, course, status=status)
            db_session.add(record)
            await db_session.flush()
            assert (
                await QualificationService(db_session).sync_from_training_record(record)
            ) is None, f"{status} certified nobody"

    async def test_a_course_that_certifies_nothing_grants_nothing(self, db_session):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id = await self._org_and_member(db_session)
        course = await self._course(db_session, org_id, None)
        record = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        db_session.add(record)
        await db_session.flush()

        assert (
            await QualificationService(db_session).sync_from_training_record(record)
        ) is None

    async def test_backfilling_an_old_class_does_not_lapse_a_live_card(
        self, db_session
    ):
        """The rule that makes importing history safe.

        A department backfilling last decade's certifications must not pull a
        member's current expiry backwards -- that would lapse the credential
        they are actually working under, on an import that was meant to add
        records rather than remove clearance.
        """
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id = await self._org_and_member(db_session)
        course = await self._course(db_session, org_id, "emt")
        service = QualificationService(db_session)

        current = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            completion=date(2026, 1, 1),
            expiry=date(2029, 1, 1),
        )
        db_session.add(current)
        await db_session.flush()
        await service.sync_from_training_record(current)

        old = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            completion=date(2018, 1, 1),
            expiry=date(2021, 1, 1),
        )
        db_session.add(old)
        await db_session.flush()
        granted = await service.sync_from_training_record(old)

        assert granted.expires_on == date(2029, 1, 1), "the live card was lapsed"

    async def test_a_renewal_moves_the_expiry_forward(self, db_session):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id = await self._org_and_member(db_session)
        course = await self._course(db_session, org_id, "emt")
        service = QualificationService(db_session)

        for expiry in (date(2027, 1, 1), date(2030, 1, 1)):
            record = self._record(
                org_id,
                user_id,
                course,
                status=TrainingStatus.COMPLETED,
                completion=date(2026, 1, 1),
                expiry=expiry,
            )
            db_session.add(record)
            await db_session.flush()
            granted = await service.sync_from_training_record(record)

        assert granted.expires_on == date(2030, 1, 1)
        # One row, not two -- uq_member_qualification renews in place.
        assert len(await service.list_for_member(user_id, org_id)) == 1


@pytest.mark.integration
class TestGrantsFollowCorrections:
    """A grant is recomputed from the records, not written once and forgotten.

    Records get corrected. An officer who marks a completion failed, cancels it
    or voids it has said the member is not certified, and a grant left standing
    would keep clearing them for a safety-critical seat on the strength of a
    record that no longer says so.
    """

    async def _fixture(self, db, *, grants="paramedic", months=None):
        import uuid

        from sqlalchemy import text

        from app.models.training import TrainingCourse, TrainingType

        org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
        await db.execute(
            text("INSERT INTO organizations (id, name, slug) VALUES (:i, :n, :s)"),
            {"i": org_id, "n": "Corr Org", "s": "corr-" + org_id[:8]},
        )
        await db.execute(
            text(
                "INSERT INTO users (id, organization_id, username, email) "
                "VALUES (:i, :o, :u, :e)"
            ),
            {
                "i": user_id,
                "o": org_id,
                "u": "m-" + user_id[:8],
                "e": user_id[:8] + "@example.test",
            },
        )
        course = TrainingCourse(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Paramedic Academy",
            training_type=TrainingType.CERTIFICATION,
            grants_qualification=grants,
            expiration_months=months,
        )
        db.add(course)
        await db.flush()
        return org_id, user_id, course

    @staticmethod
    def _record(org_id, user_id, course, *, status, passed=None, expiry=None):
        import uuid

        from app.models.training import TrainingRecord, TrainingType

        return TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            user_id=user_id,
            course_id=course.id,
            course_name=course.name,
            training_type=TrainingType.CERTIFICATION,
            hours_completed=40.0,
            status=status,
            passed=passed,
            completion_date=date(2026, 1, 5),
            expiration_date=expiry,
        )

    async def test_a_failed_completion_grants_nothing(self, db_session):
        """``passed`` is an independent column from ``status``.

        The historical-import path defaults every row to COMPLETED, so a CSV
        recording a failure arrives as completed-and-not-passed. Certifying
        that member for a medic seat is the failure mode worth refusing.
        """
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        rec = self._record(
            org_id, user_id, course, status=TrainingStatus.COMPLETED, passed=False
        )
        db_session.add(rec)
        await db_session.flush()

        assert (
            await QualificationService(db_session).sync_from_training_record(rec)
        ) is None
        assert (
            await QualificationService(db_session).get_member_codes(user_id, org_id)
            == []
        )

    async def test_correcting_a_completion_to_failed_revokes_the_grant(
        self, db_session
    ):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        svc = QualificationService(db_session)
        rec = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        db_session.add(rec)
        await db_session.flush()
        await svc.sync_from_training_record(rec)
        assert await svc.get_member_codes(user_id, org_id) == ["paramedic"]

        # The officer corrects it: the class was failed after all.
        rec.passed = False
        await db_session.flush()
        await svc.sync_from_training_record(rec)

        assert (
            await svc.get_member_codes(user_id, org_id) == []
        ), "a corrected record left the member clearing the medic seat"

    async def test_another_standing_record_keeps_the_grant(self, db_session):
        # Voiding one course's record must not revoke what a second, still
        # valid completion of the same qualification supports.
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        svc = QualificationService(db_session)
        first = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        second = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        db_session.add_all([first, second])
        await db_session.flush()
        await svc.sync_from_training_record(first)
        await svc.sync_from_training_record(second)

        first.status = TrainingStatus.CANCELLED
        await db_session.flush()
        await svc.sync_from_training_record(first)

        assert await svc.get_member_codes(user_id, org_id) == ["paramedic"]

    async def test_an_officers_own_grant_is_never_auto_revoked(self, db_session):
        """A manual grant says something the records do not know about.

        A card from a previous department, or state reciprocity. Recomputation
        removes only what it granted, which is why the marker exists.
        """
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        svc = QualificationService(db_session)
        await svc.grant(
            user_id=user_id,
            organization_id=org_id,
            qualification_code="paramedic",
            notes="Reciprocity — card issued by a previous department.",
        )

        rec = self._record(org_id, user_id, course, status=TrainingStatus.CANCELLED)
        db_session.add(rec)
        await db_session.flush()
        await svc.sync_from_training_record(rec)

        assert await svc.get_member_codes(user_id, org_id) == ["paramedic"]

    async def test_expiry_is_derived_from_the_course_when_the_record_lacks_one(
        self, db_session
    ):
        """The update path never populated expiration_date.

        Only the create paths derive it, so a record PATCHed to completed would
        confer a permanent credential. Derived here so every write path agrees.
        """
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session, months=24)
        rec = self._record(
            org_id, user_id, course, status=TrainingStatus.COMPLETED, expiry=None
        )
        db_session.add(rec)
        await db_session.flush()

        granted = await QualificationService(db_session).sync_from_training_record(rec)
        assert granted.expires_on == date(
            2028, 1, 5
        ), "a completion with no explicit expiry conferred a permanent card"


@pytest.mark.integration
class TestARecordKeepsWhatItConferred:
    """Found in review: support was read through the course as it is today.
    Once a course stopped certifying a qualification, voiding the completion
    that had earned it found nothing to recompute, and the card stayed."""

    _fixture = TestGrantsFollowCorrections._fixture
    _record = staticmethod(TestGrantsFollowCorrections._record)

    async def _held(self, db, org_id, user_id):
        from app.services.qualification_service import QualificationService

        rows = await QualificationService(db).list_for_member(user_id, org_id)
        return sorted(row.qualification_code for row in rows)

    async def _completed(self, db, org_id, user_id, course):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        record = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        db.add(record)
        await db.flush()
        await QualificationService(db).sync_from_training_record(record)
        await db.refresh(record)
        return record

    async def _void(self, db, record):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        record.status = TrainingStatus.CANCELLED
        await db.flush()
        await QualificationService(db).sync_from_training_record(record)

    async def test_the_record_is_stamped_with_the_code_and_the_course(self, db_session):
        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        assert record.granted_qualification == "paramedic"
        assert record.granted_by_course_id == course.id

    async def test_voiding_after_the_course_is_cleared_removes_the_grant(
        self, db_session
    ):
        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        course.grants_qualification = None
        await db_session.flush()

        await self._void(db_session, record)

        assert await self._held(db_session, org_id, user_id) == []

    async def test_voiding_after_the_course_is_repointed_removes_the_old_grant(
        self, db_session
    ):
        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        course.grants_qualification = "emt"
        await db_session.flush()

        await self._void(db_session, record)

        assert await self._held(db_session, org_id, user_id) == []

    async def test_clearing_the_course_takes_nothing_from_who_completed_it(
        self, db_session
    ):
        org_id, user_id, course = await self._fixture(db_session)
        first = await self._completed(db_session, org_id, user_id, course)
        second = await self._completed(db_session, org_id, user_id, course)
        course.grants_qualification = None
        await db_session.flush()

        await self._void(db_session, first)

        assert await self._held(db_session, org_id, user_id) == ["paramedic"]
        await self._void(db_session, second)
        assert await self._held(db_session, org_id, user_id) == []

    async def test_a_completion_after_the_change_earns_the_new_one_only(
        self, db_session
    ):
        org_id, user_id, course = await self._fixture(db_session)
        old = await self._completed(db_session, org_id, user_id, course)
        course.grants_qualification = "emt"
        await db_session.flush()
        new = await self._completed(db_session, org_id, user_id, course)

        assert new.granted_qualification == "emt"
        await db_session.refresh(old)
        assert old.granted_qualification == "paramedic"
        assert await self._held(db_session, org_id, user_id) == ["emt", "paramedic"]

    async def test_an_older_completion_does_not_rescue_a_card_that_lost_its_support(
        self, db_session
    ):
        """Found in review: settling a card stamped every unstamped completion
        on any course that certifies the code today. A completion from before
        its course certified anything earned nothing, and must not start
        counting because another record of the member's was taken away."""
        import uuid

        from app.models.training import TrainingCourse, TrainingStatus, TrainingType

        org_id, user_id, course = await self._fixture(db_session)
        other = TrainingCourse(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Ride-along",
            training_type=TrainingType.CERTIFICATION,
        )
        db_session.add(other)
        await db_session.flush()
        old = self._record(org_id, user_id, other, status=TrainingStatus.COMPLETED)
        db_session.add(old)
        await db_session.flush()
        earned = await self._completed(db_session, org_id, user_id, course)
        other.grants_qualification = "paramedic"
        await db_session.flush()

        await self._void(db_session, earned)

        assert await self._held(db_session, org_id, user_id) == []
        await db_session.refresh(old)
        assert old.granted_qualification is None

    async def test_an_older_completion_on_the_same_course_does_not_either(
        self, db_session
    ):
        import uuid

        from app.models.training import TrainingCourse, TrainingStatus, TrainingType
        from app.services.qualification_service import QualificationService

        org_id, user_id, _course = await self._fixture(db_session)
        late = TrainingCourse(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Ride-along",
            training_type=TrainingType.CERTIFICATION,
        )
        db_session.add(late)
        await db_session.flush()
        old = self._record(org_id, user_id, late, status=TrainingStatus.COMPLETED)
        db_session.add(old)
        await db_session.flush()
        await QualificationService(db_session).sync_from_training_record(old)
        late.grants_qualification = "paramedic"
        await db_session.flush()
        earned = await self._completed(db_session, org_id, user_id, late)
        assert await self._held(db_session, org_id, user_id) == ["paramedic"]

        await self._void(db_session, earned)

        assert await self._held(db_session, org_id, user_id) == []

    async def test_an_older_completion_never_shortens_an_officers_card(
        self, db_session
    ):
        """Found in review: the note was kept and the dates were not. A card
        an officer verified through 2028 took the expiry of a completion
        that lapsed in 2025, and removing the completion left it there."""
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        service = QualificationService(db_session)
        await service.grant(
            user_id,
            org_id,
            "paramedic",
            granted_on=date(2026, 6, 1),
            expires_on=date(2028, 6, 1),
            notes="Verified against the state registry",
        )
        record = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            expiry=date(2027, 1, 5),
        )
        db_session.add(record)
        await db_session.flush()

        card = await service.sync_from_training_record(record)

        assert (card.granted_on, card.expires_on) == (
            date(2026, 6, 1),
            date(2028, 6, 1),
        )
        assert card.notes == "Verified against the state registry"

    async def _verified_then_trained(self, db_session):
        """An officer's card good to mid-2026, then a completion good to 2028."""
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        service = QualificationService(db_session)
        await service.grant_manual(
            user_id,
            org_id,
            "paramedic",
            granted_on=date(2024, 6, 1),
            expires_on=date(2026, 6, 1),
            notes="Verified against the state registry",
        )
        record = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            expiry=date(2028, 1, 5),
        )
        db_session.add(record)
        await db_session.flush()
        card = await service.sync_from_training_record(record)
        return service, org_id, user_id, record, card

    async def test_a_later_completion_is_kept_beside_an_officers_card(self, db_session):
        """Owner decision, 2026-12-11: both windows are kept and either is
        enough. The officer's dates are not written over."""
        service, org_id, user_id, _record, card = await self._verified_then_trained(
            db_session
        )

        assert (card.granted_on, card.expires_on) == (
            date(2024, 6, 1),
            date(2026, 6, 1),
        )
        assert card.notes == "Verified against the state registry"
        assert (
            card.training_supported,
            card.training_granted_on,
            card.training_expires_on,
        ) == (True, date(2026, 1, 5), date(2028, 1, 5))
        # After the officer's date and inside training's.
        assert await service.get_member_codes(user_id, org_id, date(2027, 3, 1)) == [
            "paramedic"
        ]
        windows = await service.get_member_code_windows(user_id, org_id)
        assert service.codes_in_force(windows, date(2027, 3, 1)) == ["paramedic"]
        assert service.codes_in_force(windows, date(2028, 3, 1)) == []
        current = await service.get_current_by_member(org_id, date(2026, 3, 1))
        assert current[user_id] == [
            {"code": "paramedic", "expires_on": date(2028, 1, 5)}
        ]

    async def test_voiding_the_completion_takes_back_only_trainings_dates(
        self, db_session
    ):
        """Found in review: written over the officer's dates, the longer
        expiry stayed on the card with nothing behind it."""
        service, org_id, user_id, record, _card = await self._verified_then_trained(
            db_session
        )

        await self._void(db_session, record)

        (card,) = await service.list_for_member(user_id, org_id)
        await db_session.refresh(card)
        assert (card.granted_on, card.expires_on) == (
            date(2024, 6, 1),
            date(2026, 6, 1),
        )
        assert (
            card.training_supported,
            card.training_granted_on,
            card.training_expires_on,
        ) == (False, None, None)
        assert await service.get_member_codes(user_id, org_id, date(2027, 3, 1)) == []
        assert await service.get_member_codes(user_id, org_id, date(2026, 3, 1)) == [
            "paramedic"
        ]

    async def test_removing_the_officers_entry_leaves_what_training_supports(
        self, db_session
    ):
        service, org_id, user_id, record, _card = await self._verified_then_trained(
            db_session
        )

        assert await service.revoke(user_id, org_id, "paramedic") is True

        (card,) = await service.list_for_member(user_id, org_id)
        await db_session.refresh(card)
        assert service.is_record_sourced(card)
        assert (card.granted_on, card.expires_on) == (
            date(2026, 1, 5),
            date(2028, 1, 5),
        )
        assert card.training_supported is False
        # And it now follows the record, like any card training gave.
        await self._void(db_session, record)
        assert await service.list_for_member(user_id, org_id) == []

    async def test_an_officers_save_lands_on_a_card_training_created_meanwhile(
        self, db_session, monkeypatch
    ):
        """
        Found in review. A completion can grant a member's first card after
        an officer's save has opened its snapshot. The save then cannot see
        the card, tries to create it, and met the one-card constraint.
        """
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        service = QualificationService(db_session)
        record = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            expiry=date(2028, 1, 5),
        )
        db_session.add(record)
        await db_session.flush()
        await service.sync_from_training_record(record)

        async def _not_in_the_snapshot(*_args):
            return None

        monkeypatch.setattr(service, "_card_id", _not_in_the_snapshot)
        card = await service.grant_manual(
            user_id,
            org_id,
            "paramedic",
            granted_on=date(2024, 6, 1),
            expires_on=date(2026, 6, 1),
            notes="Verified against the state registry",
        )

        (only,) = await service.list_for_member(user_id, org_id)
        assert only.id == card.id
        assert not service.is_record_sourced(card)
        assert (card.granted_on, card.expires_on) == (
            date(2024, 6, 1),
            date(2026, 6, 1),
        )
        assert (card.training_supported, card.training_expires_on) == (
            True,
            date(2028, 1, 5),
        )

    async def test_an_officer_taking_over_a_training_card_keeps_trainings_dates(
        self, db_session
    ):
        """Editing a card that came from training makes it the officer's.
        The completions behind it go on counting beside the new dates."""
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        service = QualificationService(db_session)

        card = await service.grant_manual(
            user_id,
            org_id,
            "paramedic",
            granted_on=date(2025, 1, 1),
            expires_on=date(2025, 12, 31),
            notes="Card number 4471",
        )

        assert not service.is_record_sourced(card)
        assert (card.training_supported, card.training_granted_on) == (
            True,
            date(2026, 1, 5),
        )
        assert await service.get_member_codes(user_id, org_id, date(2026, 6, 1)) == [
            "paramedic"
        ]
        await self._void(db_session, record)
        assert await service.get_member_codes(user_id, org_id, date(2026, 6, 1)) == []
        assert await service.get_member_codes(user_id, org_id, date(2025, 6, 1)) == [
            "paramedic"
        ]

    async def test_a_card_an_officer_entered_with_no_expiry_stays_that_way(
        self, db_session
    ):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        service = QualificationService(db_session)
        await service.grant(user_id, org_id, "paramedic", notes="Lifetime card")
        record = self._record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            expiry=date(2027, 1, 5),
        )
        db_session.add(record)
        await db_session.flush()

        card = await service.sync_from_training_record(record)

        assert card.expires_on is None
        assert card.notes == "Lifetime card"

    async def test_an_undated_completion_on_a_renewing_course_confers_nothing(
        self, db_session
    ):
        """Found in review: with no completion date there is nothing to count
        the renewal cycle from, and the card came out with no expiry at all."""
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session, months=12)
        record = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        record.completion_date = None
        db_session.add(record)
        await db_session.flush()
        service = QualificationService(db_session)

        assert await service.sync_from_training_record(record) is None
        assert await self._held(db_session, org_id, user_id) == []

        record.completion_date = date(2026, 1, 5)
        await db_session.flush()
        card = await service.sync_from_training_record(record)
        assert card.expires_on == date(2027, 1, 5)

    async def test_an_undated_completion_on_a_course_that_never_lapses_still_counts(
        self, db_session
    ):
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        record = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        record.completion_date = None
        db_session.add(record)
        await db_session.flush()

        card = await QualificationService(db_session).sync_from_training_record(record)

        assert card is not None
        assert card.expires_on is None

    async def test_a_renewal_keeps_the_card_in_force_from_the_first_completion(
        self, db_session
    ):
        """Found in review: the card's start moved to the latest completion,
        so the days the earlier one covered read as not held."""
        from app.models.training import TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session, months=12)
        service = QualificationService(db_session)
        for completed in (date(2026, 1, 10), date(2026, 6, 10)):
            record = self._record(
                org_id, user_id, course, status=TrainingStatus.COMPLETED
            )
            record.completion_date = completed
            db_session.add(record)
            await db_session.flush()
            card = await service.sync_from_training_record(record)

        assert (card.granted_on, card.expires_on) == (
            date(2026, 1, 10),
            date(2027, 6, 10),
        )
        assert await service.get_member_codes(user_id, org_id, date(2026, 5, 1)) == [
            "paramedic"
        ]

    async def test_a_record_moved_to_another_course_stops_counting(self, db_session):
        """The stamp was the first course's to give. On a course that
        certifies nothing it supports nothing."""
        import uuid

        from app.models.training import TrainingCourse, TrainingType
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        other = TrainingCourse(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name="Refresher",
            training_type=TrainingType.CERTIFICATION,
        )
        db_session.add(other)
        record.course_id = other.id
        await db_session.flush()

        service = QualificationService(db_session)
        await service.recompute(org_id, user_id, "paramedic")

        assert await self._held(db_session, org_id, user_id) == []

    async def test_an_officers_own_entry_survives_the_void(self, db_session):
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        await QualificationService(db_session).grant(
            user_id, org_id, "paramedic", notes="Card from a previous department"
        )
        record = await self._completed(db_session, org_id, user_id, course)
        course.grants_qualification = None
        await db_session.flush()

        await self._void(db_session, record)

        assert await self._held(db_session, org_id, user_id) == ["paramedic"]

    async def test_taking_a_record_off_its_course_forgets_the_stamp(self, db_session):
        """Otherwise putting it back would revive what the course certified
        the first time, whatever it certifies by then."""
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        service = QualificationService(db_session)

        record.course_id = None
        await db_session.flush()
        await service.sync_from_training_record(record)

        assert await self._held(db_session, org_id, user_id) == []
        await db_session.refresh(record)
        assert record.granted_qualification is None

        course.grants_qualification = "emt"
        record.course_id = course.id
        await db_session.flush()
        await service.sync_from_training_record(record)

        assert await self._held(db_session, org_id, user_id) == ["emt"]

    async def test_another_qualifications_cycle_does_not_lapse_the_old_card(
        self, db_session
    ):
        """Two completions with no expiry, on a course with no cycle. The
        course is then given another qualification and a 12-month cycle;
        voiding one completion must leave the other's card permanent."""
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        first = await self._completed(db_session, org_id, user_id, course)
        await self._completed(db_session, org_id, user_id, course)
        course.grants_qualification = "emt"
        course.expiration_months = 12
        await db_session.flush()

        await self._void(db_session, first)

        rows = await QualificationService(db_session).list_for_member(user_id, org_id)
        assert [(r.qualification_code, r.expires_on) for r in rows] == [
            ("paramedic", None)
        ]

    async def test_a_corrected_cycle_reaches_cards_while_the_course_still_certifies(
        self, db_session
    ):
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session, months=12)
        record = await self._completed(db_session, org_id, user_id, course)
        assert record.granted_expiration_months == 12
        course.expiration_months = 24
        await db_session.flush()

        held = await QualificationService(db_session).sync_from_training_record(record)

        assert held.expires_on == date(2028, 1, 5)

    async def test_stamping_leaves_updated_at_alone(self, db_session):
        from datetime import datetime, timedelta, timezone

        from sqlalchemy import update

        from app.models.training import TrainingRecord, TrainingStatus
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        record = self._record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        db_session.add(record)
        await db_session.flush()
        long_ago = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=3)
        await db_session.execute(
            update(TrainingRecord)
            .where(TrainingRecord.id == record.id)
            .values(updated_at=long_ago)
        )

        await QualificationService(db_session).sync_from_training_record(record)

        await db_session.refresh(record)
        assert record.granted_qualification == "paramedic"
        assert record.updated_at.replace(tzinfo=timezone.utc) == long_ago

    async def test_a_record_detached_without_a_sync_is_settled_at_the_next_one(
        self, db_session
    ):
        """Found in review: a path that takes a record off its course with no
        sync left the stamp, the next sync for the member forgot it, and
        nothing then said which card had lost its support."""
        from sqlalchemy import update

        from app.models.training import TrainingRecord
        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        record = await self._completed(db_session, org_id, user_id, course)
        await db_session.execute(
            update(TrainingRecord)
            .where(TrainingRecord.id == record.id)
            .values(course_id=None)
        )
        # An unrelated record of the member's is saved.
        other = self._record(org_id, user_id, course, status="scheduled")
        other.course_id = None
        db_session.add(other)
        await db_session.flush()

        await QualificationService(db_session).sync_from_training_record(other)

        assert await self._held(db_session, org_id, user_id) == []

    async def test_the_reads_that_decide_a_card_are_locking(self, db_session):
        """A plain read answers from the transaction's snapshot and misses a
        card or a completion committed since."""
        from sqlalchemy.dialects import mysql

        from app.services.qualification_service import QualificationService

        org_id, user_id, course = await self._fixture(db_session)
        await self._completed(db_session, org_id, user_id, course)
        statements = []
        real = db_session.execute

        async def execute(statement, *args, **kwargs):
            statements.append(statement)
            return await real(statement, *args, **kwargs)

        db_session.execute = execute
        try:
            await QualificationService(db_session).recompute(
                org_id, user_id, "paramedic"
            )
        finally:
            del db_session.execute
        selects = [
            str(s.compile(dialect=mysql.dialect()))
            for s in statements
            if getattr(s, "is_select", False)
        ]
        support = [q for q in selects if "granted_expiration_months" in q]
        card = [q for q in selects if "FROM member_qualifications" in q]
        assert support
        assert "LOCK IN SHARE MODE" in support[0]
        assert card
        assert "FOR UPDATE" in card[0]


@pytest.mark.unit
class TestWhereACardsCoverageBegins:
    def test_one_completion(self):
        from app.services.qualification_service import QualificationService

        spans = [(date(2026, 1, 5), date(2027, 1, 5))]
        assert QualificationService._covered_from(spans, date(2027, 1, 5)) == date(
            2026, 1, 5
        )

    def test_a_gap_starts_the_run_again(self):
        from app.services.qualification_service import QualificationService

        spans = [
            (date(2023, 1, 5), date(2024, 1, 5)),
            (date(2026, 1, 5), date(2027, 1, 5)),
        ]
        assert QualificationService._covered_from(spans, date(2027, 1, 5)) == date(
            2026, 1, 5
        )

    def test_overlapping_renewals_chain_back(self):
        from app.services.qualification_service import QualificationService

        spans = [
            (date(2026, 6, 1), date(2027, 6, 1)),
            (date(2024, 8, 1), date(2025, 8, 1)),
            (date(2025, 7, 1), date(2026, 7, 1)),
        ]
        assert QualificationService._covered_from(spans, date(2027, 6, 1)) == date(
            2024, 8, 1
        )

    def test_a_completion_that_never_lapses_anchors_the_run(self):
        from app.services.qualification_service import QualificationService

        spans = [(date(2026, 6, 1), date(2027, 6, 1)), (date(2025, 3, 1), None)]
        assert QualificationService._covered_from(spans, None) == date(2025, 3, 1)

    def test_nothing_dated_has_no_start(self):
        from app.services.qualification_service import QualificationService

        assert QualificationService._covered_from([(None, None)], None) is None
