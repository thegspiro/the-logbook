"""Grant overrun cover: the request schemas' cover field and its migration.

The migration test runs the real upgrade and downgrade against uniquely
prefixed scratch copies of the two request tables, with a row present, as
``test_budget_charge_access_migration.py`` does.
"""

import importlib.util
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from pydantic import ValidationError

from app.core.config import settings
from app.models.finance import (
    ApprovalEntityType,
    CheckRequest,
    CoverApprovalStatus,
    GrantCoverApproval,
    PurchaseRequest,
)
from app.schemas.finance import (
    CheckRequestCreate,
    CheckRequestResponse,
    CheckRequestUpdate,
    CoverApprovalResponse,
    PurchaseRequestCreate,
    PurchaseRequestResponse,
    PurchaseRequestUpdate,
)

COVER_MESSAGE = "A second account only covers a grant line."

_PURCHASE = {
    "fiscalYearId": "fy-1",
    "title": "Hose",
    "estimatedAmount": "100.00",
}
_CHECK = {"fiscalYearId": "fy-1", "payeeName": "Acme", "amount": "100.00"}


@pytest.mark.unit
class TestCoverNeedsAGrantLine:
    # The Update schemas do not see the stored row, so they refuse only a
    # conflict inside the payload; the service checks the merged row
    # (tests/test_grant_overrun_cover_charging.py).
    @pytest.mark.parametrize(
        ("schema", "base"),
        [
            (PurchaseRequestCreate, _PURCHASE),
            (CheckRequestCreate, _CHECK),
        ],
    )
    def test_cover_needs_a_grant_line(self, schema, base):
        with pytest.raises(ValidationError, match=COVER_MESSAGE):
            schema(**base, coverBudgetId="b-1")

    @pytest.mark.parametrize(
        ("schema", "base"),
        [
            (PurchaseRequestCreate, _PURCHASE),
            (CheckRequestCreate, _CHECK),
            (PurchaseRequestUpdate, {}),
            (CheckRequestUpdate, {}),
        ],
    )
    def test_cover_with_budget_line_refused(self, schema, base):
        with pytest.raises(ValidationError):
            schema(**base, coverBudgetId="b-1", budgetId="b-2")

    @pytest.mark.parametrize(
        ("schema", "base"),
        [
            (PurchaseRequestCreate, _PURCHASE),
            (CheckRequestCreate, _CHECK),
            (PurchaseRequestUpdate, {}),
            (CheckRequestUpdate, {}),
        ],
    )
    def test_cover_beside_a_grant_line_is_accepted(self, schema, base):
        parsed = schema(**base, coverBudgetId="b-1", grantBudgetItemId="g-1")
        assert parsed.cover_budget_id == "b-1"
        assert parsed.grant_budget_item_id == "g-1"

    def test_no_cover_is_still_fine_without_a_grant_line(self):
        assert PurchaseRequestCreate(**_PURCHASE).cover_budget_id is None


@pytest.mark.unit
class TestResponses:
    def test_cover_approval_response_fields(self):
        approval = CoverApprovalResponse(
            id="a-1",
            status="pending",
            entityType="purchase_request",
            entityId="p-1",
            coverBudgetId="b-1",
        )
        dumped = approval.model_dump(by_alias=True)
        assert dumped["actedBy"] is None
        assert dumped["actedAt"] is None
        assert dumped["reason"] is None
        assert dumped["overridden"] is False

    @pytest.mark.parametrize("schema", [PurchaseRequestResponse, CheckRequestResponse])
    def test_responses_declare_the_cover_fields(self, schema):
        for name in (
            "cover_budget_id",
            "cover_budget_name",
            "grant_portion",
            "cover_portion",
            "cover_approval",
        ):
            assert schema.model_fields[name].default is None


@pytest.mark.unit
class TestModel:
    def test_enum_values(self):
        assert [s.value for s in CoverApprovalStatus] == [
            "pending",
            "approved",
            "denied",
            "cancelled",
        ]
        assert GrantCoverApproval.__table__.c.entity_type.type.enums == [
            e.value for e in ApprovalEntityType
        ]

    @pytest.mark.parametrize("model", [PurchaseRequest, CheckRequest])
    def test_cover_columns_restrict_and_are_nullable(self, model):
        columns = model.__table__.c
        (fk,) = columns.cover_budget_id.foreign_keys
        assert fk.ondelete == "RESTRICT"
        assert columns.cover_budget_id.nullable is True
        for name in ("grant_portion", "cover_portion"):
            assert columns[name].nullable is True
            assert columns[name].type.scale == 2

    def test_one_cover_approval_per_document(self):
        unique = [
            c
            for c in GrantCoverApproval.__table__.constraints
            if isinstance(c, sa.UniqueConstraint)
        ]
        assert [[col.name for col in c.columns] for c in unique] == [
            ["entity_type", "entity_id"]
        ]

    def test_nullable_set_null_columns(self):
        acted_by = GrantCoverApproval.__table__.c.acted_by
        assert acted_by.nullable is True


_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_58196fa56cd7_grant_overrun_cover.py"
    )
)


def _migration():
    spec = importlib.util.spec_from_file_location("_grant_cover", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MIGRATION = _migration()


@pytest.fixture
def scratch(monkeypatch):
    prefix = f"g{uuid.uuid4().hex[:6]}_"
    tables = tuple(f"{prefix}{t}" for t in MIGRATION.REQUEST_TABLES)
    monkeypatch.setattr(MIGRATION, "REQUEST_TABLES", tables)
    monkeypatch.setattr(MIGRATION, "APPROVALS", f"{prefix}cover_approvals")
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.connect() as conn:
        for table in tables:
            conn.exec_driver_sql(
                f"CREATE TABLE {table} (id VARCHAR(36) PRIMARY KEY, "
                "title VARCHAR(50)) ENGINE=InnoDB"
            )
            conn.exec_driver_sql(f"INSERT INTO {table} VALUES ('r-1', 'Hose')")
        conn.commit()
    try:
        yield SimpleNamespace(engine=engine, tables=tables)
    finally:
        with engine.connect() as conn:
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS {MIGRATION.APPROVALS}")
            for table in tables:
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS {table}")
            conn.commit()
        engine.dispose()


def _run(engine, step) -> None:
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            step()
        conn.commit()


def _inspect(engine):
    with engine.connect() as conn:
        inspector = sa.inspect(conn)
        return {
            "tables": set(inspector.get_table_names()),
            "columns": {
                t: {c["name"] for c in inspector.get_columns(t)}
                for t in inspector.get_table_names()
                if t in MIGRATION.REQUEST_TABLES
            },
        }


@pytest.mark.integration
class TestMigrationRoundTrip:
    def test_migration_round_trip_keeps_rows(self, scratch):
        new = {"cover_budget_id", "grant_portion", "cover_portion"}
        _run(scratch.engine, MIGRATION.upgrade)
        state = _inspect(scratch.engine)
        assert MIGRATION.APPROVALS in state["tables"]
        for table in scratch.tables:
            assert new <= state["columns"][table]

        # A second upgrade changes nothing.
        _run(scratch.engine, MIGRATION.upgrade)

        _run(scratch.engine, MIGRATION.downgrade)
        state = _inspect(scratch.engine)
        assert MIGRATION.APPROVALS not in state["tables"]
        for table in scratch.tables:
            assert not (new & state["columns"][table])

        _run(scratch.engine, MIGRATION.upgrade)
        with scratch.engine.connect() as conn:
            for table in scratch.tables:
                row = conn.exec_driver_sql(
                    f"SELECT title, cover_budget_id, grant_portion, cover_portion "
                    f"FROM {table} WHERE id = 'r-1'"
                ).one()
                assert tuple(row) == ("Hose", None, None, None)
            assert MIGRATION.APPROVALS in sa.inspect(conn).get_table_names()
