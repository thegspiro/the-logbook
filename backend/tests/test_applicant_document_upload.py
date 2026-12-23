"""An applicant uploads the documents their stage asks them for.

The status link is the only credential, so what it can do is bounded by what
the page offers: one of each named document, at the applicant's own current
stage, and nothing a coordinator did not tick. These run against MySQL with the
files in a temporary directory; only email and the malware scanner are stood in
for.
"""

import asyncio
import base64
import importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import sqlalchemy as sa
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.public import portal
from app.core.database import database_manager, get_db
from app.models.membership_pipeline import (
    MembershipPipeline,
    ProspectActivityLog,
    ProspectDocument,
    ProspectiveMember,
    ProspectStatus,
)
from app.services import file_storage_service as file_storage
from app.services import upload_scanning
from app.services.email_service import EmailService
from app.services.malware_scan_service import ScanResult
from app.services.membership_pipeline_service import (
    MembershipPipelineService,
    applicant_document_types,
)
from tests.audit_cleanup import discard_committed_audit_rows

PDF = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
)
#: One pixel. Its metadata is stripped, so it is scanned before it is stored too.
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6"
    "kgAAAABJRU5ErkJggg=="
)
CONFIG = {
    "required_document_types": ["Photo ID", "Background Check"],
    "applicant_document_types": ["Photo ID"],
}


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(file_storage, "_load_settings", AsyncMock(return_value={}))
    monkeypatch.setattr(upload_scanning, "is_malware_scan_enabled", lambda: False)
    return tmp_path


def _files(root: Path) -> list[Path]:
    return [p for p in root.rglob("*") if p.is_file()]


async def _seed(db, org_id, admin_id, config=None, **pipeline_fields):
    svc = MembershipPipelineService(db)
    pipeline = await svc.create_pipeline(organization_id=org_id, name="Uploads")
    for order, (name, kind, step_config) in enumerate(
        [
            ("Paperwork", "document_upload", config or CONFIG),
            ("Review", "manual_approval", None),
        ]
    ):
        await svc.add_step(
            pipeline.id,
            org_id,
            {
                "name": name,
                "step_type": kind,
                "sort_order": order,
                "required": True,
                "public_visible": True,
                **({"config": step_config} if step_config else {}),
            },
        )
    await db.execute(
        update(MembershipPipeline)
        .where(MembershipPipeline.id == pipeline.id)
        .values(public_status_enabled=True, **pipeline_fields)
    )
    await db.commit()
    return await svc.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "Maya",
            "last_name": "Brooks",
            "email": f"maya-{pipeline.id[:8]}@example.com",
            "pipeline_id": pipeline.id,
        },
        created_by=admin_id,
    )


async def _documents(db, prospect_id):
    result = await db.execute(
        select(ProspectDocument)
        .where(ProspectDocument.prospect_id == prospect_id)
        .execution_options(populate_existing=True)
    )
    return list(result.scalars())


@pytest.mark.unit
class TestWhatAStageOffers:
    def _step(self, config, step_type="document_upload"):
        from app.models.membership_pipeline import PipelineStepType

        return SimpleNamespace(
            step_type=PipelineStepType(step_type), action_type=None, config=config
        )

    def test_nothing_unless_the_stage_names_it(self):
        step = self._step({"required_document_types": ["Photo ID"]})
        assert applicant_document_types(step) == []

    def test_only_what_the_stage_still_requires(self):
        step = self._step(
            {
                "required_document_types": [" Photo ID ", "Background Check"],
                "applicant_document_types": ["photo id", "Old Form", ""],
            }
        )
        assert applicant_document_types(step) == ["Photo ID"]

    def test_nothing_on_a_stage_signed_through_documenso(self):
        step = self._step({**CONFIG, "signing_provider": "documenso"})
        assert applicant_document_types(step) == []

    def test_nothing_on_another_kind_of_stage(self):
        assert applicant_document_types(self._step(CONFIG, "checkbox")) == []


@pytest.mark.integration
class TestUploadFromTheStatusPage:
    @pytest.fixture(autouse=True)
    def _mail(self, monkeypatch):
        self.sent = AsyncMock(return_value=True)
        monkeypatch.setattr(
            EmailService, "send_applicant_needs_attention_email", self.sent
        )

    @pytest.fixture
    async def client(self, db_session, uploads):
        app = FastAPI()
        app.include_router(portal.router, prefix="/api")
        app.dependency_overrides[get_db] = lambda: db_session
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            yield client

    async def _send(
        self,
        client,
        token,
        kind="Photo ID",
        content=PDF,
        name="id.pdf",
        stage=None,
    ):
        """Send a file as the page does: naming the stage whose card asked."""
        if stage is None:
            page = await client.get(f"/api/public/v1/application-status/{token}")
            action = page.json().get("current_stage_action") or {}
            stage = action.get("stage_id", "none")
        return await client.post(
            f"/api/public/v1/application-status/{token}/documents",
            data={"document_type": kind, "stage_id": stage},
            files={"file": (name, content, "application/pdf")},
        )

    async def test_the_page_offers_it_and_then_says_it_arrived(
        self, db_session, client, uploads, setup_org_and_admin
    ):
        prospect = await _seed(db_session, *setup_org_and_admin)
        page = f"/api/public/v1/application-status/{prospect.status_token}"

        before = (await client.get(page)).json()["current_stage_action"]
        sent = await self._send(client, prospect.status_token, kind="photo id")
        after = (await client.get(page)).json()["current_stage_action"]

        assert before["type"] == "document_upload"
        assert before["documents"] == [{"name": "Photo ID", "received": False}]
        assert sent.status_code == 201, sent.text
        assert sent.json()["message"] == "The department has your Photo ID."
        assert sent.headers["cache-control"] == "no-store, private"
        assert after["documents"] == [{"name": "Photo ID", "received": True}]

        (document,) = await _documents(db_session, prospect.id)
        # Filed under the stage's own spelling, against the stage they are on.
        assert document.document_type == "Photo ID"
        assert document.step_id == prospect.current_step_id
        assert document.uploaded_by_applicant is True
        assert document.uploaded_by is None
        assert len(_files(uploads)) == 1

        logged = (
            await db_session.execute(
                select(ProspectActivityLog.details).where(
                    ProspectActivityLog.prospect_id == prospect.id,
                    ProspectActivityLog.action == "document_uploaded",
                )
            )
        ).scalar_one()
        assert logged["by_applicant"] is True

    async def test_the_membership_team_is_emailed(
        self, db_session, client, setup_org_and_admin, monkeypatch
    ):
        org_id, admin_id = setup_org_and_admin
        prospect = await _seed(db_session, org_id, admin_id)
        coordinator = SimpleNamespace(
            id=admin_id,
            email="coordinator@test.com",
            full_name="Nora Whitfield",
            notification_preferences=None,
        )
        monkeypatch.setattr(
            MembershipPipelineService,
            "_withdrawal_notice_recipients",
            AsyncMock(return_value=[coordinator]),
        )

        await self._send(client, prospect.status_token)

        self.sent.assert_awaited_once()
        notice = self.sent.await_args.kwargs
        assert notice["to_email"] == "coordinator@test.com"
        assert notice["event_summary"] == "Maya Brooks uploaded a document: Photo ID."

    async def test_a_second_copy_is_refused_and_not_kept(
        self, db_session, client, uploads, setup_org_and_admin
    ):
        prospect = await _seed(db_session, *setup_org_and_admin)
        await self._send(client, prospect.status_token)

        again = await self._send(client, prospect.status_token)

        assert again.status_code == 409
        assert "already has this document" in again.json()["detail"]
        assert len(await _documents(db_session, prospect.id)) == 1
        assert len(_files(uploads)) == 1

    @pytest.mark.parametrize("kind", ["Background Check", "Passport"])
    async def test_a_document_the_applicant_is_not_asked_for_is_refused(
        self, db_session, client, uploads, setup_org_and_admin, kind
    ):
        prospect = await _seed(db_session, *setup_org_and_admin)

        refused = await self._send(client, prospect.status_token, kind=kind)

        assert refused.status_code == 404
        assert _files(uploads) == []

    async def test_a_stage_that_offers_nothing_takes_nothing(
        self, db_session, client, setup_org_and_admin
    ):
        prospect = await _seed(
            db_session,
            *setup_org_and_admin,
            config={"required_document_types": ["Photo ID"]},
        )
        page = await client.get(
            f"/api/public/v1/application-status/{prospect.status_token}"
        )

        assert page.json()["current_stage_action"] is None
        refused = await self._send(client, prospect.status_token)
        assert refused.status_code == 404

    async def test_an_application_on_hold_takes_nothing(
        self, db_session, client, setup_org_and_admin
    ):
        prospect = await _seed(db_session, *setup_org_and_admin)
        token = prospect.status_token
        await db_session.execute(
            update(ProspectiveMember)
            .where(ProspectiveMember.id == prospect.id)
            .values(status=ProspectStatus.ON_HOLD)
        )
        await db_session.commit()
        db_session.expire_all()
        page = await client.get(f"/api/public/v1/application-status/{token}")

        assert page.json()["current_stage_action"] is None
        assert (await self._send(client, token)).status_code == 404

    async def test_a_page_hiding_the_stage_takes_nothing(
        self, db_session, client, setup_org_and_admin
    ):
        prospect = await _seed(
            db_session, *setup_org_and_admin, public_show_future_stages=False
        )

        refused = await self._send(client, prospect.status_token)

        assert refused.status_code == 404

    async def test_an_unknown_link_takes_nothing(self, client, uploads):
        refused = await self._send(client, "a" * 43)

        assert refused.status_code == 404
        assert _files(uploads) == []

    @pytest.mark.parametrize(
        "content", [b"", b"#!/bin/sh\necho hello\n"], ids=["empty", "script"]
    )
    async def test_the_file_is_judged_by_its_contents(
        self, db_session, client, uploads, setup_org_and_admin, content
    ):
        prospect = await _seed(db_session, *setup_org_and_admin)

        refused = await self._send(client, prospect.status_token, content=content)

        assert refused.status_code == 400
        assert await _documents(db_session, prospect.id) == []
        assert _files(uploads) == []

    async def test_a_page_left_open_cannot_file_under_a_later_stage(
        self, db_session, client, uploads, setup_org_and_admin
    ):
        """The next stage asks for the same document, but was never seen."""
        org_id, admin_id = setup_org_and_admin
        prospect = await _seed(db_session, org_id, admin_id)
        page = f"/api/public/v1/application-status/{prospect.status_token}"
        seen = (await client.get(page)).json()["current_stage_action"]["stage_id"]
        prospect_id, token = prospect.id, prospect.status_token
        later = await MembershipPipelineService(db_session).add_step(
            prospect.pipeline_id,
            org_id,
            {
                "name": "Verification",
                "step_type": "document_upload",
                "config": CONFIG,
            },
        )
        await db_session.execute(
            update(ProspectiveMember)
            .where(ProspectiveMember.id == prospect.id)
            .values(current_step_id=later.id)
        )
        later_id = later.id
        await db_session.commit()
        # A new request reads the database, not this session's copies.
        db_session.expunge_all()

        refused = await self._send(client, token, stage=seen)
        accepted = await self._send(client, token, stage=later_id)

        assert refused.status_code == 404
        assert accepted.status_code == 201, accepted.text
        (document,) = await _documents(db_session, prospect_id)
        assert document.step_id == later_id

    async def test_a_malware_detection_is_in_the_departments_audit_log(
        self, db_session, client, uploads, setup_org_and_admin, monkeypatch
    ):
        org_id, admin_id = setup_org_and_admin
        prospect = await _seed(db_session, org_id, admin_id)
        logged = AsyncMock()
        monkeypatch.setattr(upload_scanning, "is_malware_scan_enabled", lambda: True)
        monkeypatch.setattr(
            upload_scanning,
            "scan_bytes",
            AsyncMock(return_value=ScanResult(infected=True, signature="Test-Sig")),
        )
        monkeypatch.setattr(upload_scanning, "log_audit_event", logged)

        for content in (PDF, PNG):
            refused = await self._send(client, prospect.status_token, content=content)
            assert refused.status_code == 400

        assert [c.kwargs["organization_id"] for c in logged.await_args_list] == [
            org_id,
            org_id,
        ]
        assert _files(uploads) == []

    async def test_a_blank_requirement_does_not_hold_the_stage(
        self, db_session, client, setup_org_and_admin
    ):
        prospect = await _seed(
            db_session,
            *setup_org_and_admin,
            config={
                "required_document_types": ["Photo ID", " "],
                "applicant_document_types": ["Photo ID"],
                "auto_advance": True,
            },
        )
        first_stage = prospect.current_step_id

        await self._send(client, prospect.status_token)

        now_on = (
            await db_session.execute(
                select(ProspectiveMember.current_step_id).where(
                    ProspectiveMember.id == prospect.id
                )
            )
        ).scalar_one()
        assert now_on != first_stage

    async def test_a_document_name_too_long_to_file_is_refused_at_the_stage(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        with pytest.raises(ValueError, match="100 characters"):
            await _seed(
                db_session,
                org_id,
                admin_id,
                config={"required_document_types": ["Photo ID", "x" * 101]},
            )
        prospect = await _seed(db_session, org_id, admin_id)
        with pytest.raises(ValueError, match="100 characters"):
            await MembershipPipelineService(db_session).update_step(
                prospect.current_step_id,
                prospect.pipeline_id,
                org_id,
                {"config": {"required_document_types": ["x" * 101]}},
            )

    async def test_a_file_stored_after_the_applicant_moved_on_is_removed(
        self, db_session, client, uploads, setup_org_and_admin, monkeypatch
    ):
        """The stage is asked about again once the file has been scanned."""
        prospect = await _seed(db_session, *setup_org_and_admin)
        real = MembershipPipelineService.applicant_upload_target

        async def moved_on(self, token, kind, stage_id, *, lock=False):
            return None if lock else await real(self, token, kind, stage_id)

        monkeypatch.setattr(
            MembershipPipelineService, "applicant_upload_target", moved_on
        )

        refused = await self._send(client, prospect.status_token)

        assert refused.status_code == 404
        assert _files(uploads) == []

    async def test_auto_advance_follows_the_stage_setting(
        self, db_session, client, setup_org_and_admin
    ):
        prospect = await _seed(
            db_session,
            *setup_org_and_admin,
            config={
                "required_document_types": ["Photo ID"],
                "applicant_document_types": ["Photo ID"],
                "auto_advance": True,
            },
        )
        first_stage = prospect.current_step_id

        await self._send(client, prospect.status_token)

        current = (
            await db_session.execute(
                select(ProspectiveMember.current_step_id).where(
                    ProspectiveMember.id == prospect.id
                )
            )
        ).scalar_one()
        assert current != first_stage

    async def test_uploads_are_limited_per_address(
        self, db_session, client, setup_org_and_admin, monkeypatch
    ):
        prospect = await _seed(db_session, *setup_org_and_admin)
        monkeypatch.setattr(
            portal, "public_rate_limit", AsyncMock(return_value=(True, "limited"))
        )

        refused = await self._send(client, prospect.status_token)

        assert refused.status_code == 429


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
class TestTwoUploadsAtOnce:
    async def test_the_same_document_is_filed_once(self, uploads):
        """On real connections: the second waits for the first, then sees it."""
        engine = database_manager.engine
        assert engine is not None
        org_id = "a11ca47d-0c5e-4d8f-9a53-5b0c5f6e7d10"
        async with AsyncSession(engine, expire_on_commit=False) as db:
            await db.execute(
                text(
                    "INSERT INTO organizations (id, name, organization_type, slug, "
                    "timezone) VALUES (:id, 'Upload Race', 'fire_department', "
                    "'upload-race', 'UTC')"
                ),
                {"id": org_id},
            )
            await db.commit()
            prospect = await _seed(db, org_id, None)
        try:
            token = prospect.status_token
            stage = str(prospect.current_step_id)
            path = uploads / "organizations" / "x.pdf"
            both_looked = asyncio.Barrier(2)

            async def upload() -> str:
                async with AsyncSession(engine, expire_on_commit=False) as db:
                    svc = MembershipPipelineService(db)
                    assert await svc.applicant_upload_target(token, "Photo ID", stage)
                    await both_looked.wait()
                    try:
                        found = await svc.applicant_upload_target(
                            token, "Photo ID", stage, lock=True
                        )
                    except ValueError:
                        return "refused"
                    assert found is not None
                    await asyncio.sleep(0.4)
                    db.add(
                        ProspectDocument(
                            prospect_id=found[0].id,
                            step_id=found[0].current_step_id,
                            document_type=found[1],
                            file_name="id.pdf",
                            file_path=str(path),
                            uploaded_by_applicant=True,
                        )
                    )
                    await db.commit()
                    return "filed"

            assert sorted(await asyncio.gather(upload(), upload())) == [
                "filed",
                "refused",
            ]
        finally:
            async with engine.begin() as conn:
                # First: deleting its stage clears the applicant's own link to
                # it, which InnoDB refuses once the organization is gone.
                await conn.execute(
                    text("DELETE FROM prospective_members WHERE organization_id = :id"),
                    {"id": org_id},
                )
                await conn.execute(
                    text("DELETE FROM organizations WHERE id = :id"), {"id": org_id}
                )
            await discard_committed_audit_rows("organization_id = :id", {"id": org_id})


@pytest.mark.integration
class TestMigration:
    TABLE = "x_applicant_documents"

    @pytest.fixture
    def engine(self):
        from app.core.config import settings

        engine = sa.create_engine(settings.SYNC_DATABASE_URL)
        with engine.begin() as conn:
            conn.execute(text(f"DROP TABLE IF EXISTS {self.TABLE}"))
            conn.execute(text(f"CREATE TABLE {self.TABLE} (id VARCHAR(36))"))
            conn.execute(text(f"INSERT INTO {self.TABLE} (id) VALUES ('d1')"))
        yield engine
        with engine.begin() as conn:
            conn.execute(text(f"DROP TABLE IF EXISTS {self.TABLE}"))
        engine.dispose()

    def _run(self, engine, step):
        from alembic.operations import Operations
        from alembic.runtime.migration import MigrationContext

        versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
        (path,) = versions.glob("*_7e2c94d1a5b8_*.py")
        spec = importlib.util.spec_from_file_location("applicant_documents", path)
        assert spec is not None
        assert spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.TABLE = self.TABLE
        with engine.begin() as conn:
            with Operations.context(MigrationContext.configure(conn)):
                getattr(module, step)()

    def test_documents_already_filed_are_the_departments(self, engine):
        self._run(engine, "upgrade")
        self._run(engine, "upgrade")  # a re-run changes nothing

        with engine.connect() as conn:
            rows = conn.execute(text(f"SELECT * FROM {self.TABLE}")).all()
        assert rows == [("d1", 0)]

        self._run(engine, "downgrade")
        columns = {c["name"] for c in sa.inspect(engine).get_columns(self.TABLE)}
        assert columns == {"id"}
