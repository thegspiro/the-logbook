#!/usr/bin/env python3
"""Publish fictional material to the disposable screenshot backend."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from seed_demo_data import Api, Seeder, items, pick

BASE_URL = "http://127.0.0.1:3001"


def seed_minutes(api: Api, now: datetime) -> None:
    seeder = Seeder(api, BASE_URL)
    api.patch("/organization/settings", {"minutes": {"public_posting": True}})
    records = {
        record["title"]: record
        for record in items(api.get("/minutes-records"), "records", "minutes")
    }
    for index, title in enumerate(
        (
            "November business meeting",
            "October business meeting",
        )
    ):
        record = records.get(title)
        if record is None:
            record = api.post(
                "/minutes-records",
                {
                    "title": title,
                    "meeting_date": (now - timedelta(days=12 + 30 * index)).isoformat(),
                    "quorum_met": True,
                    "sections": [
                        {
                            "key": "new_business",
                            "order": 0,
                            "title": "New Business",
                            "content": "The department approved the next community education schedule.",
                        }
                    ],
                },
            )
        path = f"/minutes-records/{record['id']}"
        status = api.get(f"{path}/publishing")
        if index == 1 and status["public_under_correction"]:
            continue
        finished = seeder._finish_minutes(record)
        if finished["status"] != "approved":
            raise RuntimeError(f"Could not approve {title}")
        if not status["public_posted"]:
            api.post(f"{path}/publish")
        if index == 1:
            api.post(
                f"{path}/reopen", {"reason": "Correct the public education schedule."}
            )


def seed_history(api: Api, now: datetime) -> None:
    title = "Oakville volunteers open Station 1"
    record = next(
        (
            entry
            for entry in api.get("/history/events")["items"]
            if entry["title"] == title
        ),
        None,
    )
    timezone_name = api.get("/organization/profile")["timezone"]
    historical_date = now.astimezone(ZoneInfo(timezone_name)).date().replace(year=1928)
    if record is None:
        record = api.post(
            "/history/events",
            {
                "title": title,
                "start_date": str(historical_date),
                "start_precision": "day",
                "place": "Station 1",
                "description": "The volunteers opened their first permanent fire station on Demo Lane.",
            },
        )
    elif (
        record.get("start_date") != str(historical_date)
        or record.get("start_precision") != "day"
    ):
        # The list leaves out the revision number an edit has to name.
        opened = api.get(f"/history/events/{record['id']}")
        record = api.patch(
            f"/history/events/{record['id']}",
            {
                "start_date": str(historical_date),
                "start_precision": "day",
                "expected_revision_number": opened["revision_number"],
            },
        )
    if record.get("publication_level") != "public" or record.get(
        "public_changes_pending"
    ):
        api.post(f"/history/events/{record['id']}/publish", {"level": "public"})
    api.put(
        "/history/public-settings",
        {
            "today": True,
            "timeline": True,
            "honor_roll": True,
            "photos": True,
            "events": True,
        },
    )


def main() -> None:
    api = Api(BASE_URL)
    api.login()
    now = datetime.now(timezone.utc)
    for title, body in (
        (
            "Check your smoke alarms",
            "Test each alarm monthly and replace expired units.",
        ),
        ("Station open house", "Visit Station 1 and meet the crew this month."),
    ):
        if not any(
            post["title"] == title
            for post in items(api.get("/public-site/posts"), "posts")
        ):
            api.post(
                "/public-site/posts",
                {"title": title, "body": body, "status": "published"},
            )

    forms = api.get("/public-site/settings")["form_options"]
    join = next((form for form in forms if form["name"] == "Membership interest"), None)
    if join is None:
        join = api.post(
            "/forms",
            {
                "name": "Membership interest",
                "is_public": True,
                "require_authentication": False,
                "fields": [{"label": "Name", "field_type": "text", "required": True}],
            },
        )
        api.post(f"/forms/{join['id']}/publish")
    request = next(form for form in forms if form["name"] == "Community Event Request")

    for index, (title, event_type, description) in enumerate(
        (
            (
                "Station tour for Oakville Elementary",
                "public_education",
                "Public outreach event request from Oakville Elementary.",
            ),
            ("Home fire safety class", "public_education", None),
            (
                "Station fundraiser",
                "fundraiser",
                "Join the crew for a community dinner to raise funds for rescue equipment.",
            ),
        )
    ):
        start = (now + timedelta(days=7 + index * 7)).replace(
            hour=19, minute=0, second=0, microsecond=0
        )
        existing = next(
            (
                event
                for event in api.get("/events?limit=500")
                if event["title"] == title
            ),
            None,
        )
        if (
            existing
            and datetime.fromisoformat(existing["start_datetime"]) > now
            and existing.get("description") == description
        ):
            continue
        values = {
            "title": title,
            "event_type": event_type,
            "description": description,
            "location": "Station 1 - Headquarters",
            "start_datetime": start.isoformat(),
            "end_datetime": (start + timedelta(hours=2)).isoformat(),
            "is_draft": False,
        }
        if existing:
            api.patch(f"/events/{existing['id']}", values)
        else:
            api.post("/events", values)

    for title, figures in (
        ("Rescue equipment fund", True),
        ("Community training fund", False),
    ):
        campaign = next(
            (c for c in api.get("/grants/campaigns") if c["name"] == title), None
        )
        if campaign is None:
            campaign = api.post(
                "/grants/campaigns",
                {
                    "name": title,
                    "description": "Help Oakville volunteers serve their community.",
                    "campaign_type": "equipment" if figures else "community",
                    "goal_amount": 12000 if figures else 0,
                    "start_date": str(now.date()),
                    "status": "active",
                    "public_page_enabled": True,
                    "public_show_goal": figures,
                    "public_show_raised": figures,
                    "public_show_progress": figures,
                },
            )
        if figures:
            campaign_id = campaign["id"]
            api.put(
                f"/grants/campaigns/{campaign_id}",
                {"public_donor_display": "names"},
            )
            existing = {
                gift.get("publicNameRequested"): gift
                for gift in api.get(f"/grants/donations?campaign_id={campaign_id}")
            }
            demo_gifts = {"Oakville Hardware": 2500, "The Smith Family": 1500}
            for name, amount in demo_gifts.items():
                gift = existing.get(name)
                if gift is None:
                    api.post(
                        "/grants/donations",
                        {
                            "campaign_id": campaign_id,
                            "amount": amount,
                            "donation_date": now.isoformat(),
                            "payment_method": "check",
                            "payment_status": "completed",
                            "donor_name": name,
                            "public_name_requested": name,
                        },
                    )
                elif gift["paymentStatus"] != "completed":
                    api.put(
                        f"/grants/donations/{gift['id']}",
                        {"payment_status": "completed"},
                    )
            names_path = f"/grants/campaigns/{campaign_id}/public-names"
            for entry in api.get(names_path):
                if entry["name"] in demo_gifts and entry["status"] != "approved":
                    api.put(
                        f"{names_path}/{entry['donationId']}",
                        {"name": entry["name"], "decision": "approved"},
                    )

    seed_history(api, now)
    seed_minutes(api, now)
    api.put(
        "/public-site/settings",
        {
            "enabled": True,
            "theme": "classic",
            "tagline": "Neighbors serving neighbors since 1926",
            "emergency_notice": "Cooling center open at Station 1 from noon to 6 p.m.",
            "welcome_text": "Welcome to the Oakville Fire Department. Our volunteers respond to fires and emergencies throughout Oakville.\n\nExplore the website to meet the team, plan a visit or learn how you can help.",
            "show_events": True,
            "show_join": True,
            "show_news": True,
            "public_url": "https://oakvillefd.example.org",
            "show_history": True,
            "show_minutes": True,
            "show_support": True,
            "show_fundraising": True,
            "program_request_form_id": pick(request, "id"),
            "join_form_id": pick(join, "id"),
            "join_text": "There is a place for everyone at Oakville, from emergency response to community education.\n\nTell us a little about yourself and a volunteer will get in touch.",
            "support_text": "Your gifts help equip our volunteers and fund free safety classes for Oakville families.",
            "paypal_url": "https://paypal.me/OakvilleDemo",
            "zeffy_url": "https://www.zeffy.com/en-US/donation-form/oakville-demo",
        },
    )


if __name__ == "__main__":
    main()
