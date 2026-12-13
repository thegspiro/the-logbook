"""
An officer withdrawing a qualification that completed training earned.

Owner decision, 2026-12-12. Removing such a card used to delete it, and the
next save of any of the member's records on the course handed it back. The
card now stays, withdrawn: no reader counts it, training keeps its dates
current, and only an officer brings it back -- restoring it, or entering it
by hand. A later completion does not.
"""

from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import member_qualifications as endpoints
from app.models.training import TrainingStatus
from app.services.qualification_service import (
    QualificationService,
    QualificationSourceChanged,
)
from app.services.shift_eligibility_service import ShiftEligibilityService
from tests.test_course_grants_qualification import TestGrantsFollowCorrections

pytestmark = pytest.mark.integration

_fixture = TestGrantsFollowCorrections._fixture
_record = TestGrantsFollowCorrections._record
ON = date(2026, 3, 1)


async def _trained(db, *, expiry=date(2028, 1, 5)):
    """A member whose completed course earned them Paramedic."""
    org_id, user_id, course = await _fixture(None, db)
    record = _record(
        org_id, user_id, course, status=TrainingStatus.COMPLETED, expiry=expiry
    )
    db.add(record)
    await db.flush()
    service = QualificationService(db)
    await service.sync_from_training_record(record)
    return service, org_id, user_id, course, record


async def _card(service, org_id, user_id):
    (card,) = await service.list_for_member(user_id, org_id)
    await service.db.refresh(card)
    return card


def _officer(org_id, user_id="officer-1"):
    return SimpleNamespace(
        id=user_id,
        organization_id=org_id,
        username="officer",
        permissions=[],
        rank=None,
        positions=[SimpleNamespace(permissions=["members.manage"])],
    )


class TestAWithdrawnCardCountsForNothing:
    async def test_it_stays_on_record_and_no_reader_counts_it(self, db_session):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        assert await service.get_member_codes(user_id, org_id, ON) == ["paramedic"]

        assert await service.revoke(
            user_id, org_id, "paramedic", withdrawn_by="officer-1", reason=" Lapsed "
        )

        card = await _card(service, org_id, user_id)
        assert card.withdrawn_at is not None
        assert (card.withdrawn_by, card.withdrawn_reason) == ("officer-1", "Lapsed")
        assert await service.get_member_codes(user_id, org_id, ON) == []
        assert await service.get_member_code_windows(user_id, org_id) == []
        assert service.windows_of(card) == []
        assert user_id not in await service.get_current_by_member(org_id, ON)
        seats = await ShiftEligibilityService(db_session)._get_qualification_positions(
            user_id, org_id, ON
        )
        assert not seats

    async def test_saving_the_record_again_does_not_bring_it_back(self, db_session):
        """The bug this replaces: any later save of the record re-granted."""
        service, org_id, user_id, _course, record = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")

        record.hours_completed = 44.0
        await db_session.flush()
        await service.sync_from_training_record(record)

        card = await _card(service, org_id, user_id)
        assert card.withdrawn_at is not None
        assert await service.get_member_codes(user_id, org_id, ON) == []

    async def test_a_later_completion_does_not_bring_it_back(self, db_session):
        service, org_id, user_id, course, _first = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")

        renewal = _record(
            org_id,
            user_id,
            course,
            status=TrainingStatus.COMPLETED,
            expiry=date(2030, 1, 5),
        )
        db_session.add(renewal)
        await db_session.flush()
        await service.sync_from_training_record(renewal)

        card = await _card(service, org_id, user_id)
        assert card.withdrawn_at is not None
        # Training goes on keeping the dates, for the day it is restored.
        assert card.expires_on == date(2030, 1, 5)
        assert await service.get_member_codes(user_id, org_id, ON) == []

    async def test_it_outlasts_the_records_behind_it(self, db_session):
        """Deleted with its last record, the next completion would grant the
        qualification afresh, unasked."""
        service, org_id, user_id, course, record = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")

        record.status = TrainingStatus.CANCELLED
        await db_session.flush()
        await service.sync_from_training_record(record)
        assert (await _card(service, org_id, user_id)).withdrawn_at is not None

        again = _record(org_id, user_id, course, status=TrainingStatus.COMPLETED)
        db_session.add(again)
        await db_session.flush()
        await service.sync_from_training_record(again)

        assert (await _card(service, org_id, user_id)).withdrawn_at is not None
        assert await service.get_member_codes(user_id, org_id, ON) == []

    async def test_withdrawing_twice_is_refused(self, db_session):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")
        with pytest.raises(QualificationSourceChanged):
            await service.revoke(user_id, org_id, "paramedic")

    async def test_an_officers_own_entry_is_still_deleted(self, db_session):
        org_id, user_id, _course = await _fixture(None, db_session)
        service = QualificationService(db_session)
        await service.grant_manual(user_id, org_id, "paramedic")

        assert await service.revoke(user_id, org_id, "paramedic")

        assert await service.list_for_member(user_id, org_id) == []


class TestOnlyAnOfficerBringsItBack:
    async def test_restoring_counts_it_again_on_what_training_supports(
        self, db_session
    ):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic", reason="Lapsed")

        card = await service.restore(user_id, org_id, "paramedic")

        assert card is not None
        assert (card.withdrawn_at, card.withdrawn_by, card.withdrawn_reason) == (
            None,
            None,
            None,
        )
        assert service.is_record_sourced(card)
        assert card.expires_on == date(2028, 1, 5)
        assert await service.get_member_codes(user_id, org_id, ON) == ["paramedic"]

    async def test_restoring_with_nothing_behind_it_removes_the_card(self, db_session):
        service, org_id, user_id, _course, record = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")
        record.status = TrainingStatus.CANCELLED
        await db_session.flush()
        await service.sync_from_training_record(record)

        assert await service.restore(user_id, org_id, "paramedic") is None

        assert await service.list_for_member(user_id, org_id) == []

    async def test_restoring_a_card_that_counts_changes_nothing(self, db_session):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)

        card = await service.restore(user_id, org_id, "paramedic")

        assert card is not None
        assert card.withdrawn_at is None
        assert await service.get_member_codes(user_id, org_id, ON) == ["paramedic"]

    async def test_entering_it_by_hand_brings_it_back_as_the_officers(self, db_session):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")

        card = await service.grant_manual(
            user_id,
            org_id,
            "paramedic",
            granted_on=date(2025, 6, 1),
            expires_on=date(2026, 6, 1),
            notes="Checked the state registry",
        )

        await db_session.refresh(card)
        assert card.withdrawn_at is None
        assert not service.is_record_sourced(card)
        assert (card.training_supported, card.training_expires_on) == (
            True,
            date(2028, 1, 5),
        )
        assert await service.get_member_codes(user_id, org_id, ON) == ["paramedic"]

    async def test_entering_it_by_hand_after_the_records_went_keeps_no_training_dates(
        self, db_session
    ):
        service, org_id, user_id, _course, record = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")
        record.status = TrainingStatus.CANCELLED
        await db_session.flush()
        await service.sync_from_training_record(record)

        card = await service.grant_manual(
            user_id, org_id, "paramedic", expires_on=date(2026, 6, 1)
        )

        await db_session.refresh(card)
        assert (
            card.training_supported,
            card.training_granted_on,
            card.training_expires_on,
        ) == (False, None, None)
        assert await service.get_member_codes(user_id, org_id, date(2027, 1, 1)) == []


class TestThroughTheProfile:
    async def test_withdrawing_shows_who_when_and_why(
        self, db_session, setup_org_and_admin
    ):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        _admin_org, admin_id = setup_org_and_admin
        # The officer is looked up by name within the member's department.
        from sqlalchemy import text

        await db_session.execute(
            text("UPDATE users SET organization_id = :o WHERE id = :i"),
            {"o": org_id, "i": admin_id},
        )
        officer = _officer(org_id, admin_id)

        rows = await endpoints.delete_member_qualification(
            user_id=user_id,
            code="paramedic",
            source="training_record",
            payload=endpoints.MemberQualificationRemoval(
                reason="  Licence suspended by the state  "
            ),
            db=db_session,
            current_user=officer,
        )

        (row,) = rows
        assert row.withdrawn is True
        assert row.in_force is False
        assert row.withdrawn_at is not None
        # Found in review: the column reads back without an offset, and the
        # profile then showed the date in the browser's zone as if it were
        # local time -- a day out for a withdrawal just after midnight UTC.
        db_session.expire_all()
        (read_back,) = await endpoints.list_member_qualifications(
            user_id=user_id, db=db_session, current_user=officer
        )
        assert read_back.withdrawn_at.utcoffset() == timedelta(0)
        assert row.withdrawn_reason == "Licence suspended by the state"
        assert row.withdrawn_by_name
        assert row.source == "training_record"

        with pytest.raises(HTTPException) as refused:
            await endpoints.delete_member_qualification(
                user_id=user_id,
                code="paramedic",
                source="training_record",
                db=db_session,
                current_user=officer,
            )
        assert refused.value.status_code == 409

    async def test_restoring_through_the_profile(self, db_session):
        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        officer = _officer(org_id)
        await endpoints.delete_member_qualification(
            user_id=user_id,
            code="paramedic",
            source="training_record",
            db=db_session,
            current_user=officer,
        )

        rows = await endpoints.restore_member_qualification(
            user_id=user_id, code="paramedic", db=db_session, current_user=officer
        )

        (row,) = rows
        assert (row.withdrawn, row.in_force, row.withdrawn_reason) == (
            False,
            True,
            None,
        )

    async def test_restoring_one_the_member_never_had_is_not_found(self, db_session):
        _service, org_id, user_id, _course, _record_ = await _trained(db_session)
        with pytest.raises(HTTPException) as missing:
            await endpoints.restore_member_qualification(
                user_id=user_id,
                code="emt",
                db=db_session,
                current_user=_officer(org_id),
            )
        assert missing.value.status_code == 404

    async def test_a_training_manager_cannot_restore_a_built_in_one(self, db_session):
        _service, org_id, user_id, _course, _record_ = await _trained(db_session)
        trainer = _officer(org_id)
        trainer.positions = [SimpleNamespace(permissions=["training.manage"])]
        with pytest.raises(HTTPException) as refused:
            await endpoints.restore_member_qualification(
                user_id=user_id, code="paramedic", db=db_session, current_user=trainer
            )
        assert refused.value.status_code == 403


class TestABulkUpdateDoesNotUndoIt:
    """Found in review: the CSV import writes through ``grant_manual``, which
    brings a withdrawn card back. Its preview said only "Replace dates"."""

    CSV = "email,qualification,expires\n{email},paramedic,2030-01-01\n"

    async def _email(self, db, user_id):
        from sqlalchemy import text

        found = await db.execute(
            text("SELECT email FROM users WHERE id = :i"), {"i": user_id}
        )
        return found.scalar_one()

    async def test_the_row_is_refused_in_the_preview_and_on_commit(self, db_session):
        from app.services.qualification_import_service import (
            QualificationImportService,
        )

        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")
        csv = self.CSV.format(email=await self._email(db_session, user_id))

        for dry_run in (True, False):
            result = await QualificationImportService(db_session).import_csv(
                csv, org_id, dry_run=dry_run
            )
            assert result.rows == []
            assert ["withdrawn" in e.message for e in result.errors] == [True]

        assert (await _card(service, org_id, user_id)).withdrawn_at is not None
        assert await service.get_member_codes(user_id, org_id, ON) == []

    async def test_one_withdrawn_after_the_check_is_refused_at_the_write(
        self, db_session
    ):
        from app.services.qualification_service import QualificationWithdrawn

        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")

        with pytest.raises(QualificationWithdrawn):
            await service.grant_manual(
                user_id, org_id, "paramedic", restore_withdrawn=False
            )

        assert (await _card(service, org_id, user_id)).withdrawn_at is not None

    async def test_a_withdrawal_the_snapshot_missed_comes_back_on_the_officers_dates(
        self, db_session, monkeypatch
    ):
        """The records cannot be locked once the card is, so training's dates
        are dropped rather than trusted; the next record save restores them."""
        service, org_id, user_id, _course, record = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")

        async def _not_yet(_card_id, _organization_id):
            return False

        monkeypatch.setattr(service, "_reads_withdrawn", _not_yet)
        card = await service.grant_manual(
            user_id, org_id, "paramedic", expires_on=date(2026, 6, 1)
        )

        await db_session.refresh(card)
        assert card.withdrawn_at is None
        assert not service.is_record_sourced(card)
        assert card.training_supported is False

        await service.sync_from_training_record(record)
        await db_session.refresh(card)
        assert (card.training_supported, card.training_expires_on) == (
            True,
            date(2028, 1, 5),
        )

    async def test_the_import_writes_only_what_the_preview_showed(self, db_session):
        """Found in review. The confirmation sends the whole file again, so a
        row the preview refused -- here, for a withdrawn card restored in the
        meantime -- was written without ever having been shown."""
        from app.services.qualification_import_service import (
            ImportPreviewChanged,
            QualificationImportService,
        )

        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")
        csv = self.CSV.format(email=await self._email(db_session, user_id))
        importer = QualificationImportService(db_session)
        preview = await importer.import_csv(csv, org_id, dry_run=True)
        assert preview.rows == []

        await service.restore(user_id, org_id, "paramedic")
        with pytest.raises(ImportPreviewChanged):
            await importer.import_csv(
                csv, org_id, dry_run=False, preview_token=preview.preview_token
            )

        card = await _card(service, org_id, user_id)
        assert service.is_record_sourced(card)
        assert card.expires_on == date(2028, 1, 5)

    async def test_an_unchanged_preview_imports(self, db_session):
        from app.services.qualification_import_service import (
            QualificationImportService,
        )

        org_id, user_id, _course = await _fixture(None, db_session)
        csv = self.CSV.format(email=await self._email(db_session, user_id))
        importer = QualificationImportService(db_session)
        preview = await importer.import_csv(csv, org_id, dry_run=True)

        result = await importer.import_csv(
            csv, org_id, dry_run=False, preview_token=preview.preview_token
        )

        assert result.imported == 1
        assert result.preview_token == preview.preview_token

    async def test_an_add_does_not_overwrite_a_card_saved_meanwhile(
        self, db_session, monkeypatch
    ):
        """Found in review. The preview said "Add"; an officer saved the card
        while the import was writing, after everything the import had read.
        The insert met that card and the import replaced its dates and notes
        with the file's, reporting an addition."""
        from app.services.qualification_import_service import (
            ImportPreviewChanged,
            QualificationImportService,
        )

        org_id, user_id, _course = await _fixture(None, db_session)
        csv = self.CSV.format(email=await self._email(db_session, user_id))
        importer = QualificationImportService(db_session)
        preview = await importer.import_csv(csv, org_id, dry_run=True)
        assert [row.action for row in preview.rows] == ["create"]

        service = QualificationService(db_session)
        await service.grant_manual(
            user_id, org_id, "paramedic", expires_on=date(2027, 6, 1), notes="P-4471"
        )

        async def _nothing_held(_organization_id):
            return set(), set()

        async def _not_in_the_snapshot(*_args):
            return None

        monkeypatch.setattr(importer, "_held_pairs", _nothing_held)
        monkeypatch.setattr(QualificationService, "_card_id", _not_in_the_snapshot)
        with pytest.raises(ImportPreviewChanged):
            await importer.import_csv(
                csv, org_id, dry_run=False, preview_token=preview.preview_token
            )
        monkeypatch.undo()

        card = await _card(service, org_id, user_id)
        assert (card.expires_on, card.notes) == (date(2027, 6, 1), "P-4471")

    async def test_a_replace_does_not_add_a_card_removed_meanwhile(
        self, db_session, monkeypatch
    ):
        from app.services.qualification_import_service import (
            ImportPreviewChanged,
            QualificationImportService,
        )

        org_id, user_id, _course = await _fixture(None, db_session)
        service = QualificationService(db_session)
        await service.grant_manual(user_id, org_id, "paramedic", notes="P-4471")
        csv = self.CSV.format(email=await self._email(db_session, user_id))
        importer = QualificationImportService(db_session)
        preview = await importer.import_csv(csv, org_id, dry_run=True)
        assert [row.action for row in preview.rows] == ["update"]

        await service.revoke(user_id, org_id, "paramedic")

        async def _still_held(_organization_id):
            return {(user_id, "paramedic")}, set()

        monkeypatch.setattr(importer, "_held_pairs", _still_held)
        with pytest.raises(ImportPreviewChanged):
            await importer.import_csv(
                csv, org_id, dry_run=False, preview_token=preview.preview_token
            )

        assert await service.list_for_member(user_id, org_id) == []

    async def test_an_import_without_a_preview_still_writes_either_way(
        self, db_session
    ):
        from app.services.qualification_import_service import (
            QualificationImportService,
        )

        org_id, user_id, _course = await _fixture(None, db_session)
        csv = self.CSV.format(email=await self._email(db_session, user_id))
        importer = QualificationImportService(db_session)

        assert (await importer.import_csv(csv, org_id, dry_run=False)).imported == 1
        assert (await importer.import_csv(csv, org_id, dry_run=False)).imported == 1

    async def test_a_stale_preview_is_a_conflict_through_the_endpoint(
        self, db_session, monkeypatch
    ):
        """Found in review: the refusal reached the officer as a server
        error, because the shared handler turned it into one before the
        endpoint's own conflict handler saw it."""
        from io import BytesIO

        from fastapi import UploadFile

        from app.services.qualification_import_service import (
            QualificationImportService,
        )

        service, org_id, user_id, _course, _record_ = await _trained(db_session)
        await service.revoke(user_id, org_id, "paramedic")
        csv = self.CSV.format(email=await self._email(db_session, user_id))
        preview = await QualificationImportService(db_session).import_csv(
            csv, org_id, dry_run=True
        )
        await service.restore(user_id, org_id, "paramedic")

        async def _clean(*_args, **_kwargs):
            return None

        monkeypatch.setattr(endpoints, "reject_if_malicious", _clean)
        with pytest.raises(HTTPException) as refused:
            await endpoints.import_member_qualifications(
                file=UploadFile(BytesIO(csv.encode()), filename="cards.csv"),
                dry_run=False,
                preview_token=preview.preview_token,
                db=db_session,
                current_user=_officer(org_id),
            )

        assert refused.value.status_code == 409
        card = await _card(service, org_id, user_id)
        assert service.is_record_sourced(card)
        assert card.expires_on == date(2028, 1, 5)
