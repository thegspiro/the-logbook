#!/usr/bin/env python3
"""A member's requirement cards on My Training with a leave of absence, as graded.

Run once by the 8GA capture. Prints a JSON list: the ``requirements_detail``
of ``GET /training/module-config/my-training``, one dict per requirement as
``TrainingService.evaluate_requirement_detail`` builds it (plus
``credited_seat_label``, null for a requirement that counts any seat).

The grader runs unchanged and in memory, as the endpoint calls it. What the
endpoint would load from the database is given here instead: the
requirements, the member's completed training records, the shifts they
worked, and their leaves of absence. A leave reaches the grader as the
``WaiverPeriod`` ``training_waiver_service._leave_and_waiver_periods`` builds
from it (source ``leave``, carrying the department's rule); a leave an
officer marked exempt (``exempt_from_training_waiver``) is skipped there, so
it is skipped here too.

argv: one JSON object — today (ISO date), rule (``leave_month_rule``),
requirements [{id, name, type, frequency, required_hours?, required_shifts?}],
records [{id, name, date, hours}], shift_dates [ISO date], leaves [{start,
end, excuses_training}].
"""

import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main() -> None:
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

    def requirement(spec):
        # Every attribute the grader reads, as a stored requirement that
        # applies to everyone. A shifts requirement is counted from shifts
        # worked (shift_credited, the default for SHIFTS).
        return SimpleNamespace(
            id=spec["id"],
            name=spec["name"],
            description=None,
            requirement_type=RequirementType(spec["type"]),
            training_type=None,
            frequency=RequirementFrequency(spec["frequency"]),
            year=None,
            due_date_type=None,
            rolling_period_months=None,
            required_hours=spec.get("required_hours"),
            required_courses=None,
            required_shifts=spec.get("required_shifts"),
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
            shift_credited=spec["type"] == "shifts",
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
    waivers = [
        WaiverPeriod(
            start_date=date.fromisoformat(leave["start"]),
            end_date=date.fromisoformat(leave["end"]),
            requirement_ids=None,
            source=SOURCE_LEAVE,
            month_rule=args["rule"],
        )
        for leave in args["leaves"]
        if leave["excuses_training"]
    ]
    shift_dates = [date.fromisoformat(d) for d in args["shift_dates"]]

    out = []
    for spec in args["requirements"]:
        detail = TrainingService.evaluate_requirement_detail(
            requirement(spec),
            records,
            today,
            waivers=waivers,
            org_include_current_month=True,
            shift_dates=shift_dates,
        )
        detail["credited_seat_label"] = None
        out.append(detail)
    print(json.dumps(out, default=str))


if __name__ == "__main__":
    main()
