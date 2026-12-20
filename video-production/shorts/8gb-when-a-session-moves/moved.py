#!/usr/bin/env python3
"""What two moves did to a member's requests to be excused, as the backend decides.

Run once by the 8GB capture. Prints one JSON object, worked out by the
backend's own functions in ``attendance_waiver_service.py`` rather than by the
capture:

- ``moved``: a drill whose approved request the officer moved to another day.
  ``keeps`` is ``_correction_keeps_decision`` (false: the drill had not been
  held and its local date changed, so ``reconfirm_for_rescheduled_events``
  sends the request back to the member as pending); ``session_date`` is the
  new local date the request takes; ``expires_at`` is ``expires_at_for`` with
  the notice's ``reconfirm_requested_at``, as the response's ``expires_at``
  reads while the request waits on the member, and ``from_session`` and
  ``from_notice`` are its two terms: the end of the seventh day after the new
  date, and seven days after the notice.
- ``kept``: an approved drill whose start moved within the same day.
  ``keeps`` is ``_correction_keeps_decision`` (true: the approval stands and
  only the snapshot follows the event).

Each value is the function's own; the request and event are stand-ins
carrying the attributes those functions read, so no database is needed.

argv: one JSON object — zone, now and notice (ISO instants), and moved
{old_start, new_start, new_end} and kept {old_start, new_start, new_end}.
"""

import json
import sys
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def _at(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def main() -> None:
    from app.services import attendance_waiver_service as engine
    from app.utils.org_timezone import local_date

    args = json.loads(sys.argv[1])
    tz = ZoneInfo(args["zone"])
    now = _at(args["now"])
    notice = _at(args["notice"])

    def outcome(spec):
        old_start = _at(spec["old_start"])
        event = SimpleNamespace(
            start_datetime=_at(spec["new_start"]), end_datetime=_at(spec["new_end"])
        )
        # The request as it stood before the move: its snapshot is the old start.
        request = SimpleNamespace(
            event_start_snapshot=old_start, session_date=local_date(old_start, tz)
        )
        keeps = engine._correction_keeps_decision(request, event, tz, now)
        session_date = local_date(event.start_datetime, tz)
        result = {"keeps": keeps, "session_date": session_date.isoformat()}
        if not keeps:
            expires = engine.expires_at_for(session_date, tz, event, notice)
            from_session = engine.expires_at_for(session_date, tz, event)
            result.update(
                expires_at=expires.isoformat(),
                from_session=from_session.isoformat(),
                from_notice=(notice + timedelta(days=engine.EXPIRY_DAYS)).isoformat(),
                expiry_days=engine.EXPIRY_DAYS,
            )
        return result

    print(json.dumps({"moved": outcome(args["moved"]), "kept": outcome(args["kept"])}))


if __name__ == "__main__":
    main()
