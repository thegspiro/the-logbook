"""ELEC2-42 / ELEC2-43: merging write-ins must not lose or misplace votes.

ELEC2-42 — the merge screen offers every write-in that is not itself merged as
a source, including one that other variants were already merged into. Merging
that write-in left a chain (``bob`` -> ``Bob B`` -> ``Bob Baker``), and the tally
followed only one link: ``bob``'s votes were credited to ``Bob B``, which had
just left the results list, so they counted toward no one.

ELEC2-43 — the screen keeps a merge inside one contest (W50-30), but the
service did not, so a direct call could move a write-in's votes into another
position, where neither contest counted them.
"""

import uuid

import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.election import Candidate
from app.services.election_service import ElectionService
from tests.test_election_enhancements import EnhancementSetup

pytestmark = [pytest.mark.integration]


def _counts(results, position="Chief"):
    contest = next(p for p in results.results_by_position if p.position == position)
    return contest, {c.candidate_name: c.vote_count for c in contest.candidates}


class TestWriteInMergeChain(EnhancementSetup):
    async def _merge(self, svc, election_id, org_id, user_id, sources, target):
        return await svc.merge_write_in_candidates(
            election_id=uuid.UUID(election_id),
            organization_id=uuid.UUID(org_id),
            source_candidate_ids=sources,
            target_candidate_id=target,
            merged_by=user_id,
        )

    async def test_merging_a_write_in_that_has_variants_keeps_their_votes(
        self, db_session: AsyncSession, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        election_id = await self._insert_election(
            db_session, org_id, user_id, status="open", allow_write_ins=True
        )
        nominee = await self._insert_candidate(db_session, election_id, "Bob Baker")
        first = await self._insert_candidate(
            db_session, election_id, "Bob B", is_write_in=True
        )
        second = await self._insert_candidate(
            db_session, election_id, "bob", is_write_in=True
        )
        svc = ElectionService(db_session)
        await self._record_ballots(
            svc,
            election_id,
            org_id,
            user_id,
            [
                {"candidate_id": nominee, "count": 1},
                {"candidate_id": first, "count": 2},
                {"candidate_id": second, "count": 3},
            ],
        )

        merged, err = await self._merge(
            svc, election_id, org_id, user_id, [second], first
        )
        assert err is None, err
        # "Bob B" now carries a variant, and is itself merged into the nominee.
        merged, err = await self._merge(
            svc, election_id, org_id, user_id, [first], nominee
        )
        assert err is None, err

        results = await svc.get_election_results(
            uuid.UUID(election_id),
            uuid.UUID(org_id),
            _internal_bypass_visibility=True,
        )
        contest, counts = _counts(results)
        assert counts == {"Bob Baker": 6}
        assert contest.total_votes == 6

    async def test_a_chain_stored_before_the_fix_counts_as_it_did(
        self, db_session: AsyncSession, setup_org_and_users
    ):
        # Devin, on this pull request: recounting a stored chain on read would
        # change a closed election's winner with no results revision, while
        # the minutes keep the filed result. The fix re-points variants when
        # the merge is made, which is stamped; a chain already stored keeps
        # its count until the owner decides on an audited correction.
        org_id, user_id, _ = setup_org_and_users
        election_id = await self._insert_election(
            db_session, org_id, user_id, status="open", allow_write_ins=True
        )
        nominee = await self._insert_candidate(db_session, election_id, "Bob Baker")
        first = await self._insert_candidate(
            db_session, election_id, "Bob B", is_write_in=True
        )
        second = await self._insert_candidate(
            db_session, election_id, "bob", is_write_in=True
        )
        svc = ElectionService(db_session)
        await self._record_ballots(
            svc,
            election_id,
            org_id,
            user_id,
            [
                {"candidate_id": nominee, "count": 1},
                {"candidate_id": first, "count": 2},
                {"candidate_id": second, "count": 3},
            ],
        )
        for source, target in ((second, first), (first, nominee)):
            await db_session.execute(
                update(Candidate)
                .where(Candidate.id == source)
                .values(merged_into_candidate_id=target)
            )
        await db_session.flush()

        results = await svc.get_election_results(
            uuid.UUID(election_id),
            uuid.UUID(org_id),
            _internal_bypass_visibility=True,
        )
        _, counts = _counts(results)
        assert counts == {"Bob Baker": 3}

    async def test_merging_repoints_the_variants_already_merged_in(
        self, db_session: AsyncSession, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        election_id = await self._insert_election(
            db_session, org_id, user_id, status="open", allow_write_ins=True
        )
        nominee = await self._insert_candidate(db_session, election_id, "Bob Baker")
        first = await self._insert_candidate(
            db_session, election_id, "Bob B", is_write_in=True
        )
        second = await self._insert_candidate(
            db_session, election_id, "bob", is_write_in=True
        )
        svc = ElectionService(db_session)

        _, err = await self._merge(svc, election_id, org_id, user_id, [second], first)
        assert err is None, err
        _, err = await self._merge(svc, election_id, org_id, user_id, [first], nominee)
        assert err is None, err

        rows = await db_session.execute(
            Candidate.__table__.select().where(Candidate.id.in_([first, second]))
        )
        targets = {r.id: r.merged_into_candidate_id for r in rows}
        assert targets == {first: nominee, second: nominee}

    async def test_a_write_in_cannot_be_merged_into_another_contest(
        self, db_session: AsyncSession, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        election_id = await self._insert_election(
            db_session,
            org_id,
            user_id,
            status="open",
            allow_write_ins=True,
            positions='["Chief", "Secretary"]',
        )
        secretary = await self._insert_candidate(
            db_session, election_id, "Sam Secretary", position="Secretary"
        )
        variant = await self._insert_candidate(
            db_session, election_id, "sam", is_write_in=True
        )
        svc = ElectionService(db_session)

        merged, err = await self._merge(
            svc, election_id, org_id, user_id, [variant], secretary
        )

        assert merged == 0
        assert err is not None
        assert "same contest" in err

    async def test_a_merge_within_one_contest_is_still_allowed(
        self, db_session: AsyncSession, setup_org_and_users
    ):
        org_id, user_id, _ = setup_org_and_users
        election_id = await self._insert_election(
            db_session,
            org_id,
            user_id,
            status="open",
            allow_write_ins=True,
            positions='["Chief", "Secretary"]',
        )
        secretary = await self._insert_candidate(
            db_session, election_id, "Sam Secretary", position="Secretary"
        )
        variant = await self._insert_candidate(
            db_session, election_id, "sam", is_write_in=True, position="Secretary"
        )
        svc = ElectionService(db_session)

        merged, err = await self._merge(
            svc, election_id, org_id, user_id, [variant], secretary
        )

        assert err is None, err
        assert merged == 1
