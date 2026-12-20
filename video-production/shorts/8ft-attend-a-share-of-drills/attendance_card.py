#!/usr/bin/env python3
"""One member's Session Attendance card on My Training, as graded.

Run once by the 8FT capture. Prints the dict
``TrainingService.evaluate_requirement_detail`` builds for one
SESSION_ATTENDANCE requirement, which is what ``GET
/training/module-config/my-training`` carries in ``requirements_detail``
(plus ``credited_seat_label``, null for a requirement that counts no seat).

The grader runs unchanged and in memory, as the endpoint calls it. What the
endpoint would load from the database is given here instead: the
requirement, the member's completed training records (each finalized
session writes one, carrying ``source_event_id``) and the requirement's held
sessions (``training_compliance.load_held_sessions``: linked, finalized and
not cancelled).

argv: one JSON object — today (ISO date), join_date (ISO date),
requirement {id, name, frequency, pct}, sessions [{event_id, date,
attended}].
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
    from app.services.training_compliance import HeldSession
    from app.services.training_service import TrainingService
    from app.utils.training_match_key import training_match_key

    args = json.loads(sys.argv[1])
    today = date.fromisoformat(args["today"])
    spec = args["requirement"]

    # Every attribute the grader reads, as a stored requirement that applies
    # to everyone, with the form's defaults for the rest.
    req = SimpleNamespace(
        id=spec["id"],
        name=spec["name"],
        description=None,
        requirement_type=RequirementType.SESSION_ATTENDANCE,
        training_type=None,
        frequency=RequirementFrequency(spec["frequency"]),
        year=None,
        due_date_type=None,
        rolling_period_months=None,
        required_hours=None,
        required_courses=None,
        required_shifts=None,
        required_calls=None,
        required_call_types=None,
        required_transports=None,
        required_refusals=None,
        required_attendance_pct=spec["pct"],
        allows_chief_override=False,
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
        recency_days=None,
        shift_credited=False,
        credited_seat=None,
    )

    sessions = args["sessions"]
    records = [
        SimpleNamespace(
            id=f"tr-{s['event_id']}",
            user_id="member",
            organization_id="org",
            course_id=None,
            course_name=s["name"],
            course_code=None,
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
            completion_date=date.fromisoformat(s["date"]),
            expiration_date=None,
            hours_completed=2.0,
            credit_hours=2.0,
            certification_number=None,
            issuing_agency=None,
            created_at=None,
            category_ids=None,
            category_id=None,
            match_key=training_match_key(s["name"]),
            certification_key=None,
            source_event_id=s["event_id"],
        )
        for s in sessions
        if s["attended"]
    ]
    held = {
        spec["id"]: [
            HeldSession(s["event_id"], date.fromisoformat(s["date"])) for s in sessions
        ]
    }

    detail = TrainingService.evaluate_requirement_detail(
        req,
        records,
        today,
        org_include_current_month=True,
        join_date=date.fromisoformat(args["join_date"]),
        held_sessions=held,
    )
    detail["credited_seat_label"] = None
    print(json.dumps(detail, default=str))


if __name__ == "__main__":
    main()
