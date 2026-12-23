"""The colleague a two-way exchange names answers it before any officer does.

Owner decision 2026-12-16 (SCH2-87): the request reaches an officer only once
the colleague accepts, and declining closes it.
"""

import uuid
from datetime import date, timedelta
from typing import Any
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app.models.notification import NotificationLog
from app.models.training import ShiftAssignment, ShiftSwapRequest, SwapRequestStatus
from app.models.user import User
from app.services.scheduling_service import SWAP_REQUESTS_URL, SchedulingService
from tests.test_shift_exchange_qualification import (
    _exchange,
    _seat,
    _shift,
    department,
)

pytestmark = [pytest.mark.integration]

__all__ = ["department"]


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    monkeypatch.setattr(
        "app.services.scheduling_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


@pytest.fixture
async def exchange(db_session, department) -> dict[str, Any]:
    """Two engineers' driver seats, with an exchange asked for. The first
    shift's officer is the lieutenant."""
    org_id, m = department
    svc = SchedulingService(db_session)
    a = await _shift(svc, org_id, m["manager"], 3)
    b = await _shift(svc, org_id, m["manager"], 4)
    mine = await _seat(svc, org_id, a, m["engineer"], m["manager"], "driver")
    theirs = await _seat(svc, org_id, b, m["engineer2"], m["manager"], "driver")
    await _seat(svc, org_id, a, m["lieutenant"], m["manager"], "officer")
    a.shift_officer_id = m["lieutenant"]
    await db_session.commit()
    swap, err = await _exchange(svc, org_id, m["engineer"], a, m["engineer2"], b)
    assert err is None
    return {
        "svc": svc,
        "org": org_id,
        "m": m,
        "a": a,
        "b": b,
        "seats": (mine.id, theirs.id),
        "id": uuid.UUID(swap.id),
    }


async def _holders(db_session, seats) -> list[str]:
    rows = (
        await db_session.execute(
            select(ShiftAssignment.id, ShiftAssignment.user_id).where(
                ShiftAssignment.id.in_(seats)
            )
        )
    ).all()
    by_id = {str(row[0]): str(row[1]) for row in rows}
    return [by_id[str(seat)] for seat in seats]


async def _notices(db_session, user_id: str) -> list[NotificationLog]:
    return list(
        (
            await db_session.execute(
                select(NotificationLog).where(
                    NotificationLog.recipient_id == user_id,
                    NotificationLog.action_url == SWAP_REQUESTS_URL,
                )
            )
        ).scalars()
    )


async def test_the_colleague_is_asked_and_the_officer_is_not(db_session, exchange):
    m = exchange["m"]
    asked = await _notices(db_session, m["engineer2"])
    assert len(asked) == 1
    assert "Accept or decline it on your Requests tab" in asked[0].message
    assert await _notices(db_session, m["lieutenant"]) == []


async def test_an_unanswered_exchange_is_not_on_the_officers_list(exchange):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]

    officers, total = await svc.get_swap_requests(org, viewer_id=m["manager"])
    assert (officers, total) == ([], 0)

    for participant in ("engineer", "engineer2"):
        theirs, _ = await svc.get_swap_requests_for_user(org, m[participant])
        assert [row.id for row in theirs] == [str(exchange["id"])]
    # An officer who is in the exchange still sees it on the full list.
    own, _ = await svc.get_swap_requests(org, viewer_id=m["engineer2"])
    assert [row.id for row in own] == [str(exchange["id"])]


@pytest.mark.parametrize(
    "decision", [SwapRequestStatus.APPROVED, SwapRequestStatus.DENIED]
)
async def test_an_officer_cannot_decide_before_the_colleague(
    db_session, exchange, decision
):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]

    result, err = await svc.review_swap_request(
        exchange["id"], org, m["manager"], decision
    )

    assert result is None
    assert "has not accepted it yet" in err
    assert await _holders(db_session, exchange["seats"]) == [
        m["engineer"],
        m["engineer2"],
    ]


async def test_accepting_moves_nobody_and_sends_it_to_the_officers(
    db_session, exchange
):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]

    accepted, err = await svc.respond_to_swap_offer(
        exchange["id"], org, m["engineer2"], accept=True
    )

    assert err is None
    assert accepted.status == SwapRequestStatus.PENDING
    assert accepted.target_accepted_at is not None
    assert await _holders(db_session, exchange["seats"]) == [
        m["engineer"],
        m["engineer2"],
    ]
    officers, _ = await svc.get_swap_requests(org, viewer_id=m["manager"])
    assert [row.id for row in officers] == [str(exchange["id"])]
    told = await _notices(db_session, m["lieutenant"])
    assert ["Approve or deny it" in notice.message for notice in told] == [True]
    requester = await _notices(db_session, m["engineer"])
    assert ["An officer decides it next" in n.message for n in requester] == [True]

    reviewed, err = await svc.review_swap_request(
        exchange["id"], org, m["manager"], SwapRequestStatus.APPROVED
    )
    assert err is None
    assert reviewed.status == SwapRequestStatus.APPROVED
    assert await _holders(db_session, exchange["seats"]) == [
        m["engineer2"],
        m["engineer"],
    ]


async def test_accepting_twice_tells_the_officers_once(db_session, exchange):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    await svc.respond_to_swap_offer(exchange["id"], org, m["engineer2"], accept=True)

    result, err = await svc.respond_to_swap_offer(
        exchange["id"], org, m["engineer2"], accept=True
    )

    assert result is None
    assert err == "You already accepted this exchange"
    assert len(await _notices(db_session, m["lieutenant"])) == 1


@pytest.mark.parametrize("accepted_first", [False, True])
async def test_declining_closes_it(db_session, exchange, accepted_first):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    if accepted_first:
        await svc.respond_to_swap_offer(
            exchange["id"], org, m["engineer2"], accept=True
        )

    declined, err = await svc.respond_to_swap_offer(
        exchange["id"], org, m["engineer2"], accept=False
    )

    assert err is None
    assert declined.status == SwapRequestStatus.DENIED
    result, err = await svc.review_swap_request(
        exchange["id"], org, m["manager"], SwapRequestStatus.APPROVED
    )
    assert result is None
    assert err == "Swap request is no longer pending"


async def _officer_sees(exchange) -> tuple[list[str], bool]:
    """The officers' list, and whether opening the request by id finds it."""
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    rows, total = await svc.get_swap_requests(org, viewer_id=m["manager"])
    assert total == len(rows)
    found = await svc.get_swap_request_for_officer(exchange["id"], org, m["manager"])
    return [row.id for row in rows], found is not None


@pytest.mark.parametrize("accepted_first", [False, True])
async def test_one_declined_before_it_was_accepted_stays_with_the_two_members(
    exchange, accepted_first
):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    assert await _officer_sees(exchange) == ([], False)
    if accepted_first:
        await svc.respond_to_swap_offer(
            exchange["id"], org, m["engineer2"], accept=True
        )
    await svc.respond_to_swap_offer(exchange["id"], org, m["engineer2"], accept=False)

    seen = ([str(exchange["id"])], True) if accepted_first else ([], False)
    assert await _officer_sees(exchange) == seen
    for participant in ("engineer", "engineer2"):
        assert await svc.get_swap_request_for_officer(
            exchange["id"], org, m[participant]
        )


async def test_one_withdrawn_unanswered_stays_with_the_two_members(exchange):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    _, err = await svc.cancel_swap_request(exchange["id"], org, m["engineer"])
    assert err is None
    assert await _officer_sees(exchange) == ([], False)


@pytest.mark.parametrize("reviewer", ["manager", None])
async def test_one_an_officer_decided_before_colleagues_were_asked_is_kept(
    db_session, exchange, reviewer
):
    """The reviewer is NULL once that officer's account is deleted."""
    m = exchange["m"]
    swap = await db_session.get(ShiftSwapRequest, str(exchange["id"]))
    swap.status = SwapRequestStatus.DENIED
    swap.reviewed_by = m[reviewer] if reviewer else None
    await db_session.commit()
    assert await _officer_sees(exchange) == ([str(exchange["id"])], True)


@pytest.mark.parametrize("accepted_first", [False, True])
async def test_an_expiry_tells_the_officer_only_of_one_that_reached_them(
    db_session, exchange, accepted_first
):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    if accepted_first:
        await svc.respond_to_swap_offer(
            exchange["id"], org, m["engineer2"], accept=True
        )

    expired = await svc.expire_stale_swap_offers(
        org, today=exchange["a"].shift_date - timedelta(days=1)
    )

    assert expired == 1
    notices = (
        await db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.category == "shift_swap_expired"
            )
        )
    ).all()
    told = {str(notice.recipient_id): notice.message for notice in notices}
    assert (m["lieutenant"] in told) is accepted_first
    assert ("duty officer" in told[m["engineer"]]) is accepted_first
    assert m["engineer2"] in told


async def test_an_expiry_does_not_claim_an_officer_was_told_when_there_is_none(
    db_session, exchange
):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    await svc.respond_to_swap_offer(exchange["id"], org, m["engineer2"], accept=True)
    exchange["a"].shift_officer_id = None
    await db_session.commit()

    await svc.expire_stale_swap_offers(
        org, today=exchange["a"].shift_date - timedelta(days=1)
    )

    notices = (
        await db_session.scalars(
            select(NotificationLog).where(
                NotificationLog.category == "shift_swap_expired"
            )
        )
    ).all()
    told = {str(notice.recipient_id): notice.message for notice in notices}
    assert set(told) == {m["engineer"], m["engineer2"]}
    assert "duty officer" not in told[m["engineer"]]


@pytest.mark.parametrize("who", ["engineer", "manager"])
async def test_only_the_named_colleague_may_answer(exchange, who):
    result, err = await exchange["svc"].respond_to_swap_offer(
        exchange["id"], exchange["org"], exchange["m"][who], accept=True
    )
    assert result is None
    assert err == "This offer was not made to you"


async def test_an_exchange_that_no_longer_works_cannot_be_accepted(
    db_session, exchange
):
    svc, org, m = exchange["svc"], exchange["org"], exchange["m"]
    requester = await db_session.get(User, m["engineer"])
    requester.rank = "firefighter"
    await db_session.commit()

    result, err = await svc.respond_to_swap_offer(
        exchange["id"], org, m["engineer2"], accept=True
    )

    assert result is None
    assert "can no longer go ahead" in err


async def test_a_one_way_offer_still_completes_on_acceptance(db_session, department):
    org, m = department
    svc = SchedulingService(db_session)
    shift = await _shift(svc, org, m["manager"], 3)
    seat = await _seat(svc, org, shift, m["engineer"], m["manager"], "driver")
    offer, err = await svc.create_swap_request(
        org,
        m["engineer"],
        {"offering_shift_id": shift.id, "target_user_id": m["engineer2"]},
    )
    assert err is None
    assert offer.awaiting_target is False

    answered, err = await svc.respond_to_swap_offer(
        uuid.UUID(offer.id), org, m["engineer2"], accept=True
    )

    assert err is None
    assert answered.status == SwapRequestStatus.APPROVED
    assert await _holders(db_session, (seat.id,)) == [m["engineer2"]]
