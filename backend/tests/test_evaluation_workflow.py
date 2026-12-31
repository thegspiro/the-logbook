"""Evaluations driven over HTTP: drafting, the snapshot, who sees what, and the
forward-only workflow.

Covers who may draft (a manager assigns any evaluator holding
``evaluations.conduct``; a conductor drafts only for themselves; nobody
evaluates themselves), that every id resolves inside the caller's
department, that the evaluator never reads a self-evaluation before the
member submits it and the member never reads the evaluation before it is
released to them, and the figures the snapshot records.
"""

import json
import uuid
from collections.abc import AsyncGenerator, Awaitable, Callable
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import evaluations as endpoints
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.email_template import EmailTemplateType
from app.models.evaluation import (
    Evaluation,
    EvaluationPeriod,
    EvaluationStep,
    EvaluationTemplate,
    EvaluationTemplateVersion,
)
from app.models.event import Event, EventRSVP, EventType
from app.models.meeting import Meeting, MeetingAttendee
from app.models.member_position_term import sync_position_terms
from app.models.training import (
    RequirementFrequency,
    RequirementSource,
    RequirementType,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingSessionRequirement,
    TrainingStatus,
    TrainingType,
    TrainingWaiver,
)
from app.models.user import (
    MemberLeaveOfAbsence,
    MemberServicePeriod,
    User,
    user_positions,
)
from app.schemas.evaluation import TemplateDefinition
from app.services import evaluation_notice_service
from app.services.email_service import EmailService
from app.services.evaluation_notice_service import (
    EvaluationNoticeService,
    reminder_due,
)
from app.services.evaluation_service import EvaluationService
from app.utils.csv_export import UTF8_BOM

pytestmark = [pytest.mark.integration]

ClientFactory = Callable[..., Awaitable[AsyncClient]]

PERIOD = (date(2025, 1, 1), date(2025, 12, 31))
LEVELS = [{"value": v, "label": f"L{v}", "anchor": f"A{v}"} for v in range(1, 6)]
DEFINITION: dict[str, Any] = {
    "overall_mode": "weighted",
    "officer_ranks": ["captain"],
    "sections": [
        {
            "key": "core",
            "title": "Core",
            "items": [
                {
                    "key": "training",
                    "label": "Training",
                    "tool": "labeled_scale",
                    "levels": LEVELS,
                    "weight": 100,
                    "data_block": {
                        "source": "training.hours",
                        "scoring_rule": {
                            "bands": [
                                {"min": 0, "max": 10, "score": 2},
                                {"min": 10, "score": 4},
                            ]
                        },
                    },
                },
                {
                    "key": "meetings",
                    "label": "Meetings",
                    "tool": "narrative",
                    "include_in_self_evaluation": False,
                    "data_block": {"source": "events.meeting_attendance_pct"},
                },
            ],
        },
        {
            "key": "leadership",
            "title": "Leadership",
            "officer_only": True,
            "items": [
                {
                    "key": "lead",
                    "label": "Leads the crew",
                    "tool": "narrative",
                    "include_in_self_evaluation": False,
                    "data_block": {"source": "positions.held"},
                }
            ],
        },
    ],
}


def _step(key: str, kind: str, actor: str, due: int) -> dict:
    return {
        "key": key,
        "type": kind,
        "label": key.title(),
        "actor": {"kind": actor},
        "due_days": due,
    }


ANNUAL = {
    "steps": [
        _step("self_evaluation", "self_evaluation", "member", 14),
        _step("evaluator", "evaluator", "evaluator", 30),
        _step("member_acknowledgement", "member_acknowledgement", "member", 58),
    ]
}
WITH_CALIBRATION = {
    "steps": [
        _step("self_evaluation", "self_evaluation", "member", 14),
        _step("evaluator", "evaluator", "evaluator", 30),
        _step("calibration", "calibration", "view_all", 40),
        _step("member_acknowledgement", "member_acknowledgement", "member", 58),
    ]
}
INTERIM = {
    "steps": [
        _step("self_evaluation", "self_evaluation", "member", 14),
        _step("evaluator", "evaluator", "evaluator", 30),
    ]
}
# A rating of 2 is what the figures suggest for a member with no training
# hours, so the stock answer needs no justification.
EVALUATOR_ANSWERS = {
    "answers": {
        "training": {"rating": 2},
        "meetings": {"text": "Steady attendance."},
    }
}
SELF_ANSWERS = {"answers": {"training": {"rating": 5}}}


def _uid() -> str:
    return str(uuid.uuid4())


async def _org(db: AsyncSession) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Eval Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"eval-{org_id[:8]}"},
    )
    return org_id


async def _user(
    db: AsyncSession,
    org_id: str,
    permissions: list[str],
    *,
    rank: Optional[str] = None,
    hire_date: date = date(2015, 3, 1),
    position_kind: str = "office",
    position_name: Optional[str] = None,
) -> User:
    user_id, position_id = _uid(), _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status, `rank`, hire_date, member_class) "
            "VALUES (:id, :org, :un, 'Eval', :ln, :em, 'hashed', 'active', :rank, "
            ":hire, 'operational')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"eval-{user_id[:8]}",
            "ln": user_id[:6],
            "em": f"eval-{user_id[:8]}@test.example",
            "rank": rank,
            "hire": hire_date,
        },
    )
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions, kind) "
            "VALUES (:id, :org, :name, :slug, :perms, :kind)"
        ),
        {
            "id": position_id,
            "org": org_id,
            "name": position_name or f"Pos {position_id[:6]}",
            "slug": f"pos-{position_id[:8]}",
            "perms": json.dumps(permissions),
            "kind": position_kind,
        },
    )
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )
    # A Core insert, so the term the app would open is opened explicitly.
    await sync_position_terms(db, [(user_id, position_id)])
    user = await db.get(User, user_id)
    assert user is not None
    await db.refresh(user, ["positions"])
    return user


async def _template(
    db: AsyncSession,
    org_id: str,
    *,
    name: str = "Operational Annual",
    kind: str = "annual",
    workflow: Optional[dict] = None,
    definition: Optional[dict] = None,
    member_class: Optional[str] = None,
    member_status: Optional[str] = None,
) -> EvaluationTemplate:
    template = EvaluationTemplate(
        organization_id=org_id,
        name=name,
        kind=kind,
        member_class=member_class,
        member_status=member_status,
        is_active=True,
    )
    db.add(template)
    await db.flush()
    db.add(
        EvaluationTemplateVersion(
            organization_id=org_id,
            template_id=template.id,
            version_number=1,
            definition=definition or DEFINITION,
            workflow=workflow or ANNUAL,
            published_at=datetime(2025, 1, 1, tzinfo=timezone.utc),
        )
    )
    await db.flush()
    return template


async def _period(
    db: AsyncSession, org_id: str, *, closed: bool = False
) -> EvaluationPeriod:
    period = EvaluationPeriod(
        organization_id=org_id,
        name=f"2025 Annual {_uid()[:4]}",
        start_date=PERIOD[0],
        end_date=PERIOD[1],
        is_closed=closed,
    )
    db.add(period)
    await db.flush()
    return period


@pytest.fixture
async def make_client(db_session: AsyncSession) -> AsyncGenerator[ClientFactory]:
    opened: list[AsyncClient] = []

    async def factory(user: User) -> AsyncClient:
        app = FastAPI()
        app.include_router(endpoints.router, prefix="/evaluations")
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[get_db] = lambda: db_session
        client = AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://test",
        )
        opened.append(client)
        return client

    yield factory
    for client in opened:
        await client.aclose()


class _Dept:
    """A department with a Chief (manage, conduct and view_all, as seeded), a
    conductor, a member and a reader who holds view_all alone."""

    def __init__(self, db, org, manager, evaluator, member, reader, period, template):
        self.db = db
        self.org = org
        self.manager = manager
        self.evaluator = evaluator
        self.member = member
        self.reader = reader
        self.period = period
        self.template = template


@pytest.fixture
async def dept(db_session: AsyncSession) -> _Dept:
    org = await _org(db_session)
    manager = await _user(
        db_session,
        org,
        ["evaluations.manage", "evaluations.conduct", "evaluations.view_all"],
    )
    evaluator = await _user(db_session, org, ["evaluations.conduct"])
    member = await _user(db_session, org, [])
    reader = await _user(db_session, org, ["evaluations.view_all"])
    period = await _period(db_session, org)
    template = await _template(db_session, org)
    return _Dept(db_session, org, manager, evaluator, member, reader, period, template)


async def _draft(
    client: AsyncClient, dept: _Dept, *, member: Optional[User] = None, **extra
) -> dict:
    response = await client.post(
        "/evaluations",
        json={
            "member_id": (member or dept.member).id,
            "period_id": dept.period.id,
            "evaluator_id": dept.evaluator.id,
            **extra,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _set_today(monkeypatch, day: date) -> None:
    from app.services import evaluation_service

    monkeypatch.setattr(evaluation_service, "today_in", lambda tz: day)


class TestDrafting:
    async def test_draft_opens_the_parallel_steps_and_records_the_figures(
        self, dept: _Dept, make_client: ClientFactory
    ):
        dept.db.add_all(
            [
                TrainingRecord(
                    organization_id=dept.org,
                    user_id=dept.member.id,
                    course_name=name,
                    training_type=TrainingType.CONTINUING_EDUCATION,
                    hours_completed=hours,
                    status=TrainingStatus.COMPLETED,
                    completion_date=done,
                )
                for name, hours, done in (
                    ("Pump ops", 6, date(2025, 3, 4)),
                    ("Ladders", 5.5, date(2025, 9, 9)),
                    # Outside the period: not counted.
                    ("Last year", 40, date(2024, 12, 30)),
                )
            ]
        )
        await dept.db.flush()
        detail = await _draft(await make_client(dept.manager), dept)

        assert [(s["key"], s["status"]) for s in detail["steps"]] == [
            ("self_evaluation", "open"),
            ("evaluator", "open"),
            ("member_acknowledgement", "pending"),
        ]
        assert [s["due_date"] for s in detail["steps"]] == [
            "2026-01-14",
            "2026-01-30",
            "2026-02-27",
        ]
        assert detail["data"]["training.hours"] == {
            "available": True,
            "value": 11.5,
            "breakdown": "2 training records: Continuing Education 11.5 h",
        }
        assert [s["key"] for s in detail["sources"]] == [
            "training.hours",
            "events.meeting_attendance_pct",
        ]
        assert detail["sources"][0]["unit"] == "hours"
        assert detail["suggested_scores"] == {"training": 4}
        assert [s["key"] for s in detail["definition"]["sections"]] == ["core"]
        assert (detail["coverage_start"], detail["coverage_end"]) == (
            "2025-01-01",
            "2025-12-31",
        )

    async def test_an_officer_gets_the_officer_sections(
        self, dept: _Dept, make_client: ClientFactory
    ):
        captain = await _user(
            dept.db, dept.org, [], rank="captain", position_name="Safety Officer"
        )
        # Assigned during the period; a seat taken after it ended is not listed.
        await dept.db.execute(
            text(
                "UPDATE member_position_terms SET started_at = :at WHERE user_id = :u"
            ),
            {"at": datetime(2025, 6, 1, tzinfo=timezone.utc), "u": captain.id},
        )
        detail = await _draft(await make_client(dept.manager), dept, member=captain)

        assert detail["includes_officer_sections"] is True
        assert [s["key"] for s in detail["definition"]["sections"]] == [
            "core",
            "leadership",
        ]
        assert detail["data"]["positions.held"]["value"] == [
            {"label": "Safety Officer"}
        ]

    async def test_positions_held_lists_every_seat_held_during_the_period(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """A seat given up mid-period is listed; one given up before it is not."""
        captain = await _user(
            dept.db, dept.org, [], rank="captain", position_name="Safety Officer"
        )
        history = await _user(dept.db, dept.org, [], position_name="Historian")
        before = await _user(dept.db, dept.org, [], position_name="Old Board")
        for holder, started, ended in (
            (history, datetime(2024, 6, 1), datetime(2025, 4, 30)),
            (before, datetime(2023, 1, 1), datetime(2024, 12, 31)),
        ):
            position_id = holder.positions[0].id
            await dept.db.execute(
                user_positions.delete().where(user_positions.c.user_id == holder.id)
            )
            await dept.db.execute(
                text(
                    "UPDATE member_position_terms SET user_id = :u, "
                    "started_at = :s, ended_at = :e WHERE position_id = :p"
                ),
                {
                    "u": captain.id,
                    "s": started.replace(tzinfo=timezone.utc),
                    "e": ended.replace(tzinfo=timezone.utc),
                    "p": position_id,
                },
            )
        await dept.db.execute(
            text(
                "UPDATE member_position_terms SET started_at = :at "
                "WHERE user_id = :u AND ended_at IS NULL"
            ),
            {"at": datetime(2025, 6, 1, tzinfo=timezone.utc), "u": captain.id},
        )
        detail = await _draft(await make_client(dept.manager), dept, member=captain)

        assert detail["data"]["positions.held"] == {
            "available": True,
            "value": [{"label": "Historian"}, {"label": "Safety Officer"}],
            "note": "Positions held at any time during the period.",
        }

    async def test_a_member_who_joined_mid_year_is_measured_from_the_next_full_month(
        self, dept: _Dept, make_client: ClientFactory
    ):
        late = await _user(dept.db, dept.org, [], hire_date=date(2025, 11, 14))
        detail = await _draft(await make_client(dept.manager), dept, member=late)
        assert (detail["coverage_start"], detail["coverage_end"]) == (
            "2025-12-01",
            "2025-12-31",
        )

    async def test_a_conductor_drafts_only_for_themselves(
        self, dept: _Dept, make_client: ClientFactory
    ):
        client = await make_client(dept.evaluator)
        other = await _user(dept.db, dept.org, ["evaluations.conduct"])
        response = await client.post(
            "/evaluations",
            json={
                "member_id": dept.member.id,
                "period_id": dept.period.id,
                "evaluator_id": other.id,
            },
        )
        assert response.status_code == 403
        response = await client.post(
            "/evaluations",
            json={"member_id": dept.member.id, "period_id": dept.period.id},
        )
        assert response.status_code == 201
        assert response.json()["evaluator"]["id"] == dept.evaluator.id

    @pytest.mark.parametrize(
        "case",
        ["self", "no_conduct", "duplicate", "closed", "foreign_member", "late_joiner"],
    )
    async def test_refusals(self, case: str, dept: _Dept, make_client: ClientFactory):
        client = await make_client(dept.manager)
        body: dict[str, Any] = {
            "member_id": dept.member.id,
            "period_id": dept.period.id,
            "evaluator_id": dept.evaluator.id,
        }
        if case == "self":
            body["evaluator_id"] = dept.member.id
            expected = "cannot evaluate themselves"
        elif case == "no_conduct":
            body["evaluator_id"] = dept.reader.id
            expected = "not able to conduct evaluations"
        elif case == "duplicate":
            await _draft(client, dept)
            expected = "already has an evaluation"
        elif case == "closed":
            body["period_id"] = (await _period(dept.db, dept.org, closed=True)).id
            expected = "is closed"
        elif case == "foreign_member":
            body["member_id"] = (await _user(dept.db, await _org(dept.db), [])).id
            expected = "Member not found"
        else:
            body["member_id"] = (
                await _user(dept.db, dept.org, [], hire_date=date(2025, 12, 2))
            ).id
            expected = "served no full month"
        response = await client.post("/evaluations", json=body)
        assert response.status_code == 400, response.text
        assert expected in response.json()["detail"]

    async def test_the_most_specific_template_wins_and_a_tie_is_refused(
        self, dept: _Dept, make_client: ClientFactory
    ):
        specific = await _template(
            dept.db, dept.org, name="Operational Regular", member_class="operational"
        )
        client = await make_client(dept.manager)
        detail = await _draft(client, dept)
        assert detail["template_name"] == specific.name

        await _template(dept.db, dept.org, name="By status", member_status="regular")
        dept.member.member_status = "regular"
        other = await _user(dept.db, dept.org, [])
        other.member_status = "regular"
        await dept.db.flush()
        response = await client.post(
            "/evaluations",
            json={
                "member_id": other.id,
                "period_id": dept.period.id,
                "evaluator_id": dept.evaluator.id,
            },
        )
        assert response.status_code == 400
        assert "More than one template fits" in response.json()["detail"]

    async def test_drafting_refuses_a_member_or_evaluator_who_is_not_current(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """Every other drafting path offers current members only; a direct
        request must not draft a retired member or name a departed evaluator,
        who could never act on the evaluation."""
        manager = await make_client(dept.manager)
        dept.evaluator.status = "deceased"
        await dept.db.flush()
        response = await manager.post(
            "/evaluations",
            json={
                "member_id": dept.member.id,
                "period_id": dept.period.id,
                "evaluator_id": dept.evaluator.id,
            },
        )
        assert response.status_code == 400
        assert response.json()["detail"] == "Name a current member of the department."

        dept.evaluator.status = "active"
        dept.member.status = "dropped_voluntary"
        await dept.db.flush()
        response = await manager.post(
            "/evaluations",
            json={
                "member_id": dept.member.id,
                "period_id": dept.period.id,
                "evaluator_id": dept.evaluator.id,
            },
        )
        assert response.status_code == 400
        assert "is not a current member" in response.json()["detail"]

    async def test_drafting_is_audited(self, dept: _Dept, make_client: ClientFactory):
        detail = await _draft(await make_client(dept.manager), dept)
        logged = (
            (
                await dept.db.execute(
                    select(AuditLog).where(AuditLog.event_type == "evaluation_created")
                )
            )
            .scalars()
            .all()
        )
        assert any(
            row.event_data.get("evaluation_id") == detail["id"] for row in logged
        )


class TestWhoSeesWhat:
    async def test_a_stranger_or_another_department_is_told_it_does_not_exist(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        stranger = await _user(dept.db, dept.org, ["evaluations.conduct"])
        outsider = await _user(dept.db, await _org(dept.db), ["*"])
        for user in (stranger, outsider):
            response = await (await make_client(user)).get(
                f"/evaluations/{detail['id']}"
            )
            assert response.status_code == 404

    async def test_drafts_stay_with_their_authors_until_submitted(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        url = f"/evaluations/{detail['id']}"

        assert (
            await member.put(
                f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS}
            )
        ).status_code == 200
        assert (
            await evaluator.put(
                f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
            )
        ).status_code == 200

        as_member = (await member.get(url)).json()
        as_evaluator = (await evaluator.get(url)).json()
        assert [p["kind"] for p in as_member["parts"]] == ["self_evaluation"]
        assert as_member["data"] is None
        assert [p["kind"] for p in as_evaluator["parts"]] == ["evaluator"]

        assert (
            await member.post(f"{url}/parts/self_evaluation/submit")
        ).status_code == 200
        as_evaluator = (await evaluator.get(url)).json()
        assert sorted(p["kind"] for p in as_evaluator["parts"]) == [
            "evaluator",
            "self_evaluation",
        ]

    async def test_a_manager_runs_the_process_without_reading_the_content(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.evaluator), dept)
        await (await make_client(dept.evaluator)).put(
            f"/evaluations/{detail['id']}/parts/evaluator",
            json={"content": EVALUATOR_ANSWERS},
        )
        manager_only = await _user(dept.db, dept.org, ["evaluations.manage"])
        seen = (
            await (await make_client(manager_only)).get(f"/evaluations/{detail['id']}")
        ).json()
        assert seen["parts"] == []
        assert seen["data"] is None
        # Said outright, so the screen can explain an empty page truthfully
        # instead of calling it "nothing submitted".
        assert seen["viewer"]["reads_content"] is False
        reader = (
            await (await make_client(dept.reader)).get(f"/evaluations/{detail['id']}")
        ).json()
        assert [p["kind"] for p in reader["parts"]] == ["evaluator"]
        assert reader["viewer"]["reads_content"] is True
        as_evaluator = (
            await (await make_client(dept.evaluator)).get(
                f"/evaluations/{detail['id']}"
            )
        ).json()
        assert as_evaluator["viewer"]["reads_content"] is True

    async def test_only_the_author_writes_a_part(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}/parts"
        evaluator = await make_client(dept.evaluator)
        member = await make_client(dept.member)
        assert (
            await evaluator.put(
                f"{url}/self_evaluation", json={"content": SELF_ANSWERS}
            )
        ).status_code == 403
        assert (
            await member.put(f"{url}/evaluator", json={"content": EVALUATOR_ANSWERS})
        ).status_code == 403

    async def test_lists_are_scoped(self, dept: _Dept, make_client: ClientFactory):
        mine = await _draft(await make_client(dept.manager), dept)
        other_member = await _user(dept.db, dept.org, [])
        other_evaluator = await _user(dept.db, dept.org, ["evaluations.conduct"])
        await _draft(
            await make_client(dept.manager),
            dept,
            member=other_member,
            evaluator_id=other_evaluator.id,
        )
        conducting = (
            await (await make_client(dept.evaluator)).get("/evaluations")
        ).json()
        assert [e["id"] for e in conducting] == [mine["id"]]
        everything = (await (await make_client(dept.reader)).get("/evaluations")).json()
        assert len(everything) == 2
        own = (await (await make_client(dept.member)).get("/evaluations/mine")).json()
        assert [e["id"] for e in own] == [mine["id"]]
        assert (
            await (await make_client(dept.member)).get("/evaluations")
        ).status_code == 403


class TestWorkflow:
    async def _ready(
        self, dept: _Dept, make_client: ClientFactory, **extra
    ) -> tuple[str, AsyncClient, AsyncClient]:
        detail = await _draft(await make_client(dept.manager), dept, **extra)
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        url = f"/evaluations/{detail['id']}"
        await evaluator.put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        return url, member, evaluator

    async def test_a_step_is_known_by_its_type_whatever_its_key(
        self, dept: _Dept, make_client: ClientFactory
    ):
        template = await _template(
            dept.db,
            dept.org,
            name="Renamed steps",
            workflow={
                "steps": [
                    {**step, "key": key}
                    for step, key in zip(
                        ANNUAL["steps"],
                        ("own_view", "reviewer", "sign_off"),
                        strict=True,
                    )
                ]
            },
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=str(template.id)
        )
        url = f"/evaluations/{detail['id']}"

        as_member = (await (await make_client(dept.member)).get(url)).json()
        assert as_member["viewer"]["can_edit_self_evaluation"] is True
        as_evaluator = (await (await make_client(dept.evaluator)).get(url)).json()
        assert as_evaluator["viewer"]["can_edit_evaluation"] is True

    async def test_the_evaluator_waits_for_the_self_evaluation_until_its_deadline(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        url, _member, evaluator = await self._ready(dept, make_client)
        await _set_today(monkeypatch, date(2026, 1, 14))
        response = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert response.status_code == 400
        assert "until January 14, 2026 to" in response.json()["detail"]

        await _set_today(monkeypatch, date(2026, 1, 15))
        response = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert response.status_code == 200
        steps = {s["key"]: s["status"] for s in response.json()["evaluation"]["steps"]}
        assert steps == {
            "self_evaluation": "skipped",
            "evaluator": "completed",
            "member_acknowledgement": "open",
        }

    async def test_submitting_a_part_nobody_has_filled_in_says_what_it_needs(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """Submit on a form opened and left untouched: nothing was saved, so
        the answer is what the form still needs, not an instruction to save."""
        detail = await _draft(await make_client(dept.manager), dept)
        member = await make_client(dept.member)
        response = await member.post(
            f"/evaluations/{detail['id']}/parts/self_evaluation/submit"
        )
        assert response.status_code == 400
        assert response.json()["detail"].startswith("Fix the following:")
        assert "Save the part" not in response.json()["detail"]

    async def test_locking_releases_the_evaluation_to_the_member(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, evaluator = await self._ready(dept, make_client)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        assert (
            await member.post(f"{url}/parts/self_evaluation/submit")
        ).status_code == 200
        response = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert response.json()["outcome"] == "submitted"
        assert response.json()["evaluation"]["status"] == "in_progress"

        as_member = (await member.get(url)).json()
        assert sorted(p["kind"] for p in as_member["parts"]) == [
            "evaluator",
            "self_evaluation",
        ]
        assert as_member["data"]["training.hours"]["available"] is True
        # 2 on a 1..5 scale is a quarter of the way up; one item carries all
        # the weight.
        assert as_member["weighted_overall"] == 25.0
        assert as_member["current_step"] == "Member_Acknowledgement"

        locked = await evaluator.put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        assert locked.status_code == 400
        assert (await evaluator.post(f"{url}/refresh-data")).status_code == 400

    async def test_departing_from_the_suggested_score_needs_a_reason(
        self, dept: _Dept, make_client: ClientFactory
    ):
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org,
                user_id=dept.member.id,
                course_name="Hours",
                training_type=TrainingType.CONTINUING_EDUCATION,
                hours_completed=2,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2025, 5, 1),
            )
        )
        await dept.db.flush()
        url, member, evaluator = await self._ready(dept, make_client)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        departing = {
            "answers": {**EVALUATOR_ANSWERS["answers"], "training": {"rating": 4}}
        }
        await evaluator.put(f"{url}/parts/evaluator", json={"content": departing})

        response = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert response.status_code == 400
        assert "differs from the 2 the figures suggest" in response.json()["detail"]

        departing["answers"]["training"]["justification"] = "Led every drill."
        await evaluator.put(f"{url}/parts/evaluator", json={"content": departing})
        assert (
            await evaluator.post(f"{url}/parts/evaluator/submit")
        ).status_code == 200

    async def test_a_check_in_finalizes_when_the_evaluator_locks(
        self, dept: _Dept, make_client: ClientFactory
    ):
        interim = await _template(
            dept.db, dept.org, name="Monthly check-in", kind="interim", workflow=INTERIM
        )
        url, member, evaluator = await self._ready(
            dept, make_client, kind="interim", template_id=interim.id
        )
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        response = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert response.json()["outcome"] == "finalized"
        assert response.json()["evaluation"]["status"] == "finalized"

    async def test_calibration_comes_before_the_lock_and_is_hidden_from_the_member(
        self, dept: _Dept, make_client: ClientFactory
    ):
        calibrated = await _template(
            dept.db,
            dept.org,
            name="Calibrated",
            workflow=WITH_CALIBRATION,
            member_class="operational",
        )
        url, member, evaluator = await self._ready(
            dept, make_client, template_id=calibrated.id
        )
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")

        first = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert first.json()["outcome"] == "sent_for_calibration"
        again = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert again.status_code == 400
        assert "with calibration" in again.json()["detail"]
        assert "calibration" not in [
            s["key"] for s in (await member.get(url)).json()["steps"]
        ]

        # A conductor cannot calibrate; a reader can.
        assert (await evaluator.post(f"{url}/calibration/complete")).status_code == 403
        reader = await make_client(dept.reader)
        assert (await reader.post(f"{url}/calibration/complete")).status_code == 200

        locked = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert locked.json()["outcome"] == "submitted"
        steps = {s["key"]: s["status"] for s in locked.json()["evaluation"]["steps"]}
        assert steps["calibration"] == "completed"
        assert steps["member_acknowledgement"] == "open"

    async def test_a_saved_answer_must_fit_the_form(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, evaluator = await self._ready(dept, make_client)
        off_scale = await evaluator.put(
            f"{url}/parts/evaluator",
            json={"content": {"answers": {"training": {"rating": 9}}}},
        )
        assert off_scale.status_code == 400
        not_on_self = await member.put(
            f"{url}/parts/self_evaluation",
            json={"content": {"answers": {"meetings": {"text": "x"}}}},
        )
        assert not_on_self.status_code == 400
        assert "'meetings' is not on this form" in not_on_self.json()["detail"]


class TestFigures:
    async def test_meetings_on_leave_are_dropped(
        self, dept: _Dept, make_client: ClientFactory
    ):
        meetings = [
            Meeting(
                organization_id=dept.org,
                title=f"M{i}",
                meeting_date=day,
                meeting_type="business",
            )
            for i, day in enumerate(
                [
                    date(2025, 2, 10),
                    date(2025, 5, 12),
                    date(2025, 8, 11),
                    date(2025, 10, 13),
                ]
            )
        ]
        dept.db.add_all(meetings)
        await dept.db.flush()
        dept.db.add_all(
            [
                MeetingAttendee(
                    organization_id=dept.org,
                    meeting_id=meetings[0].id,
                    user_id=dept.member.id,
                    present=True,
                ),
                MeetingAttendee(
                    organization_id=dept.org,
                    meeting_id=meetings[1].id,
                    user_id=dept.member.id,
                    present=False,
                ),
                MemberLeaveOfAbsence(
                    organization_id=dept.org,
                    user_id=dept.member.id,
                    start_date=date(2025, 8, 1),
                    end_date=date(2025, 10, 31),
                    active=True,
                ),
            ]
        )
        await dept.db.flush()
        detail = await _draft(await make_client(dept.manager), dept)
        assert detail["data"]["events.meeting_attendance_pct"] == {
            "available": True,
            "value": 50.0,
            "attended": 1,
            "held": 2,
        }
        assert [r["reason"] for r in detail["excluded_ranges"]] == ["leave"]

    async def test_excused_from_every_meeting_does_not_read_as_none_held(
        self, dept: _Dept, make_client: ClientFactory
    ):
        meeting = Meeting(
            organization_id=dept.org,
            title="Only one",
            meeting_date=date(2025, 5, 12),
            meeting_type="business",
        )
        dept.db.add(meeting)
        await dept.db.flush()
        dept.db.add(
            MeetingAttendee(
                organization_id=dept.org,
                meeting_id=meeting.id,
                user_id=dept.member.id,
                present=False,
                waiver_reason="Work",
            )
        )
        await dept.db.flush()

        detail = await _draft(await make_client(dept.manager), dept)

        assert detail["data"]["events.meeting_attendance_pct"] == {
            "available": False,
            "value": None,
            "note": "Excused from, or away for, every business meeting in the period.",
        }

    async def test_no_meetings_held_is_not_a_perfect_record(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        assert detail["data"]["events.meeting_attendance_pct"] == {
            "available": False,
            "value": None,
            "note": "No business meetings were held in the period.",
        }

    async def test_check_ins_at_sessions_nothing_requires_are_not_measured(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """A check-in, or an officer's override, at a training event no
        session-attendance requirement counts is not attendance the
        evaluation measures: the figure is the requirement's own rule (owner
        decision, 2026-11-10), and with no requirement there is nothing to
        measure. ``TestSessionAttendanceFigure`` covers the figure itself."""
        definition = json.loads(json.dumps(DEFINITION))
        definition["sections"][0]["items"][1]["data_block"] = {
            "source": "training.session_attendance_pct"
        }
        sessions = await _template(
            dept.db,
            dept.org,
            name="Sessions",
            definition=definition,
            member_class="operational",
        )
        events = [
            Event(
                organization_id=dept.org,
                title=f"Drill {i}",
                event_type=EventType.TRAINING,
                start_datetime=datetime(2025, month, 3, 19, tzinfo=timezone.utc),
                end_datetime=datetime(2025, month, 3, 21, tzinfo=timezone.utc),
                is_cancelled=cancelled,
            )
            for i, (month, cancelled) in enumerate(
                [(3, False), (6, False), (9, False), (11, True)]
            )
        ]
        dept.db.add_all(events)
        await dept.db.flush()
        dept.db.add_all(
            [
                EventRSVP(
                    organization_id=dept.org,
                    event_id=events[0].id,
                    user_id=dept.member.id,
                    checked_in=True,
                ),
                EventRSVP(
                    organization_id=dept.org,
                    event_id=events[1].id,
                    user_id=dept.member.id,
                    checked_in=False,
                    override_check_in_at=datetime(2025, 6, 3, 19, tzinfo=timezone.utc),
                ),
            ]
        )
        await dept.db.flush()
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=sessions.id
        )
        assert detail["data"]["training.session_attendance_pct"] == {
            "available": False,
            "value": None,
            "note": "No session-attendance requirement applies to this member.",
        }

    async def test_live_data_measures_the_member_now(
        self, dept: _Dept, make_client: ClientFactory
    ):
        await _draft(await make_client(dept.manager), dept)
        response = await (await make_client(dept.member)).get(
            "/evaluations/mine/live-data"
        )
        assert response.status_code == 200
        body = response.json()
        assert body["period_id"] == dept.period.id
        assert [s["key"] for s in body["sources"]] == [
            "training.hours",
            "events.meeting_attendance_pct",
        ]
        assert body["data"]["training.hours"]["available"] is True

    async def test_refreshing_takes_the_figures_again_before_the_lock(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org,
                user_id=dept.member.id,
                course_name="Late entry",
                training_type=TrainingType.CONTINUING_EDUCATION,
                hours_completed=3,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2025, 12, 20),
            )
        )
        await dept.db.flush()
        refreshed = await (await make_client(dept.evaluator)).post(
            f"/evaluations/{detail['id']}/refresh-data"
        )
        assert refreshed.status_code == 200
        assert refreshed.json()["data"]["training.hours"]["value"] == 3.0
        row = await dept.db.get(Evaluation, detail["id"])
        assert row is not None
        assert row.data_snapshot["values"]["training.hours"]["value"] == 3.0


def _attendance_definition() -> dict:
    definition = json.loads(json.dumps(DEFINITION))
    definition["sections"][0]["items"][1]["data_block"] = {
        "source": "training.session_attendance_pct"
    }
    return definition


async def _attendance_template(dept: _Dept) -> EvaluationTemplate:
    return await _template(
        dept.db,
        dept.org,
        name="Sessions",
        definition=_attendance_definition(),
        member_class="operational",
    )


async def _attendance_requirement(
    dept: _Dept,
    *,
    name: str = "Company drills",
    pct: float = 50.0,
    membership_types: Optional[list[str]] = None,
    frequency: RequirementFrequency = RequirementFrequency.ANNUAL,
) -> TrainingRequirement:
    requirement = TrainingRequirement(
        organization_id=dept.org,
        name=name,
        requirement_type=RequirementType.SESSION_ATTENDANCE,
        source=RequirementSource.DEPARTMENT,
        frequency=frequency,
        required_attendance_pct=pct,
        applies_to_all=membership_types is None,
        required_membership_types=membership_types,
    )
    dept.db.add(requirement)
    await dept.db.flush()
    return requirement


async def _drill(
    dept: _Dept,
    day: date,
    *,
    link: tuple[TrainingRequirement, ...] = (),
    finalized: bool = True,
    attended: bool = False,
) -> Event:
    """A training event with its session, linked to ``link``; ``attended``
    writes the record that finalizing the session gives a member who came."""
    event = Event(
        organization_id=dept.org,
        title=f"Drill {day.isoformat()}",
        event_type=EventType.TRAINING,
        start_datetime=datetime(day.year, day.month, day.day, 19, tzinfo=timezone.utc),
        end_datetime=datetime(day.year, day.month, day.day, 21, tzinfo=timezone.utc),
    )
    dept.db.add(event)
    await dept.db.flush()
    session = TrainingSession(
        organization_id=dept.org,
        event_id=event.id,
        course_name="Company Drill",
        training_type=TrainingType.CONTINUING_EDUCATION,
        credit_hours=2,
        is_finalized=finalized,
    )
    dept.db.add(session)
    await dept.db.flush()
    for requirement in link:
        dept.db.add(
            TrainingSessionRequirement(
                organization_id=dept.org,
                session_id=session.id,
                requirement_id=requirement.id,
            )
        )
    if attended:
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org,
                user_id=dept.member.id,
                source_event_id=event.id,
                course_name="Company Drill",
                training_type=TrainingType.CONTINUING_EDUCATION,
                hours_completed=2,
                status=TrainingStatus.COMPLETED,
                completion_date=day,
            )
        )
    await dept.db.flush()
    return event


async def _waive(
    dept: _Dept, start: date, end: date, requirement_ids: Optional[list[str]] = None
) -> None:
    dept.db.add(
        TrainingWaiver(
            organization_id=dept.org,
            user_id=dept.member.id,
            start_date=start,
            end_date=end,
            requirement_ids=requirement_ids,
            active=True,
        )
    )
    await dept.db.flush()


async def _attendance_figure(dept: _Dept, make_client: ClientFactory) -> dict:
    template = await _attendance_template(dept)
    detail = await _draft(
        await make_client(dept.manager), dept, template_id=template.id
    )
    return detail["data"]["training.session_attendance_pct"]


class TestSessionAttendanceFigure:
    """The evaluation's training-session attendance is the requirement's own
    rule, measured over the review period (owner decisions of 2026-11-10):
    only the sessions designated to count, attendance as
    finalizing records it, every waiver the tally reads, and the requirement
    for the member's membership type."""

    async def test_only_sessions_counting_toward_the_requirement_are_measured(
        self, dept: _Dept, make_client: ClientFactory
    ):
        drills = await _attendance_requirement(dept)
        await _drill(dept, date(2025, 3, 3), link=(drills,), attended=True)
        await _drill(dept, date(2025, 6, 3), link=(drills,))
        await _drill(dept, date(2025, 9, 3), link=(drills,))
        optional = await _drill(dept, date(2025, 10, 3), attended=True)
        dept.db.add(
            EventRSVP(
                organization_id=dept.org,
                event_id=optional.id,
                user_id=dept.member.id,
                checked_in=True,
            )
        )
        # Not finalized: not held yet, so it charges nobody.
        await _drill(dept, date(2025, 11, 3), link=(drills,), finalized=False)
        await dept.db.flush()

        assert await _attendance_figure(dept, make_client) == {
            "available": True,
            "value": 33.3,
            "attended": 1,
            "held": 3,
            "excused": 0,
            "required_pct": 50.0,
            "requirement": "Company drills",
        }

    async def test_a_waiver_excuses_a_session_unless_the_member_came_anyway(
        self, dept: _Dept, make_client: ClientFactory
    ):
        drills = await _attendance_requirement(dept)
        await _drill(dept, date(2025, 3, 3), link=(drills,), attended=True)
        await _drill(dept, date(2025, 6, 3), link=(drills,))
        await _drill(dept, date(2025, 9, 3), link=(drills,), attended=True)
        await _drill(dept, date(2025, 11, 3), link=(drills,))
        # Scoped to this requirement: excuses June.
        await _waive(dept, date(2025, 6, 1), date(2025, 6, 30), [drills.id])
        # Blanket, but the member checked in, and checking in wins.
        await _waive(dept, date(2025, 9, 1), date(2025, 9, 30))

        figure = await _attendance_figure(dept, make_client)
        assert (figure["value"], figure["attended"], figure["held"]) == (66.7, 2, 4)
        assert figure["excused"] == 1

    async def test_the_requirement_for_the_members_type_is_used(
        self, dept: _Dept, make_client: ClientFactory
    ):
        everyone = await _attendance_requirement(dept, name="All drills")
        active = await _attendance_requirement(
            dept, name="Active drills", pct=100.0, membership_types=["active"]
        )
        await _drill(dept, date(2025, 3, 3), link=(everyone,))
        await _drill(dept, date(2025, 6, 3), link=(everyone,))
        await _drill(dept, date(2025, 9, 3), link=(active,), attended=True)

        figure = await _attendance_figure(dept, make_client)
        assert figure["requirement"] == "Active drills"
        assert (figure["value"], figure["attended"], figure["held"]) == (100.0, 1, 1)

    async def test_two_requirements_that_both_apply_are_not_guessed_between(
        self, dept: _Dept, make_client: ClientFactory
    ):
        first = await _attendance_requirement(dept, name="Drills A")
        second = await _attendance_requirement(dept, name="Drills B")
        await _drill(dept, date(2025, 3, 3), link=(first,), attended=True)
        await _drill(dept, date(2025, 6, 3), link=(second,))

        assert await _attendance_figure(dept, make_client) == {
            "available": False,
            "value": None,
            "note": (
                "More than one session-attendance requirement applies to "
                "this member, and their membership type does not single one "
                "out."
            ),
        }

    async def test_an_exempt_member_is_not_measured(
        self, dept: _Dept, make_client: ClientFactory
    ):
        drills = await _attendance_requirement(dept)
        await _drill(dept, date(2025, 3, 3), link=(drills,))
        dept.member.compliance_exempt = True
        await dept.db.flush()

        figure = await _attendance_figure(dept, make_client)
        assert figure == {
            "available": False,
            "value": None,
            "note": "Exempt from training requirements.",
        }

    async def test_measured_over_the_review_period_not_the_requirements_window(
        self, dept: _Dept, make_client: ClientFactory
    ):
        # A monthly requirement graded at year end looks only at December; the
        # evaluation reviews the whole year.
        monthly = await _attendance_requirement(
            dept, frequency=RequirementFrequency.MONTHLY
        )
        for month in (2, 5, 8, 12):
            await _drill(
                dept, date(2025, month, 3), link=(monthly,), attended=month == 2
            )

        figure = await _attendance_figure(dept, make_client)
        assert (figure["value"], figure["attended"], figure["held"]) == (25.0, 1, 4)

    async def test_excused_from_every_session_is_not_a_perfect_record(
        self, dept: _Dept, make_client: ClientFactory
    ):
        drills = await _attendance_requirement(dept)
        await _drill(dept, date(2025, 6, 3), link=(drills,))
        await _waive(dept, date(2025, 6, 1), date(2025, 6, 30), [drills.id])

        assert await _attendance_figure(dept, make_client) == {
            "available": False,
            "value": None,
            "note": "Excused from every session counting toward Company drills "
            "in the period.",
        }

    async def test_two_requirements_for_the_same_type_are_not_guessed_between(
        self, dept: _Dept, make_client: ClientFactory
    ):
        first = await _attendance_requirement(
            dept, name="Drills A", membership_types=["active"]
        )
        second = await _attendance_requirement(
            dept, name="Drills B", membership_types=["active"]
        )
        await _drill(dept, date(2025, 3, 3), link=(first,), attended=True)
        await _drill(dept, date(2025, 6, 3), link=(second,))

        figure = await _attendance_figure(dept, make_client)
        assert figure["available"] is False
        assert figure["note"] == (
            "More than one session-attendance requirement applies to this "
            "member, and their membership type does not single one out."
        )

    async def test_sessions_outside_the_review_period_are_not_counted(
        self, dept: _Dept, make_client: ClientFactory
    ):
        drills = await _attendance_requirement(dept)
        await _drill(dept, date(2024, 12, 15), link=(drills,), attended=True)
        await _drill(dept, date(2025, 1, 1), link=(drills,))
        await _drill(dept, date(2025, 6, 3), link=(drills,), attended=True)
        await _drill(dept, date(2026, 2, 3), link=(drills,), attended=True)

        figure = await _attendance_figure(dept, make_client)
        # The first day of the period counts; the days either side do not.
        assert (figure["value"], figure["attended"], figure["held"]) == (50.0, 1, 2)

    async def test_a_session_held_between_stints_of_membership_is_dropped(
        self, dept: _Dept, make_client: ClientFactory
    ):
        dept.db.add_all(
            [
                MemberServicePeriod(
                    organization_id=dept.org,
                    user_id=dept.member.id,
                    start_date=None,
                    end_date=date(2025, 3, 31),
                    separation_status="dropped_voluntary",
                    counts_toward_service=True,
                ),
                MemberServicePeriod(
                    organization_id=dept.org,
                    user_id=dept.member.id,
                    start_date=date(2025, 6, 20),
                    end_date=None,
                    counts_toward_service=True,
                ),
            ]
        )
        await dept.db.flush()
        drills = await _attendance_requirement(dept)
        # In the gap: the member owed nothing, so it is neither missed nor
        # excused; it is not counted at all.
        await _drill(dept, date(2025, 5, 3), link=(drills,))
        await _drill(dept, date(2025, 8, 3), link=(drills,), attended=True)
        await _drill(dept, date(2025, 10, 3), link=(drills,))

        template = await _attendance_template(dept)
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        figure = detail["data"]["training.session_attendance_pct"]
        assert [r["reason"] for r in detail["excluded_ranges"]] == ["separation"]
        assert (figure["value"], figure["attended"], figure["held"]) == (50.0, 1, 2)
        assert figure["excused"] == 0

    async def test_leave_excuses_a_missed_session_and_one_attended_still_counts(
        self, dept: _Dept, make_client: ClientFactory
    ):
        drills = await _attendance_requirement(dept)
        await _drill(dept, date(2025, 3, 3), link=(drills,), attended=True)
        await _drill(dept, date(2025, 6, 3), link=(drills,))
        await _drill(dept, date(2025, 9, 3), link=(drills,), attended=True)
        await _drill(dept, date(2025, 11, 3), link=(drills,))
        dept.db.add(
            MemberLeaveOfAbsence(
                organization_id=dept.org,
                user_id=dept.member.id,
                start_date=date(2025, 6, 1),
                end_date=date(2025, 9, 30),
                active=True,
            )
        )
        await dept.db.flush()

        figure = await _attendance_figure(dept, make_client)
        # June, missed on leave, is excused. September, attended on leave,
        # counts: checking in wins over the leave.
        assert (figure["held"], figure["excused"]) == (4, 1)
        assert (figure["value"], figure["attended"]) == (66.7, 2)

    async def test_no_session_held_is_not_a_perfect_record(
        self, dept: _Dept, make_client: ClientFactory
    ):
        await _attendance_requirement(dept)

        assert await _attendance_figure(dept, make_client) == {
            "available": False,
            "value": None,
            "note": "No sessions counting toward Company drills were held in "
            "the period.",
        }


class TestEverySource:
    async def test_every_catalog_source_is_measured_without_error(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """Each source reaches into another module's code; a wrong argument
        there would surface only as a server error on drafting."""
        from app.services.evaluation_data_sources import DATA_SOURCES

        definition = {
            "overall_mode": "none",
            "sections": [
                {
                    "key": "all",
                    "title": "All",
                    "items": [
                        {
                            "key": source.key.replace(".", "_"),
                            "label": source.label,
                            "tool": "narrative",
                            "data_block": {"source": source.key},
                        }
                        for source in DATA_SOURCES
                    ],
                }
            ],
        }
        everything = await _template(
            dept.db,
            dept.org,
            name="Everything",
            definition=definition,
            member_class="operational",
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=everything.id
        )
        assert sorted(detail["data"]) == sorted(s.key for s in DATA_SOURCES)
        for key, entry in detail["data"].items():
            assert entry["available"] or entry["note"], key
        # With nothing recorded, the counts are honest zeros and the rates are
        # unavailable rather than 0% or 100%.
        assert detail["data"]["shifts.hours"] == {
            "available": True,
            "value": 0.0,
            "external_hours": 0.0,
        }
        assert detail["data"]["skills.tests_passed"]["value"] == 0
        assert detail["data"]["training.session_attendance_pct"]["available"] is False
        assert detail["data"]["calls.response_pct"]["available"] is False
        # No waiver requests: a count of nothing, and an empty history, for
        # both workflows (business-meeting requests read zero until written).
        for key in ("training.session_waivers_summary", "meetings.waivers_summary"):
            assert detail["data"][key]["value"] == 0
            assert detail["data"][key]["requested"] == 0
        for key in ("training.session_waiver_history", "meetings.waiver_history"):
            assert detail["data"][key] == {"available": True, "value": []}


class TestDraftingDefaults:
    async def _supervise(self, dept: _Dept, supervisor: User) -> None:
        from app.models.member_supervisor import MemberSupervisorAssignment

        dept.db.add(
            MemberSupervisorAssignment(
                organization_id=dept.org,
                member_id=dept.member.id,
                supervisor_id=supervisor.id,
                starts_on=date(2024, 1, 1),
            )
        )
        await dept.db.flush()

    async def _draft_unassigned(self, dept: _Dept, client: AsyncClient) -> dict:
        response = await client.post(
            "/evaluations",
            json={"member_id": dept.member.id, "period_id": dept.period.id},
        )
        assert response.status_code == 201, response.text
        return response.json()

    async def test_a_managers_draft_goes_to_the_members_supervisor(
        self, dept: _Dept, make_client: ClientFactory
    ):
        await self._supervise(dept, dept.evaluator)
        detail = await self._draft_unassigned(dept, await make_client(dept.manager))
        assert detail["evaluator"]["id"] == dept.evaluator.id

    async def test_a_supervisor_who_cannot_evaluate_leaves_it_with_the_manager(
        self, dept: _Dept, make_client: ClientFactory
    ):
        await self._supervise(dept, dept.reader)
        detail = await self._draft_unassigned(dept, await make_client(dept.manager))
        assert detail["evaluator"]["id"] == dept.manager.id

    async def test_a_conductors_draft_stays_their_own(
        self, dept: _Dept, make_client: ClientFactory
    ):
        conductor = await _user(dept.db, dept.org, ["evaluations.conduct"])
        await self._supervise(dept, dept.evaluator)
        detail = await self._draft_unassigned(dept, await make_client(conductor))
        assert detail["evaluator"]["id"] == conductor.id

    async def test_draft_options_list_members_open_periods_and_evaluators(
        self, dept: _Dept, make_client: ClientFactory
    ):
        await _period(dept.db, dept.org, closed=True)
        response = await (await make_client(dept.evaluator)).get(
            "/evaluations/draft-options"
        )
        assert response.status_code == 200
        body = response.json()
        member_ids = {m["id"] for m in body["members"]}
        assert {dept.member.id, dept.evaluator.id, dept.manager.id} <= member_ids
        assert {e["id"] for e in body["evaluators"]} == {
            dept.manager.id,
            dept.evaluator.id,
        }
        assert [p["id"] for p in body["periods"]] == [dept.period.id]

        member = await make_client(dept.member)
        assert (await member.get("/evaluations/draft-options")).status_code == 403

    async def test_draft_options_offer_active_published_templates(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """Drafting answers "Choose a template" when no form fits or two fit
        equally, so the dialog is given the forms it may choose from: active
        ones with a published version, and no others."""
        check_in = await _template(dept.db, dept.org, name="Check-in", kind="interim")
        retired = await _template(dept.db, dept.org, name="Retired form")
        retired.is_active = False
        unpublished = EvaluationTemplate(
            organization_id=dept.org, name="Unpublished", kind="annual", is_active=True
        )
        dept.db.add(unpublished)
        await dept.db.flush()
        dept.db.add(
            EvaluationTemplateVersion(
                organization_id=dept.org,
                template_id=unpublished.id,
                version_number=1,
                definition=DEFINITION,
                workflow=ANNUAL,
            )
        )
        await dept.db.flush()

        response = await (await make_client(dept.evaluator)).get(
            "/evaluations/draft-options"
        )
        assert response.status_code == 200
        assert response.json()["templates"] == [
            {"id": check_in.id, "name": "Check-in", "kind": "interim"},
            {"id": dept.template.id, "name": dept.template.name, "kind": "annual"},
        ]


WITH_APPROVAL_STEPS = [
    _step("self_evaluation", "self_evaluation", "member", 14),
    _step("evaluator", "evaluator", "evaluator", 30),
    {
        "key": "chief_approval",
        "type": "approval",
        "label": "Chief approval",
        "actor": {"kind": "position", "position_id": "__POSITION__"},
        "due_days": 40,
    },
    _step("member_acknowledgement", "member_acknowledgement", "member", 58),
]


class TestSigning:
    async def _released(
        self, dept: _Dept, make_client: ClientFactory, **extra
    ) -> tuple[str, AsyncClient, AsyncClient]:
        """An annual evaluation whose evaluator has locked, waiting on the
        next signature."""
        detail = await _draft(await make_client(dept.manager), dept, **extra)
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        url = f"/evaluations/{detail['id']}"
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        await evaluator.put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        response = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert response.status_code == 200, response.text
        return url, member, evaluator

    @staticmethod
    def _signature(name: str, disposition: str = "acknowledged", **extra) -> dict:
        return {
            "signed_name": name,
            "disposition": disposition,
            "intent_confirmed": True,
            **extra,
        }

    async def test_the_members_acknowledgement_finalizes_and_freezes_the_pdf(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, _ = await self._released(dept, make_client)
        offered = (await member.get(url)).json()["viewer"]["can_sign"]
        assert offered == {
            "step_key": "member_acknowledgement",
            "label": "Member_Acknowledgement",
            "dispositions": ["acknowledged", "refused"],
        }

        response = await member.post(
            f"{url}/sign",
            json=self._signature(f"  eval   {dept.member.last_name.upper()} "),
            headers={"user-agent": "pytest-signing"},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["outcome"] == "finalized"
        assert body["evaluation"]["status"] == "finalized"
        assert body["evaluation"]["document_available"] is True
        assert [
            (s["step_key"], s["disposition"]) for s in body["evaluation"]["signatures"]
        ] == [("member_acknowledgement", "acknowledged")]

        from app.models.evaluation import EvaluationDocument, EvaluationSignature

        signature = (
            await dept.db.execute(
                select(EvaluationSignature).where(
                    EvaluationSignature.evaluation_id == body["evaluation"]["id"]
                )
            )
        ).scalar_one()
        assert signature.user_agent == "pytest-signing"
        assert signature.intent_confirmed is True
        assert len(signature.content_hash) == 64
        document = (
            await dept.db.execute(
                select(EvaluationDocument).where(
                    EvaluationDocument.evaluation_id == body["evaluation"]["id"]
                )
            )
        ).scalar_one()
        assert document.content_hash == signature.content_hash

        download = await member.get(f"{url}/document")
        assert download.status_code == 200
        assert download.headers["content-type"] == "application/pdf"
        assert download.content.startswith(b"%PDF")
        import hashlib

        assert hashlib.sha256(download.content).hexdigest() == document.file_sha256
        # Served as the same file on every request, not rebuilt.
        again = await (await make_client(dept.evaluator)).get(f"{url}/document")
        assert again.content == download.content

    async def test_the_typed_name_must_be_the_signers_own(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, _ = await self._released(dept, make_client)
        response = await member.post(
            f"{url}/sign", json=self._signature("Someone Else")
        )
        assert response.status_code == 400
        assert (
            "Type your name as it appears on your account" in response.json()["detail"]
        )

    async def test_a_refusal_needs_a_reason_and_still_finalizes(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, _ = await self._released(dept, make_client)
        name = dept.member.full_name
        missing = await member.post(
            f"{url}/sign", json=self._signature(name, "refused")
        )
        assert missing.status_code == 422
        refused = await member.post(
            f"{url}/sign",
            json=self._signature(
                name, "refused", comment="I dispute the training rating."
            ),
        )
        assert refused.status_code == 200
        assert refused.json()["outcome"] == "finalized"
        assert refused.json()["evaluation"]["signatures"][0]["comment"] == (
            "I dispute the training rating."
        )

    async def test_only_the_person_the_step_waits_on_may_sign_it(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, evaluator = await self._released(dept, make_client)
        assert (await evaluator.get(url)).json()["viewer"]["can_sign"] is None
        response = await evaluator.post(
            f"{url}/sign", json=self._signature(dept.evaluator.full_name)
        )
        assert response.status_code == 403
        approving = await member.post(
            f"{url}/sign", json=self._signature(dept.member.full_name, "signed")
        )
        assert approving.status_code == 400
        stranger = await _user(dept.db, dept.org, [])
        outside = await (await make_client(stranger)).post(
            f"{url}/sign", json=self._signature(stranger.full_name)
        )
        assert outside.status_code == 404

    async def test_a_step_is_signed_once(self, dept: _Dept, make_client: ClientFactory):
        url, member, _ = await self._released(dept, make_client)
        signature = self._signature(dept.member.full_name)
        assert (await member.post(f"{url}/sign", json=signature)).status_code == 200
        second = await member.post(f"{url}/sign", json=signature)
        assert second.status_code == 403

    async def test_an_approver_signs_before_the_member_is_asked(
        self, dept: _Dept, make_client: ClientFactory
    ):
        chief = await _user(dept.db, dept.org, [], position_name="Chief of Department")
        position_id = chief.positions[0].id
        steps = json.loads(
            json.dumps(WITH_APPROVAL_STEPS).replace("__POSITION__", position_id)
        )
        approved = await _template(
            dept.db,
            dept.org,
            name="With approval",
            workflow={"steps": steps},
            member_class="operational",
        )
        url, member, _ = await self._released(
            dept, make_client, template_id=approved.id
        )
        assert (await member.get(url)).json()["viewer"]["can_sign"] is None

        chief_client = await make_client(chief)
        offered = (await chief_client.get(url)).json()["viewer"]["can_sign"]
        assert offered["step_key"] == "chief_approval"
        assert offered["dispositions"] == ["signed"]
        signed = await chief_client.post(
            f"{url}/sign", json=self._signature(chief.full_name, "signed")
        )
        assert signed.json()["outcome"] == "signed"
        assert (await member.get(url)).json()["viewer"]["can_sign"]["step_key"] == (
            "member_acknowledgement"
        )

    # conftest treats step-up as satisfied unless a test asks for the real
    # check, which is what this one is about.
    @pytest.mark.real_stepup
    async def test_signing_requires_a_recent_re_verification(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, _, _ = await self._released(dept, make_client)
        unverified = await make_client(dept.member)
        response = await unverified.post(
            f"{url}/sign", json=self._signature(dept.member.full_name)
        )
        assert response.status_code == 403
        assert response.headers.get("x-stepup-required") == "true"

    async def test_a_check_in_gets_its_pdf_when_the_evaluator_locks(
        self, dept: _Dept, make_client: ClientFactory
    ):
        interim = await _template(
            dept.db, dept.org, name="Check-in", kind="interim", workflow=INTERIM
        )
        detail = await _draft(
            await make_client(dept.manager),
            dept,
            kind="interim",
            template_id=interim.id,
        )
        url = f"/evaluations/{detail['id']}"
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        await evaluator.put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        await evaluator.post(f"{url}/parts/evaluator/submit")
        download = await member.get(f"{url}/document")
        assert download.status_code == 200
        assert download.content.startswith(b"%PDF")

    async def test_no_pdf_before_finalization(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url, member, _ = await self._released(dept, make_client)
        assert (await member.get(f"{url}/document")).status_code == 404


class TestContentHash:
    def test_it_changes_with_the_record_and_ignores_drafts(self):
        from types import SimpleNamespace

        from app.services.evaluation_service import content_hash

        evaluation = SimpleNamespace(
            id="e1",
            revision=1,
            template_version_id="v1",
            member_id="m1",
            evaluator_id="x1",
            period_start=date(2025, 1, 1),
            period_end=date(2025, 12, 31),
            coverage_start=date(2025, 1, 1),
            coverage_end=date(2025, 12, 31),
            excluded_ranges=[],
            data_snapshot={
                "values": {"training.hours": {"available": True, "value": 3}}
            },
        )
        submitted = SimpleNamespace(
            status="submitted",
            content={"answers": {"t": {"rating": 2}}},
            submitted_at=None,
        )
        base = content_hash(evaluation, {"evaluator": submitted})
        draft = SimpleNamespace(
            status="draft", content={"answers": {}}, submitted_at=None
        )
        assert (
            content_hash(evaluation, {"evaluator": submitted, "self_evaluation": draft})
            == base
        )
        changed = SimpleNamespace(
            status="submitted",
            content={"answers": {"t": {"rating": 3}}},
            submitted_at=None,
        )
        assert content_hash(evaluation, {"evaluator": changed}) != base
        evaluation.data_snapshot = {
            "values": {"training.hours": {"available": True, "value": 4}}
        }
        assert content_hash(evaluation, {"evaluator": submitted}) != base


# ---------------------------------------------------------------- notices
#
# Who is emailed when a step opens, when the record is final, and the
# deadline reminders and overdue notices the daily scan sends. Sending is
# replaced by a recorder at ``EmailService.send_evaluation_notice``, so each
# test asserts exactly who would have been emailed which template, and with
# which sentence.

WAITING = EmailTemplateType.EVALUATION_STEP_WAITING
REMINDER = EmailTemplateType.EVALUATION_DEADLINE_REMINDER
OVERDUE = EmailTemplateType.EVALUATION_OVERDUE
FINALIZED = EmailTemplateType.EVALUATION_FINALIZED
DELETED = EmailTemplateType.EVALUATION_DELETED

# The workflow suite's period ends 2025-12-31, so its steps fall due in
# January and February 2026.
SELF_DUE = date(2026, 1, 14)
EVALUATOR_DUE = date(2026, 1, 30)


class _Outbox:
    def __init__(self) -> None:
        self.sent: list[tuple[EmailTemplateType, str, dict[str, Any]]] = []

    def to(self, user: User, template: Optional[EmailTemplateType] = None) -> list:
        return [
            context
            for kind, email, context in self.sent
            if email == user.email and (template is None or kind == template)
        ]

    def templates_to(self, user: User) -> list[EmailTemplateType]:
        return [kind for kind, email, _ in self.sent if email == user.email]

    def clear(self) -> None:
        self.sent.clear()


@pytest.fixture
def outbox(monkeypatch) -> _Outbox:
    box = _Outbox()

    async def record(self, template_type, to_email, context, **_):
        box.sent.append((template_type, to_email, dict(context)))
        return True

    monkeypatch.setattr(EmailService, "send_evaluation_notice", record)
    return box


def _set_notice_today(monkeypatch, day: date) -> None:
    monkeypatch.setattr(evaluation_notice_service, "today_in", lambda tz: day)


async def _lock_evaluator(
    dept: _Dept,
    make_client: ClientFactory,
    url: str,
    member_user: Optional[User] = None,
) -> dict:
    member = await make_client(member_user or dept.member)
    evaluator = await make_client(dept.evaluator)
    await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
    await member.post(f"{url}/parts/self_evaluation/submit")
    await evaluator.put(f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS})
    response = await evaluator.post(f"{url}/parts/evaluator/submit")
    assert response.status_code == 200, response.text
    return response.json()


async def _step(dept: _Dept, evaluation_id: str, key: str) -> EvaluationStep:
    return (
        await dept.db.execute(
            select(EvaluationStep).where(
                EvaluationStep.evaluation_id == evaluation_id,
                EvaluationStep.step_key == key,
            )
        )
    ).scalar_one()


def _at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc)


class TestReminderWindow:
    @pytest.mark.parametrize(
        ("today", "expected"),
        [
            (date(2026, 1, 10), False),
            (date(2026, 1, 11), True),
            (date(2026, 1, 14), True),
            (date(2026, 1, 15), False),
        ],
    )
    def test_the_window_runs_from_the_reminder_day_through_the_due_date(
        self, today: date, expected: bool
    ):
        assert reminder_due(SELF_DUE, 3, today) is expected

    def test_no_due_date_is_never_due(self):
        assert reminder_due(None, 3, date(2026, 1, 14)) is False


class TestWhenAStepOpens:
    async def test_drafting_tells_the_member_and_the_evaluator(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)

        (to_member,) = outbox.to(dept.member, WAITING)
        assert to_member["summary"] == (
            f"Your self-evaluation for {dept.period.name} is open."
        )
        assert to_member["step_label"] == "Self_Evaluation"
        assert to_member["due_date"] == "January 14, 2026"
        assert to_member["evaluation_url"].endswith(
            f"/reports/evaluations/{detail['id']}"
        )
        (to_evaluator,) = outbox.to(dept.evaluator, WAITING)
        assert to_evaluator["summary"] == (
            f"You are evaluating {dept.member.full_name} for {dept.period.name}."
        )
        # The drafting manager acts on no step, so is not told.
        assert outbox.to(dept.manager) == []

    async def test_no_notice_carries_a_rating_or_a_comment(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        await _lock_evaluator(dept, make_client, f"/evaluations/{detail['id']}")
        written = "Steady attendance."
        for _, _, context in outbox.sent:
            assert all(written not in str(v) for v in context.values())
            assert set(context) <= {
                "recipient_name",
                "member_name",
                "period_name",
                "summary",
                "evaluation_url",
                "step_label",
                "due_date",
            }

    async def test_the_evaluator_locking_asks_the_member_to_acknowledge(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        outbox.clear()
        await _lock_evaluator(dept, make_client, f"/evaluations/{detail['id']}")

        (notice,) = outbox.to(dept.member, WAITING)
        assert notice["summary"] == (
            f"Your evaluation for {dept.period.name} is ready for you to read "
            "and acknowledge."
        )
        assert outbox.to(dept.evaluator) == []

    async def test_calibration_tells_its_holders_and_then_the_evaluator(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        template = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        outbox.clear()
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)

        sentence = (
            f"{dept.member.full_name}'s evaluation for {dept.period.name} is "
            "ready for calibration."
        )
        assert [n["summary"] for n in outbox.to(dept.reader, WAITING)] == [sentence]
        assert [n["summary"] for n in outbox.to(dept.manager, WAITING)] == [sentence]
        assert outbox.to(dept.member) == []

        outbox.clear()
        response = await (await make_client(dept.reader)).post(
            f"{url}/calibration/complete"
        )
        assert response.status_code == 200, response.text
        (notice,) = outbox.to(dept.evaluator, WAITING)
        assert notice["summary"].startswith("Calibration of ")
        assert notice["step_label"] == "Evaluator"

    async def test_an_approval_tells_the_positions_holders_but_not_the_member(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, db_session
    ):
        approver = await _user(db_session, dept.org, [], position_name="Board")
        approver_position = approver.positions[0].id
        # The member also holds the position; they never approve their own.
        await db_session.execute(
            user_positions.insert().values(
                user_id=dept.member.id, position_id=approver_position
            )
        )
        workflow = {
            "steps": [
                *ANNUAL["steps"][:2],
                {
                    "key": "board",
                    "type": "approval",
                    "label": "Board approval",
                    "actor": {"kind": "position", "position_id": approver_position},
                    "due_days": 45,
                },
                ANNUAL["steps"][2],
            ]
        }
        template = await _template(
            dept.db, dept.org, name="With approval", workflow=workflow
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        outbox.clear()
        await _lock_evaluator(dept, make_client, f"/evaluations/{detail['id']}")

        (notice,) = outbox.to(approver, WAITING)
        assert notice["summary"] == (
            f"{dept.member.full_name}'s evaluation for {dept.period.name} is "
            "waiting for your approval."
        )
        assert notice["step_label"] == "Board approval"
        assert outbox.to(dept.member) == []

    async def test_a_failed_notice_does_not_undo_the_draft(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        async def broken(self, *args, **kwargs):
            raise RuntimeError("mail server on fire")

        monkeypatch.setattr(EmailService, "send_evaluation_notice", broken)
        detail = await _draft(await make_client(dept.manager), dept)
        response = await (await make_client(dept.manager)).get(
            f"/evaluations/{detail['id']}"
        )
        assert response.status_code == 200

    async def test_a_step_opening_inside_its_window_is_not_reminded_again(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, monkeypatch
    ):
        _set_notice_today(monkeypatch, SELF_DUE - timedelta(days=1))
        detail = await _draft(await make_client(dept.manager), dept)
        step = await _step(dept, detail["id"], "self_evaluation")
        assert step.reminder_sent_at is not None
        # The evaluator's step is due later, outside the window: not stamped.
        assert (await _step(dept, detail["id"], "evaluator")).reminder_sent_at is None

        outbox.clear()
        counts = await EvaluationNoticeService(dept.db).send_due_notices(
            now=_at(SELF_DUE)
        )
        assert outbox.to(dept.member, REMINDER) == []
        assert counts["reminders"] == 0

    async def test_an_evaluator_waiting_on_calibration_is_not_chased(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        """The evaluator's step stays open while their part is with
        calibration, but they cannot act on it then; the evaluation is waiting
        on calibration, which is what the list names and the scan chases."""
        calibrated = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=calibrated.id
        )
        url = f"/evaluations/{detail['id']}"
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        await evaluator.put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        sent = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert sent.json()["outcome"] == "sent_for_calibration"
        outbox.clear()

        await EvaluationNoticeService(dept.db).send_due_notices(
            now=_at(EVALUATOR_DUE + timedelta(days=1))
        )

        assert outbox.to(dept.evaluator, OVERDUE) == []
        assert outbox.to(dept.evaluator, REMINDER) == []
        assert (
            await _step(dept, detail["id"], "evaluator")
        ).overdue_notice_sent_at is None
        (row,) = (await (await make_client(dept.manager)).get("/evaluations")).json()
        assert row["current_step"] == "Calibration"


class TestFinalized:
    async def test_the_member_and_the_evaluator_are_told(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        outbox.clear()
        member = await make_client(dept.member)
        response = await member.post(
            f"{url}/sign",
            json={
                "signed_name": dept.member.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )
        assert response.status_code == 200, response.text

        (to_member,) = outbox.to(dept.member, FINALIZED)
        assert (
            to_member["summary"] == f"Your evaluation for {dept.period.name} is final."
        )
        (to_evaluator,) = outbox.to(dept.evaluator, FINALIZED)
        assert "which you conducted" in to_evaluator["summary"]
        assert outbox.to(dept.manager) == []


class TestPreferences:
    async def test_an_officer_may_switch_duties_off_but_a_member_cannot_opt_out(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        dept.evaluator.notification_preferences = {
            "email_kinds": {"evaluation_duties": False}
        }
        dept.member.notification_preferences = {"email_notifications": False}
        await dept.db.flush()

        await _draft(await make_client(dept.manager), dept)

        assert outbox.to(dept.evaluator) == []
        assert len(outbox.to(dept.member, WAITING)) == 1


class TestTheDailyScan:
    async def _drafted(self, dept: _Dept, make_client: ClientFactory) -> str:
        detail = await _draft(await make_client(dept.manager), dept)
        return detail["id"]

    async def test_a_reminder_goes_out_once_inside_the_window(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, monkeypatch
    ):
        # Drafted long before anything is due, so no stamp at opening.
        _set_notice_today(monkeypatch, date(2025, 12, 1))
        evaluation_id = await self._drafted(dept, make_client)
        outbox.clear()
        service = EvaluationNoticeService(dept.db)

        early = await service.send_due_notices(now=_at(SELF_DUE - timedelta(days=4)))
        assert outbox.sent == []
        assert early["reminders"] == 0

        await service.send_due_notices(now=_at(SELF_DUE - timedelta(days=3)))
        (notice,) = outbox.to(dept.member, REMINDER)
        assert notice["summary"] == (
            f"Your self-evaluation for {dept.period.name} is due soon."
        )
        assert outbox.to(dept.evaluator) == []
        assert (await _step(dept, evaluation_id, "self_evaluation")).reminder_sent_at

        outbox.clear()
        await service.send_due_notices(now=_at(SELF_DUE - timedelta(days=2)))
        assert outbox.to(dept.member) == []

    async def test_an_overdue_step_tells_the_actor_and_the_managers_once(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, monkeypatch
    ):
        _set_notice_today(monkeypatch, date(2025, 12, 1))
        evaluation_id = await self._drafted(dept, make_client)
        outbox.clear()
        service = EvaluationNoticeService(dept.db)

        counts = await service.send_due_notices(
            now=_at(EVALUATOR_DUE + timedelta(days=1))
        )
        assert counts["overdue"] == 2
        assert [n["summary"] for n in outbox.to(dept.evaluator, OVERDUE)] == [
            f"Your evaluation of {dept.member.full_name} for {dept.period.name} "
            "is past its due date."
        ]
        to_manager = sorted(n["summary"] for n in outbox.to(dept.manager, OVERDUE))
        assert to_manager == sorted(
            f"The {label} step of {dept.member.full_name}'s evaluation for "
            f"{dept.period.name} is past its due date."
            for label in ("Self_Evaluation", "Evaluator")
        )
        # A reader holds view_all, not manage: not an evaluation manager.
        assert outbox.to(dept.reader) == []
        # Late is late: no "due soon" for a step already overdue.
        assert outbox.to(dept.member, REMINDER) == []
        step = await _step(dept, evaluation_id, "evaluator")
        assert step.overdue_notice_sent_at is not None
        assert step.reminder_sent_at is not None

        outbox.clear()
        again = await service.send_due_notices(
            now=_at(EVALUATOR_DUE + timedelta(days=2))
        )
        assert outbox.sent == []
        assert again["overdue"] == 0

    async def test_a_mail_outage_leaves_the_step_to_be_tried_again(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, monkeypatch
    ):
        _set_notice_today(monkeypatch, date(2025, 12, 1))
        evaluation_id = await self._drafted(dept, make_client)
        recorder = EmailService.send_evaluation_notice

        async def down(self, *args, **kwargs):
            raise ConnectionError("SMTP unreachable")

        monkeypatch.setattr(EmailService, "send_evaluation_notice", down)
        service = EvaluationNoticeService(dept.db)
        day = _at(SELF_DUE - timedelta(days=1))
        assert (await service.send_due_notices(now=day))["reminders"] == 0
        step = await _step(dept, evaluation_id, "self_evaluation")
        assert step.reminder_sent_at is None

        monkeypatch.setattr(EmailService, "send_evaluation_notice", recorder)
        outbox.clear()
        assert (await service.send_due_notices(now=day))["reminders"] == 1
        assert len(outbox.to(dept.member, REMINDER)) == 1

    async def test_mail_the_provider_refused_leaves_the_step_to_be_tried_again(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        """What an outage looks like in production: ``send_email`` does not
        raise when the provider fails, it reports nothing sent."""
        _set_notice_today(monkeypatch, date(2025, 12, 1))
        evaluation_id = await self._drafted(dept, make_client)
        delivered: list[int] = [0]

        async def send_email(self, **kwargs):
            return delivered[0], 1 - delivered[0]

        monkeypatch.setattr(EmailService, "send_email", send_email)
        service = EvaluationNoticeService(dept.db)
        day = _at(SELF_DUE + timedelta(days=1))

        assert (await service.send_due_notices(now=day))["overdue"] == 0
        step = await _step(dept, evaluation_id, "self_evaluation")
        assert step.overdue_notice_sent_at is None
        assert step.reminder_sent_at is None

        delivered[0] = 1
        assert (await service.send_due_notices(now=day))["overdue"] == 1
        await dept.db.refresh(step)
        assert step.overdue_notice_sent_at is not None

    async def test_a_step_whose_opening_notice_failed_is_still_reminded(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        """A step opening inside its reminder window skips the reminder only
        because the opening notice gave the due date. One that never went
        out gave nobody anything."""

        async def send_email(self, **kwargs):
            return 0, 1

        monkeypatch.setattr(EmailService, "send_email", send_email)
        _set_notice_today(monkeypatch, SELF_DUE - timedelta(days=1))
        detail = await _draft(await make_client(dept.manager), dept)
        step = await _step(dept, detail["id"], "self_evaluation")
        assert step.reminder_sent_at is None

    async def test_a_closed_step_is_not_chased(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, monkeypatch
    ):
        _set_notice_today(monkeypatch, date(2025, 12, 1))
        evaluation_id = await self._drafted(dept, make_client)
        member = await make_client(dept.member)
        url = f"/evaluations/{evaluation_id}"
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        outbox.clear()

        await EvaluationNoticeService(dept.db).send_due_notices(
            now=_at(SELF_DUE + timedelta(days=1))
        )
        assert outbox.to(dept.member) == []

    async def test_a_departments_template_switch_is_honoured_by_the_sender(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        """Through the real sender: a switched-off template sends nothing."""
        calls: list[str] = []

        async def fake_send_email(self, **kwargs):
            calls.append(kwargs["template_type"])
            return 1, 0

        async def switched_off(self, organization_id, template_type):
            return template_type == WAITING

        from app.services.email_template_service import EmailTemplateService

        monkeypatch.setattr(EmailService, "send_email", fake_send_email)
        monkeypatch.setattr(EmailTemplateService, "is_switched_off", switched_off)
        await _draft(await make_client(dept.manager), dept)
        assert WAITING.value not in calls


def test_the_scan_is_scheduled_daily():
    from app.services import scheduled_tasks

    assert (
        scheduled_tasks.TASK_RUNNERS["evaluation_due_notices"]
        is scheduled_tasks.run_evaluation_due_notices
    )
    assert scheduled_tasks.SCHEDULE["evaluation_due_notices"]["frequency"] == "daily"


# --------------------------------------------------------- bulk drafting


class TestBulkDrafting:
    async def _preview(self, client: AsyncClient, dept: _Dept) -> dict:
        response = await client.get(
            "/evaluations/bulk-preview", params={"period_id": dept.period.id}
        )
        assert response.status_code == 200, response.text
        return {row["member"]["id"]: row for row in response.json()["rows"]}

    async def test_the_preview_says_what_each_member_would_get(
        self, dept: _Dept, make_client: ClientFactory
    ):
        manager = await make_client(dept.manager)
        drafted = await _user(dept.db, dept.org, [])
        await _draft(manager, dept, member=drafted)

        rows = await self._preview(manager, dept)

        member = rows[dept.member.id]
        assert member["template"]["name"] == dept.template.name
        # No supervisor who conducts: the drafting manager evaluates.
        assert member["evaluator"]["id"] == dept.manager.id
        assert member["skip_reason"] is None
        assert rows[drafted.id]["skip_reason"] == (
            "Already has an evaluation for this period."
        )
        # The manager is a member too, and cannot be their own evaluator.
        assert rows[dept.manager.id]["evaluator"] is None
        assert rows[dept.manager.id]["skip_reason"] is None

    async def test_drafting_the_kept_members_reports_each_one(
        self, dept: _Dept, make_client: ClientFactory
    ):
        manager = await make_client(dept.manager)
        already = await _user(dept.db, dept.org, [])
        await _draft(manager, dept, member=already)

        response = await manager.post(
            "/evaluations/bulk",
            json={
                "period_id": dept.period.id,
                "items": [
                    {"member_id": dept.member.id, "evaluator_id": dept.evaluator.id},
                    {"member_id": dept.reader.id},
                    {"member_id": already.id},
                ],
            },
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["drafted"] == 2
        results = {r["member_id"]: r for r in body["results"]}
        assert results[already.id]["error"].endswith(
            "already has an evaluation for " f"'{dept.period.name}'."
        )

        evaluations = {
            e.member_id: e
            for e in (
                await dept.db.execute(
                    select(Evaluation).where(Evaluation.period_id == dept.period.id)
                )
            )
            .scalars()
            .all()
        }
        assert evaluations[dept.member.id].evaluator_id == dept.evaluator.id
        assert evaluations[dept.reader.id].evaluator_id == dept.manager.id
        assert (
            results[dept.member.id]["evaluation_id"] == evaluations[dept.member.id].id
        )

    async def test_only_a_manager_drafts_in_bulk(
        self, dept: _Dept, make_client: ClientFactory
    ):
        conductor = await make_client(dept.evaluator)
        preview = await conductor.get(
            "/evaluations/bulk-preview", params={"period_id": dept.period.id}
        )
        assert preview.status_code == 403
        drafted = await conductor.post(
            "/evaluations/bulk",
            json={
                "period_id": dept.period.id,
                "items": [{"member_id": dept.member.id}],
            },
        )
        assert drafted.status_code == 403

    async def test_a_member_listed_twice_is_refused(
        self, dept: _Dept, make_client: ClientFactory
    ):
        response = await (await make_client(dept.manager)).post(
            "/evaluations/bulk",
            json={
                "period_id": dept.period.id,
                "items": [{"member_id": dept.member.id}, {"member_id": dept.member.id}],
            },
        )
        assert response.status_code == 422

    async def test_another_departments_period_is_not_found(
        self, dept: _Dept, make_client: ClientFactory, db_session
    ):
        other_org = await _org(db_session)
        other_period = await _period(db_session, other_org)
        manager = await make_client(dept.manager)

        preview = await manager.get(
            "/evaluations/bulk-preview", params={"period_id": other_period.id}
        )
        assert preview.status_code == 400
        assert "not found" in preview.json()["detail"]
        drafted = await manager.post(
            "/evaluations/bulk",
            json={
                "period_id": other_period.id,
                "items": [{"member_id": dept.member.id}],
            },
        )
        assert drafted.status_code == 400


# ---------------------------------------------------------------- deletion


class TestDeletion:
    async def _deleter(self, dept: _Dept) -> User:
        return await _user(
            dept.db, dept.org, ["evaluations.delete", "evaluations.view_all"]
        )

    async def test_deleting_leaves_a_record_the_member_reads_and_emails_them(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}"
        deleter_user = await self._deleter(dept)
        deleter = await make_client(deleter_user)
        assert (await deleter.get(url)).json()["viewer"]["can_delete"] is True
        outbox.clear()

        response = await deleter.post(
            f"{url}/delete", json={"reason": "  Drafted for the wrong member.  "}
        )
        assert response.status_code == 200, response.text
        record = response.json()
        assert record["reason"] == "Drafted for the wrong member."
        assert record["deleted_by_name"] == deleter_user.full_name
        assert record["evaluator_name"] == dept.evaluator.full_name
        assert record["was_finalized"] is False

        assert (await deleter.get(url)).status_code == 404
        steps = (
            await dept.db.execute(
                select(EvaluationStep).where(
                    EvaluationStep.evaluation_id == detail["id"]
                )
            )
        ).all()
        assert steps == []

        member = await make_client(dept.member)
        mine = (await member.get("/evaluations/mine/removed")).json()
        assert [(r["id"], r["reason"]) for r in mine] == [
            (record["id"], "Drafted for the wrong member.")
        ]
        (notice,) = outbox.to(dept.member, DELETED)
        assert notice["deleted_by_name"] == deleter_user.full_name
        assert notice["evaluations_url"].endswith("/reports/evaluations/mine")
        assert all("wrong member" not in str(v) for v in notice.values())

        audit = (
            await dept.db.execute(
                select(AuditLog).where(AuditLog.event_type == "evaluation_deleted")
            )
        ).scalar_one()
        assert audit.event_data["evaluation_id"] == detail["id"]

    async def test_a_finalized_evaluations_pdf_goes_with_it(
        self, dept: _Dept, make_client: ClientFactory
    ):
        from app.models.evaluation import EvaluationDocument
        from app.services import file_storage_service as file_storage

        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        member = await make_client(dept.member)
        signed = await member.post(
            f"{url}/sign",
            json={
                "signed_name": dept.member.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )
        assert signed.status_code == 200, signed.text
        document = (
            await dept.db.execute(
                select(EvaluationDocument).where(
                    EvaluationDocument.evaluation_id == detail["id"]
                )
            )
        ).scalar_one()
        stored = file_storage.resolve(
            document.file_path, dept.org, file_storage.StorageArea.EVALUATIONS
        )
        assert stored is not None
        assert await file_storage.exists(stored)

        response = await (await make_client(await self._deleter(dept))).post(
            f"{url}/delete", json={"reason": "Duplicate of the paper record."}
        )
        assert response.status_code == 200, response.text
        assert response.json()["was_finalized"] is True
        assert not await file_storage.exists(stored)
        remaining = (
            await dept.db.execute(
                select(EvaluationDocument.id).where(
                    EvaluationDocument.evaluation_id == detail["id"]
                )
            )
        ).all()
        assert remaining == []

    async def test_without_the_grant_nobody_deletes(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}"
        manager = await make_client(dept.manager)
        assert (await manager.get(url)).json()["viewer"]["can_delete"] is False
        response = await manager.post(f"{url}/delete", json={"reason": "Mistake."})
        assert response.status_code == 403

    async def test_nobody_deletes_their_own_evaluation(
        self, dept: _Dept, make_client: ClientFactory
    ):
        own = await self._deleter(dept)
        detail = await _draft(await make_client(dept.manager), dept, member=own)
        client = await make_client(own)
        url = f"/evaluations/{detail['id']}"
        assert (await client.get(url)).json()["viewer"]["can_delete"] is False
        response = await client.post(f"{url}/delete", json={"reason": "Not mine."})
        assert response.status_code == 403
        assert (await client.get(url)).status_code == 200

    async def test_another_departments_evaluation_is_not_found(
        self, dept: _Dept, make_client: ClientFactory, db_session
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        other_org = await _org(db_session)
        outsider = await _user(db_session, other_org, ["evaluations.delete"])
        response = await (await make_client(outsider)).post(
            f"/evaluations/{detail['id']}/delete", json={"reason": "Reach across."}
        )
        assert response.status_code == 404
        assert (
            await dept.db.execute(
                select(Evaluation.id).where(Evaluation.id == detail["id"])
            )
        ).scalar_one_or_none() == detail["id"]

    async def test_a_reason_is_required(self, dept: _Dept, make_client: ClientFactory):
        detail = await _draft(await make_client(dept.manager), dept)
        response = await (await make_client(await self._deleter(dept))).post(
            f"/evaluations/{detail['id']}/delete", json={"reason": "   "}
        )
        assert response.status_code == 422

    @pytest.mark.real_stepup
    async def test_deleting_requires_a_recent_re_verification(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        response = await (await make_client(await self._deleter(dept))).post(
            f"/evaluations/{detail['id']}/delete", json={"reason": "Mistake."}
        )
        assert response.status_code == 403
        assert response.headers.get("x-stepup-required") == "true"

    async def test_managers_read_the_departments_deletion_records(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        await (await make_client(await self._deleter(dept))).post(
            f"/evaluations/{detail['id']}/delete", json={"reason": "Mistake."}
        )
        manager = await make_client(dept.manager)
        everyone = (await manager.get("/evaluations/removed")).json()
        assert [r["member"]["id"] for r in everyone] == [dept.member.id]
        others = (
            await manager.get(
                "/evaluations/removed", params={"member_id": dept.reader.id}
            )
        ).json()
        assert others == []
        assert (
            await (await make_client(dept.evaluator)).get("/evaluations/removed")
        ).status_code == 403


# ---------------------------------------------------------------- amending

AMENDED = EmailTemplateType.EVALUATION_AMENDED


async def _finalized(
    dept: _Dept, make_client: ClientFactory, member: Optional[User] = None
) -> str:
    """An annual evaluation the member has acknowledged; returns its URL."""
    member = member or dept.member
    detail = await _draft(await make_client(dept.manager), dept, member=member)
    url = f"/evaluations/{detail['id']}"
    await _lock_evaluator(dept, make_client, url, member)
    signed = await (await make_client(member)).post(
        f"{url}/sign",
        json={
            "signed_name": member.full_name,
            "disposition": "acknowledged",
            "intent_confirmed": True,
        },
    )
    assert signed.status_code == 200, signed.text
    assert signed.json()["outcome"] == "finalized"
    return url


class TestManagerAfterFinalization:
    """A manager runs the process without reading personnel content, and
    finalizing an evaluation does not change that: "released" is what the
    member and their supervisor wait for, not a grant to everyone who can
    open the page."""

    async def test_a_manager_reads_no_content_of_a_finalized_evaluation(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await _finalized(dept, make_client)
        manager_only = await _user(dept.db, dept.org, ["evaluations.manage"])
        client = await make_client(manager_only)
        seen = (await client.get(url)).json()
        assert seen["status"] == "finalized"
        assert seen["parts"] == []
        assert seen["data"] is None
        assert seen["sources"] == []
        assert seen["signatures"] == []
        assert seen["document_available"] is False
        assert seen["response_document_available"] is False
        assert (await client.get(f"{url}/document")).status_code == 404

    async def test_the_member_and_a_reader_still_read_it(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await _finalized(dept, make_client)
        for user in (dept.member, dept.reader):
            client = await make_client(user)
            seen = (await client.get(url)).json()
            assert seen["data"] is not None
            assert len(seen["signatures"]) == 1
            assert seen["document_available"] is True
            assert (await client.get(f"{url}/document")).status_code == 200


class TestDocumentBuildFailure:
    """Finalizing commits the signature first and freezes the PDF after it. A
    PDF that cannot be built then must not cost the action its audit row, nor
    turn the committed action into an error: the download builds it later."""

    async def test_a_failed_pdf_keeps_the_signature_audited_and_answers_200(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        from app.services import evaluation_document_service as documents

        def broken(_record):
            raise RuntimeError("renderer unavailable")

        monkeypatch.setattr(documents, "render_evaluation_pdf", broken)
        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        signed = await (await make_client(dept.member)).post(
            f"{url}/sign",
            json={
                "signed_name": dept.member.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )

        assert signed.status_code == 200, signed.text
        assert signed.json()["outcome"] == "finalized"
        audited = (
            (
                await dept.db.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "evaluation_signed",
                        AuditLog.user_id == dept.member.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(audited) == 1

    async def test_a_failed_response_pdf_keeps_the_response_audited(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        from app.services import evaluation_document_service as documents

        url = await _finalized(dept, make_client)

        def broken(_record):
            raise RuntimeError("renderer unavailable")

        monkeypatch.setattr(documents, "render_evaluation_pdf", broken)
        member = await make_client(dept.member)
        await member.put(f"{url}/response", json={"text": "My response."})
        submitted = await member.post(f"{url}/response/submit")

        assert submitted.status_code == 200, submitted.text
        audited = (
            (
                await dept.db.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "evaluation_response_submitted"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(audited) == 1


class TestAmending:
    @pytest.mark.real_stepup
    async def test_amending_requires_a_recent_re_verification(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        """Amending discards the signed PDF, the earlier parts and any member
        response, so it asks the manager to confirm their identity again, as
        deleting does (owner decision 2026-12-05). Nothing is reopened until
        they have."""
        from app.api import dependencies

        # The member's acknowledgement that finalizes it is itself behind the
        # gate; only the amendment is meant to meet it here.
        verified = {"fresh": True}

        async def _fresh(db, token):
            return verified["fresh"]

        monkeypatch.setattr(dependencies, "_stepup_is_fresh", _fresh)
        url = await _finalized(dept, make_client)
        verified["fresh"] = False
        manager = await make_client(dept.manager)
        response = await manager.post(f"{url}/amend", json={"reason": "Wrong year."})
        assert response.status_code == 403
        assert response.headers.get("x-stepup-required") == "true"
        detail = (await manager.get(url)).json()
        assert (detail["status"], detail["revision"]) == ("finalized", 1)

    async def test_an_amended_check_in_does_not_promise_an_acknowledgement(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        """A check-in has no acknowledgement step, so the member's notice
        must not say they will be asked to acknowledge it again."""
        interim = await _template(
            dept.db, dept.org, name="Monthly check-in", kind="interim", workflow=INTERIM
        )
        detail = await _draft(
            await make_client(dept.manager),
            dept,
            kind="interim",
            template_id=interim.id,
        )
        url = f"/evaluations/{detail['id']}"
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        await evaluator.put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        locked = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert locked.json()["outcome"] == "finalized"
        outbox.clear()

        response = await (await make_client(dept.manager)).post(
            f"{url}/amend", json={"reason": "Wrong month."}
        )

        assert response.status_code == 200, response.text
        (notice,) = outbox.to(dept.member, AMENDED)
        assert notice["summary"] == (
            f"{dept.manager.full_name} amended your evaluation for "
            f"{dept.period.name}. It goes back through its steps."
        )

    async def test_an_amended_evaluation_keeps_its_original_figures(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        url = await _finalized(dept, make_client)
        manager = await make_client(dept.manager)
        before = (await manager.get(url)).json()["data"]
        assert (
            await manager.post(f"{url}/amend", json={"reason": "Corrected a comment."})
        ).status_code == 200
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org,
                user_id=dept.member.id,
                course_name="Late entry",
                training_type=TrainingType.CONTINUING_EDUCATION,
                hours_completed=3,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2025, 12, 20),
            )
        )
        await dept.db.flush()

        for person in (dept.evaluator, dept.manager):
            client = await make_client(person)
            assert (await client.get(url)).json()["viewer"]["can_refresh_data"] is False
            response = await client.post(f"{url}/refresh-data")
            assert response.status_code == 400
            assert response.json()["detail"] == (
                "An amended evaluation keeps the figures it was first written with."
            )
        assert (await manager.get(url)).json()["data"] == before

    async def test_amending_reopens_from_the_evaluator_and_tells_the_member(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, monkeypatch
    ):
        from app.models.evaluation import EvaluationDocument
        from app.services import file_storage_service as file_storage

        url = await _finalized(dept, make_client)
        evaluation_id = url.rsplit("/", 1)[-1]
        document = (
            await dept.db.execute(
                select(EvaluationDocument).where(
                    EvaluationDocument.evaluation_id == evaluation_id
                )
            )
        ).scalar_one()
        stored = file_storage.resolve(
            document.file_path, dept.org, file_storage.StorageArea.EVALUATIONS
        )
        assert stored is not None
        manager = await make_client(dept.manager)
        assert (await manager.get(url)).json()["viewer"]["can_amend"] is True
        await _set_today(monkeypatch, date(2026, 3, 1))
        outbox.clear()

        response = await manager.post(
            f"{url}/amend",
            json={"reason": "  The meetings comment named the wrong year. "},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert (body["revision"], body["status"]) == (2, "in_progress")
        steps = {s["key"]: s for s in body["steps"]}
        assert steps["self_evaluation"]["status"] == "completed"
        assert steps["evaluator"]["status"] == "open"
        # The template's 16 days between the self-evaluation and the
        # evaluator, counted from the amendment.
        assert steps["evaluator"]["due_date"] == "2026-03-17"
        assert steps["member_acknowledgement"]["status"] == "pending"
        assert steps["member_acknowledgement"]["due_date"] == "2026-04-14"
        assert body["signatures"] == []
        (amendment,) = body["amendments"]
        assert amendment["reason"] == "The meetings comment named the wrong year."
        assert amendment["amended_by_name"] == dept.manager.full_name
        assert (amendment["from_revision"], amendment["to_revision"]) == (1, 2)

        evaluator = await make_client(dept.evaluator)
        as_evaluator = (await evaluator.get(url)).json()
        assert as_evaluator["viewer"]["can_edit_evaluation"] is True
        evaluator_part = next(
            p for p in as_evaluator["parts"] if p["kind"] == "evaluator"
        )
        assert evaluator_part["status"] == "draft"
        assert evaluator_part["content"]["answers"]["meetings"]["text"] == (
            "Steady attendance."
        )

        as_member = (await (await make_client(dept.member)).get(url)).json()
        assert [a["reason"] for a in as_member["amendments"]] == [
            "The meetings comment named the wrong year."
        ]
        # The earlier revision's PDF is gone with its text.
        assert not await file_storage.exists(stored)
        assert (
            await dept.db.execute(
                select(EvaluationDocument.id).where(
                    EvaluationDocument.evaluation_id == evaluation_id
                )
            )
        ).all() == []

        (notice,) = outbox.to(dept.member, AMENDED)
        assert notice["summary"].startswith(f"{dept.manager.full_name} amended your")
        assert notice["summary"].endswith("you will be asked to acknowledge it again.")
        assert "wrong year" not in str(notice)
        assert len(outbox.to(dept.evaluator, WAITING)) == 1

        audit = (
            await dept.db.execute(
                select(AuditLog).where(AuditLog.event_type == "evaluation_amended")
            )
        ).scalar_one()
        assert audit.event_data["documents_removed"] == 1

    async def test_the_new_revision_finalizes_with_the_reason_on_its_pdf(
        self, dept: _Dept, make_client: ClientFactory
    ):
        import io

        from pypdf import PdfReader

        url = await _finalized(dept, make_client)
        manager = await make_client(dept.manager)
        await manager.post(f"{url}/amend", json={"reason": "Corrected a comment."})
        evaluator = await make_client(dept.evaluator)
        resubmitted = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert resubmitted.status_code == 200, resubmitted.text
        member = await make_client(dept.member)
        assert (await member.get(url)).json()["viewer"]["can_sign"] is not None
        signed = await member.post(
            f"{url}/sign",
            json={
                "signed_name": dept.member.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )
        assert signed.json()["outcome"] == "finalized"

        pdf = await member.get(f"{url}/document")
        assert pdf.status_code == 200
        text = " ".join(
            page.extract_text() for page in PdfReader(io.BytesIO(pdf.content)).pages
        )
        assert "Amendments" in text
        assert "Corrected a comment." in text

    async def test_everyone_who_signed_is_told(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox, db_session
    ):
        approver = await _user(db_session, dept.org, [], position_name="Board")
        workflow = {
            "steps": [
                *ANNUAL["steps"][:2],
                {
                    "key": "board",
                    "type": "approval",
                    "label": "Board approval",
                    "actor": {
                        "kind": "position",
                        "position_id": approver.positions[0].id,
                    },
                    "due_days": 45,
                },
                ANNUAL["steps"][2],
            ]
        }
        template = await _template(
            dept.db, dept.org, name="With approval", workflow=workflow
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        for signer, disposition in (
            (approver, "signed"),
            (dept.member, "acknowledged"),
        ):
            signed = await (await make_client(signer)).post(
                f"{url}/sign",
                json={
                    "signed_name": signer.full_name,
                    "disposition": disposition,
                    "intent_confirmed": True,
                },
            )
            assert signed.status_code == 200, signed.text
        outbox.clear()

        response = await (await make_client(dept.manager)).post(
            f"{url}/amend", json={"reason": "Board asked for a correction."}
        )
        assert response.status_code == 200, response.text
        (notice,) = outbox.to(approver, AMENDED)
        assert "which you signed" in notice["summary"]
        assert len(outbox.to(dept.member, AMENDED)) == 1

    async def test_only_a_finalized_evaluation_is_amended(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        manager = await make_client(dept.manager)
        url = f"/evaluations/{detail['id']}"
        assert (await manager.get(url)).json()["viewer"]["can_amend"] is False
        response = await manager.post(f"{url}/amend", json={"reason": "Too soon."})
        assert response.status_code == 400
        assert "finalized" in response.json()["detail"]

    async def test_without_manage_nobody_amends(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await _finalized(dept, make_client)
        for user in (dept.evaluator, dept.reader, dept.member):
            client = await make_client(user)
            response = await client.post(f"{url}/amend", json={"reason": "Mine."})
            assert response.status_code == 403, user.id
            assert (await client.get(url)).json()["viewer"]["can_amend"] is False

    async def test_nobody_amends_their_own_evaluation(
        self, dept: _Dept, make_client: ClientFactory
    ):
        own = await _user(dept.db, dept.org, ["evaluations.manage"])
        url = await _finalized(dept, make_client, member=own)
        response = await (await make_client(own)).post(
            f"{url}/amend", json={"reason": "Improve my rating."}
        )
        assert response.status_code == 403

    async def test_another_departments_evaluation_is_not_found(
        self, dept: _Dept, make_client: ClientFactory, db_session
    ):
        url = await _finalized(dept, make_client)
        outsider = await _user(
            db_session, await _org(db_session), ["evaluations.manage"]
        )
        response = await (await make_client(outsider)).post(
            f"{url}/amend", json={"reason": "Reach across."}
        )
        assert response.status_code == 404

    async def test_a_reason_is_required(self, dept: _Dept, make_client: ClientFactory):
        url = await _finalized(dept, make_client)
        response = await (await make_client(dept.manager)).post(
            f"{url}/amend", json={"reason": "  "}
        )
        assert response.status_code == 422


# --------------------------------------------------------------- response

RESPONSE = EmailTemplateType.EVALUATION_RESPONSE


def _pdf_text(content: bytes) -> str:
    import io

    from pypdf import PdfReader

    return " ".join(
        page.extract_text() for page in PdfReader(io.BytesIO(content)).pages
    )


class TestMemberResponse:
    async def test_a_pdf_built_after_the_evaluator_is_gone_carries_the_signed_hash(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        """The fingerprint on a PDF is the one the signatures attested to,
        whenever the PDF is built. ``evaluator_id`` is in that fingerprint and
        is set to NULL when the evaluator's account is hard-deleted, so one
        worked out afresh for the response's PDF named a different record."""
        from app.models.evaluation import EvaluationDocument, EvaluationSignature

        url = await _finalized(dept, make_client)
        evaluation_id = url.rsplit("/", 1)[-1]
        member = await make_client(dept.member)
        assert (await member.get(f"{url}/document")).status_code == 200
        evaluation = await dept.db.get(Evaluation, evaluation_id)
        evaluation.evaluator_id = None
        await dept.db.flush()

        await member.put(f"{url}/response", json={"text": "Noted, with thanks."})
        assert (await member.post(f"{url}/response/submit")).status_code == 200
        assert (await member.get(f"{url}/document")).status_code == 200

        signed = (
            await dept.db.execute(
                select(EvaluationSignature.content_hash).where(
                    EvaluationSignature.evaluation_id == evaluation_id
                )
            )
        ).scalar_one()
        hashes = (
            (
                await dept.db.execute(
                    select(EvaluationDocument.content_hash).where(
                        EvaluationDocument.evaluation_id == evaluation_id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert hashes == [signed, signed]

    async def test_a_submitted_response_joins_the_record_and_a_second_pdf(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        from app.models.evaluation import EvaluationDocument

        url = await _finalized(dept, make_client)
        evaluation_id = url.rsplit("/", 1)[-1]
        member = await make_client(dept.member)
        evaluator = await make_client(dept.evaluator)
        signed_pdf = await member.get(f"{url}/document")
        assert signed_pdf.status_code == 200
        assert (await member.get(url)).json()["viewer"]["can_respond"] is True
        outbox.clear()

        saved = await member.put(
            f"{url}/response", json={"text": "  I led two drills the form missed.  "}
        )
        assert saved.status_code == 200, saved.text
        # A draft is the member's alone.
        assert not any(
            p["kind"] == "member_response"
            for p in (await evaluator.get(url)).json()["parts"]
        )

        submitted = await member.post(f"{url}/response/submit")
        assert submitted.status_code == 200, submitted.text
        body = submitted.json()
        assert body["viewer"]["can_respond"] is False
        assert body["response_document_available"] is True

        as_evaluator = (await evaluator.get(url)).json()
        (response,) = [
            p for p in as_evaluator["parts"] if p["kind"] == "member_response"
        ]
        assert response["status"] == "submitted"
        assert response["content"]["overall_comment"] == (
            "I led two drills the form missed."
        )

        (to_evaluator,) = outbox.to(dept.evaluator, RESPONSE)
        assert to_evaluator["summary"] == (
            f"{dept.member.full_name} attached a written response to their "
            f"evaluation for {dept.period.name}."
        )
        assert "drills" not in str(to_evaluator)
        assert len(outbox.to(dept.manager, RESPONSE)) == 1
        assert outbox.to(dept.member, RESPONSE) == []

        latest = await evaluator.get(f"{url}/document")
        assert "I led two drills the form missed." in _pdf_text(latest.content)
        assert "with-response" in latest.headers["content-disposition"]
        original = await evaluator.get(f"{url}/document", params={"version": "signed"})
        assert original.content == signed_pdf.content
        assert "I led two drills" not in _pdf_text(original.content)
        documents = (
            (
                await dept.db.execute(
                    select(EvaluationDocument).where(
                        EvaluationDocument.evaluation_id == evaluation_id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(d.includes_response for d in documents) == [False, True]
        # The response is outside what the signatures attested to.
        assert len({d.content_hash for d in documents}) == 1

        audit = (
            await dept.db.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "evaluation_response_submitted"
                )
            )
        ).scalar_one()
        assert audit.event_data["evaluation_id"] == evaluation_id

    async def test_a_response_is_final_once_submitted(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await _finalized(dept, make_client)
        member = await make_client(dept.member)
        await member.put(f"{url}/response", json={"text": "First."})
        await member.post(f"{url}/response/submit")
        again = await member.put(f"{url}/response", json={"text": "Second."})
        assert again.status_code == 400
        assert "already been submitted" in again.json()["detail"]
        assert (await member.post(f"{url}/response/submit")).status_code == 400

    async def test_the_window_closes(
        self, dept: _Dept, make_client: ClientFactory, monkeypatch
    ):
        url = await _finalized(dept, make_client)
        member = await make_client(dept.member)
        due = date.fromisoformat((await member.get(url)).json()["response_due"])
        assert due == datetime.now(timezone.utc).date() + timedelta(days=30)

        await _set_today(monkeypatch, due + timedelta(days=1))
        assert (await member.get(url)).json()["viewer"]["can_respond"] is False
        late = await member.put(f"{url}/response", json={"text": "Late."})
        assert late.status_code == 400
        assert late.json()["detail"] == (
            f"Responses to this evaluation closed on {due:%B} {due.day}, {due.year}."
        )

    async def test_only_the_member_responds_and_only_once_it_is_final(
        self, dept: _Dept, make_client: ClientFactory
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        member = await make_client(dept.member)
        early = await member.put(
            f"/evaluations/{detail['id']}/response", json={"text": "Too soon."}
        )
        assert early.status_code == 400

        url = await _finalized(
            dept, make_client, member=await _user(dept.db, dept.org, [])
        )
        for officer in (dept.evaluator, dept.manager):
            response = await (await make_client(officer)).put(
                f"{url}/response", json={"text": "Not mine to write."}
            )
            assert response.status_code == 403, officer.id
        stranger = await _user(dept.db, dept.org, [])
        assert (
            await (await make_client(stranger)).put(
                f"{url}/response", json={"text": "Who?"}
            )
        ).status_code == 404

    async def test_nothing_to_submit_and_blank_text_are_refused(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await _finalized(dept, make_client)
        member = await make_client(dept.member)
        assert (await member.post(f"{url}/response/submit")).status_code == 400
        assert (
            await member.put(f"{url}/response", json={"text": "   "})
        ).status_code == 422

    async def test_the_member_can_discard_a_saved_draft(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """A saved draft could be replaced but never cleared, since saving
        needs text. Discarding removes it; discarding nothing is a no-op; and
        a submitted response, which is final, cannot be discarded."""
        url = await _finalized(dept, make_client)
        member = await make_client(dept.member)
        await member.put(f"{url}/response", json={"text": "Second thoughts."})

        discarded = await member.delete(f"{url}/response")

        assert discarded.status_code == 200, discarded.text
        assert not any(
            p["kind"] == "member_response" for p in discarded.json()["parts"]
        )
        assert discarded.json()["viewer"]["can_respond"] is True
        assert (await member.delete(f"{url}/response")).status_code == 200
        assert (await member.post(f"{url}/response/submit")).status_code == 400

        evaluator = await make_client(dept.evaluator)
        assert (await evaluator.delete(f"{url}/response")).status_code == 403

        await member.put(f"{url}/response", json={"text": "Final words."})
        await member.post(f"{url}/response/submit")
        final = await member.delete(f"{url}/response")
        assert final.status_code == 400
        assert "already been submitted" in final.json()["detail"]

    async def test_an_amendment_takes_the_response_with_the_earlier_text(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await _finalized(dept, make_client)
        member = await make_client(dept.member)
        await member.put(f"{url}/response", json={"text": "About the old text."})
        await member.post(f"{url}/response/submit")
        await (await make_client(dept.manager)).post(
            f"{url}/amend", json={"reason": "Rewritten after the response."}
        )
        reopened = (await member.get(url)).json()
        assert not any(p["kind"] == "member_response" for p in reopened["parts"])
        assert reopened["response_due"] is None
        assert reopened["response_document_available"] is False


# ------------------------------------------------------- calibration flags


class TestCalibrationFlags:
    async def _at_calibration(self, dept: _Dept, make_client: ClientFactory) -> str:
        template = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        return url

    async def test_flags_reach_the_evaluator_and_later_the_member(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        url = await self._at_calibration(dept, make_client)
        outbox.clear()

        calibrated = await (await make_client(dept.reader)).post(
            f"{url}/calibration/complete",
            json={"flagged_items": ["training", "training"]},
        )
        assert calibrated.status_code == 200, calibrated.text
        assert calibrated.json()["calibration_flags"] == ["training"]

        evaluator = await make_client(dept.evaluator)
        assert (await evaluator.get(url)).json()["calibration_flags"] == ["training"]
        (notice,) = outbox.to(dept.evaluator, WAITING)
        assert "flagged for you to revisit" in notice["summary"]
        assert "Training" not in notice["summary"]

        member = await make_client(dept.member)
        # Not released yet: the evaluator has not resubmitted.
        assert (await member.get(url)).json()["calibration_flags"] == []
        resubmitted = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert resubmitted.status_code == 200, resubmitted.text
        assert (await member.get(url)).json()["calibration_flags"] == ["training"]

        audit = (
            await dept.db.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "evaluation_calibration_completed"
                )
            )
        ).scalar_one()
        assert audit.event_data["flagged_items"] == 1

    async def test_only_the_evaluators_items_can_be_flagged(
        self, dept: _Dept, make_client: ClientFactory
    ):
        url = await self._at_calibration(dept, make_client)
        reader = await make_client(dept.reader)
        response = await reader.post(
            f"{url}/calibration/complete", json={"flagged_items": ["no_such_item"]}
        )
        assert response.status_code == 400
        assert (await reader.get(url)).json()["viewer"]["can_calibrate"] is True

    async def test_without_flags_the_evaluator_is_told_to_go_on(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        url = await self._at_calibration(dept, make_client)
        outbox.clear()
        calibrated = await (await make_client(dept.reader)).post(
            f"{url}/calibration/complete", json={"flagged_items": []}
        )
        assert calibrated.json()["calibration_flags"] == []
        (notice,) = outbox.to(dept.evaluator, WAITING)
        assert "flagged" not in notice["summary"]


async def _supervise(
    dept: _Dept,
    member: User,
    supervisor: User,
    *,
    starts_on: Optional[date] = None,
    ends_on: Optional[date] = None,
    organization_id: Optional[str] = None,
) -> None:
    """Record that ``supervisor`` supervises ``member`` over the given dates
    (default: from today, open-ended)."""
    from app.models.member_supervisor import MemberSupervisorAssignment

    dept.db.add(
        MemberSupervisorAssignment(
            organization_id=organization_id or dept.org,
            member_id=member.id,
            supervisor_id=supervisor.id,
            starts_on=starts_on or datetime.now(timezone.utc).date(),
            ends_on=ends_on,
        )
    )
    await dept.db.flush()


class TestCrewSupervisor:
    """A member's supervisor today reads their evaluations, by relationship
    rather than by grant (owner decision 2026-11-01, crew views): every one
    listed, the content once it is finalized, and never a write."""

    async def test_the_supervisor_lists_and_reads_a_finalized_evaluation(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        captain = await _user(dept.db, dept.org, [])
        await _supervise(dept, dept.member, captain)
        url = await _finalized(dept, make_client)
        client = await make_client(captain)

        listed = (await client.get("/evaluations/crew")).json()
        assert [e["id"] for e in listed] == [url.rsplit("/", 1)[-1]]

        seen = (await client.get(url)).json()
        assert sorted(p["kind"] for p in seen["parts"]) == [
            "evaluator",
            "self_evaluation",
        ]
        assert seen["data"] is not None
        assert seen["document_available"] is True
        assert seen["viewer"]["can_sign"] is None
        assert seen["viewer"]["can_edit_evaluation"] is False

    async def test_the_supervisor_sees_the_steps_the_member_sees(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        """Calibration is never shown to the member, so it is not shown to
        the supervisor, who reads what the member may read."""
        captain = await _user(dept.db, dept.org, [])
        await _supervise(dept, dept.member, captain)
        template = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        as_member = (await (await make_client(dept.member)).get(url)).json()
        client = await make_client(captain)

        seen = (await client.get(url)).json()
        (listed,) = (await client.get("/evaluations/crew")).json()

        assert [s["key"] for s in seen["steps"]] == [
            s["key"] for s in as_member["steps"]
        ]
        assert "calibration" not in [s["key"] for s in seen["steps"]]
        assert seen["current_step"] == as_member["current_step"]
        assert listed["current_step"] == as_member["current_step"]

    async def test_content_opens_when_it_is_released_to_the_member(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        captain = await _user(dept.db, dept.org, [])
        await _supervise(dept, dept.member, captain)
        detail = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{detail['id']}"
        member = await make_client(dept.member)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        await (await make_client(dept.evaluator)).put(
            f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
        )
        client = await make_client(captain)

        listed = (await client.get("/evaluations/crew")).json()
        assert [e["status"] for e in listed] == ["in_progress"]
        seen = (await client.get(url)).json()
        assert seen["parts"] == []
        assert seen["data"] is None
        # Writes never consult the relationship: to them the supervisor is
        # nobody, so the evaluation does not exist.
        assert (
            await client.put(
                f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS}
            )
        ).status_code == 404

        await _lock_evaluator(dept, make_client, url)
        seen = (await client.get(url)).json()
        assert seen["status"] == "in_progress"
        assert sorted(p["kind"] for p in seen["parts"]) == [
            "evaluator",
            "self_evaluation",
        ]
        assert seen["viewer"]["can_sign"] is None

    async def test_anyone_else_is_told_it_does_not_exist(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        today = datetime.now(timezone.utc).date()
        former = await _user(dept.db, dept.org, [])
        stranger = await _user(dept.db, dept.org, [])
        elsewhere = await _user(dept.db, dept.org, [])
        await _supervise(
            dept,
            dept.member,
            former,
            starts_on=today - timedelta(days=90),
            ends_on=today - timedelta(days=1),
        )
        # A row filed under another department grants nothing here.
        await _supervise(
            dept, dept.member, elsewhere, organization_id=await _org(dept.db)
        )
        url = await _finalized(dept, make_client)

        for user in (former, stranger, elsewhere):
            client = await make_client(user)
            assert (await client.get(url)).status_code == 404
            assert (await client.get(f"{url}/document")).status_code == 404
            assert (await client.get("/evaluations/crew")).json() == []


async def _next_period(dept: _Dept, year: int = 2026) -> EvaluationPeriod:
    period = EvaluationPeriod(
        organization_id=dept.org,
        name=f"{year} Annual {_uid()[:4]}",
        start_date=date(year, 1, 1),
        end_date=date(year, 12, 31),
    )
    dept.db.add(period)
    await dept.db.flush()
    return period


class TestPreviousReview:
    """A review shows the member's last finalized review on the same form,
    to whoever could open that one, and to nobody else."""

    async def test_the_evaluator_sees_last_years_grade(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        last_url = await _finalized(dept, make_client)
        evaluator = await make_client(dept.evaluator)
        last = (await evaluator.get(last_url)).json()
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )

        seen = (await evaluator.get(f"/evaluations/{this['id']}")).json()

        previous = seen["previous_review"]
        assert previous["evaluation_id"] == last["id"]
        assert previous["period_name"] == dept.period.name
        assert previous["overall"] == f"{last['weighted_overall']:g}% (weighted)"
        # The earlier review has nothing before it.
        assert last["previous_review"] is None

    async def test_the_member_sees_their_own_last_review(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        last_url = await _finalized(dept, make_client)
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )
        member = await make_client(dept.member)

        seen = (await member.get(f"/evaluations/{this['id']}")).json()

        assert seen["previous_review"]["evaluation_id"] == last_url.rsplit("/", 1)[-1]

    async def test_an_evaluator_who_could_not_open_last_years_sees_nothing(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await _finalized(dept, make_client)
        newcomer = await _user(dept.db, dept.org, ["evaluations.conduct"])
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
            evaluator_id=newcomer.id,
        )

        seen = (
            await (await make_client(newcomer)).get(f"/evaluations/{this['id']}")
        ).json()

        assert seen["previous_review"] is None

    async def test_an_unfinished_or_other_form_review_is_not_last_years(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        manager = await make_client(dept.manager)
        # 2025's review on this form was drafted but never finished.
        await _draft(manager, dept)
        # 2024's was finished, but on another form.
        other = await _template(dept.db, dept.org, name="Other Annual")
        older = await _draft(
            manager,
            dept,
            period_id=(await _next_period(dept, 2024)).id,
            template_id=other.id,
        )
        other_url = f"/evaluations/{older['id']}"
        await _lock_evaluator(dept, make_client, other_url)
        signed = await (await make_client(dept.member)).post(
            f"{other_url}/sign",
            json={
                "signed_name": dept.member.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )
        assert signed.json()["outcome"] == "finalized"
        this = await _draft(
            manager,
            dept,
            period_id=(await _next_period(dept)).id,
            template_id=dept.template.id,
        )

        seen = (
            await (await make_client(dept.evaluator)).get(f"/evaluations/{this['id']}")
        ).json()

        assert seen["previous_review"] is None


GOAL_SECTION = {
    "key": "development",
    "title": "Development",
    "items": [
        {
            "key": "last_goals",
            "label": "Last year's goals",
            "tool": "goal_review",
            "include_in_self_evaluation": False,
        },
        {
            "key": "goals",
            "label": "Goals for the coming year",
            "tool": "goals",
            "include_in_self_evaluation": False,
        },
    ],
}


async def _with_goal_review(dept: _Dept) -> None:
    """Gives the department's form a goals item and a goal-review item."""
    version = (
        await dept.db.execute(
            select(EvaluationTemplateVersion).where(
                EvaluationTemplateVersion.template_id == dept.template.id
            )
        )
    ).scalar_one()
    version.definition = {
        **DEFINITION,
        "sections": [*DEFINITION["sections"], GOAL_SECTION],
    }
    await dept.db.flush()


async def _finish(
    dept: _Dept, make_client: ClientFactory, url: str, evaluator_content: dict
) -> None:
    member = await make_client(dept.member)
    evaluator = await make_client(dept.evaluator)
    await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
    await member.post(f"{url}/parts/self_evaluation/submit")
    saved = await evaluator.put(
        f"{url}/parts/evaluator", json={"content": evaluator_content}
    )
    assert saved.status_code == 200, saved.text
    submitted = await evaluator.post(f"{url}/parts/evaluator/submit")
    assert submitted.status_code == 200, submitted.text
    signed = await member.post(
        f"{url}/sign",
        json={
            "signed_name": dept.member.full_name,
            "disposition": "acknowledged",
            "intent_confirmed": True,
        },
    )
    assert signed.json()["outcome"] == "finalized", signed.text


def _answers(**extra: dict) -> dict:
    return {"answers": {**EVALUATOR_ANSWERS["answers"], **extra}}


class TestGoalReview:
    """This year's review rates each goal last year's set, from a copy taken
    when it was drafted, so the goals and their results are on its record."""

    async def _last_year(self, dept: _Dept, make_client: ClientFactory) -> str:
        await _with_goal_review(dept)
        last = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{last['id']}"
        # The first review has no goals before it, so there is nothing to rate.
        assert last["goals_under_review"] is None
        await _finish(
            dept, make_client, url, _answers(goals={"text": "Lead two drills."})
        )
        return last["id"]

    async def test_the_builders_preview_shows_the_goals_a_draft_would_copy(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await _with_goal_review(dept)
        definition = TemplateDefinition.model_validate(
            {**DEFINITION, "sections": [*DEFINITION["sections"], GOAL_SECTION]}
        )
        this_year = await _next_period(dept)
        service = EvaluationService(dept.db)

        async def preview(member_id, template_id=dept.template.id):
            return await service.preview_template(
                dept.org, definition, member_id, this_year.id, template_id
            )

        # A first review on the form: nothing for the item to rate.
        first = await preview(dept.member.id)
        assert first["sample"] is False
        assert first["goals_under_review"] is None

        last = await _draft(await make_client(dept.manager), dept)
        await _finish(
            dept,
            make_client,
            f"/evaluations/{last['id']}",
            _answers(goals={"text": "Lead two drills."}),
        )

        second = await preview(dept.member.id)
        assert second["goals_under_review"]["evaluation_id"] == last["id"]
        assert [g["text"] for g in second["goals_under_review"]["goals"]] == [
            "Lead two drills."
        ]
        # Another member has no review on the form, a form not yet saved has
        # no reviews at all, and sample figures have no member.
        assert (await preview(dept.evaluator.id))["goals_under_review"] is None
        assert (await preview(dept.member.id, None))["goals_under_review"] is None
        assert "goals_under_review" not in await preview(None)

    async def test_last_years_goals_are_copied_and_must_be_rated(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        last_id = await self._last_year(dept, make_client)
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )
        url = f"/evaluations/{this['id']}"
        evaluator = await make_client(dept.evaluator)
        member = await make_client(dept.member)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")

        copied = this["goals_under_review"]
        assert copied["evaluation_id"] == last_id
        # Last year's goals were sent as free text, which a save stores as
        # one goal on the list.
        assert copied["goals"] == [
            {
                "key": "goals:goal-1",
                "label": "Goals for the coming year",
                "text": "Lead two drills.",
                "target_date": None,
            }
        ]

        unrated = _answers(goals={"text": "Earn Officer I."})
        await evaluator.put(f"{url}/parts/evaluator", json={"content": unrated})
        refused = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert refused.status_code == 400
        assert "rate each of the last review's goals" in refused.text

        rated = _answers(
            goals={"text": "Earn Officer I."},
            last_goals={
                "goal_ratings": {
                    "goals:goal-1": {"result": "met", "comment": "Led three."}
                }
            },
        )
        saved = await evaluator.put(f"{url}/parts/evaluator", json={"content": rated})
        assert saved.status_code == 200, saved.text
        submitted = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert submitted.status_code == 200, submitted.text

    async def test_each_goal_on_last_years_list_is_rated_on_its_own(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await _with_goal_review(dept)
        last = await _draft(await make_client(dept.manager), dept)
        await _finish(
            dept,
            make_client,
            f"/evaluations/{last['id']}",
            _answers(
                goals={
                    "goals": [
                        {
                            "id": "drills",
                            "text": "Lead two drills.",
                            "target_date": "2026-06-30",
                        },
                        {"id": "officer", "text": "Earn Officer I."},
                    ]
                }
            ),
        )
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )
        url = f"/evaluations/{this['id']}"
        member = await make_client(dept.member)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        evaluator = await make_client(dept.evaluator)

        assert this["goals_under_review"]["goals"] == [
            {
                "key": "goals:drills",
                "label": "Goals for the coming year, goal 1",
                "text": "Lead two drills.",
                "target_date": "2026-06-30",
            },
            {
                "key": "goals:officer",
                "label": "Goals for the coming year, goal 2",
                "text": "Earn Officer I.",
                "target_date": None,
            },
        ]
        next_goals = {"goals": [{"id": "g1", "text": "Pass the driver course."}]}
        one_rated = _answers(
            goals=next_goals,
            last_goals={"goal_ratings": {"goals:drills": {"result": "met"}}},
        )
        await evaluator.put(f"{url}/parts/evaluator", json={"content": one_rated})
        refused = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert refused.status_code == 400
        assert "rate each of the last review's goals" in refused.text

        both_rated = _answers(
            goals=next_goals,
            last_goals={
                "goal_ratings": {
                    "goals:drills": {"result": "met"},
                    "goals:officer": {"result": "not_met"},
                }
            },
        )
        await evaluator.put(f"{url}/parts/evaluator", json={"content": both_rated})
        submitted = await evaluator.post(f"{url}/parts/evaluator/submit")
        assert submitted.status_code == 200, submitted.text

    async def test_a_goal_last_year_did_not_set_cannot_be_rated(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await self._last_year(dept, make_client)
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )

        response = await (await make_client(dept.evaluator)).put(
            f"/evaluations/{this['id']}/parts/evaluator",
            json={
                "content": _answers(
                    last_goals={"goal_ratings": {"invented": {"result": "met"}}}
                )
            },
        )

        assert response.status_code == 400
        assert "not among the last review's goals" in response.text

    async def test_an_evaluator_who_could_not_open_last_years_still_sees_its_goals(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        # The department's decision of 2026-11-21: whoever takes part in this
        # review sees the goals it rates, though not the rest of last year's.
        await self._last_year(dept, make_client)
        newcomer = await _user(dept.db, dept.org, ["evaluations.conduct"])
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
            evaluator_id=newcomer.id,
        )

        seen = (
            await (await make_client(newcomer)).get(f"/evaluations/{this['id']}")
        ).json()

        assert seen["previous_review"] is None
        assert [g["text"] for g in seen["goals_under_review"]["goals"]] == [
            "Lead two drills."
        ]

    async def test_a_manager_without_view_all_does_not_read_the_goals(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await self._last_year(dept, make_client)
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )
        manager_only = await _user(dept.db, dept.org, ["evaluations.manage"])

        seen = (
            await (await make_client(manager_only)).get(f"/evaluations/{this['id']}")
        ).json()

        assert seen["goals_under_review"] is None

    async def test_the_signed_record_prints_each_goal_and_its_result(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        from app.services.evaluation_document_service import (
            EvaluationDocumentService,
        )

        await self._last_year(dept, make_client)
        this = await _draft(
            await make_client(dept.manager),
            dept,
            period_id=(await _next_period(dept)).id,
        )
        await _finish(
            dept,
            make_client,
            f"/evaluations/{this['id']}",
            _answers(
                goals={"text": "Earn Officer I."},
                last_goals={
                    "goal_ratings": {
                        "goals:goal-1": {
                            "result": "partly_met",
                            "comment": "Led one.",
                        }
                    }
                },
            ),
        )
        documents = EvaluationDocumentService(dept.db)
        evaluation = await documents.evaluations._evaluation(dept.org, this["id"])
        assert evaluation is not None
        record = await documents._record(
            evaluation, await documents.evaluations._parts(evaluation)
        )

        item = next(
            i
            for section in record["sections"]
            for i in section["items"]
            if i["label"] == "Last year's goals"
        )
        assert item["evaluator"]["notes"] == [
            (
                "Goals for the coming year",
                "Lead two drills.\nResult: Partly met\nComment: Led one.",
            )
        ]


class TestGradeSpread:
    """GET /evaluations/grade-spread: each evaluator's finalized reviews in a
    period counted by grade, beside the department's, for view_all."""

    async def _evaluator_rated(self, dept: _Dept) -> None:
        version = (
            await dept.db.execute(
                select(EvaluationTemplateVersion).where(
                    EvaluationTemplateVersion.template_id == dept.template.id
                )
            )
        ).scalar_one()
        version.definition = {**DEFINITION, "overall_mode": "evaluator"}
        await dept.db.flush()

    async def _finished(
        self,
        dept: _Dept,
        make_client: ClientFactory,
        evaluator: User,
        rating: Optional[int],
    ) -> None:
        member_user = await _user(dept.db, dept.org, [])
        detail = await _draft(
            await make_client(dept.manager),
            dept,
            member=member_user,
            evaluator_id=evaluator.id,
        )
        url = f"/evaluations/{detail['id']}"
        member = await make_client(member_user)
        writer = await make_client(evaluator)
        await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
        await member.post(f"{url}/parts/self_evaluation/submit")
        content = {**EVALUATOR_ANSWERS}
        if rating is not None:
            content["overall_rating"] = rating
        await writer.put(f"{url}/parts/evaluator", json={"content": content})
        submitted = await writer.post(f"{url}/parts/evaluator/submit")
        assert submitted.status_code == 200, submitted.text
        signed = await member.post(
            f"{url}/sign",
            json={
                "signed_name": member_user.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )
        assert signed.json()["outcome"] == "finalized", signed.text

    async def test_each_evaluators_finished_reviews_are_counted_by_grade(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await self._evaluator_rated(dept)
        second = await _user(dept.db, dept.org, ["evaluations.conduct"])
        await self._finished(dept, make_client, dept.evaluator, 4)
        await self._finished(dept, make_client, dept.evaluator, 4)
        await self._finished(dept, make_client, dept.evaluator, 2)
        await self._finished(dept, make_client, second, 5)
        # Not counted: a review still in progress.
        await _draft(await make_client(dept.manager), dept)

        response = await (await make_client(dept.reader)).get(
            "/evaluations/grade-spread", params={"period_id": dept.period.id}
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["levels"] == [
            "Unsatisfactory",
            "Needs improvement",
            "Meets expectations",
            "Exceeds expectations",
            "Outstanding",
        ]
        by_name = {e["name"]: e for e in body["evaluators"]}
        assert by_name[dept.evaluator.full_name]["counts"] == [0, 1, 0, 2, 0]
        assert by_name[dept.evaluator.full_name]["total"] == 3
        assert by_name[second.full_name]["counts"] == [0, 0, 0, 0, 1]
        assert body["department"] == {
            "counts": [0, 1, 0, 2, 1],
            "other": 0,
            "total": 4,
        }

    async def test_a_weighted_percentage_is_counted_apart_from_the_grades(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await _finalized(dept, make_client)

        body = (
            await (await make_client(dept.reader)).get(
                "/evaluations/grade-spread", params={"period_id": dept.period.id}
            )
        ).json()

        assert body["department"] == {"counts": [0, 0, 0, 0, 0], "other": 1, "total": 1}

    async def test_it_needs_view_all_and_a_period_of_this_department(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        url = f"/evaluations/grade-spread?period_id={dept.period.id}"
        assert (await (await make_client(dept.evaluator)).get(url)).status_code == 403
        elsewhere = await _period(dept.db, await _org(dept.db))
        missing = await (await make_client(dept.reader)).get(
            f"/evaluations/grade-spread?period_id={elsewhere.id}"
        )
        assert missing.status_code == 404


class TestPeriodPdfs:
    """GET /evaluations/export-pdfs: the signed PDF of every finalized
    evaluation in a period in one zip, for view_all, with step-up."""

    URL = "/evaluations/export-pdfs"

    async def test_view_all_gets_each_finished_reviews_signed_pdf(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        import io
        import zipfile

        from app.models.audit import AuditLog

        other = await _user(dept.db, dept.org, [])
        await _finalized(dept, make_client)
        await _finalized(dept, make_client, member=other)
        # Not included: a review still in progress.
        await _draft(
            await make_client(dept.manager),
            dept,
            member=await _user(dept.db, dept.org, []),
        )

        response = await (await make_client(dept.reader)).get(
            self.URL, params={"period_id": dept.period.id}
        )

        assert response.status_code == 200, response.text
        assert response.headers["content-type"] == "application/zip"
        assert response.headers["cache-control"] == "no-store"
        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            names = sorted(bundle.namelist())
            assert names == sorted(
                f"{member.full_name} - {dept.template.name} - 2025-12-31.pdf"
                for member in (dept.member, other)
            )
            assert all(bundle.read(name).startswith(b"%PDF") for name in names)
        audited = (
            await dept.db.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "evaluation_period_pdfs_exported"
                )
            )
        ).scalar_one()
        assert audited.event_data == {"period_id": dept.period.id, "documents": 2}

    @pytest.mark.parametrize(("status", "held"), [("finalized", 1), ("in_progress", 0)])
    async def test_the_zip_follows_the_lists_status_filter(
        self,
        dept: _Dept,
        make_client: ClientFactory,
        outbox: _Outbox,
        status: str,
        held: int,
    ):
        """Owner decision 2026-12-16: the Show filter is sent with the request."""
        import io
        import zipfile

        await _finalized(dept, make_client)

        response = await (await make_client(dept.reader)).get(
            self.URL, params={"period_id": dept.period.id, "status": status}
        )

        assert response.status_code == 200, response.text
        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            assert len(bundle.namelist()) == held

    async def test_a_pdf_missing_from_storage_is_named_not_dropped(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        import io
        import os
        import zipfile

        from app.models.evaluation import EvaluationDocument
        from app.services import file_storage_service as file_storage

        url = await _finalized(dept, make_client)
        document = (
            await dept.db.execute(
                select(EvaluationDocument).where(
                    EvaluationDocument.evaluation_id == url.rsplit("/", 1)[-1]
                )
            )
        ).scalar_one()
        stored = file_storage.resolve(
            document.file_path, dept.org, file_storage.StorageArea.EVALUATIONS
        )
        assert stored is not None
        os.remove(stored)

        response = await (await make_client(dept.reader)).get(
            self.URL, params={"period_id": dept.period.id}
        )

        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            assert bundle.namelist() == ["NOT INCLUDED.txt"]
            assert dept.member.full_name in bundle.read("NOT INCLUDED.txt").decode()

    async def test_it_needs_view_all_and_a_period_of_this_department(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        params = {"period_id": dept.period.id}
        conductor = await make_client(dept.evaluator)
        assert (await conductor.get(self.URL, params=params)).status_code == 403
        elsewhere = await _period(dept.db, await _org(dept.db))
        missing = await (await make_client(dept.reader)).get(
            self.URL, params={"period_id": elsewhere.id}
        )
        assert missing.status_code == 404

    @pytest.mark.real_stepup
    async def test_it_requires_a_recent_re_verification(
        self, dept: _Dept, make_client: ClientFactory
    ):
        response = await (await make_client(dept.reader)).get(
            self.URL, params={"period_id": dept.period.id}
        )
        assert response.status_code == 403
        assert response.headers.get("x-stepup-required") == "true"


class TestPeriodResults:
    """The conduct list's grade column and the period export: for a holder of
    evaluations.view_all, finalized reviews only."""

    async def test_view_all_sees_the_grade_of_a_finalized_review_only(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        done_url = await _finalized(dept, make_client)
        other = await _user(dept.db, dept.org, [])
        open_one = await _draft(await make_client(dept.manager), dept, member=other)
        reader = await make_client(dept.reader)
        done = (await reader.get(done_url)).json()

        listed = {
            e["id"]: e["overall_grade"]
            for e in (
                await reader.get(f"/evaluations?period_id={dept.period.id}")
            ).json()
        }

        assert listed[done["id"]] == f"{done['weighted_overall']:g}% (weighted)"
        assert listed[open_one["id"]] is None

    async def test_a_conductor_or_manager_without_view_all_sees_no_grades(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await _finalized(dept, make_client)
        runs_it = await _user(dept.db, dept.org, ["evaluations.manage"])

        for user in (dept.evaluator, runs_it):
            listed = (await (await make_client(user)).get("/evaluations")).json()
            assert listed
            assert {e["overall_grade"] for e in listed} == {None}

    async def test_the_export_lists_the_period_with_grades_and_is_audited(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        done_url = await _finalized(dept, make_client)
        reader = await make_client(dept.reader)
        done = (await reader.get(done_url)).json()

        response = await reader.get(f"/evaluations/export?period_id={dept.period.id}")

        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith("text/csv")
        assert "attachment" in response.headers["content-disposition"]
        lines = response.text.removeprefix(UTF8_BOM).strip().splitlines()
        assert lines[0] == "Member,Form,Evaluator,Status,Waiting on,Overall grade"
        assert lines[1].startswith(dept.member.full_name + ",")
        assert lines[1].endswith(
            f",Finalized,,{done['weighted_overall']:g}% (weighted)"
        )
        logged = (
            (
                await dept.db.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "evaluation_period_exported"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert [row.event_data["period_id"] for row in logged] == [dept.period.id]

    async def test_the_export_needs_view_all_and_a_period_of_this_department(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        url = f"/evaluations/export?period_id={dept.period.id}"
        assert (await (await make_client(dept.evaluator)).get(url)).status_code == 403

        other_org = await _org(dept.db)
        elsewhere = await _period(dept.db, other_org)
        missing = await (await make_client(dept.reader)).get(
            f"/evaluations/export?period_id={elsewhere.id}"
        )
        assert missing.status_code == 404


class TestReassigningAPeriod:
    """Handing one person's open work in a period to another: evaluations
    they have not submitted as evaluator, and steps that name them."""

    async def _period_url(self, dept: _Dept) -> str:
        return f"/evaluations/periods/{dept.period.id}"

    async def test_preview_changes_nothing_and_apply_moves_the_evaluators_drafts(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        manager = await make_client(dept.manager)
        first = await _draft(manager, dept)
        second = await _draft(manager, dept, member=await _user(dept.db, dept.org, []))
        old = await make_client(dept.evaluator)
        await old.put(
            f"/evaluations/{first['id']}/parts/evaluator",
            json={"content": EVALUATOR_ANSWERS},
        )
        successor = await _user(dept.db, dept.org, ["evaluations.conduct"])
        base = await self._period_url(dept)

        options = (await manager.get(f"{base}/reassign-options")).json()
        assert {o["user_id"]: o["evaluations"] for o in options} == {
            dept.evaluator.id: 2
        }
        preview = await manager.get(
            f"{base}/reassign-preview",
            params={"from_user_id": dept.evaluator.id, "to_user_id": successor.id},
        )
        assert preview.status_code == 200, preview.text
        assert sorted(r["evaluation_id"] for r in preview.json()["rows"]) == sorted(
            [first["id"], second["id"]]
        )
        assert all(
            r["moves_evaluator"] and r["skipped_reason"] is None
            for r in preview.json()["rows"]
        )
        assert (await old.get(f"/evaluations/{first['id']}")).status_code == 200

        outbox.clear()
        applied = await manager.post(
            f"{base}/reassign",
            json={"from_user_id": dept.evaluator.id, "to_user_id": successor.id},
        )

        assert applied.status_code == 200, applied.text
        assert applied.json()["rows"] == preview.json()["rows"]
        new = await make_client(successor)
        seen = (await new.get(f"/evaluations/{first['id']}")).json()
        assert seen["evaluator"]["id"] == successor.id
        assert seen["viewer"]["can_edit_evaluation"] is True
        # The draft stays for the new evaluator to finish.
        evaluator_part = next(p for p in seen["parts"] if p["kind"] == "evaluator")
        assert evaluator_part["content"]["answers"]["meetings"]["text"] == (
            "Steady attendance."
        )
        assert (await old.get(f"/evaluations/{first['id']}")).status_code == 404
        assert len(outbox.to(successor, WAITING)) == 2
        audited = (
            (
                await dept.db.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "evaluation_work_reassigned"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert sorted(a.event_data["evaluation_id"] for a in audited) == sorted(
            [first["id"], second["id"]]
        )

    async def test_whoever_calibrated_an_evaluation_cannot_become_its_evaluator(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """The evaluator never calibrates their own evaluation, whichever
        came first: someone who already calibrated it, named on the step or
        not, is not handed the evaluator's part."""
        template = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        manager = await make_client(dept.manager)
        detail = await _draft(manager, dept, template_id=template.id)
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        calibrator = await _user(
            dept.db, dept.org, ["evaluations.view_all", "evaluations.conduct"]
        )
        done = await (await make_client(calibrator)).post(
            f"{url}/calibration/complete", json={"flagged_items": []}
        )
        assert done.status_code == 200, done.text

        applied = await manager.post(
            f"{await self._period_url(dept)}/reassign",
            json={"from_user_id": dept.evaluator.id, "to_user_id": calibrator.id},
        )

        assert applied.status_code == 200, applied.text
        (row,) = applied.json()["rows"]
        assert "calibrat" in row["skipped_reason"]
        assert (await manager.get(url)).json()["evaluator"]["id"] == dept.evaluator.id

    async def test_a_manager_cannot_hand_over_work_on_their_own_evaluation(
        self, dept: _Dept, make_client: ClientFactory
    ):
        """Nobody acts on their own evaluation through an officer's grant:
        choosing who evaluates you is acting on it."""
        other_manager = await _user(dept.db, dept.org, ["evaluations.manage"])
        await _draft(
            await make_client(other_manager),
            dept,
            member=dept.manager,
            evaluator_id=dept.evaluator.id,
        )
        other = await _draft(await make_client(dept.manager), dept)
        successor = await _user(dept.db, dept.org, ["evaluations.conduct"])
        body = {"from_user_id": dept.evaluator.id, "to_user_id": successor.id}
        base = await self._period_url(dept)
        manager = await make_client(dept.manager)

        preview = await manager.get(f"{base}/reassign-preview", params=body)
        applied = await manager.post(f"{base}/reassign", json=body)

        assert applied.status_code == 200, applied.text
        assert applied.json()["rows"] == preview.json()["rows"]
        rows = {r["evaluation_id"]: r for r in applied.json()["rows"]}
        assert rows[other["id"]]["skipped_reason"] is None
        (own,) = [r for key, r in rows.items() if key != other["id"]]
        assert own["skipped_reason"] == "This is your own evaluation."

    async def test_work_left_by_a_hard_deleted_evaluator_can_be_handed_over(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        """A hard-deleted account sets ``evaluator_id`` (and the draft's
        author) to NULL. That work was listed under nobody and so could only
        be deleted; it is now offered as "Deleted account" and moves like any
        other evaluator's."""
        manager = await make_client(dept.manager)
        detail = await _draft(manager, dept)
        await (await make_client(dept.evaluator)).put(
            f"/evaluations/{detail['id']}/parts/evaluator",
            json={"content": EVALUATOR_ANSWERS},
        )
        # What ON DELETE SET NULL leaves behind, without deleting the account
        # (its other rows would refuse that in this fixture).
        from app.models.evaluation import EvaluationPart

        evaluation = await dept.db.get(Evaluation, detail["id"])
        evaluation.evaluator_id = None
        for part in (
            await dept.db.execute(
                select(EvaluationPart).where(
                    EvaluationPart.evaluation_id == detail["id"]
                )
            )
        ).scalars():
            if part.author_id == dept.evaluator.id:
                part.author_id = None
        await dept.db.flush()
        successor = await _user(dept.db, dept.org, ["evaluations.conduct"])
        base = await self._period_url(dept)

        options = (await manager.get(f"{base}/reassign-options")).json()
        assert options == [
            {"user_id": "no-evaluator", "name": "Deleted account", "evaluations": 1}
        ]
        outbox.clear()
        applied = await manager.post(
            f"{base}/reassign",
            json={"from_user_id": "no-evaluator", "to_user_id": successor.id},
        )

        assert applied.status_code == 200, applied.text
        assert applied.json()["from_name"] == "Deleted account"
        (row,) = applied.json()["rows"]
        assert (row["evaluation_id"], row["moves_evaluator"], row["steps"]) == (
            detail["id"],
            True,
            [],
        )
        seen = (
            await (await make_client(successor)).get(f"/evaluations/{detail['id']}")
        ).json()
        assert seen["evaluator"]["id"] == successor.id
        assert seen["viewer"]["can_edit_evaluation"] is True
        evaluator_part = next(p for p in seen["parts"] if p["kind"] == "evaluator")
        assert evaluator_part["content"]["answers"]["meetings"]["text"] == (
            "Steady attendance."
        )
        assert len(outbox.to(successor, WAITING)) == 1
        # The successor now holds it, and nothing is left under no one.
        assert (await manager.get(f"{base}/reassign-options")).json() == [
            {"user_id": successor.id, "name": successor.full_name, "evaluations": 1}
        ]

    async def test_a_submitted_evaluation_stays_with_its_evaluator(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        await _lock_evaluator(dept, make_client, f"/evaluations/{detail['id']}")
        successor = await _user(dept.db, dept.org, ["evaluations.conduct"])

        applied = await (await make_client(dept.manager)).post(
            f"{await self._period_url(dept)}/reassign",
            json={"from_user_id": dept.evaluator.id, "to_user_id": successor.id},
        )

        assert applied.json()["rows"] == []
        evaluation = await dept.db.get(Evaluation, detail["id"])
        await dept.db.refresh(evaluation)
        assert evaluation.evaluator_id == dept.evaluator.id

    async def test_someone_who_cannot_conduct_evaluations_is_skipped(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        detail = await _draft(await make_client(dept.manager), dept)
        bystander = await _user(dept.db, dept.org, [])

        applied = await (await make_client(dept.manager)).post(
            f"{await self._period_url(dept)}/reassign",
            json={"from_user_id": dept.evaluator.id, "to_user_id": bystander.id},
        )

        rows = applied.json()["rows"]
        assert [r["evaluation_id"] for r in rows] == [detail["id"]]
        assert "not able to conduct evaluations" in rows[0]["skipped_reason"]
        evaluation = await dept.db.get(Evaluation, detail["id"])
        await dept.db.refresh(evaluation)
        assert evaluation.evaluator_id == dept.evaluator.id

    async def test_a_named_approval_moves_but_never_to_the_evaluator(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        chief = await _user(dept.db, dept.org, [], position_name="Chief")
        template = await _template(
            dept.db,
            dept.org,
            name=f"Approved {_uid()[:4]}",
            workflow=_approvals(chief.positions[0].id),
            member_class="operational",
        )
        manager = await make_client(dept.manager)
        detail = await _draft(manager, dept, template_id=template.id)
        url = f"/evaluations/{detail['id']}"
        deputy = await _user(dept.db, dept.org, [])
        named = await manager.put(
            f"{url}/steps/approval_1/assignee", json={"assignee_id": deputy.id}
        )
        assert named.status_code == 200, named.text
        base = await self._period_url(dept)

        onto_evaluator = await manager.post(
            f"{base}/reassign",
            json={"from_user_id": deputy.id, "to_user_id": dept.evaluator.id},
        )
        assert onto_evaluator.json()["rows"][0]["skipped_reason"] is not None
        assert (await _step(dept, detail["id"], "approval_1")).assignee_id == (
            deputy.id
        )

        successor = await _user(dept.db, dept.org, [])
        moved = await manager.post(
            f"{base}/reassign",
            json={"from_user_id": deputy.id, "to_user_id": successor.id},
        )
        assert moved.json()["rows"] == [
            {
                "evaluation_id": detail["id"],
                "member_name": dept.member.full_name,
                "moves_evaluator": False,
                "steps": ["Approval 1"],
                "skipped_reason": None,
            }
        ]
        step = await _step(dept, detail["id"], "approval_1")
        await dept.db.refresh(step)
        assert step.assignee_id == successor.id

    async def test_it_needs_manage_and_a_period_of_this_department(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        await _draft(await make_client(dept.manager), dept)
        body = {"from_user_id": dept.evaluator.id, "to_user_id": dept.manager.id}
        base = await self._period_url(dept)
        conductor = await make_client(dept.evaluator)
        assert (await conductor.post(f"{base}/reassign", json=body)).status_code == 403
        assert (await conductor.get(f"{base}/reassign-options")).status_code == 403

        elsewhere = await _period(dept.db, await _org(dept.db))
        missing = await (await make_client(dept.manager)).post(
            f"/evaluations/periods/{elsewhere.id}/reassign", json=body
        )
        assert missing.status_code == 404

    @pytest.mark.real_stepup
    async def test_reassigning_requires_a_recent_re_verification(
        self, dept: _Dept, make_client: ClientFactory
    ):
        response = await (await make_client(dept.manager)).post(
            f"{await self._period_url(dept)}/reassign",
            json={"from_user_id": dept.evaluator.id, "to_user_id": dept.manager.id},
        )
        assert response.status_code == 403
        assert response.headers.get("x-stepup-required") == "true"


class TestReviewHistory:
    """GET /evaluations/{id}/history: the member's other finalized reviews,
    newest first, with the grade that stood, for evaluations.view_all."""

    async def test_view_all_sees_the_members_other_finished_reviews_newest_first(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        manager = await make_client(dept.manager)
        reader = await make_client(dept.reader)
        older_url = await _finalized(dept, make_client)
        older = (await reader.get(older_url)).json()
        # Not listed: another member's finished review.
        await _finalized(dept, make_client, member=await _user(dept.db, dept.org, []))
        # 2024's review on another form, finished.
        other_form = await _template(dept.db, dept.org, name="Other Annual")
        earliest = await _draft(
            manager,
            dept,
            period_id=(await _next_period(dept, 2024)).id,
            template_id=other_form.id,
        )
        await _lock_evaluator(dept, make_client, f"/evaluations/{earliest['id']}")
        signed = await (await make_client(dept.member)).post(
            f"/evaluations/{earliest['id']}/sign",
            json={
                "signed_name": dept.member.full_name,
                "disposition": "acknowledged",
                "intent_confirmed": True,
            },
        )
        assert signed.json()["outcome"] == "finalized"
        # Not listed: the review being read, and an unfinished one.
        this = await _draft(
            manager,
            dept,
            period_id=(await _next_period(dept)).id,
            template_id=dept.template.id,
        )
        await _draft(
            manager,
            dept,
            period_id=(await _next_period(dept, 2027)).id,
            template_id=dept.template.id,
        )

        response = await reader.get(f"/evaluations/{this['id']}/history")

        assert response.status_code == 200, response.text
        assert response.json() == [
            {
                "evaluation_id": older["id"],
                "template_name": dept.template.name,
                "period_name": dept.period.name,
                "period_start": "2025-01-01",
                "period_end": "2025-12-31",
                "overall": f"{older['weighted_overall']:g}% (weighted)",
            },
            {
                "evaluation_id": earliest["id"],
                "template_name": "Other Annual",
                "period_name": earliest["period_name"],
                "period_start": "2024-01-01",
                "period_end": "2024-12-31",
                "overall": f"{older['weighted_overall']:g}% (weighted)",
            },
        ]

    async def test_it_needs_view_all_and_an_evaluation_of_this_department(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        this = await _draft(await make_client(dept.manager), dept)
        url = f"/evaluations/{this['id']}/history"
        assert (await (await make_client(dept.evaluator)).get(url)).status_code == 403
        assert (await (await make_client(dept.member)).get(url)).status_code == 403

        other_org = await _org(dept.db)
        other_template = await _template(dept.db, other_org)
        version_id = (
            await dept.db.execute(
                select(EvaluationTemplateVersion.id).where(
                    EvaluationTemplateVersion.template_id == other_template.id
                )
            )
        ).scalar_one()
        elsewhere = Evaluation(
            organization_id=other_org,
            member_id=(await _user(dept.db, other_org, [])).id,
            template_version_id=version_id,
            period_start=PERIOD[0],
            period_end=PERIOD[1],
        )
        dept.db.add(elsewhere)
        await dept.db.flush()

        missing = await (await make_client(dept.reader)).get(
            f"/evaluations/{elsewhere.id}/history"
        )
        assert missing.status_code == 404


def _approvals(*position_ids: str) -> dict:
    """A workflow with one approval step per position id, in order."""
    # WITH_APPROVAL_STEPS' own first two and last steps: ``_step`` is
    # redefined further up this module as the database helper.
    self_step, evaluator_step = WITH_APPROVAL_STEPS[0], WITH_APPROVAL_STEPS[1]
    acknowledgement = WITH_APPROVAL_STEPS[-1]
    return {
        "steps": [
            self_step,
            evaluator_step,
            *(
                {
                    "key": f"approval_{index}",
                    "type": "approval",
                    "label": f"Approval {index}",
                    "actor": {"kind": "position", "position_id": position_id},
                    "due_days": 40 + index,
                }
                for index, position_id in enumerate(position_ids, start=1)
            ),
            acknowledgement,
        ]
    }


def _sign_body(user: User) -> dict:
    return {
        "signed_name": user.full_name,
        "disposition": "signed",
        "intent_confirmed": True,
    }


async def _submitted_by(
    dept: _Dept, make_client: ClientFactory, url: str, evaluator: User
) -> None:
    """The member's self-evaluation and ``evaluator``'s part, submitted."""
    member = await make_client(dept.member)
    writer = await make_client(evaluator)
    await member.put(f"{url}/parts/self_evaluation", json={"content": SELF_ANSWERS})
    await member.post(f"{url}/parts/self_evaluation/submit")
    await writer.put(f"{url}/parts/evaluator", json={"content": EVALUATOR_ANSWERS})
    response = await writer.post(f"{url}/parts/evaluator/submit")
    assert response.status_code == 200, response.text


class TestSeparationOfDuties:
    """Owner decision 2026-11-16 (ADV2-4): the evaluator never approves or
    calibrates their own evaluation, nobody signs two approvals on one
    revision, and a manager may name who acts on a step nobody eligible
    holds."""

    async def _at_approval(
        self, dept: _Dept, make_client: ClientFactory, *position_ids: str
    ) -> str:
        template = await _template(
            dept.db,
            dept.org,
            name=f"Approved {_uid()[:4]}",
            workflow=_approvals(*position_ids),
            member_class="operational",
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        url = f"/evaluations/{detail['id']}"
        await _submitted_by(dept, make_client, url, dept.evaluator)
        return url

    async def _assign(
        self, client: AsyncClient, url: str, key: str, user: Optional[User]
    ):
        return await client.put(
            f"{url}/steps/{key}/assignee",
            json={"assignee_id": user.id if user else None},
        )

    async def test_the_evaluator_cannot_approve_their_own_evaluation(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        # The template's approval position is the one the evaluator holds:
        # a department whose only Captain wrote the evaluation.
        captain_position = dept.evaluator.positions[0].id
        outbox.clear()
        url = await self._at_approval(dept, make_client, captain_position)
        evaluator = await make_client(dept.evaluator)

        assert (await evaluator.get(url)).json()["viewer"]["can_sign"] is None
        refused = await evaluator.post(f"{url}/sign", json=_sign_body(dept.evaluator))
        assert refused.status_code == 403
        assert (await _step(dept, url.rsplit("/", 1)[1], "approval_1")).status == "open"
        # Nor is the evaluator asked to.
        assert not [
            notice
            for notice in outbox.to(dept.evaluator, WAITING)
            if "waiting for your approval" in notice["summary"]
        ]

    async def test_one_person_never_signs_two_approvals(
        self, dept: _Dept, make_client: ClientFactory
    ):
        chief = await _user(dept.db, dept.org, [], position_name="Chief")
        deputy = await _user(dept.db, dept.org, [])
        await dept.db.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": deputy.id, "p": chief.positions[0].id},
        )
        await dept.db.refresh(deputy, ["positions"])
        position = chief.positions[0].id
        url = await self._at_approval(dept, make_client, position, position)
        chief_client = await make_client(chief)

        signed = await chief_client.post(f"{url}/sign", json=_sign_body(chief))
        assert signed.status_code == 200, signed.text
        assert (await chief_client.get(url)).json()["viewer"]["can_sign"] is None
        again = await chief_client.post(f"{url}/sign", json=_sign_body(chief))
        assert again.status_code == 403

        deputy_client = await make_client(deputy)
        offered = (await deputy_client.get(url)).json()["viewer"]["can_sign"]
        assert offered["step_key"] == "approval_2"

    async def test_the_evaluator_cannot_calibrate_their_own_evaluation(
        self, dept: _Dept, make_client: ClientFactory
    ):
        captain = await _user(
            dept.db, dept.org, ["evaluations.conduct", "evaluations.view_all"]
        )
        template = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        detail = await _draft(
            await make_client(dept.manager),
            dept,
            template_id=template.id,
            evaluator_id=captain.id,
        )
        url = f"/evaluations/{detail['id']}"
        await _submitted_by(dept, make_client, url, captain)
        client = await make_client(captain)

        assert (await client.get(url)).json()["viewer"]["can_calibrate"] is False
        assert (await client.post(f"{url}/calibration/complete")).status_code == 403
        # Another view_all holder still calibrates.
        reader = await make_client(dept.reader)
        assert (await reader.get(url)).json()["viewer"]["can_calibrate"] is True
        assert (await reader.post(f"{url}/calibration/complete")).status_code == 200

    async def test_a_manager_names_who_approves_and_only_they_may(
        self, dept: _Dept, make_client: ClientFactory, outbox: _Outbox
    ):
        captain_position = dept.evaluator.positions[0].id
        holder = await _user(dept.db, dept.org, [])
        await dept.db.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": holder.id, "p": captain_position},
        )
        await dept.db.refresh(holder, ["positions"])
        lieutenant = await _user(dept.db, dept.org, [])
        url = await self._at_approval(dept, make_client, captain_position)
        manager = await make_client(dept.manager)

        listed = await manager.get(f"{url}/steps/approval_1/assignee-candidates")
        assert listed.status_code == 200, listed.text
        ids = {c["id"] for c in listed.json()["candidates"]}
        assert lieutenant.id in ids
        assert holder.id in ids
        assert dept.member.id not in ids
        assert dept.evaluator.id not in ids

        outbox.clear()
        assigned = await self._assign(manager, url, "approval_1", lieutenant)
        assert assigned.status_code == 200, assigned.text
        step = next(s for s in assigned.json()["steps"] if s["key"] == "approval_1")
        assert step["assignee"] == {"id": lieutenant.id, "name": lieutenant.full_name}
        # The open step's new signer is told; nobody else is.
        assert len(outbox.to(lieutenant, WAITING)) == 1
        assert outbox.to(holder, WAITING) == []

        # The name replaces the position's holders: one now has no step on
        # this evaluation, so it is not theirs to see.
        holder_client = await make_client(holder)
        assert (await holder_client.get(url)).status_code == 404
        assert (
            await holder_client.post(f"{url}/sign", json=_sign_body(holder))
        ).status_code == 404
        lieutenant_client = await make_client(lieutenant)
        view = await lieutenant_client.get(url)
        assert view.status_code == 200
        assert view.json()["viewer"]["can_sign"]["step_key"] == "approval_1"
        signed = await lieutenant_client.post(
            f"{url}/sign", json=_sign_body(lieutenant)
        )
        assert signed.status_code == 200, signed.text

        audit = (
            await dept.db.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "evaluation_step_assigned"
                )
            )
        ).scalar_one()
        assert audit.severity == "warning"
        assert audit.event_data["assignee_id"] == lieutenant.id
        assert audit.event_data["previous_assignee_id"] is None

    async def test_a_named_calibrator_needs_no_view_all(
        self, dept: _Dept, make_client: ClientFactory
    ):
        template = await _template(
            dept.db, dept.org, name="Calibrated", workflow=WITH_CALIBRATION
        )
        detail = await _draft(
            await make_client(dept.manager), dept, template_id=template.id
        )
        url = f"/evaluations/{detail['id']}"
        await _lock_evaluator(dept, make_client, url)
        calibrator = await _user(dept.db, dept.org, [])
        manager = await make_client(dept.manager)
        assert (
            await self._assign(manager, url, "calibration", calibrator)
        ).status_code == 200

        reader = await make_client(dept.reader)
        assert (await reader.get(url)).json()["viewer"]["can_calibrate"] is False
        assert (await reader.post(f"{url}/calibration/complete")).status_code == 403
        named = await make_client(calibrator)
        view = (await named.get(url)).json()
        assert view["viewer"]["can_calibrate"] is True
        assert any(p["kind"] == "evaluator" for p in view["parts"])
        assert (await named.post(f"{url}/calibration/complete")).status_code == 200

    async def test_clearing_the_name_hands_the_step_back(
        self, dept: _Dept, make_client: ClientFactory
    ):
        chief = await _user(dept.db, dept.org, [])
        other = await _user(dept.db, dept.org, [])
        url = await self._at_approval(dept, make_client, chief.positions[0].id)
        manager = await make_client(dept.manager)
        await self._assign(manager, url, "approval_1", other)
        chief_client = await make_client(chief)
        assert (await chief_client.get(url)).status_code == 404

        cleared = await self._assign(manager, url, "approval_1", None)
        assert cleared.status_code == 200
        step = next(s for s in cleared.json()["steps"] if s["key"] == "approval_1")
        assert step["assignee"] is None
        assert (await chief_client.get(url)).json()["viewer"]["can_sign"] is not None

    async def test_who_cannot_be_named_and_who_cannot_name(
        self, dept: _Dept, make_client: ClientFactory
    ):
        chief = await _user(dept.db, dept.org, [])
        url = await self._at_approval(dept, make_client, chief.positions[0].id)
        manager = await make_client(dept.manager)

        for barred in (dept.evaluator, dept.member):
            refused = await self._assign(manager, url, "approval_1", barred)
            assert refused.status_code == 400, refused.text
        not_assignable = await self._assign(manager, url, "evaluator", chief)
        assert not_assignable.status_code == 400

        stranger_org = await _org(dept.db)
        outsider = await _user(dept.db, stranger_org, [])
        assert (
            await self._assign(manager, url, "approval_1", outsider)
        ).status_code == 400

        # A view_all holder without manage may not assign.
        reader = await make_client(dept.reader)
        assert (await self._assign(reader, url, "approval_1", chief)).status_code == 403

        # A step already signed is not reassigned.
        chief_client = await make_client(chief)
        assert (
            await chief_client.post(f"{url}/sign", json=_sign_body(chief))
        ).status_code == 200
        done = await self._assign(manager, url, "approval_1", dept.reader)
        assert done.status_code == 400

    @pytest.mark.real_stepup
    async def test_assigning_requires_a_recent_re_verification(
        self, dept: _Dept, make_client: ClientFactory
    ):
        chief = await _user(dept.db, dept.org, [])
        url = await self._at_approval(dept, make_client, chief.positions[0].id)
        response = await self._assign(
            await make_client(dept.manager), url, "approval_1", dept.reader
        )
        assert response.status_code == 403
        assert response.headers.get("x-stepup-required") == "true"
