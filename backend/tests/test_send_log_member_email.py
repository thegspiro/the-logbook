"""A member's Send Log lists the email they were sent.

The tab says it shows "every notification sent to you, across all channels",
but it read ``notification_logs`` alone, and nearly every email is recorded
only in ``message_history``. Its Email filter was empty for a member who had
been emailed.

Exercised against a real database because what is being proved is which rows
come back, and to whom.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest

from app.api.v1.endpoints.notifications import list_logs
from app.api.v1.endpoints.organizations import get_setup_checklist
from app.models.email_template import MessageHistory, MessageHistoryStatus
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.models.notification import NotificationLog
from app.models.user import Organization, User
from app.schemas.notifications import (
    NotificationLogScope,
    NotificationLogsListResponse,
)
from app.services.email_service import EmailService
from app.services.notifications_service import NotificationsService

pytestmark = pytest.mark.integration

# Fixed: only the order of these rows matters, not how old they are.
BASE = datetime(2026, 9, 1, 12, 0, 0, tzinfo=timezone.utc)


async def _org(db) -> Organization:
    org = Organization(name="Send Log FD", slug=f"slme-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _member(db, org, label: str) -> User:
    member = User(
        organization_id=org.id,
        username=f"{label}-{uuid.uuid4().hex[:8]}",
        email=f"{label}-{uuid.uuid4().hex[:8]}@example.org",
        first_name=label.title(),
        last_name="Member",
    )
    db.add(member)
    await db.flush()
    return member


async def _emailed(db, org, to, subject, *, results=None, cc=None, bcc=None):
    """Record a send exactly as ``send_email`` does once the server answers."""
    await EmailService(org)._log_message_history(
        db,
        to_emails=list(to),
        subject=subject,
        cc_emails=cc,
        bcc_emails=bcc,
        template_type=None,
        sent_by=None,
        results=results if results is not None else [True] * len(to),
    )


async def _notice(db, org, member, subject, *, channel="in_app", sent_at=None):
    db.add(
        NotificationLog(
            organization_id=org.id,
            recipient_id=member.id,
            recipient_email=member.email,
            channel=channel,
            subject=subject,
            delivered=True,
            **({"sent_at": sent_at} if sent_at else {}),
        )
    )
    await db.flush()


async def _subjects(db, org, member, **filters) -> list:
    logs, total, _next = await NotificationsService(db).get_logs(
        org.id, recipient_id=member.id, **filters
    )
    assert total == len(logs)
    return sorted(log.subject for log in logs)


class TestTheMembersOwnEmailIsListed:
    async def test_the_email_filter_shows_an_email_they_were_sent(self, db_session):
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        await _emailed(db_session, org, [me.email], "Drill on Tuesday")
        await _notice(db_session, org, me, "Bell entry")

        assert await _subjects(db_session, org, me, channel="email") == [
            "Drill on Tuesday"
        ]
        assert await _subjects(db_session, org, me, channel="in_app") == ["Bell entry"]
        assert await _subjects(db_session, org, me) == [
            "Bell entry",
            "Drill on Tuesday",
        ]

    async def test_it_reaches_everyone_a_message_went_to_and_nobody_else(
        self, db_session
    ):
        org = await _org(db_session)
        first, second, copied, blind, other = [
            await _member(db_session, org, name)
            for name in ("first", "second", "copied", "blind", "other")
        ]
        await _emailed(
            db_session,
            org,
            [first.email, second.email.upper(), "vendor@example.com"],
            "Roster notice",
            cc=[copied.email],
            bcc=[blind.email],
        )

        for member in (first, second, copied, blind):
            assert await _subjects(db_session, org, member) == ["Roster notice"]
        assert await _subjects(db_session, org, other) == []

    async def test_a_reminder_that_keeps_its_own_log_row_is_listed_once(
        self, db_session
    ):
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        await _emailed(db_session, org, [me.email], "Overdue equipment")
        await _notice(db_session, org, me, "Overdue equipment", channel="email")

        assert await _subjects(db_session, org, me) == ["Overdue equipment"]


class TestWhatTheMemberIsShown:
    async def test_a_failed_send_shows_as_failed_without_the_other_recipients(
        self, db_session
    ):
        org = await _org(db_session)
        reached = await _member(db_session, org, "reached")
        refused = await _member(db_session, org, "refused")
        copied = await _member(db_session, org, "copied")
        await _emailed(
            db_session,
            org,
            [reached.email, refused.email],
            "Station closed",
            results=[True, False],
            cc=[copied.email],
        )
        service = NotificationsService(db_session)

        ok, _, _ = await service.get_logs(org.id, recipient_id=reached.id)
        bad, _, _ = await service.get_logs(org.id, recipient_id=refused.id)

        assert [(r.delivered, r.error) for r in ok] == [(True, None)]
        assert [(r.delivered, r.error) for r in bad] == [
            (False, "The email could not be delivered")
        ]
        # The copy went out with the delivered message, so it is listed once.
        assert await _subjects(db_session, org, copied) == ["Station closed"]
        assert await _subjects(db_session, org, reached, failed_only=True) == []
        assert await _subjects(db_session, org, refused, failed_only=True) == [
            "Station closed"
        ]

    async def test_the_response_names_nobody_but_the_reader(self, db_session):
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        colleague = await _member(db_session, org, "colleague")
        await _emailed(db_session, org, [colleague.email, me.email], "To us both")

        class _Page:
            skip = 0
            limit = 50

        body = NotificationLogsListResponse.model_validate(
            await list_logs(
                channel="email",
                scope=NotificationLogScope.MINE,
                cursor=None,
                pagination=_Page(),
                failed=False,
                db=db_session,
                current_user=me,
            ),
            from_attributes=True,
        ).model_dump_json()

        assert "To us both" in body
        assert "Me Member" in body
        assert colleague.email not in body
        assert "Colleague" not in body

    @pytest.mark.parametrize(
        ("voter_taken", "proxy_taken"), [(True, False), (False, True)]
    )
    async def test_a_copy_shows_its_own_outcome(
        self, db_session, voter_taken, proxy_taken
    ):
        """A ballot goes to the voter with the proxy copied on it, and the
        server can take one and refuse the other."""
        org = await _org(db_session)
        voter = await _member(db_session, org, "voter")
        proxy = await _member(db_session, org, "proxy")
        service = EmailService(org)
        refused = {
            m.email: (550, b"no such user")
            for m, taken in ((voter, voter_taken), (proxy, proxy_taken))
            if not taken
        }
        server = MagicMock()
        server.sendmail.return_value = refused
        with patch.object(service, "_smtp_connect", return_value=server):
            results = service._smtp_send_batch([([voter.email, proxy.email], "mime")])
        await service._log_message_history(
            db_session,
            to_emails=[voter.email],
            subject="Your ballot",
            cc_emails=[proxy.email],
            bcc_emails=None,
            template_type=None,
            sent_by=None,
            results=results,
        )

        log = NotificationsService(db_session)
        for member, taken in ((voter, voter_taken), (proxy, proxy_taken)):
            rows, _, _ = await log.get_logs(org.id, recipient_id=member.id)
            assert [r.delivered for r in rows] == [taken]
            failed = await _subjects(db_session, org, member, failed_only=True)
            assert failed == ([] if taken else ["Your ballot"])

    async def test_a_refused_copy_does_not_carry_over_to_the_next_send(
        self, db_session
    ):
        # A scheduled task sends every alert through one EmailService, some as
        # a batch (two addresses) and some as a single message.
        org = await _org(db_session)
        first, second, officer = [
            await _member(db_session, org, n) for n in ("first", "second", "officer")
        ]
        service = EmailService(org)
        no_user = (550, b"no such user")
        server = MagicMock()
        server.sendmail.side_effect = [
            {officer.email: no_user},
            {officer.email: no_user},
            {},
            {second.email: no_user},
        ]

        with (
            patch.object(service, "_smtp_connect", return_value=server),
            patch.object(EmailService, "can_send", new=True),
        ):

            async def _alert(to, subject):
                return await service.send_email(
                    to_emails=to,
                    subject=subject,
                    html_body="<p>x</p>",
                    cc_emails=[officer.email],
                    db=db_session,
                )

            await _alert([first.email, "home@example.com"], "Alert one")
            await _alert([second.email], "Alert two")
            outcome = await _alert([second.email], "Alert three")

        rows, _, _ = await NotificationsService(db_session).get_logs(
            org.id, recipient_id=officer.id
        )
        assert {r.subject: r.delivered for r in rows} == {
            "Alert one": False,
            "Alert two": True,
            "Alert three": True,
        }
        # The copy was taken and the addressee was not: that is not a sent email.
        assert outcome == (0, 1)


class TestTheEmailBelongsToThePersonItWasSentTo:
    async def test_taking_over_an_address_does_not_show_its_earlier_email(
        self, db_session
    ):
        # A member can edit their own email address, so matching on the
        # address when the log is read would let them read an applicant's or a
        # former member's subject lines by typing that address in.
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        await _emailed(db_session, org, [me.email], "Mine, old address")
        await _emailed(db_session, org, ["applicant@example.com"], "Your application")

        me.email = "applicant@example.com"
        await db_session.flush()

        assert await _subjects(db_session, org, me) == ["Mine, old address"]

    async def test_an_applicants_email_is_not_shown_to_a_member_using_the_address(
        self, db_session
    ):
        # Nothing verifies an address a member types into their own profile.
        org = await _org(db_session)
        me = await _member(db_session, org, "me")

        async def _application(status, day, member=None):
            db_session.add(
                ProspectiveMember(
                    organization_id=org.id,
                    first_name="Ada",
                    last_name="Applicant",
                    email=me.email,
                    status=status,
                    transferred_user_id=member.id if member else None,
                    created_at=BASE + timedelta(days=day),
                )
            )
            await db_session.flush()

        await _application(ProspectStatus.WITHDRAWN, 0)
        await _emailed(db_session, org, [me.email], "Your application")
        assert await _subjects(db_session, org, me) == []

        # A second application becomes the member's own account, so their email
        # is theirs with the withdrawn one still on file.
        await _application(ProspectStatus.TRANSFERRED, 1, me)
        await _emailed(db_session, org, [me.email], "Welcome aboard")
        assert await _subjects(db_session, org, me) == ["Welcome aboard"]

        # Somebody else then applies from the address, and the member, who had
        # moved off it, enters it again.
        await _application(ProspectStatus.ACTIVE, 2)
        await _emailed(db_session, org, [me.email], "Your interview")
        assert await _subjects(db_session, org, me) == ["Welcome aboard"]

    async def test_another_department_s_member_is_not_matched(self, db_session):
        org = await _org(db_session)
        other_org = await _org(db_session)
        outsider = await _member(db_session, other_org, "outsider")
        await _emailed(db_session, org, [outsider.email], "Mutual aid")

        assert await _subjects(db_session, other_org, outsider) == []
        assert await _subjects(db_session, org, outsider) == []

    async def test_the_department_view_does_not_gain_the_email_history(
        self, db_session
    ):
        # Reading everyone's email history is a settings permission, and the
        # organization scope is gated on notifications.manage.
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        await _emailed(db_session, org, [me.email], "Private to me")

        _, total, _ = await NotificationsService(db_session).get_logs(org.id)

        assert total == 0


class TestPagingAcrossBothTables:
    async def test_every_row_appears_once_in_order(self, db_session):
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        for n in range(4):
            # Pairs share a second, so a page boundary falls inside a tie.
            sent_at = BASE - timedelta(minutes=n)
            await _notice(db_session, org, me, f"bell-{n}", sent_at=sent_at)
            db_session.add(
                MessageHistory(
                    organization_id=org.id,
                    to_email=me.email,
                    recipient_user_ids=[me.id],
                    subject=f"mail-{n}",
                    status=MessageHistoryStatus.SENT,
                    sent_at=sent_at,
                )
            )
        await db_session.flush()
        service = NotificationsService(db_session)

        seen: list = []
        cursor = None
        while True:
            page, total, cursor = await service.get_logs(
                org.id, recipient_id=me.id, limit=3, cursor=cursor
            )
            assert total == 8
            seen.extend(row.subject for row in page)
            if cursor is None:
                break

        assert len(seen) == 8
        assert [s.split("-")[1] for s in seen] == list("00112233")
        assert set(seen) == {f"{k}-{n}" for k in ("bell", "mail") for n in range(4)}

        offset, _, _ = await service.get_logs(
            org.id, recipient_id=me.id, limit=3, skip=3
        )
        assert [row.subject for row in offset] == seen[3:6]


class TestTheCountsReadTheSameHistory:
    async def test_the_monthly_total_counts_each_email_once(self, db_session):
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        you = await _member(db_session, org, "you")
        await _emailed(db_session, org, [me.email, you.email], "To both")
        await _emailed(db_session, org, [me.email], "Bounced", results=[False])
        # The reminder's own row for the first email, and one bell entry.
        await _notice(db_session, org, me, "To both", channel="email")
        await _notice(db_session, org, me, "Bell entry")

        summary = await NotificationsService(db_session).get_summary(org.id)

        assert summary["emails_sent_this_month"] == 2
        assert summary["notifications_sent_this_month"] == 1

    async def test_the_setup_checklist_sees_a_delivered_email(self, db_session):
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        await _emailed(db_session, org, [me.email], "Bounced", results=[False])

        async def _count() -> int:
            response = await get_setup_checklist(db_session, me)
            return next(i.count for i in response.items if i.key == "email")

        assert await _count() == 0
        await _emailed(db_session, org, [me.email], "Welcome")
        assert await _count() == 1

    async def test_clearing_old_history_does_not_reopen_the_setup_step(
        self, db_session
    ):
        # History is kept 90 days by default; the reminder's own row outlives it.
        org = await _org(db_session)
        me = await _member(db_session, org, "me")
        await _notice(db_session, org, me, "Overdue equipment", channel="email")

        response = await get_setup_checklist(db_session, me)

        assert next(i.count for i in response.items if i.key == "email") == 1
