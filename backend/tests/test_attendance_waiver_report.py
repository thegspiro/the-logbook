"""The waiver report and its CSV export, for each workflow's managers.

Owner decisions of 2026-12-15: the training report takes ``training.manage``
and the meetings report ``meetings.manage``; neither carries the member's
reason or category, which can be medical. A row is the member, the session,
its dates, the outcome and who decided it.
"""

import csv
import io
from contextlib import asynccontextmanager
from datetime import date
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.models.attendance_waiver import (
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.audit import AuditLog
from app.services.attendance_waiver_report import (
    AttendanceWaiverReport,
    ReportFilters,
)
from app.utils.csv_export import UTF8_BOM
from tests.test_attendance_waiver_endpoints import _APP, _CURRENT
from tests.waiver_request_support import (
    assign,
    load,
    make_member,
    make_org,
    make_position,
    uid,
    utc,
)

pytestmark = pytest.mark.integration

TRAINING = "/api/v1/training/waivers/requests/report"
MEETINGS = "/api/v1/meetings/waiver-requests/report"
EXPORTED = "attendance_waiver_report_exported"
VIEWED = "attendance_waiver_report_viewed"
REASON = "Recovering from knee surgery"
CATEGORY = "Medical"


EXPORT_SESSION = "app.api.v1.endpoints.attendance_waiver_requests.async_session_factory"


@pytest.fixture
def export_sessions(db_session, monkeypatch):
    """The export streams from a session of its own; here that is the test's
    session, so it sees the rows the test wrote. Records each one opened."""
    opened = []

    @asynccontextmanager
    async def factory():
        opened.append(db_session)
        yield db_session

    monkeypatch.setattr(EXPORT_SESSION, factory)
    return opened


@pytest.fixture
def as_user(db_session, export_sessions):
    _CURRENT["db"] = db_session

    def client(user) -> AsyncClient:
        _CURRENT["user"] = user
        return AsyncClient(transport=ASGITransport(app=_APP), base_url="http://test")

    yield client
    _CURRENT.clear()


def _request(
    org_id: str,
    user_id: str,
    *,
    workflow: AttendanceWaiverWorkflow = AttendanceWaiverWorkflow.TRAINING_SESSION,
    title: str = "Company Drill",
    start=None,
    status: AttendanceWaiverStatus = AttendanceWaiverStatus.PENDING,
    decided_by=None,
    decided_at=None,
    chief_override: bool = False,
) -> AttendanceWaiverRequest:
    start = start or utc(2026, 11, 20, 23)
    return AttendanceWaiverRequest(
        id=uid(),
        organization_id=org_id,
        workflow=workflow,
        user_id=user_id,
        event_id=None,
        event_title_snapshot=title,
        event_start_snapshot=start,
        session_date=start.date(),
        status=status,
        category=CATEGORY,
        reason=REASON,
        submitted_at=utc(2026, 11, 1, 14),
        decided_at=decided_at,
        decided_by=decided_by,
        chief_override=chief_override,
    )


@pytest.fixture
async def dept(db_session):
    """A department with training and meeting managers, a plain member, a
    handful of requests in each workflow, and another department's request."""
    org_id = await make_org(db_session)
    training_pos = await make_position(
        db_session, org_id, "Training Admin", permissions=["training.manage"]
    )
    meetings_pos = await make_position(
        db_session, org_id, "Secretary", permissions=["meetings.manage"]
    )
    trainer_id = await make_member(db_session, org_id, "Trainer")
    secretary_id = await make_member(db_session, org_id, "Secretary")
    member_id = await make_member(db_session, org_id, "Avery")
    await assign(db_session, trainer_id, training_pos)
    await assign(db_session, secretary_id, meetings_pos)

    other_org = await make_org(db_session)
    outsider_id = await make_member(db_session, other_org, "Outsider")

    rows = [
        # 2026-11-20 23:00Z is 18:00 in New York, the department's clock.
        _request(org_id, member_id, title="Pump Drill"),
        _request(
            org_id,
            member_id,
            title="Ladder Drill",
            start=utc(2026, 12, 5, 15),
            status=AttendanceWaiverStatus.APPROVED,
            decided_by=trainer_id,
            decided_at=utc(2026, 11, 3, 16, 30),
            chief_override=True,
        ),
        _request(
            org_id,
            member_id,
            title="Hose Drill",
            start=utc(2026, 10, 2, 22),
            status=AttendanceWaiverStatus.DENIED,
            decided_by=trainer_id,
            decided_at=utc(2026, 9, 30, 12),
        ),
        _request(
            org_id,
            member_id,
            workflow=AttendanceWaiverWorkflow.BUSINESS_MEETING,
            title="Monthly Business Meeting",
        ),
        _request(other_org, outsider_id, title="Elsewhere Drill"),
    ]
    db_session.add_all(rows)
    await db_session.flush()
    return SimpleNamespace(
        org_id=org_id,
        trainer=await load(db_session, trainer_id),
        secretary=await load(db_session, secretary_id),
        member=await load(db_session, member_id),
    )


async def _get(as_user, who, url, **params):
    async with as_user(who) as client:
        return await client.get(url, params=params)


class TestTheTrainingReport:
    async def test_it_lists_the_departments_training_requests_latest_first(
        self, as_user, dept
    ):
        resp = await _get(as_user, dept.trainer, TRAINING)
        assert resp.status_code == 200, resp.text
        body = resp.json()

        assert body["total"] == 3
        assert [r["event_title"] for r in body["items"]] == [
            "Ladder Drill",
            "Pump Drill",
            "Hose Drill",
        ]
        ladder = body["items"][0]
        assert ladder["member_name"] == "Avery Member"
        assert ladder["status"] == "approved"
        assert ladder["chief_override"] is True
        assert ladder["decided_by_name"] == "Trainer Member"
        assert ladder["session_date"] == "2026-12-05"

    async def test_it_carries_neither_reason_nor_category(self, as_user, dept):
        resp = await _get(as_user, dept.trainer, TRAINING)
        assert resp.status_code == 200, resp.text
        for row in resp.json()["items"]:
            assert "reason" not in row
            assert "category" not in row
        assert REASON not in resp.text
        assert CATEGORY not in resp.text

    async def test_it_filters_on_session_date_inclusive_and_status(self, as_user, dept):
        november = await _get(
            as_user,
            dept.trainer,
            TRAINING,
            date_from="2026-11-20",
            date_to="2026-12-05",
        )
        assert [r["event_title"] for r in november.json()["items"]] == [
            "Ladder Drill",
            "Pump Drill",
        ]
        denied = await _get(as_user, dept.trainer, TRAINING, status="denied")
        assert [r["event_title"] for r in denied.json()["items"]] == ["Hose Drill"]

    async def test_a_range_that_ends_before_it_starts_is_refused(self, as_user, dept):
        resp = await _get(
            as_user,
            dept.trainer,
            TRAINING,
            date_from="2026-12-01",
            date_to="2026-11-01",
        )
        assert resp.status_code == 400
        assert "start date" in resp.json()["detail"]

    async def test_it_pages_with_the_whole_total(self, as_user, dept):
        first = (await _get(as_user, dept.trainer, TRAINING, limit=2)).json()
        rest = (await _get(as_user, dept.trainer, TRAINING, skip=2, limit=2)).json()
        assert first["total"] == rest["total"] == 3
        assert len(first["items"]) == 2
        assert [r["event_title"] for r in rest["items"]] == ["Hose Drill"]

    @pytest.mark.parametrize("who", ["member", "secretary"])
    async def test_it_needs_training_manage(self, as_user, dept, who):
        for url in (TRAINING, f"{TRAINING}/export"):
            resp = await _get(as_user, getattr(dept, who), url)
            assert resp.status_code == 403, url


class TestTheMeetingsReport:
    async def test_it_lists_only_business_meeting_requests(self, as_user, dept):
        resp = await _get(as_user, dept.secretary, MEETINGS)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert body["items"][0]["event_title"] == "Monthly Business Meeting"
        assert "reason" not in body["items"][0]

    @pytest.mark.parametrize("who", ["member", "trainer"])
    async def test_it_needs_meetings_manage(self, as_user, dept, who):
        for url in (MEETINGS, f"{MEETINGS}/export"):
            resp = await _get(as_user, getattr(dept, who), url)
            assert resp.status_code == 403, url


class TestTheExport:
    async def test_it_writes_the_report_on_the_departments_clock(self, as_user, dept):
        resp = await _get(as_user, dept.trainer, f"{TRAINING}/export")
        assert resp.status_code == 200, resp.text
        assert resp.headers["content-type"].startswith("text/csv")
        assert "training_waiver_requests.csv" in resp.headers["content-disposition"]
        assert resp.headers["cache-control"] == "no-store"

        rows = list(csv.reader(io.StringIO(resp.text.removeprefix(UTF8_BOM))))
        assert rows[0] == [
            "Member",
            "Session",
            "Session date",
            "Session start",
            "Status",
            "Submitted",
            "Decided by",
            "Decided",
        ]
        assert rows[1] == [
            "Avery Member",
            "Ladder Drill",
            "2026-12-05",
            "2026-12-05 10:00",
            "Approved (Chief override)",
            # Daylight time ended at 02:00 that morning: 14:00Z is 09:00 EST.
            "2026-11-01 09:00",
            "Trainer Member",
            "2026-11-03 11:30",
        ]
        assert rows[2][1:5] == [
            "Pump Drill",
            "2026-11-20",
            "2026-11-20 18:00",
            "Pending",
        ]
        assert rows[2][6:] == ["", ""]
        assert len(rows) == 4
        assert REASON not in resp.text
        assert CATEGORY not in resp.text

    async def test_it_takes_the_same_filters(self, as_user, dept):
        resp = await _get(as_user, dept.trainer, f"{TRAINING}/export", status="denied")
        assert resp.status_code == 200, resp.text
        rows = list(csv.reader(io.StringIO(resp.text.removeprefix(UTF8_BOM))))
        assert [r[1] for r in rows[1:]] == ["Hose Drill"]

    async def test_a_name_that_looks_like_a_formula_is_neutralized(
        self, as_user, dept, db_session
    ):
        hostile_id = await make_member(db_session, dept.org_id, "=HYPERLINK(1)")
        db_session.add(_request(dept.org_id, hostile_id, title="+Drill"))
        await db_session.flush()

        resp = await _get(as_user, dept.trainer, f"{TRAINING}/export")
        assert resp.status_code == 200, resp.text
        cells = [
            c
            for row in csv.reader(io.StringIO(resp.text.removeprefix(UTF8_BOM)))
            for c in row
        ]
        assert "=HYPERLINK(1) Member" not in cells
        assert "+Drill" not in cells
        assert not any(c.startswith(("=", "+")) for c in cells)

    async def test_the_export_is_audited_without_naming_anyone(
        self, as_user, dept, db_session
    ):
        resp = await _get(
            as_user, dept.secretary, f"{MEETINGS}/export", date_from="2026-11-01"
        )
        assert resp.status_code == 200, resp.text
        assert "meeting_waiver_requests.csv" in resp.headers["content-disposition"]

        events = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == EXPORTED,
                        AuditLog.user_id == str(dept.secretary.id),
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(events) == 1
        data = events[0].event_data
        assert data["workflow"] == "business_meeting"
        assert data["record_count"] == 1
        assert data["filters"] == {
            "date_from": "2026-11-01",
            "date_to": None,
            "status": None,
        }
        assert "Avery" not in str(data)

    async def test_each_page_read_is_audited_with_its_request_ids(
        self, as_user, dept, db_session
    ):
        """Report generation is logged data access (SECURITY.md, Data
        Access): one event per page read, naming the request ids shown and
        never a member or the text of a request."""
        resp = await _get(
            as_user, dept.trainer, TRAINING, status="approved", skip=0, limit=10
        )
        assert resp.status_code == 200, resp.text
        events = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == VIEWED,
                        AuditLog.user_id == str(dept.trainer.id),
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(events) == 1
        data = events[0].event_data
        assert data["workflow"] == "training_session"
        assert data["filters"] == {
            "date_from": None,
            "date_to": None,
            "status": "approved",
        }
        assert data["skip"] == 0
        assert data["limit"] == 10
        assert data["total"] == 1
        assert data["request_ids"] == [resp.json()["items"][0]["id"]]
        assert data["record_count"] == 1
        assert "Avery" not in str(data)
        assert REASON not in str(data)


class TestTheExportStreams:
    """Codex security review of #5289: the export read every matching row
    into memory before sending a byte. It now streams in batches, from a
    session of its own, after the audit event is committed."""

    async def test_it_reads_in_batches(self, dept, db_session):
        report = AttendanceWaiverReport(
            db_session, AttendanceWaiverWorkflow.TRAINING_SESSION
        )
        chunks = [
            chunk
            async for chunk in report.export_chunks(
                dept.org_id, ReportFilters(), ZoneInfo("UTC"), batch_size=2
            )
        ]
        # The header, then three requests in a batch of two and one of one.
        assert len(chunks) == 3
        assert chunks[0].startswith("Member,Session,")
        assert chunks[1].count("\n") == 2
        assert chunks[2].count("\n") == 1
        titles = [
            r[1]
            for r in csv.reader(io.StringIO("".join(chunks).removeprefix(UTF8_BOM)))
        ][1:]
        assert titles == ["Ladder Drill", "Pump Drill", "Hose Drill"]

    async def test_the_route_streams_from_its_own_session(
        self, as_user, dept, export_sessions, monkeypatch
    ):
        monkeypatch.setattr(
            "app.services.attendance_waiver_report.EXPORT_BATCH_SIZE", 1
        )
        resp = await _get(as_user, dept.trainer, f"{TRAINING}/export")
        assert resp.status_code == 200, resp.text
        assert len(export_sessions) == 1
        titles = [
            r[1] for r in csv.reader(io.StringIO(resp.text.removeprefix(UTF8_BOM)))
        ][1:]
        assert titles == ["Ladder Drill", "Pump Drill", "Hose Drill"]

    async def test_the_audit_is_committed_before_the_file_is_read(
        self, as_user, dept, db_session, monkeypatch
    ):
        order = []
        real_commit = db_session.commit

        async def commit():
            order.append("commit")
            await real_commit()

        real_chunks = AttendanceWaiverReport.export_chunks

        def chunks(self, *args, **kwargs):
            order.append("stream")
            return real_chunks(self, *args, **kwargs)

        monkeypatch.setattr(db_session, "commit", commit)
        monkeypatch.setattr(AttendanceWaiverReport, "export_chunks", chunks)
        resp = await _get(as_user, dept.trainer, f"{TRAINING}/export")
        assert resp.status_code == 200, resp.text
        assert order[:2] == ["commit", "stream"]


def test_filters_refuse_a_backwards_range():
    with pytest.raises(ValueError, match="start date"):
        ReportFilters(date_from=date(2026, 12, 2), date_to=date(2026, 12, 1))
