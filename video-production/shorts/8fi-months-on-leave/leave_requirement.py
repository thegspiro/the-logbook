#!/usr/bin/env python3
"""One member's hours requirement under each Months on leave rule, as graded.

Run once by the 8FI capture. Prints one JSON object keyed by the department's
``leave_month_rule`` (``full_month``, ``proportional``, ``half``), each value
the requirement dict ``TrainingService.evaluate_requirement_detail`` builds
for ``/training/module-config/members/{id}/requirements``: the prorated
target, the months the leave excused, the month-by-month hours and the pace.

The grader runs unchanged and in memory, as the endpoint calls it. What the
endpoint would load from the database is given here instead: the
requirement, the member's completed training records and one leave of
absence, as the ``WaiverPeriod`` the endpoint builds from it (source
``leave``, carrying the department's rule).

argv: one JSON object — today (ISO date), requirement {id, name,
required_hours}, records [{id, name, date, hours}], leave {start, end}.
"""

import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main() -> None:
    from app.models.compliance_config import LeaveMonthRule
    from app.models.training import (
        RequirementFrequency,
        RequirementType,
        TrainingStatus,
        TrainingType,
    )
    from app.services.training_service import TrainingService
    from app.services.training_waiver_service import SOURCE_LEAVE, WaiverPeriod
    from app.utils.training_match_key import training_match_key

    args = json.loads(sys.argv[1])
    today = date.fromisoformat(args["today"])
    spec = args["requirement"]

    # Every attribute the grader reads, as a stored annual hours requirement
    # that applies to everyone and counts any type of training.
    req = SimpleNamespace(
        id=spec["id"],
        name=spec["name"],
        description=None,
        requirement_type=RequirementType.HOURS,
        training_type=None,
        frequency=RequirementFrequency.ANNUAL,
        year=None,
        due_date_type=None,
        rolling_period_months=None,
        required_hours=float(spec["required_hours"]),
        required_courses=None,
        required_shifts=None,
        required_calls=None,
        required_call_types=None,
        required_skills=None,
        checklist_items=None,
        passing_score=None,
        max_attempts=None,
        category_ids=None,
        applies_to_all=True,
        required_roles=None,
        required_membership_types=None,
        required_positions=None,
        start_date=None,
        due_date=None,
        time_limit_days=None,
        active=True,
        registry_code=None,
        registry_name=None,
        period_start_month=None,
        period_start_day=None,
        period_end_month=None,
        period_end_day=None,
        include_current_month=None,
        name_match_until=None,
    )
    records = [
        SimpleNamespace(
            id=r["id"],
            user_id="member",
            organization_id="org",
            course_id=None,
            course_name=r["name"],
            course_code=None,
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
            completion_date=date.fromisoformat(r["date"]),
            expiration_date=None,
            hours_completed=float(r["hours"]),
            credit_hours=float(r["hours"]),
            certification_number=None,
            issuing_agency=None,
            created_at=None,
            category_ids=None,
            match_key=training_match_key(r["name"]),
            certification_key=None,
        )
        for r in args["records"]
    ]

    out = {}
    for rule in LeaveMonthRule:
        leave = WaiverPeriod(
            start_date=date.fromisoformat(args["leave"]["start"]),
            end_date=date.fromisoformat(args["leave"]["end"]),
            requirement_ids=None,
            source=SOURCE_LEAVE,
            month_rule=rule.value,
        )
        out[rule.value] = TrainingService.evaluate_requirement_detail(
            req,
            records,
            today,
            waivers=[leave],
            org_include_current_month=True,
        )
    print(json.dumps(out, default=str))


if __name__ == "__main__":
    main()
