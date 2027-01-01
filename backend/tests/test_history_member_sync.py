"""A member who leaves gets a past-member record, and a return updates it.

Driven through the endpoints an officer's screens call, against the database:
the status change, Undo drop, archive and Reactivate. Pinned beside the
records themselves: nothing is published, nothing says why somebody left, what
the Historian wrote is not overwritten, and only an untouched record is taken
back when a drop is undone.
"""

import json
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import event, func, select, text, update

from app.api.v1.endpoints.history import create_person_from_member
from app.api.v1.endpoints.member_status import (
    ArchiveMemberRequest,
    MemberStatusChangeRequest,
    ReactivateMemberRequest,
    UndoDropRequest,
    archive_member,
    change_member_status,
    reactivate_member,
    undo_member_drop,
)
from app.core.permissions import DEFAULT_POSITIONS
from app.models.history import (
    DatePrecision,
    HistoricalMember,
    HistoryMedia,
    HistoryMediaTag,
    HistoryRevision,
    MediaKind,
    PublicationLevel,
)
from app.models.member_position_term import MemberPositionTerm
from app.models.operational_rank import OperationalRank
from app.models.user import Organization, User, UserStatus
from app.services.history_member_sync import HistoryMemberSync, _period_values
from app.services.history_service import HistoryService
from tests.test_history_module import _org, _position, _user

pytestmark = pytest.mark.integration

HIRED = date(2015, 4, 1)


async def _modules(db, org_id: str, *, history: bool) -> None:
    await db.execute(
        text("UPDATE organizations SET settings = :s WHERE id = :id"),
        {
            "s": json.dumps(
                {"modules": {"history": history, "_user_configured": True}}
            ),
            "id": org_id,
        },
    )


@pytest.fixture
async def dept(db_session):
    """A department with History on, its administrator, the Membership
    Coordinator (the seeded role's own permissions) and one firefighter."""
    org_id = await _org(db_session)
    await _modules(db_session, org_id, history=True)
    admin = await _position(db_session, org_id, "Admin", ["*"], slug="it_manager")
    await _user(db_session, org_id, "Ada", admin)
    coordinator = await _position(
        db_session,
        org_id,
        "Membership Coordinator",
        DEFAULT_POSITIONS["membership_coordinator"]["permissions"],
        slug="membership_coordinator",
    )
    officer = await _user(db_session, org_id, "Mia", coordinator)
    db_session.add(
        OperationalRank(
            organization_id=org_id, rank_code="firefighter", display_name="Firefighter"
        )
    )
    member = await _user(db_session, org_id, "Sam")
    member.hire_date = HIRED
    member.rank = officer.rank = "firefighter"
    member.membership_number = "117"
    await db_session.flush()
    return org_id, officer, member


async def _change(db, officer, member, status: str, **extra):
    return await change_member_status(
        user_id=UUID(member.id),
        request=MemberStatusChangeRequest(
            new_status=status, send_property_return_email=False, **extra
        ),
        background_tasks=BackgroundTasks(),
        db=db,
        current_user=officer,
        _stepup=officer,
    )


async def _undo(db, officer, member):
    return await undo_member_drop(
        user_id=UUID(member.id), request=UndoDropRequest(), db=db, current_user=officer
    )


async def _records(db, org_id: str) -> list[HistoricalMember]:
    ids = await db.scalars(
        select(HistoricalMember.id).where(HistoricalMember.organization_id == org_id)
    )
    service = HistoryService(db)
    return [await service.get_person(org_id, person_id) for person_id in ids.all()]


def _spans(person: HistoricalMember) -> list[tuple]:
    return [(p.start_date, p.end_date, p.is_ongoing) for p in person.service_periods]


class TestLeaving:
    @pytest.mark.parametrize(
        "status", ["dropped_voluntary", "dropped_involuntary", "deceased"]
    )
    async def test_leaving_starts_a_linked_draft(self, db_session, dept, status):
        org_id, officer, member = dept
        left = date.today() - timedelta(days=3)
        await _change(
            db_session,
            officer,
            member,
            status,
            separation_date=left,
            reason="Missed too many drills",
        )

        (person,) = await _records(db_session, org_id)
        assert person.user_id == member.id
        assert (person.first_name, person.last_name) == ("Sam", "Tester")
        assert person.badge_number == "117"
        assert person.publication_level == PublicationLevel.DRAFT
        assert _spans(person) == [(HIRED, left, False)]
        (period,) = person.service_periods
        assert period.end_precision == DatePrecision.DAY
        assert [t.title.name for t in period.titles] == ["Firefighter"]
        assert HistoryService.added_on_departure(person)

    async def test_a_member_who_died_has_it_on_their_last_period(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        await _change(db_session, officer, member, "deceased")
        (person,) = await _records(db_session, org_id)
        assert [p.notes for p in person.service_periods] == ["Deceased"]

        # Recorded by mistake: nothing of it is left.
        await _undo(db_session, officer, member)
        assert await _records(db_session, org_id) == []

    async def test_a_record_already_there_says_so_too_and_is_put_right(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        history = HistoryService(db_session)
        person = await history.create_from_member(
            org_id, str(member.id), str(officer.id)
        )
        await history.replace_periods(
            person,
            [
                {
                    "start_date": HIRED,
                    "start_precision": "day",
                    "is_ongoing": True,
                    "titles": [],
                }
            ],
            edit_kind="substantial",
            edit_note="Started",
            actor_id=str(officer.id),
        )
        await _change(db_session, officer, member, "deceased")
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, date.today(), False)]
        assert person.service_periods[0].notes == "Deceased"

        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, None, True)]
        assert person.service_periods[0].notes is None

    async def test_the_record_does_not_say_why_they_left(self, db_session, dept):
        org_id, officer, member = dept
        await _change(
            db_session,
            officer,
            member,
            "dropped_involuntary",
            reason="Missed too many drills",
        )
        (person,) = await _records(db_session, org_id)
        revisions = await db_session.scalars(
            select(HistoryRevision).where(HistoryRevision.record_id == person.id)
        )
        written = json.dumps([[r.note, r.snapshot] for r in revisions.all()])
        assert "drills" not in written
        assert "involuntary" not in written

    async def test_nothing_is_started_with_the_module_off(self, db_session, dept):
        org_id, officer, member = dept
        await _modules(db_session, org_id, history=False)
        await _change(db_session, officer, member, "dropped_voluntary")
        assert await _records(db_session, org_id) == []

    @pytest.mark.parametrize("status", ["suspended", "probationary"])
    async def test_a_member_who_has_not_left_gets_none(self, db_session, dept, status):
        org_id, officer, member = dept
        await _change(db_session, officer, member, status)
        assert await _records(db_session, org_id) == []

    async def test_an_existing_record_is_closed_not_duplicated(self, db_session, dept):
        org_id, officer, member = dept
        service = HistoryService(db_session)
        person = await service.create_from_member(org_id, member.id, officer.id)
        await service.replace_periods(
            person,
            [
                {
                    "start_date": date(2015, 1, 1),
                    "start_precision": DatePrecision.YEAR,
                    "is_ongoing": True,
                    "notes": "Joined with his brother",
                }
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _change(db_session, officer, member, "dropped_voluntary")

        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(date(2015, 1, 1), date.today(), False)]
        assert person.service_periods[0].notes == "Joined with his brother"
        assert not HistoryService.added_on_departure(person)

    async def test_service_already_written_down_is_left_alone(self, db_session, dept):
        org_id, officer, member = dept
        service = HistoryService(db_session)
        person = await service.create_from_member(org_id, member.id, officer.id)
        this_year = date(date.today().year, 1, 1)
        await service.replace_periods(
            person,
            [{"start_date": date(2014, 1, 1), "end_date": this_year}],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(date(2014, 1, 1), this_year, False)]

    async def test_leaving_before_the_period_began_writes_nothing(
        self, db_session, dept
    ):
        """The Historian's start is later than the day the officer gave: a
        period may not end before it starts, and the History editor could not
        save one that did."""
        org_id, officer, member = dept
        service = HistoryService(db_session)
        person = await service.create_from_member(org_id, member.id, officer.id)
        started = date.today() - timedelta(days=5)
        await service.replace_periods(
            person,
            [
                {
                    "start_date": started,
                    "start_precision": DatePrecision.DAY,
                    "is_ongoing": True,
                }
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _change(
            db_session,
            officer,
            member,
            "dropped_voluntary",
            separation_date=date.today() - timedelta(days=9),
        )
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(started, None, True)]

    async def test_a_published_record_waits_for_clearance(self, db_session, dept):
        """Leaving must not change what the public reads by itself."""
        org_id, officer, member = dept
        service = HistoryService(db_session)
        person = await service.create_from_member(org_id, member.id, officer.id)
        person.publication_level = PublicationLevel.PUBLIC
        person.public_snapshot = service._public_snapshot(person)
        person.public_revision_number = person.revision_number
        await db_session.flush()
        before = person.public_snapshot
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        assert person.public_snapshot == before
        assert service.public_changes_pending(person)

    async def test_a_retired_title_on_the_record_does_not_block_leaving(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        service = HistoryService(db_session)
        title = await service.create_title(org_id, "Lamplighter", officer.id)
        person = await service.create_from_member(org_id, member.id, officer.id)
        await service.replace_periods(
            person,
            [{"start_date": HIRED, "is_ongoing": True, "title_ids": [title.id]}],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        title.is_retired = True
        await db_session.flush()
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        assert [t.title.name for t in person.service_periods[0].titles] == [
            "Lamplighter"
        ]


class TestComingBack:
    async def test_the_membership_coordinator_reactivates_an_archived_member(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        left = date.today() - timedelta(days=60)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )
        # The departure clearance the drop opened, closed by the quartermaster.
        await archive_member(
            user_id=UUID(member.id),
            request=ArchiveMemberRequest(),
            db=db_session,
            current_user=officer,
            _stepup=officer,
        )
        assert len(await _records(db_session, org_id)) == 1

        back = date.today() - timedelta(days=1)
        await reactivate_member(
            user_id=UUID(member.id),
            request=ReactivateMemberRequest(rejoin_date=back),
            db=db_session,
            current_user=officer,
        )

        status = await db_session.scalar(
            select(User.status).where(User.id == member.id)
        )
        assert status == UserStatus.ACTIVE
        (person,) = await _records(db_session, org_id)
        assert person.user_id == member.id
        assert _spans(person) == [(HIRED, left, False), (back, None, True)]

    async def test_a_dropped_member_returns_and_leaves_again(self, db_session, dept):
        org_id, officer, member = dept
        first = date.today() - timedelta(days=90)
        back = date.today() - timedelta(days=30)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=first
        )
        await _change(db_session, officer, member, "active", rejoin_date=back)
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [
            (HIRED, first, False),
            (back, date.today(), False),
        ]
        assert [t.title.name for t in person.service_periods[0].titles] == [
            "Firefighter"
        ]

    async def test_a_return_with_no_record_starts_none(self, db_session, dept):
        org_id, officer, member = dept
        await _modules(db_session, org_id, history=False)
        left = date.today() - timedelta(days=30)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )
        await _modules(db_session, org_id, history=True)
        await _change(db_session, officer, member, "active")
        assert await _records(db_session, org_id) == []


class TestUndoingADrop:
    async def test_an_untouched_record_is_taken_back(self, db_session, dept):
        org_id, officer, member = dept
        await _change(db_session, officer, member, "dropped_voluntary")
        await _undo(db_session, officer, member)
        assert await _records(db_session, org_id) == []
        left_behind = await db_session.scalar(
            select(func.count())
            .select_from(HistoryRevision)
            .where(HistoryRevision.organization_id == org_id)
        )
        assert left_behind == 0

    async def test_a_record_somebody_edited_is_kept_as_still_serving(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        await HistoryService(db_session).update_person(
            person,
            {"biography": "Drove the first aerial."},
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert person.biography == "Drove the first aerial."
        assert _spans(person) == [(HIRED, None, True)]

    async def test_an_end_the_historian_wrote_first_is_kept(self, db_session, dept):
        """The same day the drop is dated, but the drop did not write it."""
        org_id, officer, member = dept
        service = HistoryService(db_session)
        person = await service.create_from_member(org_id, member.id, officer.id)
        today = date.today()
        await service.replace_periods(
            person,
            [
                {
                    "start_date": HIRED,
                    "start_precision": DatePrecision.DAY,
                    "end_date": today,
                    "end_precision": DatePrecision.DAY,
                }
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _change(db_session, officer, member, "dropped_voluntary")
        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, today, False)]

    async def test_a_period_the_drop_closed_is_reopened(self, db_session, dept):
        org_id, officer, member = dept
        service = HistoryService(db_session)
        person = await service.create_from_member(org_id, member.id, officer.id)
        await service.replace_periods(
            person,
            [
                {
                    "start_date": HIRED,
                    "start_precision": DatePrecision.DAY,
                    "is_ongoing": True,
                }
            ],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, date.today(), False)]
        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, None, True)]

    async def test_a_record_tagged_in_a_photo_is_kept(self, db_session, dept):
        org_id, officer, member = dept
        await _change(db_session, officer, member, "dropped_voluntary")
        (person,) = await _records(db_session, org_id)
        media = HistoryMedia(
            organization_id=org_id,
            kind=MediaKind.PHOTO,
            title="Parade",
            original_filename="parade.jpg",
        )
        db_session.add(media)
        await db_session.flush()
        db_session.add(HistoryMediaTag(media_id=media.id, member_id=person.id))
        await db_session.flush()
        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, None, True)]


async def _held(db, org_id, member, name, start, end, **extra) -> None:
    def noon(day):
        return day and datetime(day.year, day.month, day.day, 17, tzinfo=timezone.utc)

    db.add(
        MemberPositionTerm(
            organization_id=org_id,
            user_id=member.id,
            position_name=name,
            position_kind="office",
            started_at=noon(start),
            ended_at=noon(end),
            **extra,
        )
    )
    await db.flush()


def _titles(period) -> dict:
    return {
        t.title.name: (t.held_from_date, t.held_to_date)
        for t in period.titles
        if t.held_from_date
    }


class TestOffices:
    """The record starts with the offices the member is known to have held."""

    async def test_leaving_carries_the_offices_and_their_dates(self, db_session, dept):
        org_id, officer, member = dept
        left = date.today() - timedelta(days=3)
        await _held(
            db_session,
            org_id,
            member,
            "Second Assistant Chief",
            date(2016, 1, 1),
            date(2018, 12, 31),
            started_precision=DatePrecision.YEAR,
            started_circa=True,
            ended_precision=DatePrecision.YEAR,
        )
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )

        (person,) = await _records(db_session, org_id)
        (period,) = person.service_periods
        assert _titles(period) == {
            "Second Assistant Chief": (date(2016, 1, 1), date(2018, 1, 1)),
            "Treasurer": (date(2020, 2, 3), left),
        }
        chief = next(
            t for t in period.titles if t.title.name == "Second Assistant Chief"
        )
        assert (chief.held_from_precision, chief.held_from_circa) == (
            DatePrecision.YEAR,
            True,
        )
        assert "Firefighter" in {t.title.name for t in period.titles}

    async def test_the_draft_is_still_taken_back_when_the_drop_is_undone(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        await _held(
            db_session, org_id, member, "Treasurer", date(2016, 1, 1), date(2017, 1, 1)
        )
        await _change(db_session, officer, member, "dropped_voluntary")
        assert len(await _records(db_session, org_id)) == 1
        await _undo(db_session, officer, member)
        assert await _records(db_session, org_id) == []

    async def test_a_second_spell_is_its_own_entry_and_a_retired_title_is_a_note(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        history = HistoryService(db_session)
        foreman = await history.create_title(org_id, "Foreman", officer.id)
        foreman.is_retired = True
        await _held(
            db_session, org_id, member, "Treasurer", date(2016, 1, 1), date(2017, 1, 1)
        )
        await _held(
            db_session, org_id, member, "Treasurer", date(2019, 1, 1), date(2020, 1, 1)
        )
        await _held(
            db_session, org_id, member, "Foreman", date(2018, 5, 1), date(2018, 6, 1)
        )
        await _change(db_session, officer, member, "dropped_voluntary")

        (person,) = await _records(db_session, org_id)
        (period,) = person.service_periods
        assert sorted(
            (t.held_from_date, t.held_to_date)
            for t in period.titles
            if t.title.name == "Treasurer"
        ) == [
            (date(2016, 1, 1), date(2017, 1, 1)),
            (date(2019, 1, 1), date(2020, 1, 1)),
        ]
        assert period.notes == "Also held: Foreman, May 1, 2018 to June 1, 2018."

    async def test_an_office_given_after_a_backdated_leaving_date_does_not_block_it(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        given = date.today() - timedelta(days=2)
        await _held(db_session, org_id, member, "Treasurer", given, None)
        await _change(
            db_session,
            officer,
            member,
            "dropped_voluntary",
            separation_date=given - timedelta(days=5),
        )
        (person,) = await _records(db_session, org_id)
        assert _titles(person.service_periods[0]) == {"Treasurer": (given, None)}

    async def test_an_office_kept_through_a_return_ends_at_the_last_departure(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        away, back = (date.today() - timedelta(days=n) for n in (90, 60))
        left = date.today() - timedelta(days=3)
        await _modules(db_session, org_id, history=False)
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=away
        )
        await _change(db_session, officer, member, "active", rejoin_date=back)
        await _modules(db_session, org_id, history=True)
        await db_session.refresh(await db_session.get(Organization, org_id))
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )

        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, away, False), (back, left, False)]
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), left)
        }

    async def test_an_office_copied_while_held_ends_when_they_leave(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        (person,) = await _records(db_session, org_id)
        # The Historian's own entry has no end they know of. It stays open.
        title = await HistoryService(db_session).create_title(
            org_id, "Chaplain", officer.id
        )
        period = _period_values(person.service_periods[0])
        period["titles"].append(
            {"title_id": title.id, "held_from_date": date(2019, 1, 1)}
        )
        await HistoryService(db_session).replace_periods(
            person, [period], edit_kind="minor", edit_note=None, actor_id=officer.id
        )
        left = date.today() - timedelta(days=3)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )

        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, left, False)]
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), left),
            "Chaplain": (date(2019, 1, 1), None),
        }

    async def test_an_office_renamed_since_it_was_copied_still_ends(
        self, db_session, dept
    ):
        """The record keeps the name the office had when it was copied."""
        org_id, officer, member = dept
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await _held(db_session, org_id, member, "Secretary", date(2020, 2, 3), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        await db_session.execute(
            update(MemberPositionTerm)
            .where(MemberPositionTerm.position_name == "Treasurer")
            .where(MemberPositionTerm.user_id == member.id)
            .values(position_name="Finance Officer")
        )
        left = date(2025, 6, 30)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )

        (person,) = await _records(db_session, org_id)
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), left),
            "Secretary": (date(2020, 2, 3), left),
        }

    async def test_an_office_corrected_since_it_was_copied_ends_on_its_own_day(
        self, db_session, dept
    ):
        """Its name and its end were both corrected, and the record's own title
        for another office was taken up on the same day."""
        org_id, officer, member = dept
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await _held(db_session, org_id, member, "Secretary", date(2020, 2, 3), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        (person,) = await _records(db_session, org_id)
        # As the Historian's editor sends it back: with no word of the office.
        period = _period_values(person.service_periods[0])
        for title in period["titles"]:
            title.pop("position_term_id", None)
        await HistoryService(db_session).replace_periods(
            person, [period], edit_kind="minor", edit_note=None, actor_id=officer.id
        )
        await db_session.execute(
            update(MemberPositionTerm)
            .where(MemberPositionTerm.position_name == "Treasurer")
            .where(MemberPositionTerm.user_id == member.id)
            .values(
                position_name="Finance Officer",
                ended_at=datetime(2021, 5, 31, 17, tzinfo=timezone.utc),
            )
        )
        left = date(2025, 6, 30)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )

        (person,) = await _records(db_session, org_id)
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), date(2021, 5, 31)),
            "Secretary": (date(2020, 2, 3), left),
        }

    async def test_an_office_listed_under_two_periods_ends_where_it_is_open(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        (person,) = await _records(db_session, org_id)
        current = _period_values(person.service_periods[0])
        # The Historian split the service and dated the office on the later half.
        first = {
            **current,
            "is_ongoing": False,
            "end_date": date(2022, 1, 1),
            "end_precision": DatePrecision.DAY,
        }
        later = {
            **current,
            "start_date": date(2022, 1, 2),
            "titles": [
                {**title, "held_to_date": date(2023, 1, 1), "held_to_precision": "day"}
                for title in current["titles"]
                if title["held_from_date"]
            ],
        }
        await HistoryService(db_session).replace_periods(
            person,
            [first, later],
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        left = date(2025, 6, 30)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )

        (person,) = await _records(db_session, org_id)
        assert [_titles(period)["Treasurer"] for period in person.service_periods] == [
            (date(2020, 2, 3), left),
            (date(2020, 2, 3), date(2023, 1, 1)),
        ]

    @pytest.mark.parametrize("exact", [True, False])
    async def test_an_office_ends_with_service_the_historian_already_closed(
        self, db_session, dept, exact
    ):
        """And undoing the drop gives it back, but never the Historian's end."""
        org_id, officer, member = dept
        left = date.today()
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        (person,) = await _records(db_session, org_id)
        period = {
            **_period_values(person.service_periods[0]),
            "is_ongoing": False,
            "end_date": left if exact else date(left.year, 1, 1),
            "end_precision": DatePrecision.DAY if exact else DatePrecision.YEAR,
        }
        await HistoryService(db_session).replace_periods(
            person, [period], edit_kind="minor", edit_note=None, actor_id=officer.id
        )
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, period["end_date"], False)]
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), left)
        }

        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, period["end_date"], False)]
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), None)
        }

    @pytest.mark.parametrize("closed_service", [True, False])
    async def test_undoing_a_drop_keeps_an_office_end_the_historian_wrote(
        self, db_session, dept, closed_service
    ):
        """Even on the day of the drop, for an office still on the roster."""
        org_id, officer, member = dept
        left = date.today()
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await _held(db_session, org_id, member, "Secretary", date(2021, 2, 3), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        (person,) = await _records(db_session, org_id)
        period = _period_values(person.service_periods[0])
        if closed_service:
            period.update(is_ongoing=False, end_date=date(left.year, 1, 1))
            period["end_precision"] = DatePrecision.YEAR
        for title in period["titles"]:
            if title["held_from_date"] == date(2020, 2, 3):
                title.update(held_to_date=left, held_to_precision=DatePrecision.DAY)
        await HistoryService(db_session).replace_periods(
            person, [period], edit_kind="minor", edit_note=None, actor_id=officer.id
        )
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=left
        )
        (person,) = await _records(db_session, org_id)
        assert _titles(person.service_periods[0])["Secretary"][1] == left

        await _undo(db_session, officer, member)
        (person,) = await _records(db_session, org_id)
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), left),
            "Secretary": (date(2021, 2, 3), None),
        }

    async def test_an_office_entered_later_does_not_end_the_historians_own_title(
        self, db_session, dept
    ):
        """The Historian's Chaplain began the day an office entered since did."""
        org_id, officer, member = dept
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)
        (person,) = await _records(db_session, org_id)
        title = await HistoryService(db_session).create_title(
            org_id, "Chaplain", officer.id
        )
        period = _period_values(person.service_periods[0])
        period["titles"].append(
            {
                "title_id": title.id,
                "held_from_date": date(2020, 2, 3),
                "held_from_precision": DatePrecision.DAY,
            }
        )
        await HistoryService(db_session).replace_periods(
            person, [period], edit_kind="minor", edit_note=None, actor_id=officer.id
        )
        await _held(
            db_session,
            org_id,
            member,
            "Safety Committee",
            date(2020, 2, 3),
            date(2021, 6, 30),
        )
        await _change(
            db_session,
            officer,
            member,
            "dropped_voluntary",
            separation_date=date(2025, 6, 30),
        )

        (person,) = await _records(db_session, org_id)
        assert _titles(person.service_periods[0]) == {
            "Chaplain": (date(2020, 2, 3), None)
        }

    async def test_undoing_a_drop_reopens_only_the_offices_it_ended(
        self, db_session, dept
    ):
        org_id, officer, member = dept
        today = date.today()
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await _held(db_session, org_id, member, "Secretary", date(2018, 2, 3), today)
        await _change(
            db_session, officer, member, "dropped_voluntary", separation_date=today
        )
        (person,) = await _records(db_session, org_id)
        await HistoryService(db_session).update_person(
            person,
            {"biography": "Drove the first aerial."},
            edit_kind="minor",
            edit_note=None,
            actor_id=officer.id,
        )
        await _undo(db_session, officer, member)

        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(HIRED, None, True)]
        assert _titles(person.service_periods[0]) == {
            "Treasurer": (date(2020, 2, 3), None),
            "Secretary": (date(2018, 2, 3), today),
        }

    @pytest.mark.parametrize("hired", [HIRED, None])
    async def test_a_former_member_with_no_stints_on_file_brings_their_offices(
        self, db_session, dept, hired
    ):
        org_id, officer, member = dept
        member.hire_date = hired
        member.status = UserStatus.DROPPED_VOLUNTARY
        member.status_changed_at = datetime(2022, 6, 1, 17, tzinfo=timezone.utc)
        await _held(
            db_session, org_id, member, "Treasurer", date(2016, 1, 1), date(2017, 1, 1)
        )
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)

        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(hired, date(2022, 6, 1), False)]
        (period,) = person.service_periods
        assert period.end_circa is True
        assert _titles(period) == {"Treasurer": (date(2016, 1, 1), date(2017, 1, 1))}

    @pytest.mark.parametrize("hired", [HIRED, None])
    async def test_an_account_made_for_a_former_member_does_not_date_their_leaving(
        self, db_session, dept, hired
    ):
        """The shift history import archives the account as it makes it, so the
        status date is the day of the import."""
        org_id, officer, member = dept
        made = datetime(2026, 3, 2, 17, tzinfo=timezone.utc)
        member.hire_date = hired
        member.status = UserStatus.ARCHIVED
        member.created_at = member.status_changed_at = member.archived_at = made
        await _held(db_session, org_id, member, "Treasurer", date(2016, 1, 1), None)
        await HistoryMemberSync(db_session).start_record(org_id, member.id, officer.id)

        (person,) = await _records(db_session, org_id)
        assert _spans(person) == [(hired, None, False)]
        (period,) = person.service_periods
        assert period.end_circa is False
        assert _titles(period) == {"Treasurer": (date(2016, 1, 1), None)}

    async def test_the_member_is_locked_before_their_stints(self, db_session, dept):
        """The service editor locks in that order, and the reverse deadlocks."""
        org_id, officer, member = dept
        statements: list[str] = []

        def record(_conn, _cursor, statement, *_):
            if "FOR UPDATE" in statement:
                statements.append(" ".join(statement.split()))

        engine = db_session.bind.sync_engine
        event.listen(engine, "before_cursor_execute", record)
        try:
            await HistoryMemberSync(db_session).start_record(
                org_id, member.id, officer.id
            )
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert "FROM users" in statements[0]
        # The closed stints, then the one still running: both as they are once
        # the member's row is held, not as they were before the wait for it.
        assert "FROM member_service_periods" in statements[1]
        assert "FROM member_service_periods" in statements[2]

    async def test_starting_from_the_member_list_brings_service_and_offices(
        self, db_session, dept
    ):
        org_id, _officer, member = dept
        position = await _position(
            db_session,
            org_id,
            "Historian",
            DEFAULT_POSITIONS["historian"]["permissions"],
        )
        historian = await _user(db_session, org_id, "Hal", position)
        await _held(
            db_session, org_id, member, "Secretary", date(2016, 1, 1), date(2017, 1, 1)
        )
        await _held(db_session, org_id, member, "Treasurer", date(2020, 2, 3), None)
        await create_person_from_member(member.id, db_session, historian)

        (person,) = await _records(db_session, org_id)
        (period,) = person.service_periods
        assert (period.start_date, period.end_date, period.is_ongoing) == (
            HIRED,
            None,
            True,
        )
        assert _titles(period) == {
            "Secretary": (date(2016, 1, 1), date(2017, 1, 1)),
            "Treasurer": (date(2020, 2, 3), None),
        }
