#!/usr/bin/env python3
"""Fail when dependency scanners acquire unreviewed vulnerability suppressions.

One kind of suppression is allowed: an entry in ``backend/pip-audit-exceptions.txt``
that the owner accepted, with a date it was accepted, a date it lapses no more
than ``MAX_EXCEPTION_DAYS`` later, and a section in ``docs/KNOWN_LIMITATIONS.md``
naming the advisory. Run with ``--pip-audit-args`` to print the ``--ignore-vuln``
arguments for the entries still in force; CI passes them to pip-audit, so the
advisory ID never appears in the workflow itself.
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CI_WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
TRIVY_IGNORE = ROOT / ".trivyignore"
PIP_AUDIT_EXCEPTIONS = ROOT / "backend" / "pip-audit-exceptions.txt"
KNOWN_LIMITATIONS = ROOT / "docs" / "KNOWN_LIMITATIONS.md"

VULNERABILITY_ID = re.compile(r"\b(?:CVE-\d{4}-\d+|GHSA-[\w-]+|PYSEC-\d{4}-\d+)\b")

# Owner decision, 2026-12-22: an advisory with no released fix may be accepted
# for 30 days at a time. The cap is what makes an exception a deadline rather
# than a way to stop looking; renewing one is a new, dated decision.
MAX_EXCEPTION_DAYS = 30

_EXCEPTION_LINE = re.compile(
    r"^(?P<id>\S+)\s+accepted=(?P<accepted>\d{4}-\d{2}-\d{2})"
    r"\s+expires=(?P<expires>\d{4}-\d{2}-\d{2})\s*$"
)


@dataclass(frozen=True)
class AuditException:
    vulnerability_id: str
    accepted: date
    expires: date


def active_trivy_entries(content: str) -> list[str]:
    """Return non-comment entries from a Trivy ignore file."""
    return [
        line.strip()
        for line in content.splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]


def parse_exceptions(content: str) -> tuple[list[AuditException], list[str]]:
    """Return the file's entries and any lines that are not well formed."""
    entries: list[AuditException] = []
    errors: list[str] = []
    for number, raw in enumerate(content.splitlines(), start=1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        match = _EXCEPTION_LINE.match(line)
        if not match or not VULNERABILITY_ID.fullmatch(match["id"]):
            errors.append(
                f"pip-audit-exceptions.txt line {number} must read "
                "'<advisory id> accepted=YYYY-MM-DD expires=YYYY-MM-DD'"
            )
            continue
        try:
            accepted = date.fromisoformat(match["accepted"])
            expires = date.fromisoformat(match["expires"])
        except ValueError:
            errors.append(f"pip-audit-exceptions.txt line {number} has an invalid date")
            continue
        entries.append(AuditException(match["id"], accepted, expires))
    return entries, errors


def exception_errors(
    entries: list[AuditException], known_limitations: str, today: date
) -> list[str]:
    """Return the ways the accepted exceptions break the policy on ``today``."""
    errors: list[str] = []
    for entry in entries:
        name = entry.vulnerability_id
        if entry.expires < entry.accepted:
            errors.append(f"{name} expires before it was accepted")
        elif (entry.expires - entry.accepted).days > MAX_EXCEPTION_DAYS:
            errors.append(f"{name} is accepted for more than {MAX_EXCEPTION_DAYS} days")
        if entry.accepted > today:
            errors.append(f"{name} has an acceptance date in the future")
        if entry.expires < today:
            errors.append(
                f"{name} lapsed on {entry.expires.isoformat()}: upgrade the "
                "package, or record a new owner decision and date"
            )
        if name not in known_limitations:
            errors.append(f"{name} has no section in docs/KNOWN_LIMITATIONS.md")
    return errors


def pip_audit_ignore_args(entries: list[AuditException], today: date) -> list[str]:
    """The ``--ignore-vuln`` arguments for the exceptions in force on ``today``."""
    args: list[str] = []
    for entry in entries:
        if entry.accepted <= today <= entry.expires:
            args += ["--ignore-vuln", entry.vulnerability_id]
    return args


def policy_errors(ci_content: str, trivy_content: str) -> list[str]:
    """Return scanner-policy violations found in supplied configuration text."""
    errors: list[str] = []
    # Inspect executable YAML only.  A comment mentioning the expected command
    # must not be enough to satisfy this policy gate.
    ci_commands = "\n".join(
        line for line in ci_content.splitlines() if not line.lstrip().startswith("#")
    )
    pip_audit_command = re.compile(
        r"^\s*(?:run:\s*)?pip-audit\s+(?:[^\n]*\s)?-r\s+requirements\.txt(?:\s|$)",
        re.MULTILINE,
    )
    if not pip_audit_command.search(ci_commands):
        errors.append("CI must run pip-audit against backend/requirements.txt")
    if "--ignore-vuln" in ci_commands:
        errors.append(
            "pip-audit must not suppress advisories with --ignore-vuln in CI; "
            "accepted advisories go in backend/pip-audit-exceptions.txt"
        )

    trivy_entries = active_trivy_entries(trivy_content)
    if trivy_entries:
        errors.append(
            ".trivyignore must not contain active entries: " + ", ".join(trivy_entries)
        )

    # Catch IDs hidden in scanner command continuations even if a flag spelling
    # changes. Comments are excluded so the policy can explain retired findings.
    ids = sorted(set(VULNERABILITY_ID.findall(ci_commands)))
    if ids:
        errors.append("CI scanner commands contain advisory IDs: " + ", ".join(ids))
    return errors


def _read_exceptions() -> tuple[list[AuditException], list[str]]:
    if not PIP_AUDIT_EXCEPTIONS.exists():
        return [], []
    return parse_exceptions(PIP_AUDIT_EXCEPTIONS.read_text())


def main(argv: list[str]) -> int:
    today = date.today()
    entries, errors = _read_exceptions()
    if argv == ["--pip-audit-args"]:
        if errors:
            for error in errors:
                print(f"ERROR: {error}", file=sys.stderr)
            return 1
        print(" ".join(pip_audit_ignore_args(entries, today)))
        return 0
    if argv:
        print(
            "usage: check_security_scan_policy.py [--pip-audit-args]", file=sys.stderr
        )
        return 2

    errors += policy_errors(CI_WORKFLOW.read_text(), TRIVY_IGNORE.read_text())
    errors += exception_errors(entries, KNOWN_LIMITATIONS.read_text(), today)
    if errors:
        for error in errors:
            print(f"ERROR: {error}", file=sys.stderr)
        return 1
    if entries:
        listed = ", ".join(
            f"{e.vulnerability_id} (until {e.expires.isoformat()})" for e in entries
        )
        print(f"Security scan policy: accepted pip-audit exceptions: {listed}")
    else:
        print("Security scan policy: no dependency vulnerability suppressions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
