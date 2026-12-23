"""Who took, left or was given a seat on an apparatus night is audited
(owner decision, AP2-30)."""

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from tests import test_apparatus_event_seat_requests as seat_requests
from tests.clock_support import reread_each_test
from tests.test_apparatus_event_service import _clock, _Http, _scheduled, _seat

pytestmark = pytest.mark.integration

# The seats module's HTTP harness.
bench = seat_requests.bench
_reread_service_clock = reread_each_test("tests.test_apparatus_event_service", _clock)

SIGNUP = ("apparatus_events.view", "apparatus_events.signup")
MANAGE = ("apparatus_events.view", "apparatus_events.manage")


async def _rows(db, seat_id: str):
    rows = (
        await db.scalars(
            select(AuditLog)
            .where(AuditLog.event_type.like("apparatus_event_seat_%"))
            .order_by(AuditLog.id)
        )
    ).all()
    return [
        (
            r.event_type,
            str(r.user_id),
            r.event_data["assigned_user_id"],
            r.event_data["previous_user_id"],
        )
        for r in rows
        if r.event_data.get("seat_id") == seat_id
    ]


async def _night(http: _Http) -> tuple[str, str]:
    _t, _s, (event_id,) = await _scheduled(http.w, http.db)
    seat_id = (await _seat(http.w, event_id, "Santa")).id
    await http.db.commit()
    return event_id, seat_id


async def test_claiming_then_leaving_a_seat_is_recorded(bench: _Http):
    event_id, seat_id = await _night(bench)
    santa = bench.w.ids["santa"]
    url = f"/apparatus-events/events/{event_id}/seats/{seat_id}"
    await bench.act_as("santa", *SIGNUP)

    assert (await bench.call("POST", f"{url}/claim")).status_code == 200
    assert (await bench.call("POST", f"{url}/release")).status_code == 200

    assert await _rows(bench.db, seat_id) == [
        ("apparatus_event_seat_claimed", santa, santa, None),
        ("apparatus_event_seat_released", santa, None, santa),
    ]


async def test_an_assignment_names_who_gave_the_seat_and_who_had_it(
    bench: _Http,
):
    event_id, seat_id = await _night(bench)
    ids = bench.w.ids
    url = f"/apparatus-events/events/{event_id}/seats/{seat_id}/assignment"
    await bench.act_as("coordinator", *MANAGE)

    for member in ("santa", "elf"):
        answer = await bench.call("PUT", url, json={"user_id": ids[member]})
        assert answer.status_code == 200, answer.text

    assert await _rows(bench.db, seat_id) == [
        ("apparatus_event_seat_assigned", ids["coordinator"], ids["santa"], None),
        ("apparatus_event_seat_released", ids["coordinator"], None, ids["santa"]),
        ("apparatus_event_seat_assigned", ids["coordinator"], ids["elf"], None),
    ]


async def test_a_refused_claim_records_nothing(bench: _Http):
    event_id, seat_id = await _night(bench)
    url = f"/apparatus-events/events/{event_id}/seats/{seat_id}/claim"
    await bench.act_as("santa", *SIGNUP)
    assert (await bench.call("POST", url)).status_code == 200
    await bench.act_as("elf", *SIGNUP)

    assert (await bench.call("POST", url)).status_code >= 400

    assert len(await _rows(bench.db, seat_id)) == 1
