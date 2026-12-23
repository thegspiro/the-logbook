"""Every change to the rank ladder leaves an audit entry.

A rank decides which seats its holders may take and, by its order, which
restricted inventory they see. Only a code rename was recorded; adding,
removing, retiring and reordering ranks, and changing their seats, were not.
"""

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from starlette.requests import Request

from app.api.v1.endpoints import operational_ranks as ep
from app.models.audit import AuditLog
from app.models.operational_rank import OperationalRank
from app.schemas.operational_rank import RankCreate, RankReorderRequest, RankUpdate

pytestmark = pytest.mark.integration


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/operational-ranks",
            "headers": [],
            "client": ("127.0.0.1", 1234),
        }
    )


@pytest.fixture
async def ladder(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    ranks = [
        OperationalRank(
            organization_id=org_id,
            rank_code=code,
            display_name=name,
            sort_order=order,
            eligible_positions=["officer"],
        )
        for order, (code, name) in enumerate(
            [("battalion_chief", "Battalion Chief"), ("sergeant", "Sergeant")]
        )
    ]
    db_session.add_all(ranks)
    await db_session.commit()
    caller = SimpleNamespace(
        id=admin_id,
        username="chief",
        organization_id=org_id,
        positions=[SimpleNamespace(permissions=["*"])],
        rank=None,
        status="active",
    )
    return SimpleNamespace(
        org=org_id, caller=caller, ids=[uuid.UUID(str(r.id)) for r in ranks]
    )


async def _entries(db, org_id):
    rows = await db.execute(
        select(AuditLog)
        .where(
            AuditLog.organization_id == org_id,
            AuditLog.event_type.like("operational_rank.%"),
        )
        .order_by(AuditLog.id)
    )
    return [(e.event_type, e.username, e.event_data) for e in rows.scalars().all()]


async def test_adding_a_rank_is_recorded(db_session, ladder):
    await ep.create_rank(
        request=_request(),
        data=RankCreate(rank_code="corporal", display_name="Corporal", sort_order=2),
        db=db_session,
        current_user=ladder.caller,
    )

    [(event, username, data)] = await _entries(db_session, ladder.org)
    assert (event, username) == ("operational_rank.created", "chief")
    assert (data["rank_code"], data["display_name"]) == ("corporal", "Corporal")


async def test_changing_a_ranks_seats_records_before_and_after(db_session, ladder):
    await ep.update_rank(
        request=_request(),
        rank_id=ladder.ids[0],
        data=RankUpdate(
            eligible_positions=["officer", "driver"], display_name="Battalion Chief"
        ),
        db=db_session,
        current_user=ladder.caller,
    )

    [(event, _, data)] = await _entries(db_session, ladder.org)
    assert event == "operational_rank.updated"
    # A field sent with its stored value is not a change.
    assert data["changes"] == {
        "eligible_positions": {"old": ["officer"], "new": ["officer", "driver"]}
    }


async def test_a_save_that_changes_nothing_is_not_recorded(db_session, ladder):
    await ep.update_rank(
        request=_request(),
        rank_id=ladder.ids[0],
        data=RankUpdate(display_name="Battalion Chief"),
        db=db_session,
        current_user=ladder.caller,
    )

    assert await _entries(db_session, ladder.org) == []


async def test_removing_a_rank_records_what_it_was(db_session, ladder):
    await ep.delete_rank(
        request=_request(),
        rank_id=ladder.ids[1],
        db=db_session,
        current_user=ladder.caller,
    )

    [(event, _, data)] = await _entries(db_session, ladder.org)
    assert event == "operational_rank.deleted"
    assert (data["rank_code"], data["display_name"]) == ("sergeant", "Sergeant")


async def test_reordering_records_the_new_order(db_session, ladder):
    first, second = ladder.ids
    await ep.reorder_ranks(
        request=_request(),
        data=RankReorderRequest(
            ranks=[
                {"id": str(second), "sort_order": 0},
                {"id": str(first), "sort_order": 1},
            ]
        ),
        db=db_session,
        current_user=ladder.caller,
    )

    [(event, _, data)] = await _entries(db_session, ladder.org)
    assert event == "operational_rank.reordered"
    assert data["order"] == ["sergeant", "battalion_chief"]
