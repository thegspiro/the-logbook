"""A copied person gets one copy of a message, however many people it is to.

Every recipient gets their own message, so an address put on all of them
received the same email once per recipient.
"""

import email as email_parser
from email import policy
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

import pytest

from app.services.email_service import EmailService

pytestmark = pytest.mark.unit

TO = ["one@dept.example", "two@dept.example", "three@dept.example"]
CC = ["chief@dept.example"]
BCC = ["records@dept.example"]


def _smtp_service() -> EmailService:
    service = EmailService(None)
    service._smtp_config = {
        **service._smtp_config,
        "host": "smtp.dept.example",
        "port": 587,
        "from_email": "logbook@dept.example",
        "from_name": "Logbook",
    }
    return service


async def _send(service: EmailService) -> Tuple[int, int]:
    with patch("app.services.email_service.settings.EMAIL_ENABLED", True):
        return await service.send_email(
            to_emails=TO,
            subject="Report",
            html_body="<p>Report</p>",
            cc_emails=CC,
            bcc_emails=BCC,
        )


async def test_an_smtp_batch_copies_each_person_once() -> None:
    batches: List[List[Tuple[List[str], str]]] = []

    def transport(
        _self: EmailService, batch: List[Tuple[List[str], str]]
    ) -> List[bool]:
        batches.append(batch)
        return [True] * len(batch)

    with patch.object(EmailService, "_smtp_send_batch", transport):
        assert await _send(_smtp_service()) == (3, 0)

    envelopes = [recipients for recipients, _ in batches[0]]
    assert envelopes == [[TO[0], *CC, *BCC], [TO[1]], [TO[2]]]
    # Everybody still sees who was copied, so a reply to all includes them.
    headers = [
        email_parser.message_from_string(m, policy=policy.default)["Cc"]
        for _, m in batches[0]
    ]
    assert headers == [CC[0]] * 3


async def test_a_gmail_api_batch_copies_each_person_once() -> None:
    service = _smtp_service()
    service._gmail_api_config = {"key": {}, "from_email": "logbook@dept.example"}
    batches: List[List[Tuple[List[str], str]]] = []

    async def transport(
        _self: EmailService, batch: List[Tuple[List[str], str]]
    ) -> List[bool]:
        batches.append(batch)
        return [True] * len(batch)

    with patch.object(EmailService, "_gmail_api_send", transport):
        assert await _send(service) == (3, 0)

    assert [r for r, _ in batches[0]] == [[TO[0], *CC, *BCC], [TO[1]], [TO[2]]]
    # Gmail delivers to whoever the headers name, so only one may name them.
    headers = [
        email_parser.message_from_string(m, policy=policy.default)["Cc"]
        for _, m in batches[0]
    ]
    assert headers == [CC[0], None, None]


class _Cloudflare:
    """Stands in for the HTTP post; refuses the addresses it is given."""

    def __init__(self, refused: Optional[List[str]] = None) -> None:
        self.refused = refused or []
        self.copied: Dict[str, Tuple[Any, Any]] = {}

    async def __call__(
        self,
        client: Any,
        url: str,
        headers: Dict[str, str],
        to_email: str,
        payload: Dict[str, Any],
        *_args: Any,
        **_kwargs: Any,
    ) -> bool:
        self.copied[to_email] = (payload.get("cc"), payload.get("bcc"))
        return to_email not in self.refused


async def _cloudflare(post: _Cloudflare) -> List[bool]:
    service = EmailService(None)
    with (
        patch.object(
            service, "_cloudflare_endpoint", return_value=("https://x.example", {}, {})
        ),
        patch.object(service, "_cloudflare_post", post),
    ):
        return await service._cloudflare_send(
            to_emails=TO,
            subject="Report",
            html_body="<p>Report</p>",
            cc_emails=CC,
            bcc_emails=BCC,
        )


async def test_cloudflare_copies_each_person_once() -> None:
    post = _Cloudflare()
    assert await _cloudflare(post) == [True, True, True]
    assert post.copied == {
        TO[0]: (CC, BCC),
        TO[1]: (None, None),
        TO[2]: (None, None),
    }


async def test_cloudflare_copies_ride_on_the_first_message_accepted() -> None:
    """A refused request delivers nothing, so its copies are still owed."""
    post = _Cloudflare(refused=[TO[0]])
    assert await _cloudflare(post) == [False, True, True]
    assert post.copied == {
        TO[0]: (CC, BCC),
        TO[1]: (CC, BCC),
        TO[2]: (None, None),
    }
