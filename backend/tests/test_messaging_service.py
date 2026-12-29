"""
Tests for the messaging service (app/services/messaging_service.py).

Focus on the message-visibility gate _is_targeted (the security-relevant
rule deciding which members see a message: all / by role / by status / by
explicit member id) and the unread-count flow that builds on it. DB mocked;
no MySQL.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.engine import CursorResult

from app.api.v1.endpoints import messages as messages_endpoint
from app.models.user import ACTIVE_ACCOUNT_STATUSES
from app.services.messaging_service import MessagingService


def _msg(
    mid="m1",
    target_type="all",
    roles=None,
    statuses=None,
    members=None,
    requires_acknowledgment=False,
):
    return SimpleNamespace(
        id=mid,
        target_type=target_type,
        target_roles=roles,
        target_statuses=statuses,
        target_member_ids=members,
        requires_acknowledgment=requires_acknowledgment,
        ack_requests=0,
        posted_by=None,
        deleted_at=None,
    )


def _svc():
    return MessagingService(MagicMock())


def _targeted(
    message,
    user_id="u1",
    role_ids=None,
    roles=None,
    status="active",
    member_status=None,
):
    return _svc()._is_targeted(
        message, user_id, role_ids or [], roles or [], status, member_status
    )


class TestIsTargeted:
    def test_all_reaches_everyone(self):
        assert _targeted(_msg(target_type="all")) is True

    def test_roles_match_by_id(self):
        # Primary path: target_roles holds role ids.
        msg = _msg(target_type="roles", roles=["role-officer", "role-chief"])
        assert _targeted(msg, role_ids=["role-ff", "role-officer"]) is True

    def test_roles_match_by_name_fallback(self):
        # Legacy/un-backfillable entries stored as names still match.
        msg = _msg(target_type="roles", roles=["officer", "chief"])
        assert _targeted(msg, roles=["firefighter", "officer"]) is True

    def test_roles_no_match(self):
        msg = _msg(target_type="roles", roles=["role-chief"])
        assert _targeted(msg, role_ids=["role-ff"], roles=["firefighter"]) is False

    def test_roles_empty_target_denies(self):
        assert (
            _targeted(_msg(target_type="roles", roles=[]), role_ids=["role-chief"])
            is False
        )

    def test_statuses_match(self):
        msg = _msg(target_type="statuses", statuses=["active", "probationary"])
        assert _targeted(msg, status="probationary") is True

    def test_statuses_no_match(self):
        msg = _msg(target_type="statuses", statuses=["retired"])
        assert _targeted(msg, status="active") is False

    @pytest.mark.parametrize("ladder", ["probationary", "retired"])
    def test_statuses_match_the_membership_ladder(self, ladder):
        # A member added as probationary keeps an active account, so the
        # account status alone never matched the "Probationary" audience.
        msg = _msg(target_type="statuses", statuses=[ladder])
        assert _targeted(msg, status="active", member_status=ladder) is True

    def test_account_status_still_matches_without_the_ladder(self):
        msg = _msg(target_type="statuses", statuses=["probationary"])
        assert _targeted(msg, status="probationary", member_status="regular") is True

    @pytest.mark.parametrize("ladder", ["regular", "life", "junior", None])
    def test_other_ladder_statuses_do_not_match(self, ladder):
        msg = _msg(target_type="statuses", statuses=["probationary", "retired"])
        assert _targeted(msg, status="active", member_status=ladder) is False

    def test_ladder_status_matches_only_when_targeted(self):
        msg = _msg(target_type="statuses", statuses=["retired"])
        assert _targeted(msg, status="active", member_status="probationary") is False

    def test_members_match(self):
        msg = _msg(target_type="members", members=["u1", "u2"])
        assert _targeted(msg, user_id="u2") is True

    def test_members_no_match(self):
        msg = _msg(target_type="members", members=["u3"])
        assert _targeted(msg, user_id="u1") is False

    def test_unknown_target_denies(self):
        assert _targeted(_msg(target_type="mystery")) is False

    def test_enum_target_type_is_handled(self):
        msg = _msg(target_type=SimpleNamespace(value="roles"), roles=["chief"])
        assert _targeted(msg, roles=["chief"]) is True


class TestTargetedUsers:
    async def test_only_queries_active_non_deleted_users(self):
        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = []
        db.execute = AsyncMock(return_value=result)

        assert await MessagingService(db)._targeted_users(_msg(), "org-1") == []

        # First the members; the second read is each rank's own position.
        query = db.execute.await_args_list[0].args[0]
        sql = str(query)
        assert "users.organization_id = :organization_id_1" in sql
        # Probationary members are current members and receive messages too;
        # the filter is User.is_active, whose statuses are this one tuple.
        assert "users.status IN" in sql
        assert set(query.compile().params["status_1"]) == set(ACTIVE_ACCOUNT_STATUSES)
        assert "users.deleted_at IS NULL" in sql

    async def test_probationary_audience_includes_ladder_probationary(self):
        def member(uid, status, member_status):
            return SimpleNamespace(
                id=uid,
                roles=[],
                positions=[],
                status=status,
                member_status=member_status,
            )

        users = [
            member("probie", "active", "probationary"),
            member("flagged", "probationary", "regular"),
            member("regular", "active", "regular"),
        ]
        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = users
        db.execute = AsyncMock(return_value=result)

        targeted = await MessagingService(db)._targeted_users(
            _msg(target_type="statuses", statuses=["probationary"]), "org-1"
        )

        assert [u.id for u in targeted] == ["probie", "flagged"]


class TestUnreadCount:
    @pytest.mark.parametrize("count", [0, 1, 3])
    async def test_returns_sql_count(self, count):
        result = MagicMock(scalar=MagicMock(return_value=count))
        db = MagicMock(execute=AsyncMock(return_value=result))

        assert await MessagingService(db).get_unread_count("org-1", "u1") == count
        assert db.execute.await_count == 1

    async def test_ack_required_state_is_filtered_in_sql(self):
        result = MagicMock(scalar=MagicMock(return_value=1))
        db = MagicMock(execute=AsyncMock(return_value=result))

        await MessagingService(db).get_unread_count("org-1", "u1")

        sql = str(db.execute.await_args.args[0])
        assert "acknowledged_at IS NULL" in sql
        assert "read_at IS NULL" in sql


class TestInboxQuery:
    async def _query(self):
        result = MagicMock(all=MagicMock(return_value=[]))
        db = MagicMock(execute=AsyncMock(return_value=result))
        await MessagingService(db).get_inbox("org-1", "u1", limit=10)
        return db.execute.await_args.args[0]

    async def test_scopes_recipient_lookup_to_org_and_user(self):
        query = await self._query()
        sql = str(query)
        assert "department_message_recipients.organization_id" in sql
        assert "department_message_recipients.user_id" in sql

    async def test_uses_stable_persistent_first_ordering(self):
        query = await self._query()
        assert (
            "department_messages.is_pinned DESC, "
            "department_messages.is_persistent DESC, "
            "department_message_recipients.created_at DESC, "
            "department_messages.id DESC"
        ) in str(query)

    async def test_paginates_before_loading_org_scoped_author_names(self):
        message = SimpleNamespace(
            id="m-0",
            title="Message 0",
            body="Body",
            priority="normal",
            target_type="all",
            is_pinned=False,
            is_persistent=False,
            requires_acknowledgment=False,
            posted_by="author-0",
            created_at=None,
            expires_at=None,
        )
        recipient = SimpleNamespace(created_at=None, read_at=None, acknowledged_at=None)
        page = MagicMock(all=MagicMock(return_value=[(message, recipient)]))
        authors = MagicMock(
            all=MagicMock(
                return_value=[
                    SimpleNamespace(
                        id="author-0",
                        first_name=None,
                        last_name=None,
                        preferred_name=None,
                    )
                ]
            )
        )
        db = MagicMock(execute=AsyncMock(side_effect=[page, authors]))

        inbox = await MessagingService(db).get_inbox("org-1", "u1", limit=1)

        assert [item["id"] for item in inbox] == ["m-0"]
        assert inbox[0]["author_name"] == "Unknown"
        author_query = db.execute.await_args_list[1].args[0]
        assert "users.organization_id" in str(author_query)


class TestQueryableRecipientInbox:
    """Recipient fan-out keeps audience and resolution filtering in SQL."""

    async def test_small_page_is_one_bounded_history_query(self):
        result = MagicMock(all=MagicMock(return_value=[]))
        db = MagicMock(execute=AsyncMock(return_value=result))

        await MessagingService(db).get_inbox("org-1", "u1", skip=5, limit=2)

        assert db.execute.await_count == 1
        query = db.execute.await_args.args[0]
        sql = str(query)
        assert "JOIN department_message_recipients" in sql
        assert "ORDER BY" in sql
        assert "LIMIT" in sql
        assert "OFFSET" in sql
        assert query.compile().params["param_1"] == 2
        assert query.compile().params["param_2"] == 5

    async def test_unread_count_is_a_single_joined_count_statement(self):
        result = MagicMock(scalar=MagicMock(return_value=3))
        db = MagicMock(execute=AsyncMock(return_value=result))

        assert await MessagingService(db).get_unread_count("org-1", "u1") == 3

        sql = str(db.execute.await_args.args[0])
        assert "count(department_message_recipients.id)" in sql
        assert "JOIN department_messages" in sql
        assert "acknowledged_at IS NULL" in sql
        assert "read_at IS NULL" in sql


class TestReadAckVisibilityGate:
    """mark_as_read / acknowledge_message must only record against a message
    the user can actually see (in-org and targeted), or a user could pollute
    another org's stats / fake a compliance acknowledgment by POSTing an id."""

    def _user(self, roles=(), status="active"):
        return SimpleNamespace(
            roles=[SimpleNamespace(id=r, name=r) for r in roles],
            positions=[SimpleNamespace(id=r, name=r) for r in roles],
            status=SimpleNamespace(value=status),
        )

    async def test_mark_as_read_rejects_unknown_or_foreign_message(self):
        db = MagicMock()
        # get_message_by_id is org-scoped; a foreign/unknown id resolves to None.
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )
        db.add = MagicMock()
        ok, err = await MessagingService(db).mark_as_read("m1", "u1", "org-1")
        assert ok is False
        assert err == "Message not found"
        db.add.assert_not_called()

    async def test_visibility_query_rejects_non_live_messages(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )

        message = await MessagingService(db)._visible_message_or_none(
            "m1", "u1", "org-1"
        )

        assert message is None
        query = db.execute.await_args.args[0]
        sql = str(query)
        assert "department_messages.is_active IS true" in sql
        assert "department_messages.deleted_at IS NULL" in sql
        assert "department_messages.expires_at >" in sql
        assert "department_messages.scheduled_at <=" in sql

    async def test_mark_as_read_rejects_untargeted_message(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )
        db.add = MagicMock()
        ok, err = await MessagingService(db).mark_as_read("m1", "u1", "org-1")
        assert ok is False
        db.add.assert_not_called()

    async def test_mark_as_read_records_visible_message(self):
        message = _msg("m1", "all")
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=message)),
                MagicMock(
                    scalar_one_or_none=MagicMock(
                        return_value=SimpleNamespace(read_at=None)
                    )
                ),
                MagicMock(spec=CursorResult, rowcount=1),
            ]
        )
        db.add = MagicMock()
        db.commit = AsyncMock()
        ok, err = await MessagingService(db).mark_as_read("m1", "u1", "org-1")
        assert ok is True
        assert err is None
        db.add.assert_not_called()
        notification_update = db.execute.await_args_list[2].args[0]
        sql = str(notification_update)
        assert "UPDATE notification_logs" in sql
        assert "notification_logs.organization_id" in sql
        assert "notification_logs.recipient_id" in sql
        assert "notification_logs.metadata" in sql
        assert notification_update.compile().params["organization_id_1"] == "org-1"
        assert notification_update.compile().params["recipient_id_1"] == "u1"

    async def test_acknowledge_rejects_untargeted_message(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )
        db.add = MagicMock()
        ok, _, _ = await MessagingService(db).acknowledge_message("m1", "u1", "org-1")
        assert ok is False
        db.add.assert_not_called()

    async def test_acknowledge_rejects_message_that_does_not_require_it(self):
        message = _msg("m1", "all", requires_acknowledgment=False)
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=message))
        )
        db.add = MagicMock()

        ok, error, changed = await MessagingService(db).acknowledge_message(
            "m1", "u1", "org-1"
        )

        assert ok is False
        assert error == "Message does not require acknowledgment"
        assert changed is False
        db.add.assert_not_called()

    async def test_repeated_acknowledgment_reports_no_state_change(self):
        message = _msg("m1", "all", requires_acknowledgment=True)
        acknowledged_at = datetime.now(timezone.utc)
        read_record = SimpleNamespace(acknowledged_at=acknowledged_at)
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=message)),
                MagicMock(spec=CursorResult, rowcount=0),
                MagicMock(spec=CursorResult, rowcount=1),
            ]
        )
        db.commit = AsyncMock()

        ok, error, changed = await MessagingService(db).acknowledge_message(
            "m1", "u1", "org-1"
        )

        assert ok is True
        assert error is None
        assert changed is False
        assert read_record.acknowledged_at == acknowledged_at
        db.commit.assert_awaited_once()
        notification_update = db.execute.await_args_list[2].args[0]
        assert "UPDATE notification_logs" in str(notification_update)


@pytest.mark.parametrize(("changed", "expected_audits"), [(True, 1), (False, 0)])
async def test_acknowledgment_audit_only_records_state_change(
    monkeypatch, changed, expected_audits
):
    service = MagicMock()
    service.acknowledge_message = AsyncMock(return_value=(True, None, changed))
    monkeypatch.setattr(
        messages_endpoint, "MessagingService", MagicMock(return_value=service)
    )
    audit = AsyncMock()
    monkeypatch.setattr(messages_endpoint, "log_audit_event", audit)
    user = SimpleNamespace(id="u1", organization_id="org-1", username="firefighter")

    result = await messages_endpoint.acknowledge_message("m1", MagicMock(), user)

    assert result == {"status": "ok"}
    assert audit.await_count == expected_audits


class TestSoftDelete:
    """delete_message must preserve read/acknowledgment rows (compliance
    evidence) by soft-deleting instead of issuing a hard DELETE."""

    async def test_delete_soft_deletes_and_deactivates(self):
        message = SimpleNamespace(
            id="m1", organization_id="org-1", deleted_at=None, is_active=True
        )
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=message))
        )
        db.commit = AsyncMock()
        db.delete = MagicMock()

        ok, err = await MessagingService(db).delete_message("m1", "org-1")

        assert ok is True
        assert err is None
        assert message.deleted_at is not None
        assert message.is_active is False
        # No hard delete — the row (and its cascade of reads) stays.
        db.delete.assert_not_called()

    async def test_delete_already_deleted_is_not_found(self):
        message = SimpleNamespace(
            deleted_at=datetime.now(timezone.utc), is_active=False
        )
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=message))
        )
        db.commit = AsyncMock()

        ok, err = await MessagingService(db).delete_message("m1", "org-1")

        assert ok is False
        assert err == "Message not found"


class TestAcknowledgmentReport:
    """get_acknowledgment_report answers "who has (not) acknowledged" for the
    targeted audience, with pending recipients surfaced first."""

    def _user(self, uid, first, roles=(), status="active"):
        return SimpleNamespace(
            id=uid,
            first_name=first,
            last_name="",
            display_name=first,
            username=first.lower(),
            roles=[SimpleNamespace(id=r, name=r) for r in roles],
            positions=[SimpleNamespace(id=r, name=r) for r in roles],
            status=SimpleNamespace(value=status),
        )

    async def test_reports_targeted_read_and_ack_state(self):
        message = _msg("m1", "all", requires_acknowledgment=True)
        users = [self._user("u1", "Ann"), self._user("u2", "Ben")]
        now = datetime.now(timezone.utc)
        read_u1 = SimpleNamespace(
            user_id="u1",
            read_at=now,
            acknowledged_at=now,
            previous_acknowledged_at=None,
            revoked_at=None,
        )

        db = MagicMock()
        msg_res = MagicMock(scalar_one_or_none=MagicMock(return_value=message))
        pending = SimpleNamespace(
            read_at=None,
            acknowledged_at=None,
            previous_acknowledged_at=None,
            revoked_at=None,
        )
        recipients_res = MagicMock(
            all=MagicMock(return_value=[(users[0], read_u1), (users[1], pending)])
        )
        # MSG-12: u2's email ran out of retries; u1's went out.
        deliveries = [
            SimpleNamespace(
                recipient_id="u1",
                channel="email",
                status="delivered",
                attempt_count=1,
                next_attempt_at=None,
                delivered_at=now,
                error=None,
            ),
            SimpleNamespace(
                recipient_id="u2",
                channel="email",
                status="failed",
                attempt_count=6,
                next_attempt_at=None,
                delivered_at=None,
                error="SMTP 554 relay.internal.example rejected",
            ),
        ]
        deliveries_res = MagicMock()
        deliveries_res.scalars.return_value.all.return_value = deliveries
        db.execute = AsyncMock(side_effect=[msg_res, recipients_res, deliveries_res])

        report = await MessagingService(db).get_acknowledgment_report("m1", "org-1")

        assert report is not None
        assert report["total_targeted"] == 2
        assert report["total_read"] == 1
        assert report["total_acknowledged"] == 1
        # Pending recipient (u2) is surfaced before the acknowledged one (u1).
        assert [r["user_id"] for r in report["recipients"]] == ["u2", "u1"]
        assert report["recipients"][0]["is_acknowledged"] is False
        assert report["recipients"][1]["is_acknowledged"] is True
        failed = report["recipients"][0]["email_delivery"]
        assert failed["status"] == "failed"
        assert failed["attempts"] == 6
        # A provider's own text can name internal hosts; it is not echoed.
        assert "relay.internal" not in failed["error"]
        assert report["recipients"][1]["email_delivery"]["status"] == "delivered"
        assert report["recipients"][0]["sms_delivery"] is None

    async def test_a_held_back_send_says_why_and_when(self):
        message = _msg("m1", "all")
        user = self._user("u1", "Ann")
        due = datetime(2026, 10, 11, 12, 5)  # naive, as MySQL returns it
        record = SimpleNamespace(
            read_at=None,
            acknowledged_at=None,
            previous_acknowledged_at=None,
            revoked_at=None,
        )
        db = MagicMock()
        deliveries_res = MagicMock()
        deliveries_res.scalars.return_value.all.return_value = [
            SimpleNamespace(
                recipient_id="u1",
                channel="email",
                status="retrying",
                attempt_count=1,
                next_attempt_at=due,
                delivered_at=None,
                error="Held back by the department's hourly sending limit",
            )
        ]
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=message)),
                MagicMock(all=MagicMock(return_value=[(user, record)])),
                deliveries_res,
            ]
        )

        report = await MessagingService(db).get_acknowledgment_report("m1", "org-1")

        state = report["recipients"][0]["email_delivery"]
        assert state["status"] == "retrying"
        assert state["error"] == "Held back by the department's hourly sending limit"
        assert state["next_attempt_at"] == "2026-10-11T12:05:00+00:00"

    async def test_missing_message_returns_none(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )
        report = await MessagingService(db).get_acknowledgment_report(
            "missing", "org-1"
        )
        assert report is None


class TestGetMessageStats:
    """get_message_stats's three count queries must all be org-scoped, not just
    filtered by message_id — message_id alone happens to be safe today because
    the caller resolves it through get_message_by_id first, but a stats query
    that silently drops the org filter is the shape of bug that stops being
    safe the moment a caller changes."""

    async def test_read_and_ack_counts_are_org_scoped(self):
        message = _msg("m1")
        db = MagicMock()
        msg_res = MagicMock(scalar_one_or_none=MagicMock(return_value=message))
        count_res = MagicMock(scalar=MagicMock(return_value=1))
        db.execute = AsyncMock(side_effect=[msg_res, count_res, count_res, count_res])

        stats = await MessagingService(db).get_message_stats("m1", "org-1")

        assert stats["total_reads"] == 1
        assert stats["total_acknowledged"] == 1
        assert stats["total_targeted"] == 1
        # get_message_by_id + 3 count queries.
        assert db.execute.await_count == 4
        for call in db.execute.await_args_list[1:]:
            query = call.args[0]
            where_sql = str(query.whereclause)
            assert "organization_id" in where_sql


class TestGetMessages:
    async def test_returns_page_and_total_with_search_and_priority(self):
        db = MagicMock()
        count_res = MagicMock(scalar=MagicMock(return_value=3))
        page_res = MagicMock()
        page_res.scalars.return_value.all.return_value = [_msg("m1")]
        db.execute = AsyncMock(side_effect=[count_res, page_res])

        messages, total = await MessagingService(db).get_messages(
            "org-1", search="drill", priority="urgent", skip=0, limit=25
        )

        assert total == 3
        assert [m.id for m in messages] == ["m1"]
        # A count query and a page query were both issued.
        assert db.execute.await_count == 2


class TestCreateScheduling:
    """create_message only defers on a *future* scheduled_at; a past or absent
    value means publish-now (stored as NULL)."""

    def _db(self):
        db = MagicMock()
        db.add = MagicMock()
        recipients = MagicMock()
        recipients.scalars.return_value.all.return_value = []
        db.execute = AsyncMock(return_value=recipients)
        db.commit = AsyncMock()
        db.rollback = AsyncMock()
        db.refresh = AsyncMock()
        return db

    async def test_future_scheduled_at_is_stored(self):
        future = datetime.now(timezone.utc) + timedelta(hours=2)
        message, err = await MessagingService(self._db()).create_message(
            "org-1", "author", "Drill", "Body", scheduled_at=future
        )
        assert err is None
        assert message.scheduled_at == future

    async def test_past_scheduled_at_becomes_immediate(self):
        past = datetime.now(timezone.utc) - timedelta(hours=2)
        message, _ = await MessagingService(self._db()).create_message(
            "org-1", "author", "Drill", "Body", scheduled_at=past
        )
        assert message.scheduled_at is None

    async def test_no_schedule_is_immediate(self):
        message, _ = await MessagingService(self._db()).create_message(
            "org-1", "author", "Drill", "Body"
        )
        assert message.scheduled_at is None

    async def test_rejects_expired_immediate_message(self):
        message, error = await MessagingService(self._db()).create_message(
            "org-1",
            "author",
            "Drill",
            "Body",
            expires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
        )
        assert message is None
        assert error == "The expiry time must be in the future"

    async def test_rejects_expiry_before_naive_schedule(self):
        # Naive here means naive UTC, the service's reading of a naive value;
        # datetime.now() is the machine's local time, which put the schedule
        # in the past on any host west of UTC.
        schedule = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=2)
        message, error = await MessagingService(self._db()).create_message(
            "org-1",
            "author",
            "Drill",
            "Body",
            scheduled_at=schedule,
            expires_at=schedule - timedelta(minutes=1),
        )
        assert message is None
        assert error == "The expiry time must be later than the scheduled time"


class TestRescheduleGuard:
    """A published message (scheduled_at NULL) can't be moved to a future time,
    which would make the publish task escalate it a second time."""

    def _db_with(self, message):
        for field, value in {
            "id": "m1",
            "organization_id": "org-1",
            "is_active": True,
            "deleted_at": None,
            "expires_at": None,
        }.items():
            if not hasattr(message, field):
                setattr(message, field, value)
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=message))
        )
        db.commit = AsyncMock()
        db.rollback = AsyncMock()
        db.refresh = AsyncMock()
        return db

    async def test_cannot_reschedule_already_published_message(self):
        published = SimpleNamespace(requires_acknowledgment=False, scheduled_at=None)
        db = self._db_with(published)
        future = datetime.now(timezone.utc) + timedelta(hours=1)
        message, err = await MessagingService(db).update_message(
            "m1", "org-1", {"scheduled_at": future}
        )
        assert message is None
        assert "already been published" in err

    async def test_can_reschedule_a_still_pending_message(self):
        pending = SimpleNamespace(
            requires_acknowledgment=False,
            scheduled_at=datetime.now(timezone.utc) + timedelta(hours=5),
        )
        db = self._db_with(pending)
        new_time = datetime.now(timezone.utc) + timedelta(hours=1)
        message, err = await MessagingService(db).update_message(
            "m1", "org-1", {"scheduled_at": new_time}
        )
        assert err is None
        assert pending.scheduled_at == new_time

    async def test_past_scheduled_at_on_published_message_is_normalized_not_stored(
        self,
    ):
        """MSG-4: a past/current scheduled_at must collapse to None on an
        already-published message, or the next publish sweep re-delivers it —
        duplicate in-app notifications, a duplicate email, and (if urgent) a
        duplicate SMS blast to the whole targeted audience."""
        published = SimpleNamespace(requires_acknowledgment=False, scheduled_at=None)
        db = self._db_with(published)
        past = datetime.now(timezone.utc) - timedelta(hours=1)
        message, err = await MessagingService(db).update_message(
            "m1", "org-1", {"scheduled_at": past}
        )
        assert err is None
        assert published.scheduled_at is None

    async def test_clearing_schedule_on_published_message_is_allowed(self):
        published = SimpleNamespace(
            requires_acknowledgment=False, scheduled_at=None, is_active=True
        )
        db = self._db_with(published)
        message, err = await MessagingService(db).update_message(
            "m1", "org-1", {"scheduled_at": None, "is_active": False}
        )
        assert err is None

    async def test_widening_a_published_audience_reports_who_to_tell(self):
        """The endpoint reads this to deliver to exactly the members added.

        A published message whose audience widens is not "published by this
        update" — `_published_by_update` is False — so the endpoint enqueued
        nothing at all. The added members got a recipient row and no email.
        """
        published = SimpleNamespace(
            requires_acknowledgment=False,
            scheduled_at=None,
            target_type=None,
            target_member_ids=None,
            target_roles=None,
            target_statuses=None,
            organization_id="org-1",
            id="m1",
            posted_by="author",
        )
        db = self._db_with(published)
        svc = MessagingService(db)
        svc.reconcile_recipients = AsyncMock(return_value={"new-one"})

        message, err = await svc.update_message("m1", "org-1", {"target_type": "all"})

        assert err is None
        assert message._published_by_update is False
        assert message._newly_targeted == {"new-one"}

    async def test_an_edit_that_touches_no_audience_field_tells_nobody(self):
        published = SimpleNamespace(
            requires_acknowledgment=False, scheduled_at=None, title="Old title"
        )
        db = self._db_with(published)
        svc = MessagingService(db)
        svc.reconcile_recipients = AsyncMock()

        message, err = await svc.update_message("m1", "org-1", {"title": "New title"})

        assert err is None
        assert message._newly_targeted == set()
        svc.reconcile_recipients.assert_not_awaited()

    async def test_unrelated_edit_does_not_revalidate_legacy_audience(self):
        published = SimpleNamespace(
            requires_acknowledgment=False, scheduled_at=None, title="Old title"
        )
        db = self._db_with(published)
        service = MessagingService(db)
        service._validate_targeting = AsyncMock()

        message, err = await service.update_message(
            "m1", "org-1", {"title": "New title"}
        )

        assert err is None
        assert message.title == "New title"
        service._validate_targeting.assert_not_awaited()

    async def test_rejects_update_with_expiry_before_schedule(self):
        pending = SimpleNamespace(
            scheduled_at=datetime.now(timezone.utc) + timedelta(hours=1),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
        )
        db = self._db_with(pending)
        message, error = await MessagingService(db).update_message(
            "m1",
            "org-1",
            {
                "expires_at": datetime.now(timezone.utc).replace(tzinfo=None)
                + timedelta(minutes=30)
            },
        )
        assert message is None
        assert error == "The expiry time must be later than the scheduled time"


class TestValidateTargeting:
    """MSG-2: create/update reject target member/role ids not in the caller's
    org (data hygiene — delivery is already org-safe via _is_targeted)."""

    def _svc(self, execute_results):
        db = MagicMock()
        db.execute = AsyncMock(side_effect=execute_results)
        return MessagingService(db), db

    def _members_result(self, ids):
        return MagicMock(
            scalars=MagicMock(
                return_value=MagicMock(all=MagicMock(return_value=list(ids)))
            )
        )

    def _roles_result(self, rows):
        return MagicMock(all=MagicMock(return_value=list(rows)))

    async def test_empty_lists_issue_no_query(self):
        svc, db = self._svc([])
        await svc._validate_targeting("org1", "all", None, None, None)
        await svc._validate_targeting("org1", "all", [], [], [])
        db.execute.assert_not_called()

    def test_normalizes_irrelevant_audience_lists(self):
        assert MessagingService._audience_for_type(
            "roles", ["r1"], ["active"], ["u1"]
        ) == (["r1"], None, None)
        assert MessagingService._audience_for_type(
            "all", ["r1"], ["active"], ["u1"]
        ) == (None, None, None)

    async def test_in_org_member_ids_pass(self):
        svc, _ = self._svc([self._members_result(["u1", "u2"])])
        await svc._validate_targeting("org1", "members", ["u1", "u2"], None, None)

    async def test_foreign_member_id_rejected(self):
        # Only u1 is in-org; the foreign id is not returned by the query.
        svc, _ = self._svc([self._members_result(["u1"])])
        with pytest.raises(ValueError, match="target members"):
            await svc._validate_targeting(
                "org1", "members", ["u1", "u2-foreign"], None, None
            )

    async def test_role_id_and_name_both_pass(self):
        row = SimpleNamespace(id="r1", name="Officer")
        svc, _ = self._svc([self._roles_result([row])])
        await svc._validate_targeting("org1", "roles", None, ["r1"], None)  # by id
        svc2, _ = self._svc([self._roles_result([row])])
        await svc2._validate_targeting(
            "org1", "roles", None, ["Officer"], None
        )  # rename-safe

    async def test_foreign_role_rejected(self):
        row = SimpleNamespace(id="r1", name="Officer")
        svc, _ = self._svc([self._roles_result([row])])
        with pytest.raises(ValueError, match="target roles"):
            await svc._validate_targeting("org1", "roles", None, ["r2-foreign"], None)

    async def test_targeted_audience_cannot_be_empty(self):
        svc, db = self._svc([])

        with pytest.raises(ValueError, match="At least one target role is required"):
            await svc._validate_targeting("org1", "roles", None, [], None)

        db.execute.assert_not_called()

    async def test_irrelevant_stale_audience_values_are_ignored(self):
        svc, db = self._svc([])

        await svc._validate_targeting(
            "org1",
            "all",
            ["foreign-member"],
            ["deleted-role"],
            ["invalid-status"],
        )

        db.execute.assert_not_called()

    async def test_invalid_status_rejected_without_query(self):
        svc, db = self._svc([])

        with pytest.raises(ValueError, match="target statuses"):
            await svc._validate_targeting(
                "org1", "statuses", None, None, ["not-a-real-status"]
            )

        db.execute.assert_not_called()


class TestGetInboxMessage:
    """The member-facing detail fetch runs through the same fail-closed
    visibility gate as read/acknowledge — opening a message by id must not
    reveal one the inbox list would have filtered out."""

    def _live_message(self):
        return SimpleNamespace(
            id="m1",
            title="New Building Code",
            body="Effective September 1.",
            priority="important",
            target_type="all",
            target_roles=None,
            target_statuses=None,
            target_member_ids=None,
            is_pinned=True,
            is_persistent=False,
            requires_acknowledgment=True,
            posted_by="author-1",
            created_at=None,
            expires_at=None,
            deleted_at=None,
        )

    async def test_returns_none_when_message_is_not_visible(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )

        entry = await MessagingService(db).get_inbox_message("org-1", "u1", "m1")

        assert entry is None

    async def test_returns_none_when_message_is_not_targeted_at_caller(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
        )

        entry = await MessagingService(db).get_inbox_message("org-1", "u1", "m1")

        assert entry is None

    async def test_returns_entry_with_read_state_and_author(self):
        message = self._live_message()
        acknowledged_at = datetime(2026, 8, 21, 18, 0, tzinfo=timezone.utc)
        read = SimpleNamespace(
            message_id="m1",
            created_at=None,
            read_at=datetime(2026, 8, 21, 17, 0, tzinfo=timezone.utc),
            acknowledged_at=acknowledged_at,
        )
        authors_result = MagicMock(
            all=MagicMock(
                return_value=[
                    SimpleNamespace(
                        id="author-1",
                        first_name="Shelly",
                        last_name="Hernandez",
                        preferred_name=None,
                    )
                ]
            )
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=message)),
                MagicMock(scalar_one_or_none=MagicMock(return_value=read)),
                authors_result,
            ]
        )

        entry = await MessagingService(db).get_inbox_message("org-1", "u1", "m1")

        assert entry is not None
        assert entry["id"] == "m1"
        assert entry["title"] == "New Building Code"
        assert entry["author_name"] == "Shelly Hernandez"
        assert entry["is_read"] is True
        assert entry["is_acknowledged"] is True
        assert entry["acknowledged_at"] == acknowledged_at.isoformat()

    async def test_author_lookup_is_scoped_to_the_organization(self):
        message = self._live_message()
        authors_result = MagicMock(all=MagicMock(return_value=[]))
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                MagicMock(scalar_one_or_none=MagicMock(return_value=message)),
                MagicMock(scalar_one_or_none=MagicMock(return_value=None)),
                authors_result,
            ]
        )

        entry = await MessagingService(db).get_inbox_message("org-1", "u1", "m1")

        assert entry is not None
        assert entry["is_read"] is False
        assert entry["author_name"] == "Unknown"
        author_query = db.execute.await_args_list[2].args[0]
        assert "users.organization_id = :organization_id_1" in str(author_query)


class TestRevokedRowsAreOutOfTheLiveFigures:
    """A receipt kept as evidence is not an outstanding obligation.

    A member who read but never acknowledged an acknowledgment-required
    message keeps their row when the author narrows the audience — and the
    read/acknowledge gate then refuses them. Counting that row in
    `total_targeted` reports somebody as owing an acknowledgment they can no
    longer give, and `total_targeted` stops describing the live audience.
    """

    @staticmethod
    def _rows(*records):
        result = MagicMock()
        result.all.return_value = [
            (
                SimpleNamespace(
                    id=f"u{i}",
                    first_name="Pat",
                    last_name=f"R{i}",
                    display_name=f"Pat R{i}",
                    username=f"pat{i}",
                    status="active",
                ),
                rec,
            )
            for i, rec in enumerate(records)
        ]
        return result

    @staticmethod
    def _record(read=False, acked=False, revoked=False):
        stamp = datetime(2026, 8, 1, tzinfo=timezone.utc)
        return SimpleNamespace(
            read_at=stamp if read or acked else None,
            acknowledged_at=stamp if acked else None,
            previous_acknowledged_at=None,
            revoked_at=stamp if revoked else None,
        )

    async def test_a_revoked_row_is_not_an_outstanding_acknowledgment(self):
        svc = _svc()
        message = SimpleNamespace(id="m1", requires_acknowledgment=True, ack_requests=0)
        svc.get_message_by_id = AsyncMock(return_value=message)
        svc._attach_author_names = AsyncMock()
        svc.db.execute = AsyncMock(
            return_value=self._rows(
                self._record(acked=True),
                self._record(read=True, revoked=True),
            )
        )

        report = await svc.get_acknowledgment_report("m1", "org-1")

        # One live member, who acknowledged. The removed one is neither in the
        # denominator nor owing anything.
        assert report["total_targeted"] == 1
        assert report["total_acknowledged"] == 1
        assert report["total_read"] == 1

    async def test_the_receipt_is_still_listed_and_marked(self):
        """Kept, because it is the only record that they read it — and sorted
        last, since an unacknowledged revoked row is not an obligation."""
        svc = _svc()
        svc.get_message_by_id = AsyncMock(
            return_value=SimpleNamespace(
                id="m1", requires_acknowledgment=True, ack_requests=0
            )
        )
        svc._attach_author_names = AsyncMock()
        svc.db.execute = AsyncMock(
            return_value=self._rows(
                self._record(read=True, revoked=True),
                self._record(),
            )
        )

        report = await svc.get_acknowledgment_report("m1", "org-1")

        assert len(report["recipients"]) == 2
        assert report["recipients"][0]["removed_from_audience"] is False
        assert report["recipients"][-1]["removed_from_audience"] is True
        assert report["recipients"][-1]["is_read"] is True

    async def test_the_flag_reaches_the_client(self):
        """A key the response model does not declare never leaves the server.

        The endpoint returns this report through ``AckReportResponse``, and
        Pydantic drops anything the schema has no field for — so the admin
        screen's "removed from audience" label rendered for nobody, and the
        list showed a revoked receipt as an ordinary current-audience row
        while the totals below it excluded that member. The service and the
        schema have to be asserted together; either one alone passes.
        """
        svc = _svc()
        svc.get_message_by_id = AsyncMock(
            return_value=SimpleNamespace(
                id="m1", requires_acknowledgment=True, ack_requests=0
            )
        )
        svc._attach_author_names = AsyncMock()
        svc.db.execute = AsyncMock(
            return_value=self._rows(
                self._record(read=True, revoked=True),
                self._record(),
            )
        )

        report = await svc.get_acknowledgment_report("m1", "org-1")
        served = messages_endpoint.AckReportResponse.model_validate(report)

        assert [r.removed_from_audience for r in served.recipients] == [False, True]

    async def test_the_stats_denominator_is_the_live_audience(self):
        svc = _svc()
        svc.get_message_by_id = AsyncMock(return_value=SimpleNamespace(id="m1"))
        captured = []

        async def _execute(query, *a, **k):
            captured.append(str(query))
            result = MagicMock()
            result.scalar.return_value = 0
            return result

        svc.db.execute = _execute
        await svc.get_message_stats("m1", "org-1")

        assert captured, "no counts were issued"
        assert all("revoked_at IS NULL" in q for q in captured), captured


class TestRevokedRowsGrantNothing:
    """Every query that authorizes a member against a message must exclude a
    row kept only as a receipt. They are separate queries with no shared
    builder, so each is checked: missing the filter on any one of them leaves
    a removed member with the inbox list, the badge, or the message itself."""

    @staticmethod
    async def _captured(coro_factory):
        svc = _svc()
        captured = []

        async def _execute(query, *args, **kwargs):
            captured.append(str(query))
            result = MagicMock()
            result.scalar.return_value = 0
            result.scalar_one_or_none.return_value = None
            result.all.return_value = []
            result.scalars.return_value.all.return_value = []
            return result

        svc.db.execute = _execute
        await coro_factory(svc)
        return captured

    async def test_inbox_list_excludes_revoked_rows(self):
        queries = await self._captured(lambda svc: svc.get_inbox("org1", "u1"))
        assert any("revoked_at IS NULL" in q for q in queries), queries

    async def test_unread_badge_excludes_revoked_rows(self):
        queries = await self._captured(lambda svc: svc.get_unread_count("org1", "u1"))
        assert any("revoked_at IS NULL" in q for q in queries), queries

    async def test_the_visibility_gate_excludes_revoked_rows(self):
        # Backs the detail screen, mark-as-read and acknowledge.
        queries = await self._captured(
            lambda svc: svc._visible_message_or_none("m1", "u1", "org1")
        )
        assert any("revoked_at IS NULL" in q for q in queries), queries


class TestInboxDetailRoute:
    def test_detail_route_is_declared_before_the_admin_by_id_route(self):
        """/inbox/{message_id} must not be shadowed, and the literal
        /inbox/unread-count must still win over it."""
        paths = [
            route.path
            for route in messages_endpoint.router.routes
            if getattr(route, "path", None)
        ]

        assert "/inbox/{message_id}" in paths
        assert paths.index("/inbox/unread-count") < paths.index("/inbox/{message_id}")


class TestReconcileRecipients:
    """Editing a message's audience must not destroy delivery evidence.

    read_at/acknowledged_at live on the recipient row and nowhere else, so a
    row deleted for falling out of the audience takes the proof of receipt
    with it. That happens without anyone touching the message: _targeted_users
    filters on User.is_active, so a member going on leave leaves the audience
    and their acknowledgment goes too.
    """

    @staticmethod
    def _row(
        user_id,
        read_at=None,
        acknowledged_at=None,
        previous_acknowledged_at=None,
        revoked_at=None,
    ):
        return SimpleNamespace(
            user_id=user_id,
            read_at=read_at,
            acknowledged_at=acknowledged_at,
            previous_acknowledged_at=None,
            revoked_at=revoked_at,
        )

    async def _reconcile(self, existing_rows, targeted_ids):
        svc = _svc()
        svc.db.add = MagicMock()
        svc.db.delete = AsyncMock()
        svc._targeted_users = AsyncMock(
            return_value=[SimpleNamespace(id=uid) for uid in targeted_ids]
        )
        result = MagicMock()
        result.scalars.return_value.all.return_value = existing_rows
        svc.db.execute = AsyncMock(return_value=result)
        added = await svc.reconcile_recipients(
            SimpleNamespace(id="m1", organization_id="org1")
        )
        self.last_added = added
        return [call.args[0] for call in svc.db.delete.await_args_list]

    async def test_reports_the_members_it_added(self):
        """The caller needs them: a widened audience has to be told.

        The rows went in and nothing else happened — no email, no bell, no
        SMS. The added members then showed in the acknowledgment report as
        owing an acknowledgment, and counted against `total_targeted`, for a
        notice that had never reached them by the channel of record.
        """
        await self._reconcile(
            [self._row("already-here")], targeted_ids=["already-here", "new-one"]
        )

        assert self.last_added == {"new-one"}

    async def test_reports_nothing_added_when_the_audience_only_shrinks(self):
        await self._reconcile(
            [self._row("staying"), self._row("leaving")], targeted_ids=["staying"]
        )

        assert self.last_added == set()

    async def test_retains_an_acknowledged_row_dropped_from_the_audience(self):
        signed = self._row(
            "gone-signed",
            read_at=datetime(2026, 8, 1, tzinfo=timezone.utc),
            acknowledged_at=datetime(2026, 8, 1, tzinfo=timezone.utc),
        )
        deleted = await self._reconcile([signed], targeted_ids=["still-here"])

        assert signed not in deleted

    async def test_a_retained_row_stops_granting_access(self):
        """The row kept for evidence was also the row granting access.

        Every visibility query — inbox list, unread badge, and the gate behind
        read/acknowledge and the detail screen — joins to the recipient row
        and asks nothing else. So narrowing a published message's audience
        removed nobody who had already opened it: the notice stayed in their
        inbox, and stayed openable by id.
        """
        signed = self._row(
            "gone-signed",
            read_at=datetime(2026, 8, 1, tzinfo=timezone.utc),
            acknowledged_at=datetime(2026, 8, 1, tzinfo=timezone.utc),
        )
        await self._reconcile([signed], targeted_ids=["still-here"])

        assert signed.revoked_at is not None
        # The receipt itself is untouched — that is what it is kept for.
        assert signed.acknowledged_at == datetime(2026, 8, 1, tzinfo=timezone.utc)

    async def test_returning_to_the_audience_restores_access(self):
        """A member widened back in must see the message again, and must not
        be re-notified: they were told the first time."""
        back = self._row(
            "returning",
            read_at=datetime(2026, 8, 1, tzinfo=timezone.utc),
            revoked_at=datetime(2026, 8, 2, tzinfo=timezone.utc),
        )
        await self._reconcile([back], targeted_ids=["returning"])

        assert back.revoked_at is None
        assert self.last_added == set()

    async def test_a_row_carrying_nothing_is_still_deleted_not_revoked(self):
        empty = self._row("gone-unread")
        deleted = await self._reconcile([empty], targeted_ids=["still-here"])

        assert empty in deleted
        assert empty.revoked_at is None

    async def test_retains_a_read_row_dropped_from_the_audience(self):
        seen = self._row("gone-read", read_at=datetime(2026, 8, 1, tzinfo=timezone.utc))
        deleted = await self._reconcile([seen], targeted_ids=["still-here"])

        assert seen not in deleted

    async def test_prunes_a_row_that_carries_no_receipt(self):
        never_engaged = self._row("gone-clean")
        deleted = await self._reconcile([never_engaged], targeted_ids=["still-here"])

        assert never_engaged in deleted

    async def test_keeps_rows_still_in_the_audience(self):
        current = self._row("still-here")
        deleted = await self._reconcile([current], targeted_ids=["still-here"])

        assert deleted == []


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
