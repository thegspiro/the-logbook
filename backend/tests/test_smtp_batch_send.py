"""``EmailService._smtp_send_batch`` under provider rate limits and quotas.

Each fake connection replays a script of outcomes for successive ``sendmail``
calls; ``_smtp_connect`` hands out connections in order, so a test reads as
"what the server said to each attempt".
"""

import smtplib
from typing import Any, List, Optional
from unittest.mock import patch

import pytest
from loguru import logger

from app.services.email_service import (
    EmailService,
    _is_sending_quota_reply,
    _smtp_replies,
)

pytestmark = pytest.mark.unit

OK = None
GMAIL_QUOTA = smtplib.SMTPDataError(
    550, b"5.4.5 Daily user sending limit exceeded. Learn more at ..."
)
MICROSOFT_QUOTA = smtplib.SMTPDataError(
    554,
    b"5.2.0 STOREDRV.Submission.Exception:SubmissionQuotaExceededException;"
    b" Failed to process message due to a permanent exception",
)


def rate_limited() -> smtplib.SMTPDataError:
    return smtplib.SMTPDataError(421, b"4.7.0 Try again later, closing connection.")


class FakeServer:
    def __init__(self, script: List[Optional[BaseException]]):
        self.script = list(script)
        self.sent: List[str] = []
        self.closed = False
        self.attempts = 0

    def sendmail(self, from_addr: str, to_addrs: Any, msg: str) -> dict:
        self.attempts += 1
        if self.closed:
            raise smtplib.SMTPServerDisconnected("please run connect() first")
        outcome = self.script.pop(0)
        if outcome is not None:
            # smtplib.sendmail closes the connection itself before raising a
            # 421, so the next call on it raises SMTPServerDisconnected.
            if getattr(outcome, "smtp_code", None) == 421:
                self.closed = True
            raise outcome
        self.sent.append(msg)
        return {}

    def rset(self) -> None:
        pass

    def quit(self) -> None:
        pass


def make_service() -> EmailService:
    service = EmailService()
    service._smtp_config = {
        "host": "smtp.gmail.com",
        "port": 587,
        "user": "dept@example.com",
        "password": "app-password",
        "from_email": "dept@example.com",
        "encryption": "tls",
    }
    return service


def run_batch(connections: List[Any], count: int) -> List[bool]:
    service = make_service()
    messages = [([f"m{i}@example.com"], f"msg-{i}") for i in range(count)]
    with (
        patch.object(service, "_smtp_connect", side_effect=connections),
        patch("app.services.email_service.time.sleep"),
    ):
        return service._smtp_send_batch(messages)


class TestRateLimitRetry:
    def test_rate_limited_message_is_resent_after_reconnect(self):
        first = FakeServer([OK, rate_limited()])
        second = FakeServer([OK, OK])

        assert run_batch([first, second], 3) == [True, True, True]
        assert first.sent == ["msg-0"]
        assert second.sent == ["msg-1", "msg-2"]

    def test_second_rate_limit_fails_that_message_and_batch_continues(self):
        first = FakeServer([rate_limited()])
        second = FakeServer([rate_limited()])
        third = FakeServer([OK])

        assert run_batch([first, second, third], 2) == [False, True]
        assert third.sent == ["msg-1"]

    def test_exchange_concurrency_limit_is_resent(self):
        # Exchange Online refuses a fourth simultaneous submission with 432;
        # unlike 421, smtplib leaves the connection open.
        first = FakeServer(
            [
                smtplib.SMTPSenderRefused(
                    432,
                    b"4.3.2 Concurrent connections limit exceeded",
                    "dept@example.com",
                )
            ]
        )
        second = FakeServer([OK])

        assert run_batch([first, second], 1) == [True]
        assert second.sent == ["msg-0"]

    def test_permanent_rejection_is_not_retried(self):
        server = FakeServer([smtplib.SMTPDataError(550, b"5.1.1 No such user"), OK])

        # A second connection would be a retry; side_effect has none to give.
        assert run_batch([server], 2) == [False, True]
        assert server.sent == ["msg-1"]

    def test_disconnect_still_reconnects_and_resends(self):
        first = FakeServer([smtplib.SMTPServerDisconnected("gone")])
        second = FakeServer([OK])

        assert run_batch([first, second], 1) == [True]
        assert second.sent == ["msg-0"]


class TestSendingQuota:
    def test_quota_reply_stops_the_batch(self):
        server = FakeServer([OK, GMAIL_QUOTA])

        assert run_batch([server], 4) == [True, False, False, False]
        # Messages after the quota reply are never handed to the server.
        assert server.attempts == 2

    def test_microsoft_quota_reply_stops_the_batch(self):
        server = FakeServer([OK, MICROSOFT_QUOTA])

        assert run_batch([server], 4) == [True, False, False, False]
        assert server.attempts == 2

    def test_quota_reply_at_rcpt_stops_the_batch(self):
        refused = smtplib.SMTPRecipientsRefused(
            {"m0@example.com": (550, b"5.4.5 Daily user sending limit exceeded")}
        )
        server = FakeServer([refused])

        assert run_batch([server], 3) == [False, False, False]
        assert server.attempts == 1


class TestReconnectFailure:
    def test_failed_reconnect_keeps_results_already_delivered(self):
        server = FakeServer([OK, rate_limited()])

        results = run_batch(
            [server, smtplib.SMTPAuthenticationError(535, b"5.7.8 Bad creds")], 3
        )

        assert results == [True, False, False]


class _PartlyRefusingServer(FakeServer):
    """Takes the message but refuses some of its addresses, as smtplib
    reports it: no exception, the refused addresses in the returned dict."""

    def __init__(self, refuse: List[str]):
        super().__init__([])
        self.refuse = refuse

    def sendmail(self, from_addr: str, to_addrs: Any, msg: str) -> dict:
        self.sent.append(msg)
        return {a: (550, b"5.1.1 No such user") for a in to_addrs if a in self.refuse}


class TestPartlyRefusedMessage:
    def _send(self, refuse: List[str]) -> List[bool]:
        service = make_service()
        server = _PartlyRefusingServer(refuse)
        with (
            patch.object(service, "_smtp_connect", return_value=server),
            patch("app.services.email_service.time.sleep"),
        ):
            return service._smtp_send_batch(
                [(["voter@example.com", "proxy@example.com"], "ballot")]
            )

    def test_a_refused_member_is_not_sent_when_only_the_copy_was_taken(self):
        # A ballot that reached the proxy alone has not reached the voter.
        assert self._send(["voter@example.com"]) == [False]

    def test_a_refused_copy_does_not_fail_the_members_message(self):
        assert self._send(["proxy@example.com"]) == [True]


class TestReplyHelpers:
    def test_recipients_refused_replies_omit_addresses(self):
        refused = smtplib.SMTPRecipientsRefused(
            {"secret@example.com": (550, b"5.4.5 Daily user sending limit")}
        )

        assert _smtp_replies(refused) == [(550, "5.4.5 Daily user sending limit")]

    @pytest.mark.parametrize(
        ("code", "text", "expected"),
        [
            (550, "5.4.5 Daily user sending limit exceeded", True),
            (550, "5.1.1 The email account does not exist", False),
            (421, "4.4.5 Server busy", False),
            (
                554,
                "5.2.0 STOREDRV.Submission.Exception:"
                "SubmissionQuotaExceededException; Failed to process message",
                True,
            ),
            # Exchange Online uses 5.2.0 for submission failures that are
            # not about quota; one of those must not stop the batch.
            (
                554,
                "5.2.0 STOREDRV.Submission.Exception:"
                "SendAsDeniedException.MapiExceptionSendAsDenied",
                False,
            ),
        ],
    )
    def test_quota_detection(self, code, text, expected):
        assert _is_sending_quota_reply(code, text) is expected


class TestSingleMessageRejectionLogging:
    async def test_a_refused_recipient_is_not_logged_by_address(self):
        """App review B10 pass 8, MSG2-35: the one-message path redacted the
        address in its own text and then logged the exception, whose text for
        ``SMTPRecipientsRefused`` is the refused address itself. It now logs
        the server's replies, as the batch path does."""
        from types import SimpleNamespace

        service = EmailService(
            SimpleNamespace(
                name="Test FD",
                email=None,
                settings={
                    "email_service": {
                        "enabled": True,
                        "platform": "selfhosted",
                        "smtp_host": "mail.dept.example",
                        "from_email": "noreply@dept.example",
                        "smtp_user": "noreply@dept.example",
                        "smtp_password": "secret",
                    }
                },
            )
        )

        def refuse(_self, _recipients, _mime):
            raise smtplib.SMTPRecipientsRefused(
                {"bob@x.org": (550, b"5.1.1 No such user")}
            )

        messages: List[str] = []
        sink_id = logger.add(messages.append, level="ERROR")
        try:
            with (
                patch("app.services.email_service.settings.EMAIL_ENABLED", True),
                patch.object(EmailService, "_smtp_send", refuse),
            ):
                sent, failed = await service.send_email(
                    ["bob@x.org"], "Drill", "<p>x</p>"
                )
        finally:
            logger.remove(sink_id)

        assert (sent, failed) == (0, 1)
        assert messages, "the rejection was not logged at all"
        assert not any("bob@x.org" in m for m in messages)
        assert any("5.1.1 No such user" in m for m in messages)

    @pytest.mark.parametrize("wrapped", [False, True])
    async def test_a_welcome_email_logs_no_provider_text(self, wrapped):
        """ORU2-61: servers often quote the address in the reply itself, so a
        welcome email's failure keeps the error class and reply code only."""
        reply = b"5.1.1 <bob@x.org>: no such user"

        def refuse(_self, _recipients, _mime):
            if wrapped:
                raise RuntimeError("bob@x.org was refused")
            raise smtplib.SMTPRecipientsRefused({"bob@x.org": (550, reply)})

        service = make_service()
        service._smtp_config["from_name"] = "Test FD"
        messages: List[str] = []
        sink_id = logger.add(messages.append, level="ERROR", format="{message}")
        try:
            with (
                patch("app.services.email_service.settings.EMAIL_ENABLED", True),
                patch.object(EmailService, "_smtp_send", refuse),
            ):
                sent, failed = await service.send_email(
                    ["bob@x.org"], "Welcome", "<p>x</p>", template_type="welcome"
                )
        finally:
            logger.remove(sink_id)

        assert (sent, failed) == (0, 1)
        (line,) = messages
        expected = "RuntimeError" if wrapped else "SMTPRecipientsRefused 550"
        assert line.strip().endswith(expected)
        assert "bob@x.org" not in line


class TestSingleSend:
    """The server has taken the message once ``sendmail`` returns, so a
    connection that drops on the goodbye must not record it as failed."""

    class DropsOnQuit(FakeServer):
        def quit(self) -> None:
            raise smtplib.SMTPServerDisconnected("Connection unexpectedly closed")

    def _send(self, server: FakeServer) -> None:
        service = make_service()
        with patch.object(service, "_smtp_connect", return_value=server):
            service._smtp_send(["m@example.com"], "msg")

    def test_a_dropped_goodbye_after_an_accepted_message_is_not_a_failure(self):
        server = self.DropsOnQuit([OK])
        self._send(server)
        assert server.sent == ["msg"]

    def test_a_refusal_is_reported_as_itself_and_not_as_the_dropped_goodbye(self):
        with pytest.raises(smtplib.SMTPDataError) as refused:
            self._send(self.DropsOnQuit([rate_limited()]))
        assert refused.value.smtp_code == 421
