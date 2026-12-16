#!/usr/bin/env python3
"""Write a sample waiver reminder email to stdout without sending it."""

import argparse
import asyncio
import html
import sys
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))


async def render(training: bool) -> str:
    from app.models.user import Organization, User
    from app.services.attendance_waiver_decline_reminders import reminder_notice
    from app.services.attendance_waiver_service import (
        MEETING_SPEC,
        TRAINING_SPEC,
        Eligibility,
        send_waiver_email,
    )
    from app.schemas.attendance_waiver import AttendanceWaiverPolicy

    org = Organization(
        id="demo-org", name="Oakville Fire Department", timezone="America/New_York"
    )
    member = User(email="demo@example.com", notification_preferences={})
    deadline = datetime(2026, 12, 9, 20, tzinfo=timezone.utc)
    spec = TRAINING_SPEC if training else MEETING_SPEC
    title = "Search and Rescue Drill" if training else "Monthly Business Meeting"
    eligibility = Eligibility(
        event_id="demo-training" if training else "demo-meeting",
        allowed=True,
        policy=AttendanceWaiverPolicy(enabled=True, cap=3 if training else None),
        deadline=deadline,
        session_date=deadline.date(),
        cap_used=1 if training else None,
        cap_remaining=2 if training else None,
    )
    subject, sentences = reminder_notice(spec, title, eligibility, org)
    db = AsyncMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = org
    db.execute.return_value = result
    with patch(
        "app.services.email_service.EmailService.send_email", new_callable=AsyncMock
    ) as mail:
        mail.return_value = True
        await send_waiver_email(
            db,
            org.id,
            [member],
            spec.decline_reminder_email_kind,
            subject,
            sentences,
            f"/events/{eligibility.event_id}",
            "Ask to Be Excused",
            heading="Waiver Reminder",
        )
    preview = mail.call_args.kwargs["html_body"]
    envelope = (
        '<div style="background:#fff;color:#202124;padding:16px;font:16px system-ui;border-bottom:1px solid #ddd">'
        f"<strong>{html.escape(subject)}</strong></div>"
    )
    body_start = preview.index(">", preview.index("<body")) + 1
    return preview[:body_start] + envelope + preview[body_start:]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--training", action="store_true")
    print(asyncio.run(render(parser.parse_args().training)))
