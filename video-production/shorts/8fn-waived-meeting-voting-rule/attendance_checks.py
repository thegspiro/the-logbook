#!/usr/bin/env python3
"""One member's meeting-count attendance checks, as the backend reads them.

Run once by the 8FN capture. Prints one JSON object keyed by rule name, each
value the ``attendance`` entry ``GET /elections/me/eligibility`` would carry
for that rule (``MyAttendanceCheck``) plus ``reason``, the ballot's refusal.

``voter_rules.attendance_check`` runs unchanged, as the endpoint calls it
through ``type_attendance_checks``. Only its one database read,
``MembershipTierService.get_recent_meeting_attendance``, is replaced: the
stand-in hands the meetings given here to ``tally_recent_attendance``, the
function that read ends in, so waivers, check-in and leave are classified by
the backend's own code.

argv: one JSON object — window [start, end] (ISO dates), meetings [{id,
date}], waived [meeting id], present [meeting id], leaves [{start, end}],
rules {name: {min_meetings, of_last_meetings, meeting_types}}.
"""

import asyncio
import json
import sys
from dataclasses import asdict
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main() -> None:
    from app.services.membership_tier_service import tally_recent_attendance
    from app.services.voter_rules import attendance_check

    args = json.loads(sys.argv[1])
    window = tuple(date.fromisoformat(d) for d in args["window"])
    meetings = [(m["id"], date.fromisoformat(m["date"])) for m in args["meetings"]]
    leaves = [
        SimpleNamespace(
            start_date=date.fromisoformat(leave["start"]),
            end_date=date.fromisoformat(leave["end"]) if leave["end"] else None,
        )
        for leave in args["leaves"]
    ]

    class TierService:
        async def get_recent_meeting_attendance(
            self, user_id, organization_id, last_meetings, meeting_types=None
        ):
            return tally_recent_attendance(
                meetings,
                window,
                set(args["waived"]),
                set(args["present"]),
                leaves,
                last_meetings=last_meetings,
            )

    async def run():
        out = {}
        for name, rule in args["rules"].items():
            check = await attendance_check(
                TierService(), "member", "org", {"mode": "count", **rule}
            )
            out[name] = asdict(check)
        return out

    print(json.dumps(asyncio.run(run())))


if __name__ == "__main__":
    main()
