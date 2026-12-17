"""A runoff keeps a candidate whose votes came from merged write-ins.

An officer can merge write-in variants into a nomination that was never
accepted, and the results pass credits those ballots to it. The tally counts
such a candidate (a candidate holding ballots is in the field whatever its
status), so a tie it is part of can send the race to a runoff. The runoff
builder loaded accepted candidates only, so the slate dropped the very
candidate whose tie caused it.
"""

import secrets
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.election_service import ElectionService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


async def _insert_candidate(db, election_id, name, *, accepted, write_in=False):
    cid = _uid()
    await db.execute(
        text(
            "INSERT INTO candidates (id, election_id, name, position, accepted, "
            "is_write_in, display_order, nomination_date, created_at, updated_at) "
            "VALUES (:id, :eid, :name, 'Chief', :acc, :wi, 0, NOW(), NOW(), NOW())"
        ),
        {
            "id": cid,
            "eid": election_id,
            "name": name,
            "acc": 1 if accepted else 0,
            "wi": 1 if write_in else 0,
        },
    )
    return cid


@pytest.fixture
async def chief_race(db_session: AsyncSession):
    """An open majority race: A and B accepted, Chris a pending nomination,
    and a write-in "Chris R" that will be merged into Chris."""
    org_id = _uid()
    users = [_uid() for _ in range(7)]
    election_id = _uid()
    now = datetime.now(timezone.utc)

    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, "
            "timezone) VALUES (:id, 'Merge FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"merge-{org_id[:8]}"},
    )
    for i, uid in enumerate(users):
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, :un, :fn, 'Voter', :em, 'hashed', 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": f"mv{i}-{uid[:8]}",
                "fn": f"V{i}",
                "em": f"mv{i}-{uid[:8]}@test.com",
            },
        )
    await db_session.execute(
        text(
            "INSERT INTO elections (id, organization_id, title, election_type, "
            "positions, start_date, end_date, status, anonymous_voting, "
            "allow_write_ins, max_votes_per_position, voting_method, "
            "victory_condition, voter_anonymity_salt, quorum_type, created_by, "
            "email_sent, results_visible_immediately, enable_runoffs, "
            "runoff_type, max_runoff_rounds, is_runoff, runoff_round, "
            "created_at, updated_at) VALUES (:id, :org, 'Chief 2027', "
            "'officer', '[\"Chief\"]', :start, :end, 'open', 1, 1, 1, "
            "'simple_majority', 'majority', :salt, 'none', :creator, 0, 0, 1, "
            "'top_two', 3, 0, 0, NOW(), NOW())"
        ),
        {
            "id": election_id,
            "org": org_id,
            "start": now - timedelta(days=1),
            "end": now + timedelta(days=1),
            "salt": secrets.token_hex(32),
            "creator": users[0],
        },
    )
    ids = {
        "A": await _insert_candidate(db_session, election_id, "A", accepted=True),
        "B": await _insert_candidate(db_session, election_id, "B", accepted=True),
        "Chris": await _insert_candidate(
            db_session, election_id, "Chris", accepted=False
        ),
        "Chris R": await _insert_candidate(
            db_session, election_id, "Chris R", accepted=True, write_in=True
        ),
    }
    await db_session.flush()
    return {"org_id": org_id, "users": users, "election_id": election_id, "ids": ids}


async def test_the_runoff_slate_keeps_the_merge_target(
    db_session: AsyncSession, chief_race
):
    data = chief_race
    svc = ElectionService(db_session)
    org = uuid.UUID(data["org_id"])
    election = uuid.UUID(data["election_id"])

    # A 3, B 1, the write-in 3: seven ballots, a majority needs 4.
    for user, name in zip(
        data["users"], ["A", "A", "A", "B", "Chris R", "Chris R", "Chris R"]
    ):
        _, err = await svc.cast_vote(
            user_id=uuid.UUID(user),
            election_id=election,
            candidate_id=uuid.UUID(data["ids"][name]),
            position="Chief",
            organization_id=org,
        )
        assert err is None, err

    # The officer merges the write-in into Chris's pending nomination.
    await db_session.execute(
        text("UPDATE candidates SET merged_into_candidate_id = :t WHERE id = :s"),
        {"t": data["ids"]["Chris"], "s": data["ids"]["Chris R"]},
    )
    await db_session.flush()

    results = await svc.get_election_results(
        election, org, _internal_bypass_visibility=True
    )
    chief = {str(c.candidate_id): c for c in results.results_by_position[0].candidates}
    assert chief[data["ids"]["Chris"]].vote_count == 3
    assert not any(c.is_winner for c in chief.values())

    closed, err = await svc.close_election(election, org)
    assert err is None
    assert closed is not None

    runoff_id = (
        await db_session.execute(
            text(
                "SELECT id FROM elections WHERE parent_election_id = :id "
                "AND is_runoff = 1"
            ),
            {"id": data["election_id"]},
        )
    ).scalar_one()
    names = (
        (
            await db_session.execute(
                text("SELECT name FROM candidates WHERE election_id = :id"),
                {"id": runoff_id},
            )
        )
        .scalars()
        .all()
    )
    # A and Chris tie at the top; B, third, does not advance.
    assert sorted(names) == ["A", "Chris"]


async def test_a_pending_nomination_without_votes_stays_off_the_runoff(
    db_session: AsyncSession, chief_race
):
    data = chief_race
    svc = ElectionService(db_session)
    org = uuid.UUID(data["org_id"])
    election = uuid.UUID(data["election_id"])

    # A 3, B 3, the write-in 1, nothing merged: no majority of 7.
    for user, name in zip(data["users"], ["A", "A", "A", "B", "B", "B", "Chris R"]):
        _, err = await svc.cast_vote(
            user_id=uuid.UUID(user),
            election_id=election,
            candidate_id=uuid.UUID(data["ids"][name]),
            position="Chief",
            organization_id=org,
        )
        assert err is None, err

    closed, err = await svc.close_election(election, org)
    assert err is None

    runoff_id = (
        await db_session.execute(
            text(
                "SELECT id FROM elections WHERE parent_election_id = :id "
                "AND is_runoff = 1"
            ),
            {"id": data["election_id"]},
        )
    ).scalar_one()
    names = (
        (
            await db_session.execute(
                text("SELECT name FROM candidates WHERE election_id = :id"),
                {"id": runoff_id},
            )
        )
        .scalars()
        .all()
    )
    assert sorted(names) == ["A", "B"]


async def test_a_write_in_whose_merge_target_is_gone_stays_in_the_runoff(
    db_session: AsyncSession, chief_race
):
    # The tally ignores a merge whose target no longer exists and counts the
    # write-in as itself, so the runoff field must too.
    data = chief_race
    svc = ElectionService(db_session)
    org = uuid.UUID(data["org_id"])
    election = uuid.UUID(data["election_id"])

    for user, name in zip(
        data["users"], ["A", "A", "A", "B", "Chris R", "Chris R", "Chris R"]
    ):
        _, err = await svc.cast_vote(
            user_id=uuid.UUID(user),
            election_id=election,
            candidate_id=uuid.UUID(data["ids"][name]),
            position="Chief",
            organization_id=org,
        )
        assert err is None, err

    await db_session.execute(
        text("UPDATE candidates SET merged_into_candidate_id = :t WHERE id = :s"),
        {"t": _uid(), "s": data["ids"]["Chris R"]},
    )
    await db_session.flush()

    closed, err = await svc.close_election(election, org)
    assert err is None

    runoff_id = (
        await db_session.execute(
            text(
                "SELECT id FROM elections WHERE parent_election_id = :id "
                "AND is_runoff = 1"
            ),
            {"id": data["election_id"]},
        )
    ).scalar_one()
    names = (
        (
            await db_session.execute(
                text("SELECT name FROM candidates WHERE election_id = :id"),
                {"id": runoff_id},
            )
        )
        .scalars()
        .all()
    )
    assert sorted(names) == ["A", "Chris R"]


async def test_a_merge_target_tied_for_last_in_a_ranked_count_stays_on(
    db_session: AsyncSession, chief_race
):
    # Ranked choice with the department's "runoff" rule for a last-place
    # tie: Chris holds a ballot only as a merged second choice, so the count
    # credits Chris no first-round vote, yet Chris is in the field and ties
    # Dana for last at zero. The count stops there, and the runoff it sends
    # the race to carries every candidate the tie involves.
    data = chief_race
    svc = ElectionService(db_session)
    org = uuid.UUID(data["org_id"])
    election = uuid.UUID(data["election_id"])
    await db_session.execute(
        text(
            "UPDATE elections SET voting_method = 'ranked_choice', "
            "rcv_last_place_tie = 'runoff' WHERE id = :id"
        ),
        {"id": data["election_id"]},
    )
    data["ids"]["Dana"] = await _insert_candidate(
        db_session, data["election_id"], "Dana", accepted=True
    )
    await db_session.flush()

    ballots = [
        [("A", 1), ("Chris R", 2)],
        [("A", 1)],
        [("B", 1)],
        [("B", 1)],
    ]
    for user, ballot in zip(data["users"], ballots):
        for name, rank in ballot:
            _, err = await svc.cast_vote(
                user_id=uuid.UUID(user),
                election_id=election,
                candidate_id=uuid.UUID(data["ids"][name]),
                position="Chief",
                organization_id=org,
                vote_rank=rank,
            )
            assert err is None, err

    await db_session.execute(
        text("UPDATE candidates SET merged_into_candidate_id = :t WHERE id = :s"),
        {"t": data["ids"]["Chris"], "s": data["ids"]["Chris R"]},
    )
    await db_session.flush()

    closed, err = await svc.close_election(election, org)
    assert err is None

    runoff_id = (
        await db_session.execute(
            text(
                "SELECT id FROM elections WHERE parent_election_id = :id "
                "AND is_runoff = 1"
            ),
            {"id": data["election_id"]},
        )
    ).scalar_one()
    names = (
        (
            await db_session.execute(
                text("SELECT name FROM candidates WHERE election_id = :id"),
                {"id": runoff_id},
            )
        )
        .scalars()
        .all()
    )
    assert sorted(names) == ["A", "B", "Chris", "Dana"]
