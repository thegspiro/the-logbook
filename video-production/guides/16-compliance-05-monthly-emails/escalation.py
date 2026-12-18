"""Print the chief's escalation preview the capture shows, rendered by the backend.

The rows are invented, but which list each lands on, the day counts and the
email's markup are the backend's own: ``escalation_for`` sorts the lapses,
``render_chief_escalation`` writes the body and ``wrap_email_body`` the shell
every department email shares. Writes ``{"subject": ..., "html": ...}`` as
JSON on stdout. Run with ``backend`` on PYTHONPATH.
"""

import json
from datetime import date
from types import SimpleNamespace

from app.services.email_service import wrap_email_body
from app.services.email_templates_monthly_training import (
    escalation_for,
    render_chief_escalation,
)
from app.services.monthly_training_emails import PREVIEW_PREFIX
from app.services.monthly_training_report import Lapse, MonthlyReport

ORIGIN = "https://logbook.oakville-fire.invalid"
ORG = SimpleNamespace(id="org-demo", name="Oakville Fire Department", logo=None)

CPR = SimpleNamespace(name="CPR / BLS Provider", escalate_after_days=60)
HAZMAT = SimpleNamespace(name="Annual Hazmat Refresher", escalate_after_days=90)
DRILL = SimpleNamespace(name="Apparatus Familiarization", escalate_after_days=0)


def member(member_id: str, first: str, last: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=member_id, first_name=first, last_name=last, preferred_name=None
    )


def progress(current: float, required: float, unit: str) -> SimpleNamespace:
    return SimpleNamespace(
        progress_current=current, progress_required=required, progress_unit=unit
    )


def month(person: SimpleNamespace, *lapses: Lapse) -> SimpleNamespace:
    return SimpleNamespace(graded=SimpleNamespace(member=person), lapses=lapses)


def main() -> None:
    report = MonthlyReport(
        organization_id="org-demo",
        period="2026-11",
        as_of=date(2026, 11, 30),
        next_as_of=date(2026, 12, 31),
        members=(
            month(
                member("u-reyes", "Dana", "Reyes"),
                Lapse(CPR, progress(0, 1, "certification"), date(2026, 9, 15), False),
            ),
            month(
                member("u-vance", "Terry", "Vance"),
                Lapse(HAZMAT, progress(0, 1, "course"), date(2026, 9, 20), False),
            ),
            month(
                member("u-price", "Jordan", "Price"),
                Lapse(DRILL, progress(2.5, 4, "hours"), None, True),
            ),
            # Out of compliance but well inside the limit: on no list.
            month(
                member("u-okafor", "Sam", "Okafor"),
                Lapse(CPR, progress(0, 1, "certification"), date(2026, 11, 20), False),
            ),
        ),
    )
    rendered = render_chief_escalation(ORG, escalation_for(report), report, ORIGIN)
    if rendered is None:
        raise SystemExit("Nobody would be on this escalation")
    html = wrap_email_body(
        ORG,
        rendered.title,
        rendered.body_html,
        header_color=rendered.accent,
        chip=rendered.chip,
        subtitle=rendered.subtitle,
    )
    print(json.dumps({"subject": PREVIEW_PREFIX + rendered.subject, "html": html}))


if __name__ == "__main__":
    main()
