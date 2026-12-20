#!/usr/bin/env python3
"""The backend's own answers for the 8GJ capture.

Run twice by the 8GJ capture, with one JSON argument.

``{"starts_in_hours": [h, ...]}`` prints, for a shift starting that many hours
from now, what ``SchedulingService._checkin_window_error`` says about check-in
(the line under the disabled Check In button) and what
``PreShiftWorkService._shift_ineligible_reason`` says about logging pre-shift
work against it (None means the shift is offered), with the department's
default settings.

``{"bodies": {...}}`` parses each write the capture recorded with the request
schema its endpoint declares (``PreShiftWorkStart``, ``PreShiftWorkEnd``,
``PreShiftWorkReview``) and prints what the endpoint would read from it.
"""

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def window(hours: list) -> list:
    from app.models.training import ShiftStatus
    from app.services.pre_shift_work_service import PreShiftWorkService
    from app.services.scheduling_service import SchedulingService

    now = datetime.now(timezone.utc)
    out = []
    for h in hours:
        start = now + timedelta(hours=h)
        shift = SimpleNamespace(
            start_time=start,
            end_time=start + timedelta(hours=12),
            is_finalized=False,
            status=ShiftStatus.SCHEDULED,
            is_outreach=False,
        )
        out.append(
            {
                "checkin": SchedulingService._checkin_window_error(shift, {}),
                "pre_work": PreShiftWorkService._shift_ineligible_reason(
                    shift, {}, now
                ),
            }
        )
    return out


def bodies(recorded: dict) -> dict:
    from app.schemas.scheduling import (
        PreShiftWorkEnd,
        PreShiftWorkReview,
        PreShiftWorkStart,
    )

    schemas = {
        "start": PreShiftWorkStart,
        "end": PreShiftWorkEnd,
        "review": PreShiftWorkReview,
    }
    return {
        name: schemas[name].model_validate(body).model_dump(mode="json")
        for name, body in recorded.items()
    }


def main(arg: str) -> None:
    request = json.loads(arg)
    if "starts_in_hours" in request:
        print(json.dumps(window(request["starts_in_hours"])))
    else:
        print(json.dumps(bodies(request["bodies"])))


if __name__ == "__main__":
    main(sys.argv[1])
