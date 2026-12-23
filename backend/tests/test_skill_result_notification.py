"""
Tests for the candidate notification sent when a skills-test result lands.

The notification is gated on the same resolver the read endpoints use, not on
the officer's action, because the two diverge: validating under the
``on_release`` mode makes a result count without making it readable, and
releasing one that is still awaiting validation reveals nothing. A notification
pointing at a result the member cannot open is both useless and a disclosure —
"your evaluation is ready" tells them one exists even when the policy says they
may not know how it went.

The notification write itself is stubbed; what is under test is which of these
transitions produce one at all, and what the message says.
"""

from types import SimpleNamespace

import pytest

from app.models.skills_testing import ResultDisclosure, ResultRelease, SkillTestStatus
from app.services import skills_testing_service
from app.services.skills_testing_service import (
    candidate_result_view,
    notify_candidate_result_available,
    notify_candidate_result_voided,
)

CANDIDATE = "user-candidate"
EXAMINER = "user-examiner"
ORG = "org-1"


def _test(**overrides):
    base = {
        "id": "test-1",
        "candidate_id": CANDIDATE,
        "examiner_id": EXAMINER,
        "is_practice": False,
        "status": SkillTestStatus.COMPLETED.value,
        "result": "pass",
        "overall_score": 86.4,
        "validated_at": "2026-08-08T12:00:00Z",
        "released_at": None,
        "voided_at": None,
        "void_reason": None,
        "result_disclosure": None,
        "result_release": None,
        "result_viewer_positions": None,
    }
    base.update(overrides)
    return SimpleNamespace(**base)


def _template(**overrides):
    base = {
        "name": "Power Lift and Cot",
        "result_disclosure": None,
        "result_release": None,
        "result_viewer_positions": None,
    }
    base.update(overrides)
    return SimpleNamespace(**base)


@pytest.fixture
def sent(monkeypatch):
    """Capture notification writes instead of hitting the database."""
    captured: list[dict] = []

    async def _capture(db, **kwargs):
        captured.append(kwargs)
        return True

    monkeypatch.setattr(skills_testing_service, "_log_candidate_notification", _capture)
    return captured


class TestResultAvailable:
    async def test_validated_result_notifies_candidate(self, sent):
        assert await notify_candidate_result_available(
            None,
            test=_test(),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert len(sent) == 1
        assert sent[0]["candidate_id"] == CANDIDATE
        assert "Power Lift and Cot" in sent[0]["subject"]
        assert "Passed (86.4%)" in sent[0]["message"]
        assert sent[0]["test_id"] == "test-1"

    async def test_pending_validation_stays_silent(self, sent):
        """A member-run submission nobody has accepted yet is not a result."""
        assert not await notify_candidate_result_available(
            None,
            test=_test(validated_at=None),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_unreleased_result_stays_silent(self, sent):
        """Under on_release, validation makes the result count but not visible —
        the notification waits for the release that actually shows it."""
        assert not await notify_candidate_result_available(
            None,
            test=_test(),
            template=_template(result_release=ResultRelease.ON_RELEASE.value),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_release_notifies(self, sent):
        assert await notify_candidate_result_available(
            None,
            test=_test(released_at="2026-08-08T13:00:00Z"),
            template=_template(result_release=ResultRelease.ON_RELEASE.value),
            org_config=None,
            organization_id=ORG,
        )
        assert len(sent) == 1

    async def test_withheld_results_never_notify(self, sent):
        """Disclosure "none" means the test does not appear in their history at
        all; a notification would announce the evaluation the setting hides."""
        assert not await notify_candidate_result_available(
            None,
            test=_test(),
            template=_template(result_disclosure=ResultDisclosure.NONE.value),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_practice_attempts_never_notify(self, sent):
        assert not await notify_candidate_result_available(
            None,
            test=_test(is_practice=True),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_scores_tier_does_not_promise_notes(self, sent):
        """At the scores tier every note is stripped before the member sees the
        scorecard, so the message must not send them looking for one."""
        await notify_candidate_result_available(
            None,
            test=_test(),
            template=_template(result_disclosure=ResultDisclosure.SCORES.value),
            org_config=None,
            organization_id=ORG,
        )
        message = sent[0]["message"]
        assert "examiner notes are not" in message.lower()

    async def test_full_tier_mentions_notes(self, sent):
        await notify_candidate_result_available(
            None,
            test=_test(),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert "examiner's notes" in sent[0]["message"]

    async def test_org_default_governs_when_template_is_silent(self, sent):
        assert not await notify_candidate_result_available(
            None,
            test=_test(),
            template=_template(),
            org_config=SimpleNamespace(
                skills_result_disclosure=None,
                skills_result_release=ResultRelease.ON_RELEASE.value,
            ),
            organization_id=ORG,
        )
        assert sent == []

    async def test_failing_result_reads_as_failed(self, sent):
        await notify_candidate_result_available(
            None,
            test=_test(result="fail", overall_score=71.0),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert "Failed (71%)" in sent[0]["message"]


class TestResultVoided:
    async def test_void_notifies_with_reason(self, sent):
        assert await notify_candidate_result_voided(
            None,
            test=_test(
                status=SkillTestStatus.VOIDED.value,
                void_reason="Scored against the wrong candidate",
            ),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert "withdrawn" in sent[0]["subject"]
        assert "Scored against the wrong candidate" in sent[0]["message"]

    async def test_void_of_withheld_result_stays_silent(self, sent):
        """Telling a member their result was voided discloses, by implication,
        the evaluation the disclosure setting withheld."""
        assert not await notify_candidate_result_voided(
            None,
            test=_test(status=SkillTestStatus.VOIDED.value),
            template=_template(result_disclosure=ResultDisclosure.NONE.value),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_void_of_unreleased_result_stays_silent(self, sent):
        assert not await notify_candidate_result_voided(
            None,
            test=_test(status=SkillTestStatus.VOIDED.value),
            template=_template(result_release=ResultRelease.ON_RELEASE.value),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_void_before_validation_says_so_without_the_reason(self, sent):
        """SKT17-1, owner decision 2026-12-15: the candidate is told. The
        officer's reason can state the outcome nobody accepted."""
        assert await notify_candidate_result_voided(
            None,
            test=_test(
                status=SkillTestStatus.VOIDED.value,
                validated_at=None,
                void_reason="Failed step 4, evaluator was not qualified",
            ),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert sent[0]["subject"].startswith("Skills test voided")
        assert "voided before a training officer accepted it" in sent[0]["message"]
        assert "step 4" not in sent[0]["message"]

    @pytest.mark.parametrize(
        "policy",
        [
            {"result_disclosure": ResultDisclosure.NONE.value},
            {"result_release": ResultRelease.ON_RELEASE.value},
        ],
    )
    async def test_void_before_validation_of_a_hidden_test_stays_silent(
        self, sent, policy
    ):
        assert not await notify_candidate_result_voided(
            None,
            test=_test(status=SkillTestStatus.VOIDED.value, validated_at=None),
            template=_template(**policy),
            org_config=None,
            organization_id=ORG,
        )
        assert sent == []

    async def test_void_without_reason_omits_the_clause(self, sent):
        await notify_candidate_result_voided(
            None,
            test=_test(status=SkillTestStatus.VOIDED.value, void_reason="   "),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        assert "Reason:" not in sent[0]["message"]


class TestCandidateResultView:
    """The helper the officer UI uses to say what the member will end up seeing."""

    def test_reports_the_tier_the_candidate_gets_not_the_officers(self):
        assert (
            candidate_result_view(
                _test(),
                _template(result_disclosure=ResultDisclosure.SCORES.value),
                None,
            )
            == ResultDisclosure.SCORES.value
        )

    def test_reports_pending_before_validation(self):
        assert candidate_result_view(_test(validated_at=None), _template(), None) == (
            skills_testing_service.RESULT_VIEW_PENDING
        )

    def test_reports_none_while_unreleased(self):
        assert (
            candidate_result_view(
                _test(),
                _template(result_release=ResultRelease.ON_RELEASE.value),
                None,
            )
            == ResultDisclosure.NONE.value
        )


class TestPushText:
    """The push shows on a lock screen, sometimes of a shared station device,
    so it says nothing about the outcome (NOTIF2-22)."""

    @pytest.fixture
    def pushed(self, monkeypatch):
        from app.services.notifications_service import NotificationsService

        calls: list[dict] = []

        async def _log(_self, organization_id, log_data, *, push_text=None):
            calls.append({"log": log_data, "push": push_text})
            return SimpleNamespace(), None

        monkeypatch.setattr(NotificationsService, "log_notification", _log)
        return calls

    async def test_a_result_is_generic_on_the_device_and_full_in_the_app(self, pushed):
        await notify_candidate_result_available(
            None,
            test=_test(result="fail", overall_score=62.0),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        (sent,) = pushed
        assert sent["push"] == ("Skills test", "A skills test result is ready")
        assert "62%" in sent["log"]["message"]

    async def test_a_void_reason_stays_in_the_app(self, pushed):
        await notify_candidate_result_voided(
            None,
            test=_test(status="voided", void_reason="Wrong manikin"),
            template=_template(),
            org_config=None,
            organization_id=ORG,
        )
        (sent,) = pushed
        assert sent["push"] == ("Skills test", "A skills test result was updated")
        assert "Wrong manikin" in sent["log"]["message"]

    @pytest.mark.parametrize(
        ("push_text", "shown"),
        [(("Skills test", "Ready"), ("Skills test", "Ready")), (None, ("S", "M"))],
    )
    async def test_the_push_uses_the_given_text(self, monkeypatch, push_text, shown):
        from app.models.notification import NotificationChannel
        from app.services import push_dispatch
        from app.services.notifications_service import NotificationsService
        from app.services.push_service import PushService

        queued: list[dict] = []
        monkeypatch.setattr(PushService, "is_configured", staticmethod(lambda: True))
        monkeypatch.setattr(
            push_dispatch, "schedule_push", lambda **kwargs: queued.append(kwargs)
        )
        log = SimpleNamespace(
            id="n1",
            channel=NotificationChannel.IN_APP,
            recipient_id="u1",
            subject="S",
            message="M",
            action_url=None,
            category=None,
        )

        await NotificationsService(None)._maybe_push(ORG, log, push_text)

        assert [(push["title"], push["body"]) for push in queued] == [shown]
