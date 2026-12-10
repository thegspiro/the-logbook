"""Tests for chat notification dispatch (Slack/Discord/Teams).

Verifies that a domain event is formatted and routed to the correct platform
sender, that non-messaging or misconfigured integrations are skipped, and that
the org-level fan-out counts successes and tolerates per-integration failures.
The platform formatters run for real (pure functions); the network senders are
mocked. DB mocked.
"""

from unittest.mock import AsyncMock, MagicMock

from app.services.integration_services import notification_dispatch as nd


def _integration(itype, webhook="https://hook.example/x"):
    integ = MagicMock()
    integ.integration_type = itype
    integ.config = {}
    integ.get_secret = MagicMock(return_value=webhook)
    return integ


def _db_returning(integrations):
    scalars = MagicMock()
    scalars.all = MagicMock(return_value=integrations)
    result = MagicMock()
    result.scalars = MagicMock(return_value=scalars)
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    return db


class TestSendIntegrationNotification:
    async def test_discord_event_calls_sender_with_embed(self, monkeypatch):
        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(
            "app.services.integration_services.discord_service."
            "send_discord_notification",
            sender,
        )
        ok = await nd.send_integration_notification(
            _integration("discord"), "event", {"title": "Drill Night"}
        )
        assert ok is True
        sender.assert_awaited_once()
        args, kwargs = sender.call_args
        assert args[0] == "https://hook.example/x"
        assert kwargs["embeds"]
        assert kwargs["content"]

    async def test_slack_shift_calls_sender_with_blocks(self, monkeypatch):
        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(
            "app.services.integration_services.slack_service.send_slack_notification",
            sender,
        )
        ok = await nd.send_integration_notification(
            _integration("slack"), "shift", {"type": "A Platoon"}
        )
        assert ok is True
        sender.assert_awaited_once()
        args, _ = sender.call_args
        assert args[0] == "https://hook.example/x"  # webhook_url
        assert args[1]  # fallback text

    async def test_teams_training_calls_sender_with_title(self, monkeypatch):
        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(
            "app.services.integration_services.teams_service.send_teams_notification",
            sender,
        )
        ok = await nd.send_integration_notification(
            _integration("microsoft-teams"), "training", {"title": "CPR"}
        )
        assert ok is True
        sender.assert_awaited_once()

    async def test_non_messaging_type_is_skipped(self):
        assert (
            await nd.send_integration_notification(
                _integration("salesforce"), "event", {}
            )
            is False
        )

    async def test_missing_webhook_is_skipped(self):
        integ = _integration("discord", webhook="")
        integ.config = {}
        assert await nd.send_integration_notification(integ, "event", {}) is False

    async def test_unknown_kind_is_skipped(self, monkeypatch):
        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(
            "app.services.integration_services.discord_service."
            "send_discord_notification",
            sender,
        )
        assert (
            await nd.send_integration_notification(_integration("discord"), "bogus", {})
            is False
        )
        sender.assert_not_awaited()


class TestDispatchChatNotifications:
    async def test_dispatches_to_all_enabled_and_counts(self, monkeypatch):
        db = _db_returning([_integration("discord"), _integration("slack")])
        monkeypatch.setattr(
            nd, "send_integration_notification", AsyncMock(return_value=True)
        )
        sent = await nd.dispatch_chat_notifications(db, "org1", "event", {"title": "x"})
        assert sent == 2

    async def test_one_failure_does_not_block_others(self, monkeypatch):
        db = _db_returning([_integration("discord"), _integration("slack")])
        calls = {"n": 0}

        async def flaky(_integration_obj, _kind, _payload):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("webhook down")
            return True

        monkeypatch.setattr(nd, "send_integration_notification", flaky)
        sent = await nd.dispatch_chat_notifications(db, "org1", "event", {})
        assert sent == 1

    async def test_db_error_returns_zero(self):
        db = MagicMock()
        db.execute = AsyncMock(side_effect=RuntimeError("db down"))
        assert await nd.dispatch_chat_notifications(db, "org1", "event", {}) == 0


class TestSummaryDispatch:
    async def test_summary_routes_to_each_platform(self, monkeypatch):
        discord = AsyncMock(return_value=True)
        slack = AsyncMock(return_value=True)
        teams = AsyncMock(return_value=True)
        monkeypatch.setattr(
            "app.services.integration_services.discord_service."
            "send_discord_notification",
            discord,
        )
        monkeypatch.setattr(
            "app.services.integration_services.slack_service.send_slack_notification",
            slack,
        )
        monkeypatch.setattr(
            "app.services.integration_services.teams_service.send_teams_notification",
            teams,
        )
        for itype, sender in (
            ("discord", discord),
            ("slack", slack),
            ("microsoft-teams", teams),
        ):
            ok = await nd.send_integration_summary(
                _integration(itype), "🚒 Shifts published", "12 shift(s) added."
            )
            assert ok is True
            sender.assert_awaited()

    async def test_summary_fans_out_and_counts(self, monkeypatch):
        db = _db_returning([_integration("discord"), _integration("slack")])
        monkeypatch.setattr(
            nd, "send_integration_summary", AsyncMock(return_value=True)
        )
        sent = await nd.dispatch_chat_summary(db, "org1", "Title", "Body")
        assert sent == 2

    async def test_summary_skips_non_messaging_and_missing_webhook(self):
        assert (
            await nd.send_integration_summary(_integration("salesforce"), "t", "m")
            is False
        )
        assert (
            await nd.send_integration_summary(
                _integration("discord", webhook=""), "t", "m"
            )
            is False
        )


class TestChatTimesReadInTheDepartmentsZone:
    """A chat message is read by people, with no browser to localize it.

    The callers hand over stored UTC timestamps as ISO text, which is right for
    the generic webhook (a machine) and was printed as-is to Slack, Discord and
    Teams, so a 7 PM drill in Chicago read "2026-01-16T01:00:00+00:00".
    """

    @staticmethod
    def _db(integrations, timezone_name):
        db = _db_returning(integrations)
        organization = MagicMock()
        organization.timezone = timezone_name
        db.get = AsyncMock(return_value=organization)
        return db

    async def test_event_start_is_printed_in_the_departments_zone(self, monkeypatch):
        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(
            "app.services.integration_services.slack_service.send_slack_notification",
            sender,
        )
        db = self._db([_integration("slack")], "America/Chicago")
        payload = {"title": "Drill", "start_time": "2026-01-16T01:00:00+00:00"}

        assert await nd.dispatch_chat_notifications(db, "org1", "event", payload) == 1

        blocks = sender.call_args.args[2]
        fields = [f["text"] for f in blocks[1]["fields"]]
        assert "*When:* January 15, 2026 at 07:00 PM CST" in fields

    async def test_shift_times_naive_values_are_read_as_utc(self, monkeypatch):
        seen = {}

        async def capture(_integration_obj, _kind, payload):
            seen.update(payload)
            return True

        monkeypatch.setattr(nd, "send_integration_notification", capture)
        db = self._db([_integration("discord")], "America/Los_Angeles")
        payload = {
            "type": "Shift",
            "start_time": "2026-07-01T14:00:00",
            "end_time": "2026-07-02T14:00:00",
            "crew": [],
        }

        await nd.dispatch_chat_notifications(db, "org1", "shift", payload)

        assert seen["start_time"] == "July 01, 2026 at 07:00 AM PDT"
        assert seen["end_time"] == "July 02, 2026 at 07:00 AM PDT"

    async def test_the_callers_payload_keeps_its_iso_text(self, monkeypatch):
        # notify_entity_created hands the same dict to the generic webhook
        # afterwards, which must still receive machine-readable ISO text.
        monkeypatch.setattr(
            nd, "send_integration_notification", AsyncMock(return_value=True)
        )
        db = self._db([_integration("microsoft-teams")], "America/Chicago")
        payload = {"title": "Drill", "start_time": "2026-01-16T01:00:00+00:00"}

        await nd.dispatch_chat_notifications(db, "org1", "event", payload)

        assert payload["start_time"] == "2026-01-16T01:00:00+00:00"

    async def test_a_value_that_is_not_a_timestamp_is_left_alone(self, monkeypatch):
        seen = {}

        async def capture(_integration_obj, _kind, payload):
            seen.update(payload)
            return True

        monkeypatch.setattr(nd, "send_integration_notification", capture)
        db = self._db([_integration("slack")], "America/Chicago")

        await nd.dispatch_chat_notifications(
            db, "org1", "event", {"title": "Drill", "start_time": "TBD"}
        )

        assert seen["start_time"] == "TBD"
