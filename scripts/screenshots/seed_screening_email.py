#!/usr/bin/env python3
"""Send the screening screenshot's real confirmation to the local demo inbox."""

import argparse
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from seed_demo_data import Api, DEMO_MEMBER_USERNAME, items


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=3001)
    args = parser.parse_args()
    api = Api(f"http://127.0.0.1:{args.port}")
    api.login()
    member = next(
        row
        for row in items(api.get("/users?limit=200"), "users")
        if row["username"] == DEMO_MEMBER_USERNAME
    )
    api.put(
        "/medical-screening/info",
        {
            "office_name": "Oakville Occupational Health",
            "address_line1": "250 Station Road",
            "city": "Oakville",
            "state": "NY",
            "zip_code": "10990",
            "phone": "(555) 010-2020",
            "hours": "Monday–Friday, 7:30 a.m.–3:30 p.m.",
        },
    )
    zone = ZoneInfo(api.get("/organization/profile")["timezone"])
    day = datetime.now(zone).date() + timedelta(days=14)
    requirement = next(
        row
        for row in items(api.get("/medical-screening/requirements"), "requirements")
        if row["screening_type"] == "physical_exam"
    )
    api.post(
        "/medical-screening/records",
        {
            "user_id": member["id"],
            "requirement_id": requirement["id"],
            "screening_type": "physical_exam",
            "status": "scheduled",
            "scheduled_date": day.isoformat(),
            "scheduled_time": "09:30",
            "notify_member": True,
        },
    )
    print("Saved a demo physical at 9:30 AM; check the local SMTP inbox.")


if __name__ == "__main__":
    main()
