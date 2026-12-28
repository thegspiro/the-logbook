"""The Historian saves an edit just before Undo drop reaches the record.

The undo request has already read something, so its REPEATABLE READ snapshot is
open. Locking the record does not move that snapshot: unless the record, its
periods and its tags are read by locking reads, the undo decides on what was
there before the edit, deletes a record somebody has just worked on, or writes
old periods back over new ones.

REAL, independently committing sessions: the ``db_session`` fixture never
commits, so it cannot show one transaction what another has saved. Everything
created is removed explicitly.
"""

import asyncio
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, text

from app.api.v1.endpoints.history import replace_service_periods
from app.core.database import database_manager
from app.models.history import (
    DatePrecision,
    HistoricalMember,
    HistoryMedia,
    HistoryMediaTag,
    MediaKind,
)
from app.models.member_position_term import MemberPositionTerm
from app.models.user import MemberServicePeriod, User
from app.schemas.history import ServicePeriodsReplace
from app.services.history_member_sync import HistoryMemberSync
from app.services.history_merge_service import HistoryMergeService
from app.services.history_service import HistoryService
from tests.test_history_member_sync import _held, _modules, _spans
from tests.test_history_module import _org, _position, _user

pytestmark = pytest.mark.integration

HIRED = date(2015, 4, 1)


@pytest.fixture
async def dropped(_initialize_database):
    """A member whose drop started a draft, committed; removed afterwards."""
    setup = database_manager.session_factory()
    try:
        org_id = await _org(setup)
        await _modules(setup, org_id, history=True)
        historian = await _user(setup, org_id, "Hana")
        member = await _user(setup, org_id, "Sam")
        member.hire_date = HIRED
        setup.add(
            MemberServicePeriod(
                organization_id=org_id,
                user_id=member.id,
                start_date=HIRED,
                end_date=date.today() - timedelta(days=1),
            )
        )
        await setup.flush()
        person_id = await HistoryMemberSync(setup).member_left(member, historian.id)
        await setup.commit()
        ids = {
            "org": org_id,
            "historian": str(historian.id),
            "member": str(member.id),
            "person": person_id,
        }
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        cleanup = database_manager.session_factory()
        try:
            for statement in (
                "DELETE FROM history_media WHERE organization_id = :org",
                "DELETE FROM history_revisions WHERE organization_id = :org",
                "DELETE FROM historical_members WHERE organization_id = :org",
                "DELETE FROM history_titles WHERE organization_id = :org",
                "DELETE FROM member_position_terms WHERE organization_id = :org",
                "DELETE FROM member_service_periods WHERE organization_id = :org",
                "DELETE FROM users WHERE organization_id = :org",
                "DELETE FROM organizations WHERE id = :org",
            ):
                await cleanup.execute(text(statement), {"org": ids["org"]})
            await cleanup.commit()
        finally:
            await cleanup.close()


async def _undo_after(ids: dict, historian_edit) -> HistoricalMember | None:
    """Open the undo's snapshot, commit the Historian's edit, then undo."""
    undo = database_manager.session_factory()
    try:
        member = await undo.scalar(select(User).where(User.id == ids["member"]))
        # As the request does: the record is read before anything is locked.
        await HistoryService(undo).get_person(ids["org"], ids["person"])
        editor = database_manager.session_factory()
        try:
            await historian_edit(editor)
            await editor.commit()
        finally:
            await editor.close()
        await HistoryMemberSync(undo).drop_undone(member, ids["historian"])
        await undo.commit()
    finally:
        await undo.close()
    reader = database_manager.session_factory()
    try:
        return await HistoryService(reader).get_person(ids["org"], ids["person"])
    finally:
        await reader.close()


async def test_a_biography_saved_first_is_not_deleted(dropped):
    async def edit(db):
        service = HistoryService(db)
        await service.update_person(
            await service.get_person(dropped["org"], dropped["person"]),
            {"biography": "Drove the first aerial."},
            edit_kind="minor",
            edit_note=None,
            actor_id=dropped["historian"],
        )

    person = await _undo_after(dropped, edit)
    assert person is not None
    assert person.biography == "Drove the first aerial."
    assert _spans(person) == [(HIRED, None, True)]
    # Started at 1, periods 2, the biography 3, the undo 4: none reused.
    assert person.revision_number == 4


async def test_periods_saved_first_are_not_written_over(dropped):
    async def edit(db):
        service = HistoryService(db)
        person = await service.get_person(dropped["org"], dropped["person"])
        await service.replace_periods(
            person,
            [
                {
                    "start_date": date(1999, 1, 1),
                    "end_date": date(2004, 1, 1),
                    "notes": "First time around",
                },
                {
                    "start_date": HIRED,
                    "start_precision": DatePrecision.DAY,
                    "end_date": date.today() - timedelta(days=1),
                    "end_precision": DatePrecision.DAY,
                },
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=dropped["historian"],
        )

    person = await _undo_after(dropped, edit)
    assert person is not None
    assert _spans(person) == [
        (date(1999, 1, 1), date(2004, 1, 1), False),
        (HIRED, None, True),
    ]
    assert person.service_periods[0].notes == "First time around"


async def test_a_photo_tag_saved_first_keeps_the_record(dropped):
    async def edit(db):
        photo = HistoryMedia(
            organization_id=dropped["org"],
            kind=MediaKind.PHOTO,
            title="Muster",
            original_filename="muster.jpg",
        )
        db.add(photo)
        await db.flush()
        db.add(HistoryMediaTag(media_id=photo.id, member_id=dropped["person"]))

    assert await _undo_after(dropped, edit) is not None


async def test_a_link_being_edited_does_not_make_the_undo_wait(dropped):
    """An editor replaces a link by deleting it and adding it again, and the
    insert needs the person's row. An undo that held that row and waited for
    the link would deadlock with it."""
    setup = database_manager.session_factory()
    try:
        photo = HistoryMedia(
            organization_id=dropped["org"],
            kind=MediaKind.PHOTO,
            title="Muster",
            original_filename="muster.jpg",
        )
        setup.add(photo)
        await setup.flush()
        setup.add(HistoryMediaTag(media_id=photo.id, member_id=dropped["person"]))
        await setup.commit()
    finally:
        await setup.close()

    editor = database_manager.session_factory()
    undo = database_manager.session_factory()
    try:
        await editor.execute(
            delete(HistoryMediaTag).where(
                HistoryMediaTag.member_id == dropped["person"]
            )
        )
        member = await undo.scalar(select(User).where(User.id == dropped["member"]))
        await asyncio.wait_for(
            HistoryMemberSync(undo).drop_undone(member, dropped["historian"]), 5
        )
        await undo.commit()
    finally:
        await editor.rollback()
        await editor.close()
        await undo.close()
    reader = database_manager.session_factory()
    try:
        person = await HistoryService(reader).get_person(
            dropped["org"], dropped["person"]
        )
    finally:
        await reader.close()
    assert person is not None


async def test_two_records_can_add_the_same_office_at_once(dropped):
    """Each locks its own member, so nothing else keeps them apart: the second
    must take the title the first added, not fail on its unique name."""
    setup = database_manager.session_factory()
    try:
        other = await _user(setup, dropped["org"], "Alex")
        other.hire_date = HIRED
        for member_id in (dropped["member"], str(other.id)):
            member = await setup.get(User, member_id)
            await _held(
                setup, dropped["org"], member, "Fire Buff", date(2016, 1, 1), None
            )
        await setup.execute(
            delete(HistoricalMember).where(HistoricalMember.id == dropped["person"])
        )
        await setup.commit()
        other_id = str(other.id)
    finally:
        await setup.close()

    first, second = (database_manager.session_factory() for _ in range(2))
    try:
        # Both snapshots open before either title exists.
        for db in (first, second):
            assert (
                await HistoryService(db)._title_by_key(dropped["org"], "fire buff")
                is None
            )
        await HistoryMemberSync(first).start_record(
            dropped["org"], dropped["member"], dropped["historian"]
        )
        waiting = asyncio.create_task(
            HistoryMemberSync(second).start_record(
                dropped["org"], other_id, dropped["historian"]
            )
        )
        await asyncio.sleep(0.5)
        await first.commit()
        person = await waiting
        await second.commit()
        held = [t.title.name for p in person.service_periods for t in p.titles]
        assert "Fire Buff" in held
    finally:
        await first.close()
        await second.close()


@pytest.mark.parametrize("change", ["removed", "corrected"])
async def test_an_office_changed_before_the_record_starts_is_read_as_it_is_now(
    dropped, change
):
    """The request's snapshot opens before an officer's change is saved. Read
    from it, a removed term fails the copy's foreign key and a corrected one
    is copied with its old dates."""
    setup = database_manager.session_factory()
    try:
        member = await setup.get(User, dropped["member"])
        await _held(
            setup,
            dropped["org"],
            member,
            "Treasurer",
            date(2016, 1, 1),
            date(2017, 1, 1),
        )
        await setup.execute(
            delete(HistoricalMember).where(HistoricalMember.id == dropped["person"])
        )
        await setup.commit()
    finally:
        await setup.close()

    starting = database_manager.session_factory()
    try:
        await starting.scalar(select(User).where(User.id == dropped["historian"]))
        editor = database_manager.session_factory()
        try:
            term = await editor.scalar(
                select(MemberPositionTerm).where(
                    MemberPositionTerm.user_id == dropped["member"]
                )
            )
            assert term is not None
            if change == "removed":
                await editor.delete(term)
            else:
                term.ended_at = datetime(2018, 6, 1, 12, tzinfo=timezone.utc)
            await editor.commit()
        finally:
            await editor.close()
        person = await HistoryMemberSync(starting).start_record(
            dropped["org"], dropped["member"], dropped["historian"]
        )
        await starting.commit()
        ends = [t.held_to_date for p in person.service_periods for t in p.titles]
        assert ends == ([] if change == "removed" else [date(2018, 6, 1)])
    finally:
        await starting.close()


async def _record_with_a_copied_office(ids: dict) -> str:
    """A record started afresh, with the Secretary office copied to it."""
    setup = database_manager.session_factory()
    try:
        member = await setup.scalar(select(User).where(User.id == ids["member"]))
        await _held(
            setup,
            ids["org"],
            member,
            "Secretary",
            date(2016, 1, 1),
            date(2017, 1, 1),
        )
        await setup.execute(
            delete(HistoricalMember).where(HistoricalMember.id == ids["person"])
        )
        person = await HistoryMemberSync(setup).start_record(
            ids["org"], ids["member"], ids["historian"]
        )
        person_id = person.id
        await setup.commit()
        return person_id
    finally:
        await setup.close()


def _as_the_editor_sends(person: HistoricalMember) -> list[dict]:
    return [
        {
            "start_date": p.start_date,
            "start_precision": p.start_precision,
            "is_ongoing": True,
            "notes": "Checked against the minutes",
            "titles": [
                {
                    "title_id": t.title_id,
                    "held_from_date": t.held_from_date,
                    "held_from_precision": t.held_from_precision,
                    "held_to_date": t.held_to_date,
                    "held_to_precision": t.held_to_precision,
                }
                for t in p.titles
            ],
        }
        for p in person.service_periods
    ]


async def test_an_edit_outlives_the_office_a_title_was_copied_from(dropped):
    """The office is removed after the Historian's request read the record."""
    person_id = await _record_with_a_copied_office(dropped)

    historian = database_manager.session_factory()
    try:
        service = HistoryService(historian)
        person = await service.get_person(dropped["org"], person_id)
        copied = [t for p in person.service_periods for t in p.titles]
        assert [t.title.name for t in copied if t.position_term_id] == ["Secretary"]
        periods = _as_the_editor_sends(person)
        officer = database_manager.session_factory()
        try:
            await officer.execute(
                delete(MemberPositionTerm).where(
                    MemberPositionTerm.user_id == dropped["member"]
                )
            )
            await officer.commit()
        finally:
            await officer.close()

        saved = await service.replace_periods(
            person,
            periods,
            edit_kind="minor",
            edit_note=None,
            actor_id=dropped["historian"],
        )
        await historian.commit()
        assert [p.notes for p in saved.service_periods] == [
            "Checked against the minutes" for _ in periods
        ]
        titles = [t for p in saved.service_periods for t in p.titles]
        assert [(t.title.name, t.position_term_id) for t in titles] == [
            ("Secretary", None)
        ]
    finally:
        await historian.close()


async def test_an_edit_and_a_departure_at_once_both_save(dropped):
    """The two lock the record's periods and the offices in differing orders."""
    person_id = await _record_with_a_copied_office(dropped)
    leaving = database_manager.session_factory()
    historian = database_manager.session_factory()

    async def edit():
        service = HistoryService(historian)
        person = await service.get_person_to_edit_periods(dropped["org"], person_id)
        await service.replace_periods(
            person,
            _as_the_editor_sends(person),
            edit_kind="minor",
            edit_note=None,
            actor_id=dropped["historian"],
        )
        await historian.commit()

    try:
        # As the status change does: the account, then the record.
        member = await leaving.scalar(
            select(User).where(User.id == dropped["member"]).with_for_update()
        )
        sync = HistoryMemberSync(leaving)
        await sync._linked_person(member)
        editing = asyncio.create_task(edit())
        await asyncio.sleep(0.5)
        assert not editing.done()
        await sync.member_left(member, dropped["historian"])
        await leaving.commit()
        await editing
        saved = await HistoryService(leaving).get_person(dropped["org"], person_id)
        assert [t.title.name for p in saved.service_periods for t in p.titles] == [
            "Secretary"
        ]
    finally:
        await leaving.close()
        await historian.close()


async def test_a_form_opened_before_another_change_cannot_undo_it(dropped):
    """The form replaces the whole list, so an older one would drop it."""
    person_id = await _record_with_a_copied_office(dropped)
    session = database_manager.session_factory()
    try:
        opened = await HistoryService(session).get_person(dropped["org"], person_id)
        form = ServicePeriodsReplace(
            periods=_as_the_editor_sends(opened),
            expected_revision_number=opened.revision_number,
            edit_kind="minor",
        )
        # Somebody else's change is saved while the form is open.
        periods = _as_the_editor_sends(opened)
        periods[-1]["notes"] = "Left for the coast"
        await HistoryService(session).replace_periods(
            opened,
            periods,
            edit_kind="substantial",
            edit_note=None,
            actor_id=dropped["historian"],
        )
        await session.commit()
        position_id = await _position(
            session, dropped["org"], "Historian", ["history.manage"]
        )
        historian = await _user(session, dropped["org"], "Hugo", position_id)

        with pytest.raises(HTTPException) as refused:
            await replace_service_periods(person_id, form, session, historian)
        assert refused.value.status_code == 409
        await session.rollback()
        saved = await HistoryService(session).get_person(dropped["org"], person_id)
        assert saved.service_periods[-1].notes == "Left for the coast"
    finally:
        await session.close()


async def test_a_merge_does_not_copy_an_office_that_was_removed(dropped):
    """The office is removed after the merge's request read the database."""
    copied_id = await _record_with_a_copied_office(dropped)
    merging = database_manager.session_factory()
    try:
        service = HistoryService(merging)
        copied = await service.get_person(dropped["org"], copied_id)
        # The same service without the office, so the merge copies the title
        # and its link across.
        periods = _as_the_editor_sends(copied)
        for period, stored in zip(periods, copied.service_periods, strict=True):
            period.update(
                end_date=stored.end_date,
                end_precision=stored.end_precision,
                is_ongoing=stored.is_ongoing,
                titles=[],
            )
        keep = await service.create_person(
            dropped["org"],
            {"last_name": copied.last_name, "first_name": copied.first_name},
            dropped["historian"],
        )
        await service.replace_periods(
            keep,
            periods,
            edit_kind="minor",
            edit_note=None,
            actor_id=dropped["historian"],
        )
        keep_id = keep.id
        await merging.commit()

        # The request's first read, which fixes what plain reads will show.
        await merging.scalar(select(User.id).where(User.id == dropped["historian"]))
        officer = database_manager.session_factory()
        try:
            await officer.execute(
                delete(MemberPositionTerm).where(
                    MemberPositionTerm.user_id == dropped["member"]
                )
            )
            await officer.commit()
        finally:
            await officer.close()

        merged = await HistoryMergeService(merging).merge(
            dropped["org"], keep_id, copied_id, {}, dropped["historian"]
        )
        await merging.commit()
        titles = [t for p in merged.service_periods for t in p.titles]
        assert [(t.title.name, t.position_term_id) for t in titles] == [
            ("Secretary", None)
        ]
    finally:
        await merging.close()


async def test_edits_of_two_records_that_share_a_title_do_not_wait(dropped):
    """The department's titles are shared, so holding one record's must not
    stop an edit of another."""
    first_id = await _record_with_a_copied_office(dropped)
    holding = database_manager.session_factory()
    editing = database_manager.session_factory()
    try:
        service = HistoryService(editing)
        first = await service.get_person(dropped["org"], first_id)
        periods = _as_the_editor_sends(first)
        second = await service.create_person(
            dropped["org"], {"last_name": "Unrelated"}, dropped["historian"]
        )
        await service.replace_periods(
            second,
            periods,
            edit_kind="minor",
            edit_note=None,
            actor_id=dropped["historian"],
        )
        second_id = second.id
        await editing.commit()

        held = await HistoryService(holding).get_person_to_edit_periods(
            dropped["org"], first_id
        )
        assert [t.title.name for p in held.service_periods for t in p.titles] == [
            "Secretary"
        ]

        async def open_for_editing():
            # Only up to the write: where the new periods go in the index
            # depends on the records' random ids, and may be next to the first.
            person = await service.get_person_to_edit_periods(dropped["org"], second_id)
            title_ids = [t.title_id for p in person.service_periods for t in p.titles]
            return await service._validated_title_ids(dropped["org"], title_ids)

        assert len(await asyncio.wait_for(open_for_editing(), timeout=5)) == 1
    finally:
        await holding.close()
        await editing.close()
