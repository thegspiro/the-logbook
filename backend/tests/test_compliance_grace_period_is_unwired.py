"""`compliance_configs.grace_period_days` is stored and read by nothing.

Pitfall #19: a setting whose only effect is being stored invites somebody to
believe a deadline is being extended when it is not. Its siblings on the same
screen are wired — `at_risk_threshold` is read by
`admin_hours_service`, `include_current_month` by `training_compliance`
— and this one never was, so an officer setting it got a success toast and no
change in who counted as non-compliant.

So the screen stopped offering it (2026-12-27): each lapse that counts against
a member's clearance to staff has its own grace period instead, on the
Clearance to Staff settings page. The column keeps what departments saved.
This test keeps the two halves honest: it fails when a reader appears, and it
fails if the box comes back while nothing reads it.
"""

import ast
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_ROOT = Path(__file__).resolve().parents[2]
_APP = _ROOT / "backend" / "app"
_CONFIG_PAGE = (
    _ROOT / "frontend" / "src" / "pages" / "ComplianceRequirementsConfigPage.tsx"
)
_FIELD = "grace_period_days"

#: Files that reference a *different* table's own `grace_period_days` column
#: of the same name, so this sweep (scoped to `compliance_configs`) doesn't
#: mistake that unrelated field for a reader of this one.
_OTHER_OWNERS = {
    # TrainingPathway.grace_period_days — read by training_enhancement_service.py.
    "app/services/training_enhancement_service.py",
    # ScreeningRequirement.grace_period_days — a distinct column of the same
    # name, read by medical screening grading since 2026-11-04 (MS-16). See
    # test_medical_screening_grace_period.py.
    "app/services/medical_screening_service.py",
    # DuesSchedule.grace_period_days — the dues schedule's own column, read by
    # late fees, reminders and My Dues since 2026-11-06 (owner decision
    # 2026-11-01, dues terms). See test_dues_terms_and_reminders.py.
    "app/services/dues_terms.py",
    "app/services/dues_reminders.py",
    "app/services/my_dues.py",
}


def _reader_sites() -> list:
    """Every attribute read of `.grace_period_days` outside schemas/models."""
    sites = []
    for path in sorted(_APP.rglob("*.py")):
        rel = str(path.relative_to(_ROOT / "backend"))
        if rel.startswith(("app/schemas/", "app/models/")) or rel in _OTHER_OWNERS:
            continue
        source = path.read_text(encoding="utf-8")
        if _FIELD not in source:
            continue
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, ast.Attribute) and node.attr == _FIELD:
                sites.append(f"{rel}:{node.lineno}")
    return sites


def test_no_compliance_calculation_reads_the_grace_period():
    sites = _reader_sites()

    assert not sites, (
        "A reader for compliance_configs.grace_period_days now exists: "
        f"{sites}. Offer the setting on ComplianceRequirementsConfigPage.tsx "
        "again and delete this file."
    )


def test_the_screen_does_not_offer_the_setting():
    source = _CONFIG_PAGE.read_text(encoding="utf-8")

    assert "Grace Period" not in source, (
        "The Grace Period box is back on the compliance settings page, and "
        "nothing reads what it saves."
    )
