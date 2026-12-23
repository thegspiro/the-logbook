"""Outside training providers: what a sync stores, credits and reports.

Found in the line-by-line review of training (2026-12-23). Each test states
what the Integrations screen tells an officer and holds the sync to it.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.external_training import (
    bulk_import_records,
    create_provider,
    delete_provider,
    sync_categories,
    trigger_sync,
    update_category_mapping,
    update_provider,
    update_user_mapping,
)
from app.core.security import encrypt_data
from app.models.training import (
    ExternalCategoryMapping,
    ExternalProviderType,
    ExternalTrainingImport,
    ExternalTrainingProvider,
    ExternalTrainingSyncLog,
    ExternalUserMapping,
    SyncStatus,
    TrainingCategory,
    TrainingRecord,
    TrainingStatus,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.training import (
    BulkImportRequest,
    ExternalCategoryMappingUpdate,
    ExternalTrainingProviderCreate,
    ExternalTrainingProviderUpdate,
    ExternalUserMappingUpdate,
    SyncRequest,
)
from app.services.external_training_service import ExternalTrainingSyncService

pytestmark = [pytest.mark.integration]

AUDIT = "app.api.v1.endpoints.external_training.log_audit_event"


async def _org(db, tz="America/New_York"):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Outside Training Department",
        slug=f"ot-{uuid.uuid4().hex[:8]}",
        timezone=tz,
    )
    db.add(org)
    await db.flush()
    return org


async def _user(db, org):
    key = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{key}",
        email=f"m-{key}@example.test",
        first_name="Robin",
        last_name="Vale",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _provider(db, org, kind=ExternalProviderType.VECTOR_SOLUTIONS, **extra):
    provider = ExternalTrainingProvider(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Vector Solutions",
        provider_type=kind,
        api_base_url="https://example.test/api",
        **{"config": {"site_id": "77"}, "active": True, **extra},
    )
    db.add(provider)
    await db.flush()
    return provider


def _answering(service, payload, seen=None):
    """Answer every provider request with ``payload``, noting each request."""

    def handler(request):
        if seen is not None:
            seen.append(request)
        return httpx.Response(200, content=json.dumps(payload))

    service.http_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))


def _record(n, email, **extra):
    return {
        "id": f"r{n}",
        "userId": f"u-{email}",
        "email": email,
        "courseName": f"Course {n}",
        "completionDate": "2026-03-02",
        "creditHours": 2,
        "status": "completed",
        **extra,
    }


async def _sync(db, provider, payload, **kwargs):
    service = ExternalTrainingSyncService(db)
    _answering(service, payload)
    try:
        return await service.sync_training_records(provider, **kwargs)
    finally:
        await service.close()


async def _staged(db, provider):
    rows = await db.execute(
        select(ExternalTrainingImport).where(
            ExternalTrainingImport.provider_id == provider.id
        )
    )
    return {r.external_record_id: r for r in rows.scalars()}


class TestTheStoredConfig:
    async def test_a_vector_provider_made_on_the_screen_can_sync(self, db_session):
        """The dialog sends only the Site ID; every other setting it leaves
        out was stored as null, and the null page size failed every sync."""
        org = await _org(db_session)
        user = await _user(db_session, org)
        with patch(AUDIT, AsyncMock()):
            provider = await create_provider(
                ExternalTrainingProviderCreate(
                    name="Vector",
                    provider_type="vector_solutions",
                    api_key="token",
                    config={"site_id": "77"},
                ),
                db_session,
                user,
            )
        provider.api_base_url = "https://example.test/api"

        log = await _sync(db_session, provider, [_record(1, user.email)])

        assert log.error_message is None
        assert log.status == SyncStatus.COMPLETED
        assert log.records_imported == 1

    @pytest.mark.parametrize(
        "kind",
        [
            ExternalProviderType.LEXIPOL,
            ExternalProviderType.I_AM_RESPONDING,
            ExternalProviderType.CUSTOM_API,
        ],
    )
    async def test_settings_stored_as_null_mean_the_defaults(self, db_session, kind):
        org = await _org(db_session)
        blank = {"records_endpoint", "records_path", "param_mapping", "field_mapping"}
        provider = await _provider(
            db_session, org, kind, config=dict.fromkeys(sorted(blank))
        )

        log = await _sync(db_session, provider, {})

        assert log.error_message is None
        assert log.status == SyncStatus.COMPLETED

    async def test_the_additional_headers_are_sent(self, db_session):
        org = await _org(db_session)
        provider = await _provider(
            db_session,
            org,
            ExternalProviderType.CUSTOM_API,
            config={"additional_headers": {"X-Site-Key": "abc"}},
        )
        service = ExternalTrainingSyncService(db_session)
        seen: list = []
        _answering(service, {"data": []}, seen)

        await service.sync_training_records(provider)
        await service.close()

        assert seen[0].headers["X-Site-Key"] == "abc"


class TestOneBadRecord:
    async def test_it_is_counted_failed_and_the_rest_are_kept(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)

        log = await _sync(
            db_session,
            provider,
            [
                _record(1, user.email),
                _record(2, user.email, courseName=None),
                _record(3, user.email, courseName="x" * 600),
                _record(4, user.email),
            ],
        )

        assert log.status == SyncStatus.PARTIAL
        assert log.records_failed == 2
        assert log.records_imported == 2
        assert set(await _staged(db_session, provider)) == {"r1", "r4"}

    async def test_a_null_status_does_not_stop_the_fetch(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)

        log = await _sync(
            db_session,
            provider,
            [
                _record(1, user.email, status=None, categoryId=None),
                _record(2, user.email),
            ],
        )

        assert log.error_message is None
        assert log.records_imported == 2
        mappings = await db_session.execute(
            select(ExternalCategoryMapping).where(
                ExternalCategoryMapping.provider_id == provider.id
            )
        )
        assert mappings.scalars().all() == []

    async def test_numbers_sent_as_text_are_read(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)

        await _sync(
            db_session,
            provider,
            [_record(1, user.email, score="85%", creditHours="1.5", duration="90.0")],
        )

        row = (await _staged(db_session, provider))["r1"]
        assert (row.score, row.credit_hours, row.duration_minutes) == (85.0, 1.5, 90)


class TestWhatIsCredited:
    @pytest.mark.parametrize(
        ("sent", "expected"),
        [
            ({"passed": False}, TrainingStatus.FAILED),
            ({"passed": "false"}, TrainingStatus.FAILED),
            ({"status": "Failed"}, TrainingStatus.FAILED),
            ({"status": "Active"}, TrainingStatus.COMPLETED),
            ({"passed": True}, TrainingStatus.COMPLETED),
        ],
    )
    async def test_a_failed_completion_is_not_filed_as_completed(
        self, db_session, sent, expected
    ):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        await _sync(db_session, provider, [_record(1, user.email, **sent)])
        row = (await _staged(db_session, provider))["r1"]
        service = ExternalTrainingSyncService(db_session)

        record = await service.import_single_record(row)
        await service.close()

        assert record is not None
        assert record.status == expected

    async def test_a_course_not_finished_yet_is_left_for_a_later_sync(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)

        await _sync(
            db_session,
            provider,
            [_record(1, user.email, status="In Progress"), _record(2, user.email)],
        )

        assert set(await _staged(db_session, provider)) == {"r2"}

    async def test_an_evening_completion_keeps_the_departments_day(self, db_session):
        """1:00 AM UTC on March 3 is 8:00 PM on March 2 in New York."""
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        await _sync(
            db_session,
            provider,
            [_record(1, user.email, completionDate="2026-03-03T01:00:00Z")],
        )
        row = (await _staged(db_session, provider))["r1"]
        service = ExternalTrainingSyncService(db_session)

        record = await service.import_single_record(row)
        await service.close()

        assert record is not None
        assert record.completion_date == date(2026, 3, 2)


class TestOneSyncAtATime:
    async def _running(self, db, provider, started_at):
        log = ExternalTrainingSyncLog(
            id=str(uuid.uuid4()),
            provider_id=provider.id,
            organization_id=provider.organization_id,
            sync_type="incremental",
            status=SyncStatus.IN_PROGRESS,
            started_at=started_at,
        )
        db.add(log)
        await db.flush()
        return log

    async def test_the_run_is_saved_before_it_asks_the_provider(self, db_session):
        """Another request can only refuse a second sync, and the history can
        only show "Running", once the row is committed."""
        org = await _org(db_session)
        provider = await _provider(db_session, org)
        order: list = []
        service = ExternalTrainingSyncService(db_session)

        async def fetched(*_args):
            order.append("fetch")
            return []

        commit = db_session.commit

        async def committed():
            order.append("commit")
            await commit()

        with (
            patch.object(service, "_fetch_external_records", fetched),
            patch.object(db_session, "commit", committed),
        ):
            await service.sync_training_records(provider)
        await service.close()

        assert order[:2] == ["commit", "fetch"]

    async def test_a_second_sync_is_refused_while_one_runs(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        now = datetime.now(timezone.utc)
        await self._running(db_session, provider, now)
        await self._running(db_session, provider, now)

        with pytest.raises(HTTPException) as refused:
            await trigger_sync(
                uuid.UUID(provider.id),
                SyncRequest(),
                BackgroundTasks(),
                db_session,
                user,
            )

        assert refused.value.status_code == 409

    async def test_a_run_that_never_finished_does_not_block_for_ever(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        stopped = await self._running(
            db_session, provider, datetime.now(timezone.utc) - timedelta(hours=7)
        )

        answer = await trigger_sync(
            uuid.UUID(provider.id), SyncRequest(), BackgroundTasks(), db_session, user
        )
        await _sync(db_session, provider, [])

        assert answer.status == "pending"
        await db_session.refresh(stopped)
        assert stopped.status == SyncStatus.FAILED
        assert stopped.error_message == "The sync stopped before it finished."


class TestFetchCategories:
    async def _fetch(self, db, provider, user, categories):
        def client(self_, *_args, **_kwargs):
            _answering(self_, categories)

        original = ExternalTrainingSyncService.__init__

        def init(self_, session):
            original(self_, session)
            client(self_)

        with (
            patch.object(ExternalTrainingSyncService, "__init__", init),
            patch(AUDIT, AsyncMock()),
        ):
            return await sync_categories(uuid.UUID(provider.id), db, user)

    async def test_it_says_how_many_still_need_mapping(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        categories = [{"id": 1, "name": "Fire"}, {"id": 2, "name": "EMS"}]
        await self._fetch(db_session, provider, user, categories)

        again = await self._fetch(db_session, provider, user, categories)

        assert again["message"] == (
            "Fetched categories: 0 new, 2 already listed. 2 not mapped yet"
        )

    async def test_only_one_active_category_of_the_name_is_matched(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        for name, active in (
            ("Fire", True),
            ("Fire", True),
            ("EMS", False),
            ("Hazmat", True),
        ):
            db_session.add(
                TrainingCategory(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    name=name,
                    active=active,
                )
            )
        await db_session.flush()

        await self._fetch(
            db_session,
            provider,
            user,
            [{"id": n, "name": n} for n in ("Fire", "EMS", "Hazmat")],
        )

        rows = await db_session.execute(
            select(ExternalCategoryMapping).where(
                ExternalCategoryMapping.provider_id == provider.id
            )
        )
        assert {m.external_category_name: m.is_mapped for m in rows.scalars()} == {
            "Fire": False,
            "EMS": False,
            "Hazmat": True,
        }

    async def test_a_provider_without_a_catalog_is_told_so(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org, ExternalProviderType.LEXIPOL)

        with pytest.raises(HTTPException) as refused:
            await self._fetch(db_session, provider, user, [])

        assert refused.value.status_code == 400
        assert refused.value.detail == (
            "Only Vector Solutions lists its categories. Other providers' "
            "categories appear here as their records sync."
        )


class TestTheAuditTrail:
    async def test_every_settings_change_is_recorded(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        category = ExternalCategoryMapping(
            provider_id=provider.id,
            organization_id=org.id,
            external_category_id="1",
            external_category_name="Fire",
        )
        member = ExternalUserMapping(
            provider_id=provider.id,
            organization_id=org.id,
            external_user_id="u1",
        )
        db_session.add_all([category, member])
        await db_session.flush()
        pid = uuid.UUID(provider.id)

        with patch(AUDIT, AsyncMock()) as audit:
            await update_provider(
                pid,
                ExternalTrainingProviderUpdate(name="Renamed", api_key="new-secret"),
                db_session,
                user,
            )
            await update_category_mapping(
                pid,
                uuid.UUID(category.id),
                ExternalCategoryMappingUpdate(internal_category_id=None),
                db_session,
                user,
            )
            await update_user_mapping(
                pid,
                uuid.UUID(member.id),
                ExternalUserMappingUpdate(internal_user_id=user.id),
                db_session,
                user,
            )
            await delete_provider(pid, db_session, user)

        calls = [call.kwargs for call in audit.await_args_list]
        assert [c["event_type"] for c in calls] == [
            "external_training_provider_updated",
            "external_training_category_mapped",
            "external_training_member_mapped",
            "external_training_provider_deactivated",
        ]
        assert calls[0]["event_data"]["changed_fields"] == ["api_key", "name"]
        assert "new-secret" not in str(calls)
        assert calls[2]["event_data"]["internal_user_id"] == user.id

    async def test_marked_mapped_with_nothing_chosen_stays_unmapped(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        provider = await _provider(db_session, org)
        category = ExternalCategoryMapping(
            provider_id=provider.id,
            organization_id=org.id,
            external_category_id="1",
            external_category_name="Fire",
        )
        db_session.add(category)
        await db_session.flush()

        with patch(AUDIT, AsyncMock()):
            answer = await update_category_mapping(
                uuid.UUID(provider.id),
                uuid.UUID(category.id),
                ExternalCategoryMappingUpdate(is_mapped=True),
                db_session,
                user,
            )

        assert answer.is_mapped is False


async def test_bulk_import_names_the_course_it_could_not_import(db_session):
    org = await _org(db_session)
    user = await _user(db_session, org)
    provider = await _provider(db_session, org)
    await _sync(db_session, provider, [_record(1, "nobody@example.test")])
    row = (await _staged(db_session, provider))["r1"]

    answer = await bulk_import_records(
        uuid.UUID(provider.id),
        BulkImportRequest(external_import_ids=[row.id]),
        db_session,
        SimpleNamespace(id=user.id, organization_id=org.id, username="m"),
    )

    assert answer.errors == ['"Course 1" has no member matched to it yet.']


async def test_a_sync_credits_the_rest_when_one_record_cannot_be(db_session):
    org = await _org(db_session)
    user = await _user(db_session, org)
    provider = await _provider(db_session, org)
    service = ExternalTrainingSyncService(db_session)
    log = await _sync(
        db_session, provider, [_record(1, user.email), _record(2, user.email)]
    )
    real = service.import_single_record

    async def one_fails(row, **kwargs):
        if row.external_record_id == "r1":
            raise RuntimeError("boom")
        return await real(row, **kwargs)

    with patch.object(service, "import_single_record", one_fails):
        created, awaiting = await service.credit_matched_members(provider, log)
    await service.close()

    assert (created, awaiting) == (1, 0)
    rows = await _staged(db_session, provider)
    assert rows["r1"].import_status == "failed"
    count = await db_session.execute(
        select(TrainingRecord).where(TrainingRecord.user_id == user.id)
    )
    assert [r.course_name for r in count.scalars()] == ["Course 2"]


async def test_the_connection_test_names_the_sites_to_choose_from(db_session):
    org = await _org(db_session)
    provider = await _provider(
        db_session, org, config={}, api_key=encrypt_data("token")
    )
    service = ExternalTrainingSyncService(db_session)
    _answering(service, [{"id": 4821, "name": "Station 6"}, {"siteId": "77"}])

    ok, message = await service.test_connection(provider)
    await service.close()

    assert ok is True
    assert message == (
        "Connected. Enter one of these Site IDs with Edit to start syncing: "
        "4821 (Station 6), 77"
    )
