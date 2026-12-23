"""Every email the application sends is written to message history.

The Message History screen is the department's record of what went out.
``EmailService.send_email`` writes it only when the caller hands it a
database session, and ``send_batch`` did not write it at all, so a sender that
left ``db=`` off mailed people with no trace on that screen. Twenty-four did,
the daily low-stock alert among them, and the election ballots went through
``send_batch``. A department reported the low-stock alert arriving every
morning and never appearing in the history.

The sweep below holds every call site to passing ``db=``. The few that leave
it off on purpose are listed in ``ALLOWED`` with the reason.
"""

import ast
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.models.email_template import MessageHistoryStatus
from app.services.email_service import EmailService, _history_subject

pytestmark = pytest.mark.unit

APP = Path(__file__).resolve().parents[1] / "app"

#: (path under app/, enclosing function) -> why the send passes no db=.
ALLOWED = {
    # The history row keeps the subject unencrypted, and these subjects can
    # name the member's medical screening.
    (
        "services/screening_reminder_service.py",
        "process_reminders",
    ): "PHI in the subject",
    (
        "services/screening_appointment_reminder_service.py",
        "_send_pass",
    ): "PHI in the subject",
    # The digest's default subject names nobody, but a department may reword
    # it with any of the template's variables, the list of members who are not
    # medically cleared among them.
    (
        "services/medical_clearance_digest_service.py",
        "send_digest",
    ): "PHI in the subject",
    (
        "services/screening_schedule_notice_service.py",
        "_send_with_invite",
    ): "PHI in the subject",
    # Sends with no session open, so slow mail cannot hold a pooled
    # connection, and records the results with record_history afterwards.
    (
        "api/v1/endpoints/member_status.py",
        "_send_property_return_email",
    ): "recorded by record_history after the send",
}

SENDS = {"send_email"}


def _unrecorded_sends():
    """``(path, function, line)`` of every send call that passes no ``db=``."""
    found = []
    for path in sorted(APP.rglob("*.py")):
        source = path.read_text(encoding="utf-8")
        # A file that names no send has none to find, and parsing every file
        # came close to the time one test is allowed on GitHub.
        if not any(name in source for name in SENDS):
            continue
        tree = ast.parse(source)
        functions = [
            node
            for node in ast.walk(tree)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        ]
        for node in ast.walk(tree):
            if not (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr in SENDS
            ):
                continue
            keywords = {kw.arg for kw in node.keywords}
            # ``**kwargs`` forwards whatever the caller passed.
            if "db" in keywords or None in keywords:
                continue
            enclosing = max(
                (
                    f
                    for f in functions
                    if f.lineno <= node.lineno <= (f.end_lineno or f.lineno)
                ),
                key=lambda f: f.lineno,
                default=None,
            )
            # A method that *is* send_email/send_batch delegating internally
            # is the service itself, not a sender.
            if enclosing is not None and enclosing.name in SENDS:
                continue
            found.append(
                (
                    path.relative_to(APP).as_posix(),
                    enclosing.name if enclosing else "<module>",
                    node.lineno,
                )
            )
    return found


def test_every_send_is_recorded_in_message_history():
    missing = [
        f"app/{path}:{line} ({function})"
        for path, function, line in _unrecorded_sends()
        if (path, function) not in ALLOWED
    ]
    assert not missing, (
        "These sends pass no db=, so the email never reaches Message History. "
        "Pass the caller's session (and commit it after the send), or add the "
        "site to ALLOWED with the reason it must not be recorded:\n  "
        + "\n  ".join(missing)
    )


def test_every_batch_send_is_recorded():
    """``send_batch`` takes no session; its caller records the results."""
    missing = []
    for path in sorted(APP.rglob("*.py")):
        if path.name == "email_service.py":
            continue
        source = path.read_text(encoding="utf-8")
        if "send_batch" not in source:
            continue
        tree = ast.parse(source)
        for fn in ast.walk(tree):
            if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            called = {
                node.func.attr
                for node in ast.walk(fn)
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
            }
            if "send_batch" in called and "record_batch_history" not in called:
                missing.append(f"app/{path.relative_to(APP).as_posix()} ({fn.name})")
    assert not missing, (
        "These call send_batch without record_batch_history, so the batch "
        "never reaches Message History:\n  " + "\n  ".join(missing)
    )


def test_allowed_sites_still_exist():
    """An entry whose send has gone, or now passes db=, is stale."""
    present = {(path, function) for path, function, _ in _unrecorded_sends()}
    stale = sorted(set(ALLOWED) - present)
    assert not stale, f"Remove these from ALLOWED: {stale}"


class _FakeSession:
    """Collects the rows ``_log_message_history`` adds."""

    def __init__(self):
        self.added = []

    def begin_nested(self):
        session = self

        class _Nested:
            async def __aenter__(self):
                return session

            async def __aexit__(self, *exc):
                return False

        return _Nested()

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        return None


def _service(org_id="org-1"):
    org = SimpleNamespace(id=org_id, name="Dept", settings={}) if org_id else None
    with patch.object(EmailService, "_get_smtp_config", return_value={}), patch.object(
        EmailService, "_get_cloudflare_config", return_value=None
    ), patch.object(EmailService, "_get_gmail_api_config", return_value=None):
        return EmailService(organization=org)


def _built(service, to, subject, cc=None):
    with patch.object(
        EmailService, "_with_appearance", side_effect=lambda html: html
    ), patch.object(EmailService, "default_reply_to", return_value=None):
        service._smtp_config = {"from_name": "Dept", "from_email": "noreply@x.test"}
        return service.build_batch_message(
            to_email=to, subject=subject, html_body="<p>x</p>", cc_emails=cc
        )


class TestBatchHistory:
    async def test_batch_writes_sent_and_failed_rows_per_subject(self):
        service = _service()
        db = _FakeSession()
        messages = [
            _built(service, "a@x.test", "Your ballot"),
            _built(service, "b@x.test", "Your ballot"),
            _built(service, "c@x.test", "Ballot reminder"),
        ]
        with patch.object(EmailService, "can_send", new=True):
            await service.record_batch_history(
                db,
                messages,
                [True, False, True],
                template_type="ballot_notification",
            )

        rows = {(r.subject, r.status): r for r in db.added}
        assert set(rows) == {
            ("Your ballot", MessageHistoryStatus.SENT),
            ("Your ballot", MessageHistoryStatus.FAILED),
            ("Ballot reminder", MessageHistoryStatus.SENT),
        }
        assert rows[("Your ballot", MessageHistoryStatus.SENT)].to_email == "a@x.test"
        assert rows[("Your ballot", MessageHistoryStatus.FAILED)].to_email == "b@x.test"
        assert all(r.organization_id == "org-1" for r in db.added)
        assert all(r.template_type == "ballot_notification" for r in db.added)

    async def test_raw_mime_pairs_are_recorded_from_their_headers(self):
        service = _service()
        db = _FakeSession()
        built = _built(service, "a@x.test", "Résumé reçu", cc=["sec@x.test"])
        pair = (built.recipients + ["hidden@x.test"], built.mime)
        with patch.object(EmailService, "can_send", new=True):
            await service.record_batch_history(db, [pair], [True])

        (row,) = db.added
        assert row.subject == "Résumé reçu"
        assert row.to_email == "a@x.test"
        assert row.cc_emails == ["sec@x.test"]
        assert row.bcc_emails == ["hidden@x.test"]

    async def test_nothing_is_recorded_while_email_is_disabled(self):
        service = _service()
        db = _FakeSession()
        with patch.object(EmailService, "can_send", new=False):
            await service.record_batch_history(
                db, [_built(service, "a@x.test", "S")], [False]
            )
        assert db.added == []


class TestHistoryOrganization:
    def test_an_org_less_send_is_filed_under_the_named_department(self):
        row = _service(org_id=None)._history_row(
            ["approver@outside.test"],
            "Approval requested",
            None,
            None,
            "finance_approval_request",
            None,
            error_message=None,
            organization_id="org-9",
        )
        assert row.organization_id == "org-9"

    def test_the_instance_organization_wins(self):
        row = _service(org_id="org-1")._history_row(
            ["a@x.test"],
            "S",
            None,
            None,
            None,
            None,
            error_message=None,
            organization_id="org-9",
        )
        assert row.organization_id == "org-1"


class TestHistorySubject:
    def test_a_ballot_link_in_the_subject_is_not_stored(self):
        stored = _history_subject(
            "Vote now: https://dept.test/elections/1/ballot#token=s3cret"
        )
        assert stored == "Vote now: [link]"
        assert "s3cret" not in stored

    def test_a_bare_token_and_a_www_link_are_removed(self):
        assert _history_subject("Ballot token=abc123 or www.dept.test/x") == (
            "Ballot [link] or [link]"
        )

    def test_a_long_subject_fits_the_column(self):
        stored = _history_subject("x" * 700)
        assert len(stored) == 500
        assert stored.endswith("…")

    def test_an_ordinary_subject_is_unchanged(self):
        assert _history_subject("Low Stock Alert — 3 item(s)") == (
            "Low Stock Alert — 3 item(s)"
        )

    def test_the_row_stores_the_redacted_subject(self):
        row = _service()._history_row(
            ["a@x.test"],
            "Ballot https://dept.test/b#token=s3cret",
            None,
            None,
            None,
            None,
            error_message=None,
        )
        assert row.subject == "Ballot [link]"


def test_skills_results_are_hidden_from_the_recipients_report():
    """The candidate's result email is logged under a sensitive label."""
    from app.services.recipient_report_service import is_sensitive_message

    source = (APP / "api/v1/endpoints/skills_testing.py").read_text(encoding="utf-8")
    assert 'template_type="skills_evaluation_results"' in source
    assert is_sensitive_message("skills_evaluation_results")
