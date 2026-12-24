"""An import cannot be set up to write the same record twice, or not at all.

* Once rows are imported, a change that would give them new ledger ids is
  refused: the ledger would stop recognising them and the next commit would
  write every one again.
* Two rows the ledger cannot tell apart are named before the commit. The
  commit used to fail on its unique key with advice to reload and try again,
  which could never work.
* The undo preview dates a kept record by the department's day.
"""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select, update

from app.models.admin_hours import AdminHoursEntry
from app.models.user import User
from app.services.historical_import_service import (
    HistoricalImportLocked,
    HistoricalImportNotReady,
    HistoricalImportService,
)
from app.services.historical_import_undo import HistoricalImportUndoService
from tests.test_historical_import import (
    ADMIN_HEADER,
    TRAINING_HEADER,
    _admin_world,
    _training_world,
)
from tests.test_historical_import_undo import _admin_committed, _undo

pytestmark = pytest.mark.integration


async def _entries(db, org):
    return (
        await db.execute(
            select(func.count(AdminHoursEntry.id)).where(
                AdminHoursEntry.organization_id == org
            )
        )
    ).scalar_one()


class TestImportedRowsKeepTheirIds:
    @pytest.mark.parametrize(
        "change",
        [
            {"source_system": "Another system"},
            # Without the id column each row is known by a digest of its cells.
            {
                "column_mapping": {
                    "membership_number": "VID",
                    "date": "Date",
                    "start_time": "Start",
                    "end_time": "End",
                    "source_id": None,
                }
            },
        ],
        ids=["source system", "row id column"],
    )
    async def test_a_change_that_would_import_them_again_is_refused(
        self, db_session, change
    ):
        service, org, admin, record = await _admin_committed(db_session)
        record_id = record.id
        with pytest.raises(HistoricalImportLocked, match="import them a second time"):
            await service.update_settings(await service.get(org, record_id), **change)
        # As the request's session does when the refusal is returned.
        await db_session.rollback()

        with pytest.raises(HistoricalImportNotReady, match="already been imported"):
            await service.commit_admin(org, record_id, admin)
        assert await _entries(db_session, org) == 4

    async def test_giving_an_imported_row_a_second_hours_column_is_refused(
        self, db_session
    ):
        # A row with hours in two columns is two records, each with its own id,
        # so the one already imported would come back under a new one.
        org, admin, categories, _ = await _admin_world(db_session)
        service = HistoricalImportService(db_session)
        record = await service.create(
            org,
            admin,
            "two.csv",
            "\n".join(
                [
                    ADMIN_HEADER,
                    "101,2015-11-09,2000,2045,0.75,1.0,7001,Bus meeting,0,0",
                ]
            ),
            "Other DB",
            None,
        )
        await service.update_settings(record, hour_columns={"Admin": "admin"})
        await service.update_admin_settings(
            await service.get(org, record.id),
            {"default_categories": {"Admin": categories["Administrative Work"]}},
        )
        await service.commit_admin(org, record.id, admin)

        with pytest.raises(HistoricalImportLocked, match="import them a second time"):
            await service.update_settings(
                await service.get(org, record.id),
                hour_columns={"Admin": "admin", "PubEd": "admin"},
            )

    async def test_it_is_allowed_again_once_the_step_is_undone(self, db_session):
        service, org, admin, record = await _admin_committed(db_session)
        await _undo(db_session, service, org, record.id, "admin", admin)

        await service.update_settings(
            await service.get(org, record.id), source_system="Another system"
        )
        assert (await service.get(org, record.id)).source_system == "Another system"

    async def test_other_changes_are_still_allowed(self, db_session):
        service, org, _, record = await _admin_committed(db_session)
        await service.update_settings(
            await service.get(org, record.id),
            hour_columns={"Admin": "admin", "PubEd": "training"},
        )

    async def test_it_is_allowed_before_anything_is_imported(self, db_session):
        org, _, _, record = await _admin_world(db_session)
        service = HistoricalImportService(db_session)
        await service.update_settings(
            await service.get(org, record.id), source_system="Another system"
        )


class TestRowsThatCannotBeToldApart:
    async def test_identical_admin_rows_are_named(self, db_session):
        org, admin, categories, _ = await _admin_world(db_session)
        service = HistoricalImportService(db_session)
        row = "101,2015-11-09,2000,2045,0.75,,7001,Bus meeting,0,0"
        record = await service.create(
            org, admin, "a.csv", "\n".join([ADMIN_HEADER, row, row]), "Other DB", None
        )
        await service.update_admin_settings(
            record,
            {"default_categories": {"Admin": categories["Administrative Work"]}},
        )
        preview = await service.admin_preview(await service.get(org, record.id))
        assert preview["can_commit"] is False
        assert preview["problems"] == [
            "Line 3 has the same row id as line 2, so only one of them could be "
            "imported. Give each its own id, or remove one, and upload the file "
            "again."
        ]
        with pytest.raises(HistoricalImportNotReady, match="Line 3 has the same"):
            await service.commit_admin(org, record.id, admin)

    async def test_identical_training_rows_are_named(self, db_session):
        org, admin, _, _, _ = await _training_world(db_session)
        service = HistoricalImportService(db_session)
        row = "101,2016-02-01,1900,2100,2.0,,Ladders,Pat,0"
        header = TRAINING_HEADER.replace("UniqueID", "Remarks")
        record = await service.create(
            org, admin, "t.csv", "\n".join([header, row, row]), "Other DB", None
        )
        preview = await service.training_preview(await service.get(org, record.id))
        assert preview["can_commit"] is False
        assert preview["problems"] == [
            "Line 3 is the same as line 2 in every column, so only one of them "
            "could be imported. Make them differ, or remove one, and upload the "
            "file again."
        ]


async def test_the_undo_preview_dates_an_entry_by_the_departments_day(db_session):
    service, org, _, record = await _admin_committed(db_session)
    alice = (
        await db_session.execute(
            select(User.id).where(
                User.organization_id == org, User.membership_number == "101"
            )
        )
    ).scalar_one()
    # 20:00 to 20:45 on 9 November in New York is already the 10th in UTC.
    await db_session.execute(
        update(AdminHoursEntry)
        .where(
            AdminHoursEntry.organization_id == org,
            AdminHoursEntry.user_id == alice,
            AdminHoursEntry.duration_minutes == 45,
        )
        .values(updated_at=datetime.now(timezone.utc) + timedelta(hours=1))
    )
    await db_session.commit()
    preview = await HistoricalImportUndoService(db_session).preview(
        await service.get(org, record.id)
    )
    assert [k["label"] for k in preview["steps"]["admin"]["kept"]] == [
        "2015-11-09: 0.75 h"
    ]
