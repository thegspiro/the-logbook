"""Regression tests for the repository dependency-scanner policy."""

import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from check_security_scan_policy import (  # noqa: E402
    AuditException,
    active_trivy_entries,
    exception_errors,
    parse_exceptions,
    pip_audit_ignore_args,
    policy_errors,
)


def test_repository_security_scans_have_no_suppressions():
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text()
    trivy = (ROOT / ".trivyignore").read_text()

    assert policy_errors(ci, trivy) == []


def test_policy_rejects_pip_audit_ignore():
    ci = "pip-audit -r requirements.txt --ignore-vuln PYSEC-2026-1"

    errors = policy_errors(ci, "# no entries\n")

    assert any("--ignore-vuln" in error for error in errors)
    assert any("PYSEC-2026-1" in error for error in errors)


def test_policy_rejects_active_trivy_entry():
    assert active_trivy_entries("# rationale\nCVE-2026-1234\n") == ["CVE-2026-1234"]
    errors = policy_errors("pip-audit -r requirements.txt", "CVE-2026-1234\n")
    assert any(".trivyignore" in error for error in errors)


def test_policy_does_not_accept_pip_audit_text_in_a_comment():
    errors = policy_errors("# pip-audit -r requirements.txt\necho no scan\n", "")

    assert any("must run pip-audit" in error for error in errors)


ACCEPTED = date(2026, 12, 22)


def _entry(accepted=ACCEPTED, days=30, vuln="CVE-2026-137940"):
    return AuditException(vuln, accepted, accepted + timedelta(days=days))


def test_the_repository_exceptions_file_is_well_formed():
    content = (ROOT / "backend" / "pip-audit-exceptions.txt").read_text()

    entries, errors = parse_exceptions(content)

    assert errors == []
    assert [e.vulnerability_id for e in entries] == ["CVE-2026-137940"]


def test_an_exception_line_must_carry_both_dates():
    entries, errors = parse_exceptions("CVE-2026-1 expires=2027-01-21\n")

    assert entries == []
    assert any("line 1 must read" in error for error in errors)


def test_an_exception_needs_a_real_advisory_id():
    _, errors = parse_exceptions("pillow accepted=2026-12-22 expires=2027-01-21\n")

    assert any("line 1 must read" in error for error in errors)


def test_an_exception_with_an_impossible_date_is_refused():
    _, errors = parse_exceptions("CVE-2026-1 accepted=2026-02-30 expires=2026-03-01\n")

    assert any("invalid date" in error for error in errors)


def test_an_exception_within_its_window_passes():
    entry = _entry()

    assert exception_errors([entry], "CVE-2026-137940", ACCEPTED) == []
    assert exception_errors([entry], "CVE-2026-137940", entry.expires) == []


def test_an_exception_longer_than_thirty_days_is_refused():
    errors = exception_errors([_entry(days=31)], "CVE-2026-137940", ACCEPTED)

    assert any("more than 30 days" in error for error in errors)


def test_a_lapsed_exception_fails_the_policy():
    entry = _entry()

    errors = exception_errors(
        [entry], "CVE-2026-137940", entry.expires + timedelta(days=1)
    )

    assert any("lapsed on 2027-01-21" in error for error in errors)


def test_an_exception_needs_a_known_limitations_section():
    errors = exception_errors([_entry()], "nothing about it", ACCEPTED)

    assert any("KNOWN_LIMITATIONS" in error for error in errors)


def test_only_exceptions_in_force_are_passed_to_pip_audit():
    current = _entry()
    lapsed = _entry(accepted=date(2026, 10, 1), vuln="CVE-2026-1")
    future = _entry(accepted=date(2027, 2, 1), vuln="CVE-2026-2")

    args = pip_audit_ignore_args([current, lapsed, future], ACCEPTED)

    assert args == ["--ignore-vuln", "CVE-2026-137940"]
    assert pip_audit_ignore_args([current], current.expires + timedelta(days=1)) == []


def test_the_repository_exceptions_meet_the_policy_on_their_acceptance_date():
    content = (ROOT / "backend" / "pip-audit-exceptions.txt").read_text()
    known = (ROOT / "docs" / "KNOWN_LIMITATIONS.md").read_text()
    entries, _ = parse_exceptions(content)

    assert exception_errors(entries, known, ACCEPTED) == []
