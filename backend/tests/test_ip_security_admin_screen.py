"""What the IP Security screen shows matches what is stored and enforced.

Found following each control on the screen to the database (application review,
2026-12):

- "Blocked Attempts" beside a country was always 0: nothing ever wrote the
  column it read.
- The status filter compared the stored status while the badge showed the
  status as it stands now, so "Approved" listed rows badged Expired.
- Approving, rejecting or revoking answered without the member's name, and the
  screen put that answer in the row, so the name disappeared.
- Two rows written in the same second had no order between them, so a row could
  be on two pages and another on none.
- Asking for an exception for a private address failed with a server error.
- "UK" could be blocked, which matches no address: the code is GB.
- Refusals quoted the program's name for a status.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import ValidationError
from starlette.requests import Request

from app.api.v1.endpoints import ip_security as ep
from app.core.geoip import GeoIPService
from app.models.ip_security import (
    BlockedAccessAttempt,
    CountryBlockRule,
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionType,
)
from app.models.user import Organization, User
from app.schemas.ip_security import (
    CountryBlockRuleCreate,
    IPExceptionApprove,
    IPExceptionReject,
    IPExceptionRevoke,
)
from app.services import ip_security_service as service_module
from app.services.ip_security_service import ip_security_service

_SAME_SECOND = datetime(2026, 11, 3, 12, 0, 0, tzinfo=timezone.utc)


@pytest.fixture
async def members(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Address Department",
        slug=f"address-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    people = []
    for first in ("Avery", "Blake"):
        tag = uuid.uuid4().hex[:8]
        user = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"{first.lower()}-{tag}",
            email=f"{tag}@example.org",
            first_name=first,
            last_name="Stone",
        )
        db_session.add(user)
        people.append(user)
    await db_session.flush()
    return people


async def _exception(db, member, status, *, ends_in_days=5, **fields) -> IPException:
    row = IPException(
        id=str(uuid.uuid4()),
        ip_address=fields.pop("ip_address", "203.0.113.50"),
        exception_type=IPExceptionType.ALLOWLIST,
        reason="Travelling",
        user_id=member.id,
        organization_id=member.organization_id,
        requested_duration_days=7,
        valid_from=datetime.now(timezone.utc) - timedelta(days=30),
        valid_until=datetime.now(timezone.utc) + timedelta(days=ends_in_days),
        approval_status=status,
        requested_by=member.id,
        **fields,
    )
    db.add(row)
    await db.flush()
    return row


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/",
            "headers": [],
            "client": ("203.0.113.7", 1234),
        }
    )


async def _listed(db, admin, status=None, limit=50, offset=0):
    return await ep.get_all_exceptions(
        status=status, limit=limit, offset=offset, db=db, current_user=admin
    )


@pytest.mark.integration
class TestTheExceptionsList:
    async def test_the_filter_agrees_with_the_badge(self, db_session, members):
        member, admin = members
        approved = IPExceptionApprovalStatus.APPROVED
        live = await _exception(db_session, member, approved)
        lapsed = await _exception(db_session, member, approved, ends_in_days=-1)
        swept = await _exception(
            db_session, member, IPExceptionApprovalStatus.EXPIRED, ends_in_days=-9
        )

        for status, expected in (
            ("approved", {live.id}),
            ("expired", {lapsed.id, swept.id}),
        ):
            page = await _listed(db_session, admin, IPExceptionApprovalStatus(status))
            assert {i.id for i in page.items} == expected
            assert {i.effective_status for i in page.items} == {status}
            assert page.total == len(expected)

    async def test_rows_of_one_second_are_each_on_one_page(self, db_session, members):
        member, admin = members
        made = {
            (
                await _exception(
                    db_session,
                    member,
                    IPExceptionApprovalStatus.PENDING,
                    created_at=_SAME_SECOND,
                    requested_at=_SAME_SECOND,
                )
            ).id
            for _ in range(5)
        }
        newest_first = [
            (await _listed(db_session, admin, limit=1, offset=n)).items[0].id
            for n in range(5)
        ]
        assert newest_first == sorted(made, reverse=True)

        waiting = await ep.get_pending_exceptions(
            limit=50, offset=0, db=db_session, current_user=admin
        )
        assert [w.id for w in waiting] == sorted(made)

    @pytest.mark.parametrize("decision", ["approve", "reject", "revoke"])
    async def test_a_decision_answers_with_the_members_name(
        self, db_session, members, decision
    ):
        member, admin = members
        row = await _exception(
            db_session,
            member,
            (
                IPExceptionApprovalStatus.APPROVED
                if decision == "revoke"
                else IPExceptionApprovalStatus.PENDING
            ),
        )
        handler, body = {
            "approve": (ep.approve_exception, IPExceptionApprove()),
            "reject": (ep.reject_exception, IPExceptionReject(rejection_reason="No")),
            "revoke": (ep.revoke_exception, IPExceptionRevoke(revoke_reason="Left")),
        }[decision]
        with patch.object(ep, "log_audit_event", new=AsyncMock()):
            answer = await handler(
                exception_id=row.id,
                data=body,
                request=_request(),
                db=db_session,
                current_user=admin,
            )
        assert answer.user_name == "Avery Stone"

    async def test_a_refusal_names_the_status_as_the_screen_does(
        self, db_session, members
    ):
        member, admin = members
        row = await _exception(db_session, member, IPExceptionApprovalStatus.REVOKED)
        who = {"admin_id": admin.id, "organization_id": admin.organization_id}
        for attempt in (
            ip_security_service.approve_exception(db_session, row.id, **who),
            ip_security_service.reject_exception(
                db_session, row.id, rejection_reason="No", **who
            ),
            ip_security_service.revoke_exception(
                db_session, row.id, revoke_reason="Left", **who
            ),
        ):
            with pytest.raises(ValueError, match="revoked") as refusal:
                await attempt
            assert "IPExceptionApprovalStatus" not in str(refusal.value)

    async def test_a_private_address_is_refused_with_the_reason(
        self, db_session, members
    ):
        member, _admin = members
        with patch.object(
            service_module, "get_geoip_service", return_value=GeoIPService(None)
        ):
            with pytest.raises(ValueError, match="private"):
                await ip_security_service.request_ip_exception(
                    db_session,
                    user_id=member.id,
                    organization_id=member.organization_id,
                    ip_address="192.168.1.20",
                    reason="Station network",
                    requested_duration_days=7,
                    use_case="remote_work",
                )


@pytest.mark.integration
class TestBlockedAttemptsAndCountries:
    async def test_a_countrys_blocked_attempts_are_counted(self, db_session, members):
        _member, admin = members
        for code in ("KP", "IR"):
            db_session.add(
                CountryBlockRule(
                    country_code=code,
                    is_blocked=True,
                    reason="Policy",
                    created_by=admin.id,
                )
            )
        for minute in (1, 9, 4):
            db_session.add(
                BlockedAccessAttempt(
                    ip_address="198.51.100.4",
                    country_code="KP",
                    block_reason="blocked_country",
                    blocked_at=_SAME_SECOND + timedelta(minutes=minute),
                )
            )
        await db_session.flush()

        rules = {
            r.country_code: r
            for r in await ep.get_blocked_countries(db=db_session, current_user=admin)
        }

        assert rules["KP"].blocked_attempts_count == 3
        latest = rules["KP"].last_blocked_at
        assert latest is not None
        assert latest.replace(tzinfo=timezone.utc) == _SAME_SECOND + timedelta(
            minutes=9
        )
        assert rules["IR"].blocked_attempts_count == 0

    async def test_attempts_of_one_second_are_each_on_one_page(
        self, db_session, members
    ):
        _member, admin = members
        made = [str(uuid.uuid4()) for _ in range(5)]
        for row_id in made:
            db_session.add(
                BlockedAccessAttempt(
                    id=row_id,
                    ip_address="198.51.100.4",
                    country_code="KP",
                    block_reason="blocked_country",
                    blocked_at=_SAME_SECOND,
                )
            )
        await db_session.flush()

        paged = []
        for offset in range(5):
            page = await ep.get_blocked_attempts(
                limit=1,
                offset=offset,
                country_code="KP",
                db=db_session,
                current_user=admin,
            )
            paged.append(page.items[0].id)

        assert paged == sorted(made, reverse=True)

    @pytest.mark.parametrize("allowed", [True, False])
    async def test_the_screen_is_told_whether_the_list_can_be_changed(
        self, members, allowed
    ):
        with patch.object(ep.settings, "GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT", allowed):
            answer = await ep.get_country_rule_management(current_user=members[1])
        assert answer.enabled is allowed


@pytest.mark.unit
class TestTheCountryCode:
    @pytest.mark.parametrize("code", ["GB", "kp", "XK"])
    def test_a_country_is_accepted_and_stored_in_capitals(self, code):
        rule = CountryBlockRuleCreate(country_code=code, reason="Policy")
        assert rule.country_code == code.upper()

    @pytest.mark.parametrize("code", ["UK", "ZZ", "1!", "  "])
    def test_a_code_no_address_can_match_is_refused(self, code):
        with pytest.raises(ValidationError):
            CountryBlockRuleCreate(country_code=code, reason="Policy")

    def test_the_code_people_expect_for_the_united_kingdom_is_explained(self):
        with pytest.raises(ValidationError, match="GB"):
            CountryBlockRuleCreate(country_code="UK", reason="Policy")
