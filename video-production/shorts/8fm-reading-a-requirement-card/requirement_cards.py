#!/usr/bin/env python3
"""One member's requirement cards on My Training, as the backend grades them.

Run once by the 8FM capture. Prints one JSON object: ``required``, the list
``requirements_detail`` of ``GET /training/module-config/my-training`` would
carry, and ``optional``, its ``optional_requirements_detail``. Each entry is
the dict ``TrainingService.evaluate_requirement_detail`` builds, which is
what that endpoint's ``_evaluate_member_requirements`` returns for each
requirement (plus ``credited_seat_label``, null for a requirement that
counts any seat).

The grader runs unchanged and in memory, as the endpoint calls it. What the
endpoint would load from the database is given here instead: the
requirements, the member's completed training records and the course
catalog the courses requirement names.

argv: one JSON object — today (ISO date), requirements [{id, name, type,
frequency, required_hours?, courses?}], optional [same], records [{id, name,
course_id?, date, hours, expires?}], catalog {course_id: name}.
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
    from app.utils.training_match_key import training_match_key

    args = json.loads(sys.argv[1])
    today = date.fromisoformat(args["today"])

    def requirement(spec):
        # Every attribute the grader reads, as a stored requirement that
        # applies to everyone. A certification or courses requirement is tied
        # to its catalog course (required_courses), the exact match.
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
            required_courses=spec.get("courses"),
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
            course_id=r.get("course_id"),
            course_name=r["name"],
            course_code=None,
            training_type=(
                TrainingType.CERTIFICATION
                if r.get("expires")
                else TrainingType.CONTINUING_EDUCATION
            ),
            status=TrainingStatus.COMPLETED,
            completion_date=date.fromisoformat(r["date"]),
            expiration_date=(
                date.fromisoformat(r["expires"]) if r.get("expires") else None
            ),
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
    catalog = {cid: (name, None) for cid, name in args["catalog"].items()}

    def evaluate(spec):
        detail = TrainingService.evaluate_requirement_detail(
            requirement(spec),
            records,
            today,
            org_include_current_month=True,
            course_catalog=catalog,
        )
        detail["credited_seat_label"] = None
        return detail

    out = {
        "required": [evaluate(s) for s in args["requirements"]],
        "optional": [evaluate(s) for s in args["optional"]],
    }
    print(json.dumps(out, default=str))


if __name__ == "__main__":
    main()
