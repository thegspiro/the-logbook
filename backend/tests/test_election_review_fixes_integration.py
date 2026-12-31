"""Election fixes from the full review, each against real rows."""

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import elections as endpoints
from app.models.audit import AuditLog, SeverityLevel
from app.models.election import Candidate, Election, ElectionStatus, Vote, VotingToken
from app.models.meeting import Meeting, MeetingAttendee, MeetingType
from app.models.user import Organization, OrganizationType, User, UserStatus
from app.schemas.election import (
    BallotItemInput,
    CandidateUpdate,
    ElectionCreate,
    ElectionUpdate,
    EmailBallot,
)
from app.services.election_service import (
    REOPEN_NEEDS_END_DATE,
    ElectionService,
    member_type_text,
    voter_groups_text,
)

pytestmark = [pytest.mark.integration]


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _utc(value: Any) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


class World:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.org_id = str(uuid.uuid4())

    async def member(self, first: str, **kw: Any) -> User:
        uid = str(uuid.uuid4())
        user = User(
            id=uid,
            organization_id=self.org_id,
            username=f"erf-{uid[:8]}",
            first_name=first,
            last_name="Voter",
            email=f"erf-{uid[:8]}@test.com",
            password_hash="x",
            status=kw.pop("status", UserStatus.ACTIVE),
            **kw,
        )
        self.db.add(user)
        await self.db.flush()
        return await self._loaded(user)

    async def _loaded(self, user: User) -> User:
        await self.db.refresh(user, ["positions"])
        return user

    async def election(self, **kw: Any) -> Election:
        now = _now()
        values: dict[str, Any] = {
            "title": "Chief 2026",
            "status": ElectionStatus.OPEN,
            "positions": ["Chief"],
            "start_date": now - timedelta(days=1),
            "end_date": now + timedelta(days=1),
            "anonymous_voting": False,
            "voter_anonymity_salt": secrets.token_hex(32),
            "created_by": self.officer.id,
        }
        values.update(kw)
        election = Election(id=str(uuid.uuid4()), organization_id=self.org_id, **values)
        self.db.add(election)
        await self.db.flush()
        return election

    async def candidate(self, election: Election, name: str, **kw: Any) -> Candidate:
        row = Candidate(
            election_id=election.id,
            name=name,
            position=kw.pop("position", "Chief"),
            accepted=True,
            is_write_in=kw.pop("is_write_in", False),
            display_order=0,
            **kw,
        )
        self.db.add(row)
        await self.db.flush()
        return row

    async def token(self, election: Election, **kw: Any) -> VotingToken:
        row = VotingToken(
            id=str(uuid.uuid4()),
            organization_id=self.org_id,
            election_id=election.id,
            token=secrets.token_hex(32),
            voter_hash=secrets.token_hex(32),
            created_at=kw.pop("created_at", _now()),
            expires_at=kw.pop("expires_at", _utc(election.end_date)),
            used=kw.pop("used", False),
            **kw,
        )
        self.db.add(row)
        await self.db.flush()
        return row

    async def audit(self, event_type: str) -> list[AuditLog]:
        rows = await self.db.execute(
            select(AuditLog)
            .where(AuditLog.event_type == event_type)
            .where(AuditLog.organization_id == self.org_id)
        )
        return list(rows.scalars().all())


@pytest.fixture
async def world(db_session: AsyncSession) -> World:
    w = World(db_session)
    db_session.add(
        Organization(
            id=w.org_id,
            name="Review FD",
            slug=f"erf-{w.org_id[:8]}",
            organization_type=OrganizationType.FIRE_DEPARTMENT,
            timezone="UTC",
            settings={"proxy_voting": {"enabled": True}},
        )
    )
    await db_session.flush()
    w.officer = await w.member("Olive")
    return w


def _ids(election: Election) -> tuple[uuid.UUID, str]:
    return uuid.UUID(election.id), election.organization_id


class TestExtendingAnElection:
    async def test_links_already_sent_last_until_the_new_end(self, world: World):
        election = await world.election()
        old_end = _utc(election.end_date)
        live = await world.token(election)
        lapsed = await world.token(election, expires_at=_now() - timedelta(minutes=5))
        retired = await world.token(election, superseded_at=_now())
        used = await world.token(election, used=True)
        new_end = _now() + timedelta(days=5)

        await endpoints.update_election(
            uuid.UUID(election.id),
            ElectionUpdate(end_date=new_end),
            db=world.db,
            current_user=world.officer,
        )

        for row in (live, lapsed, retired, used):
            await world.db.refresh(row)
        assert _utc(live.expires_at) == new_end
        assert _utc(lapsed.expires_at) == new_end
        assert _utc(retired.expires_at) == old_end
        assert _utc(used.expires_at) == old_end

    async def test_a_link_never_outlives_its_thirty_days(self, world: World):
        election = await world.election()
        issued = _now() - timedelta(days=20)
        token = await world.token(election, created_at=issued)

        await endpoints.update_election(
            uuid.UUID(election.id),
            ElectionUpdate(end_date=_now() + timedelta(days=60)),
            db=world.db,
            current_user=world.officer,
        )

        await world.db.refresh(token)
        assert _utc(token.expires_at) == issued + timedelta(days=30)

    async def test_other_fields_are_refused_in_words(self, world: World):
        election = await world.election()
        with pytest.raises(HTTPException) as exc:
            await endpoints.update_election(
                uuid.UUID(election.id),
                ElectionUpdate(max_votes_per_position=2, title="New"),
                db=world.db,
                current_user=world.officer,
            )
        assert exc.value.detail == (
            "Cannot change max votes per position, title while voting is open. "
            "Only the end date can be changed."
        )


class TestReopening:
    async def _closed(self, world: World, **kw: Any) -> Election:
        return await world.election(
            status=ElectionStatus.CLOSED,
            start_date=_now() - timedelta(days=3),
            end_date=_now() - timedelta(hours=1),
            voter_anonymity_salt=None,
            reminder_sent_at=_now() - timedelta(days=1),
            **kw,
        )

    async def test_a_past_end_date_needs_a_new_one(self, world: World):
        election = await self._closed(world)
        _row, _sent, error = await ElectionService(world.db).rollback_election(
            *_ids(election), world.officer.id, "Closed by mistake"
        )
        assert error == REOPEN_NEEDS_END_DATE
        assert election.status == ElectionStatus.CLOSED

    async def test_the_new_end_is_stored_and_the_reminder_is_due_again(
        self, world: World
    ):
        election = await self._closed(world)
        lapsed = await world.token(election)
        new_end = _now() + timedelta(days=2)

        reopened, _sent, error = await ElectionService(world.db).rollback_election(
            *_ids(election),
            world.officer.id,
            "Closed by mistake",
            new_end_date=new_end,
        )

        assert error is None
        assert reopened is not None
        assert reopened.status == ElectionStatus.OPEN
        assert _utc(reopened.end_date) == new_end
        assert reopened.reminder_sent_at is None
        assert reopened.rollback_history[-1]["new_end_date"] == new_end.isoformat()
        # No votes were cast, so the salt was minted again and the old link
        # can never match a voter: it is retired, not brought back.
        await world.db.refresh(lapsed)
        assert lapsed.superseded_at is not None
        assert _utc(lapsed.expires_at) <= _now()

    async def test_a_new_end_in_the_past_is_refused(self, world: World):
        election = await self._closed(world)
        _row, _sent, error = await ElectionService(world.db).rollback_election(
            *_ids(election),
            world.officer.id,
            "Closed by mistake",
            new_end_date=_now() - timedelta(minutes=1),
        )
        assert error == "The new end date must be in the future"


class TestWhoIsExpectedToVote:
    async def test_the_roster_and_the_send_agree_about_an_override(self, world: World):
        listed = await world.member("Listed")
        extra = await world.member("Extra")
        election = await world.election(
            eligible_voters=[listed.id],
            voter_overrides=[{"user_id": extra.id, "reason": "Left off the list"}],
        )

        roster = await ElectionService(world.db).get_eligibility_roster(*_ids(election))

        receives = {m["user_id"] for m in roster["roster"] if m["will_receive_ballot"]}
        assert receives == {listed.id, extra.id}

    async def test_a_listed_member_who_left_is_not_counted(self, world: World):
        stays = await world.member("Stays")
        left = await world.member("Left", status=UserStatus.DROPPED_VOLUNTARY)
        election = await world.election(eligible_voters=[stays.id, left.id])
        service = ElectionService(world.db)

        stats = await service.get_election_stats(*_ids(election))
        assert stats is not None
        assert stats.total_eligible_voters == 1
        waiting = await service.get_non_voters(*_ids(election))
        assert [m["id"] for m in waiting] == [stays.id]

    async def test_a_member_off_the_frozen_roll_is_not_a_non_voter(self, world: World):
        newcomer = await world.member("Newcomer")
        election = await world.election(eligible_roster_snapshot=[world.officer.id])

        waiting = await ElectionService(world.db).get_non_voters(*_ids(election))

        assert [m["id"] for m in waiting] == [world.officer.id]
        assert newcomer.id not in {m["id"] for m in waiting}

    async def test_the_automatic_reminder_ends_when_everyone_has_voted(
        self, world: World
    ):
        election = await world.election(eligible_roster_snapshot=[])
        result = await ElectionService(world.db).remind_non_voters(*_ids(election))
        assert result == (0, 0, 0, [])
        assert election.reminder_sent_at is not None

    async def test_a_send_to_chosen_members_leaves_out_one_who_left(self, world: World):
        left = await world.member("Left", status=UserStatus.DROPPED_VOLUNTARY)
        election = await world.election()
        result = await ElectionService(world.db).send_ballot_emails(
            *_ids(election), recipient_user_ids=[left.id]
        )
        assert result == (0, 0, 0, [], [])


class TestAnEndedElection:
    @pytest.mark.parametrize(
        "status", [ElectionStatus.CLOSED, ElectionStatus.CANCELLED]
    )
    async def test_its_people_can_no_longer_change(self, world: World, status: Any):
        member = await world.member("Mia")
        meeting = Meeting(
            id=str(uuid.uuid4()),
            organization_id=world.org_id,
            title="June",
            meeting_type=MeetingType.BUSINESS,
            meeting_date=_now().date(),
        )
        world.db.add(meeting)
        await world.db.flush()
        election = await world.election(
            status=status,
            meeting_id=meeting.id,
            voter_overrides=[{"user_id": world.officer.id, "reason": "Let in"}],
        )
        candidate = await world.candidate(election, "Casey")
        eid = uuid.UUID(election.id)
        service = ElectionService(world.db)

        _row, error = await service.check_in_attendee(
            *_ids(election), uuid.UUID(member.id), world.officer.id
        )
        assert error is not None
        assert "attendance list can no longer" in error
        _row, error = await service.add_proxy_authorization(
            *_ids(election),
            uuid.UUID(member.id),
            uuid.UUID(world.officer.id),
            "single_election",
            "On vacation that week",
            world.officer.id,
        )
        assert error is not None
        assert "has ended" in error

        common = {"db": world.db, "current_user": world.officer}
        reason = "Excused for the storm"
        calls = [
            lambda: endpoints.import_meeting_attendees(eid, **common),
            lambda: endpoints.add_voter_override(
                eid,
                endpoints.VoterOverrideRequest(user_id=member.id, reason=reason),
                **common,
            ),
            lambda: endpoints.bulk_add_voter_overrides(
                eid,
                endpoints.BulkVoterOverrideRequest(user_ids=[member.id], reason=reason),
                **common,
            ),
            lambda: endpoints.remove_voter_override(
                eid, uuid.UUID(world.officer.id), **common
            ),
            lambda: endpoints.update_candidate(
                eid, uuid.UUID(candidate.id), CandidateUpdate(name="Else"), **common
            ),
        ]
        for call in calls:
            with pytest.raises(HTTPException) as exc:
                await call()
            assert exc.value.status_code == 400
            assert "has ended" in exc.value.detail

    async def test_a_cancelled_election_cannot_be_edited(self, world: World):
        election = await world.election(status=ElectionStatus.CANCELLED)
        with pytest.raises(HTTPException) as exc:
            await endpoints.update_election(
                uuid.UUID(election.id),
                ElectionUpdate(title="Renamed"),
                db=world.db,
                current_user=world.officer,
            )
        assert exc.value.detail == "A cancelled election can no longer be changed"


class TestFormerMembers:
    async def test_cannot_be_checked_in_or_let_in_or_given_a_proxy(self, world: World):
        left = await world.member("Left", status=UserStatus.DROPPED_VOLUNTARY)
        election = await world.election()
        service = ElectionService(world.db)
        refusal = f"{left.full_name} is not a current member"

        _row, error = await service.check_in_attendee(
            *_ids(election), uuid.UUID(left.id), world.officer.id
        )
        assert error == refusal
        for pair in ((left.id, world.officer.id), (world.officer.id, left.id)):
            _row, error = await service.add_proxy_authorization(
                *_ids(election),
                uuid.UUID(pair[0]),
                uuid.UUID(pair[1]),
                "single_election",
                "On vacation that week",
                world.officer.id,
            )
            assert error == refusal
        with pytest.raises(HTTPException) as exc:
            await endpoints.add_voter_override(
                uuid.UUID(election.id),
                endpoints.VoterOverrideRequest(
                    user_id=left.id, reason="Excused for the storm"
                ),
                db=world.db,
                current_user=world.officer,
            )
        assert exc.value.detail == refusal

    async def test_are_not_imported_from_the_meeting(self, world: World):
        here = await world.member("Here")
        left = await world.member("Left", status=UserStatus.DROPPED_VOLUNTARY)
        meeting = Meeting(
            id=str(uuid.uuid4()),
            organization_id=world.org_id,
            title="June",
            meeting_type=MeetingType.BUSINESS,
            meeting_date=_now().date(),
        )
        world.db.add(meeting)
        await world.db.flush()
        for user in (here, left):
            world.db.add(
                MeetingAttendee(
                    id=str(uuid.uuid4()),
                    organization_id=world.org_id,
                    meeting_id=meeting.id,
                    user_id=user.id,
                    present=True,
                )
            )
        await world.db.flush()
        election = await world.election(meeting_id=meeting.id)

        response = await endpoints.import_meeting_attendees(
            uuid.UUID(election.id), db=world.db, current_user=world.officer
        )

        assert response.imported == 1
        assert [a["user_id"] for a in election.attendees] == [here.id]


async def test_a_member_who_voted_cannot_be_given_a_proxy(world: World):
    voter = await world.member("Vera")
    election = await world.election()
    candidate = await world.candidate(election, "Casey")
    world.db.add(
        Vote(
            id=str(uuid.uuid4()),
            election_id=election.id,
            candidate_id=candidate.id,
            voter_id=voter.id,
            position="Chief",
            voted_at=_now(),
        )
    )
    await world.db.flush()
    _row, error = await ElectionService(world.db).add_proxy_authorization(
        *_ids(election),
        uuid.UUID(voter.id),
        uuid.UUID(world.officer.id),
        "single_election",
        "On vacation that week",
        world.officer.id,
    )
    assert error == f"{voter.full_name} has already voted in this election"


class TestCopyingAnElection:
    async def test_brings_the_nominees_but_not_write_ins_or_answers(self, world: World):
        election = await world.election(
            ballot_items=[
                {
                    "id": "dues",
                    "type": "general_vote",
                    "title": "Raise the dues?",
                    "vote_type": "approval",
                }
            ]
        )
        await world.candidate(election, "Casey")
        await world.candidate(election, "Mickey Mouse", is_write_in=True)
        await world.candidate(election, "Approve", position="dues")
        await world.candidate(election, "Deny", position="dues")

        clone, error = await ElectionService(world.db).clone_election(
            *_ids(election),
            created_by=world.officer.id,
            title="Chief 2027",
            start_date=_now() + timedelta(days=300),
            end_date=_now() + timedelta(days=301),
            include_candidates=True,
        )

        assert error is None
        assert clone is not None
        names = await world.db.execute(
            select(Candidate.name).where(Candidate.election_id == clone.id)
        )
        assert list(names.scalars()) == ["Casey"]


async def test_paper_votes_allow_as_many_as_the_race_itself_does(world: World):
    """The cap read the election's method, so a race set to approval voting in
    a one-choice election refused an honest batch."""
    election = await world.election(
        positions=None,
        ballot_items=[
            {
                "id": "board",
                "type": "officer_election",
                "title": "Board",
                "position": "Board",
                "vote_type": "candidate_selection",
                "voting_method": "approval",
            }
        ],
        eligible_roster_snapshot=[world.officer.id],
    )
    first = await world.candidate(election, "Casey", position="Board")
    second = await world.candidate(election, "Drew", position="Board")

    recorded, _batch, error = await ElectionService(world.db).record_manual_ballots(
        *_ids(election),
        world.officer.id,
        [
            {"candidate_id": first.id, "count": 1},
            {"candidate_id": second.id, "count": 1},
        ],
        ballots_cast=1,
    )
    assert error is None
    assert recorded == 2


async def test_opening_needs_something_to_vote_on(world: World):
    election = await world.election(status=ElectionStatus.DRAFT, positions=None)
    await world.candidate(election, "Casey", position=None)
    _row, error = await ElectionService(world.db).open_election(*_ids(election))
    assert error is not None
    assert "nothing to vote on" in error


async def test_audit_rows_name_the_department_and_the_officer(world: World):
    election = await world.election(status=ElectionStatus.DRAFT)
    await world.candidate(election, "Casey")
    eid = uuid.UUID(election.id)
    common = {"db": world.db, "current_user": world.officer}
    with patch.object(endpoints, "queue_automatic_send", AsyncMock()):
        await endpoints.open_nominations(eid, **common)
    await endpoints.close_nominations(eid, **common)
    await endpoints.open_election(eid, **common)
    await endpoints.verify_vote_integrity(eid, **common)
    await endpoints.get_election_forensics(eid, **common)

    for event_type in (
        "nominations_opened",
        "nominations_closed",
        "election_opened",
        "vote_integrity_check",
        "forensics_report_generated",
    ):
        rows = await world.audit(event_type)
        assert [str(r.user_id) for r in rows] == [world.officer.id], event_type


class TestTheSendSummary:
    async def _send(self, world: World, election: Election, **kw: Any) -> list[str]:
        sender = AsyncMock(return_value=(1, 0))
        with patch(
            "app.services.email_service.EmailService.send_eligibility_summary", sender
        ):
            await ElectionService(world.db).send_eligibility_summary_email(
                election_id=uuid.UUID(election.id),
                organization_id=world.org_id,
                sent_count=1,
                skipped_count=0,
                skipped_details=[],
                **kw,
            )
        return sender.await_args.kwargs["to_emails"] if sender.await_args else []

    async def test_goes_to_the_officer_who_asked_for_it(self, world: World):
        """The box they tick reads "Email me a summary"."""
        election = await world.election()
        sender = await world.member("Sam")
        assert await self._send(world, election, requested_by=sender.id) == [
            sender.email
        ]

    async def test_does_not_go_to_a_creator_who_left(self, world: World):
        gone = await world.member("Gone", status=UserStatus.DROPPED_VOLUNTARY)
        election = await world.election(created_by=gone.id)
        assert await self._send(world, election) == []


async def test_the_forensics_total_counts_entries_past_the_ones_listed(world: World):
    election = await world.election()
    world.db.add_all(
        AuditLog(
            event_type="election_updated",
            event_category="elections",
            severity=SeverityLevel.INFO,
            event_data={"election_id": election.id},
            organization_id=world.org_id,
            timestamp=_now(),
            timestamp_nanos=n,
            previous_hash="0" * 64,
            current_hash=secrets.token_hex(32),
        )
        for n in range(201)
    )
    await world.db.flush()
    report = await ElectionService(world.db).get_election_forensics(
        uuid.UUID(election.id), world.org_id
    )
    assert report is not None
    assert len(report["audit_log"]["entries"]) == 200
    assert report["audit_log"]["total_entries"] == 201


async def test_a_runoff_blocking_a_delete_is_named(world: World):
    election = await world.election()
    await world.election(
        title="Chief 2026 - Runoff Round 1",
        parent_election_id=election.id,
        is_runoff=True,
        runoff_round=1,
    )
    with pytest.raises(HTTPException) as exc:
        await endpoints.delete_election(
            uuid.UUID(election.id),
            None,
            db=world.db,
            current_user=world.officer,
        )
    assert exc.value.detail == (
        "This election led to a runoff. Delete the runoff first: "
        "Chief 2026 - Runoff Round 1"
    )


async def test_accepting_a_candidate_is_named_in_the_audit(world: World):
    election = await world.election(status=ElectionStatus.NOMINATIONS)
    candidate = await world.candidate(election, "Casey")
    candidate.accepted = False
    await world.db.flush()
    await endpoints.update_candidate(
        uuid.UUID(election.id),
        uuid.UUID(candidate.id),
        CandidateUpdate(accepted=True),
        db=world.db,
        current_user=world.officer,
    )
    (row,) = await world.audit("candidate_updated")
    assert row.event_data["updated_fields"] == ["accepted"]


@pytest.mark.parametrize(
    ("rules", "expected"),
    [
        (
            {"position_eligibility": {"Chief": {"voter_types": ["life", "treasurer"]}}},
            "Voting for Chief is open only to: Life, Treasurer. You are: Regular.",
        ),
        (
            {
                "ballot_items": [
                    {
                        "id": "chief",
                        "title": "Chief",
                        "position": "Chief",
                        "eligible_voter_types": ["life"],
                    }
                ]
            },
            "This ballot item is open only to: Life. You are: Regular.",
        ),
    ],
)
async def test_a_refused_voter_reads_words_not_stored_values(
    world: World, rules: dict[str, Any], expected: str
):
    election = await world.election(**rules)
    member = await world.member("Rae", membership_type="regular")
    verdict = await ElectionService(world.db).check_voter_eligibility(
        member.id, uuid.UUID(election.id), world.org_id, position="Chief"
    )
    assert verdict.reason == expected


async def test_the_preview_counts_the_plain_positions(world: World):
    election = await world.election()
    await world.candidate(election, "Casey")
    preview = await endpoints.preview_ballot_for_user(
        uuid.UUID(election.id),
        uuid.UUID(world.officer.id),
        db=world.db,
        current_user=world.officer,
    )
    assert preview["total_item_count"] == 1
    assert preview["eligible_item_count"] == 1
    assert preview["would_receive_ballot"] is True
    assert [i["title"] for i in preview["ballot_items"]] == ["Chief"]


class TestWhatAnElectionMaySay:
    def _payload(self, **kw: Any) -> dict[str, Any]:
        return {
            "title": "Chief",
            "start_date": _now(),
            "end_date": _now() + timedelta(days=1),
            **kw,
        }

    def test_a_threshold_needs_a_number(self):
        with pytest.raises(ValidationError, match="number of votes or the percentage"):
            ElectionCreate(**self._payload(victory_condition="threshold"))
        for bar in ({"victory_threshold": 10}, {"victory_percentage": 60}):
            ElectionCreate(**self._payload(victory_condition="threshold", **bar))
        with pytest.raises(ValidationError):
            ElectionCreate(**self._payload(victory_threshold=-3))

    def test_a_position_fits_where_votes_are_stored(self):
        with pytest.raises(ValidationError, match="between 1 and 100"):
            ElectionCreate(**self._payload(positions=["C" * 101]))
        item = {"id": "a", "type": "officer_election", "title": "T" * 101}
        with pytest.raises(ValidationError, match="needs a position"):
            BallotItemInput(**item, vote_type="candidate_selection")
        BallotItemInput(**item, vote_type="candidate_selection", position="Chief")
        BallotItemInput(**item, vote_type="approval")

    def test_an_email_subject_and_message_are_limited(self):
        with pytest.raises(ValidationError):
            EmailBallot(subject="s" * 201)
        with pytest.raises(ValidationError):
            EmailBallot(message="m" * 5001)


def test_voter_groups_and_member_types_are_words():
    assert voter_groups_text(["life", "vice_president"]) == "Life, Vice President"
    assert member_type_text(User(membership_type="probationary")) == "Probationary"
