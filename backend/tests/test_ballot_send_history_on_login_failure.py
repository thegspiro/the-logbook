"""A ballot send the mail server refuses outright still reaches the history.

``send_batch`` raises when the connection or the login fails (a wrong mail
password), before any ballot goes out. The send keeps raising, and every
caller rolls its session back on that exception, so the failed rows are saved
before the exception leaves ``send_ballot_emails``. Without that the Message
History showed nothing for a ballot round that reached nobody.
"""

import smtplib
import uuid
from unittest.mock import AsyncMock, PropertyMock, patch

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.email_template import MessageHistory, MessageHistoryStatus
from app.services.election_service import ElectionService
from tests.test_election_voting_flow import TestElectionSetup


@pytest.mark.integration
class TestBallotLoginFailureHistory(TestElectionSetup):
    async def test_a_refused_login_is_recorded_as_failed_ballots(
        self, db_session: AsyncSession, setup_election
    ):
        data = setup_election
        refused_login = smtplib.SMTPAuthenticationError(535, b"5.7.8 Bad credentials")

        with (
            patch(
                "app.services.email_service.EmailService.send_batch",
                new=AsyncMock(side_effect=refused_login),
            ),
            patch(
                "app.services.email_service.EmailService.can_send",
                new_callable=PropertyMock,
                return_value=True,
            ),
        ):
            with pytest.raises(smtplib.SMTPAuthenticationError):
                await ElectionService(db_session).send_ballot_emails(
                    uuid.UUID(data["election_id"]),
                    data["org_id"],
                    base_ballot_url="https://example.test/ballot",
                )

        # What the ballot job and the endpoint do with the exception.
        await db_session.rollback()

        rows = (
            (
                await db_session.execute(
                    select(MessageHistory).where(
                        MessageHistory.organization_id == data["org_id"],
                        MessageHistory.template_type == "ballot_notification",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert rows, "the refused ballot round left no history"
        assert {r.status for r in rows} == {MessageHistoryStatus.FAILED}
        assert all(r.error_message for r in rows)
