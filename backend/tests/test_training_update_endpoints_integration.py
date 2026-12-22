"""Training update endpoints refuse a ``null`` they cannot store, and never store one a
response cannot read back.

Most of these handlers wrote the payload with a bare ``setattr`` loop. An explicit
``null`` (the three-state update contract: omit, clear, set) then reached the database
in one of two ways, and both ended as a 500:

* a NOT NULL column (``name``, ``training_type``, ``frequency``, ``hours_completed``…)
  failed at the flush with an IntegrityError;
* a **nullable** column behind a response field that is not (``active``, ``sort_order``,
  ``status``, ``is_template``, ``warning_days_before``…) was stored, and then the
  response model failed on it, so the row answered 500 on every read until repaired.

Driven over HTTP against the real schema. The update routes, their body schemas and
their response schemas come from the application's own OpenAPI document, and each row is
built from its model, so a new field becomes a new case the day it is added. The cases
are paired, so a guard that refused every null, or none, fails one half: a NOT NULL
column or a column the response requires must be refused with exactly 400 or 422 and
keep its value; anything else must still clear.
"""

import re
import uuid
from collections.abc import AsyncGenerator
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.api import api_router
from app.core.database import Base, get_db
from app.models import training as t
from app.models.user import User

pytestmark = [pytest.mark.integration]

# path template -> model. The last path parameter is the row's own id; an earlier one is
# read off the row (``program_id`` on a phase). Routes whose synthetic row cannot be made
# readable are listed in _NOT_COVERED with the reason, not dropped silently.
_ROUTES: dict[str, Any] = {
    "/training/categories/{category_id}": t.TrainingCategory,
    "/training/courses/{course_id}": t.TrainingCourse,
    "/training/records/{record_id}": t.TrainingRecord,
    "/training/requirements/{requirement_id}": t.TrainingRequirement,
    "/training/programs/programs/{program_id}": t.TrainingProgram,
    "/training/programs/programs/{program_id}/phases/{phase_id}": t.ProgramPhase,
    "/training/programs/programs/{program_id}/milestones/{milestone_id}": (
        t.ProgramMilestone
    ),
    "/training/skill-evaluations/{skill_id}": t.SkillEvaluation,
    "/training/instructors/qualifications/{qual_id}": t.InstructorQualification,
    "/training/competency/matrices/{matrix_id}": t.CompetencyMatrix,
    "/training/recertification/pathways/{pathway_id}": t.RecertificationPathway,
    "/training/multi-agency/{exercise_id}": t.MultiAgencyTraining,
    "/training/external/providers/{provider_id}": t.ExternalTrainingProvider,
    "/training/cohorts/{cohort_id}": t.CourseCohort,
    "/training/submissions/{submission_id}": t.TrainingSubmission,
}


def _spec() -> dict[str, Any]:
    app = FastAPI()
    app.include_router(api_router)
    return app.openapi()


_SPEC = _spec()
_SCHEMAS = _SPEC["components"]["schemas"]


def _operation(path: str) -> tuple[str, dict[str, Any]]:
    ops = _SPEC["paths"][path]
    method = "patch" if "patch" in ops else "put"
    return method, ops[method]


def _ref(schema: dict[str, Any]) -> dict[str, Any]:
    name = schema.get("$ref", "").split("/")[-1]
    return _SCHEMAS.get(name, {})


def _body(path: str) -> dict[str, Any]:
    _, op = _operation(path)
    return _ref(op["requestBody"]["content"]["application/json"]["schema"])


def _response(path: str) -> dict[str, Any]:
    _, op = _operation(path)
    return _ref(op["responses"]["200"]["content"]["application/json"]["schema"])


def _response_needs_a_value(response: dict[str, Any], name: str) -> bool:
    """Whether the response model rejects ``null`` for *name*.

    A default does not make it nullable: ``active: bool = True`` still fails to
    serialize a stored NULL, so required-ness is not the test, the type is.
    """
    prop = response.get("properties", {}).get(name)
    if prop is None:
        return False
    options = prop.get("anyOf", [prop])
    return not any(option.get("type") == "null" for option in options)


def _first_alternative(pattern: str | None) -> str | None:
    match = re.match(r"^\^\(([^)]*)\)\$$", pattern or "")
    return match.group(1).split("|")[0] if match else None


def _value_for(column: Any, prop: dict[str, Any]) -> Any:
    alternative = _first_alternative(prop.get("pattern"))
    if alternative:
        return alternative
    if prop.get("type") == "array":
        return []
    if getattr(column.type, "enums", None):
        return column.type.enums[0]
    python_type = column.type.python_type
    if issubclass(python_type, datetime):
        return datetime.now(timezone.utc)
    if issubclass(python_type, date):
        return date(2026, 1, 1)
    if python_type is str:
        return "Bench"
    if python_type is bool:
        return False
    if python_type is int:
        return 1
    if python_type in (Decimal, float):
        return 1
    if python_type is list:
        return []
    if python_type in (dict, object):
        return {}
    raise AssertionError(f"no bench value for {column.table.name}.{column.key}")


def _model_for_table(name: str) -> Any:
    for mapper in Base.registry.mappers:
        if mapper.class_.__tablename__ == name:
            return mapper.class_
    raise KeyError(name)


class _Bench:
    def __init__(
        self, db: AsyncSession, user: User, member_id: str, client: AsyncClient
    ):
        self.db = db
        self.user = user
        self.member_id = member_id
        self.client = client
        self.organization_id = str(user.organization_id)

    async def reset(self) -> None:
        """A rollback expires the caller; reload it before the next request."""
        self.db.expire_all()
        await self.db.refresh(self.user)
        await self.db.refresh(self.user, ["positions"])

    async def _build(
        self,
        model: Any,
        response: dict[str, Any],
        parents: dict[str, str],
    ) -> Any:
        props = response.get("properties", {})
        values: dict[str, Any] = {}
        for column in model.__table__.columns:
            if column.primary_key:
                continue
            prop = props.get(column.key, {})
            wanted = prop.get("pattern") or _response_needs_a_value(
                response, column.key
            )
            required = (
                not column.nullable
                and column.default is None
                and column.server_default is None
            )
            if not (required or wanted):
                continue
            if column.key == "organization_id":
                values[column.key] = self.organization_id
            elif column.foreign_keys:
                table = next(iter(column.foreign_keys)).column.table.name
                if table == "organizations":
                    values[column.key] = self.organization_id
                elif model is t.TrainingRecord and column.key == "user_id":
                    # No officer edits their own training record (TR2-8).
                    values[column.key] = self.member_id
                elif table == "users":
                    values[column.key] = str(self.user.id)
                else:
                    if table not in parents:
                        parent = await self._build(_model_for_table(table), {}, parents)
                        parents[table] = str(parent.id)
                    values[column.key] = parents[table]
            else:
                values[column.key] = _value_for(column, prop)
        row = model(**values)
        self.db.add(row)
        await self.db.flush()
        return row

    async def make(self, path: str) -> tuple[str, str]:
        """Create a row for *path*; return (url, row id)."""
        model = _ROUTES[path]
        row = await self._build(model, _response(path), {})
        names = re.findall(r"{(\w+)}", path)
        params = {
            name: str(row.id) if name == names[-1] else str(getattr(row, name))
            for name in names
        }
        url = path.format(**params)
        row_id = str(row.id)
        await self.db.commit()
        await self.reset()
        return url, row_id

    async def patch(self, path: str, url: str, body: dict[str, Any]) -> int:
        method, _ = _operation(path)
        response = await getattr(self.client, method)(url, json=body)
        await self.reset()
        return int(response.status_code)

    async def stored(self, model: Any, row_id: str, column: str) -> Any:
        await self.reset()
        return (
            await self.db.execute(
                text(f"SELECT {column} FROM {model.__tablename__} WHERE id = :i"),
                {"i": row_id},
            )
        ).scalar()


# One application for the whole module. Mounting the full router tree costs
# seconds on the first request (the routers are included lazily), which is more
# than every other step of a case together; paid per test it made the file take
# seven minutes and pushed the MySQL integration job past its 30-minute budget.
# The overrides read the current test's user and session from here instead of
# closing over them.
_CURRENT: dict[str, Any] = {}
_APP: FastAPI | None = None


async def _current_session() -> AsyncGenerator[AsyncSession]:
    db: AsyncSession = _CURRENT["db"]
    try:
        yield db
        await db.commit()
    except Exception:
        await db.rollback()
        raise


def _app() -> FastAPI:
    global _APP
    if _APP is None:
        _APP = FastAPI()
        _APP.include_router(api_router)
        _APP.dependency_overrides[get_current_user] = lambda: _CURRENT["user"]
        _APP.dependency_overrides[get_db] = _current_session
    return _APP


@pytest.fixture
async def bench(db_session: AsyncSession) -> AsyncGenerator[_Bench]:
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    member_id = str(uuid.uuid4())
    position_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Training Bench', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"training-bench-{org_id[:8]}"},
    )
    for person_id, last_name in ((user_id, "Officer"), (member_id, "Member")):
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, 'Bench', :last, :em, 'hashed', 'active')"
            ),
            {
                "id": person_id,
                "org": org_id,
                "un": f"bench-{person_id[:8]}",
                "last": last_name,
                "em": f"bench-{person_id[:8]}@test.example",
            },
        )
    await db_session.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, 'Training Officer', 'training_officer', '[\"*\"]')"
        ),
        {"id": position_id, "org": org_id},
    )
    await db_session.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )
    user = await db_session.get(User, user_id)
    assert user is not None
    await db_session.refresh(user, ["positions"])

    _CURRENT["user"] = user
    _CURRENT["db"] = db_session
    async with AsyncClient(
        transport=ASGITransport(app=_app(), raise_app_exceptions=False),
        base_url="http://test",
    ) as client:
        yield _Bench(db_session, user, member_id, client)


# The response model's own before-validator turns a stored NULL into an empty
# list, and the service stores an emptied list as NULL on purpose, so clearing
# is the contract here even though the response's JSON schema is not nullable.
_CLEARS_BY_DESIGN = {("TrainingProgram", "prerequisite_program_ids")}

# Declared on the body only so a request that sends it is refused at
# body.attachments (refuse_attachment_writes): the upload routes are the
# column's only writers, so a null is refused like any other value.
_REFUSED_BY_DESIGN = {
    ("TrainingRecord", "attachments"),
    ("TrainingSubmission", "attachments"),
}


def _cases() -> dict[str, list[Any]]:
    refused: list[Any] = []
    cleared: list[Any] = []
    for path, model in _ROUTES.items():
        columns = {c.key: c for c in model.__table__.columns}
        response = _response(path)
        for name in sorted(_body(path).get("properties", {})):
            column = columns.get(name)
            if column is None:
                continue
            case = pytest.param(path, name, id=f"{model.__name__}.{name}")
            by_design = (model.__name__, name) in _CLEARS_BY_DESIGN
            if (
                not column.nullable
                or (model.__name__, name) in _REFUSED_BY_DESIGN
                or (_response_needs_a_value(response, name) and not by_design)
            ):
                refused.append(case)
            else:
                cleared.append(case)
    return {"refused": refused, "cleared": cleared}


_CASES = _cases()


class TestEveryRouteHasAReadableRowToTest:
    @pytest.mark.parametrize("path", sorted(_ROUTES))
    async def test_an_empty_update_is_a_200(self, bench: _Bench, path: str) -> None:
        url, _ = await bench.make(path)
        assert await bench.patch(path, url, {}) == 200


class TestNullForAFieldThatCannotBeEmpty:
    @pytest.mark.parametrize(("path", "name"), _CASES["refused"])
    async def test_is_refused_and_the_row_still_reads(
        self, bench: _Bench, path: str, name: str
    ) -> None:
        model = _ROUTES[path]
        url, row_id = await bench.make(path)
        before = await bench.stored(model, row_id, name)
        status = await bench.patch(path, url, {name: None})
        assert status in (400, 422), f"{path} {name}: {status}"
        assert await bench.stored(model, row_id, name) == before
        assert await bench.patch(path, url, {}) == 200


class TestNullForAFieldThatCanBeEmpty:
    @pytest.mark.parametrize(("path", "name"), _CASES["cleared"])
    async def test_is_accepted_and_the_row_still_reads(
        self, bench: _Bench, path: str, name: str
    ) -> None:
        url, _ = await bench.make(path)
        assert await bench.patch(path, url, {name: None}) == 200
        assert await bench.patch(path, url, {}) == 200
