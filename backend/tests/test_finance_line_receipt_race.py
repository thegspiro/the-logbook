"""An expense line deleted while its receipt is being prepared.

The receipt is read, scanned and its photo converted or stripped before the
receipts folder and the report are locked, because a HEIC conversion can take
25 seconds and nothing should wait on a row lock for that long. The report's
``FOR UPDATE`` covers the ``expense_reports`` row only: ``line_items`` arrives
on a separate, plain SELECT, which under InnoDB's REPEATABLE READ answers from
the snapshot the request's first read opened. A delete committed during the
preparation therefore left the deleted line in ``er.line_items``; the upload
filed the receipt against it and the flush's UPDATE matched no row, raising
StaleDataError — a 500 for what is an ordinary "that line is gone".

These tests use REAL, independently committing sessions: the savepoint-based
``db_session`` fixture never commits, so it cannot show one transaction a row
another has deleted. Everything they create is removed explicitly.
"""

import io
import uuid
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import select, text
from starlette.datastructures import Headers, UploadFile

from app.api.v1.endpoints import finance
from app.core.database import database_manager
from app.models.document import Document
from app.models.finance import ExpenseLineItem, FiscalYearStatus
from app.models.user import User
from app.services import file_storage_service, upload_scanning
from app.services.finance_service import FinanceService
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_finance_budget_owners import _org, _position, _user, _year

pytestmark = pytest.mark.integration

PDF = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"


def _jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buffer, "JPEG")
    return buffer.getvalue()


def _upload(content: bytes, name: str, content_type: str) -> UploadFile:
    return UploadFile(
        file=io.BytesIO(content),
        filename=name,
        headers=Headers({"content-type": content_type}),
    )


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(upload_scanning, "is_malware_scan_enabled", lambda: False)
    return tmp_path


@pytest.fixture
async def report(_initialize_database):
    """A member's draft report with two lines, committed; removed afterwards."""
    factory = database_manager.session_factory
    setup = factory()
    try:
        org_id = await _org(setup, f"race{uuid.uuid4().hex[:6]}")
        member = await _position(setup, org_id, "Member", ["finance.request"])
        alice = await _user(setup, org_id, "alice", [member])
        year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, alice.id, 2026)
        setup.add(year)
        await setup.flush()
        er = await FinanceService(setup).create_expense_report(
            org_id,
            alice.id,
            fiscal_year_id=year.id,
            title="Conference",
            line_items=[
                {
                    "description": name,
                    "amount": 50,
                    "date_incurred": datetime(2026, 3, 1, tzinfo=timezone.utc),
                }
                for name in ("Hotel", "Parking")
            ],
        )
        await setup.commit()
        line_ids = (
            (
                await setup.execute(
                    select(ExpenseLineItem.id)
                    .where(ExpenseLineItem.expense_report_id == er.id)
                    .order_by(ExpenseLineItem.description)
                )
            )
            .scalars()
            .all()
        )
        ids = {
            "org_id": org_id,
            "user_id": str(alice.id),
            "er_id": str(er.id),
            "line_id": str(line_ids[0]),
        }
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await _teardown(ids)


async def _teardown(ids: dict) -> None:
    await discard_committed_audit_rows("user_id = :user", {"user": ids["user_id"]})
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM expense_line_items WHERE expense_report_id = :er",
            "DELETE FROM expense_reports WHERE id = :er",
            "DELETE FROM documents WHERE organization_id = :org",
            "DELETE FROM document_folders WHERE organization_id = :org",
            "DELETE FROM fiscal_years WHERE organization_id = :org",
            "DELETE FROM user_positions WHERE user_id = :user",
            "DELETE FROM users WHERE organization_id = :org",
            "DELETE FROM positions WHERE organization_id = :org",
            "DELETE FROM organizations WHERE id = :org",
        ):
            await cleanup.execute(
                text(statement),
                {"er": ids["er_id"], "org": ids["org_id"], "user": ids["user_id"]},
            )
        await cleanup.commit()
    finally:
        await cleanup.close()


async def _delete_line(ids: dict) -> None:
    other = database_manager.session_factory()
    try:
        await FinanceService(other).delete_expense_line_item(
            ids["er_id"], ids["line_id"], ids["org_id"], requester_id=ids["user_id"]
        )
        await other.commit()
    finally:
        await other.close()


async def _documents(org_id: str) -> int:
    reader = database_manager.session_factory()
    try:
        rows = await reader.execute(
            select(Document.id).where(Document.organization_id == org_id)
        )
        return len(rows.scalars().all())
    finally:
        await reader.close()


@pytest.mark.parametrize(
    ("content", "name", "content_type"),
    [
        (_jpeg(), "receipt.jpg", "image/jpeg"),
        (PDF, "receipt.pdf", "application/pdf"),
    ],
    ids=["photo", "pdf"],
)
async def test_a_line_deleted_while_the_receipt_is_prepared_is_a_404(
    report, uploads, monkeypatch, content, name, content_type
):
    real_prepare = finance._prepare_receipt

    async def _prepare_then_delete(db, file, user):
        prepared = await real_prepare(db, file, user)
        await _delete_line(report)
        return prepared

    monkeypatch.setattr(finance, "_prepare_receipt", _prepare_then_delete)

    request = database_manager.session_factory()
    try:
        # What get_current_user does first: a plain read, which fixes the
        # request transaction's REPEATABLE READ snapshot before the delete.
        user = (
            await request.execute(select(User).where(User.id == report["user_id"]))
        ).scalar_one()
        await request.refresh(user, ["positions"])

        with pytest.raises(HTTPException) as caught:
            await finance.upload_expense_line_item_receipt(
                report["er_id"],
                report["line_id"],
                file=_upload(content, name, content_type),
                db=request,
                current_user=user,
            )
        await request.rollback()
    finally:
        await request.close()

    assert caught.value.status_code == 404
    assert caught.value.detail == "Expense line item not found"
    assert await _documents(report["org_id"]) == 0
    assert [p for p in uploads.rglob("*") if p.is_file()] == []


async def test_a_receipt_filed_while_another_is_prepared_is_recorded_as_replaced(
    report, uploads, monkeypatch
):
    """The line is re-read, not taken from the request's stale copy: a receipt
    another upload committed meanwhile is what this one replaces, and the
    audit row says so."""
    real_prepare = finance._prepare_receipt
    first: dict = {}

    async def _file_another_receipt():
        other = database_manager.session_factory()
        try:
            user = (
                await other.execute(select(User).where(User.id == report["user_id"]))
            ).scalar_one()
            await other.refresh(user, ["positions"])
            line = await finance.upload_expense_line_item_receipt(
                report["er_id"],
                report["line_id"],
                file=_upload(PDF, "first.pdf", "application/pdf"),
                db=other,
                current_user=user,
            )
            first["document_id"] = str(line.receipt_document_id)
            await other.commit()
        finally:
            await other.close()

    async def _prepare_then_file_another(db, file, user):
        prepared = await real_prepare(db, file, user)
        if not first:
            first["started"] = True
            await _file_another_receipt()
        return prepared

    replaced: list = []
    real_audit = finance._audit_receipt

    async def _audit(db, user, record, document, previous):
        replaced.append(previous)
        await real_audit(db, user, record, document, previous)

    monkeypatch.setattr(finance, "_prepare_receipt", _prepare_then_file_another)
    monkeypatch.setattr(finance, "_audit_receipt", _audit)

    request = database_manager.session_factory()
    try:
        user = (
            await request.execute(select(User).where(User.id == report["user_id"]))
        ).scalar_one()
        await request.refresh(user, ["positions"])
        # Load the report's lines into this session's identity map, as the
        # request's own reads would, before the other receipt commits.
        await FinanceService(request).get_expense_report(
            report["er_id"], report["org_id"]
        )
        await finance.upload_expense_line_item_receipt(
            report["er_id"],
            report["line_id"],
            file=_upload(_jpeg(), "second.jpg", "image/jpeg"),
            db=request,
            current_user=user,
        )
        await request.rollback()
    finally:
        await request.close()

    assert replaced == [None, first["document_id"]]
