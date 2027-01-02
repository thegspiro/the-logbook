"""
Scheduled Tasks / Cron Configuration

Defines recurring tasks that should be triggered by an external scheduler
(e.g. cron, Celery Beat, APScheduler, or a simple crontab on the host).

Each task is exposed as an async function that can be called from a
management command or API endpoint. The recommended cron schedule is
documented in the SCHEDULE dict below, which is the complete list: the crontab
here shows the common tasks only, so a host that schedules them itself must add
the rest from SCHEDULE.

Recommended crontab (add to host or container cron):
-----------------------------------------------------
# Daily at 6:00 AM — certification expiration alerts
0 6 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=cert_expiration_alerts

# Daily at 6:15 AM — medical screening expiry reminders
15 6 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=medical_screening_expiry_reminders

# Daily at 6:20 AM — medical clearance digest to medical screening viewers
20 6 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=medical_clearance_digest

# Daily at 6:25 AM — physicals still without the doctor's answer after 30 days
25 6 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=screening_awaiting_reminders

# Hourly — remind members of a medical screening scheduled for tomorrow, and on
# the day for one booked too late for that; sends only 06:00-12:00 department time
20 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=medical_screening_appointment_reminders

# Weekly on Mondays at 7:00 AM — struggling member detection
0 7 * * 1 curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=struggling_member_check

# Daily at 7:30 AM — enrollment deadline warnings
30 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=enrollment_deadline_warnings

# Daily at 5:00 AM — reset training-program enrollments past their recert deadline
0 5 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=recert_resets

# Daily at 5:15 AM — expire training-program enrollments past their deadline
15 5 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=enrollment_expiry
40 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=evaluation_credit_retry

# Daily at 7:15 AM — per-requirement due-date reminders and overdue notices
15 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=program_requirement_deadlines

# Every 30 minutes — announce training-program milestones met by courses and tests
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=program_milestones

# Monthly on the 1st at 8:00 AM — membership tier auto-advancement
0 8 1 * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=membership_tier_advance

# Daily at 7:20 AM — email reminders about open action items from adopted minutes, and the weekly open-items list to minutes managers
20 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=minutes_action_item_reminders

# Daily at 7:25 AM — the weekly list of document folders only full administrators can open
25 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=admin_only_folder_digest

# Daily at 7:28 AM — re-suspend a departed member's account turned back on in the directory
28 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=directory_account_departure_check

# Daily at 7:35 AM — Google Workspace accounts waiting over a day for an administrator
35 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=google_workspace_attention_digest

# Daily at 7:40 AM — records that differ between another application's database and The Logbook, to the IT Manager
40 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=outside_database_conflicts

# Hourly — the weekly security and audit report to the IT Manager (each department sets its own day and hour; this only checks whether one is due)
0 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=weekly_security_report

# Every 15 minutes — process delayed inventory change notifications
*/15 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=inventory_notifications

# Every 30 minutes — send event reminders
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=event_reminders

# Daily at 7:00 AM — outreach request pre-event reminders to requesters
0 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=event_request_reminders

# Every 30 minutes — post-event validation notifications
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=post_event_validation

# Daily at 7:40 AM — ask the organizers and outreach managers of an outreach event that has ended to close it out (headcount, how it went)
40 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=guest_headcount_reminders

# Daily at 7:50 AM — tell the organizers and outreach managers of an upcoming outreach event that essential volunteer roles are still open
50 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=outreach_unfilled_roles_reminders

# Daily at 10:10 AM — once, ask an outreach requester whose request was completed 3 days ago to share feedback
10 10 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=outreach_feedback_reminders

# Daily at 7:50 AM — remind training officers of a session sign-off waiting 7 (then 14) days
50 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=training_approval_reminders

# Every 15 minutes — decline apparatus seat requests left unanswered when the night starts
*/15 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=apparatus_seat_request_lapse

# Every 30 minutes — post-shift validation notifications
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=post_shift_validation

# Every 30 minutes — start-of-shift reminders with equipment checklists
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=shift_reminders

# Every 15 minutes — record the equipment checklists each started shift owes
*/15 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=equipment_occasion_recording

# Every 30 minutes — end-of-shift checklist reminders
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=end_of_shift_checklist_reminders

# Every 30 minutes — per-member end-of-shift summary email + in-app notification
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=end_of_shift_summary

# Daily at 8:00 AM — escalate unacknowledged trainee shift reports
0 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=trainee_report_escalation

# Weekly on Sundays at 2:00 AM — audit log archival and integrity checkpoint
0 2 * * 0 curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=audit_log_archival

# Every minute — seal audit-log rows that commit-time sealing missed
* * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=audit_chain_seal

# Daily at 7:00 AM — inventory low stock alerts
0 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=inventory_low_stock_alerts

# Daily at 7:30 AM — overdue equipment checkout reminders
30 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=inventory_overdue_alerts

# Daily at 7:45 AM — 30/90-day property return reminders to dropped members
45 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=property_return_reminders

# Weekly on Mondays at 8:00 AM — NFPA PPE retirement alerts
0 8 * * 1 curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=nfpa_retirement_alerts

# Weekly on Mondays at 7:15 AM — expiring supplies on apparatus + replacement stock
15 7 * * 1 curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=supply_expiration_alerts

# Daily at 6:30 AM — compliance auto-report generation (monthly on configured day, yearly on Jan 1)
30 6 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=compliance_auto_reports
40 13 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=compliance_member_notices

# Daily at 5:50 AM — clearance to staff: warn members about lapses, propose, tell officers
50 5 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=clearance_watch

# Daily at 9:15 AM — monthly training emails, sent in the first week for the month before
15 9 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=monthly_training_emails
50 12 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=saved_report_delivery

# Hourly at :55 — email a saved report again to recipients whose copy failed
55 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=saved_report_retries

# Daily at 3:00 AM — message history cleanup (delete records older than 90 days)
0 3 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=message_history_cleanup

# Daily at 7:00 AM — recurring event series end reminders (6 months prior)
0 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=series_end_reminders

# Daily at 2:30 AM — extend rolling recurring event series (12-month horizon)
30 2 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=rolling_recurrence_extend

# Every 30 minutes — auto-sync external training providers (Vector Solutions, etc.)
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=external_training_auto_sync

# Every 30 minutes — auto-sync Salesforce for orgs with auto-sync enabled
*/30 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=salesforce_auto_sync

# Every 5 minutes — publish events to connected Google Calendar / Outlook calendars (no-op unless CALENDAR_SYNC_ENABLED)
*/5 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=calendar_sync

# Every 15 minutes — election lifecycle: auto-open flagged drafts, auto-close overdue elections, pre-close non-voter reminders
*/15 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=election_lifecycle

# Daily at 4:45 AM — recover PayPal store payments the webhook never recorded
45 4 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=paypal_capture_backfill

# Hourly at :35 — read linked Zeffy campaigns' payments into donations, event revenue and dues
35 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=zeffy_payment_sync
40 3 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=outside_database_pull

# Daily at 8:10 AM — remind budget-line owners before a draft year's request deadline
10 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=budget_request_reminders

# Daily at 8:15 AM — email the Treasurer when a fiscal year's start or year-end close is due
15 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=fiscal_year_due_reminders

# Daily at 8:20 AM — remind about grant compliance tasks and pledges coming due, and tell fundraising managers of donor names waiting for review
20 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=grant_reminders

# Daily at 8:25 AM — email quarterly statements for cash advances on the periodic method
25 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=advance_statements

# Daily at 8:30 AM — lapse reimbursement requests past their completion deadline; remind members 14 days before it
30 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=reimbursement_request_deadlines

# Daily at 8:40 AM — record members who left during a reimbursement service commitment; email the finance office what they owe
40 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=reimbursement_commitment_departures
-----------------------------------------------------
"""

import copy
import html as _html
import time
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from loguru import logger
from sqlalchemy import and_, func, inspect, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.constants import position_slugs_for_offices
from app.core.error_reporting import persist_task_error_log
from app.core.utils import safe_error_detail
from app.models.call_tracking import CallTrackingMode
from app.models.event import (
    EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS,
    default_reminder_target,
)
from app.models.inventory import MEDICAL_ITEM_TYPES
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.schemas.reminder_limits import MAX_REMINDER_LEAD_HOURS
from app.services.call_tracking_service import CallTrackingService
from app.services.email_policy import (
    DepartmentRequired,
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import _redact_email
from app.services.scheduling_module_config_service import department_seat_labels
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.shift_wording import shift_wording
from app.services.suspension_policy import SuspensionPolicy
from app.utils.counted import counted
from app.utils.email_providers import stored_email_section
from app.utils.hours import hours_from_minutes
from app.utils.org_timezone import (
    org_today,
    resolve_scheduling_timezone,
    scheduling_timezone,
    to_local,
    today_in,
)
from app.utils.positions import position_label
from app.utils.sql_results import rows_affected
from app.utils.sql_search import LIKE_ESCAPE_CHAR


async def _org_todays(db: AsyncSession) -> Dict[str, date]:
    """Today's date for every organization, each on its own calendar.

    For a job that sweeps every department in one query: the container's
    date is UTC, which is already tomorrow for a US department every
    evening, so a single "today" would be wrong for somebody at any hour.
    """
    result = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    return {str(org.id): org_today(org) for org in result.scalars().all()}


def _resolve_event_reminder_target(event: Any) -> str:
    """Return the stored audience, retaining legacy mandatory-event behavior."""
    return getattr(event, "reminder_target", None) or default_reminder_target(
        event.is_mandatory
    )


def _rollup_call_types(call_types: List[str]) -> List[tuple[str, int]]:
    """Group a member's per-call incident types into (type, count) pairs.

    The end-of-shift summary receives one entry per call, so a shift of ten
    EMS runs listed "EMS" ten times. Most frequent first; ties keep the order
    the types were first seen, so the result is stable for a given shift.
    """
    counts: Dict[str, int] = {}
    for call_type in call_types:
        counts[call_type] = counts.get(call_type, 0) + 1
    return sorted(counts.items(), key=lambda item: -item[1])


def _format_call_type_rollup(rollup: List[tuple[str, int]]) -> str:
    """Plain-text form of a call-type rollup, e.g. ``10 EMS, 2 Fire``."""
    return ", ".join(f"{count} {name}" for name, count in rollup)


# Schedule definitions (for documentation and frontend display)
SCHEDULE = {
    "election_lifecycle": {
        "description": (
            "Auto-open flagged draft elections at their start date, "
            "auto-close open elections past their end date (finalizing "
            "results, runoffs, and the anonymous-election IP/salt purge), "
            "and send the one automatic pre-close non-voter reminder"
        ),
        "frequency": "every 15 minutes",
        "recommended_time": "*/15",
        "cron": "*/15 * * * *",
    },
    "leave_ending_reminders": {
        "description": (
            "Email a member, and the officers who manage leave if the "
            "department copies them, the department's chosen number of days "
            "before a leave of absence ends"
        ),
        "frequency": "daily",
        "recommended_time": "07:20",
        "cron": "20 7 * * *",
    },
    "leave_request_upkeep": {
        "description": (
            "Settle leave requests whose decision rule is already met (an "
            "approver who stepped down can leave one decided), then remind "
            "approvers who have not decided a request three days after it was "
            "made, and weekly after that"
        ),
        "frequency": "daily",
        "recommended_time": "07:35",
        "cron": "35 7 * * *",
    },
    "open_ended_leave_digest": {
        "description": (
            "Once a month, email the officers who manage leave a list of "
            "leaves with no end date that began six or more months ago"
        ),
        "frequency": "daily (sends monthly)",
        "recommended_time": "07:25",
        "cron": "25 7 * * *",
    },
    "cert_expiration_alerts": {
        "description": "Send tiered certification expiration alerts (90/60/30/7-day + expired escalation)",
        "frequency": "daily",
        "recommended_time": "06:00",
        "cron": "0 6 * * *",
    },
    "medical_screening_expiry_reminders": {
        "description": (
            "Email members before a medical screening falls due "
            "(90/60/30/7-day tiers, once per tier per screening)"
        ),
        "frequency": "daily",
        "recommended_time": "06:15",
        "cron": "15 6 * * *",
    },
    "screening_awaiting_reminders": {
        "description": (
            "Email whoever manages medical screening the visits still without "
            "the doctor's answer after 30 days, and every 30 days after that"
        ),
        "frequency": "daily",
        "recommended_time": "06:25",
        "cron": "25 6 * * *",
    },
    "medical_clearance_digest": {
        "description": (
            "Email medical screening viewers the members in medical-gated "
            "seats over the next 14 days who will not be cleared on the day "
            "(once a day per recipient)"
        ),
        "frequency": "daily",
        "recommended_time": "06:20",
        "cron": "20 6 * * *",
    },
    "medical_screening_appointment_reminders": {
        "description": (
            "Email members and applicants the day before a medical "
            "screening they are scheduled for, or that morning when it was "
            "booked too late for that (once per appointment date); sends "
            "only between 06:00 and 12:00 on each department's clock"
        ),
        "frequency": "hourly check, sent in the department's morning",
        "recommended_time": "every hour",
        "cron": "20 * * * *",
    },
    "struggling_member_check": {
        "description": "Detect members falling behind on training programs and send notifications",
        "frequency": "weekly",
        "recommended_time": "Monday 07:00",
        "cron": "0 7 * * 1",
    },
    "enrollment_deadline_warnings": {
        "description": "Warn members approaching enrollment completion deadlines",
        "frequency": "daily",
        "recommended_time": "07:30",
        "cron": "30 7 * * *",
    },
    "program_requirement_deadlines": {
        "description": (
            "Email members a program's due-date reminders, then one overdue "
            "notice, for requirements with a due-after-enrollment deadline"
        ),
        "frequency": "daily",
        "recommended_time": "07:15",
        "cron": "15 7 * * *",
    },
    "program_milestones": {
        "description": (
            "Announce training-program milestones that members have met — "
            "chiefly ones waiting on a course, whose records arrive by paths "
            "that do not check milestones themselves (once per milestone and "
            "enrollment — safe to run at any frequency)"
        ),
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "enrollment_expiry": {
        "description": "Expire training-program enrollments whose completion deadline has passed",
        "frequency": "daily",
        "recommended_time": "05:15",
        "cron": "15 5 * * *",
    },
    "evaluation_credit_retry": {
        "description": (
            "Recompute training-program evaluation credit for the shifts and "
            "outside shifts whose last recompute failed"
        ),
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "40 * * * *",
    },
    "recert_resets": {
        "description": "Reset training-program enrollments whose recertification deadline has passed, starting each a fresh certification cycle",
        "frequency": "daily",
        "recommended_time": "05:00",
        "cron": "0 5 * * *",
    },
    "shift_pattern_generation": {
        "description": "Generate upcoming shifts from active patterns for orgs with auto-generation enabled (rolling horizon)",
        "frequency": "daily",
        "recommended_time": "04:00",
        "cron": "0 4 * * *",
    },
    "swap_offer_expiry": {
        "description": (
            "Expire shift-swap offers nobody accepted by the day before the "
            "shift, and tell both members and the duty officer that the seat "
            "is still the offerer's"
        ),
        "frequency": "daily",
        "recommended_time": "05:30",
        "cron": "30 5 * * *",
    },
    "officer_directory_sync": {
        "description": "Refresh each organization's cached office directory so email signature variables ({{president_name}}, {{chief_title}}, ...) follow member record changes",
        "frequency": "daily",
        "recommended_time": "03:30",
        "cron": "30 3 * * *",
    },
    "property_return_reminders": {
        "description": (
            "Email dropped members who still hold department property a 30-day "
            "and then a 90-day return reminder, copying the notify roles. One "
            "reminder per member per run: the latest threshold passed"
        ),
        "frequency": "daily",
        "recommended_time": "07:45",
        "cron": "45 7 * * *",
    },
    "membership_tier_advance": {
        "description": "Auto-advance members to higher membership tiers based on years of service",
        "frequency": "monthly",
        "recommended_time": "1st of month 08:00",
        "cron": "0 8 1 * *",
    },
    "action_item_reminders": {
        "description": (
            "Send bell reminders for action items due within 3 days, 1 day, or "
            "overdue (from meetings and minutes), and email them for items on "
            "meeting records"
        ),
        "frequency": "daily",
        "recommended_time": "07:00",
        "cron": "0 7 * * *",
    },
    "minutes_action_item_reminders": {
        "description": (
            "Email assignees before an action item from adopted minutes is due "
            "and while it is overdue, and send minutes managers a weekly list "
            "of every open item"
        ),
        "frequency": "daily",
        "recommended_time": "07:20",
        "cron": "20 7 * * *",
    },
    "admin_only_folder_digest": {
        "description": (
            "Email full administrators the document folders only they can "
            "open, at most once a week per department while any is listed"
        ),
        "frequency": "daily check, weekly send",
        "recommended_time": "07:25",
        "cron": "25 7 * * *",
    },
    "weekly_security_report": {
        "description": (
            "Email the IT Manager a weekly count of security alerts, "
            "application errors and audit log health, on each department's "
            "chosen day and hour"
        ),
        "frequency": "hourly check, weekly send",
        "recommended_time": "every hour",
        "cron": "0 * * * *",
    },
    "critical_security_alerts": {
        "description": (
            "Email and notify the IT Manager (or the administrators, if "
            "nobody holds the position) when a critical security alert is "
            "raised: once per alert, at most one message every 15 minutes"
        ),
        "frequency": "every minute",
        "recommended_time": "* * * * *",
        "cron": "* * * * *",
    },
    "inventory_notifications": {
        "description": "Process delayed inventory change notifications — consolidate and send one email per member for changes older than 1 hour",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15 * * * *",
        "cron": "*/15 * * * *",
    },
    "event_request_reminders": {
        "description": (
            "Send the outreach request pipeline's pre-event reminders to "
            "requesters, on the day offsets configured in "
            "request_pipeline.email_triggers.days_before_event"
        ),
        "frequency": "daily",
        "recommended_time": "07:00",
        "cron": "0 7 * * *",
    },
    "budget_request_reminders": {
        "description": (
            "Email budget-line owners who still owe a request for a draft "
            "fiscal year, on the department's reminder days before its request "
            "deadline (7 and 1 unless set), with a bell entry too if the "
            "department turned those on (once per member, deadline and "
            "reminder — safe to run more than once a day)"
        ),
        "frequency": "daily",
        "recommended_time": "08:10",
        "cron": "10 8 * * *",
    },
    "fiscal_year_due_reminders": {
        "description": (
            "Email the Treasurers when an adopted fiscal year reaches its "
            "start date or the active one passes its end date (once per "
            "Treasurer, year and date — safe to run more than once a day)"
        ),
        "frequency": "daily",
        "recommended_time": "08:15",
        "cron": "15 8 * * *",
    },
    "evaluation_due_notices": {
        "description": (
            "Email the people an open performance-evaluation step waits on "
            "when it is due soon (the template's reminder days) and once it is "
            "overdue, the overdue notice also to evaluation managers (once per "
            "step and notice — safe to run more than once a day)"
        ),
        "frequency": "daily",
        "recommended_time": "08:20",
        "cron": "20 8 * * *",
    },
    "grant_reminders": {
        "description": (
            "Email grant compliance-task reminders (to the assignee, else the "
            "fundraising.manage holders) from each task's reminder_days_before "
            "and on its due date, and pledge reminders to the fundraising."
            "manage holders 14 days and 1 day before the due date (once per "
            "member, item, due date and reminder — safe to run more than once "
            "a day); and tell the fundraising.manage holders how many donor "
            "names are waiting for review before a campaign can show them on "
            "the public website (once per member and name)"
        ),
        "frequency": "daily",
        "recommended_time": "08:20",
        "cron": "20 8 * * *",
    },
    "reimbursement_request_deadlines": {
        "description": (
            "Lapse approved reimbursement requests whose completion claim was "
            "not sent by the deadline after the course end date, releasing "
            "what they still hold on the budget, and email the member 14 days "
            "before the deadline (once per request and deadline — safe to run "
            "more than once a day)"
        ),
        "frequency": "daily",
        "recommended_time": "08:30",
        "cron": "30 8 * * *",
    },
    "reimbursement_commitment_departures": {
        "description": (
            "Record each member who left (dropped, deceased or archived) "
            "during the service commitment on a reimbursement request: close "
            "the request, release what it still holds, work out what they owe "
            "back by the type's repayment rule, and email the finance office "
            "(once per request — safe to run more than once a day)"
        ),
        "frequency": "daily",
        "recommended_time": "08:40",
        "cron": "40 8 * * *",
    },
    "advance_statements": {
        "description": (
            "Email the holder of each outstanding cash advance on the "
            "periodic-statement method its quarterly statement, once the "
            "quarter has ended on the department's calendar (once per advance "
            "and quarter, unique in advance_statements — safe to run more "
            "than once a day)"
        ),
        "frequency": "daily",
        "recommended_time": "08:25",
        "cron": "25 8 * * *",
    },
    "prospect_attendance_advance": {
        "description": (
            "Advance prospective members off a meeting stage once the event "
            "they attended is far enough past its end to count as settled, "
            "for the events nobody finalizes (the finalize flow advances them "
            "immediately when somebody does); also records a missed meeting "
            "and links the applicant to the next one"
        ),
        "frequency": "daily",
        "recommended_time": "05:30",
        "cron": "30 5 * * *",
    },
    "event_reminders": {
        "description": "Send email and in-app reminders for upcoming events based on each event's reminder_schedule setting",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "post_event_validation": {
        "description": "Notify event organizers to validate attendance and timing after their event ends",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "apparatus_seat_request_lapse": {
        "description": (
            "Decline seat requests on apparatus nights that nobody answered "
            "before the night started, was cancelled or was finalized, and "
            "email each member that their request lapsed"
        ),
        "frequency": "every 15 minutes",
        "recommended_time": "*/15",
        "cron": "*/15 * * * *",
    },
    "guest_headcount_reminders": {
        "description": (
            "Email and notify the organizer, alternate or creator holding "
            "events.manage, and the Community Outreach Managers, of an "
            "outreach event that ended the configured days ago (one by "
            "default) still missing its guest headcount or How it went, once "
            "per event, for events ended in the last 14 days"
        ),
        "frequency": "daily",
        "recommended_time": "07:40",
        "cron": "40 7 * * *",
    },
    "outreach_unfilled_roles_reminders": {
        "description": (
            "Email and notify the organizers and Community Outreach Managers "
            "of an outreach event starting within the configured days (three "
            "by default) whose signup sheet still has essential roles open, "
            "once per event date"
        ),
        "frequency": "daily",
        "recommended_time": "07:50",
        "cron": "50 7 * * *",
    },
    "outreach_feedback_reminders": {
        "description": (
            "Email an outreach requester who has not answered the department's "
            "feedback form, once, three days after their request was completed, "
            "for requests completed in the last 14 days"
        ),
        "frequency": "daily",
        "recommended_time": "10:10",
        "cron": "10 10 * * *",
    },
    "training_approval_reminders": {
        "description": (
            "Email the training officers when a training session's sign-off "
            "has waited 7 days for a decision, and once more at 14 days; "
            "stamped per approval so a re-run sends nothing new"
        ),
        "frequency": "daily",
        "recommended_time": "07:50",
        "cron": "50 7 * * *",
    },
    "post_shift_validation": {
        "description": "Notify shift officers to validate attendance and timing after their shift ends",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "shift_reminders": {
        "description": "Send start-of-shift reminders with equipment checklists to assigned members",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "equipment_occasion_recording": {
        "description": "Record which equipment checklists each started shift owes, so later edits to a checklist do not change past results",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15 * * * *",
        "cron": "*/15 * * * *",
    },
    "end_of_shift_checklist_reminders": {
        "description": "Remind assigned members to complete end-of-shift equipment checklists before their shift ends",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "audit_log_archival": {
        "description": "Archive old audit logs: create integrity checkpoint, verify chain, and export summary. Logs older than 90 days are checkpointed for long-term HIPAA compliance retention.",
        "frequency": "weekly",
        "recommended_time": "Sunday 02:00",
        "cron": "0 2 * * 0",
    },
    "audit_chain_seal": {
        "description": "Seal committed audit-log rows onto the hash chain (order, previous_hash, current_hash). Rows are normally sealed right after the commit that wrote them; this is the backstop for any that commit-time sealing missed.",
        "frequency": "every minute",
        "recommended_time": "* * * * *",
        "cron": "* * * * *",
    },
    "audit_log_ship": {
        "description": "Ship new audit log entries to the off-host collector configured via AUDIT_SHIP_WEBHOOK_URL (HMAC-signed NDJSON batches). No-op when not configured.",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "retention_enforcement": {
        "description": "Apply org-configured records-retention schedules (message history, notification logs, form submissions) plus platform-level blocked-attempt telemetry. Classes and floors defined in retention_service.py.",
        "frequency": "daily",
        "recommended_time": "03:30",
        "cron": "30 3 * * *",
    },
    "self_report_attachment_retention": {
        "description": "Delete self-reported training certificate files once a decided submission is older than the department's retention period (self-report settings). Departments that never set one keep files indefinitely.",
        "frequency": "daily",
        "recommended_time": "03:45",
        "cron": "45 3 * * *",
    },
    "crr_resident_details_retention": {
        "description": "Clear the resident address, name, phone, email and notes from CRR activities older than the department's retention period (CRR Catalogue settings, 24 months by default). The ZIP code, city, state, county and counts are kept for audit.",
        "frequency": "daily",
        "recommended_time": "03:55",
        "cron": "55 3 * * *",
    },
    "youth_firesetter_retention": {
        "description": "Clear the child's first name and age, the guardian's contact and the notes from juvenile firesetter intervention cases closed longer ago than the department's retention period (24 months by default). The referral and close dates, the codes and the sessions are kept, so the counts stay.",
        "frequency": "daily",
        "recommended_time": "04:05",
        "cron": "5 4 * * *",
    },
    "attendance_waiver_attachment_retention": {
        "description": "Delete documents filed with attendance waiver requests once the request has been closed (decided, withdrawn or voided) for longer than the department's retention period (the waiver policy's attachment_retention_days, a year by default). The request and its decision log are kept.",
        "frequency": "daily",
        "recommended_time": "03:50",
        "cron": "50 3 * * *",
    },
    "attendance_waiver_expiry": {
        "description": "Close attendance waiver requests (training sessions and business meetings) still undecided seven days after the session (owner decision 2026-11-13): never before the latest submission deadline a department can choose. The member is notified in-app and by email; the session counts as missed.",
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "35 * * * *",
    },
    "attendance_waiver_closing_reminders": {
        "description": "Warn the people who decide attendance waiver requests (training sessions and business meetings) about pending requests that will close undecided: a list two days before a request's last open day and another on that day (owner decision 2026-12-15), from 08:00 on the department's clock. One email and one in-app notice per decider for each list, under Training duties or Event duties. A request waiting on the member to confirm a moved session, or made inside the window, is left out. On the last day the Chief (and, for a meeting, the President) is told of any request still undecided (one made that day is told by attendance_waiver_escalations five minutes after it is filed), unless it is their own or they were already sent it. The member whose request waits on them (an officer's question, or a moved session to confirm) gets the same two reminders, in-app and by email. Once per request per warning.",
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "40 * * * *",
    },
    "attendance_waiver_escalations": {
        "description": "Tell the Chief (and, for a business meeting, the President) about an attendance waiver request made on or after its warning day once it has stayed pending for five minutes, at any hour (owner decision 2026-12-20). A member who withdraws and asks again inside the five minutes restarts the wait, so the officers are told once, about the request that stands; one withdrawn inside it is never mentioned. A request that closes sooner is told at filing. Not when the request is their own or they already decide it. Once per request.",
        "frequency": "every minute",
        "recommended_time": "* * * * *",
        "cron": "* * * * *",
    },
    "attendance_waiver_decline_reminders": {
        "description": "Remind members who answered Not going to a training session or business meeting that counts against them, and have not asked to be excused, 24 hours before the request deadline, or at once for a later decline (owner decisions 2026-11-29 and 2026-11-30). Once per member per session, in-app and by email under Training reminders or Event reminders. Nothing for a department whose waiver policy is off.",
        "frequency": "every 15 minutes",
        "recommended_time": "every 15 minutes",
        "cron": "*/15 * * * *",
    },
    "stored_file_malware_scan": {
        "description": "Malware-scan files and images stored before upload scanning covered them (owner decision 2026-11-01), a bounded batch per run, until each has been scanned once. Does nothing while CLAMAV_ENABLED is false; an infected file is removed and audited as upload_malware_detected.",
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "20 * * * *",
    },
    "pending_file_deletions": {
        "description": "Remove the stored files a permanent member delete queued and could not remove right after its commit (a crash, an unreachable remote store). Checks every file's references again first and keeps one another row names; a row that keeps failing stays queued and is retried every hour.",
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "50 * * * *",
    },
    "scheduled_emails": {
        "description": "Process pending scheduled emails that are due to be sent",
        "frequency": "every 1 minute",
        "recommended_time": "* * * * *",
        "cron": "* * * * *",
    },
    "storefront_window_lifecycle": {
        "description": "Open/close department-store order windows that reached their scheduled time and send the closing-soon reminder",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15 * * * *",
        "cron": "*/15 * * * *",
    },
    "storefront_payment_reminders": {
        "description": "Email members whose store orders still carry an unpaid balance past the configured grace period",
        "frequency": "daily",
        "recommended_time": "09:00",
        "cron": "0 9 * * *",
    },
    "paypal_capture_backfill": {
        "description": "Recover completed PayPal captures from the last 7 days that the payment webhook never recorded, and match them to store orders",
        "frequency": "daily",
        "recommended_time": "04:45",
        "cron": "45 4 * * *",
    },
    "zeffy_payment_sync": {
        "description": "Read the payments of every linked Zeffy campaign and apply them to their fundraising campaign, fundraising event or dues schedule",
        "frequency": "hourly",
        "recommended_time": "every hour at :35",
        "cron": "35 * * * *",
    },
    "outside_database_pull": {
        "description": "Bring new hours and event sign-ups over from the other application's MySQL database, for departments that turned nightly pulls on",
        "frequency": "daily",
        "recommended_time": "03:40",
        "cron": "40 3 * * *",
    },
    "inventory_low_stock_alerts": {
        "description": "Email inventory officers when another item falls to its reorder point, and weekly while any are at or below it",
        "frequency": "daily",
        "recommended_time": "07:00",
        "cron": "0 7 * * *",
    },
    "inventory_overdue_alerts": {
        "description": "Email each member holding overdue equipment: the day a loan is first found overdue, three days later, then weekly",
        "frequency": "daily",
        "recommended_time": "07:30",
        "cron": "30 7 * * *",
    },
    "nfc_card_tap_purge": {
        "description": "Delete member ID card taps older than each department's retention period (24 months unless the department changed it on the ID Cards page)",
        "frequency": "daily",
        "recommended_time": "03:30",
        "cron": "30 3 * * *",
    },
    "event_rsvp_needs_retention": {
        "description": "Clear the dietary restrictions and accessibility needs members gave on RSVPs to events that ended more than 30 days ago. The RSVPs, and the needs saved on each member's profile, are kept.",
        "frequency": "daily",
        "recommended_time": "04:10",
        "cron": "10 4 * * *",
    },
    "history_position_changes": {
        "description": "Tell the Historian when a rank or office they follow has changed hands, so they can confirm the dates for the history records. One notice for everything new since the last run",
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "20 * * * *",
    },
    "history_import_expiry": {
        "description": "Delete the rows of History roster-import drafts nobody has worked on for 30 days (the import record stays, marked expired)",
        "frequency": "daily",
        "recommended_time": "03:45",
        "cron": "45 3 * * *",
    },
    "inventory_audit_digest": {
        "description": "Email inventory managers a list of shelves overdue for an NFC shelf audit. Checked daily, sent at most once a week per department, and only when something is overdue",
        "frequency": "daily check, weekly send",
        "recommended_time": "08:00",
        "cron": "0 8 * * *",
    },
    "nfpa_retirement_alerts": {
        "description": "Send weekly alerts for PPE approaching NFPA 1851 10-year retirement date (180/90/30-day tiers)",
        "frequency": "weekly",
        "recommended_time": "Monday 08:00",
        "cron": "0 8 * * 1",
    },
    "supply_expiration_alerts": {
        "description": "Send weekly alerts for consumables on apparatus that are expiring, reported used, or short, and the expiring replacement lots held for them, flagging which have no in-date stock behind them",
        "frequency": "weekly",
        "recommended_time": "Monday 07:15",
        "cron": "15 7 * * 1",
    },
    "compliance_auto_reports": {
        "description": "Generate and email scheduled compliance reports (monthly on configured day, yearly on Jan 1)",
        "frequency": "daily",
        "recommended_time": "06:30",
        "cron": "30 6 * * *",
    },
    "compliance_member_notices": {
        "description": "Email members training-requirement reminders on the department's configured days before each deadline, and a notice when they fall out of compliance (Compliance configuration > Notifications)",
        "frequency": "daily",
        "recommended_time": "13:40",
        "cron": "40 13 * * *",
    },
    "clearance_watch": {
        "description": "Warn members before something they need to staff shifts lapses, propose those past their grace period to the officers who confirm clearance, and tell those officers when a member has fixed what held them (Clearance to Staff settings)",
        "frequency": "daily",
        "recommended_time": "05:50",
        "cron": "50 5 * * *",
    },
    "monthly_training_emails": {
        "description": "Email last month's training summary to each member, the out-of-compliance report to the training officer, and members past a requirement's escalation limit to the chief (first week of the month; Compliance configuration > Monthly emails)",
        "frequency": "daily",
        "recommended_time": "09:15",
        "cron": "15 9 * * *",
    },
    "event_count_reminders": {
        "description": "Email members who have not yet met an event attendance requirement (such as community outreach) their count and the events that counted, in the first week of each quarter, for requirements the department set to send reminders",
        "frequency": "daily",
        "recommended_time": "09:20",
        "cron": "20 9 * * *",
    },
    "saved_report_delivery": {
        "description": "Email each scheduled saved report that is due today: a summary and a link, sent only to recipients the PII gate allows",
        "frequency": "daily",
        "recommended_time": "12:50",
        "cron": "50 12 * * *",
    },
    "saved_report_retries": {
        "description": "Email a scheduled saved report again to the recipients whose copy was not accepted, hourly and up to three times",
        "frequency": "hourly",
        "recommended_time": "every hour at :55",
        "cron": "55 * * * *",
    },
    "message_history_cleanup": {
        "description": "Delete message history records older than 90 days to prevent unbounded table growth",
        "frequency": "daily",
        "recommended_time": "03:00",
        "cron": "0 3 * * *",
    },
    "publish_scheduled_messages": {
        "description": "Publish and escalate department messages whose scheduled send time has arrived",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15",
        "cron": "*/15 * * * *",
    },
    "sync_standing_messages": {
        "description": "Give standing department messages to members who have joined since they were published, and stop counting members who have left",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15",
        "cron": "*/15 * * * *",
    },
    "recover_stranded_message_deliveries": {
        "description": "Re-deliver department messages whose per-recipient claims were left pending by an interrupted worker",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30",
        "cron": "*/30 * * * *",
    },
    "retry_message_deliveries": {
        "description": "Retry department message emails and texts that failed or were held back by the hourly limit (up to 5 retries, 5 to 80 minutes apart)",
        "frequency": "every 5 minutes",
        "recommended_time": "*/5",
        "cron": "*/5 * * * *",
    },
    "series_end_reminders": {
        "description": "Send email reminders 6 months before recurring event series end dates",
        "frequency": "daily",
        "recommended_time": "07:00",
        "cron": "0 7 * * *",
    },
    "rolling_recurrence_extend": {
        "description": "Extend rolling recurring event series to maintain a 12-month horizon",
        "frequency": "daily",
        "recommended_time": "02:30",
        "cron": "30 2 * * *",
    },
    "shift_auto_checkout": {
        "description": "Send checkout reminders when shifts end, then auto-checkout members 30 minutes after shift end if still checked in",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15 * * * *",
        "cron": "*/15 * * * *",
    },
    "end_of_shift_summary": {
        "description": "Send each member who attended a shift an end-of-shift summary (email + in-app) with hours, calls, and a link to their completion report",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "trainee_report_escalation": {
        "description": "Escalate shift completion reports awaiting trainee acknowledgment beyond the configured window (default 7 days)",
        "frequency": "daily",
        "recommended_time": "08:00",
        "cron": "0 8 * * *",
    },
    "external_training_auto_sync": {
        "description": "Sync training records from external providers (Vector Solutions, etc.) that have auto-sync enabled and are due",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "salesforce_auto_sync": {
        "description": "Push/pull Salesforce for organizations with auto-sync enabled, per each org's sync direction (members, training, events, and inbound contacts)",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "quickbooks_sync": {
        "description": "Post paid purchase requests, issued checks and paid expense reports to each connected QuickBooks Online company as Purchases, retrying failures with backoff (one posting per payment and Intuit's requestid, so a second run posts nothing twice; no-op unless QBO_CLIENT_ID, QBO_CLIENT_SECRET and QBO_REDIRECT_URI are set)",
        "frequency": "every 5 minutes",
        "recommended_time": "*/5 * * * *",
        "cron": "*/5 * * * *",
    },
    "calendar_sync": {
        "description": "Publish department events to each connected Google Calendar or Outlook integration's calendar: create, update and delete what changed, retrying failures with backoff (no-op unless CALENDAR_SYNC_ENABLED)",
        "frequency": "every 5 minutes",
        "recommended_time": "*/5 * * * *",
        "cron": "*/5 * * * *",
    },
    "mark_overdue_dues": {
        "description": "Persist the overdue status on fully-unpaid member dues past their due date (the dues screens already report them as overdue)",
        "frequency": "daily",
        "recommended_time": "06:00",
        "cron": "0 6 * * *",
    },
    "dues_late_fees": {
        "description": "Charge a dues schedule's late fee, once, on member dues still unpaid after the due date plus the grace period (schedules saved since 2026-11-01 only)",
        "frequency": "daily",
        "recommended_time": "06:00",
        "cron": "0 6 * * *",
    },
    "dues_reminders": {
        "description": "Email members whose dues fall due within a week, and once when they become overdue (optional 'Your dues' email kind; at most once per dues record and kind)",
        "frequency": "daily",
        "recommended_time": "09:00",
        "cron": "0 9 * * *",
    },
    "mark_overdue_maintenance": {
        "description": "Flag incomplete apparatus/facility maintenance past its due date as overdue (the stored flag is otherwise never recomputed over time)",
        "frequency": "daily",
        "recommended_time": "06:00",
        "cron": "0 6 * * *",
    },
    "directory_account_departure_check": {
        "description": (
            "Re-suspend any departed member's Google Workspace or Microsoft 365 "
            "account that was turned back on in the directory, and record it "
            "for the administrators' morning email"
        ),
        "frequency": "daily",
        "recommended_time": "07:28",
        "cron": "28 7 * * *",
    },
    "outside_database_conflicts": {
        "description": (
            "Email the IT Manager the records that differ between the other "
            "application's MySQL database and The Logbook. At most once a day per "
            "department, and only while one waits for a decision"
        ),
        "frequency": "daily",
        "recommended_time": "07:40",
        "cron": "40 7 * * *",
    },
    "google_workspace_attention_digest": {
        "description": (
            "Email administrators (admin.access) the Google Workspace accounts "
            "waiting over a day: a departed member not yet suspended, an "
            "account never created or left unfinished. At most once a day per "
            "department, and only while one is overdue"
        ),
        "frequency": "daily",
        "recommended_time": "07:35",
        "cron": "35 7 * * *",
    },
    "weather_alert_poll": {
        "description": "Check each department's NWS weather zone for severe and extreme alerts, and show or send new ones as the department chose (dashboard banner, bell, email)",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15 * * * *",
        "cron": "*/15 * * * *",
    },
    "google_workspace_suspension_sync": {
        "description": "Finish Google Workspace and Microsoft 365 suspensions (and their lifting) that a member's departure or return left unsettled, retry failed ones, and retry taking departed members out of their groups and passing on name changes",
        "frequency": "every 15 minutes",
        "recommended_time": "*/15 * * * *",
        "cron": "*/15 * * * *",
    },
    "prospect_follow_up_reminders": {
        "description": (
            "Remind applicants about an unsubmitted follow-up form every seven "
            "days, up to three times, while they are still on its stage. Sent "
            "between 09:00 and 20:00 in the department's timezone, so the task "
            "runs hourly and each reminder goes out in the first run after "
            "09:00 on its day (once per request and reminder — safe to run "
            "more than once an hour)"
        ),
        "frequency": "hourly",
        "recommended_time": "0 * * * *",
        "cron": "0 * * * *",
    },
    "admin_hours_auto_close": {
        "description": "Auto-close admin-hours sessions that exceeded their category's max-hours limit (caps a forgotten clock-in and flags it for review)",
        "frequency": "every 30 minutes",
        "recommended_time": "*/30 * * * *",
        "cron": "*/30 * * * *",
    },
    "reap_expired_sessions": {
        "description": "Delete sign-in session rows 30 days after their refresh token expired (each holds an IP address and browser)",
        "frequency": "daily",
        "recommended_time": "00:45",
        "cron": "45 0 * * *",
    },
    "prune_public_portal_access_log": {
        "description": "Delete public-portal access-log rows older than 90 days, successful and refused alike (each holds a requester's IP address and browser)",
        "frequency": "daily",
        "recommended_time": "01:15",
        "cron": "15 1 * * *",
    },
    "prune_short_link_clicks": {
        "description": "Delete link-shortener click rows older than 365 days (each link's lifetime click total is kept)",
        "frequency": "daily",
        "recommended_time": "01:25",
        "cron": "25 1 * * *",
    },
    "notify_expired_passwords": {
        "description": "Tell members whose password has expired, once, by email and in-app; the API refuses it a grace period later",
        "frequency": "daily",
        "recommended_time": "07:50",
        "cron": "50 7 * * *",
    },
    "expire_ip_exceptions": {
        "description": "Mark approved IP allowlist/blocklist exceptions past their valid_until as expired (nothing else recomputes the stored status)",
        "frequency": "daily",
        "recommended_time": "00:30",
        "cron": "30 0 * * *",
    },
    "membership_inactivity_warnings": {
        "description": "Log inactivity warnings and auto-mark stale prospects inactive once they exceed their pipeline/step inactivity timeout (skips pipelines configured 'never')",
        "frequency": "daily",
        "recommended_time": "06:30",
        "cron": "30 6 * * *",
    },
    "membership_recruitment_reopen": {
        "description": "Re-open recruitment on membership pipelines whose pause has reached its re-opening date, release the applications the pause was holding and email those applicants; also finishes a release that was interrupted. On pipelines still paused with a retention limit, email the membership coordinators about applications kept on file within 7 days of the limit, then make inactive those past it",
        "frequency": "hourly",
        "recommended_time": "every hour",
        "cron": "40 * * * *",
    },
    "membership_auto_purge": {
        "description": "Email the membership coordinators about inactive prospective-member applications due for deletion within 7 days, then permanently delete those inactive longer than their pipeline's Auto-Purge grace period (only pipelines with Auto-Purge on; applications with no recorded inactive date are never purged)",
        "frequency": "daily",
        "recommended_time": "06:45",
        "cron": "45 6 * * *",
    },
}


# Who to tell, per alert domain. Gear and medical stock can be held by
# different officers, so an alert about one must not be addressed only to the
# holder of the other. Alerts that span both domains list both permissions.
GEAR_STOCK_PERMISSIONS = ("inventory.manage",)
MEDICAL_STOCK_PERMISSIONS = ("inventory.manage", "inventory.manage_medical")

# The two stock domains, as they appear in an audience key.
DOMAIN_GEAR = "gear"
DOMAIN_MEDICAL = "medical"

# The positions that own the department's stock. ``inventory.manage`` is also
# seeded on the Chief, Deputy and Assistant Chiefs, the President, the
# Apparatus Officer and the Facilities Manager so they can work in the module,
# and addressing stock alerts by that grant sent every one of them the daily
# low-supplies email (owner decision, 2026-12-15: stock alerts go to the
# Quartermaster and the EMS Supply Officer).
STOCK_OWNER_POSITION_SLUGS: frozenset[str] = frozenset(
    position_slugs_for_offices("quartermaster", "ems_supply_officer")
)


def _position_grants(user: User) -> set[str]:
    granted: set[str] = set()
    for role in user.roles or []:
        granted.update(role.permissions or [])
    return granted


def _stock_owners(users: List[User], permissions: Sequence[str]) -> List[User]:
    """Who hears about stock in the domain ``permissions`` guards.

    The stock-owning positions that hold one of ``permissions`` by name. When
    the department has given none of them the domain, whoever does own it
    (see ``pick_duty_holders``), so an alert is never left with nobody to
    receive it.
    """
    from app.core.permissions import holds_duty, pick_duty_holders

    owners = [
        user
        for user in users
        if any(role.slug in STOCK_OWNER_POSITION_SLUGS for role in user.roles or [])
        and holds_duty(permissions, _position_grants(user))
    ]
    if owners:
        return owners
    return pick_duty_holders(users, permissions, _position_grants)


async def _active_members_with_positions(
    db_session: AsyncSession, organization_id: str
) -> List[User]:
    from sqlalchemy.orm import selectinload

    result = await db_session.execute(
        select(User)
        .where(User.organization_id == organization_id)
        .where(User.is_active.is_(True))
        .options(selectinload(User.roles))
    )
    return list(result.scalars().all())


async def _stock_alert_audiences(
    db_session: AsyncSession,
    organization_id: str,
) -> Dict[frozenset, List[User]]:
    """Group the stock owners by the stock domains each may actually see.

    An alert that spans both domains cannot simply widen its recipient list:
    the body is one rendered table, so adding medical-only officers to a
    mixed low-stock email hands them gear item names, categories and counts
    that the API refuses them by design. Mailing a copy of the data is the
    same disclosure as serving it.

    Returns ``{frozenset({"gear", "medical"}): [...], frozenset({"medical"}):
    [...]}`` so a caller can render one message per audience containing only
    that audience's rows. Someone owning both domains appears once, in the
    two-domain group, and so receives a single complete email rather than two
    partial ones. Each domain's owners come from ``_stock_owners``. Every
    owner is returned, whatever their email choices: the bell copy reaches
    them all, and ``_quartermaster_emails`` picks out who also receives the
    email.
    """
    users = await _active_members_with_positions(db_session, organization_id)
    # The broad grant covers gear, and medical too — a department running one
    # supply line holds only this one.
    gear_ids = {id(u) for u in _stock_owners(users, GEAR_STOCK_PERMISSIONS)}
    medical_ids = {id(u) for u in _stock_owners(users, MEDICAL_STOCK_PERMISSIONS)}

    from app.core.permissions import holds_duty

    audiences: Dict[frozenset, List[User]] = {}
    for user in users:
        domains = set()
        if id(user) in gear_ids:
            domains.add(DOMAIN_GEAR)
            # A named gear grant covers medical as well. A wildcard holder
            # reached gear only because nobody owns it, and medical may well
            # have an owner of its own.
            if holds_duty(GEAR_STOCK_PERMISSIONS, _position_grants(user)):
                domains.add(DOMAIN_MEDICAL)
        if id(user) in medical_ids:
            domains.add(DOMAIN_MEDICAL)
        if domains:
            audiences.setdefault(frozenset(domains), []).append(user)
    return audiences


def _quartermaster_emails(
    users: List[User], department_required: DepartmentRequired
) -> List[str]:
    """The addresses among ``users`` that receive quartermaster duty email."""
    return [
        user.email
        for user in users
        if user.email
        and member_receives_email(
            user.notification_preferences,
            EmailKind.INVENTORY_DUTIES,
            department_required,
        )
    ]


async def _stock_alert_recipients(
    db_session: AsyncSession,
    organization_id: str,
    permissions: tuple[str, ...] = GEAR_STOCK_PERMISSIONS,
) -> list[User]:
    """The members this department put in charge of the stock being alerted on.

    The Quartermaster and EMS Supply Officer who hold the domain's grant, or
    failing them whoever holds it (see ``_stock_owners``). The grant decides
    the domain because departments split the job differently: one runs
    everything through a quartermaster, another gives medical supplies to an
    EMS supply officer.

    ``permissions`` is per-alert and matched as OR. Checking only
    ``inventory.manage`` excluded the ``ems_supply_officer`` role outright — it
    holds ``inventory.manage_medical`` and nothing broader — so the officer
    appointed to own medical stock was the one person guaranteed not to hear
    that it was expiring.

    Matching a scalar ``User.role`` here — as this once did — matched nothing:
    ``User`` carries no such column (roles are the many-to-many ``positions``
    relationship), so every call raised ``AttributeError`` inside the per-org
    guard in ``_for_each_org``, which logged it and moved on. The alerts were
    silently undelivered rather than visibly broken.

    Every owner is returned, whatever their email choices: callers give
    them all a bell copy and email only those ``_quartermaster_emails`` keeps.
    """
    users = await _active_members_with_positions(db_session, organization_id)
    return _stock_owners(users, permissions)


async def _refresh_if_expired(db: AsyncSession, org: Any) -> None:
    """Reload an organization row that a per-org rollback expired.

    Runners that load their organizations before the loop roll the shared
    session back when one org fails, and the rollback expires every instance
    the session holds. Reading an expired attribute on an AsyncSession
    lazy-loads outside the greenlet (MissingGreenlet), so without this every
    org after the first failure failed too. Call it first thing inside the
    per-org ``try`` so a refresh that cannot run is reported against that org
    alone, and have the handler use an id captured before the loop, never the
    row. A no-op on a loaded row and on the plain stand-ins unit tests pass.
    """
    state = inspect(org, raiseerr=False)
    if state is not None and state.expired:
        await db.refresh(org)


async def _for_each_org(
    db: AsyncSession,
    task_name: str,
    callback,
) -> Dict[str, Any]:
    """Run callback(db, org) for each org, collecting results and errors.

    The callback must return an int (count of items processed).

    Deactivated organizations are skipped: every task routed through here sends
    mail, SMS, or push to members, and a decommissioned department must not keep
    receiving them. The filter is ``isnot(False)`` rather than ``== True`` so a
    row whose flag was never populated still counts as active. Nothing sets the
    flag False today, so this is currently a no-op — it keeps the whole task set
    correct the moment an org-deactivation flow exists.
    """
    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())
    # Captured while the rows are loaded, so reporting a failed org never
    # touches a row a rollback expired (see _refresh_if_expired).
    org_ids = [str(org.id) for org in organizations]
    results = []
    total = 0
    rolled_back = False
    for org, org_id in zip(organizations, org_ids):
        # A session rollback expires every loaded instance, these Organization
        # rows included, and an expired attribute cannot lazy-load outside the
        # async context (MissingGreenlet). Without the refresh, the first
        # failing org turned every later org's callback into a failure too.
        # Tolerant in the same way as the rollback below: a session that cannot
        # refresh cannot run the callback either, and that failure is reported
        # per org rather than ending the loop.
        if rolled_back:
            try:
                await db.refresh(org)
            except Exception as e:
                logger.warning(f"{task_name}: could not reload org after rollback: {e}")
        try:
            count = await callback(db, org)
            total += count
        except Exception as e:
            logger.error(f"{task_name} failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, task_name, e)
            results.append({"org_id": org_id, "error": str(e)})
            rolled_back = True
            # The orgs share one session; roll back the failed unit of work so a
            # broken commit doesn't leave the session in a failed state that
            # cascades into every later org's callback.
            try:
                await db.rollback()
            except Exception:
                pass
    return {"task": task_name, "total": total, "errors": results}


async def resolve_check_templates(
    db: AsyncSession,
    organization_id: str,
    apparatus_id: Optional[str],
    check_timing: str,
    shift_template_id: Optional[str] = None,
) -> list:
    """Resolve equipment check templates for a shift, with apparatus fallback.

    The batch counterpart of ``EquipmentCheckService._resolve_templates`` and
    it must agree with it, or a reminder names a different set of checklists
    than the crew is actually shown.

    If the shift came from a ``ShiftTemplate`` that names checklists, those are
    the checklists — the explicit link replaces apparatus resolution rather
    than adding to it. Otherwise fall back to templates assigned directly to
    the apparatus, and then to ones matching its type code.

    ``check_timing`` still filters an explicitly linked set: the link carries
    no timing, ``EquipmentCheckTemplate`` does, so an end-of-shift reminder
    names only the linked checklists that are end-of-shift ones.
    """
    from app.models.apparatus import EquipmentCheckTemplate
    from app.models.training import ShiftTemplateEquipmentCheck
    from app.utils.apparatus_ref import resolve_apparatus_ref

    if shift_template_id:
        linked_result = await db.execute(
            select(EquipmentCheckTemplate)
            .join(
                ShiftTemplateEquipmentCheck,
                ShiftTemplateEquipmentCheck.equipment_check_template_id
                == EquipmentCheckTemplate.id,
            )
            .where(
                ShiftTemplateEquipmentCheck.shift_template_id == str(shift_template_id),
                ShiftTemplateEquipmentCheck.organization_id == str(organization_id),
                EquipmentCheckTemplate.organization_id == str(organization_id),
                EquipmentCheckTemplate.check_timing == check_timing,
                EquipmentCheckTemplate.is_active.is_(True),
            )
            .order_by(ShiftTemplateEquipmentCheck.sort_order)
        )
        linked = list(linked_result.scalars().all())
        if linked:
            return linked
        # An explicit link set that yields nothing for *this timing* is not a
        # reason to fall back: the officer named the checklists, and the
        # apparatus default is not a substitute for them. Only a template with
        # no links at all falls through.
        has_any = await db.execute(
            select(ShiftTemplateEquipmentCheck.id)
            .where(
                ShiftTemplateEquipmentCheck.shift_template_id == str(shift_template_id),
                ShiftTemplateEquipmentCheck.organization_id == str(organization_id),
            )
            .limit(1)
        )
        if has_any.scalar_one_or_none() is not None:
            return []

    if not apparatus_id:
        return []

    tmpl_result = await db.execute(
        select(EquipmentCheckTemplate)
        .where(EquipmentCheckTemplate.organization_id == str(organization_id))
        .where(EquipmentCheckTemplate.apparatus_id == str(apparatus_id))
        .where(EquipmentCheckTemplate.check_timing == check_timing)
        .where(EquipmentCheckTemplate.is_active.is_(True))
        .order_by(EquipmentCheckTemplate.sort_order)
    )
    templates = list(tmpl_result.scalars().all())

    if templates:
        return templates

    # Fall back to apparatus-type templates. The type is read the way
    # EquipmentCheckService._resolve_templates reads it, through
    # resolve_apparatus_ref, which knows both apparatus tables. Looking in the
    # full Apparatus table alone found no type for a BasicApparatus id, added
    # no type filter, and named every type-level checklist with this timing.
    # No type means no type-level checklist, as in the service.
    ref = await resolve_apparatus_ref(db, apparatus_id, organization_id)
    type_slug = ref.type_slug
    if not type_slug:
        return []
    type_result = await db.execute(
        select(EquipmentCheckTemplate)
        .where(EquipmentCheckTemplate.organization_id == str(organization_id))
        .where(EquipmentCheckTemplate.apparatus_id.is_(None))
        .where(EquipmentCheckTemplate.apparatus_type == type_slug)
        .where(EquipmentCheckTemplate.check_timing == check_timing)
        .where(EquipmentCheckTemplate.is_active.is_(True))
        .order_by(EquipmentCheckTemplate.sort_order)
    )
    return list(type_result.scalars().all())


async def run_leave_ending_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind members whose leave of absence is about to end.

    Each reminder is claimed per leave and end date before it is sent
    (leave_workflow_notices), so a second run in a day sends nothing.
    """
    from app.services.leave_workflow_notices import send_leave_ending_reminders

    return await _for_each_org(
        db, "leave_ending_reminders", send_leave_ending_reminders
    )


async def run_leave_request_upkeep(db: AsyncSession) -> Dict[str, Any]:
    """Settle leave requests the rule already decides, then remind approvers.

    Each reminder is claimed per request and reminder number, so a second
    run in a day sends nothing; a settled request is locked while it is
    decided, as a vote is.
    """
    from app.services.leave_workflow_notices import run_request_upkeep

    return await _for_each_org(db, "leave_request_upkeep", run_request_upkeep)


async def run_open_ended_leave_digest(db: AsyncSession) -> Dict[str, Any]:
    """Send the officers the month's list of long-running open-ended leaves.

    Runs daily and sends once a month: the digest is claimed per month, so
    the first run of each month sends it and the rest find the claim.
    """
    from app.services.leave_workflow_notices import send_open_ended_leave_digest

    return await _for_each_org(
        db, "open_ended_leave_digest", send_open_ended_leave_digest
    )


async def run_cert_expiration_alerts(db: AsyncSession) -> Dict[str, Any]:
    """Run certification expiration alerts for all organizations.

    The org's TRAINING_EXPIRY notification rule gates these, but the check
    lives inside ``CertAlertService.process_alerts`` rather than here: two
    other entry points reach that method directly (the per-org and all-orgs
    training endpoints), and a gate on this task alone would leave the trigger
    reported as enforced while those routes still sent the alerts.
    """
    from app.services.cert_alert_service import CertAlertService

    async def _process(db_session, org):
        service = CertAlertService(db_session)
        result = await service.process_alerts(org.id)
        return result.get("alerts_sent", 0)

    return await _for_each_org(db, "cert_expiration_alerts", _process)


async def run_medical_screening_expiry_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Email members before a screening falls due (W71b-4).

    The module switch and the MEDICAL_SCREENING_EXPIRY rule are checked in
    ``ScreeningReminderService.process_reminders``; a second daily run is a
    no-op through ``screening_reminder_sends``' unique key.
    """
    from app.services.screening_reminder_service import ScreeningReminderService

    async def _process(db_session, org):
        result = await ScreeningReminderService(db_session).process_reminders(org.id)
        return result.get("reminders_sent", 0)

    return await _for_each_org(db, "medical_screening_expiry_reminders", _process)


async def run_screening_awaiting_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Visits waiting on the doctor for 30 days or more. A second run sends
    nothing, through ``screening_awaiting_reminder_sends``' unique key.
    """
    from app.services.screening_awaiting_reminders import send_awaiting_reminders

    return await _for_each_org(
        db, "screening_awaiting_reminders", send_awaiting_reminders
    )


async def run_medical_clearance_digest(db: AsyncSession) -> Dict[str, Any]:
    """Email medical screening viewers who in a gated seat will not be cleared.

    The module switch, the MEDICAL_CLEARANCE_DIGEST rule and the seat gate are
    checked in ``MedicalClearanceDigestService.send_digest``; a second run the
    same day is a no-op through ``medical_clearance_digest_sends``' unique key.
    """
    from app.services.medical_clearance_digest_service import (
        MedicalClearanceDigestService,
    )

    async def _process(db_session, org):
        result = await MedicalClearanceDigestService(db_session).send_digest(org.id)
        return result.get("digests_sent", 0)

    return await _for_each_org(db, "medical_clearance_digest", _process)


async def run_medical_screening_appointment_reminders(
    db: AsyncSession,
) -> Dict[str, Any]:
    """Email the day before a scheduled screening (owner, 2026-12-05).

    Members and, since 2026-12-07, applicants still in the pipeline. Since
    2026-12-07 the same run also reminds on the day an appointment that missed
    its day-before reminder, for one booked after the previous run.

    The module switch and the template's on/off switch are checked in
    ``ScreeningAppointmentReminderService.process_reminders``; a second run
    the same day is a no-op through
    ``screening_appointment_reminder_sends``' unique key.
    """
    from app.services.screening_appointment_reminder_service import (
        ScreeningAppointmentReminderService,
    )

    async def _process(db_session, org):
        result = await ScreeningAppointmentReminderService(
            db_session
        ).process_reminders(org.id)
        return result.get("reminders_sent", 0)

    return await _for_each_org(db, "medical_screening_appointment_reminders", _process)


async def run_struggling_member_check(db: AsyncSession) -> Dict[str, Any]:
    """Detect members falling behind and send notifications."""
    from app.services.struggling_member_service import StrugglingMemberService

    async def _process(db_session, org):
        service = StrugglingMemberService(db_session)
        result = await service.detect_and_notify(str(org.id))
        return result.get("members_flagged", 0)

    return await _for_each_org(db, "struggling_member_check", _process)


async def run_enrollment_deadline_warnings(db: AsyncSession) -> Dict[str, Any]:
    """Send deadline warnings for approaching enrollment deadlines."""
    from app.services.struggling_member_service import StrugglingMemberService

    async def _process(db_session, org):
        service = StrugglingMemberService(db_session)
        result = await service.send_deadline_warnings(str(org.id))
        return result.get("warnings_sent", 0)

    return await _for_each_org(db, "enrollment_deadline_warnings", _process)


async def run_program_requirement_deadlines(db: AsyncSession) -> Dict[str, Any]:
    """Per-requirement due-date reminders and overdue notices.

    Daily, beside the enrollment warning: each notice is recorded
    against the due date it was sent for, so running every day sends each
    step of the program's ramp once and never repeats one.
    """
    from app.services.program_requirement_deadlines import (
        send_requirement_deadline_notices,
    )

    async def _process(db_session, org):
        result = await send_requirement_deadline_notices(db_session, org.id)
        return result.get("warnings_sent", 0) + result.get("overdue_sent", 0)

    return await _for_each_org(db, "program_requirement_deadlines", _process)


async def run_program_milestones(db: AsyncSession) -> Dict[str, Any]:
    """Record and announce milestones members now meet.

    Idempotent per (milestone, enrollment): the achievement row is unique on
    the pair and committed before anything is sent (program_milestones).
    """
    from app.services.program_milestones import sweep_organization

    async def _process(db_session, org):
        return await sweep_organization(db_session, org.id)

    return await _for_each_org(db, "program_milestones", _process)


async def run_enrollment_expiry(db: AsyncSession) -> Dict[str, Any]:
    """Expire every enrollment whose completion deadline has passed.

    Daily: an expiry is a state change the member and their officers act on,
    and a weekly run would leave someone reading "active, 6 days overdue".
    The read-time check in the progress endpoint only catches enrollments
    somebody opens; this covers the rest.
    """
    from app.services.training_program_service import TrainingProgramService

    async def _process(db_session, org):
        count, _ = await TrainingProgramService(db_session).run_due_expirations(org.id)
        return count

    return await _for_each_org(db, "enrollment_expiry", _process)


async def run_evaluation_credit_retry(db: AsyncSession) -> Dict[str, Any]:
    """Put evaluation credit right where bringing it into line failed (SCH2-95).

    Safe to run twice: credit is recomputed from the shift's state at the time,
    and an occasion whose failure a run has covered is not taken up again.
    """
    from app.services.evaluation_credit_retry import retry_failed_resyncs

    async def _process(db_session, org):
        return await retry_failed_resyncs(db_session, org.id)

    return await _for_each_org(db, "evaluation_credit_retry", _process)


async def run_shift_pattern_generation(db: AsyncSession) -> Dict[str, Any]:
    """Keep active shift patterns generating shifts ahead of time.

    For each org with ``scheduling.auto_generate_enabled``, generates shifts
    from every active pattern out to the configured horizon. Idempotent — the
    generator skips shifts that already exist — so shifts appear on a rolling
    basis without anyone pressing "generate".
    """
    from app.services.scheduling_service import SchedulingService

    async def _process(db_session, org):
        sched = (org.settings or {}).get("scheduling", {})
        if not sched.get("auto_generate_enabled"):
            return 0
        weeks = sched.get("auto_generate_weeks", 4)
        service = SchedulingService(db_session)
        return await service.auto_generate_shifts_for_org(org.id, weeks)

    return await _for_each_org(db, "shift_pattern_generation", _process)


async def run_swap_offer_expiry(db: AsyncSession) -> Dict[str, Any]:
    """Close out shift-swap offers that ran out of time.

    A pending offer holds the seat with the member who made it. Without this
    sweep the arrangement survives the shift itself: the offerer believes they
    are covered, the duty officer sees a name that will not turn up, and
    nothing tells either of them otherwise.
    """
    from app.services.scheduling_service import SchedulingService

    async def _process(db_session, org):
        return await SchedulingService(db_session).expire_stale_swap_offers(org.id)

    return await _for_each_org(db, "swap_offer_expiry", _process)


async def run_recert_resets(db: AsyncSession) -> Dict[str, Any]:
    """Auto-reset every enrollment whose recertification deadline has passed.

    Without this scheduled sweep, a recert-enabled program's cycle only reset
    when someone happened to open a member's progress; a member no one looks at
    would stay past-due indefinitely.
    """
    from app.services.training_program_service import TrainingProgramService

    async def _process(db_session, org):
        service = TrainingProgramService(db_session)
        count, _ = await service.run_due_recert_resets(org.id)
        return count

    return await _for_each_org(db, "recert_resets", _process)


async def run_membership_tier_advance(db: AsyncSession) -> Dict[str, Any]:
    """Auto-advance all eligible members to higher tiers."""
    from app.services.membership_tier_service import MembershipTierService

    async def _process(db_session, org):
        service = MembershipTierService(db_session)
        result = await service.advance_all(
            organization_id=str(org.id),
            performed_by="system",
        )
        return result.get("advanced", 0)

    return await _for_each_org(db, "membership_tier_advance", _process)


async def run_property_return_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Send due 30/90-day property return reminders to dropped members."""
    from app.services.property_return_reminder_service import (
        PropertyReturnReminderService,
    )

    async def _process(db_session, org):
        service = PropertyReturnReminderService(db_session)
        result = await service.process_reminders(organization_id=str(org.id))
        return result.get("reminders_sent", 0)

    return await _for_each_org(db, "property_return_reminders", _process)


async def run_minutes_action_item_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Email action item reminders to assignees and the weekly open-items list."""
    from app.services.minutes_reminder_service import MinutesReminderService

    async def _process(db_session, org):
        service = MinutesReminderService(db_session)
        reminders = await service.send_assignee_reminders(org)
        digests = await service.send_open_items_digest(org)
        return reminders + digests

    return await _for_each_org(db, "minutes_action_item_reminders", _process)


async def run_weekly_security_report(db: AsyncSession) -> Dict[str, Any]:
    """Email the IT Manager the weekly security and audit report when it is due."""
    from app.services.security_weekly_report import send_weekly_security_report

    async def _process(db_session, org):
        return await send_weekly_security_report(db_session, org)

    return await _for_each_org(db, "weekly_security_report", _process)


async def run_critical_security_alerts(db: AsyncSession) -> Dict[str, Any]:
    """Tell the IT Manager about critical security alerts nobody was told of."""
    from app.services.critical_alert_notices import send_critical_alert_notices

    return await _for_each_org(
        db, "critical_security_alerts", send_critical_alert_notices
    )


async def run_admin_only_folder_digest(db: AsyncSession) -> Dict[str, Any]:
    """Email full administrators the folders only they can open (decision 30)."""
    from app.services.admin_only_folder_digest import send_admin_only_folder_digest

    async def _process(db_session, org):
        return await send_admin_only_folder_digest(db_session, org)

    return await _for_each_org(db, "admin_only_folder_digest", _process)


async def run_membership_inactivity_warnings(db: AsyncSession) -> Dict[str, Any]:
    """Process prospect inactivity warnings and auto-mark stale prospects inactive.

    check_inactivity only flags prospects whose pipeline/step has an inactivity
    timeout configured (preset 'never' is skipped), so orgs that never opted in
    are untouched. The underlying method is documented to run on a schedule but
    had no caller, so without this runner stale prospects were only transitioned
    when an admin manually hit the endpoint.
    """
    from app.services.membership_pipeline_service import MembershipPipelineService

    async def _process(db_session, org):
        service = MembershipPipelineService(db_session)
        result = await service.process_inactivity_warnings(
            organization_id=str(org.id),
            processed_by=None,
        )
        return result.get("warnings_sent", 0) + result.get("marked_inactive", 0)

    return await _for_each_org(db, "membership_inactivity_warnings", _process)


async def run_membership_recruitment_reopen(db: AsyncSession) -> Dict[str, Any]:
    """Re-open recruitment pauses that have reached their date.

    The rules live in ``RecruitmentPauseService``. Safe to run twice:
    re-opening clears the pause under a row lock, each held application is
    released or expired by clearing its own marker, and a coordinator warning
    is recorded per application once sent (pitfall #36).
    """
    from app.services.recruitment_pause_service import RecruitmentPauseService

    async def _process(db_session, org):
        # Read before anything can roll the session back, which expires it.
        org_id = str(org.id)
        service = RecruitmentPauseService(db_session)
        handled = await service.process_due(org_id)
        # Still-paused pipelines with a retention limit. Warn first, so an
        # application is announced before the run that would act on it; a
        # failed warning does not hold the limit up.
        try:
            await service.warn_expiring_held_applications(org_id)
        except Exception as e:
            await db_session.rollback()
            logger.error(
                "Recruitment pause retention warning failed for organization {}: {}",
                org_id,
                e,
            )
        return handled + await service.expire_held_applications(org_id)

    return await _for_each_org(db, "membership_recruitment_reopen", _process)


async def run_membership_auto_purge(db: AsyncSession) -> Dict[str, Any]:
    """Apply each pipeline's Auto-Purge setting to its inactive applications.

    Before this runner the setting was stored and never read (CLAUDE.md
    pitfall #19). The rules — which pipelines, how long, which applications —
    live in ``MembershipPipelineService.auto_purge_inactive_prospects``, which
    commits each pipeline itself and reports a failed pipeline rather than
    raising, so one bad pipeline does not stop its siblings. ``_for_each_org``
    isolates organizations from each other the same way.
    """
    from app.services.membership_pipeline_service import MembershipPipelineService

    async def _process(db_session, org):
        # Read before anything can roll the session back: a rollback expires
        # the org row, and it cannot lazy-load outside the async context.
        org_id = str(org.id)
        service = MembershipPipelineService(db_session)
        # Warn first, so an application entering the 7-day window is announced
        # on the run that would otherwise be silent about it. A failed warning
        # does not hold up the purge: the window is seven daily runs long, and
        # a send that failed is retried on each of them.
        warning_error: Exception | None = None
        try:
            await service.warn_upcoming_auto_purges(org_id)
        except Exception as e:
            warning_error = e
            await db_session.rollback()
        result = await service.auto_purge_inactive_prospects(org_id)
        if warning_error is not None:
            # Raised after the purge so the purge still runs, and raised at
            # all so _for_each_org records it and reloads the org rows the
            # rollback above expired before the next org's callback.
            raise RuntimeError(
                f"auto-purge warning failed ({warning_error}); purged "
                f"{counted(result['purged'], 'application')}"
            )
        if result["errors"]:
            # Surface it through _for_each_org's error path (task error log,
            # per-org entry in the result) — the purged pipelines are already
            # committed, so the rollback there undoes nothing of theirs.
            raise RuntimeError(
                f"auto-purge failed for {counted(len(result['errors']), 'pipeline')} "
                f"after purging {counted(result['purged'], 'application')}: "
                + "; ".join(
                    f"{e['pipeline_id']}: {e['error']}" for e in result["errors"]
                )
            )
        return result["purged"]

    return await _for_each_org(db, "membership_auto_purge", _process)


def _due_phrase(days_until: int) -> str:
    if days_until < 0:
        return "overdue"
    if days_until == 0:
        return "due today"
    if days_until == 1:
        return "due tomorrow"
    return f"due in {days_until} days"


async def run_action_item_reminders(db: AsyncSession) -> Dict[str, Any]:
    """
    Send reminders for action items approaching or past their due dates.
    Checks both meeting_action_items and minutes_action_items tables.
    Sends notifications at 3 days before, 1 day before, and on overdue.

    Safe to run twice (pitfall #36): ``reminder_bell_on`` is written in the
    same commit as the bell entries, so a second run that day adds none.

    A meeting-record item's reminder is also emailed (owner decision
    2026-11-01); a minutes item's email comes from
    ``run_minutes_action_item_reminders``. See
    ``app/services/meeting_action_item_reminder_service.py``.
    """
    from datetime import timedelta
    from datetime import timezone as _tz_reminders

    from sqlalchemy.orm import selectinload

    from app.models.meeting import ActionItemStatus, MeetingActionItem
    from app.models.minute import ActionItem as MinutesActionItem
    from app.models.minute import MeetingMinutes, MinutesActionItemStatus
    from app.services.event_audience_service import AudienceCheck
    from app.services.meeting_action_item_reminder_service import (
        OwedReminder,
        send_meeting_action_item_emails,
    )
    from app.services.minutes_record_service import is_commitment

    todays = await _org_todays(db)
    fallback_today = org_today(None)
    # The SQL bound only narrows the scan; each item's day count uses its own
    # department's date below. The latest calendar anywhere bounds them all.
    three_days = max(todays.values(), default=fallback_today) + timedelta(days=3)
    total_reminders = 0
    owed_emails: List[OwedReminder] = []

    # Both sweeps run platform-wide, so each joins back to its organization
    # and skips a deactivated one, as the per-org jobs do (CRON2-31-12).
    # ── Meeting action items ──
    meeting_items = await db.execute(
        select(MeetingActionItem)
        .join(Organization, Organization.id == MeetingActionItem.organization_id)
        .where(
            Organization.active.isnot(False),
            MeetingActionItem.status.in_(
                [ActionItemStatus.OPEN.value, ActionItemStatus.IN_PROGRESS.value]
            ),
            MeetingActionItem.due_date.isnot(None),
            MeetingActionItem.due_date <= three_days,
        )
    )
    # No viewer here, so an assignee who has left a restricted meeting's
    # audience is skipped by hand; that also keeps the item out of the email.
    audience = AudienceCheck(db)
    for item in meeting_items.scalars().all():
        if item.assigned_to and await audience.meeting(
            item.meeting_id, item.assigned_to
        ):
            today = todays.get(str(item.organization_id), fallback_today)
            days_until = (item.due_date - today).days if item.due_date else None
            if days_until is not None and days_until in (3, 1, 0, -1):
                # The email has a stamp of its own, so a run that finds the
                # bell already sent today still retries an email that failed.
                owed_emails.append(
                    OwedReminder(
                        item_id=str(item.id),
                        organization_id=str(item.organization_id),
                        days_until=days_until,
                        today=today,
                    )
                )
                if item.reminder_bell_on == today:
                    continue
                # Log notification for the assignee
                try:
                    from app.core.utils import generate_uuid
                    from app.models.notification import NotificationLog

                    urgency = _due_phrase(days_until)
                    log = NotificationLog(
                        id=generate_uuid(),
                        organization_id=item.organization_id,
                        recipient_id=item.assigned_to,
                        channel="in_app",
                        category="action_items",
                        subject=f"Action item {urgency}: {item.description[:80]}",
                        message=f"Your action item is {urgency}. Description: {item.description}",
                        action_url="/action-items",
                        delivered=True,
                    )
                    db.add(log)
                    item.reminder_bell_on = today
                    total_reminders += 1
                except Exception as e:
                    logger.error(f"Failed to create action item notification: {e}")

    # ── Minutes action items ──
    # organization_id below is only reachable via item.minutes (this table
    # carries no organization_id column of its own), so the relationship
    # must be eager-loaded here — an unguarded lazy access on an AsyncSession
    # raises MissingGreenlet outside the greenlet bridge, verified against a
    # real async_session_factory() session. Without this every
    # minutes-action-item reminder silently failed (logged, never sent,
    # never retried once past its window) since the per-item try/except
    # swallows the exception.
    minutes_items = await db.execute(
        select(MinutesActionItem)
        .options(selectinload(MinutesActionItem.minutes))
        .join(MeetingMinutes, MeetingMinutes.id == MinutesActionItem.minutes_id)
        .join(Organization, Organization.id == MeetingMinutes.organization_id)
        .where(
            Organization.active.isnot(False),
            # The items the email reminders and "Assigned to me" show too.
            # Overdue is still open, as the email reminders count it (MM6-14).
            is_commitment(),
            MinutesActionItem.status.in_(
                [
                    MinutesActionItemStatus.PENDING.value,
                    MinutesActionItemStatus.IN_PROGRESS.value,
                    MinutesActionItemStatus.OVERDUE.value,
                ]
            ),
            MinutesActionItem.due_date.isnot(None),
            # An item carried into later minutes is reminded about there.
            MinutesActionItem.carried_forward_at.is_(None),
            MinutesActionItem.due_date
            <= datetime.combine(
                three_days, datetime.min.time(), tzinfo=_tz_reminders.utc
            ),
        )
    )
    for minutes_item in minutes_items.scalars().all():
        if (
            minutes_item.assignee_id
            and minutes_item.due_date is not None
            and minutes_item.minutes is not None
            and await audience.minutes(minutes_item.minutes, minutes_item.assignee_id)
        ):
            due_d = (
                minutes_item.due_date.date()
                if hasattr(minutes_item.due_date, "date")
                else minutes_item.due_date
            )
            today = todays.get(
                (
                    str(minutes_item.minutes.organization_id)
                    if minutes_item.minutes
                    else ""
                ),
                fallback_today,
            )
            days_until = (due_d - today).days if due_d else None
            if (
                days_until is not None
                and days_until in (3, 1, 0, -1)
                and minutes_item.reminder_bell_on != today
            ):
                try:
                    from app.core.utils import generate_uuid
                    from app.models.notification import NotificationLog

                    urgency = _due_phrase(days_until)
                    log = NotificationLog(
                        id=generate_uuid(),
                        organization_id=(
                            minutes_item.minutes.organization_id
                            if minutes_item.minutes
                            else None
                        ),
                        recipient_id=minutes_item.assignee_id,
                        channel="in_app",
                        category="action_items",
                        subject=f"Action item {urgency}: {minutes_item.description[:80]}",
                        message=f"Your action item is {urgency}. Description: {minutes_item.description}",
                        action_url="/action-items",
                        delivered=True,
                    )
                    db.add(log)
                    minutes_item.reminder_bell_on = today
                    total_reminders += 1
                except Exception as e:
                    logger.error(
                        f"Failed to create minutes action item notification: {e}"
                    )

    await db.commit()
    emails_sent = await send_meeting_action_item_emails(db, owed_emails)
    logger.info(
        "Action item reminders complete: {} notifications, {} emails sent",
        total_reminders,
        emails_sent,
    )
    return {
        "task": "action_item_reminders",
        "total_reminders": total_reminders,
        "emails_sent": emails_sent,
    }


async def run_inventory_notifications(db: AsyncSession) -> Dict[str, Any]:
    """
    Process delayed inventory change notifications.

    Finds queue records older than 1 hour, groups by member,
    nets out offsetting actions, and sends consolidated emails.
    """
    from app.services.inventory_notification_service import InventoryNotificationService

    try:
        service = InventoryNotificationService(db)
        result = await service.process_pending_notifications(delay_minutes=60)
        return result
    except Exception as e:
        logger.error(f"Inventory notification processing failed: {e}")
        return {"task": "inventory_notifications", "error": str(e)}


async def run_event_reminders(db: AsyncSession) -> Dict[str, Any]:
    """
    Send event reminders for upcoming events.

    Each event has a reminder_schedule (e.g. [168, 24] = 1 week + 1 day before).
    For each scheduled interval, if the current time has passed the threshold
    and we haven't already sent that interval's reminder, we send it.

    Reminder timing:
    - For intervals >= 24 hours (day-level): the reminder fires at the org's
      default_reminder_time (e.g. noon) on the appropriate day. This is set
      in the org's event module settings.
    - For intervals < 24 hours: the reminder fires at exactly X hours before
      the event start.

    Notifications always create an in-app entry. Email is only sent if the
    user has not opted out (email_notifications preference). In-app
    notifications expire 24 hours after the event ends but remain in history.

    Tracks which intervals have been sent in custom_fields.reminders_sent.
    """
    from datetime import time as dt_time
    from datetime import timedelta
    from datetime import timezone as dt_timezone
    from zoneinfo import ZoneInfo

    from sqlalchemy.orm import selectinload

    from app.core.config import settings
    from app.core.utils import generate_uuid
    from app.models.event import Event, RSVPStatus
    from app.models.notification import (
        NotificationChannel,
        NotificationLog,
        NotificationTrigger,
    )
    from app.models.user import User
    from app.services.email_service import EmailService
    from app.services.notification_rules import (
        NotificationRuleResolver,
        reminder_schedule_from,
    )

    rule_resolver = NotificationRuleResolver(db)
    now = datetime.now(dt_timezone.utc)
    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_reminders = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_reminders = 0
        org_emails = 0
        org_result: Dict[str, Any] = {"org_id": org_id}

        try:
            await _refresh_if_expired(db, org)
            # The org's EVENT_REMINDER rule, if it made one. Absent means on,
            # so an org that never opened the notifications screen keeps the
            # reminders it has always had.
            rule = await rule_resolver.resolve(
                org.id, NotificationTrigger.EVENT_REMINDER
            )
            if not rule.enabled:
                continue
            fallback_schedule = reminder_schedule_from(rule.config)

            # Load org event settings to get default_reminder_time
            org_settings = (org.settings or {}).get("events", {}).get("defaults", {})
            default_reminder_time_str = org_settings.get(
                "default_reminder_time", "12:00"
            )
            try:
                parts = default_reminder_time_str.split(":")
                default_reminder_time = dt_time(int(parts[0]), int(parts[1]))
            except (ValueError, IndexError):
                default_reminder_time = dt_time(12, 0)

            # Org timezone for day-level reminders
            org_tz_name = org.timezone or "America/New_York"
            try:
                org_tz = ZoneInfo(org_tz_name)
            except Exception:
                org_tz = ZoneInfo("America/New_York")

            # A day-level reminder goes out at the department's reminder time on
            # its day, which can be most of a day more than its hours before a
            # late event: a one-week reminder at noon for an evening event is
            # due 175 hours ahead.
            max_lookahead = now + timedelta(hours=MAX_REMINDER_LEAD_HOURS + 24)

            events_result = await db.execute(
                select(Event)
                .options(
                    selectinload(Event.rsvps),
                    selectinload(Event.location_obj),
                )
                .where(Event.organization_id == str(org.id))
                .where(Event.send_reminders.is_(True))
                .where(Event.is_cancelled.is_(False))
                # A draft is unpublished: nobody has been told about it, so
                # nobody is reminded of it.
                .where(Event.is_draft.isnot(True))
                .where(Event.start_datetime > now)
                .where(Event.start_datetime <= max_lookahead)
            )
            events = list(events_result.scalars().all())

            for event in events:
                # An event's own schedule always wins; the rule only supplies
                # the fallback for events that carry none.
                schedule = event.reminder_schedule or fallback_schedule
                custom = event.custom_fields or {}
                already_sent = set(custom.get("reminders_sent", []))

                # Find which intervals are due now but not yet sent
                due_intervals = []
                for hours in schedule:
                    if hours in already_sent:
                        continue

                    if hours >= 24:
                        # Day-level reminder: fire at default_reminder_time on the
                        # appropriate day in the org's timezone.
                        days_before = hours // 24
                        event_local = event.start_datetime.astimezone(org_tz)
                        reminder_date = (
                            event_local - timedelta(days=days_before)
                        ).date()
                        reminder_local = datetime.combine(
                            reminder_date, default_reminder_time, tzinfo=org_tz
                        )
                        threshold = reminder_local.astimezone(dt_timezone.utc)
                    else:
                        # Sub-day reminder: fire at exactly X hours before
                        start_dt = event.start_datetime
                        if start_dt and start_dt.tzinfo is None:
                            start_dt = start_dt.replace(tzinfo=dt_timezone.utc)
                        threshold = start_dt - timedelta(hours=hours)

                    if now >= threshold:
                        due_intervals.append(hours)

                if not due_intervals:
                    continue

                # Determine recipients once for all due intervals. Current
                # members, and suspended members where the department lets
                # them attend -- the same audience as a manual reminder.
                attending_statuses = SuspensionPolicy.for_org(org).event_statuses()
                recipients = []
                reminder_target = _resolve_event_reminder_target(event)
                if reminder_target == "all":
                    users_result = await db.execute(
                        select(User)
                        .where(User.organization_id == str(org.id))
                        .where(User.deleted_at.is_(None))
                        .where(User.status.in_(attending_statuses))
                    )
                    recipients = list(users_result.scalars().all())
                    # Not a member on leave for a training session or business
                    # meeting (owner decision 2026-12-01, event_leave), unless
                    # they answered anyway.
                    from app.services.event_leave import (
                        as_leave_event,
                        on_leave_by_event,
                    )

                    away = (
                        await on_leave_by_event(
                            db,
                            str(org.id),
                            [str(u.id) for u in recipients],
                            [as_leave_event(event)],
                        )
                    ).get(str(event.id), set())
                    # Leave stops the nudge, not the reminder: a member on
                    # leave who answered Going or Maybe anyway is reminded like
                    # anyone else attending.
                    attending = {
                        str(rsvp.user_id)
                        for rsvp in event.rsvps
                        if rsvp.status in (RSVPStatus.GOING, RSVPStatus.MAYBE)
                    }
                    # A member who said they are not coming is not reminded
                    # (owner decision 2026-12-22), mandatory event or not.
                    declined = {
                        str(rsvp.user_id)
                        for rsvp in event.rsvps
                        if rsvp.status == RSVPStatus.NOT_GOING
                    }
                    recipients = [
                        u
                        for u in recipients
                        if str(u.id) not in declined
                        and (str(u.id) not in away or str(u.id) in attending)
                    ]
                elif reminder_target == "going":
                    going_user_ids = [
                        str(rsvp.user_id)
                        for rsvp in event.rsvps
                        if rsvp.status in (RSVPStatus.GOING, RSVPStatus.MAYBE)
                    ]
                    if going_user_ids:
                        # Current members of this department only, as the
                        # "all" audience above: a member who left still holds
                        # their RSVP, and was still being reminded.
                        users_result = await db.execute(
                            select(User)
                            .where(User.id.in_(going_user_ids))
                            .where(User.organization_id == str(org.id))
                            .where(User.deleted_at.is_(None))
                            .where(User.status.in_(attending_statuses))
                        )
                        recipients = list(users_result.scalars().all())

                # A restricted meeting reminds its audience alone (owner
                # decision 2026-12-19). This task runs with no viewer, so the
                # session-wide visibility rule does not narrow the lists above.
                from app.services.event_audience_service import EventAudienceService

                keep = set(
                    await EventAudienceService(db).keep_audience(
                        event, (u.id for u in recipients)
                    )
                )
                recipients = [u for u in recipients if str(u.id) in keep]

                if not recipients:
                    # Mark all due intervals as sent to avoid re-processing
                    event.custom_fields = {
                        **custom,
                        "reminders_sent": sorted(already_sent | set(due_intervals)),
                    }
                    await db.commit()
                    continue

                # Build shared event info
                location_name = None
                if event.location_obj:
                    location_name = event.location_obj.name
                elif event.location:
                    location_name = event.location

                raw_event_type = (
                    (
                        event.event_type.value
                        if hasattr(event.event_type, "value")
                        else event.event_type
                    )
                    if event.event_type
                    else None
                )
                event_type_label = (
                    raw_event_type.replace("_", " ").title()
                    if raw_event_type
                    else "Event"
                )
                event_url = f"{settings.FRONTEND_URL}/events/{event.id}"
                email_service = EmailService(organization=org)

                # Notifications expire 24 hours after the event ends
                expires_at = event.end_datetime + timedelta(hours=24)

                # One reminder per run, however many intervals fell due in it:
                # an event made an hour before it starts, or moved closer,
                # used to send every member one identical copy per interval.
                # Every due interval is still marked sent below.
                event_reminders = 0
                event_emails = 0
                for _ in due_intervals[:1]:
                    for user in recipients:
                        prefs = user.notification_preferences or {}
                        user_name = user.display_name

                        # In-app notification — always created regardless of
                        # email preference so users who opt out of email still
                        # see reminders in the notification inbox.
                        try:
                            in_app_log = NotificationLog(
                                id=generate_uuid(),
                                organization_id=str(org.id),
                                recipient_id=str(user.id),
                                channel=NotificationChannel.IN_APP,
                                category="event_reminder",
                                subject=f"Reminder: {event.title}",
                                message=(
                                    f'Your event "{event.title}" starts '
                                    f"{_format_relative_time(event.start_datetime, now)}."
                                ),
                                # Relative, not the absolute `event_url` used for
                                # the email above: the notification card navigates
                                # in-app and ignores any URL not starting with "/".
                                action_url=f"/events/{event.id}",
                                expires_at=expires_at,
                                delivered=True,
                            )
                            db.add(in_app_log)
                            event_reminders += 1
                        except Exception as e:
                            logger.error(
                                f"Failed to create in-app reminder for user {user.id}: {e}"
                            )

                        # Email notification — only if user hasn't opted out
                        if user.email and member_receives_email(
                            prefs,
                            EmailKind.EVENT_REMINDERS,
                            department_required_kinds(org),
                        ):
                            try:
                                sent = await email_service.send_event_reminder(
                                    to_email=user.email,
                                    recipient_name=user_name,
                                    event_title=event.title,
                                    event_start=event.start_datetime,
                                    event_end=event.end_datetime,
                                    event_type=event_type_label,
                                    location_name=location_name,
                                    location_details=event.location_details,
                                    event_url=event_url,
                                    db=db,
                                    organization_id=str(org.id),
                                )
                                if sent:
                                    event_emails += 1
                            except Exception as e:
                                logger.error(
                                    "Failed to send reminder email to {}: {}",
                                    _redact_email(user.email),
                                    e,
                                )

                # Send, then commit this event's stamp before the next event
                # can fail. A rollback must not undo an earlier delivery.
                event.custom_fields = {
                    **custom,
                    "reminders_sent": sorted(already_sent | set(due_intervals)),
                }
                await db.commit()
                org_reminders += event_reminders
                org_emails += event_emails

        except Exception as e:
            logger.error(f"Event reminders failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Event reminders", e)
            org_result["error"] = str(e)
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass

        total_reminders += org_reminders
        total_emails += org_emails
        if org_reminders > 0 or org_emails > 0:
            org_result.update(in_app_reminders=org_reminders, emails_sent=org_emails)
        if org_reminders or org_emails or "error" in org_result:
            results.append(org_result)

    logger.info(
        f"Event reminders complete: {total_reminders} in-app, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "event_reminders",
        "total_in_app_reminders": total_reminders,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


async def run_apparatus_seat_request_lapse(db: AsyncSession) -> Dict[str, Any]:
    """Close seat requests left waiting past their night's start.

    Approval and decline are refused once a night starts, so a request still
    waiting then can never be answered; without this sweep the member would
    never hear that they are not on the crew. Each request is closed and
    committed before its email goes out, so a second run finds nothing to
    send (see ``ApparatusEventService.lapse_unanswered_requests``).
    """
    from app.services.apparatus_event_service import ApparatusEventService
    from app.services.apparatus_seat_request_notices import (
        send_seat_request_notices,
    )

    async def _process(db_session, org):
        service = ApparatusEventService(db_session)
        lapsed = await service.lapse_unanswered_requests(str(org.id))
        await send_seat_request_notices(service, str(org.id))
        return lapsed

    return await _for_each_org(db, "apparatus_seat_request_lapse", _process)


async def run_guest_headcount_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind outreach organizers to record a guest headcount; see the service."""
    from app.services.guest_headcount_reminder_service import (
        GuestHeadcountReminderService,
    )

    async def _process(db_session, org):
        counts = await GuestHeadcountReminderService(db_session).send_reminders(org)
        return counts.emails

    return await _for_each_org(db, "guest_headcount_reminders", _process)


async def run_outreach_unfilled_roles_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Warn outreach organizers of essential roles still open; see the service."""
    from app.services.outreach_unfilled_roles_service import (
        OutreachUnfilledRolesService,
    )

    async def _process(db_session, org):
        counts = await OutreachUnfilledRolesService(db_session).send_reminders(org)
        return counts.emails

    return await _for_each_org(db, "outreach_unfilled_roles_reminders", _process)


async def run_outreach_feedback_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind outreach requesters once to share feedback; see the service."""
    from app.services.outreach_feedback_reminder_service import (
        OutreachFeedbackReminderService,
    )

    async def _process(db_session, org):
        return await OutreachFeedbackReminderService(db_session).send_reminders(org)

    return await _for_each_org(db, "outreach_feedback_reminders", _process)


async def run_training_approval_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind training officers of sign-offs left waiting; see the service."""
    from app.services.training_approval_reminders import send_approval_reminders

    async def _process(db_session, org):
        counts = await send_approval_reminders(db_session, org)
        return counts.emails

    return await _for_each_org(db, "training_approval_reminders", _process)


async def run_post_event_validation(db: AsyncSession) -> Dict[str, Any]:
    """
    Ask an event's organizers, after it ends, to validate its attendance
    records and timing.

    Runs every 30 minutes. Looks for events that ended within the last
    2 hours and haven't already had a validation notification sent or
    their attendance finalized. The prompt goes to the event's organizer
    and alternate organizer — whoever runs the event now, which after a
    handover is not whoever created it — and falls back to the creator
    only when neither is an eligible member. Each recipient gets an in-app
    notification with a link to the event, plus an email if their own
    event-duties email preference allows it.

    Tracks sent status in custom_fields.validation_notification_sent. The
    marker is set even when nobody is left to tell, so an event whose
    organizers and creator have all left is not re-examined on every run;
    either way an event is prompted at most once.
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone
    from zoneinfo import ZoneInfo

    from sqlalchemy.orm import selectinload

    from app.core.config import settings
    from app.core.utils import generate_uuid
    from app.models.email_template import EmailTemplateType
    from app.models.event import Event
    from app.models.notification import NotificationChannel, NotificationLog
    from app.services.email_service import EmailService
    from app.services.email_template_service import EmailTemplateService
    from app.services.event_organizer_service import EventOrganizerService

    now = datetime.now(dt_timezone.utc)
    # Look back 2 hours for recently ended events
    lookback = now - timedelta(hours=2)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_notifications = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_notifications = 0
        org_emails = 0

        try:
            await _refresh_if_expired(db, org)
            events_result = await db.execute(
                select(Event)
                .options(selectinload(Event.rsvps))
                .where(Event.organization_id == str(org.id))
                .where(Event.is_cancelled.is_(False))
                .where(Event.end_datetime <= now)
                .where(Event.end_datetime >= lookback)
            )
            events = list(events_result.scalars().all())
            organizer_service = EventOrganizerService(db)
            required_kinds = department_required_kinds(org)
            template_svc = EmailTemplateService(db)
            validation_email_off = await template_svc.is_switched_off(
                org_id, EmailTemplateType.POST_EVENT_VALIDATION
            )

            for event in events:
                custom = event.custom_fields or {}
                # attendance_finalized is stamped by the finalize flow itself
                # (end_event / record_actual_times / manual finalize), so an
                # event finalized before this task ever ran must not get a
                # stale "validate attendance" prompt.
                if custom.get("validation_notification_sent") or custom.get(
                    "attendance_finalized"
                ):
                    continue

                recipients = await organizer_service.organizer_duty_recipients(event)
                if not recipients:
                    # Nobody left to ask; mark it so later runs skip it.
                    event.custom_fields = {
                        **custom,
                        "validation_notification_sent": True,
                    }
                    continue

                event_url = f"/events/{event.id}"
                rsvp_count = len(event.rsvps) if event.rsvps else 0
                checked_in_count = sum(1 for r in (event.rsvps or []) if r.checked_in)

                subject = f"Action Required: Validate attendance for {event.title}"
                message = (
                    f'Your event "{event.title}" has ended. '
                    f"{checked_in_count} of {rsvp_count} attendees checked in. "
                    f"Please review and confirm the attendance records and "
                    f"event timing before finalizing."
                )

                for recipient in recipients:
                    # In-app notification
                    try:
                        in_app_log = NotificationLog(
                            id=generate_uuid(),
                            organization_id=str(org.id),
                            recipient_id=str(recipient.id),
                            channel=NotificationChannel.IN_APP,
                            category="event_validation",
                            subject=subject,
                            message=message,
                            action_url=event_url,
                            notification_metadata={"event_id": str(event.id)},
                            delivered=True,
                        )
                        db.add(in_app_log)
                        org_notifications += 1
                    except Exception as e:
                        logger.error(
                            f"Failed to create post-event validation notification "
                            f"for user {recipient.id}, event {event.id}: {e}"
                        )

                    # Email notification (if user has email prefs enabled, and
                    # the department has not switched the template off)
                    if (
                        recipient.email
                        and not validation_email_off
                        and member_receives_email(
                            recipient.notification_preferences,
                            EmailKind.EVENT_DUTIES,
                            required_kinds,
                        )
                    ):
                        try:
                            org_zone = ZoneInfo(org.timezone or "America/New_York")
                            event_date = (
                                event.start_datetime.astimezone(org_zone).strftime(
                                    "%B %d, %Y"
                                )
                                if event.start_datetime
                                else ""
                            )
                            (
                                v_subject,
                                v_html,
                                v_text,
                            ) = await template_svc.render_stored_or_default(
                                org,
                                EmailTemplateType.POST_EVENT_VALIDATION,
                                {
                                    "recipient_name": recipient.preferred_name
                                    or recipient.first_name
                                    or "",
                                    "event_title": event.title or "",
                                    "event_date": event_date,
                                    "attendee_count": (
                                        f"{checked_in_count} of {rsvp_count} "
                                        "checked in"
                                    ),
                                    "validation_url": (
                                        f"{settings.FRONTEND_URL}/events/{event.id}"
                                    ),
                                },
                            )
                            email_service = EmailService(organization=org)
                            sent_count, _ = await email_service.send_email(
                                to_emails=[recipient.email],
                                subject=v_subject,
                                html_body=v_html,
                                text_body=v_text,
                                db=db,
                                template_type=(
                                    EmailTemplateType.POST_EVENT_VALIDATION.value
                                ),
                            )
                            if sent_count > 0:
                                org_emails += 1
                        except Exception as e:
                            logger.error(
                                "Failed to send post-event validation email to {}: {}",
                                _redact_email(recipient.email),
                                e,
                            )

                # Mark as sent
                event.custom_fields = {**custom, "validation_notification_sent": True}

            await db.commit()

        except Exception as e:
            logger.error(f"Post-event validation failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Post-event validation", e)
            results.append({"org_id": org_id, "error": str(e)})
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass
            continue

        total_notifications += org_notifications
        total_emails += org_emails
        if org_notifications > 0 or org_emails > 0:
            results.append(
                {
                    "org_id": org_id,
                    "notifications": org_notifications,
                    "emails_sent": org_emails,
                }
            )

    logger.info(
        f"Post-event validation complete: {total_notifications} in-app, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "post_event_validation",
        "total_notifications": total_notifications,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


async def run_post_shift_validation(db: AsyncSession) -> Dict[str, Any]:
    """
    Send a notification to shift officers after their shift ends,
    asking them to validate attendance records and timing.

    Runs every 30 minutes. Looks for shifts that ended within the last
    2 hours and haven't already had a validation notification sent.
    Sends an in-app notification (and optionally email) to the shift
    officer with a link to the scheduling page.

    Tracks sent status via a custom JSON field on the Shift model (activities).
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone

    from sqlalchemy import func

    from app.core.config import settings
    from app.core.utils import generate_uuid
    from app.models.email_template import EmailTemplateType
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.training import (
        WORKING_ASSIGNMENT_STATUSES,
        Shift,
        ShiftAssignment,
        ShiftAttendance,
        ShiftCompletionReport,
        ShiftEquipmentCheck,
        ShiftStatus,
    )
    from app.models.user import User
    from app.services.email_service import EmailService
    from app.services.email_template_service import EmailTemplateService
    from app.services.scheduling_service import SchedulingService

    now = datetime.now(dt_timezone.utc)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_notifications = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_notifications = 0
        org_emails = 0
        org_result: Dict[str, Any] = {"org_id": org_id}

        try:
            await _refresh_if_expired(db, org)
            sr_cfg = (org.settings or {}).get("shift_reports", {})
            psv_cfg = sr_cfg.get("post_shift_validation", {})
            if not psv_cfg.get("enabled", True):
                continue

            window_hours = psv_cfg.get("validation_window_hours", 2)
            lookback = now - timedelta(hours=window_hours)

            count_only_calls = (
                ShiftEligibilityService(db).get_call_tracking_settings(org).get("mode")
                == CallTrackingMode.COUNT_ONLY
            )

            shifts_result = await db.execute(
                select(Shift)
                .where(Shift.organization_id == str(org.id))
                .where(Shift.end_time.isnot(None))
                .where(Shift.end_time <= now)
                .where(Shift.end_time >= lookback)
                .where(Shift.shift_officer_id.isnot(None))
                # A cancelled shift never happened — a cancellation leaves
                # is_finalized False forever, so without this filter every
                # cancelled shift whose original end_time falls in the
                # lookback window generates a bogus "validate attendance"
                # notification/email (CRON2-31-3).
                .where(Shift.status != ShiftStatus.CANCELLED)
                # A shift finalized after it ended but before this task runs
                # has already been validated — never prompt for it.
                .where(Shift.is_finalized.is_(False))
            )
            shifts = list(shifts_result.scalars().all())
            template_svc = EmailTemplateService(db)
            shift_validation_email_off = await template_svc.is_switched_off(
                org_id, EmailTemplateType.POST_SHIFT_VALIDATION
            )
            apparatus_map = (
                await SchedulingService(db)._get_apparatus_map(
                    org_id,
                    [str(s.apparatus_id) for s in shifts if s.apparatus_id],
                )
                if shifts
                else {}
            )

            # Batch every per-shift lookup the loop below needs so post-shift
            # validation issues a handful of queries per org instead of ~6 per
            # shift (officer, attendance, assignments, reports, checks).
            shift_ids = [str(s.id) for s in shifts]
            officer_ids = {
                str(s.shift_officer_id) for s in shifts if s.shift_officer_id
            }
            officer_map: dict[str, User] = {}
            if officer_ids:
                ores = await db.execute(
                    select(User).where(
                        User.id.in_(officer_ids),
                        User.is_active.is_(True),
                    )
                )
                officer_map = {str(u.id): u for u in ores.scalars().all()}

            att_count_map: dict[str, int] = {}
            trainee_map: dict[str, list[str]] = {}
            report_map: dict[str, set[str]] = {}
            checks_done_map: dict[str, set[str]] = {}
            if shift_ids:
                ares = await db.execute(
                    select(ShiftAttendance.shift_id, func.count(ShiftAttendance.id))
                    .where(ShiftAttendance.shift_id.in_(shift_ids))
                    .group_by(ShiftAttendance.shift_id)
                )
                for sid, cnt in ares.all():
                    att_count_map[str(sid)] = cnt

                asres = await db.execute(
                    select(ShiftAssignment.shift_id, ShiftAssignment.user_id)
                    .where(ShiftAssignment.shift_id.in_(shift_ids))
                    .where(ShiftAssignment.is_training.is_(True))
                    .where(
                        ShiftAssignment.assignment_status.in_(
                            WORKING_ASSIGNMENT_STATUSES
                        )
                    )
                )
                for sid, uid in asres.all():
                    trainee_map.setdefault(str(sid), []).append(str(uid))

                rres = await db.execute(
                    select(
                        ShiftCompletionReport.shift_id,
                        ShiftCompletionReport.trainee_id,
                    ).where(ShiftCompletionReport.shift_id.in_(shift_ids))
                )
                for report_sid, trainee_id in rres.all():
                    report_map.setdefault(str(report_sid), set()).add(str(trainee_id))

                cres = await db.execute(
                    select(
                        ShiftEquipmentCheck.shift_id,
                        ShiftEquipmentCheck.template_id,
                    ).where(
                        ShiftEquipmentCheck.shift_id.in_(shift_ids),
                        # A saved draft is still outstanding, as
                        # is_check_completed says and the crew's own
                        # end-of-shift reminder already follows.
                        ShiftEquipmentCheck.overall_status != "incomplete",
                    )
                )
                # An ad-hoc check has no template, so it cannot satisfy one.
                for check_sid, tid in cres.all():
                    if tid is not None:
                        checks_done_map.setdefault(str(check_sid), set()).add(tid)

            # Many shifts share an apparatus; resolve end-of-shift templates
            # once per apparatus rather than once per shift.
            eos_template_cache: dict[tuple[str, str], list] = {}

            for shift in shifts:
                activities = shift.activities or {}
                if activities.get("validation_notification_sent"):
                    continue

                officer = officer_map.get(str(shift.shift_officer_id))
                if not officer:
                    shift.activities = {
                        **activities,
                        "validation_notification_sent": True,
                    }
                    await db.commit()
                    continue

                # Count attendance
                att_count = att_count_map.get(str(shift.id), 0)

                # Check for outstanding end-of-shift checklists
                pending_checklists: list[str] = []
                if shift.apparatus_id or getattr(shift, "template_id", None):
                    aid = str(shift.apparatus_id) if shift.apparatus_id else ""
                    stid = (
                        str(shift.template_id)
                        if getattr(shift, "template_id", None)
                        else ""
                    )
                    # Keyed on (apparatus, shift template), not apparatus alone:
                    # resolution now depends on which template the shift came from,
                    # so two shifts on the same rig from different templates have
                    # different checklists. An apparatus-only key would serve the
                    # first one's answer to the second.
                    key = (aid, stid)
                    if key not in eos_template_cache:
                        eos_template_cache[key] = await resolve_check_templates(
                            db,
                            str(org.id),
                            aid or None,
                            "end_of_shift",
                            shift_template_id=stid or None,
                        )
                    eos_templates = eos_template_cache[key]

                    if eos_templates:
                        done_ids = checks_done_map.get(str(shift.id), set())
                        pending_checklists = [
                            t.name for t in eos_templates if str(t.id) not in done_ids
                        ]

                # The reports close-out will ask for: one per member in a
                # training seat, whoever files it. The same rule as
                # SchedulingService.missing_trainee_reports, batched here; a
                # count of the whole crew told an officer with no trainee
                # that reports were still needed.
                reported_ids = report_map.get(str(shift.id), set())
                missing_reports = len(
                    {
                        uid
                        for uid in trainee_map.get(str(shift.id), [])
                        if uid not in reported_ids
                    }
                )

                shift_date_str = (
                    shift.shift_date.strftime("%b %d, %Y")
                    if shift.shift_date
                    else "Unknown"
                )
                wording = await shift_wording(db, shift)
                subject = (
                    f"Action Required: Validate attendance for "
                    f"{wording.noun} on {shift_date_str}"
                )
                message = (
                    f"{wording.yours_on(shift_date_str)} has ended. "
                    f"{att_count} member{'s' if att_count != 1 else ''} "
                    f"recorded. "
                    f"Please review and confirm the attendance records "
                    f"and {wording.noun} timing before finalizing."
                )
                if pending_checklists:
                    message += (
                        f" Outstanding end-of-shift checklists: "
                        f"{', '.join(pending_checklists)}."
                    )
                if missing_reports > 0:
                    message += (
                        f" {missing_reports} shift completion "
                        f"report{'s' if missing_reports != 1 else ''} "
                        f"still needed."
                    )
                if psv_cfg.get("require_officer_report", False):
                    message += (
                        " A shift completion report is required "
                        "before this shift can be finalized."
                    )
                if count_only_calls:
                    # For a department that records counts rather than
                    # incidents, this number is the only call data that will
                    # ever exist for the shift, and every member's call credit
                    # is derived from it. A prompt that asks only about
                    # attendance leaves the officer with no cue to enter it.
                    message += (
                        " Record the number of calls this shift ran — the "
                        "crew's call credit is taken from that number."
                    )

                shift_notifications = 0
                shift_emails = 0
                # In-app notification
                try:
                    in_app_log = NotificationLog(
                        id=generate_uuid(),
                        organization_id=str(org.id),
                        recipient_id=str(officer.id),
                        channel=NotificationChannel.IN_APP,
                        category="shift_validation",
                        subject=subject,
                        message=message,
                        action_url=(f"/scheduling?shift={shift.id}"),
                        notification_metadata={
                            "shift_id": str(shift.id),
                            "shift_start_time": (
                                shift.start_time.isoformat()
                                if shift.start_time
                                else None
                            ),
                            "shift_end_time": (
                                shift.end_time.isoformat() if shift.end_time else None
                            ),
                        },
                        delivered=True,
                    )
                    db.add(in_app_log)
                    shift_notifications += 1
                except Exception as e:
                    logger.error(
                        f"Failed to create post-shift validation notification "
                        f"for officer {officer.id}, shift {shift.id}: {e}"
                    )

                # Email notification, unless the department switched the
                # Post-Shift Validation template off (the bell above stays)
                if (
                    officer.email
                    and not shift_validation_email_off
                    and member_receives_email(
                        officer.notification_preferences,
                        EmailKind.SCHEDULING_DUTIES,
                        department_required_kinds(org),
                    )
                ):
                    try:
                        email_service = EmailService(organization=org)

                        # Not template variables: they follow the template's
                        # own body, and only when there is something to say.
                        extra_html = ""
                        extra_text = ""
                        if pending_checklists:
                            cl_items = "".join(
                                f"<li>{_html.escape(n)}</li>"
                                for n in pending_checklists
                            )
                            extra_html += (
                                "<h2>Outstanding end-of-shift checklists</h2>"
                                f"<ul>{cl_items}</ul>"
                            )
                            extra_text += (
                                "Outstanding end-of-shift checklists: "
                                f"{', '.join(pending_checklists)}\n\n"
                            )
                        if missing_reports > 0:
                            extra_html += (
                                f"<p>{missing_reports} shift completion "
                                f"report{'s' if missing_reports != 1 else ''}"
                                " still needed.</p>"
                            )
                            extra_text += (
                                f"{missing_reports} shift completion "
                                f"report{'s' if missing_reports != 1 else ''}"
                                " still needed.\n\n"
                            )

                        # A shift has no title; name it the way the station
                        # does, by its apparatus and platoon.
                        apparatus = apparatus_map.get(str(shift.apparatus_id or ""))
                        shift_name = (
                            " · ".join(
                                p
                                for p in (
                                    getattr(apparatus, "unit_number", None)
                                    or getattr(apparatus, "name", None),
                                    shift.platoon,
                                )
                                if p
                            )
                            or "Shift"
                        )
                        if wording.title is not None:
                            shift_name = wording.title
                        (
                            v_subject,
                            v_html,
                            v_text,
                        ) = await template_svc.render_stored_or_default(
                            org,
                            EmailTemplateType.POST_SHIFT_VALIDATION,
                            {
                                "recipient_name": officer.preferred_name
                                or officer.first_name
                                or "",
                                "shift_name": shift_name,
                                "shift_date": shift_date_str,
                                "attendee_count": str(att_count),
                                **wording.template_context(),
                                "validation_url": (
                                    f"{settings.FRONTEND_URL}"
                                    f"/scheduling?shift={shift.id}"
                                ),
                            },
                            appendix_html=extra_html or None,
                            appendix_text=extra_text.strip() or None,
                        )
                        sent_count, _ = await email_service.send_email(
                            to_emails=[officer.email],
                            subject=v_subject,
                            html_body=v_html,
                            text_body=v_text,
                            db=db,
                            template_type=(
                                EmailTemplateType.POST_SHIFT_VALIDATION.value
                            ),
                        )
                        if sent_count > 0:
                            shift_emails += 1
                    except Exception as e:
                        logger.error(
                            "Failed to send post-shift validation email to {}: {}",
                            _redact_email(officer.email),
                            e,
                        )

                # Send, then commit this shift's stamp before the next shift.
                shift.activities = {**activities, "validation_notification_sent": True}
                await db.commit()
                org_notifications += shift_notifications
                org_emails += shift_emails

        except Exception as e:
            logger.error(f"Post-shift validation failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Post-shift validation", e)
            org_result["error"] = str(e)
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass

        total_notifications += org_notifications
        total_emails += org_emails
        if org_notifications > 0 or org_emails > 0:
            org_result.update(notifications=org_notifications, emails_sent=org_emails)
        if org_notifications or org_emails or "error" in org_result:
            results.append(org_result)

    logger.info(
        f"Post-shift validation complete: {total_notifications} in-app, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "post_shift_validation",
        "total_notifications": total_notifications,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


async def _shift_apparatus_names(
    db: AsyncSession, shifts: List[Any], organization_id: str
) -> Dict[str, str]:
    """Display names for the shifts' apparatus, keyed by ``shifts.apparatus_id``.

    The column is polymorphic — a full ``Apparatus`` id for a department on the
    Apparatus module, a ``BasicApparatus`` id for one that is not — so the
    lookup goes through the resolver that knows both tables and filters both on
    the organization. Reading ``basic_apparatus`` alone left the full-module
    department with no apparatus line, and named another department's unit for
    an id from its table.
    """
    from app.utils.apparatus_ref import resolve_apparatus_display_map

    display = await resolve_apparatus_display_map(
        db, {s.apparatus_id for s in shifts if s.apparatus_id}, organization_id
    )
    names: Dict[str, str] = {}
    for key, unit in display.items():
        # A full apparatus's friendly name is optional.
        label = " \u2014 ".join(part for part in (unit.unit_number, unit.name) if part)
        if label:
            names[key] = label
    return names


async def _reminded_by_event(
    db: AsyncSession, shift: Any, organization_id: str, user_ids: List[str]
) -> set[str]:
    """Who on an outreach sheet its event has already reminded.

    Read from the reminders ``run_event_reminders`` actually logged, member
    by member, and not from the event existing or being set to remind: that
    job stamps an interval for the whole event, whoever was on it at the time.
    Empty for a duty shift, for a sheet with no event, and for an event with
    a volunteer setup time.
    """
    from app.models.notification import NotificationLog
    from app.services.event_staffing_service import sheet_event
    from app.utils.volunteer_setup import owner_setup_minutes

    if getattr(shift, "is_outreach", False) is not True or not user_ids:
        return set()
    event = await sheet_event(db, str(shift.id), str(organization_id))
    if event is None or event.end_datetime is None:
        return set()
    # An event with a volunteer setup time (owner decision, 2026-12-17) tells
    # its volunteers a different time from the public. The event's reminder
    # gives the public start; only the sheet's gives the arrival time, so it
    # is not held back, and nobody on such a sheet counts as reminded.
    if owner_setup_minutes(event) > 0:
        return set()

    def aware(value: datetime) -> datetime:
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)

    rows = await db.execute(
        select(NotificationLog.recipient_id, NotificationLog.expires_at).where(
            NotificationLog.organization_id == str(organization_id),
            NotificationLog.category == "event_reminder",
            NotificationLog.action_url == f"/events/{event.id}",
            NotificationLog.recipient_id.in_(user_ids),
        )
    )
    # An event reminder expires a day after the event's end as it stood when
    # the reminder went out. One that expires at any other moment was for
    # times the event has since been moved off, and tells the volunteer
    # nothing about when to turn up now.
    current_expiry = aware(event.end_datetime) + timedelta(hours=24)
    return {
        str(recipient_id)
        for recipient_id, expires_at in rows.all()
        if expires_at is not None
        and abs(aware(expires_at) - current_expiry) < timedelta(minutes=1)
    }


# An outreach volunteer who signs up this close to the start is not reminded
# (owner decision, 2026-12-14): the signup confirmation they just received
# says everything a reminder would.
LATE_SIGNUP_CUTOFF = timedelta(hours=1)

# Under shifts.activities: the members named in the last roster sent to the
# addresses copied on an outreach sheet's reminders. Absent until one is sent.
COPY_ROSTER_KEY = "start_reminder_copy_roster"


async def _reminded_by_sheet(
    db: AsyncSession, shift: Any, organization_id: str, user_ids: List[str]
) -> set[str]:
    """Who on an outreach sheet its own reminder has already reached.

    Read from the bell entries ``run_shift_reminders`` logged, member by
    member. The ``start_reminder_sent`` stamp says only that a reminder went
    out, not to whom, so it cannot tell a volunteer who has had theirs from
    one who signed up afterwards.
    """
    from app.models.notification import NotificationLog

    if not user_ids:
        return set()
    rows = await db.execute(
        select(NotificationLog.recipient_id).where(
            NotificationLog.organization_id == str(organization_id),
            NotificationLog.category == "shift_reminder",
            NotificationLog.action_url == _reminder_action_url(shift),
            NotificationLog.recipient_id.in_(user_ids),
        )
    )
    return {str(recipient_id) for recipient_id in rows.scalars().all()}


def _reminder_action_url(shift: Any) -> str:
    return f"/scheduling/checkin?shift={shift.id}"


def _signed_up_too_late(assignment: Any, shift: Any) -> bool:
    """True for a seat taken inside ``LATE_SIGNUP_CUTOFF`` of the start.

    Judged on when the seat was taken, not on when this job runs, so a
    volunteer who signed up earlier is still reminded by a run that happens
    to fall inside the last hour.
    """
    created = assignment.created_at
    if created is None or shift.start_time is None:
        return False

    def aware(value: datetime) -> datetime:
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)

    return aware(shift.start_time) - aware(created) < LATE_SIGNUP_CUTOFF


async def _public_start_after_setup(
    db: AsyncSession, shift: Any, organization_id: str
) -> Optional[datetime]:
    """When the public arrives, for an outreach sheet that starts earlier to
    set up; None for every other shift."""
    from app.services.event_staffing_service import sheet_event
    from app.utils.volunteer_setup import owner_setup_minutes

    if getattr(shift, "is_outreach", False) is not True or shift.start_time is None:
        return None
    event = await sheet_event(db, str(shift.id), str(organization_id))
    if event is None or event.start_datetime is None:
        return None
    if owner_setup_minutes(event) <= 0:
        return None

    def aware(value: datetime) -> datetime:
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)

    public_start = aware(event.start_datetime)
    return public_start if public_start > aware(shift.start_time) else None


async def run_shift_reminders(db: AsyncSession) -> Dict[str, Any]:
    """
    Send start-of-shift reminder notifications to assigned members.

    Runs every 30 minutes. Finds shifts starting within a configurable
    lookahead window (default 2 hours) that haven't already had a
    reminder sent. Each reminder includes the list of equipment check
    templates (checklists) assigned to the shift's apparatus so members
    know what inspections to complete.

    Controlled by org.settings["shift_reminders"]:
      - enabled (bool, default True)
      - lookahead_hours (int, default 2)
      - send_email (bool, default True — emails go out until a department turns them off)
      - cc_emails (list[str], default [])
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone
    from zoneinfo import ZoneInfo

    from app.core.config import settings
    from app.core.utils import generate_uuid
    from app.models.email_template import EmailTemplateType
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.training import Shift, ShiftAssignment, ShiftPosition
    from app.services.email_service import EmailService
    from app.services.email_template_service import EmailTemplateService

    now = datetime.now(dt_timezone.utc)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_notifications = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_notifications = 0
        org_emails = 0

        try:
            await _refresh_if_expired(db, org)
            reminder_cfg = (org.settings or {}).get("shift_reminders", {})
            if not reminder_cfg.get("enabled", True):
                continue

            sr_cfg = (org.settings or {}).get("shift_reports", {})
            ct_cfg = sr_cfg.get("checklist_timing", {})
            start_checklists_enabled = ct_cfg.get("start_of_shift_enabled", True)

            lookahead_hours = reminder_cfg.get("lookahead_hours", 2)
            lookahead_end = now + timedelta(hours=lookahead_hours)

            org_tz = ZoneInfo(org.timezone if org.timezone else "America/New_York")

            shifts_result = await db.execute(
                select(Shift)
                .where(Shift.organization_id == str(org.id))
                .where(Shift.start_time.isnot(None))
                .where(Shift.start_time >= now)
                .where(Shift.start_time <= lookahead_end)
            )
            shifts = list(shifts_result.scalars().all())

            app_name_map = await _shift_apparatus_names(db, shifts, org_id)

            # Shifts frequently share an apparatus; resolve each apparatus's
            # start-of-shift templates once instead of once per shift.
            sos_template_cache: dict[tuple[str, str], list] = {}
            # The department's own seat names, read once per department: the
            # reminder and the roster it carries name a custom seat as Position
            # Names does, not by its stored value.
            seat_labels = await department_seat_labels(db, org_id)

            for shift in shifts:
                # Captured before the savepoint: rolling it back expires the
                # row, and the handler below must not lazy-load it.
                shift_id = str(shift.id)
                shift_notifications = 0
                shift_emails = 0
                try:
                    # One savepoint and one commit per shift (pitfall #36). The
                    # order is send-then-stamp — at least once: a reminder is a
                    # nuisance when duplicated, never harm. But the stamp must
                    # be durable before the next shift is tried. Committed once
                    # per organization, a later shift's failure rolled back the
                    # stamps of shifts whose emails had already gone out, and
                    # the next run sent them again — every run, for as long as
                    # that one shift kept failing.
                    async with db.begin_nested():
                        activities = shift.activities or {}
                        is_sheet = getattr(shift, "is_outreach", False) is True
                        # A duty shift is reminded once, whoever is on it at
                        # the time. An outreach sheet is looked at again for
                        # volunteers who signed up after its reminder went out
                        # (owner decision, 2026-12-14).
                        if activities.get("start_reminder_sent") and not is_sheet:
                            continue
                        wording = await shift_wording(db, shift)

                        # Fetch assignments for this shift
                        assign_result = await db.execute(
                            select(ShiftAssignment)
                            .where(ShiftAssignment.shift_id == str(shift.id))
                            .where(
                                ShiftAssignment.assignment_status.notin_(
                                    ["declined", "cancelled", "no_show"]
                                )
                            )
                        )
                        assignments = list(assign_result.scalars().all())
                        if not assignments:
                            # Don't stamp the dedup flag — no reminder was actually
                            # sent, only skipped because no one is assigned yet. If
                            # this stamped "sent" here, a crew assigned later in the
                            # same reminder window would never receive the reminder
                            # at all (CRON2-31-4): re-check on the next run instead.
                            continue

                        # Resolve apparatus name
                        apparatus_name = (
                            app_name_map.get(str(shift.apparatus_id))
                            if shift.apparatus_id
                            else None
                        )

                        # Resolve roster (member name + position).
                        # Exclude inactive users — a member who was assigned to
                        # the shift before being deactivated should not receive
                        # reminders or appear in the roster sent to others.
                        member_ids = [str(a.user_id) for a in assignments if a.user_id]
                        roster: list[dict] = []
                        user_map: dict = {}
                        if member_ids:
                            user_rows = await db.execute(
                                select(User)
                                .where(User.id.in_(member_ids))
                                .where(User.deleted_at.is_(None))
                                # A suspended member the department lets work
                                # shifts is crew like anyone else.
                                .where(
                                    User.status.in_(
                                        SuspensionPolicy.for_org(org).shift_statuses()
                                    )
                                )
                            )
                            user_map = {str(u.id): u for u in user_rows.scalars().all()}
                        for assignment in assignments:
                            user = user_map.get(str(assignment.user_id))
                            if not user:
                                continue
                            pos = assignment.position
                            pos_value = (
                                pos.value
                                if isinstance(pos, ShiftPosition)
                                else str(pos or "")
                            )
                            roster.append(
                                {
                                    "user_id": str(assignment.user_id),
                                    "name": user.display_name or user.email or "Member",
                                    # The greeting uses the name the member goes by.
                                    "first_name": user.preferred_name
                                    or user.first_name,
                                    "email": user.email,
                                    "position": pos_value,
                                    "position_label": position_label(
                                        pos_value, seat_labels
                                    ),
                                }
                            )

                        if not roster:
                            # Every assigned user was filtered out by the is_active
                            # check above — no reminder was actually sent, so don't
                            # stamp the dedup flag. Otherwise a member added or
                            # reactivated later in the same window would never
                            # receive the reminder (same shape as
                            # run_end_of_shift_checklist_reminders's member_ids
                            # guard, CRON2-31-3/4 — missed here on the sibling
                            # function that shares the exact pattern).
                            continue

                        # A volunteer the event has already reminded is not
                        # reminded again as a shift (owner decision,
                        # 2026-12-07). The rest of the sheet still is: the
                        # event's reminders go out per event at fixed
                        # intervals, so they miss anyone who signed up after
                        # the last one and everyone on an event set to send
                        # none.
                        reminded = await _reminded_by_event(
                            db, shift, org_id, [r["user_id"] for r in roster]
                        )
                        if is_sheet:
                            # Each volunteer is reminded once. One the sheet
                            # has already reminded is not messaged again when
                            # somebody joins later, and one who signed up
                            # inside the last hour is not reminded at all.
                            reminded |= await _reminded_by_sheet(
                                db, shift, org_id, [r["user_id"] for r in roster]
                            )
                            # The cut-off rests on the signup confirmation
                            # having just told them. A department that has
                            # switched assignment notices off sent none, so
                            # its late volunteers are still reminded.
                            if (
                                (org.settings or {})
                                .get("scheduling_assignment", {})
                                .get("notify_on_assignment", True)
                            ):
                                reminded |= {
                                    str(a.user_id)
                                    for a in assignments
                                    if _signed_up_too_late(a, shift)
                                }
                        recipients = [r for r in roster if r["user_id"] not in reminded]
                        # The copied addresses are sent the roster again
                        # when it has a volunteer their last copy did not
                        # list (owner decision, 2026-12-18). That includes one
                        # who joined in the last hour and is not reminded:
                        # the copy is how the department keeps its headcount.
                        roster_ids = [r["user_id"] for r in roster]
                        copy_listed = activities.get(COPY_ROSTER_KEY)
                        copy_due = (
                            is_sheet
                            and isinstance(copy_listed, list)
                            and any(uid not in copy_listed for uid in roster_ids)
                        )
                        copy_sent = False
                        if not recipients and not copy_due:
                            # Not stamped, for the reason given above: a
                            # volunteer who signs up before the next run has
                            # had no reminder from either job.
                            continue

                        # Fetch equipment check templates for the apparatus
                        checklist_names: list[str] = []
                        if (
                            shift.apparatus_id or getattr(shift, "template_id", None)
                        ) and start_checklists_enabled:
                            aid = str(shift.apparatus_id) if shift.apparatus_id else ""
                            stid = (
                                str(shift.template_id)
                                if getattr(shift, "template_id", None)
                                else ""
                            )
                            # Keyed on (apparatus, shift template) — see the
                            # end-of-shift cache for why apparatus alone is not enough.
                            key = (aid, stid)
                            if key not in sos_template_cache:
                                sos_template_cache[key] = await resolve_check_templates(
                                    db,
                                    str(org.id),
                                    aid or None,
                                    "start_of_shift",
                                    shift_template_id=stid or None,
                                )
                            checklist_names = [t.name for t in sos_template_cache[key]]

                        shift_date_str = (
                            shift.shift_date.strftime("%b %d, %Y")
                            if shift.shift_date
                            else "Unknown"
                        )
                        # to_local, not astimezone: MySQL can hand these back
                        # naive, and a naive value is UTC, not the server's
                        # own zone.
                        start_str = (
                            to_local(shift.start_time, org_tz).strftime("%H:%M")
                            if shift.start_time
                            else ""
                        )
                        end_str = (
                            to_local(shift.end_time, org_tz).strftime("%H:%M")
                            if shift.end_time
                            else ""
                        )
                        time_range = (
                            f"{start_str} \u2013 {end_str}"
                            if start_str and end_str
                            else start_str
                        )

                        # Build structured in-app message
                        msg_lines: list[str] = [
                            f"{wording.yours_on(shift_date_str)} starts at {start_str}.",
                        ]
                        # A sheet that starts ahead of its event to set up
                        # (owner decision, 2026-12-17) is not when the event
                        # starts: the event's own reminder gives the public
                        # start, and the two must not disagree.
                        public_start = await _public_start_after_setup(
                            db, shift, org_id
                        )
                        if public_start is not None:
                            public_str = to_local(public_start, org_tz).strftime(
                                "%H:%M"
                            )
                            msg_lines[0] = (
                                f"{wording.yours_on(shift_date_str)}: volunteers "
                                f"arrive at {start_str} to set up. The event "
                                f"starts at {public_str}."
                            )
                        if apparatus_name:
                            msg_lines.append(f"Apparatus: {apparatus_name}")
                        if roster:
                            roster_summary = "; ".join(
                                f"{r['name']} ({r['position_label']})"
                                for r in roster[:8]
                            )
                            if len(roster) > 8:
                                roster_summary += f"; +{len(roster) - 8} more"
                            msg_lines.append(f"Crew: {roster_summary}")
                        if checklist_names:
                            msg_lines.append(
                                f"Start-of-shift checklists: {', '.join(checklist_names)}"
                            )
                        elif not wording.is_outreach:
                            msg_lines.append(
                                "No equipment checklists are assigned for this shift."
                            )
                        message = "\n".join(msg_lines)

                        # "Shift Reminder", not "Shift Report": this is the pre-shift
                        # briefing that goes out inside the lookahead window, and the
                        # department also has a separate shift-reports feature with its
                        # own notifications ("Shift report flagged for revision"). The
                        # old subject sent members to the wrong one.
                        subject = (
                            f"{wording.noun_title} Reminder \u2014 "
                            f"{shift_date_str} at {start_str}"
                        )

                        # In-app notification for each assigned member
                        check_in_url = _reminder_action_url(shift)
                        shift_start_iso = (
                            shift.start_time.isoformat() if shift.start_time else None
                        )
                        shift_end_iso = (
                            shift.end_time.isoformat() if shift.end_time else None
                        )
                        shift_metadata: dict = {
                            "shift_id": str(shift.id),
                            "apparatus_name": apparatus_name,
                            "time_range": time_range,
                            "checklists": checklist_names,
                            "roster": [
                                {"name": r["name"], "position": r["position_label"]}
                                for r in roster
                            ],
                        }
                        if shift_start_iso:
                            shift_metadata["shift_start_time"] = shift_start_iso
                        if shift_end_iso:
                            shift_metadata["shift_end_time"] = shift_end_iso

                        for r in recipients:
                            try:
                                notif = NotificationLog(
                                    id=generate_uuid(),
                                    organization_id=str(org.id),
                                    recipient_id=r["user_id"],
                                    channel=NotificationChannel.IN_APP,
                                    category="shift_reminder",
                                    subject=subject,
                                    message=message,
                                    action_url=check_in_url,
                                    notification_metadata=shift_metadata,
                                    delivered=True,
                                )
                                db.add(notif)
                                shift_notifications += 1
                            except Exception as e:
                                logger.error(
                                    f"Failed to create shift reminder notification "
                                    f"for user {r['user_id']}, shift {shift.id}: {e}"
                                )

                        # Email \u2014 sent by default. Set send_email=False in
                        # org.settings["shift_reminders"] to suppress.
                        # Also skipped when the department switched the Shift Reminder
                        # template off; the in-app reminder above still goes out.
                        if (
                            reminder_cfg.get("send_email", True)
                            and roster
                            and not await EmailTemplateService(db).is_switched_off(
                                str(org.id), EmailTemplateType.SHIFT_REMINDER
                            )
                        ):
                            try:
                                from app.services.email_template_service import (
                                    DEFAULT_SHIFT_REMINDER_COPY_HTML,
                                    DEFAULT_SHIFT_REMINDER_COPY_SUBJECT,
                                    DEFAULT_SHIFT_REMINDER_COPY_TEXT,
                                    DEFAULT_SHIFT_REMINDER_HTML,
                                    DEFAULT_SHIFT_REMINDER_SUBJECT,
                                    DEFAULT_SHIFT_REMINDER_TEXT,
                                )
                                from app.services.email_theme import (
                                    TABLE_STYLE,
                                    TD_STYLE,
                                )
                                from app.utils.external_recipients import (
                                    dedupe_addresses,
                                )

                                # One roster per mailbox: the settings
                                # screen refuses an exact repeat only, so
                                # the same address can be saved in two cases.
                                copy_emails = dedupe_addresses(
                                    reminder_cfg.get("cc_emails")
                                )
                                email_svc = EmailService(organization=org)

                                checklist_html = ""
                                checklist_text = ""
                                if checklist_names:
                                    items = "".join(
                                        f"<li>{_html.escape(n)}</li>"
                                        for n in checklist_names
                                    )
                                    # <h2>, not <p><strong>: the shell styles
                                    # .content h2 as the section heading, and an
                                    # injected chunk that opts out of it reads as a
                                    # different email from the paragraph above it.
                                    checklist_html = (
                                        "<h2>Start-of-shift checklists</h2>"
                                        f"<ul>{items}</ul>"
                                    )
                                    checklist_text = (
                                        "Start-of-shift checklists: "
                                        + ", ".join(checklist_names)
                                    )
                                elif wording.is_outreach:
                                    checklist_html = ""
                                    checklist_text = ""
                                else:
                                    checklist_html = (
                                        "<p><em>No equipment checklists "
                                        "are assigned for this shift.</em></p>"
                                    )
                                    checklist_text = "No equipment checklists are assigned for this shift."

                                roster_html = ""
                                roster_text = ""
                                if roster:
                                    roster_rows = "".join(
                                        f'<tr><td style="{TD_STYLE}">'
                                        f"{_html.escape(r['name'])}</td>"
                                        f'<td style="{TD_STYLE}">'
                                        f"{_html.escape(r['position_label'])}</td></tr>"
                                        for r in roster
                                    )
                                    roster_html = (
                                        "<p><strong>Crew roster:</strong></p>"
                                        f'<table style="{TABLE_STYLE}" role="presentation">'
                                        f"{roster_rows}</table>"
                                    )
                                    roster_text = "Crew: " + ", ".join(
                                        f"{m['name']} ({m['position_label']})"
                                        for m in roster
                                    )

                                apparatus_html = ""
                                apparatus_text = ""
                                if apparatus_name:
                                    apparatus_html = (
                                        "<p><strong>Apparatus:</strong> "
                                        f"{_html.escape(apparatus_name)}</p>"
                                    )
                                    apparatus_text = f"Apparatus: {apparatus_name}"

                                arrival_url = (
                                    f"{settings.FRONTEND_URL}/scheduling/"
                                    f"checkin?shift={shift.id}"
                                )

                                for r in recipients:
                                    email = r["email"]
                                    if not email:
                                        continue
                                    # Skipped for the email only: the member still
                                    # appears on everyone else's crew roster.
                                    member = user_map.get(r["user_id"])
                                    if not member_receives_email(
                                        getattr(
                                            member, "notification_preferences", None
                                        ),
                                        EmailKind.SHIFT_NOTICES,
                                        department_required_kinds(org),
                                    ):
                                        continue
                                    try:
                                        # Each recipient gets their own render: the
                                        # position line and greeting differ per crew
                                        # member, so this cannot be hoisted.
                                        (
                                            r_subject,
                                            r_html,
                                            r_text,
                                        ) = await email_svc._render_with_fallback(
                                            template_type=EmailTemplateType.SHIFT_REMINDER,
                                            context={
                                                "recipient_name": r["first_name"] or "",
                                                "position": r["position_label"],
                                                "shift_date": shift_date_str,
                                                "shift_start": start_str,
                                                "time_range": time_range,
                                                "apparatus_name": apparatus_name or "",
                                                "apparatus_html": apparatus_html,
                                                "apparatus_text": apparatus_text,
                                                "roster_html": roster_html,
                                                "roster_text": roster_text,
                                                "checklist_html": checklist_html,
                                                "checklist_text": checklist_text,
                                                "arrival_url": arrival_url,
                                                **wording.template_context(),
                                            },
                                            db=db,
                                            organization_id=str(org.id),
                                            default_subject=DEFAULT_SHIFT_REMINDER_SUBJECT,
                                            default_html=DEFAULT_SHIFT_REMINDER_HTML,
                                            default_text=DEFAULT_SHIFT_REMINDER_TEXT,
                                        )
                                        sent, _ = await email_svc.send_email(
                                            to_emails=[email],
                                            subject=r_subject,
                                            html_body=r_html,
                                            text_body=r_text,
                                            db=db,
                                            template_type="shift_reminder",
                                        )
                                        if sent > 0:
                                            shift_emails += 1
                                    except Exception as email_err:
                                        logger.error(
                                            "Shift reminder email failed for {}: {}",
                                            _redact_email(email),
                                            email_err,
                                        )

                                # The copied addresses get one roster for the
                                # shift. They used to be a CC on every member's
                                # reminder: one email per crew member (owner
                                # decision 2026-12-16, SCH2-99). Rendered from
                                # the code default, with no db, because the
                                # department's stored reminder template speaks
                                # to one member about their own seat.
                                # Sent with the first reminder, and again
                                # only when the roster has gained somebody.
                                if copy_emails and (
                                    copy_due
                                    or not activities.get("start_reminder_sent")
                                ):
                                    copy_sent = True
                                    (
                                        c_subject,
                                        c_html,
                                        c_text,
                                    ) = await email_svc._render_with_fallback(
                                        template_type=EmailTemplateType.SHIFT_REMINDER,
                                        context={
                                            "shift_date": shift_date_str,
                                            "shift_start": start_str,
                                            "time_range": time_range,
                                            "apparatus_html": apparatus_html,
                                            "apparatus_text": apparatus_text,
                                            "roster_html": roster_html,
                                            "roster_text": roster_text,
                                            "checklist_html": checklist_html,
                                            "checklist_text": checklist_text,
                                            **wording.template_context(),
                                        },
                                        default_subject=DEFAULT_SHIFT_REMINDER_COPY_SUBJECT,
                                        default_html=DEFAULT_SHIFT_REMINDER_COPY_HTML,
                                        default_text=DEFAULT_SHIFT_REMINDER_COPY_TEXT,
                                    )
                                    for address in copy_emails:
                                        try:
                                            await email_svc.send_email(
                                                to_emails=[address],
                                                subject=c_subject,
                                                html_body=c_html,
                                                text_body=c_text,
                                                db=db,
                                                apply_template_copies=False,
                                            )
                                        except Exception as email_err:
                                            logger.error(
                                                "Shift roster copy failed for {}: {}",
                                                _redact_email(address),
                                                email_err,
                                            )
                            except Exception as e:
                                logger.error(
                                    "Failed to send shift reminder emails for shift {}: {}",
                                    shift.id,
                                    e,
                                )

                        # Mark as sent
                        stamped = {**activities, "start_reminder_sent": True}
                        if copy_sent and is_sheet:
                            stamped[COPY_ROSTER_KEY] = roster_ids
                        shift.activities = stamped
                    await db.commit()
                except Exception as e:
                    # This shift alone: its reminder is retried on the next run,
                    # and the department's other shifts still go out.
                    logger.error(
                        "Shift reminder failed for shift {} in org {}: {}",
                        shift_id,
                        org_id,
                        e,
                    )
                    await persist_task_error_log(
                        org_id, "Shift reminders", e, {"shift_id": shift_id}
                    )
                    results.append(
                        {"org_id": org_id, "shift_id": shift_id, "error": str(e)}
                    )
                    continue

                org_notifications += shift_notifications
                org_emails += shift_emails

        except Exception as e:
            logger.error(f"Shift reminders failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Shift reminders", e)
            results.append({"org_id": org_id, "error": str(e)})
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass
            continue

        total_notifications += org_notifications
        total_emails += org_emails
        if org_notifications > 0 or org_emails > 0:
            results.append(
                {
                    "org_id": org_id,
                    "notifications": org_notifications,
                    "emails_sent": org_emails,
                }
            )

    logger.info(
        f"Shift reminders complete: {total_notifications} in-app, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "shift_reminders",
        "total_notifications": total_notifications,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


async def run_equipment_occasion_recording(db: AsyncSession) -> Dict[str, Any]:
    """Record the equipment checklists each started shift owes (EC2-22).

    Safe to run twice: a shift already recorded and over is not looked at
    again, and one under way is rewritten only when what it owes has changed.
    """
    from app.services.equipment_occasion_service import EquipmentOccasionService

    async def _process(db_session, org):
        changed = await EquipmentOccasionService(db_session).record(str(org.id))
        await db_session.commit()
        return changed

    return await _for_each_org(db, "equipment_occasion_recording", _process)


async def run_end_of_shift_checklist_reminders(
    db: AsyncSession,
) -> Dict[str, Any]:
    """
    Remind assigned members about end-of-shift equipment checklists.

    Runs every 30 minutes. Finds shifts ending within a configurable
    lookahead window (default 1 hour) that haven't already had an
    end-of-shift checklist reminder sent. For each shift, determines
    which end-of-shift checklists have NOT yet been submitted and
    notifies assigned members about the outstanding ones.

    Controlled by org.settings["shift_reminders"]:
      - enabled (bool, default True)
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone
    from zoneinfo import ZoneInfo

    from app.core.utils import generate_uuid
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.training import Shift, ShiftAssignment, ShiftEquipmentCheck

    now = datetime.now(dt_timezone.utc)

    async def process(db_session: AsyncSession, org: Organization) -> int:
        reminder_cfg = (org.settings or {}).get("shift_reminders", {})
        if not reminder_cfg.get("enabled", True):
            return 0

        sr_cfg = (org.settings or {}).get("shift_reports", {})
        ct_cfg = sr_cfg.get("checklist_timing", {})
        if not ct_cfg.get("end_of_shift_enabled", True):
            return 0

        lookahead_end = now + timedelta(hours=1)

        org_tz = ZoneInfo(org.timezone if org.timezone else "America/New_York")

        shifts_result = await db_session.execute(
            select(Shift)
            .where(Shift.organization_id == str(org.id))
            .where(Shift.end_time.isnot(None))
            .where(Shift.end_time >= now)
            .where(Shift.end_time <= lookahead_end)
        )
        shifts = list(shifts_result.scalars().all())

        # Batch the per-shift submitted-checks and assignment lookups, and
        # resolve end-of-shift templates once per apparatus.
        shift_ids = [str(s.id) for s in shifts]
        checks_done_map: dict[str, set[str]] = {}
        assigned_map: dict[str, list[str]] = {}
        if shift_ids:
            cres = await db_session.execute(
                select(
                    ShiftEquipmentCheck.shift_id,
                    ShiftEquipmentCheck.template_id,
                ).where(
                    ShiftEquipmentCheck.shift_id.in_(shift_ids),
                    # A saved draft is still outstanding, as is_check_completed
                    # says: the crew who started it is reminded to finish it
                    # (EC2-18).
                    ShiftEquipmentCheck.overall_status != "incomplete",
                )
            )
            # An ad-hoc check has no template, so it cannot satisfy one.
            for sid, tid in cres.all():
                if tid is not None:
                    checks_done_map.setdefault(str(sid), set()).add(tid)
            asres = await db_session.execute(
                select(ShiftAssignment.shift_id, ShiftAssignment.user_id)
                .join(User, User.id == ShiftAssignment.user_id)
                .where(ShiftAssignment.shift_id.in_(shift_ids))
                .where(
                    ShiftAssignment.assignment_status.notin_(
                        ["declined", "cancelled", "no_show"]
                    )
                )
                # Exclude inactive users — matches run_shift_reminders (a
                # member assigned before being deactivated should not
                # receive reminders); previously missing here (CRON2-31-5).
                # Current members only, even where the department lets a
                # suspended member work shifts: a suspended sign-in is
                # read-only and cannot submit the checklist this asks for.
                .where(User.is_active)
            )
            for sid, uid in asres.all():
                assigned_map.setdefault(str(sid), []).append(str(uid))
        eos_template_cache: dict[tuple[str, str], list] = {}

        org_notifications = 0

        for shift in shifts:
            activities = shift.activities or {}
            if activities.get("eos_checklist_reminder_sent"):
                continue

            if not shift.apparatus_id and not getattr(shift, "template_id", None):
                # Don't stamp the dedup flag — no reminder was sent, only
                # skipped because no apparatus is assigned yet. Stamping here
                # would permanently silence the reminder even if an apparatus
                # is assigned later in the same window (CRON2-31-4).
                #
                # A shift whose template names checklists needs no apparatus to
                # have them, so the guard admits that case too.
                continue

            aid = str(shift.apparatus_id) if shift.apparatus_id else ""
            stid = str(shift.template_id) if getattr(shift, "template_id", None) else ""
            # Keyed on (apparatus, shift template) — see the reminder cache
            # above for why apparatus alone is not enough.
            key = (aid, stid)
            if key not in eos_template_cache:
                eos_template_cache[key] = await resolve_check_templates(
                    db_session,
                    str(org.id),
                    aid or None,
                    "end_of_shift",
                    shift_template_id=stid or None,
                )
            eos_templates = eos_template_cache[key]

            if not eos_templates:
                # Same reasoning: no templates resolved yet is not "reminder
                # sent" — don't silence a future run where templates exist.
                continue

            done_ids = checks_done_map.get(str(shift.id), set())
            pending = [t for t in eos_templates if str(t.id) not in done_ids]

            if not pending:
                shift.activities = {
                    **activities,
                    "eos_checklist_reminder_sent": True,
                }
                continue

            pending_names = [t.name for t in pending]
            shift_date_str = (
                shift.shift_date.strftime("%b %d, %Y")
                if shift.shift_date
                else "Unknown"
            )
            end_str = (
                shift.end_time.astimezone(org_tz).strftime("%H:%M")
                if shift.end_time
                else ""
            )

            subject = f"End-of-Shift Checklists Due \u2014 {shift_date_str}"
            checklist_list = ", ".join(pending_names)
            message = (
                f"Your shift on {shift_date_str} ends at "
                f"{end_str}. Please complete the following "
                f"end-of-shift checklists before you leave: "
                f"{checklist_list}."
            )

            member_ids = assigned_map.get(str(shift.id), [])
            if not member_ids:
                # Every assigned user was filtered out by the is_active
                # check above (or the shift has no assignments yet) — no
                # reminder was actually sent, so don't stamp the dedup flag.
                # Otherwise a member added/reactivated later in the window
                # would never receive the reminder (Codex, PR #1915).
                continue

            # Checklists live in Inventory now. Notification rows already in
            # the database keep the old path and will not resolve — they
            # are end-of-shift reminders that age out within days.
            shift_action_url = f"/inventory/checklists/my?shift={shift.id}"
            shift_metadata = {
                "shift_id": str(shift.id),
                "reminder_type": "end_of_shift_checklist",
                "shift_start_time": (
                    shift.start_time.isoformat() if shift.start_time else None
                ),
                "shift_end_time": (
                    shift.end_time.isoformat() if shift.end_time else None
                ),
            }

            for mid in member_ids:
                try:
                    notif = NotificationLog(
                        id=generate_uuid(),
                        organization_id=str(org.id),
                        recipient_id=mid,
                        channel=NotificationChannel.IN_APP,
                        category="shift_reminder",
                        subject=subject,
                        message=message,
                        action_url=shift_action_url,
                        notification_metadata=shift_metadata,
                        delivered=True,
                    )
                    db_session.add(notif)
                    org_notifications += 1
                except Exception as e:
                    logger.error(
                        "Failed to create EOS checklist "
                        "reminder for user {}, shift {}: {}",
                        mid,
                        shift.id,
                        e,
                    )

            shift.activities = {
                **activities,
                "eos_checklist_reminder_sent": True,
            }

        await db_session.commit()
        return org_notifications

    return await _for_each_org(db, "end_of_shift_checklist_reminders", process)


OUTREACH_HOURS_NOTE = (
    "These are not shift hours. Any outreach hours are credited through the "
    "event when its attendance is finalized, and may differ from this figure."
)


async def run_end_of_shift_summary(db: AsyncSession) -> Dict[str, Any]:
    """
    Send each member who attended a shift a personalized end-of-shift
    summary via email AND in-app notification.

    Runs every 30 minutes. Looks for shifts that ended within the last
    configurable window (default 4 hours) and, for each ShiftAttendance
    record on the shift, sends one email + one in-app notification with:
      - shift date, time range, and apparatus
      - hours recorded for the member
      - calls the member responded to
      - link to view their completion report (if filed)

    Per-member dispatch is idempotent: each member's summary is recorded
    in shift.activities["member_summaries_sent"] (a list of user IDs)
    so a re-run skips members whose delivery stamps were committed.

    Controlled by org.settings["shift_reports"]["member_summary"]:
      - enabled (bool, default True)
      - lookback_hours (int, default 4)
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone
    from zoneinfo import ZoneInfo

    from app.core.config import settings
    from app.core.utils import generate_uuid
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.training import (
        Shift,
        ShiftAttendance,
        ShiftCall,
        ShiftCompletionReport,
    )
    from app.services.email_service import EmailService

    now = datetime.now(dt_timezone.utc)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_notifications = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_notifications = 0
        org_emails = 0
        org_result: Dict[str, Any] = {"org_id": org_id}

        try:
            await _refresh_if_expired(db, org)
            sr_cfg = (org.settings or {}).get("shift_reports", {})
            ms_cfg = sr_cfg.get("member_summary", {})
            if not ms_cfg.get("enabled", True):
                continue

            # By default, wait for the officer to finalize the shift
            # before sending the summary — duration_minutes is computed
            # at check-out / finalization, so an unfinalized shift can
            # report 0 hours for members who haven't been checked out
            # yet. Orgs that want preliminary numbers can opt in.
            require_finalized = ms_cfg.get("require_finalized", True)

            lookback_hours = ms_cfg.get("lookback_hours", 4)
            lookback = now - timedelta(hours=lookback_hours)
            org_tz = ZoneInfo(org.timezone if org.timezone else "America/New_York")

            shifts_query = (
                select(Shift)
                .where(Shift.organization_id == str(org.id))
                .where(Shift.end_time.isnot(None))
                .where(Shift.end_time <= now)
            )
            if require_finalized:
                # The summary waits for the officer, so the window has to
                # follow the officer too: a shift finalized the next morning
                # ended outside any lookback measured from its end, and its
                # crew never got a summary. member_summaries_sent keeps a
                # shift that is reopened and finalized again from repeating.
                #
                # Only a shift that was on the schedule before it ended is
                # admitted that way. A history import writes finalized shifts
                # for dates long past with finalized_at set to the moment of
                # the import; without the created_at test every imported
                # shift would send its whole crew a summary.
                shifts_query = shifts_query.where(
                    Shift.is_finalized.is_(True),
                    or_(
                        Shift.end_time >= lookback,
                        and_(
                            Shift.finalized_at >= lookback,
                            Shift.created_at <= Shift.end_time,
                        ),
                    ),
                )
            else:
                shifts_query = shifts_query.where(Shift.end_time >= lookback)
            shifts_result = await db.execute(shifts_query)
            shifts = list(shifts_result.scalars().all())

            app_name_map = await _shift_apparatus_names(db, shifts, org_id)

            for shift in shifts:
                activities = shift.activities or {}
                already_sent = set(activities.get("member_summaries_sent") or [])
                wording = await shift_wording(db, shift)

                # Resolve apparatus name from the batch-loaded map
                apparatus_name = (
                    app_name_map.get(str(shift.apparatus_id))
                    if shift.apparatus_id
                    else None
                )

                # All attendance records for the shift
                att_result = await db.execute(
                    select(ShiftAttendance).where(
                        ShiftAttendance.shift_id == str(shift.id)
                    )
                )
                attendance_records = list(att_result.scalars().all())
                if not attendance_records:
                    continue

                # Pre-load all calls for the shift so we can attribute
                # responses to each member without a per-member query.
                calls_result = await db.execute(
                    select(
                        ShiftCall.responding_members,
                        ShiftCall.incident_type,
                    ).where(ShiftCall.shift_id == str(shift.id))
                )
                shift_calls = list(calls_result.all())

                # Map user_id -> { count, types }
                per_member_calls: dict = {}
                if shift_calls:
                    for members, incident_type in shift_calls:
                        if not members:
                            continue
                        for mid in members:
                            bucket = per_member_calls.setdefault(
                                str(mid), {"count": 0, "types": []}
                            )
                            bucket["count"] += 1
                            if incident_type:
                                bucket["types"].append(incident_type)
                else:
                    # A department on count-only call tracking has no
                    # per-incident rows to attribute from. Its member credit is
                    # the figure the officer set at close-out, already stored on
                    # the attendance record. Without this the summary tells a
                    # member "Calls responded: 0" for a shift whose own record
                    # says five, and the number they were actually credited
                    # with never reaches the person it belongs to.
                    call_svc = CallTrackingService(db)
                    shift_call_types = await call_svc.shift_type_counts(str(shift.id))
                    # A slug is a storage key. The detailed branch above puts
                    # readable incident text in this list, so resolving here
                    # is also what keeps one notification field from carrying
                    # two shapes depending on the department's mode.
                    type_labels = await call_svc.type_labels(str(shift.organization_id))
                    flat_types: list[str] = []
                    for slug in sorted(shift_call_types):
                        label = type_labels.get(slug, slug)
                        flat_types.extend([label] * shift_call_types[slug])
                    for att in attendance_records:
                        credited = int(att.call_count or 0)
                        if credited <= 0:
                            continue
                        per_member_calls[str(att.user_id)] = {
                            "count": credited,
                            "types": flat_types[:credited],
                        }

                # Pre-load completion reports keyed by trainee
                rep_result = await db.execute(
                    select(
                        ShiftCompletionReport.id,
                        ShiftCompletionReport.trainee_id,
                    ).where(
                        ShiftCompletionReport.shift_id == str(shift.id),
                        # Close-out drafts a report for each trainee; until it
                        # is approved they can neither open nor acknowledge it.
                        ShiftCompletionReport.review_status == "approved",
                    )
                )
                report_by_trainee = {str(r[1]): str(r[0]) for r in rep_result.all()}

                shift_date_str = (
                    shift.shift_date.strftime("%b %d, %Y")
                    if shift.shift_date
                    else "Unknown"
                )
                start_str = (
                    shift.start_time.astimezone(org_tz).strftime("%H:%M")
                    if shift.start_time
                    else ""
                )
                end_str = (
                    shift.end_time.astimezone(org_tz).strftime("%H:%M")
                    if shift.end_time
                    else ""
                )
                time_range = (
                    f"{start_str} – {end_str}" if start_str and end_str else start_str
                )

                # Resolve member users in one query
                user_ids = [
                    str(att.user_id) for att in attendance_records if att.user_id
                ]
                user_rows = await db.execute(select(User).where(User.id.in_(user_ids)))
                user_map = {str(u.id): u for u in user_rows.scalars().all()}

                newly_sent: list[str] = []
                shift_notifications = 0
                shift_emails = 0

                for att in attendance_records:
                    uid = str(att.user_id)
                    if uid in already_sent:
                        continue
                    user = user_map.get(uid)
                    if not user or not user.is_active:
                        continue

                    hours = (
                        hours_from_minutes(att.duration_minutes)
                        if att.duration_minutes
                        else 0.0
                    )
                    call_info = per_member_calls.get(uid, {"count": 0, "types": []})
                    call_count = call_info["count"]
                    call_types = call_info["types"]
                    call_type_rollup = _rollup_call_types(call_types)
                    report_id = report_by_trainee.get(uid)

                    is_preliminary = not bool(shift.is_finalized)
                    summary_name = f"{wording.noun_title} Summary"
                    subject_prefix = (
                        f"Preliminary {summary_name}"
                        if is_preliminary
                        else summary_name
                    )
                    subject = f"{subject_prefix} — {shift_date_str}"
                    summary_lines = [
                        f"{wording.yours_on(shift_date_str)} ({time_range}) "
                        f"has ended.",
                        f"Hours recorded: {hours}",
                        f"Calls responded: {call_count}",
                    ]
                    if wording.is_outreach:
                        # Nobody ran calls from a station tour, and the figure
                        # is what the sheet recorded, not what is credited:
                        # the event credits from its scheduled start, to the
                        # category its type maps to, if it maps to one
                        # (outreach_sheet_credit). Promising the recorded
                        # figure as credit told an early arrival too much.
                        summary_lines[1:] = [
                            f"Time recorded on the signup sheet: {hours} "
                            f"hours. {OUTREACH_HOURS_NOTE}"
                        ]
                    if apparatus_name:
                        summary_lines.insert(1, f"Apparatus: {apparatus_name}")
                    if call_types:
                        summary_lines.append(
                            "Call types: " + _format_call_type_rollup(call_type_rollup)
                        )
                    if is_preliminary:
                        summary_lines.append(
                            "These figures are preliminary — your hours "
                            "and call count may change once the shift "
                            "officer finalizes the shift."
                        )
                    if report_id:
                        summary_lines.append(
                            "A shift completion report has been filed for "
                            "you — please review and acknowledge it."
                        )
                    message = "\n".join(summary_lines)

                    action_url = (
                        f"/scheduling?tab=shift-reports&report={report_id}"
                        if report_id
                        else f"/scheduling?shift={shift.id}"
                    )

                    metadata = {
                        "shift_id": str(shift.id),
                        "hours_recorded": hours,
                        "calls_responded": call_count,
                        "call_types": call_types,
                        "apparatus_name": apparatus_name,
                        "report_id": report_id,
                        "is_preliminary": is_preliminary,
                        "shift_start_time": (
                            shift.start_time.isoformat() if shift.start_time else None
                        ),
                        "shift_end_time": (
                            shift.end_time.isoformat() if shift.end_time else None
                        ),
                    }

                    # In-app notification
                    in_app_ok = False
                    try:
                        notif = NotificationLog(
                            id=generate_uuid(),
                            organization_id=str(org.id),
                            recipient_id=uid,
                            channel=NotificationChannel.IN_APP,
                            category="shift_summary",
                            subject=subject,
                            message=message,
                            action_url=action_url,
                            notification_metadata=metadata,
                            delivered=True,
                        )
                        db.add(notif)
                        shift_notifications += 1
                        in_app_ok = True
                    except Exception as e:
                        logger.error(
                            "Failed end-of-shift in-app summary for user "
                            "{}, shift {}: {}",
                            uid,
                            shift.id,
                            e,
                        )

                    # Email
                    # An email is due only where one can go: with email off for
                    # the department, waiting on it would re-send the in-app
                    # notice every run for the whole lookback window.
                    email_svc = EmailService(organization=org)
                    email_due = (
                        bool(user.email)
                        and email_svc.can_send
                        and member_receives_email(
                            user.notification_preferences,
                            EmailKind.SHIFT_NOTICES,
                            department_required_kinds(org),
                        )
                    )
                    email_ok = False
                    if email_due:
                        try:
                            from app.services.email_service import wrap_email_body

                            full_url = f"{settings.FRONTEND_URL}{action_url}"

                            hours_label = (
                                "Time on the signup sheet"
                                if wording.is_outreach
                                else "Hours"
                            )
                            outreach_html = (
                                f"<p>{_html.escape(OUTREACH_HOURS_NOTE)}</p>"
                                if wording.is_outreach
                                else ""
                            )
                            details_rows = [
                                "<tr><td style='padding:2px 8px;color:#555'>"
                                "Date</td>"
                                f"<td style='padding:2px 8px'><strong>"
                                f"{_html.escape(shift_date_str)}"
                                "</strong></td></tr>",
                                "<tr><td style='padding:2px 8px;color:#555'>"
                                "Time</td>"
                                f"<td style='padding:2px 8px'><strong>"
                                f"{_html.escape(time_range)}"
                                "</strong></td></tr>",
                                "<tr><td style='padding:2px 8px;color:#555'>"
                                f"{hours_label}</td>"
                                f"<td style='padding:2px 8px'><strong>"
                                f"{hours}"
                                "</strong></td></tr>",
                            ]
                            if not wording.is_outreach:
                                details_rows.append(
                                    "<tr><td style='padding:2px 8px;color:#555'>"
                                    "Calls</td>"
                                    f"<td style='padding:2px 8px'><strong>"
                                    f"{call_count}"
                                    "</strong></td></tr>"
                                )
                            if apparatus_name:
                                details_rows.insert(
                                    0,
                                    "<tr><td style='padding:2px 8px;color:#555'>"
                                    "Apparatus</td>"
                                    "<td style='padding:2px 8px'><strong>"
                                    f"{_html.escape(apparatus_name)}"
                                    "</strong></td></tr>",
                                )
                            details_html = (
                                "<table style='border-collapse:collapse;"
                                "margin:0 0 12px 0' role='presentation'>"
                                + "".join(details_rows)
                                + "</table>"
                            )

                            call_types_html = ""
                            if call_type_rollup:
                                # width:1% + nowrap keeps the count column
                                # snug against the type name even where the
                                # email stylesheet stretches tables full-width.
                                type_rows = "".join(
                                    "<tr><td style='padding:2px 8px;"
                                    "text-align:right;width:1%;"
                                    "white-space:nowrap'><strong>"
                                    f"{count}</strong></td>"
                                    "<td style='padding:2px 8px'>"
                                    f"{_html.escape(name)}</td></tr>"
                                    for name, count in call_type_rollup
                                )
                                call_types_html = (
                                    "<p><strong>Call types:</strong></p>"
                                    "<table style='border-collapse:collapse;"
                                    "margin:0 0 12px 0' role='presentation'>"
                                    f"{type_rows}</table>"
                                )

                            report_html = ""
                            if report_id:
                                report_html = (
                                    "<p>A shift completion report has been "
                                    "filed for you. Please review the "
                                    "officer's notes and acknowledge it.</p>"
                                )

                            preliminary_html = ""
                            if is_preliminary:
                                preliminary_html = (
                                    "<p style='background:#fff7ed;"
                                    "border-left:4px solid #f97316;"
                                    "padding:8px 12px;color:#7c2d12'>"
                                    "<strong>Preliminary:</strong> these "
                                    "figures may change once the shift "
                                    "officer finalizes the shift.</p>"
                                )

                            end_summary_name = (
                                "Event Summary"
                                if wording.is_outreach
                                else "End-of-Shift Summary"
                            )
                            ended_html = (
                                _html.escape(str(wording.title))
                                if wording.title is not None
                                else "Your shift"
                            )
                            email_title = (
                                f"Preliminary {end_summary_name}"
                                if is_preliminary
                                else end_summary_name
                            )

                            e_first = _html.escape(
                                user.preferred_name or user.first_name or ""
                            )
                            sent, _ = await email_svc.send_email(
                                to_emails=[user.email],
                                subject=subject,
                                html_body=wrap_email_body(
                                    org,
                                    email_title,
                                    f"<p>Hello {e_first},</p>"
                                    f"<p>{ended_html} has ended. Below is a "
                                    "summary of what was recorded:</p>"
                                    f"{preliminary_html}"
                                    f"{details_html}"
                                    f"{outreach_html}"
                                    f"{call_types_html}"
                                    f"{report_html}"
                                    "<p style='text-align: center;'>"
                                    f"<a href='{_html.escape(full_url)}' "
                                    "class='button' role='link'>"
                                    f"View {wording.noun_title} Details</a></p>",
                                ),
                                text_body=(
                                    f"Hi {user.preferred_name or user.first_name or ''},\n\n"
                                    f"{end_summary_name}\n"
                                    f"Date: {shift_date_str}\n"
                                    f"Time: {time_range}\n"
                                    + (
                                        f"Apparatus: {apparatus_name}\n"
                                        if apparatus_name
                                        else ""
                                    )
                                    + (
                                        f"{hours_label}: {hours} hours\n"
                                        f"{OUTREACH_HOURS_NOTE}\n"
                                        if wording.is_outreach
                                        else f"Hours recorded: {hours}\n"
                                        f"Calls responded: {call_count}\n"
                                    )
                                    + (
                                        "Call types: "
                                        + _format_call_type_rollup(call_type_rollup)
                                        + "\n"
                                        if call_type_rollup
                                        else ""
                                    )
                                    + (
                                        "\nA shift completion report has been "
                                        "filed for you — please review and "
                                        "acknowledge it.\n"
                                        if report_id
                                        else ""
                                    )
                                    + f"\nView {wording.noun_title} Details: {full_url}"
                                ),
                                db=db,
                                template_type="end_of_shift_summary",
                            )
                            if sent > 0:
                                shift_emails += 1
                                email_ok = True
                        except Exception as email_err:
                            logger.error(
                                "End-of-shift summary email failed for {}: {}",
                                _redact_email(user.email),
                                email_err,
                            )

                    # Delivered means the email went, when one was due: email
                    # is the channel of record (pitfall #18), so a member whose
                    # email failed is retried on the next run, inside the
                    # lookback window, even though that repeats the in-app
                    # notice (owner decision CRON-31-7). A member who gets no
                    # email is delivered once the in-app notice is written.
                    if email_ok if email_due else in_app_ok:
                        newly_sent.append(uid)

                if newly_sent:
                    shift.activities = {
                        **activities,
                        "member_summaries_sent": list(already_sent | set(newly_sent)),
                    }

                # Send, then commit this shift's stamps before the next shift.
                await db.commit()
                org_notifications += shift_notifications
                org_emails += shift_emails

        except Exception as e:
            logger.error(f"End-of-shift summary failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "End-of-shift summary", e)
            org_result["error"] = str(e)
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass

        total_notifications += org_notifications
        total_emails += org_emails
        if org_notifications > 0 or org_emails > 0:
            org_result.update(notifications=org_notifications, emails_sent=org_emails)
        if org_notifications or org_emails or "error" in org_result:
            results.append(org_result)

    logger.info(
        f"End-of-shift summary complete: {total_notifications} in-app, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "end_of_shift_summary",
        "total_notifications": total_notifications,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


async def run_trainee_report_escalation(db: AsyncSession) -> Dict[str, Any]:
    """
    Escalate shift completion reports awaiting trainee acknowledgment.

    Runs daily. For each approved ShiftCompletionReport that has not been
    acknowledged by the trainee within N days (default 7), send an
    escalation reminder to the trainee AND notify the filing officer plus
    training officers that the trainee is overdue.

    Controlled by org.settings["shift_reports"]["follow_up"]:
      - enabled (bool, default True)
      - acknowledgment_days (int, default 7)
      - max_reminders (int, default 3) — stop reminding after N reminders
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone

    from app.core.config import settings
    from app.core.constants import ROLE_TRAINING_OFFICER
    from app.core.utils import generate_uuid
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.training import ShiftCompletionReport
    from app.models.user import Role, user_roles
    from app.services.email_service import EmailService, wrap_email_body

    now = datetime.now(dt_timezone.utc)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_escalations = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_escalations = 0
        org_emails = 0

        try:
            await _refresh_if_expired(db, org)
            sr_cfg = (org.settings or {}).get("shift_reports", {})
            fu_cfg = sr_cfg.get("follow_up", {})
            if not fu_cfg.get("enabled", True):
                continue

            ack_days = int(fu_cfg.get("acknowledgment_days", 7))
            max_reminders = int(fu_cfg.get("max_reminders", 3))
            cutoff = now - timedelta(days=ack_days)

            # Find approved reports still unacknowledged at the cutoff
            rep_result = await db.execute(
                select(ShiftCompletionReport)
                .where(ShiftCompletionReport.organization_id == str(org.id))
                .where(ShiftCompletionReport.review_status == "approved")
                .where(ShiftCompletionReport.trainee_acknowledged.is_(False))
                # The wait starts when the trainee could first see the report:
                # its approval, where it went through review.
                .where(
                    func.coalesce(
                        ShiftCompletionReport.reviewed_at,
                        ShiftCompletionReport.created_at,
                    )
                    <= cutoff
                )
            )
            reports = list(rep_result.scalars().all())
            if not reports:
                continue

            # Resolve training officers for the org once
            t_role_result = await db.execute(
                select(Role)
                .where(Role.slug == ROLE_TRAINING_OFFICER)
                .where(Role.organization_id == str(org.id))
            )
            t_role = t_role_result.scalar_one_or_none()
            training_officers: list = []
            if t_role:
                t_users = await db.execute(
                    select(User)
                    .join(user_roles, User.id == user_roles.c.user_id)
                    .where(user_roles.c.position_id == t_role.id)
                    .where(User.organization_id == str(org.id))
                    .where(User.is_active.is_(True))
                )
                training_officers = list(t_users.scalars().all())

            email_svc = EmailService(organization=org)

            for report in reports:
                # Track reminder count via review_history JSON
                history = list(report.review_history or [])
                reminders_sent = sum(
                    1 for entry in history if entry.get("status") == "ack_reminder"
                )
                if reminders_sent >= max_reminders:
                    continue

                trainee = report.trainee
                officer = report.officer
                # A member who has left has nobody to acknowledge for.
                if not trainee or not trainee.is_active:
                    continue

                shift_date_str = (
                    report.shift_date.strftime("%b %d, %Y")
                    if report.shift_date
                    else "Unknown"
                )
                report_url = f"/scheduling?tab=shift-reports&report={report.id}"
                full_url = f"{settings.FRONTEND_URL}{report_url}"
                trainee_subject = (
                    f"Reminder: Acknowledge your shift report from {shift_date_str}"
                )
                trainee_message = (
                    f"You have a shift completion report from "
                    f"{shift_date_str} that needs your acknowledgment. "
                    f"Please review and confirm so your training "
                    f"progress can be finalized."
                )

                # Reminder to trainee — in-app + email
                try:
                    db.add(
                        NotificationLog(
                            id=generate_uuid(),
                            organization_id=str(org.id),
                            recipient_id=str(trainee.id),
                            channel=NotificationChannel.IN_APP,
                            category="shift_report_followup",
                            subject=trainee_subject,
                            message=trainee_message,
                            action_url=report_url,
                            notification_metadata={
                                "report_id": str(report.id),
                                "reminder_number": reminders_sent + 1,
                            },
                            delivered=True,
                        )
                    )
                    org_escalations += 1
                except Exception as e:
                    logger.error(
                        "Failed in-app trainee escalation for report {}: {}",
                        report.id,
                        e,
                    )

                if trainee.email and member_receives_email(
                    trainee.notification_preferences,
                    EmailKind.SHIFT_NOTICES,
                    department_required_kinds(org),
                ):
                    try:
                        e_first = _html.escape(
                            trainee.preferred_name or trainee.first_name or ""
                        )
                        e_date = _html.escape(shift_date_str)
                        sent, _ = await email_svc.send_email(
                            to_emails=[trainee.email],
                            subject=trainee_subject,
                            html_body=wrap_email_body(
                                org,
                                "Action Required: Acknowledge Shift Report",
                                f"<p>Hello {e_first},</p>"
                                f"<p>You have a shift completion report "
                                f"from <strong>{e_date}</strong> awaiting "
                                "your acknowledgment.</p>"
                                "<p>Reviewing and acknowledging the report "
                                "lets your training progress be finalized.</p>"
                                "<p style='text-align: center;'>"
                                f"<a href='{_html.escape(full_url)}' "
                                "class='button' role='link'>"
                                "Review Report</a></p>",
                            ),
                            text_body=(
                                f"Hi {trainee.preferred_name or trainee.first_name or ''},\n\n"
                                f"{trainee_message}\n\n"
                                f"Review Report: {full_url}"
                            ),
                            db=db,
                            template_type="shift_report_acknowledgment_reminder",
                        )
                        if sent > 0:
                            org_emails += 1
                    except Exception as e:
                        logger.error(
                            "Failed trainee escalation email for {}: {}",
                            _redact_email(trainee.email),
                            e,
                        )

                # Notify officer + training officers (in-app only, to avoid
                # spamming them with one email per overdue report)
                officer_subject = f"Trainee report unacknowledged — {shift_date_str}"
                officer_message = (
                    f"{trainee.display_name or trainee.email or 'Trainee'} "
                    f"has not acknowledged their shift report for "
                    f"{shift_date_str}, which has been waiting at least "
                    f"{ack_days} day{'s' if ack_days != 1 else ''}."
                )
                officer_recipients = set()
                if officer:
                    officer_recipients.add(str(officer.id))
                for to_user in training_officers:
                    officer_recipients.add(str(to_user.id))
                officer_recipients.discard(str(trainee.id))

                for rid in officer_recipients:
                    try:
                        db.add(
                            NotificationLog(
                                id=generate_uuid(),
                                organization_id=str(org.id),
                                recipient_id=rid,
                                channel=NotificationChannel.IN_APP,
                                category="shift_report_followup",
                                subject=officer_subject,
                                message=officer_message,
                                action_url=report_url,
                                notification_metadata={
                                    "report_id": str(report.id),
                                    "trainee_id": str(trainee.id),
                                    "days_overdue": ack_days,
                                },
                                delivered=True,
                            )
                        )
                    except Exception as e:
                        logger.error(
                            "Failed officer escalation notification "
                            "for report {}, recipient {}: {}",
                            report.id,
                            rid,
                            e,
                        )

                # Append to review_history so we can rate-limit
                history.append(
                    {
                        "status": "ack_reminder",
                        "timestamp": now.isoformat(),
                        "reminder_number": reminders_sent + 1,
                    }
                )
                report.review_history = history

            await db.commit()

        except Exception as e:
            logger.error(f"Trainee report escalation failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Trainee report escalation", e)
            results.append({"org_id": org_id, "error": str(e)})
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass
            continue

        total_escalations += org_escalations
        total_emails += org_emails
        if org_escalations > 0:
            results.append(
                {
                    "org_id": org_id,
                    "escalations": org_escalations,
                    "emails_sent": org_emails,
                }
            )

    logger.info(
        f"Trainee report escalation complete: {total_escalations} reports, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "trainee_report_escalation",
        "total_escalations": total_escalations,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


def _format_relative_time(event_time: datetime, now: datetime) -> str:
    """Format a future time as a relative description."""
    delta = event_time - now
    hours = delta.total_seconds() / 3600
    if hours < 1:
        minutes = int(delta.total_seconds() / 60)
        return f"in {minutes} minute{'s' if minutes != 1 else ''}"
    elif hours < 24:
        whole = round(hours)
        return f"in {whole} hour{'s' if whole != 1 else ''}"
    else:
        days = round(hours / 24)
        return f"in {days} day{'s' if days != 1 else ''}"


async def run_audit_log_ship(db: AsyncSession) -> Dict[str, Any]:
    """Ship new audit rows to the configured off-host collector (SIEM).

    No-op unless AUDIT_SHIP_WEBHOOK_URL is set. Watermark-based: only rows
    the collector has not acknowledged are sent, and a failed delivery is
    retried on the next run. See app/services/audit_ship_service.py.
    """
    from app.services.audit_ship_service import ship_new_audit_logs

    result = await ship_new_audit_logs(db)
    result["task"] = "audit_log_ship"
    return result


async def run_audit_chain_seal(db: AsyncSession) -> Dict[str, Any]:
    """Seal audit rows that commit-time sealing missed (SEC2-28-10).

    Every audited commit asks for a seal in the background, but that request
    lives in the committing process: a worker that exits first, or a sealing
    attempt that fails, leaves rows unsealed. They stay out of verification
    and shipping until sealed, so this sweeps them up. Each batch commits on
    its own, keeping the chain-head lock short.
    """
    from app.core.audit import _SEAL_BATCH_SIZE, audit_logger

    sealed = 0
    try:
        while True:
            batch = await audit_logger.seal_pending(db)
            await db.commit()
            sealed += batch
            if batch < _SEAL_BATCH_SIZE:
                break
    except Exception as e:
        logger.error(f"Audit chain sealing failed: {e}")
        await db.rollback()
        return {"task": "audit_chain_seal", "total_processed": sealed, "error": str(e)}
    return {"task": "audit_chain_seal", "total_processed": sealed}


async def run_audit_log_archival(db: AsyncSession) -> Dict[str, Any]:
    """
    Archive old audit logs for HIPAA compliance and long-term retention.

    This task:
    1. Identifies audit log entries older than 90 days without a checkpoint
    2. Creates integrity checkpoints covering those entries
    3. Verifies the hash chain integrity of the archived range
    4. Enforces HIPAA_AUDIT_RETENTION_DAYS: exports rows past retention to
       a gzipped JSONL archive (AUDIT_ARCHIVE_DIR) and purges them, with a
       keyed attestation so the surviving chain still verifies
    5. Logs the archival operation itself

    Designed to run weekly so that all audit data eventually gets
    checkpointed, enabling confident long-term integrity verification.
    """
    from datetime import timedelta, timezone

    from sqlalchemy import func

    from app.core.audit import audit_logger, log_audit_event, verify_audit_log_integrity
    from app.models.audit import AuditLog, AuditLogCheckpoint

    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=90)
    results: Dict[str, Any] = {
        "task": "audit_log_archival",
        "checkpoints_created": 0,
        "entries_checkpointed": 0,
        "integrity_verified": False,
        "errors": [],
    }

    try:
        # Find the latest checkpoint's last_log_id
        latest_cp = await db.execute(
            select(AuditLogCheckpoint)
            .order_by(AuditLogCheckpoint.last_log_id.desc())
            .limit(1)
        )
        latest_checkpoint = latest_cp.scalar_one_or_none()
        last_checkpointed_id = latest_checkpoint.last_log_id if latest_checkpoint else 0

        # Find audit log entries older than 90 days that haven't been checkpointed
        old_logs_query = (
            select(func.min(AuditLog.id), func.max(AuditLog.id), func.count())
            .where(AuditLog.id > last_checkpointed_id)
            .where(AuditLog.timestamp < cutoff)
        )
        old_result = await db.execute(old_logs_query)
        row = old_result.one_or_none()

        if row and row[2] and row[2] > 0:
            min_id, max_id = row[0], row[1]

            # Create checkpoint for the range (in batches of 10000)
            batch_start = min_id
            while batch_start <= max_id:
                batch_end = min(batch_start + 9999, max_id)

                # Verify batch count
                batch_count_result = await db.execute(
                    select(func.count())
                    .select_from(AuditLog)
                    .where(AuditLog.id >= batch_start)
                    .where(AuditLog.id <= batch_end)
                )
                batch_count = batch_count_result.scalar() or 0

                if batch_count > 0:
                    try:
                        checkpoint = await audit_logger.create_checkpoint(
                            db, batch_start, batch_end
                        )
                        results["checkpoints_created"] += 1
                        results["entries_checkpointed"] += checkpoint.total_entries
                        logger.info(
                            f"Audit archival: created checkpoint for logs "
                            f"{batch_start}-{batch_end} ({checkpoint.total_entries} entries)"
                        )
                    except ValueError as e:
                        results["errors"].append(
                            f"Checkpoint {batch_start}-{batch_end}: {e}"
                        )

                batch_start = batch_end + 1

            await db.flush()

        # Verify overall integrity
        integrity_result = await verify_audit_log_integrity(db)
        results["integrity_verified"] = integrity_result["verified"]
        if not integrity_result["verified"]:
            from app.services.security_monitoring import security_monitor

            # The status reads no longer raise this alert (SEC2-11), so the
            # scheduled check does: otherwise a broken chain would reach the
            # alerts screen only when somebody ran a manual check.
            await security_monitor.report_log_tampering(db, integrity_result)
            results["errors"].extend(
                [
                    f"Integrity error at log {e['log_id']}: {e['error']}"
                    for e in integrity_result.get("errors", [])[:5]
                ]
            )

        # Enforce HIPAA_AUDIT_RETENTION_DAYS: export-and-purge rows past
        # retention. Checkpoint-aligned, integrity-gated, and attested so
        # the surviving chain still verifies (see archive_expired_logs).
        from app.core.config import settings

        retention = await audit_logger.archive_expired_logs(
            db,
            retention_days=settings.HIPAA_AUDIT_RETENTION_DAYS,
            archive_dir=settings.AUDIT_ARCHIVE_DIR,
        )
        results["purged_entries"] = retention["purged_entries"]
        results["archive_file"] = retention["archive_file"]
        if retention["skipped_reason"] == (
            "integrity verification failed - refusing to purge"
        ):
            results["errors"].append(retention["skipped_reason"])

        # Log the archival operation
        await log_audit_event(
            db=db,
            event_type="audit_log_archival",
            event_category="security",
            severity="info",
            event_data={
                "checkpoints_created": results["checkpoints_created"],
                "entries_checkpointed": results["entries_checkpointed"],
                "integrity_verified": results["integrity_verified"],
                "purged_entries": retention["purged_entries"],
                "purge_range": (
                    f"{retention['purge_start_id']}-{retention['purge_end_id']}"
                    if retention["purged_entries"]
                    else None
                ),
                "archive_file": retention["archive_file"],
                "errors_count": len(results["errors"]),
            },
        )

        await db.commit()

        logger.info(
            f"Audit log archival complete: {results['checkpoints_created']} checkpoints, "
            f"{results['entries_checkpointed']} entries, "
            f"integrity={'OK' if results['integrity_verified'] else 'FAILED'}"
        )

    except Exception as e:
        logger.error(f"Audit log archival failed: {e}")
        results["errors"].append(str(e))
        # A flush/execute-level failure leaves the session in a failed
        # transaction state; without this, get_session()'s own commit on a
        # graceful 200 return would itself raise, turning this into an
        # unhandled 500 despite the try/except being designed to avoid
        # exactly that (CRON2-31-9).
        try:
            await db.rollback()
        except Exception:
            pass

    return results


# How long a scheduled email may read as being sent before the run sending it
# is taken to have been interrupted. Far longer than any mail server timeout.
SCHEDULED_EMAIL_SENDING_LIMIT = timedelta(hours=1)


async def run_scheduled_emails(db: AsyncSession) -> Dict[str, Any]:
    """Process pending scheduled emails that are due to be sent.

    Uses a Redis lock to prevent concurrent execution when overlapping
    cron triggers fire (e.g. two workers processing the same batch).
    """
    from app.core.cache import cache_manager

    # Acquire a Redis lock to prevent concurrent execution
    lock_key = "lock:run_scheduled_emails"
    lock_ttl = 120  # 2 minutes max (loop runs every 60s)
    if cache_manager.is_connected and cache_manager.redis_client:
        acquired = await cache_manager.redis_client.set(
            lock_key, "1", nx=True, ex=lock_ttl
        )
        if not acquired:
            logger.info("Scheduled emails: skipped (another instance is running)")
            return {"sent": 0, "failed": 0, "total_processed": 0, "skipped": True}
    else:
        logger.warning("Scheduled emails: Redis unavailable, running without lock")

    try:
        return await _run_scheduled_emails_inner(db)
    finally:
        # Release the lock
        if cache_manager.is_connected and cache_manager.redis_client:
            try:
                await cache_manager.redis_client.delete(lock_key)
            except Exception:
                pass


async def _run_scheduled_emails_inner(db: AsyncSession) -> Dict[str, Any]:
    """Inner implementation for run_scheduled_emails (after lock acquired)."""
    from datetime import datetime as _dt
    from datetime import timezone as _tz

    from sqlalchemy.orm import selectinload

    from app.models.email_template import (
        EmailTemplateType,
        ScheduledEmail,
        ScheduledEmailStatus,
    )
    from app.services.email_service import EmailService
    from app.services.email_template_service import (
        EmailTemplateService,
        is_always_sent,
        is_never_scheduled,
        markup_variables_in,
        template_copies_apply,
    )

    now = _dt.now(_tz.utc)

    # A row still SENDING long after its send began belongs to a run that was
    # interrupted. Whether the mail server took it is unknown, so it is closed
    # with that said rather than sent again: a scheduled email goes out at most
    # once (owner decision MSG2-24; pitfall #36).
    await db.execute(
        update(ScheduledEmail)
        .where(
            ScheduledEmail.status == ScheduledEmailStatus.SENDING,
            ScheduledEmail.updated_at < now - SCHEDULED_EMAIL_SENDING_LIMIT,
        )
        .values(
            status=ScheduledEmailStatus.FAILED,
            error_message=(
                "The server stopped while sending this email, so it may or may "
                "not have gone out. It was not sent again. Check with a "
                "recipient before scheduling another."
            ),
        )
        .execution_options(synchronize_session=False)
    )
    await db.commit()

    # Joined to Organization and filtered the same way every other org-spanning
    # runner in this file is (`isnot(False)`, not `== True`, so a row whose flag
    # was never populated still counts as active). Without it a decommissioned
    # department keeps mailing its members every scheduled email still sitting
    # PENDING — the `if not org` check below only catches a *deleted* org row,
    # not a deactivated one. This is the CRON2-31-11 / CRON-31-5 shape, fixed in
    # the sibling `run_publish_scheduled_messages` as CRON3-31-1 and missed here
    # because that pass was scoped to its own diff.
    #
    # Filtered rather than retired: an inactive org's rows stay PENDING, so a
    # department that is reactivated keeps whatever it had queued instead of
    # this task having destroyed it.
    result = await db.execute(
        select(ScheduledEmail)
        .join(Organization, Organization.id == ScheduledEmail.organization_id)
        .where(
            ScheduledEmail.status == ScheduledEmailStatus.PENDING,
            ScheduledEmail.scheduled_at <= now,
            Organization.active.isnot(False),
        )
        .options(selectinload(ScheduledEmail.organization))
        .limit(100)
    )
    pending = list(result.scalars().all())

    sent = 0
    failed = 0
    needs_refresh = False
    for item in pending:
        try:
            if needs_refresh:
                # A prior item's rollback (below) expired every persistent
                # object in the session, including this pre-fetched item
                # and its selectin-loaded `organization` relationship.
                # Refresh the item's own columns and re-fetch its org
                # explicitly rather than touching the expired relationship
                # attribute directly, which would trigger an implicit lazy
                # load outside the async greenlet bridge and raise
                # MissingGreenlet (Codex, PR #1915).
                await db.refresh(item)
                org = await db.get(
                    Organization, item.organization_id, populate_existing=True
                )
            else:
                org = item.organization
            # Re-read the status under a row lock before sending. The batch
            # above was read without one, so an email cancelled since then
            # would otherwise still go out; the cancel endpoint takes the same
            # lock, so a cancel and a send of one row serialize.
            current_status = (
                await db.execute(
                    select(ScheduledEmail.status)
                    .where(ScheduledEmail.id == item.id)
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if current_status != ScheduledEmailStatus.PENDING:
                await db.commit()
                continue
            if not org:
                logger.warning(
                    "Scheduled email {} skipped: org {} not found",
                    item.id,
                    item.organization_id,
                )
                item.status = ScheduledEmailStatus.FAILED
                item.error_message = "Organization no longer exists"
                failed += 1
                await db.commit()
                continue
            email_svc = EmailService(org)
            template_svc = EmailTemplateService(db)

            template = None
            if item.template_id:
                from app.models.email_template import EmailTemplate

                # Org-scoped: the id is client-supplied at schedule time, and
                # this eager-loads the template's body and its uploaded
                # attachments. Without the filter a foreign template_id renders
                # another organization's content and files into this org's
                # outgoing mail (the MM-1 shape).
                t_result = await db.execute(
                    select(EmailTemplate)
                    .where(
                        EmailTemplate.id == item.template_id,
                        EmailTemplate.organization_id == item.organization_id,
                    )
                    .options(selectinload(EmailTemplate.attachments))
                )
                template = t_result.scalar_one_or_none()

            if not template:
                template = await template_svc.get_template(
                    item.organization_id, item.template_type
                )

            # A switched-off template is not sent: one named by id that is off,
            # or a type whose only rows are off. Cancelled rather than failed,
            # because nothing went wrong and nothing should be retried.
            switched_off = (
                template is not None
                and not template.is_active
                and not is_always_sent(template.template_type)
            ) or (
                template is None
                and await template_svc.is_switched_off(
                    item.organization_id, item.template_type
                )
            )
            if switched_off:
                logger.info(
                    "Scheduled email {} not sent: its template is switched off",
                    item.id,
                )
                item.status = ScheduledEmailStatus.CANCELLED
                item.error_message = "Not sent: the template is switched off"
                await db.commit()
                continue

            # Refused when scheduled, and checked again on what would actually
            # be rendered: a credential email must never go out with the
            # variable values a request supplied (ADV3-1).
            # Judged on the template that would be sent, as when it was
            # scheduled: with a template named by id the type is only a
            # fallback, and often a leftover default.
            if is_never_scheduled(
                template.template_type if template is not None else item.template_type
            ) or markup_variables_in(item.context or {}):
                logger.warning(
                    "Scheduled email {} not sent: its type or values cannot be scheduled",
                    item.id,
                )
                item.status = ScheduledEmailStatus.CANCELLED
                item.error_message = "Not sent: this email cannot be scheduled"
                await db.commit()
                continue

            if not template:
                logger.warning(
                    "Scheduled email {} skipped: no template for type {} in org {}",
                    item.id,
                    item.template_type,
                    item.organization_id,
                )
                item.status = ScheduledEmailStatus.FAILED
                item.error_message = (
                    f"No template found for type {item.template_type.value}"
                )
                failed += 1
                await db.commit()
                continue

            subject, html_body, text_body = template_svc.render(
                template, item.context or {}, organization=org
            )

            # Merge template default CC/BCC with per-email overrides. The
            # template here is the one the email was scheduled with (a custom
            # template included), so its copies are merged here and the send
            # layer is told not to look them up again by type. A type in
            # NO_TEMPLATE_COPY_TYPES (credential, attendance-waiver, medical)
            # is never copied: only the addresses the scheduler typed for this
            # one email are kept. The send layer's rule, template_copies_apply,
            # also rules out CUSTOM because many rows share that type; here the
            # template is the one row scheduled, so a custom one keeps copies.
            copies = template.template_type == EmailTemplateType.CUSTOM or (
                template_copies_apply(template.template_type)
            )
            position_cc = (
                await template_svc.position_holder_emails(
                    str(item.organization_id),
                    [str(p) for p in template.default_cc_position_ids or [] if p],
                )
                if copies and template.default_cc_position_ids
                else []
            )
            template_cc = (template.default_cc or []) if copies else []
            template_bcc = (template.default_bcc or []) if copies else []
            cc = list(set(template_cc + position_cc + (item.cc_emails or []))) or None
            bcc = list(set(template_bcc + (item.bcc_emails or []))) or None

            # Check if email is actually enabled before attempting send
            from app.core.config import settings as _settings

            org_email_enabled = org and stored_email_section(org.settings).get(
                "enabled"
            )
            if not _settings.EMAIL_ENABLED and not org_email_enabled:
                logger.warning(
                    "Scheduled email {} skipped: email sending "
                    "is disabled (EMAIL_ENABLED=false and no org override)",
                    item.id,
                )
                item.status = ScheduledEmailStatus.FAILED
                item.error_message = (
                    "Email sending is disabled. Enable EMAIL_ENABLED or "
                    "configure organization email settings."
                )
                failed += 1
                await db.commit()
                continue

            # Committed before the send, which also releases the row lock: a
            # cancel made while the mail server is slow is told the email is
            # going out instead of waiting for the lock.
            item.status = ScheduledEmailStatus.SENDING
            await db.commit()

            success_count, _ = await email_svc.send_email(
                to_emails=item.to_emails,
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                cc_emails=cc,
                bcc_emails=bcc,
                db=db,
                template_type=(
                    item.template_type.value if item.template_type else "scheduled"
                ),
                apply_template_copies=False,
            )

            if success_count > 0:
                item.status = ScheduledEmailStatus.SENT
                item.sent_at = now
                sent += 1
            else:
                item.status = ScheduledEmailStatus.FAILED
                item.error_message = "Email delivery failed for all recipients"
                failed += 1

            # Commit this item before moving to the next. Up to 100 pending
            # emails spanning many orgs share this session; a single
            # trailing commit meant one bad item's failed flush left the
            # session poisoned for every later item (misreported as its own
            # failure), and the eventual commit/rollback at the outer layer
            # could discard every earlier item's already-sent status,
            # causing a re-send on the next run (CRON2-31-6).
            await db.commit()

        except Exception as e:
            logger.error("Failed to send scheduled email {}: {}", item.id, e)
            try:
                item.status = ScheduledEmailStatus.FAILED
                # error_message is returned to the client verbatim by
                # ScheduledEmailResponse (GET /scheduled, settings.manage-
                # gated but not a reason to leak SQL/driver internals to it)
                # — sanitize the same way safe_error_detail() does elsewhere
                # for this exact class of leak (see SEC13-1/SEC14-1).
                item.error_message = safe_error_detail(e)[:500]
                failed += 1
                await db.commit()
            except Exception:
                # The session itself may be the thing that's broken (a
                # flush-level failure, not a plain Python error) — recording
                # the failure would just raise again. Roll back so the next
                # item in the loop isn't poisoned by this one. An item that had
                # not reached its send stays PENDING and is retried on the next
                # run; one that had stays SENDING and is closed as interrupted.
                try:
                    await db.rollback()
                    needs_refresh = True
                except Exception:
                    pass

    logger.info(
        "Scheduled emails processed: {} sent, {} failed, {} total",
        sent,
        failed,
        len(pending),
    )
    return {"sent": sent, "failed": failed, "total_processed": len(pending)}


async def run_retention_enforcement(db: AsyncSession) -> Dict[str, Any]:
    """Apply org-configured retention schedules to business records.

    Record classes, defaults, and floors live in
    app/services/retention_service.py; departments override per class via
    the organization retention-policy API. Message-history cleanup is one
    of the covered classes (default 90 days, preserving the original
    hardcoded behavior).
    """
    from app.services.retention_service import RetentionService

    result = await RetentionService(db).enforce()
    await db.commit()
    result["task"] = "retention_enforcement"
    return result


async def run_self_report_attachment_retention(db: AsyncSession) -> Dict[str, Any]:
    """Expire self-reported certificate files per each department's setting.

    The reader of ``SelfReportConfig.attachment_retention_days``; see
    app/services/self_report_attachment_retention.py. Commits per
    organization itself, so one department's failure does not discard
    another's completed sweep.
    """
    from app.services.self_report_attachment_retention import (
        SelfReportAttachmentRetention,
    )

    result = await SelfReportAttachmentRetention(db).sweep()
    result["task"] = "self_report_attachment_retention"
    return result


async def run_crr_resident_details_retention(db: AsyncSession) -> Dict[str, Any]:
    """Clear CRR resident details past each department's retention period.

    The reader of ``settings["crr"]["resident_details_retention_months"]``
    (owner decision, 2026-11-22). Commits per organization, so one
    department's failure leaves another's sweep done, and a second run finds
    nothing left to clear.
    """
    from app.core.audit import log_audit_event
    from app.models.user import Organization
    from app.services.crr_activity_service import CrrActivityService

    # Ids, not loaded rows: a rollback expires every loaded object, and an
    # expired organization cannot be read again in async code, so one
    # department's failure would otherwise end the sweep for the rest.
    organization_ids = [
        str(org_id)
        for org_id in (
            await db.execute(
                select(Organization.id).where(Organization.active.isnot(False))
            )
        ).scalars()
    ]
    cleared_total = 0
    failed = 0
    for organization_id in organization_ids:
        try:
            organization = await db.get(Organization, organization_id)
            if organization is None:
                continue
            cleared = await CrrActivityService(db).clear_expired_resident_details(
                organization
            )
            if cleared:
                # In the same transaction as the clearing: the scheduler does
                # not commit after a task returns, so an audit row written
                # after this commit would be rolled back with the session.
                await log_audit_event(
                    db=db,
                    event_type="crr_resident_details_retention",
                    event_category="events",
                    severity="info",
                    event_data={
                        "organization_id": organization_id,
                        "activities_cleared": cleared,
                    },
                    organization_id=organization_id,
                )
            await db.commit()
        except Exception as exc:
            failed += 1
            await db.rollback()
            logger.error(
                "CRR resident-details retention failed for organization {}: {}",
                organization_id,
                exc,
            )
            continue
        cleared_total += cleared
    return {
        "task": "crr_resident_details_retention",
        "activities_cleared": cleared_total,
        "organizations_failed": failed,
    }


async def run_youth_firesetter_retention(db: AsyncSession) -> Dict[str, Any]:
    """Clear juvenile firesetter case details past each department's period.

    The reader of ``settings["youth_firesetter"]["retention_months"]`` (owner
    decision, 2026-11-29). Works from organization ids and commits each
    department's clearing with its audit row, as the CRR task does: a rollback
    expires loaded rows, and the scheduler does not commit after a task.
    """
    from app.core.audit import log_audit_event
    from app.models.user import Organization
    from app.services.youth_firesetter_service import YouthFiresetterService

    organization_ids = [
        str(org_id)
        for org_id in (
            await db.execute(
                select(Organization.id).where(Organization.active.isnot(False))
            )
        ).scalars()
    ]
    cleared_total = 0
    failed = 0
    for organization_id in organization_ids:
        try:
            organization = await db.get(Organization, organization_id)
            if organization is None:
                continue
            cleared = await YouthFiresetterService(db).clear_expired_details(
                organization
            )
            if cleared:
                await log_audit_event(
                    db=db,
                    event_type="youth_firesetter_retention",
                    event_category="events",
                    severity="info",
                    event_data={
                        "organization_id": organization_id,
                        "cases_cleared": cleared,
                    },
                    organization_id=organization_id,
                )
            await db.commit()
        except Exception as exc:
            failed += 1
            await db.rollback()
            logger.error(
                "Youth firesetter retention failed for organization {}: {}",
                organization_id,
                exc,
            )
            continue
        cleared_total += cleared
    return {
        "task": "youth_firesetter_retention",
        "cases_cleared": cleared_total,
        "organizations_failed": failed,
    }


async def run_attendance_waiver_attachment_retention(
    db: AsyncSession,
) -> Dict[str, Any]:
    """Expire waiver request documents per each department's waiver policy.

    The reader of ``AttendanceWaiverPolicy.attachment_retention_days``; see
    app/services/attendance_waiver_attachments.py. Commits per organization
    itself, so one department's failure does not discard another's sweep, and
    a second run finds nothing left to delete.
    """
    from app.services.attendance_waiver_attachments import (
        AttendanceWaiverAttachmentService,
    )

    result = await AttendanceWaiverAttachmentService(db).sweep()
    result["task"] = "attendance_waiver_attachment_retention"
    return result


async def run_attendance_waiver_expiry(db: AsyncSession) -> Dict[str, Any]:
    """Expire waiver requests nobody decided within seven days of the session.

    See app/services/attendance_waiver_expiry.py. Sweeps every department and
    commits each request itself; a second run finds nothing left to expire.
    """
    from app.services.attendance_waiver_expiry import AttendanceWaiverExpiry

    result = await AttendanceWaiverExpiry(db).sweep()
    result["task"] = "attendance_waiver_expiry"
    return result


async def run_attendance_waiver_closing_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Warn deciders about waiver requests that will close undecided.

    See app/services/attendance_waiver_closing_reminders.py. Sweeps every
    department and commits each claim itself; a second run lists nothing again.
    """
    from app.services.attendance_waiver_closing_reminders import (
        AttendanceWaiverClosingReminders,
    )

    result = await AttendanceWaiverClosingReminders(db).sweep()
    result["task"] = "attendance_waiver_closing_reminders"
    return result


async def run_attendance_waiver_escalations(db: AsyncSession) -> Dict[str, Any]:
    """Escalate settled last-day waiver requests to the Chief (and President).

    See ``AttendanceWaiverClosingReminders.escalate_settled``. Commits each
    claim itself; a second run sends nothing again.
    """
    from app.services.attendance_waiver_closing_reminders import (
        AttendanceWaiverClosingReminders,
    )

    result = await AttendanceWaiverClosingReminders(db).escalate_settled()
    result["task"] = "attendance_waiver_escalations"
    return result


async def run_attendance_waiver_decline_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind members who declined a session that counts to ask to be excused.

    See app/services/attendance_waiver_decline_reminders.py. Sweeps every
    department and claims each reminder itself; a second run sends nothing.
    """
    from app.services.attendance_waiver_decline_reminders import (
        AttendanceWaiverDeclineReminders,
    )

    result = await AttendanceWaiverDeclineReminders(db).sweep()
    result["task"] = "attendance_waiver_decline_reminders"
    return result


async def run_stored_file_malware_scan(db: AsyncSession) -> Dict[str, Any]:
    """Scan stored files and images that never met the upload scanner.

    See app/services/stored_file_rescan.py. Commits each verdict itself, and
    returns without touching the database while scanning is disabled.
    """
    from app.services.stored_file_rescan import StoredFileRescan

    return await StoredFileRescan(db).run()


async def run_pending_file_deletions(db: AsyncSession) -> Dict[str, Any]:
    """Finish the file removals a committed hard delete left queued.

    See app/services/pending_file_deletions.py. Commits per organization
    itself, the row resolutions with their audit record, so one department's
    failure does not discard another's.
    """
    from app.services.pending_file_deletions import PendingFileDeletionSweep

    return await PendingFileDeletionSweep(db).run()


async def run_message_history_cleanup(db: AsyncSession) -> Dict[str, Any]:
    """
    Legacy alias for message-history retention (kept for existing crontabs).

    Originally deleted at a hardcoded 90 days; now delegates to the
    retention service so per-org configuration is honored. The general
    retention_enforcement task covers this class too — running both is
    idempotent.
    """
    from app.services.retention_service import RetentionService

    result = await RetentionService(db).enforce(only_class="message_history")
    await db.commit()
    return {
        "task": "message_history_cleanup",
        "deleted": sum(result["deleted"].values()),
        "orgs_processed": result["orgs_processed"],
    }


async def run_publish_scheduled_messages(db: AsyncSession) -> Dict[str, Any]:
    """
    Publish department messages whose scheduled send time has arrived.

    A message scheduled for the future is created hidden (scheduled_at set) and
    is not escalated until it goes live. This task finds due messages, marks
    them live (scheduled_at cleared to NULL) and then fans each out across the
    in-app/email/SMS channels — the same delivery used for immediate posts.

    scheduled_at is cleared, and the recipient rows written, in one savepoint
    per message *before* delivery, so a delivery failure leaves the message
    live-but-unescalated (its members see it in their inbox) rather than
    risking a duplicate escalation on the next run, and a failure writing the
    recipients leaves it scheduled for the next run.

    A message whose expires_at has already passed when it comes due is
    deactivated and counted as expired instead of being delivered.
    """
    from datetime import timezone

    from app.models.notification import DepartmentMessage
    from app.services.message_delivery_service import MessageDeliveryService
    from app.services.messaging_service import MessagingService

    now = datetime.now(timezone.utc)
    # Lock and claim in one transaction. PostgreSQL and MySQL 8 skip rows
    # already held by another publisher; SQLAlchemy harmlessly degrades this
    # on engines (notably SQLite in tests) that do not implement row locks.
    # Joined to Organization and filtered the same way every other org-scoped
    # loop in this file is (isnot(False), not == True, so a row whose flag
    # was never populated still counts as active) — this loop is keyed on
    # DepartmentMessage.organization_id rather than a direct
    # `select(Organization)`, the same shape CRON2-31-11/CRON-31-5 found
    # skipping the filter elsewhere (CRON3-31-1).
    result = await db.execute(
        select(DepartmentMessage)
        .join(Organization, Organization.id == DepartmentMessage.organization_id)
        .where(
            DepartmentMessage.scheduled_at.isnot(None),
            DepartmentMessage.scheduled_at <= now,
            DepartmentMessage.is_active.is_(True),
            DepartmentMessage.deleted_at.is_(None),
            Organization.active.isnot(False),
        )
        # `of=DepartmentMessage`: the join is a read-only filter, and locking
        # the Organization row too would contend with every unrelated
        # transaction that locks it (e.g. inventory_service's stock
        # adjustments) for no reason this task needs.
        .with_for_update(skip_locked=True, of=DepartmentMessage)
    )
    due = list(result.scalars().all())

    delivery = MessageDeliveryService(db)
    messaging = MessagingService(db)
    published = 0
    expired = 0
    failed = 0
    to_deliver: List[Tuple[str, Any]] = []
    needs_refresh = False
    for message in due:
        msg_id = "?"
        # The claim (scheduled_at cleared) and the recipient rows are written
        # together, in a savepoint per message. They used to be committed for
        # the whole batch first and the recipients written afterwards, so a
        # failure in between left a message live for nobody: the inbox reads
        # recipient rows, and with nothing scheduled the next run never
        # picked it up again (MSG2-11). A failure now rolls back that message
        # alone and leaves it scheduled for the next run.
        try:
            if needs_refresh:
                # A rolled-back savepoint expires every object in the session;
                # reading this one's attributes unrefreshed would lazy-load
                # outside the async bridge (MissingGreenlet).
                await db.refresh(message)
            msg_id = getattr(message, "id", "?")
            publish = False
            async with db.begin_nested():
                message.scheduled_at = None
                # A message that expired before its send time came due goes
                # live for nobody and must not be escalated.
                expires_at = getattr(message, "expires_at", None)
                if expires_at is not None:
                    if expires_at.tzinfo is None:
                        expires_at = expires_at.replace(tzinfo=timezone.utc)
                    else:
                        expires_at = expires_at.astimezone(timezone.utc)
                if expires_at is not None and expires_at <= now:
                    message.is_active = False
                    expired += 1
                else:
                    await messaging.materialize_recipients(message)
                    publish = True
            # Queued only once the savepoint has committed: its recipient
            # rows flush on the way out, and that is where a bad one raises.
            if publish:
                to_deliver.append((msg_id, message))
        except Exception as e:
            logger.error("Failed to publish scheduled message {}: {}", msg_id, e)
            failed += 1
            needs_refresh = True
    # Every claim and its recipients are durable before any slow network I/O,
    # while the row locks are still held.
    await db.commit()

    for msg_id, message in to_deliver:
        try:
            if needs_refresh:
                # A later message's rolled-back savepoint expired this one too.
                await db.refresh(message)
            await delivery.deliver(message)
            published += 1
        except Exception as e:
            # The message is live with its recipients; members see it in their
            # inbox. Its channel deliveries are retried by the delivery tasks.
            logger.error("Failed to deliver scheduled message {}: {}", msg_id, e)
            failed += 1
            try:
                await db.rollback()
            except Exception:
                pass

    if published:
        logger.info(f"Published {published} scheduled department message(s)")
    if failed:
        logger.warning(f"{failed} scheduled department message(s) failed to publish")
    return {
        "task": "publish_scheduled_messages",
        "published": published,
        "expired": expired,
        "failed": failed,
    }


async def run_sync_standing_messages(db: AsyncSession) -> Dict[str, Any]:
    """Keep standing notices' audiences in line with the roster (MSG2-14).

    A message kept in the inbox after it is read is for whoever is on the
    roster today: a member who joined, or gained a targeted role, since it was
    published is given it and told, and one who left stops being counted as
    owing it. A record of having read or acknowledged it is kept.

    Safe to run twice: the second pass finds nobody missing, and a member who
    leaves and returns is not sent a second copy, because their delivery rows
    are still there.
    """
    from datetime import timezone as dt_timezone

    from app.models.notification import DepartmentMessage
    from app.services.message_delivery_service import MessageDeliveryService
    from app.services.messaging_service import MessagingService

    now = datetime.now(dt_timezone.utc)
    result = await db.execute(
        select(DepartmentMessage.id, DepartmentMessage.organization_id)
        .join(Organization, Organization.id == DepartmentMessage.organization_id)
        .where(
            DepartmentMessage.is_persistent.is_(True),
            DepartmentMessage.is_active.is_(True),
            DepartmentMessage.deleted_at.is_(None),
            DepartmentMessage.scheduled_at.is_(None),
            or_(
                DepartmentMessage.expires_at.is_(None),
                DepartmentMessage.expires_at > now,
            ),
            Organization.active.isnot(False),
        )
        .order_by(DepartmentMessage.created_at, DepartmentMessage.id)
    )
    standing = result.all()

    messaging = MessagingService(db)
    delivery = MessageDeliveryService(db)
    added = 0
    failed = 0
    for standing_id, organization_id in standing:
        try:
            # Locked and read again, so an edit under way settles first and the
            # audience it leaves is the one synced.
            message = await db.scalar(
                select(DepartmentMessage)
                .where(
                    DepartmentMessage.id == standing_id,
                    DepartmentMessage.organization_id == organization_id,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if message is None:
                continue
            newcomers = await messaging.sync_standing_audience(message)
            await db.commit()
            if newcomers:
                await db.refresh(message)
                await delivery.deliver(message, only_user_ids=newcomers)
                added += len(newcomers)
        except Exception as e:
            # The type, not the text (pitfall #33).
            logger.warning(
                "Failed to sync the audience of standing message {}: {}",
                standing_id,
                type(e).__name__,
            )
            failed += 1
            await db.rollback()

    return {
        "task": "sync_standing_messages",
        "messages": len(standing),
        "members_added": added,
        "failed": failed,
    }


# A claim older than this is treated as abandoned by the worker that wrote it.
# Kept a little above MessageDeliveryService's own reclaim window so the sweep
# never hands the service a row it will refuse.
_STRANDED_CLAIM_AFTER_MINUTES = 35

# One pass re-delivers at most this many stranded claims. A department message
# fan-out is network work per recipient; a runaway backlog is better worked
# down across several ticks than in one pass that outlives its own worker.
_STRANDED_CLAIM_SCAN_LIMIT = 500


async def run_recover_stranded_message_deliveries(db: AsyncSession) -> Dict[str, Any]:
    """Re-deliver department messages whose claims were never resolved.

    ``MessageDeliveryService._claim_delivery`` writes one ``pending`` row per
    recipient and commits it *before* the send, which is what makes a delivery
    auditable and stops two workers emailing the same member twice. The cost
    is a window: a worker that dies between claiming and recording the result
    leaves rows nothing revisits, and the unique idempotency key then makes
    every later attempt skip those members. Nobody is emailed, the audit row
    says an attempt is still in flight, and the message is suppressed
    permanently — on the channel of record (CLAUDE.md pitfall #18).

    Sending the batch through one connection widened that window from a single
    member to a whole department, which is what makes a sweep necessary rather
    than merely tidy.

    Re-delivery is safe to repeat: the in-app write is guarded by its unique
    (message, recipient, channel) key, and the delivery claim is reclaimed
    rather than duplicated. A member may receive a second copy if the original
    worker was merely slow past the cutoff; that is the deliberate direction to
    err, since the alternative is a notice they never get.
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone

    from app.models.notification import DepartmentMessage, DepartmentMessageDelivery
    from app.services.message_delivery_service import (
        MessageDeliveryService,
        is_ack_channel,
    )
    from app.services.messaging_service import MessagingService

    cutoff = datetime.now(dt_timezone.utc) - timedelta(
        minutes=_STRANDED_CLAIM_AFTER_MINUTES
    )

    # Claims on a message that can no longer go out are retired rather than
    # skipped. Skipping left them `pending` forever, and because the scan below
    # is oldest-first and bounded, one deactivated message with enough stranded
    # claims would fill the window on every sweep and starve the recoverable
    # ones behind it — a fix for one suppressed message suppressing others.
    # They are recorded as failed with the reason, which is also more honest
    # than an audit row that says an attempt is still in flight.
    #
    # A decommissioned org's message is undeliverable for the same reason as
    # an inactive/deleted one, so it is retired here rather than left to sit
    # excluded from both this query and the stranded scan below forever
    # (CRON3-31-1 — same latent CRON-2 shape CRON2-31-11/CRON-31-5 found
    # elsewhere: nothing sets Organization.active = False today, so this is
    # provably a no-op against current data).
    undeliverable = (
        (
            await db.execute(
                select(DepartmentMessageDelivery.id)
                .join(
                    DepartmentMessage,
                    DepartmentMessage.id == DepartmentMessageDelivery.message_id,
                )
                .join(
                    Organization,
                    Organization.id == DepartmentMessage.organization_id,
                )
                .where(
                    DepartmentMessageDelivery.status == "pending",
                    DepartmentMessageDelivery.attempted_at < cutoff,
                    or_(
                        DepartmentMessage.is_active.is_(False),
                        DepartmentMessage.deleted_at.isnot(None),
                        Organization.active.is_(False),
                    ),
                )
                .limit(_STRANDED_CLAIM_SCAN_LIMIT)
            )
        )
        .scalars()
        .all()
    )
    retired = list(undeliverable)
    if retired:
        await db.execute(
            update(DepartmentMessageDelivery)
            .where(DepartmentMessageDelivery.id.in_(retired))
            .values(
                status="failed",
                error="Message is no longer active; delivery abandoned",
            )
        )
        await db.commit()

    result = await db.execute(
        select(
            DepartmentMessageDelivery.message_id,
            DepartmentMessageDelivery.recipient_id,
            DepartmentMessageDelivery.channel,
        )
        .join(
            DepartmentMessage,
            DepartmentMessage.id == DepartmentMessageDelivery.message_id,
        )
        .join(Organization, Organization.id == DepartmentMessage.organization_id)
        .where(
            DepartmentMessageDelivery.status == "pending",
            DepartmentMessageDelivery.attempted_at < cutoff,
            # Filtered here, not just at the per-message load below, so the
            # bounded window is only ever spent on claims that can be recovered.
            DepartmentMessage.is_active.is_(True),
            DepartmentMessage.deleted_at.is_(None),
            # isnot(False), not a bare truthy filter — a row whose flag was
            # never populated (NULL) still counts as active, matching every
            # other org-active filter in this file (CRON3-31-1).
            Organization.active.isnot(False),
        )
        .order_by(DepartmentMessageDelivery.attempted_at.asc())
        .limit(_STRANDED_CLAIM_SCAN_LIMIT)
    )
    # Acknowledgment requests are a separate email from the message itself.
    stranded: Dict[Tuple[str, bool], Set[str]] = {}
    for message_id, recipient_id, channel in result.all():
        stranded.setdefault((str(message_id), is_ack_channel(channel)), set()).add(
            str(recipient_id)
        )

    if not stranded:
        return {
            "task": "recover_stranded_message_deliveries",
            "messages": 0,
            "retired": len(retired),
        }

    delivery = MessageDeliveryService(db)
    recovered = 0
    failed = 0
    for (message_id, is_ack), user_ids in stranded.items():
        try:
            message = (
                await db.execute(
                    select(DepartmentMessage).where(
                        DepartmentMessage.id == message_id,
                        # Both, matching deliver_department_message: a message
                        # leadership deactivated is gone from the live inbox,
                        # and recovering a claim is no reason to mail out a
                        # notice they took down.
                        DepartmentMessage.is_active.is_(True),
                        DepartmentMessage.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            if message is None:
                continue

            # deliver() re-resolves the audience and silently drops anybody no
            # longer in it, which is right — but their claim stays `pending`,
            # so the sweep would re-select the same rows on every pass, report
            # the message recovered without changing anything, and eventually
            # fill the bounded window with claims that can never resolve.
            # Resolved here rather than by retiring whatever is still pending
            # afterwards: deliver() also returns early when the email
            # escalation is throttled, and those claims must stay pending for
            # the next sweep rather than being written off as un-targeted.
            targeted = await MessagingService(db)._targeted_users(
                message, str(message.organization_id)
            )
            still_targeted = {str(u.id) for u in targeted}
            dropped = sorted(user_ids - still_targeted)
            if dropped:
                await db.execute(
                    update(DepartmentMessageDelivery)
                    .where(
                        DepartmentMessageDelivery.message_id == message_id,
                        DepartmentMessageDelivery.recipient_id.in_(dropped),
                        DepartmentMessageDelivery.status == "pending",
                    )
                    .values(
                        status="failed",
                        error="Recipient is no longer in the message audience",
                    )
                )
                await db.commit()
                retired.extend(dropped)

            deliverable = user_ids & still_targeted
            if not deliverable:
                continue
            if is_ack:
                await delivery.deliver_ack_requests(message, deliverable)
            else:
                await delivery.deliver(message, only_user_ids=deliverable)
            recovered += 1
        except Exception as e:  # pragma: no cover - defensive
            # The type, not the text: `_targeted_users` is called directly
            # here rather than through `MessageDeliveryService.deliver()`
            # (which already logs this same failure type-only), so whatever
            # it — or the session itself — raises can still carry a member's
            # address (pitfall #33).
            logger.warning(
                "Failed to recover stranded deliveries for message {}: {}",
                message_id,
                type(e).__name__,
            )
            failed += 1
            try:
                await db.rollback()
            except Exception:
                pass

    if recovered:
        logger.info(
            "Re-delivered {} department message(s) with abandoned claims", recovered
        )
    return {
        "task": "recover_stranded_message_deliveries",
        "messages": recovered,
        "retired": len(retired),
        "failed": failed,
    }


async def run_retry_message_deliveries(db: AsyncSession) -> Dict[str, Any]:
    """Retry department message deliveries whose backoff has run out (MSG-12).

    A send that failed, or that the department's hourly escalation cap held
    back, is recorded as ``retrying`` with a ``next_attempt_at`` (5, 10, 20,
    40 then 80 minutes on, the owner's schedule). This re-delivers the due
    ones through ``MessageDeliveryService.deliver``, which claims each due row
    as its next attempt; a sixth failure is recorded as ``failed`` and stays
    that way.

    A due row that can no longer be sent — its message deactivated, deleted
    or expired, its department switched off, or its member no longer in the
    audience — is written down as failed with the reason rather than left
    ``retrying``: ``deliver`` silently skips such members, so the row would
    otherwise be selected on every pass and fill the bounded window.
    """
    from datetime import timezone as dt_timezone

    from app.models.notification import DepartmentMessage, DepartmentMessageDelivery
    from app.services.message_delivery_service import (
        MessageDeliveryService,
        is_ack_channel,
    )
    from app.services.messaging_service import MessagingService

    now = datetime.now(dt_timezone.utc)
    due = (
        DepartmentMessageDelivery.status == "retrying",
        DepartmentMessageDelivery.next_attempt_at <= now,
    )

    undeliverable = (
        (
            await db.execute(
                select(DepartmentMessageDelivery.id)
                .join(
                    DepartmentMessage,
                    DepartmentMessage.id == DepartmentMessageDelivery.message_id,
                )
                .join(
                    Organization,
                    Organization.id == DepartmentMessage.organization_id,
                )
                .where(
                    *due,
                    or_(
                        DepartmentMessage.is_active.is_(False),
                        DepartmentMessage.deleted_at.isnot(None),
                        DepartmentMessage.expires_at <= now,
                        Organization.active.is_(False),
                    ),
                )
                .limit(_STRANDED_CLAIM_SCAN_LIMIT)
            )
        )
        .scalars()
        .all()
    )
    retired = len(undeliverable)
    if undeliverable:
        await db.execute(
            update(DepartmentMessageDelivery)
            .where(DepartmentMessageDelivery.id.in_(list(undeliverable)))
            .values(
                status="failed",
                next_attempt_at=None,
                error="Message is no longer active; delivery abandoned",
            )
        )
        await db.commit()

    result = await db.execute(
        select(
            DepartmentMessageDelivery.message_id,
            DepartmentMessageDelivery.recipient_id,
            DepartmentMessageDelivery.channel,
        )
        .join(
            DepartmentMessage,
            DepartmentMessage.id == DepartmentMessageDelivery.message_id,
        )
        .join(Organization, Organization.id == DepartmentMessage.organization_id)
        .where(
            *due,
            DepartmentMessage.is_active.is_(True),
            DepartmentMessage.deleted_at.is_(None),
            or_(
                DepartmentMessage.expires_at.is_(None),
                DepartmentMessage.expires_at > now,
            ),
            Organization.active.isnot(False),
        )
        .order_by(DepartmentMessageDelivery.next_attempt_at.asc())
        .limit(_STRANDED_CLAIM_SCAN_LIMIT)
    )
    # Acknowledgment requests are a separate email from the message itself.
    pending: Dict[Tuple[str, bool], Set[str]] = {}
    for message_id, recipient_id, channel in result.all():
        pending.setdefault((str(message_id), is_ack_channel(channel)), set()).add(
            str(recipient_id)
        )

    delivery = MessageDeliveryService(db)
    retried = 0
    failed = 0
    for (message_id, is_ack), user_ids in pending.items():
        try:
            message = (
                await db.execute(
                    select(DepartmentMessage).where(
                        DepartmentMessage.id == message_id,
                        DepartmentMessage.is_active.is_(True),
                        DepartmentMessage.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            if message is None:
                continue

            targeted = await MessagingService(db)._targeted_users(
                message, str(message.organization_id)
            )
            still_targeted = {str(u.id) for u in targeted}
            dropped = sorted(user_ids - still_targeted)
            if dropped:
                await db.execute(
                    update(DepartmentMessageDelivery)
                    .where(
                        DepartmentMessageDelivery.message_id == message_id,
                        DepartmentMessageDelivery.recipient_id.in_(dropped),
                        DepartmentMessageDelivery.status == "retrying",
                    )
                    .values(
                        status="failed",
                        next_attempt_at=None,
                        error="Recipient is no longer in the message audience",
                    )
                )
                await db.commit()
                retired += len(dropped)

            deliverable = user_ids & still_targeted
            if not deliverable:
                continue
            if is_ack:
                await delivery.deliver_ack_requests(message, deliverable)
            else:
                await delivery.deliver(message, only_user_ids=deliverable)
            retried += 1
        except Exception as e:  # pragma: no cover - defensive
            # The type, not the text: see the identical comment in
            # run_recover_stranded_message_deliveries above (pitfall #33).
            logger.warning(
                "Failed to retry deliveries for message {}: {}",
                message_id,
                type(e).__name__,
            )
            failed += 1
            try:
                await db.rollback()
            except Exception:
                pass

    return {
        "task": "retry_message_deliveries",
        "messages": retried,
        "retired": retired,
        "failed": failed,
    }


async def run_storefront_window_lifecycle(db: AsyncSession) -> Dict[str, Any]:
    """
    Open and close department-store order windows that have reached their
    scheduled time, and send the "closing soon" last call. Every 15 minutes.
    """
    from app.services.storefront_service import StorefrontService

    async def process(db_session: AsyncSession, org: Organization) -> int:
        service = StorefrontService(db_session)
        return await service.run_window_lifecycle(str(org.id))

    return await _for_each_org(db, "storefront_window_lifecycle", process)


async def run_storefront_payment_reminders(db: AsyncSession) -> Dict[str, Any]:
    """
    Remind members whose store orders still carry a balance. Daily at 09:00.
    """
    from app.services.storefront_service import StorefrontService

    async def process(db_session: AsyncSession, org: Organization) -> int:
        service = StorefrontService(db_session)
        return await service.run_payment_reminders(str(org.id))

    return await _for_each_org(db, "storefront_payment_reminders", process)


async def run_paypal_capture_backfill(db: AsyncSession) -> Dict[str, Any]:
    """Recover PayPal captures the store's payment webhook missed. Daily.

    Keyed on the integration rather than run through ``_for_each_org``: only a
    department with PayPal enabled has anything to reconcile. Each integration
    is isolated — a refused credential or a missing Transaction Search
    permission is logged to that department's error monitor and the next
    integration still runs. See ``app/services/paypal_backfill_service.py``.
    """
    from app.models.integration import Integration
    from app.services.paypal_backfill_service import backfill_paypal_captures

    result = await db.execute(
        select(Integration)
        .join(Organization, Organization.id == Integration.organization_id)
        .where(
            Integration.integration_type == "paypal",
            # The webhook accepts deliveries only for an enabled integration;
            # the backfill recovers exactly what that webhook would have taken.
            Integration.enabled.is_(True),
            Organization.active.isnot(False),
        )
    )
    integrations = list(result.scalars().all())

    recorded = 0
    failed = 0
    rolled_back = False
    # Read every org id while the rows are still loaded: rollback() expires
    # every instance even with expire_on_commit=False, and after one
    # department fails, a plain attribute read on the next would lazy-load,
    # which async SQLAlchemy refuses (MissingGreenlet) — that used to abort
    # the task for every department after the failing one.
    targets = [(i, str(i.organization_id)) for i in integrations]
    for integration, org_id in targets:
        try:
            if rolled_back:
                await db.refresh(integration)
            outcome = await backfill_paypal_captures(db, integration)
            recorded += int(outcome.get("recorded", 0))
        except Exception as e:
            await db.rollback()
            rolled_back = True
            logger.opt(exception=True).warning(
                "PayPal capture backfill failed for org {}", org_id
            )
            await persist_task_error_log(org_id, "PayPal payment backfill", e)
            failed += 1

    return {
        "task": "paypal_capture_backfill",
        "integrations": len(integrations),
        "recorded": recorded,
        "failed": failed,
    }


async def run_outside_database_pull(db: AsyncSession) -> Dict[str, Any]:
    """Nightly pull from another application's database. Daily.

    Only for a department that turned it on, which takes having reviewed and
    approved a first pull. Hours and sign-ups are turned on separately. Each pull
    is isolated: a server that does not answer is recorded on that department's
    integration and the next one still runs. Safe to run twice; see
    ``app/services/outside_hours_service.py`` and ``outside_signups_service.py``.
    """
    from app.models.integration import Integration
    from app.models.outside_database import OutsideDatabasePull, OutsidePullKind
    from app.services.integration_health import record_integration_run
    from app.services.integration_services.outside_database import (
        MYSQL_DATABASE_TYPE,
        NIGHTLY_TIMEOUT_SECONDS,
        OutsideDatabaseError,
        connection_settings,
    )
    from app.services.outside_hours_service import OutsideHoursService
    from app.services.outside_pull_service import OutsidePullService
    from app.services.outside_signups_service import OutsideSignupsService

    services: Dict[str, type[OutsidePullService]] = {
        OutsidePullKind.HOURS.value: OutsideHoursService,
        OutsidePullKind.SIGNUPS.value: OutsideSignupsService,
    }

    result = await db.execute(
        select(Integration.id, Integration.organization_id, OutsideDatabasePull.kind)
        .join(Organization, Organization.id == Integration.organization_id)
        .join(
            OutsideDatabasePull,
            OutsideDatabasePull.organization_id == Integration.organization_id,
        )
        .where(
            Integration.integration_type == MYSQL_DATABASE_TYPE,
            Integration.enabled.is_(True),
            Integration.status == "connected",
            Organization.active.isnot(False),
            OutsideDatabasePull.nightly.is_(True),
        )
        .order_by(Integration.organization_id, OutsideDatabasePull.kind)
    )
    targets = [(str(i), str(org), str(kind)) for i, org, kind in result.all()]

    async def find(integration_id: str, org_id: str) -> Optional[Integration]:
        found: Optional[Integration] = (
            await db.execute(
                select(Integration).where(
                    Integration.id == integration_id,
                    Integration.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        return found

    pulled: set[str] = set()
    failed: set[str] = set()
    written: Counter[str] = Counter()
    for integration_id, org_id, kind in targets:
        if kind not in services:
            continue
        started = time.monotonic()
        service = services[kind](db)
        try:
            integration = await find(integration_id, org_id)
            if integration is None:
                continue
            counts = await service.run_nightly(
                org_id, connection_settings(integration), NIGHTLY_TIMEOUT_SECONDS
            )
            if counts is None:
                continue
            integration = await find(integration_id, org_id)
            if integration is not None:
                await record_integration_run(
                    db,
                    integration,
                    operation="outside_database_pull",
                    trigger="scheduled",
                    success=True,
                    summary=counts,
                    started_monotonic=started,
                    mark_synced=True,
                )
            await db.commit()
            written[kind] += counts["written"]
            pulled.add(org_id)
        except Exception as e:
            await db.rollback()
            failed.add(org_id)
            logger.opt(exception=True).warning(
                "Outside database pull of {} failed for org {}", kind, org_id
            )
            await persist_task_error_log(org_id, "Outside database pull", e)
            try:
                await service.record_failure(
                    org_id,
                    (
                        str(e)
                        if isinstance(e, OutsideDatabaseError)
                        else "The nightly pull stopped on an unexpected error."
                    ),
                )
                integration = await find(integration_id, org_id)
                if integration is not None:
                    await record_integration_run(
                        db,
                        integration,
                        operation="outside_database_pull",
                        trigger="scheduled",
                        success=False,
                        error=e,
                        started_monotonic=started,
                    )
                await db.commit()
            except Exception:
                await db.rollback()
                logger.opt(exception=True).warning(
                    "Could not record the outside database failure for org {}", org_id
                )

    return {
        "task": "outside_database_pull",
        "departments_pulled": len(pulled),
        "departments_failed": len(failed),
        "rows_imported": written[OutsidePullKind.HOURS.value],
        "signups_recorded": written[OutsidePullKind.SIGNUPS.value],
    }


async def run_zeffy_payment_sync(db: AsyncSession) -> Dict[str, Any]:
    """Read linked Zeffy campaigns' payments into the Logbook. Hourly.

    The signed webhook is the fast path; this is what still records payments
    when the department has not set the webhook up, or when Zeffy's three days
    of retries ran out. Keyed on the integration like the PayPal backfill, and
    each department is isolated: a refused API key is recorded on that
    department's integration and the next one still runs. See
    ``app/services/zeffy_sync_service.py``.
    """
    from app.models.integration import Integration
    from app.services.integration_health import record_integration_run
    from app.services.zeffy_sync_service import ZeffySyncService

    result = await db.execute(
        select(Integration)
        .join(Organization, Organization.id == Integration.organization_id)
        .where(
            Integration.integration_type == "zeffy",
            Integration.enabled.is_(True),
            Integration.status == "connected",
            Organization.active.isnot(False),
        )
    )
    # Ids, not loaded rows: a rollback after one department fails expires
    # every instance, and reading an expired one raises MissingGreenlet.
    targets = [(str(i.id), str(i.organization_id)) for i in result.scalars().all()]

    synced = 0
    failed = 0
    payments_read = 0
    for integration_id, org_id in targets:
        integration = (
            await db.execute(
                select(Integration).where(
                    Integration.id == integration_id,
                    Integration.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if integration is None:
            continue
        started = time.monotonic()
        try:
            counts = await ZeffySyncService(db).sync_integration(integration)
            payments_read += int(counts.get("payments_read", 0))
            integration.last_sync_at = datetime.now(timezone.utc)
            await record_integration_run(
                db,
                integration,
                operation="zeffy_payment_sync",
                trigger="scheduled",
                success=True,
                summary=counts,
                started_monotonic=started,
                mark_synced=True,
            )
            await db.commit()
            synced += 1
        except Exception as e:
            await db.rollback()
            logger.opt(exception=True).warning(
                "Zeffy payment sync failed for org {}", org_id
            )
            await persist_task_error_log(org_id, "Zeffy payment sync", e)
            try:
                await db.refresh(integration)
                await record_integration_run(
                    db,
                    integration,
                    operation="zeffy_payment_sync",
                    trigger="scheduled",
                    success=False,
                    error=e,
                    started_monotonic=started,
                )
                await db.commit()
            except Exception:
                await db.rollback()
                logger.warning("Could not record Zeffy sync failure for org {}", org_id)
            failed += 1

    return {
        "task": "zeffy_payment_sync",
        "integrations": len(targets),
        "synced": synced,
        "payments_read": payments_read,
        "failed": failed,
    }


async def run_inventory_low_stock_alerts(db: AsyncSession) -> Dict[str, Any]:
    """
    Alert inventory officers when items drop below their reorder point.
    Checked daily at 07:00. Sent when an item is low that was not on the last
    list, and otherwise once a week while anything is low: a bell entry for each
    officer, and the email to those who receive quartermaster duty email.
    """
    from app.core.config import settings
    from app.services.email_service import EmailService
    from app.services.email_theme import WRAP_STYLE, with_subline
    from app.services.inventory_email_cadence import (
        last_low_stock_send,
        low_stock_news,
        low_stock_record,
    )
    from app.services.inventory_service import InventoryService
    from app.services.officer_alert_copies import add_in_app_copies

    def _row_domain(item) -> str:
        """Which stock domain a low-stock row belongs to."""
        category = getattr(item, "category", None)
        item_type = getattr(category, "item_type", None)
        return DOMAIN_MEDICAL if item_type in MEDICAL_ITEM_TYPES else DOMAIN_GEAR

    def _render(rows, new_ids) -> tuple:
        """Build the table body for one audience's rows, the new ones marked."""
        items_html = ""
        any_from_lots = False
        any_medical = False
        any_gear = False
        for item, on_hand, from_lots in rows:
            cat_name = item.category.name if item.category else "Uncategorized"
            any_from_lots = any_from_lots or from_lots
            # Name the ledger the figure came from. For a lot-stocked item it
            # will not match the item's own quantity column, and an unexplained
            # mismatch reads as a bug rather than as the count that matters.
            # A medical supply is counted across the stock room and the trucks
            # (InventoryService.stock_breakdown), and says so.
            medical = _row_domain(item) == DOMAIN_MEDICAL
            any_medical = any_medical or medical
            any_gear = any_gear or not medical
            source = (
                "shelf + apparatus"
                if medical
                else "in-date lots" if from_lots else "on hand"
            )
            # The category rides under the item name rather than taking a
            # fourth column, which ran the table past a phone-width card.
            items_html += (
                f"<tr><td style='padding:8px;border-bottom:1px solid #eee;"
                f"vertical-align:top;{WRAP_STYLE}'>"
                f"{'<strong>New:</strong> ' if str(item.id) in new_ids else ''}"
                f"{with_subline(_html.escape(item.name), _html.escape(cat_name))}</td>"
                f"<td style='padding:8px;border-bottom:1px solid #eee;"
                f"vertical-align:top;text-align:center;'>"
                f"<strong style='color:#dc2626;'>{on_hand}</strong>"
                f"<br><span style='color:#6b7280;font-size:11px;'>{source}</span></td>"
                f"<td style='padding:8px;border-bottom:1px solid #eee;"
                f"vertical-align:top;text-align:center;'>"
                f"{item.reorder_point}</td></tr>"
            )

        table_html = (
            '<table style="width:100%;border-collapse:collapse;margin:16px 0;">'
            "<thead>"
            '<tr style="background:#f3f4f6;">'
            '<th style="padding:8px;text-align:left;">Item</th>'
            '<th style="padding:8px;text-align:center;">Current Qty</th>'
            '<th style="padding:8px;text-align:center;">Reorder Point</th>'
            "</tr></thead>"
            f"<tbody>{items_html}</tbody></table>"
        )
        return table_html, any_from_lots, any_medical, any_gear

    async def process(db_session: AsyncSession, org: Organization) -> int:
        from app.services.email_service import wrap_email_body

        service = InventoryService(db_session)
        low_stock = await service.get_low_stock_items_for_alerts(org.id)
        now = datetime.now(timezone.utc)

        by_domain: Dict[str, List] = {DOMAIN_GEAR: [], DOMAIN_MEDICAL: []}
        for row in low_stock:
            by_domain[_row_domain(row[0])].append(row)

        audiences = await _stock_alert_audiences(db_session, str(org.id))
        required = department_required_kinds(org)

        # Judged per audience, since each is sent its own list. Asked even when
        # nothing is low, so that restocked items are forgotten.
        news: Dict[frozenset, set] = {}
        for domains in audiences:
            low_ids = {str(row[0].id) for d in domains for row in by_domain[d]}
            last = await last_low_stock_send(
                db_session, str(org.id), "+".join(sorted(domains))
            )
            send_now, new_ids = low_stock_news(last, low_ids, now)
            if send_now:
                news[domains] = new_ids

        # A bell entry for every officer in each audience, emailed or not: the
        # email can be turned off and this alert had no other copy. Counted per
        # audience, for the same disclosure reason as the emails below.
        for domains, users in audiences.items():
            if domains not in news:
                continue
            count = sum(len(by_domain[d]) for d in domains)
            gear_rows = DOMAIN_GEAR in domains and bool(by_domain[DOMAIN_GEAR])
            await add_in_app_copies(
                db_session,
                organization_id=str(org.id),
                recipient_ids=[str(u.id) for u in users],
                category="inventory_low_stock",
                subject=f"Low stock — {counted(count, 'item')} at or below reorder point",
                message=(
                    f"{counted(count, 'item is', 'items are')} at or below the reorder point. "
                    "Review and reorder as needed."
                ),
                action_url=(
                    "/inventory/admin/items?low_stock=true"
                    if gear_rows
                    else "/medical-supplies?tab=low"
                ),
                replace_unread=True,
                dedupe_key="+".join(sorted(domains)),
            )
        await db_session.commit()

        alerts_sent = 0
        email_svc = EmailService(organization=org)
        # One message per audience, carrying only that audience's rows. A
        # single mixed table sent to everyone would put gear item names and
        # counts in front of a medical-only officer, who cannot reach them
        # through the API — mailing the data is the same disclosure.
        for domains, users in audiences.items():
            if domains not in news:
                continue
            new_ids = news[domains]
            rows = [r for d in sorted(domains) for r in by_domain[d]]
            # New rows first; the sort keeps each group's own order.
            rows.sort(key=lambda row: str(row[0].id) not in new_ids)
            subject = (
                f"Low Stock Alert — {len(new_ids)} new, {counted(len(rows), 'item')} at or "
                "below reorder point"
                if new_ids
                else f"Low Stock Alert — {counted(len(rows), 'item')} at or below reorder point"
            )
            record = low_stock_record(
                str(org.id),
                "+".join(sorted(domains)),
                {str(row[0].id) for row in rows},
                subject,
                now,
            )
            emails = _quartermaster_emails(users, required)
            if not emails or not email_svc.can_send:
                # The bell entry is all anyone here gets, and they have had it.
                db_session.add(record)
                continue

            table_html, any_from_lots, any_medical, any_gear = _render(rows, new_ids)
            # Each link opens the list that holds exactly the rows of its
            # domain in the table above, so the purchaser lands on the reorder
            # list rather than a page's default view. A link is offered only
            # when its domain has rows in this message: the audience split
            # means a medical-only officer never receives gear rows, and the
            # gear page needs a permission they may not hold.
            low_stock_url = f"{settings.FRONTEND_URL}/medical-supplies?tab=low"
            gear_low_stock_url = (
                f"{settings.FRONTEND_URL}/inventory/admin/items?low_stock=true"
            )
            html_body = wrap_email_body(
                org,
                "Low Stock Alert",
                "<p>The following inventory items are at or below their "
                "reorder point:</p>"
                f"{table_html}"
                + (
                    "<p style='color:#6b7280;font-size:13px;'>Items kept as dated "
                    "stock lots are counted from their in-date lots — expired lots "
                    "cannot be issued or swapped onto an apparatus, so they do not "
                    "count as stock on hand.</p>"
                    if any_from_lots
                    else ""
                )
                + (
                    "<p style='color:#6b7280;font-size:13px;'>Medical supplies are "
                    "counted across the stock room and the apparatus together, "
                    "including truck positions not yet counted at their target "
                    "quantity.</p>"
                    if any_medical
                    else ""
                )
                + (
                    f'<p><a href="{_html.escape(low_stock_url)}">'
                    "View low-stock medical supplies</a></p>"
                    if any_medical
                    else ""
                )
                + (
                    f'<p><a href="{_html.escape(gear_low_stock_url)}">'
                    "View low-stock gear and uniforms</a></p>"
                    if any_gear
                    else ""
                )
                + "<p>Please review and reorder as needed. This list is sent "
                "when another item runs low, and weekly while any are.</p>",
                header_color="#dc2626",
            )
            success_count, _ = await email_svc.send_email(
                to_emails=emails,
                subject=subject,
                html_body=html_body,
                text_body=(
                    f"{len(rows)} inventory items are at or below their "
                    f"reorder point. Please check the inventory dashboard."
                    + (
                        f" Low-stock medical supplies: {low_stock_url}"
                        if any_medical
                        else ""
                    )
                    + (
                        f" Low-stock gear and uniforms: {gear_low_stock_url}"
                        if any_gear
                        else ""
                    )
                ),
                db=db_session,
                template_type="inventory_low_stock",
            )
            if success_count > 0:
                alerts_sent += 1
                # Recorded only once it reached somebody, so a failed send is
                # tried again tomorrow, and after the send, so a crash in
                # between repeats the list rather than losing it.
                db_session.add(record)
        # The message-history rows the sends above wrote.
        await db_session.commit()

        # No text, deliberately. Reordering is a purchasing decision a
        # quartermaster makes during business hours against the itemised,
        # audience-scoped table above — a text can carry neither the item list
        # nor the quantities, so it adds nothing but an out-of-hours
        # interruption and a per-message charge. It also sidestepped the
        # gear/medical split this task now makes for the emails: a count is
        # less than a table, but "23 medical items are low" is still a
        # disclosure to an officer with no medical stock duty. See
        # app/services/notification_channels for the policy and the list of
        # alerts that do warrant a text.
        return alerts_sent

    return await _for_each_org(db, "inventory_low_stock_alerts", process)


# A digest is weekly; the hour of slack absorbs the daily check drifting a few
# minutes later each day, which would otherwise push a send to the eighth day.
AUDIT_DIGEST_MIN_GAP = timedelta(days=7) - timedelta(hours=1)
AUDIT_DIGEST_ROWS_SHOWN = 50


async def run_inventory_audit_digest(db: AsyncSession) -> Dict[str, Any]:
    """
    Tell inventory managers the shelves overdue for an NFC shelf audit.

    Each manager gets a bell entry, and those who receive quartermaster duty
    email also get the list by email. Runs daily but sends at most once a week
    per organization: the in-process
    scheduler forgets its last run on every restart, so the week is measured
    from the last ``inventory_nfc_audit_digests`` row instead. Nothing is sent
    when nothing is overdue, when NFC tracking is switched off (an audit cannot
    be done then), or when nobody holds ``inventory.manage``.
    """
    from app.core.config import settings
    from app.models.inventory import InventoryNfcAuditDigest
    from app.services.email_service import EmailService, wrap_email_body
    from app.services.inventory_audit_schedule_service import (
        InventoryAuditScheduleService,
    )
    from app.services.officer_alert_copies import add_in_app_copies
    from app.utils.inventory_nfc import nfc_tracking_enabled_in
    from app.utils.org_timezone import scheduling_timezone

    async def process(db_session: AsyncSession, org: Organization) -> int:
        org_id = str(org.id)
        if not nfc_tracking_enabled_in(org.settings):
            return 0

        now = datetime.now(timezone.utc)
        last_sent = (
            await db_session.execute(
                select(func.max(InventoryNfcAuditDigest.sent_at)).where(
                    InventoryNfcAuditDigest.organization_id == org_id
                )
            )
        ).scalar_one_or_none()
        if last_sent is not None:
            if last_sent.tzinfo is None:
                last_sent = last_sent.replace(tzinfo=timezone.utc)
            if now - last_sent < AUDIT_DIGEST_MIN_GAP:
                return 0

        due = await InventoryAuditScheduleService(db_session).list_schedule(
            org_id, due_only=True, now=now
        )
        if not due:
            return 0

        recipients = await _stock_alert_recipients(
            db_session, org_id, permissions=GEAR_STOCK_PERMISSIONS
        )
        if not recipients:
            return 0
        emails = _quartermaster_emails(recipients, department_required_kinds(org))

        # Refreshed in place while unread, so a retry after a failed send
        # (below) does not add a second entry.
        await add_in_app_copies(
            db_session,
            organization_id=org_id,
            recipient_ids=[str(u.id) for u in recipients],
            category="inventory_shelf_audit",
            subject=f"Shelf audits overdue — {counted(len(due), 'storage area')}",
            message=f"{counted(len(due), 'storage area is', 'storage areas are')} due an NFC shelf audit.",
            action_url="/inventory/shelf-audit",
            replace_unread=True,
        )
        if not emails:
            # Nobody to email; the bell entries are this week's digest.
            db_session.add(
                InventoryNfcAuditDigest(
                    organization_id=org_id,
                    sent_at=now,
                    overdue_count=len(due),
                    recipient_count=0,
                )
            )
            await db_session.commit()
            return 1
        await db_session.commit()

        tz = scheduling_timezone(org)
        cell = "padding:6px 12px;border-bottom:1px solid #eee;"
        rows_html = ""
        for row in due[:AUDIT_DIGEST_ROWS_SHOWN]:
            last = row["last_audited_at"]
            place = row["storage_area_name"] + (
                f" ({row['location_name']})" if row["location_name"] else ""
            )
            rows_html += (
                f"<tr><td style='{cell}'>{_html.escape(place)}</td>"
                f"<td style='{cell}'>{row['audit_frequency'].value.title()}</td>"
                f"<td style='{cell}'>"
                + (last.astimezone(tz).strftime("%b %d, %Y") if last else "Never")
                + "</td></tr>"
            )
        more = len(due) - AUDIT_DIGEST_ROWS_SHOWN
        audit_url = f"{settings.FRONTEND_URL}/inventory/shelf-audit"
        html_body = wrap_email_body(
            org,
            "Shelf Audits Overdue",
            f"<p>{counted(len(due), 'storage area is', 'storage areas are')} due an NFC shelf audit:</p>"
            '<table style="width:100%;border-collapse:collapse;margin:16px 0;">'
            '<thead><tr style="background:#f3f4f6;">'
            '<th style="padding:8px 12px;text-align:left;">Storage area</th>'
            '<th style="padding:8px 12px;text-align:left;">Schedule</th>'
            '<th style="padding:8px 12px;text-align:left;">Last audited</th>'
            f"</tr></thead><tbody>{rows_html}</tbody></table>"
            + (f"<p>…and {more} more.</p>" if more > 0 else "")
            + f'<p><a href="{_html.escape(audit_url)}">Open Shelf Audit</a></p>',
            footer_text=(
                "You receive this weekly while any shelf is overdue because you "
                "manage inventory."
            ),
        )
        success_count, _ = await EmailService(organization=org).send_email(
            to_emails=emails,
            subject=f"Shelf audits overdue — {counted(len(due), 'storage area')}",
            html_body=html_body,
            text_body=(
                f"{counted(len(due), 'storage area is', 'storage areas are')} due an NFC shelf audit. "
                f"Open Shelf Audit: {audit_url}"
            ),
            db=db_session,
            template_type="inventory_shelf_audit_due",
        )
        if success_count <= 0:
            # Not recorded, so tomorrow's check tries again. The commit keeps
            # the FAILED message-history row the send wrote.
            await db_session.commit()
            return 0

        db_session.add(
            InventoryNfcAuditDigest(
                organization_id=org_id,
                sent_at=now,
                overdue_count=len(due),
                recipient_count=success_count,
            )
        )
        await db_session.commit()
        return 1

    return await _for_each_org(db, "inventory_audit_digest", process)


async def run_nfc_card_tap_purge(db: AsyncSession) -> Dict[str, Any]:
    """
    Delete ID card taps older than each organization's retention period.

    Runs whether or not the department still has NFC ID cards switched on: a
    department that turned cards off still holds taps from when they were on,
    and the retention period it chose applies to those too.
    """
    from app.services.nfc_card_admin_service import NfcCardAdminService

    async def process(db_session: AsyncSession, org: Organization) -> int:
        deleted = await NfcCardAdminService(db_session).purge_expired_taps(org)
        await db_session.commit()
        if deleted:
            logger.info(
                f"nfc_card_tap_purge: deleted {deleted} tap(s) for org {org.id}"
            )
        return deleted

    return await _for_each_org(db, "nfc_card_tap_purge", process)


async def run_event_rsvp_needs_retention(db: AsyncSession) -> Dict[str, Any]:
    """
    Clear the dietary and accessibility answers from RSVPs to events that
    ended more than 30 days ago.

    The clearing is the whole effect and nothing is sent, so a crash before
    the commit only leaves the rows for the next run, and a second run finds
    nothing left to clear.
    """
    from app.services.event_service import EventService

    async def process(db_session: AsyncSession, org: Organization) -> int:
        cleared = await EventService(db_session).clear_expired_rsvp_needs(org.id)
        await db_session.commit()
        if cleared:
            logger.info(
                "event_rsvp_needs_retention: cleared {} RSVP(s) for org {}",
                cleared,
                org.id,
            )
        return cleared

    return await _for_each_org(db, "event_rsvp_needs_retention", process)


async def run_history_position_changes(db: AsyncSession) -> Dict[str, Any]:
    """
    Tell the Historian about ranks and offices that changed hands.

    Safe to run twice: each change is stamped once it has been told, and the
    second run finds it stamped.
    """
    from app.services.history_position_changes import HistoryPositionChanges

    async def process(db_session: AsyncSession, org: Organization) -> int:
        told = await HistoryPositionChanges(db_session).tell_historians(str(org.id))
        await db_session.commit()
        return told

    return await _for_each_org(db, "history_position_changes", process)


async def run_history_import_expiry(db: AsyncSession) -> Dict[str, Any]:
    """
    Delete the rows of History import drafts untouched for 30 days.

    A draft holds a roster file's personal data, and an abandoned one should
    not keep it indefinitely. Safe to run twice: an expired draft is no longer
    a draft, so the second run finds nothing to do.
    """
    from app.services.history_import_service import HistoryImportService

    async def process(db_session: AsyncSession, org: Organization) -> int:
        expired = await HistoryImportService(db_session).expire_drafts(str(org.id))
        await db_session.commit()
        if expired:
            logger.info(
                "history_import_expiry: expired {} draft(s) for org {}",
                expired,
                org.id,
            )
        return expired

    return await _for_each_org(db, "history_import_expiry", process)


#: `NotificationLog.category` of the overdue-gear email, and so the key of its
#: sent-log. See `run_inventory_overdue_alerts`.
OVERDUE_CHECKOUT_LOG_CATEGORY = "inventory_overdue_checkout"


async def run_inventory_overdue_alerts(db: AsyncSession) -> Dict[str, Any]:
    """
    Email each member holding checkouts past their return date. Checked daily
    at 07:30: the day a loan is first found overdue, three days later, then
    weekly. Nobody else is emailed; officers see them on the inventory screens.
    """
    from zoneinfo import ZoneInfo

    from app.models.notification import NotificationChannel, NotificationLog
    from app.services.email_service import EmailService
    from app.services.inventory_email_cadence import (
        last_overdue_sends,
        loan_keys,
        overdue_metadata,
        overdue_reminder_number,
    )
    from app.services.inventory_service import InventoryService

    async def process(db_session: AsyncSession, org: Organization) -> int:
        service = InventoryService(db_session)
        # Refresh the stored is_overdue flag before alerting. Nothing else calls
        # mark_overdue_checkouts, so without this the inventory dashboards and
        # summary counts that filter on is_overdue undercount checkouts as they
        # pass their expected return date. (The alert list below uses a live
        # expected_return_at query and is unaffected.)
        await service.mark_overdue_checkouts(org.id)
        overdue = await service.get_overdue_checkouts_for_alerts(org.id)
        if not overdue:
            return 0

        org_tz = ZoneInfo(org.timezone if org.timezone else "America/New_York")

        by_user: Dict[str, list] = {}
        for co in overdue:
            uid = str(co.user_id)
            if uid not in by_user:
                by_user[uid] = []
            by_user[uid].append(co)

        from app.services.email_service import wrap_email_body

        email_svc = EmailService(organization=org)
        alerts_sent = 0

        # This task cannot assume it runs once a day: the scheduler keeps its
        # last-run times in memory only, so every restart runs every task at
        # once, and a deploy re-sent this email to everyone holding overdue
        # gear. What each member was last sent decides, not the run.
        tz = scheduling_timezone(org)
        today = today_in(tz)
        last_sends = await last_overdue_sends(
            db_session,
            str(org.id),
            OVERDUE_CHECKOUT_LOG_CATEGORY,
            datetime.now(timezone.utc),
        )

        for uid, user_checkouts in by_user.items():
            user_obj = user_checkouts[0].user if user_checkouts[0].user else None
            if not user_obj or not user_obj.email:
                continue
            loans = loan_keys(user_checkouts)
            reminder = overdue_reminder_number(last_sends.get(uid), loans, today, tz)
            if reminder is None:
                continue

            items_list = ""
            for co in user_checkouts:
                item_name = co.item.name if co.item else "Unknown"
                due_date = (
                    co.expected_return_at.astimezone(org_tz).strftime("%B %d, %Y")
                    if co.expected_return_at
                    else "N/A"
                )
                items_list += (
                    f"<li><strong>{_html.escape(item_name)}</strong>"
                    f" — due {due_date}</li>"
                )

            html_body = wrap_email_body(
                org,
                "Overdue Equipment",
                f"<p>Hello {_html.escape(user_obj.preferred_name or user_obj.first_name or 'Member')},</p>"
                f"<p>The following items are overdue for return:</p>"
                f'<ul style="margin:16px 0;">{items_list}</ul>'
                f"<p>Please return these items as soon as possible.</p>",
                header_color="#dc2626",
            )

            success_count, _ = await email_svc.send_email(
                to_emails=[user_obj.email],
                subject=(
                    f"Overdue Equipment Reminder"
                    f" — {counted(len(user_checkouts), 'item')}"
                ),
                html_body=html_body,
                text_body=(
                    "You have "
                    f"{counted(len(user_checkouts), 'overdue equipment item')}. "
                    "Please return everything overdue as soon as possible."
                ),
                db=db_session,
                template_type="inventory_overdue_checkout",
            )
            if success_count > 0:
                alerts_sent += 1
                # Recorded after the send, so a crash between the two repeats
                # the reminder rather than losing it (pitfall #36), and per
                # member so the repeat covers one member, not the batch.
                db_session.add(
                    NotificationLog(
                        organization_id=str(org.id),
                        recipient_id=uid,
                        recipient_email=user_obj.email,
                        channel=NotificationChannel.EMAIL,
                        category=OVERDUE_CHECKOUT_LOG_CATEGORY,
                        subject=f"Overdue Equipment Reminder — {counted(len(user_checkouts), 'item')}",
                        delivered=True,
                        notification_metadata=overdue_metadata(loans, reminder),
                    )
                )
            # Keeps the message-history row of a failed send as well.
            await db_session.commit()

        return alerts_sent

    return await _for_each_org(db, "inventory_overdue_alerts", process)


async def run_nfpa_retirement_alerts(db: AsyncSession) -> Dict[str, Any]:
    """
    Alert gear officers to PPE approaching NFPA 10-year retirement: a bell
    entry for each, and the itemised email for those who receive it.
    Weekly on Mondays at 08:00.
    Tiers: 180 days, 90 days, 30 days, past due.
    """
    from app.services.email_service import EmailService
    from app.services.email_theme import WRAP_STYLE, with_subline
    from app.services.inventory_service import InventoryService
    from app.services.officer_alert_copies import add_in_app_copies

    async def process(db_session: AsyncSession, org: Organization) -> int:
        service = InventoryService(db_session)
        items_due = await service.get_nfpa_retirement_due_items(
            organization_id=org.id,
            days_ahead=180,
            today=org_today(org),
        )
        if not items_due:
            return 0

        past_due = [i for i in items_due if i["days_until_retirement"] <= 0]
        within_30 = [i for i in items_due if 0 < i["days_until_retirement"] <= 30]
        within_90 = [i for i in items_due if 30 < i["days_until_retirement"] <= 90]
        within_180 = [i for i in items_due if 90 < i["days_until_retirement"] <= 180]

        def _build_section(title: str, items: list, color: str) -> str:
            if not items:
                return ""
            rows = ""
            for it in items:
                # The serial or asset tag rides under the item name; as its
                # own column it pushed the table past a phone-width card.
                ident = it.get("serial_number") or it.get("asset_tag")
                rows += (
                    f"<tr><td style='padding:8px;border-bottom:1px solid #eee;"
                    f"vertical-align:top;{WRAP_STYLE}'>"
                    + with_subline(
                        _html.escape(it["item_name"]),
                        _html.escape(str(ident)) if ident else "",
                    )
                    + "</td>"
                    f"<td style='padding:8px;border-bottom:1px solid #eee;"
                    f"vertical-align:top;white-space:nowrap;'>"
                    f"{_html.escape(str(it['retirement_date']))}</td>"
                    f"<td style='padding:8px;border-bottom:1px solid #eee;"
                    f"vertical-align:top;text-align:center;'>"
                    f"<strong style='color:{color};'>{it['days_until_retirement']}d</strong></td></tr>"
                )
            return f"""
                <h3 style="color:{color};margin-top:16px;">{title} ({len(items)})</h3>
                <table style="width:100%;border-collapse:collapse;margin:8px 0;">
                    <thead><tr style="background:#f3f4f6;">
                        <th style="padding:8px;text-align:left;">Item</th>
                        <th style="padding:8px;text-align:left;">Retires</th>
                        <th style="padding:8px;text-align:center;">Days</th>
                    </tr></thead>
                    <tbody>{rows}</tbody>
                </table>
                """

        from app.services.email_service import wrap_email_body

        html_body = wrap_email_body(
            org,
            "NFPA 1851 Retirement Alert",
            f"<p>{counted(len(items_due), 'PPE item is', 'PPE items are')} approaching or past the NFPA retirement date:</p>"
            f'{_build_section("Past Due — Retire Immediately", past_due, "#dc2626")}'
            f'{_build_section("Within 30 Days", within_30, "#ea580c")}'
            f'{_build_section("Within 90 Days", within_90, "#ca8a04")}'
            f'{_build_section("Within 180 Days", within_180, "#2563eb")}'
            f'<p style="color:#6b7280;font-size:14px;margin-top:16px;">'
            f"Per NFPA 1851, structural firefighting PPE must be retired "
            f"10 years from manufacture date."
            f"</p>",
            header_color="#dc2626",
        )

        # NFPA 1851 retirement is structural firefighting PPE, which is
        # the gear officer's ledger and not the EMS supply officer's.
        admins = await _stock_alert_recipients(
            db_session, str(org.id), permissions=GEAR_STOCK_PERMISSIONS
        )
        await add_in_app_copies(
            db_session,
            organization_id=str(org.id),
            recipient_ids=[str(a.id) for a in admins],
            category="inventory_ppe_retirement",
            subject=f"NFPA retirement — {counted(len(items_due), 'PPE item')}",
            message=(
                f"{counted(len(items_due), 'PPE item is', 'PPE items are')} approaching or past the NFPA "
                "retirement date"
                + (f", {len(past_due)} of them past due" if past_due else "")
                + "."
            ),
            action_url="/inventory/admin/items",
            replace_unread=True,
        )
        await db_session.commit()
        admin_emails = _quartermaster_emails(admins, department_required_kinds(org))

        if admin_emails:
            email_svc = EmailService(organization=org)
            success_count, _ = await email_svc.send_email(
                to_emails=admin_emails,
                subject=(
                    f"NFPA Retirement Alert" f" — {counted(len(items_due), 'PPE item')}"
                ),
                html_body=html_body,
                text_body=(
                    f"{counted(len(items_due), 'PPE item is', 'PPE items are')} approaching or past the NFPA"
                    " retirement date"
                    + (
                        f", {len(past_due)} of them past due and to be retired"
                        " immediately"
                        if past_due
                        else ""
                    )
                    + ". Please check the inventory dashboard."
                ),
                db=db_session,
                template_type="inventory_nfpa_retirement",
            )
            # The message-history rows the send wrote.
            await db_session.commit()
            if success_count > 0:
                return 1

        return 0

    return await _for_each_org(db, "nfpa_retirement_alerts", process)


async def run_weather_alert_poll(db: AsyncSession) -> Dict[str, Any]:
    """Poll each department's NWS zone for Severe and Extreme alerts.

    Every 15 minutes. A department without an enabled NWS Weather Alerts
    integration costs one query. New alerts are announced as the department
    chose; see app/services/weather_alert_service.
    """
    from app.services.weather_alert_service import poll_department

    async def process(db_session: AsyncSession, org: Organization) -> int:
        return await poll_department(db_session, org)

    return await _for_each_org(db, "weather_alert_poll", process)


def _supply_summary(
    expiring: int, restock: int, shelf_lots: int, uncounted: int = 0
) -> str:
    """One clause per kind of row, naming only the kinds present.

    Used for the subject, the opening line and the plain-text body, so the
    three cannot drift apart. Example: "2 expiring on apparatus, 1 to restock
    on apparatus, 3 stock lots expiring, 2 positions not yet counted".
    """
    parts = []
    if expiring:
        parts.append(f"{expiring} expiring on apparatus")
    if restock:
        parts.append(f"{restock} to restock on apparatus")
    if shelf_lots:
        noun = "stock lot" if shelf_lots == 1 else "stock lots"
        parts.append(f"{shelf_lots} {noun} expiring")
    if uncounted:
        noun = "position" if uncounted == 1 else "positions"
        parts.append(f"{uncounted} {noun} not yet counted")
    return ", ".join(parts)


async def run_supply_expiration_alerts(db: AsyncSession) -> Dict[str, Any]:
    """
    Alert supply officers about supplies that need replacing. Weekly on Mondays
    at 07:15.

    Covers both ends of the same shelf-to-truck loop: consumables deployed on
    apparatus (from the equipment-check templates) and the replacement lots
    held in inventory. Reporting them together is the point — a deployed item
    with no in-date lot behind it is a reorder, while one with stock ready is
    only a swap, and the officer cannot tell those apart from either module on
    its own.

    Weekly rather than daily: an item that has actually expired already fails
    its apparatus on every check and notifies through that path, so this alert
    exists to get ahead of the date, and a daily version of it would be noise.
    """
    from app.services.email_service import EmailService, wrap_email_body
    from app.services.equipment_check_service import EquipmentCheckService
    from app.services.inventory_service import InventoryService
    from app.services.officer_alert_copies import add_in_app_copies

    window_days = 30

    # Three columns, not six: a phone gives the email about 300px of card, and
    # six columns of headers alone overran it, pushing the stock count — the
    # number the officer acts on — off the right edge. Where an item is and
    # how long it has left ride as a second line under the item and the date.
    def _cell(content: str, extra: str = "") -> str:
        return (
            "<td style='padding:8px;border-bottom:1px solid #eee;"
            f"vertical-align:top;{extra}'>{content}</td>"
        )

    def _th(label: str, align: str = "left") -> str:
        return f'<th style="padding:8px;text-align:{align};">{label}</th>'

    def _stacked(primary: str, secondary: str) -> str:
        """*primary* over a smaller grey *secondary*; both already escaped."""
        if not secondary:
            return primary
        return (
            f"{primary}<br><span style='color:#6b7280;font-size:12px;'>"
            f"{secondary}</span>"
        )

    def _days_label(days: Optional[int], color: str) -> str:
        if days is None:
            return ""
        text = "expired" if days < 0 else f"{days}d left"
        return f"<strong style='color:{color};'>{text}</strong>"

    def _expires_cell(
        expiration: Optional[date], days: Optional[int], color: str
    ) -> str:
        # The fallback is markup, so it is never passed through escape():
        # doing so is what mailed a literal "&mdash;" for an undated row.
        when = _html.escape(str(expiration)) if expiration else "&mdash;"
        return _cell(_stacked(when, _days_label(days, color)), "white-space:nowrap;")

    # Long unbroken names (a part number, a lot code) must wrap inside the
    # cell rather than widen the table past the card.
    _wrap = "word-break:break-word;overflow-wrap:anywhere;"

    async def process(db_session: AsyncSession, org: Organization) -> int:
        # One department-local date for every count in the email; the job runs
        # early in the UTC morning, which is still yesterday in the west.
        today = org_today(org)
        check_service = EquipmentCheckService(db_session)
        overview = await check_service.get_supply_overview(
            str(org.id), window_days, today=today
        )
        deployed = overview.get("items", [])

        inventory_service = InventoryService(db_session)
        # Two fetches rather than one: the shelf-lot table is rendered into the
        # email body, so a medical-only officer receiving the whole list would
        # be mailed gear lot numbers and counts the API refuses them.
        medical_lots = await inventory_service.get_expiring_lots(
            str(org.id), window_days, item_types=MEDICAL_ITEM_TYPES, today=today
        )
        all_lots = await inventory_service.get_expiring_lots(
            str(org.id), window_days, today=today
        )
        medical_lot_ids = {lot.id for lot, _ in medical_lots}
        gear_lots = [
            (lot, name) for lot, name in all_lots if lot.id not in medical_lot_ids
        ]
        lot_rows = all_lots

        if not deployed and not lot_rows:
            return 0
        # Rides along with an email that is going anyway rather than sending
        # one of its own: a department that never counts a position would
        # otherwise be mailed about it every Monday for good.
        uncounted = await check_service.uncounted_supply_positions(
            str(org.id), list(MEDICAL_ITEM_TYPES)
        )

        # Split by whether a replacement is actually on hand: "swap it" and
        # "order it" are different jobs, and the officer plans the week around
        # which one each row is.
        needs_reorder = [i for i in deployed if i.get("ready_stock", 0) <= 0]
        swap_ready = [i for i in deployed if i.get("ready_stock", 0) > 0]

        # The overview returns more than expiring items: a crew's report that
        # something was used or pulled, and a counted position below its
        # target, belong on the same worklist but have no date to expire by.
        # Calling the whole email "Expiring Supplies" told the officer a
        # tourniquet was about to expire when a crew had reported it used, so
        # the wording counts the two kinds separately.
        def _is_expiring(item: dict) -> bool:
            days = item.get("days_until_expiration")
            return days is not None and days <= window_days

        expiring_count = sum(1 for i in deployed if _is_expiring(i))
        restock_count = len(deployed) - expiring_count

        def _status_cell(item: dict, color: str) -> str:
            """The date for an expiring row; for any other row, why it is here."""
            if _is_expiring(item):
                return _expires_cell(
                    item.get("expiration_date"),
                    item.get("days_until_expiration"),
                    color,
                )
            if item.get("restock_needed"):
                note = str(item.get("restock_note") or "").strip()
                return _cell(
                    _stacked(
                        f"<strong style='color:{color};'>Restock reported</strong>",
                        _html.escape(note),
                    ),
                    _wrap,
                )
            on_truck = item.get("quantity_on_truck")
            target = item.get("target_quantity")
            if item.get("is_short") and on_truck is not None and target is not None:
                return _cell(
                    f"<strong style='color:{color};'>Short</strong>"
                    f"<br><span style='color:#6b7280;font-size:12px;'>"
                    f"{on_truck} of {target} aboard</span>",
                    "white-space:nowrap;",
                )
            # Shouldn't be reachable — every row the overview returns is one
            # of the three — but a date (or a dash) is the honest fallback.
            return _expires_cell(
                item.get("expiration_date"),
                item.get("days_until_expiration"),
                color,
            )

        def _deployed_section(title: str, rows: list, color: str, note: str) -> str:
            if not rows:
                return ""
            body = ""
            for item in rows:
                # Named as the checklist and the Medical Supplies page name it
                # ("Medic 1 › Main Compartment › Jump Bag"), so the place in
                # the email is the place the officer finds on screen.
                compartments = item.get("compartment_path") or [
                    item.get("compartment_name")
                ]
                location = " &rsaquo; ".join(
                    _html.escape(str(part))
                    for part in (item.get("apparatus_name"), *compartments)
                    if part
                )
                body += (
                    "<tr>"
                    + _cell(
                        _stacked(
                            _html.escape(str(item.get("item_name") or "Unknown")),
                            location,
                        ),
                        _wrap,
                    )
                    + _status_cell(item, color)
                    + _cell(str(item.get("ready_stock", 0)), "text-align:center;")
                    + "</tr>"
                )
            return f"""
                <h3 style="color:{color};margin-top:16px;">{title} ({len(rows)})</h3>
                <p style="color:#6b7280;font-size:13px;margin:4px 0;">{note}</p>
                <table style="width:100%;border-collapse:collapse;margin:8px 0;">
                    <thead><tr style="background:#f3f4f6;">
                        {_th("Item")}{_th("Status")}{_th("Ready stock", "center")}
                    </tr></thead>
                    <tbody>{body}</tbody>
                </table>
                """

        def _uncounted_section(rows: list) -> str:
            if not rows:
                return ""
            body = ""
            for row in rows:
                name = str(row.get("item_name") or "Unknown")
                if row.get("item_size"):
                    name = f"{name} · {row['item_size']}"
                place = " &rsaquo; ".join(
                    _html.escape(part) for part in str(row["where"]).split(" › ")
                )
                body += "<tr>" + _cell(_stacked(_html.escape(name), place), _wrap)
                body += "</tr>"
            return f"""
                <h3 style="color:#2563eb;margin-top:16px;">
                    Not yet counted on apparatus ({len(rows)})
                </h3>
                <p style="color:#6b7280;font-size:13px;margin:4px 0;">
                    No crew has counted these positions, so the stock figures
                    assume each one is full. A count on the checklist or the
                    apparatus inventory settles it.
                </p>
                <table style="width:100%;border-collapse:collapse;margin:8px 0;">
                    <thead><tr style="background:#f3f4f6;">
                        {_th("Item")}
                    </tr></thead>
                    <tbody>{body}</tbody>
                </table>
                """

        def _lot_section(rows) -> str:
            if not rows:
                return ""
            body = ""
            for lot, item_name in rows:
                days = (
                    (lot.expiration_date - today).days if lot.expiration_date else None
                )
                color = "#dc2626" if days is not None and days < 0 else "#ca8a04"
                lot_label = (
                    f"Lot {_html.escape(str(lot.lot_number))}" if lot.lot_number else ""
                )
                body += (
                    "<tr>"
                    + _cell(
                        _stacked(_html.escape(item_name or "Unknown"), lot_label),
                        _wrap,
                    )
                    + _expires_cell(lot.expiration_date, days, color)
                    + _cell(str(lot.quantity), "text-align:center;")
                    + "</tr>"
                )
            return f"""
                <h3 style="color:#ca8a04;margin-top:16px;">
                    Replacement stock on the shelf ({len(rows)})
                </h3>
                <p style="color:#6b7280;font-size:13px;margin:4px 0;">
                    Stock that expires before it can be deployed. A lot past its
                    date is refused by the swap, so pull it and reorder.
                </p>
                <table style="width:100%;border-collapse:collapse;margin:8px 0;">
                    <thead><tr style="background:#f3f4f6;">
                        {_th("Item")}{_th("Expires")}{_th("Qty", "center")}
                    </tr></thead>
                    <tbody>{body}</tbody>
                </table>
                """

        audiences = await _stock_alert_audiences(db_session, str(org.id))
        if not audiences:
            return 0
        required = department_required_kinds(org)

        email_svc = EmailService(organization=org)
        sent_any = False
        # One message per audience. The deployed sections are apparatus
        # checklist content, governed by equipment_check.* rather than by the
        # inventory domain, so every recipient sees them; the shelf-lot table
        # is inventory data and is filtered to the domains that audience holds.
        for domains, users in audiences.items():
            rows = list(medical_lots) if DOMAIN_MEDICAL in domains else []
            if DOMAIN_GEAR in domains:
                rows = list(gear_lots) + rows
            if not deployed and not rows:
                continue
            # Medical stock figures, so for the audiences that manage them,
            # as the shelf-lot table is.
            unseen = uncounted if DOMAIN_MEDICAL in domains else []

            summary = _supply_summary(
                expiring_count, restock_count, len(rows), len(unseen)
            )
            # Every officer in the audience, emailed or not; the summary is
            # the same audience-scoped one the email opens with.
            await add_in_app_copies(
                db_session,
                organization_id=str(org.id),
                recipient_ids=[str(u.id) for u in users],
                category="inventory_supply_expiration",
                subject="Supplies to replace",
                message=f"{summary} (expiring means within {window_days} days).",
                action_url="/medical-supplies",
                replace_unread=True,
                dedupe_key="+".join(sorted(domains)),
            )
            await db_session.commit()
            emails = _quartermaster_emails(users, required)
            if not emails:
                continue
            html_body = wrap_email_body(
                org,
                "Supplies to Replace",
                f"<p>{_html.escape(summary)}.</p>"
                + _deployed_section(
                    "On apparatus — no replacement stock",
                    needs_reorder,
                    "#dc2626",
                    "Nothing in-date on the shelf to swap in. These need ordering.",
                )
                + _deployed_section(
                    "On apparatus — replacement ready",
                    swap_ready,
                    "#ea580c",
                    "In-date stock is on hand; swap it in during the next check.",
                )
                + _lot_section(rows)
                + _uncounted_section(unseen),
                header_color="#dc2626",
            )
            success_count, _ = await email_svc.send_email(
                to_emails=emails,
                subject=f"Supplies to Replace — {summary}",
                html_body=html_body,
                text_body=(
                    f"{summary} (expiring means within {window_days} days). "
                    f"{len(needs_reorder)} on apparatus have no replacement "
                    "stock on hand."
                ),
                db=db_session,
                template_type="inventory_supply_expiration",
            )
            sent_any = sent_any or success_count > 0
        # The message-history rows the sends above wrote.
        await db_session.commit()

        return 1 if sent_any else 0

    return await _for_each_org(db, "supply_expiration_alerts", process)


async def run_compliance_auto_reports(db: AsyncSession) -> Dict[str, Any]:
    """Generate and email scheduled compliance reports for all organizations.

    Checks each organization's compliance config for auto_report_frequency.
    From the configured report_day_of_month to the end of the month, generates
    the report for the period just ended if it does not exist yet: a run that
    failed or never happened is caught up by a later one that month (owner
    decision 2026-12-15, CS6-8). Monthly reports are due every month,
    quarterly ones in January, April, July and October and cover the whole
    quarter (CS8-5), and yearly ones in January.

    Every run first re-sends scheduled reports from the last
    ``ComplianceReportService.UNSENT_EMAIL_RETRY_DAYS`` days that were stored
    but never emailed, so a mail outage on the report day is not the end of
    that period's delivery.
    """
    import calendar

    from app.models.compliance_config import ComplianceConfig
    from app.services.compliance_config_service import ComplianceReportService
    from app.utils.org_timezone import resolve_org_today

    results = []
    total_generated = 0
    total_resent = 0

    configs = await db.execute(
        select(ComplianceConfig)
        .join(Organization, Organization.id == ComplianceConfig.organization_id)
        .where(ComplianceConfig.auto_report_frequency != "none")
        # Same rationale as every Organization-iterating query in this file
        # (CRON-2): a decommissioned department must not keep generating and
        # emailing compliance reports. This loop is keyed on ComplianceConfig,
        # not Organization, so it fell outside the original CRON-2 fix
        # (CRON2-31-13).
        .where(Organization.active.isnot(False))
    )
    # Plain values, not the loaded rows: the rollback after one org's failure
    # expires every instance in the session, and reading an expired config
    # outside an await raises MissingGreenlet — from inside the handler, which
    # ended the whole run at the first failing department.
    targets = [
        (
            str(config.organization_id),
            config.auto_report_frequency,
            config.report_day_of_month or 1,
        )
        for config in configs.scalars().all()
    ]

    for org_id, freq, report_day in targets:
        # The period being generated when something raises, so the failure can
        # be recorded after the rollback has discarded the attempt's own row.
        attempt: Optional[tuple[str, int, Optional[int]]] = None
        try:
            # The department's date, not UTC's. This runs at 06:30 UTC, which
            # on the 1st is still the last day of the previous month on the
            # West Coast: a UTC date would send, and label, a report for a
            # month the department has not finished.
            today = await resolve_org_today(db, org_id)
            # Clamp the configured report day to the current month's length so
            # a report_day of 29/30/31 still fires on the last day of shorter
            # months (e.g. Feb 28) instead of being silently skipped.
            days_in_month = calendar.monthrange(today.year, today.month)[1]
            effective_day = min(report_day, days_in_month)

            report_day_reached = today.day >= effective_day

            service = ComplianceReportService(db)

            # Before anything is generated, so a report stored in this run is
            # not retried in the same run it was first attempted.
            for stored, outcome in await service.retry_unsent_auto_emails(org_id):
                stored_period = (
                    f"{stored.period_year}-{stored.period_month:02d}"
                    if stored.period_month
                    else str(stored.period_year)
                )
                retry_entry: Dict[str, Any] = {
                    "org_id": org_id,
                    "type": stored.report_type,
                    "period": stored_period,
                    "resent": True,
                }
                if outcome == "sent":
                    total_resent += 1
                else:
                    retry_entry["email"] = "failed"
                    await persist_task_error_log(
                        org_id,
                        "Compliance auto-report email",
                        RuntimeError(
                            f"The {stored.report_type} compliance report for "
                            f"{stored_period} is stored but could not be emailed; "
                            "it is retried on the next run"
                        ),
                    )
                results.append(retry_entry)

            due: list[tuple[str, int, Optional[int]]] = []
            # The period just ended; a quarter's is named by its last month.
            prev_month = today.month - 1 if today.month > 1 else 12
            prev_year = today.year if today.month > 1 else today.year - 1
            if report_day_reached:
                if freq == "monthly":
                    due.append(("monthly", prev_year, prev_month))
                elif freq == "quarterly" and today.month in (1, 4, 7, 10):
                    due.append(("quarterly", prev_year, prev_month))
                elif freq == "yearly" and today.month == 1:
                    due.append(("yearly", today.year - 1, None))

            for report_type, year, month in due:
                period = f"{year}-{month:02d}" if month else str(year)
                existing = await service.find_auto_report(
                    org_id, report_type, year, month
                )
                if existing is not None:
                    # A rerun: never a second report. An email that was never
                    # sent is the retry pass above, not this one.
                    continue
                attempt = (report_type, year, month)
                await service.generate_report(
                    organization_id=org_id,
                    report_type=report_type,
                    year=year,
                    month=month,
                    send_email=True,
                )
                attempt = None
                total_generated += 1
                entry: Dict[str, Any] = {
                    "org_id": org_id,
                    "type": report_type,
                    "period": period,
                }
                if service.last_email_outcome == "failed":
                    # Stored but not delivered: reported where the department's
                    # administrators look, rather than only in the log. The
                    # retry pass sends it again on the next run.
                    entry["email"] = "failed"
                    await persist_task_error_log(
                        org_id,
                        "Compliance auto-report email",
                        RuntimeError(
                            f"The {report_type} compliance report for {period} "
                            "was stored but could not be emailed; it is retried "
                            "on the next run"
                        ),
                    )
                results.append(entry)

            # Commit per config so one org's failure can't poison the shared
            # session for the orgs still to come, nor discard their reports
            # (the CRON-1 class the pass-1 fix missed on this inline loop).
            await db.commit()

        except Exception as e:
            logger.error(f"Compliance auto-report failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Compliance auto-report", e)
            try:
                await db.rollback()
            except Exception:
                pass
            if attempt is not None:
                try:
                    await ComplianceReportService(db).record_failed_attempt(
                        org_id, *attempt, e
                    )
                    await db.commit()
                except Exception as record_error:
                    logger.error(
                        "Could not record the failed compliance report for org {}: {}",
                        org_id,
                        record_error,
                    )
                    await db.rollback()
            results.append(
                {
                    "org_id": org_id,
                    "error": str(e),
                }
            )

    await db.commit()

    logger.info(f"Compliance auto-reports: {total_generated} reports generated")
    return {
        "task": "compliance_auto_reports",
        "total_generated": total_generated,
        "total_resent": total_resent,
        "details": results,
    }


async def run_compliance_member_notices(db: AsyncSession) -> Dict[str, Any]:
    """Training-compliance reminders and notices to members (CMP2-1).

    Email only (CLAUDE.md pitfall #18). Which requirements are unmet, when
    each is due, and the sent-log that keeps a second run the same day from
    sending again are in ``compliance_member_notices``.
    """
    from app.services.compliance_member_notices import send_member_compliance_notices

    return await _for_each_org(
        db, "compliance_member_notices", send_member_compliance_notices
    )


async def run_clearance_watch(db: AsyncSession) -> Dict[str, Any]:
    """Clearance to staff: warnings, proposals and officers' notices. Email
    only (CLAUDE.md pitfall #18); what makes a rerun send nothing twice is in
    ``clearance_watch``.
    """
    from app.services.clearance_watch import watch_lapses

    return await _for_each_org(db, "clearance_watch", watch_lapses)


async def run_monthly_training_emails(db: AsyncSession) -> Dict[str, Any]:
    """The monthly training emails: member summary, officer report, chief's
    escalation. Email only (CLAUDE.md pitfall #18); the send window and the
    claim that makes a rerun send nothing are in ``monthly_training_emails``.
    """
    from app.services.monthly_training_emails import send_monthly_training_emails

    return await _for_each_org(
        db, "monthly_training_emails", send_monthly_training_emails
    )


async def run_event_count_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Quarterly event attendance requirement reminders. Email only (CLAUDE.md
    pitfall #18); the send window and the claim that makes a rerun send
    nothing are in ``event_count_reminders``.
    """
    from app.services.event_count_reminders import send_event_count_reminders

    return await _for_each_org(db, "event_count_reminders", send_event_count_reminders)


async def run_saved_report_delivery(db: AsyncSession) -> Dict[str, Any]:
    """Send the scheduled saved reports due today (RPT2-29-2).

    Email only. The schedule rules, the PII gate and what the email contains
    are in ``saved_report_schedule``; each report commits on its own.
    """
    from app.services.saved_report_schedule import send_due_saved_reports

    return await _for_each_org(db, "saved_report_delivery", send_due_saved_reports)


async def run_saved_report_retries(db: AsyncSession) -> Dict[str, Any]:
    """Email saved reports again to recipients whose copy failed (RPT2-62)."""
    from app.services.saved_report_schedule import retry_failed_saved_reports

    return await _for_each_org(db, "saved_report_retries", retry_failed_saved_reports)


async def run_series_end_reminders(db: AsyncSession) -> Dict[str, Any]:
    """
    Send email reminders 6 months before a recurring event series ends.

    Queries all parent recurring events whose recurrence_end_date falls
    within the next 6 months (180 days). For each, notifies the series'
    organizer and alternate — or its creator when neither can be reached —
    so they can extend or modify the series before it expires.

    Tracks sent reminders in custom_fields.series_end_reminder_sent to
    ensure each series only triggers one notification.
    """
    import copy
    from datetime import timedelta
    from datetime import timezone as dt_timezone
    from zoneinfo import ZoneInfo

    from sqlalchemy.orm import selectinload

    from app.core.config import settings
    from app.core.utils import generate_uuid
    from app.models.email_template import EmailTemplateType
    from app.models.event import Event
    from app.models.notification import NotificationChannel, NotificationLog
    from app.services.email_service import EmailService
    from app.services.email_template_service import (
        DEFAULT_SERIES_END_REMINDER_HTML,
        DEFAULT_SERIES_END_REMINDER_SUBJECT,
        DEFAULT_SERIES_END_REMINDER_TEXT,
    )
    from app.services.event_organizer_service import EventOrganizerService

    now = datetime.now(dt_timezone.utc)
    six_months_from_now = now + timedelta(days=180)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_reminders = 0
    total_emails = 0
    results: List[Dict[str, Any]] = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_reminders = 0
        org_emails = 0

        try:
            await _refresh_if_expired(db, org)
            org_tz_name = org.timezone or "America/New_York"
            try:
                org_tz = ZoneInfo(org_tz_name)
            except Exception:
                org_tz = ZoneInfo("America/New_York")

            # Find parent recurring events whose series ends within 6 months
            events_result = await db.execute(
                select(Event)
                .options(selectinload(Event.recurrence_children))
                .where(Event.organization_id == str(org.id))
                .where(Event.is_recurring.is_(True))
                .where(Event.is_cancelled.is_(False))
                .where(Event.recurrence_parent_id.is_(None))
                .where(Event.recurrence_end_date.isnot(None))
                .where(Event.recurrence_end_date > now)
                .where(Event.recurrence_end_date <= six_months_from_now)
            )
            events = list(events_result.scalars().all())

            if not events:
                continue

            email_service = EmailService(organization=org)
            organizer_service = EventOrganizerService(db)

            for event in events:
                custom = event.custom_fields or {}
                # The query selects only series with an end date.
                if (
                    custom.get("series_end_reminder_sent")
                    or event.recurrence_end_date is None
                ):
                    continue

                # The organizer and alternate run the series now; whoever
                # created it may have handed it over long ago.
                recipients = await organizer_service.organizer_duty_recipients(event)
                if not recipients:
                    continue

                # Count remaining future occurrences
                remaining = len(
                    [
                        child
                        for child in (event.recurrence_children or [])
                        if not child.is_cancelled
                        and child.start_datetime
                        and child.start_datetime > now
                    ]
                )
                # Include parent if it's in the future
                if (
                    not event.is_cancelled
                    and event.start_datetime
                    and event.start_datetime > now
                ):
                    remaining += 1

                recurrence_pattern_val = (
                    (
                        event.recurrence_pattern.value
                        if hasattr(event.recurrence_pattern, "value")
                        else event.recurrence_pattern
                    )
                    if event.recurrence_pattern
                    else "unknown"
                )
                pattern_label = recurrence_pattern_val.replace("_", " ").title()

                end_date_local = event.recurrence_end_date.astimezone(org_tz)
                series_end_str = end_date_local.strftime("%B %d, %Y")

                event_url = f"{settings.FRONTEND_URL}/events/{event.id}"

                for recipient in recipients:
                    prefs = recipient.notification_preferences or {}
                    user_name = recipient.display_name

                    # In-app notification
                    try:
                        in_app_log = NotificationLog(
                            id=generate_uuid(),
                            organization_id=str(org.id),
                            recipient_id=str(recipient.id),
                            channel=NotificationChannel.IN_APP,
                            category="series_end_reminder",
                            subject=(f"Recurring series ending soon: {event.title}"),
                            message=(
                                f'The recurring event series "{event.title}" '
                                f"({pattern_label}) ends on {series_end_str} "
                                f"with {remaining} occurrence"
                                f"{'' if remaining == 1 else 's'} remaining."
                            ),
                            action_url=f"/events/{event.id}",
                            delivered=True,
                        )
                        db.add(in_app_log)
                        org_reminders += 1
                    except Exception as e:
                        logger.error(
                            f"Failed to create series-end in-app notification "
                            f"for user {recipient.id}: {e}"
                        )

                    # Email notification
                    if recipient.email and member_receives_email(
                        prefs, EmailKind.EVENT_REMINDERS, department_required_kinds(org)
                    ):
                        try:
                            context = {
                                "recipient_name": user_name,
                                "event_title": event.title,
                                "recurrence_pattern": pattern_label,
                                "series_end_date": series_end_str,
                                "remaining_occurrences": str(remaining),
                                "event_url": event_url,
                            }

                            # None when the department switched this email
                            # off: the bell above stands, nothing is sent.
                            rendered = await email_service._render_unless_switched_off(
                                template_type=EmailTemplateType.SERIES_END_REMINDER,
                                context=context,
                                db=db,
                                organization_id=str(org.id),
                                default_subject=DEFAULT_SERIES_END_REMINDER_SUBJECT,
                                default_html=DEFAULT_SERIES_END_REMINDER_HTML,
                                default_text=DEFAULT_SERIES_END_REMINDER_TEXT,
                            )
                            if rendered is None:
                                continue
                            subject, html_body, text_body = rendered

                            success, _ = await email_service.send_email(
                                to_emails=[recipient.email],
                                subject=subject,
                                html_body=html_body,
                                text_body=text_body,
                                db=db,
                                template_type="series_end_reminder",
                            )
                            if success > 0:
                                org_emails += 1
                        except Exception as e:
                            logger.error(
                                "Failed to send series-end email to {}: {}",
                                _redact_email(recipient.email),
                                e,
                            )

                # Mark reminder as sent using deep copy to avoid
                # SQLAlchemy shallow-copy pitfall with JSON columns
                updated_custom = copy.deepcopy(custom)
                updated_custom["series_end_reminder_sent"] = True
                event.custom_fields = updated_custom

            await db.commit()

        except Exception as e:
            logger.error(f"Series end reminders failed for org {org_id}: {e}")
            await persist_task_error_log(org_id, "Series end reminders", e)
            results.append({"org_id": org_id, "error": str(e)})
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass
            continue

        total_reminders += org_reminders
        total_emails += org_emails
        if org_reminders > 0 or org_emails > 0:
            results.append(
                {
                    "org_id": org_id,
                    "in_app_reminders": org_reminders,
                    "emails_sent": org_emails,
                }
            )

    logger.info(
        f"Series end reminders complete: {total_reminders} in-app, "
        f"{total_emails} emails across {len(organizations)} orgs"
    )
    return {
        "task": "series_end_reminders",
        "total_in_app_reminders": total_reminders,
        "total_emails_sent": total_emails,
        "organizations": results,
    }


# What a new occurrence of a rolling series copies from the latest one.
# Not attachments: their metadata points at files owned by that occurrence.
# (Sharing would not lose a file — delete_event_attachment removes a stored
# file only once no event in the organization still names it, and
# EventService.duplicate_event does copy attachments; see
# test_event_duplicate_attachment_ownership.py.) Not the recurrence settings,
# which stay on the series parent, nor anything an occurrence's own lifecycle
# writes.
ROLLING_OCCURRENCE_FIELDS = (
    "title",
    "description",
    "event_type",
    "custom_category",
    "location_id",
    "location",
    "location_details",
    "requires_rsvp",
    "max_attendees",
    "is_mandatory",
    "mandatory_membership_types",
    "allow_guests",
    "ask_dietary_restrictions",
    "attendee_visibility",
    "send_reminders",
    "reminder_schedule",
    "reminder_target",
    "check_in_window_type",
    "check_in_minutes_before",
    "check_in_minutes_after",
    "require_checkout",
    "allow_guest_check_in",
    "guest_check_in_creates_prospect",
    "allowed_rsvp_statuses",
    "template_id",
    "is_draft",
    "organizer_id",
    "alternate_organizer_id",
    # How early the series asks its volunteers to arrive, so an occurrence
    # generated later opens its signup sheet at the same arrival time.
    "volunteer_setup_minutes",
    # A restricted series stays restricted on the dates it grows into; its
    # positions follow in run_rolling_recurrence_extend.
    "is_restricted",
    "attendance_mode",
    "virtual_meeting_url",
    "minutes_publish_target",
)


def _as_naive_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


async def run_rolling_recurrence_extend(db: AsyncSession) -> Dict[str, Any]:
    """
    Extend rolling recurring event series to maintain a 12-month horizon.

    For each parent event with rolling_recurrence=True, check the latest
    child occurrence. If the horizon is less than 12 months away, generate
    new occurrences to fill the gap, each a copy of that latest occurrence
    (and, for a Training series, of its training session and attendance
    links).
    """
    from datetime import timezone as dt_timezone

    from dateutil.relativedelta import relativedelta

    from app.models.event import Event, EventType, RecurrencePattern
    from app.services.event_audience_service import EventAudienceService
    from app.services.event_service import (
        EventService,
        rsvp_deadline_at,
        rsvp_deadline_lead,
    )
    from app.services.training_session_service import TrainingSessionService

    # Naive-but-UTC, not naive-local-time: `latest_start`/`latest_end` below
    # come from DateTime(timezone=True) columns, which aiomysql returns
    # naive-but-conceptually-UTC on this stack (verified against two other
    # sites in this file, scheduled_tasks.py ~1018 and ~5052, that convert
    # the same way before comparing). `datetime.now()` returns naive LOCAL
    # server time — comparable without a TypeError, but only correct by
    # accident of the server's TZ being UTC. This keeps the comparison
    # naive (so no aware/naive TypeError) while actually being UTC
    # (CRON2-31-14, flagged-not-fixed by the prior review pending exactly
    # this verification).
    now = datetime.now(dt_timezone.utc).replace(tzinfo=None)
    # relativedelta: on Feb 29, `replace(year + 1)` raised before any series
    # was looked at, and the whole task failed that day.
    twelve_months = now + relativedelta(years=1)

    # Find all rolling parent events (not cancelled). Joined to Organization
    # and filtered the same way every other org-scoped loop in this file is
    # (isnot(False), not == True, so a row whose flag was never populated
    # still counts as active) — this loop is keyed on Event.organization_id
    # rather than a direct `select(Organization)`, the same shape
    # CRON2-31-11 found skipping the filter in three other runners.
    result = await db.execute(
        select(Event)
        .join(Organization, Organization.id == Event.organization_id)
        .where(
            Event.rolling_recurrence.is_(True),
            Event.is_recurring.is_(True),
            Event.recurrence_parent_id.is_(None),
            Event.is_cancelled.is_(False),
            Organization.active.isnot(False),
        )
    )
    parents = list(result.scalars().all())

    total_created = 0
    series_extended = 0
    errors = []
    needs_refresh = False

    service = EventService(db)
    # The series is stepped in the department's wall-clock time (W18-1);
    # resolved once per organization rather than once per series.
    org_zones: Dict[str, Any] = {}

    for parent in parents:
        # Fallback in case even the refresh/id-read below fails; never
        # touches the ORM object, so it is always safe to log.
        parent_id = "?"
        try:
            if needs_refresh:
                # A prior parent's rollback (below) expires every
                # persistent object in the session, including every
                # other pre-fetched parent still left in this list —
                # not just the one that failed. Reading an attribute
                # without refreshing first would trigger an implicit
                # lazy load outside the async greenlet bridge and raise
                # MissingGreenlet (Codex-caught, same shape as
                # run_publish_scheduled_messages' own needs_refresh
                # handling).
                await db.refresh(parent)
            # Captured as a plain string before any further DB operation
            # below: a failed commit/flush later in this block leaves the
            # session needing an explicit rollback, and *any* attribute
            # read on *any* loaded object — not just an expired one —
            # raises PendingRollbackError until that rollback runs
            # (verified against a real connection). Reading parent.id
            # from inside the except block would therefore itself raise,
            # aborting this exception handler before it reaches its own
            # db.rollback() and crashing the whole batch.
            parent_id = getattr(parent, "id", "?")
            # The latest occurrence in this series is the template for the
            # next ones. Not the parent: a "this and all future" edit reaches
            # only the occurrences from the one edited onward, so an edit made
            # anywhere after the first night never reaches the parent, and
            # copying the parent reverted every new occurrence to the old
            # values. The latest occurrence is the one every such edit reached.
            #
            # Every occurrence is read, cancelled ones included, because a
            # cancelled occurrence still holds its date: a job that re-runs
            # nightly must be a no-op for a cancelled future (CLAUDE.md
            # pitfall #36), and creating a live copy beside a cancelled row
            # undoes the officer's cancel.
            series_result = await db.execute(
                select(Event)
                .where(
                    (Event.id == parent.id) | (Event.recurrence_parent_id == parent.id)
                )
                .order_by(Event.start_datetime.desc())
            )
            series_rows = list(series_result.scalars().all())
            latest = next((e for e in series_rows if not e.is_cancelled), None)
            if latest is None:
                continue
            taken_starts = {_as_naive_utc(e.start_datetime) for e in series_rows}

            # Naive UTC, as `now` is above. A column select used to hand
            # these back raw (naive); an ORM row already in the session
            # carries the aware values it was written with.
            latest_start = _as_naive_utc(latest.start_datetime)
            latest_end = _as_naive_utc(latest.end_datetime)
            latest_deadline = (
                None
                if latest.rsvp_deadline is None
                else _as_naive_utc(latest.rsvp_deadline)
            )

            # If the latest occurrence is already 12+ months out, skip
            if latest_start >= twelve_months:
                continue

            # Generate new occurrences from the day after the latest
            # through 12 months from now
            pattern = (
                parent.recurrence_pattern.value if parent.recurrence_pattern else None
            )
            if not pattern:
                continue

            # Calculate next occurrence after the latest one
            org_key = str(parent.organization_id)
            if org_key not in org_zones:
                org_zones[org_key] = await resolve_scheduling_timezone(db, org_key)
            # The series' own day of the month, from its first occurrence in
            # the department's zone. Stepping from the latest occurrence alone
            # carried a short month's clamp forward for good (Jan 31, Feb 28,
            # then the 28th every month after).
            parent_local = (
                _as_naive_utc(parent.start_datetime)
                .replace(tzinfo=dt_timezone.utc)
                .astimezone(org_zones[org_key])
            )
            new_occurrences = service._generate_recurrence_dates(
                timezone_=org_zones[org_key],
                anchor_day=parent_local.day,
                # Stepped from an occurrence the series already has. One moved
                # a day early by an edit would otherwise be answered with that
                # same month's date again.
                align_start=False,
                start_datetime=latest_start,
                end_datetime=latest_end,
                pattern=pattern,
                recurrence_end_date=twelve_months,
                custom_days=parent.recurrence_custom_days,
                weekday=parent.recurrence_weekday,
                week_ordinal=parent.recurrence_week_ordinal,
                month=parent.recurrence_month,
                exceptions=parent.recurrence_exceptions,
            )

            # Only dates after the latest live occurrence, and none the series
            # already holds — a cancelled occurrence included.
            new_occurrences = [
                (s, e)
                for s, e in new_occurrences
                if s > latest_start and s not in taken_starts
            ]

            if not new_occurrences:
                continue

            child_fields = {}
            for field in ROLLING_OCCURRENCE_FIELDS:
                val = getattr(latest, field, None)
                if val is not None:
                    child_fields[field] = copy.deepcopy(val)

            custom_fields = copy.deepcopy(latest.custom_fields)
            if custom_fields:
                for lifecycle_key in EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS:
                    custom_fields.pop(lifecycle_key, None)
                child_fields["custom_fields"] = custom_fields

            # Each new occurrence keeps the RSVP deadline lead of the latest
            # one rather than having none at all.
            tz = org_zones[org_key]
            deadline_lead = (
                None
                if latest_deadline is None
                else rsvp_deadline_lead(
                    latest_deadline,
                    to_local(latest_start, tz).replace(tzinfo=None),
                    tz,
                )
            )

            # A Training series carries its training session and the
            # session's attendance links on to each new occurrence; without
            # them a new drill would credit no course and count toward no
            # attendance requirement.
            training = None
            source_session = None
            link_ids: List[str] = []
            if getattr(latest, "event_type", None) == EventType.TRAINING:
                training = TrainingSessionService(db)
                source_session, link_ids = await training.source_for_cloning(latest)

            children = []
            for start, end in new_occurrences:
                child = Event(
                    organization_id=parent.organization_id,
                    created_by=parent.created_by,
                    is_recurring=True,
                    recurrence_parent_id=parent.id,
                    recurrence_pattern=RecurrencePattern(pattern),
                    start_datetime=start,
                    end_datetime=end,
                    rsvp_deadline=(
                        None
                        if deadline_lead is None
                        else rsvp_deadline_at(start, deadline_lead, tz)
                    ),
                    **child_fields,
                )
                db.add(child)
                children.append(child)

            # The latest occurrence's positions, not its named members: a
            # member added or removed by name belongs to that one date.
            if getattr(latest, "is_restricted", False):
                await db.flush()
                await EventAudienceService(db).copy_positions(
                    latest.id, children, parent.organization_id
                )

            # Idempotent across runs: only occurrences after the latest are
            # generated, these sessions commit with their events below, and
            # training_sessions.event_id is unique.
            if training is not None and source_session is not None:
                await training.clone_sessions_for_events(
                    source_session,
                    link_ids,
                    latest.title,
                    children,
                    parent.created_by,
                )

            # Update the parent's recurrence_end_date to the new horizon
            parent.recurrence_end_date = twelve_months

            # Commit per parent rather than deferring to a single trailing
            # commit — the same deferred-tail-commit shape CRON2-31-1 found
            # to be the "worst" case in run_shift_auto_checkout: a later
            # parent's failure would otherwise discard every earlier
            # parent's already-built occurrences and recurrence_end_date
            # update on the next rollback.
            await db.commit()

            # Counted only after the commit actually succeeds (Codex-caught):
            # incrementing before commit() double-counted a parent whose
            # flush then failed — the except below rolls back the insert and
            # the recurrence_end_date update, but nothing restored these
            # totals, so the task reported occurrences that were never
            # persisted alongside a logged error for the same parent.
            total_created += len(new_occurrences)
            series_extended += 1

        except Exception as e:
            logger.error(f"Failed to extend rolling series {parent_id}: {e}")
            errors.append({"event_id": parent_id, "error": str(e)})
            # Without this, a failed flush leaves the session in a failed
            # transaction state and every later parent's own `select()` call
            # raises PendingRollbackError.
            try:
                await db.rollback()
                needs_refresh = True
            except Exception:
                pass

    logger.info(
        f"Rolling recurrence extend: {series_extended} series extended, "
        f"{total_created} new occurrences created"
    )

    return {
        "task": "rolling_recurrence_extend",
        "series_extended": series_extended,
        "total_created": total_created,
        "errors": errors,
    }


async def run_shift_auto_checkout(db: AsyncSession) -> Dict[str, Any]:
    """
    Two-phase end-of-shift checkout automation:
    1. When a shift ends, send a checkout reminder to members still
       checked in (but not yet checked out).
    2. 30 minutes after shift end, auto-checkout any members who
       still haven't checked out manually.

    Tracks state via the shift's activities JSON to avoid duplicate
    reminders.  Runs every 15 minutes.
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone

    from app.core.utils import generate_uuid
    from app.models.notification import NotificationChannel, NotificationLog
    from app.models.training import Shift, ShiftAttendance
    from app.services.outreach_sheet_credit import sync_sheet_attendance

    now = datetime.now(dt_timezone.utc)
    lookback = now - timedelta(hours=2)
    grace_cutoff = now - timedelta(minutes=30)

    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_reminders = 0
    total_auto_checkouts = 0
    results = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_reminders = 0
        org_checkouts = 0
        closed_outreach_sheets: list[str] = []

        try:
            await _refresh_if_expired(db, org)
            shifts_result = await db.execute(
                select(Shift)
                .where(Shift.organization_id == str(org.id))
                .where(Shift.end_time.isnot(None))
                .where(Shift.end_time <= now)
                .where(Shift.end_time >= lookback)
            )
            shifts = list(shifts_result.scalars().all())

            # Batch-load the open (checked-in, not checked-out) attendance for
            # every shift at once instead of querying per shift.
            shift_ids = [str(s.id) for s in shifts]
            open_att_map: dict[str, list[ShiftAttendance]] = {}
            if shift_ids:
                att_res = await db.execute(
                    # Locked and re-read: a member may be tapping Check out as
                    # this runs, and their time is the one to keep.
                    select(ShiftAttendance)
                    .where(
                        ShiftAttendance.shift_id.in_(shift_ids),
                        ShiftAttendance.checked_in_at.isnot(None),
                        ShiftAttendance.checked_out_at.is_(None),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
                for att in att_res.scalars().all():
                    open_att_map.setdefault(str(att.shift_id), []).append(att)

            for shift in shifts:
                activities = shift.activities or {}

                # Members still checked in (no checkout time)
                open_attendances = open_att_map.get(str(shift.id), [])

                if not open_attendances:
                    continue

                # Phase 1: Send checkout reminder at shift end
                if not activities.get("checkout_reminder_sent"):
                    wording = await shift_wording(db, shift)
                    for att in open_attendances:
                        try:
                            shift_date_str = (
                                shift.shift_date.strftime("%b %d")
                                if shift.shift_date
                                else "today"
                            )
                            notif = NotificationLog(
                                id=generate_uuid(),
                                organization_id=str(org.id),
                                recipient_id=str(att.user_id),
                                channel=NotificationChannel.IN_APP,
                                category="shift_checkout_reminder",
                                subject=(f"Reminder: Check out of your {wording.noun}"),
                                message=(
                                    f"{wording.yours_on(shift_date_str)} has "
                                    f"ended. Please check out to record "
                                    f"your hours accurately."
                                ),
                                action_url=(f"/scheduling?shift={shift.id}"),
                                notification_metadata={
                                    "shift_id": str(shift.id),
                                },
                                delivered=True,
                            )
                            db.add(notif)
                            org_reminders += 1
                        except Exception as e:
                            logger.error(
                                "Failed to send checkout reminder "
                                "for user {} shift {}: {}",
                                att.user_id,
                                shift.id,
                                e,
                            )

                    shift.activities = {
                        **activities,
                        "checkout_reminder_sent": True,
                    }

                # Phase 2: Auto-checkout after 30-min grace period
                if (
                    shift.end_time
                    and shift.end_time <= grace_cutoff
                    and not activities.get("auto_checkout_completed")
                ):
                    for att in open_attendances:
                        try:
                            att.checked_out_at = shift.end_time
                            checked_in = att.checked_in_at
                            if checked_in and shift.end_time:
                                delta = (shift.end_time - checked_in).total_seconds()
                                att.duration_minutes = max(int(delta / 60.0), 0)
                            org_checkouts += 1
                        except Exception as e:
                            logger.error(
                                "Failed to auto-checkout user {} " "shift {}: {}",
                                att.user_id,
                                shift.id,
                                e,
                            )

                    shift.activities = {
                        **(shift.activities or {}),
                        "auto_checkout_completed": True,
                    }
                    if shift.is_outreach:
                        closed_outreach_sheets.append(str(shift.id))

            # Commit this org's checkouts/reminders before the next org. The
            # deferred single commit meant the rollback below discarded EVERY
            # earlier org's work when a later org threw (and re-sent their
            # reminders next run) — the CRON-1 rollback turned into cross-org
            # data loss.
            await db.commit()

            # An outreach sheet's hours are credited through its event, and the
            # check-out just written is what completes them. After the commit,
            # and per sheet, so a failure costs one sheet's credit until the
            # next compare-and-correct and never the checkouts above. Safe to
            # repeat: the mirror settles the same rows on a second run.
            for sheet_id in closed_outreach_sheets:
                try:
                    await sync_sheet_attendance(db, sheet_id, org_id)
                    await db.commit()
                except Exception as e:
                    await db.rollback()
                    logger.warning(
                        "Could not credit outreach attendance for shift {}: {}",
                        sheet_id,
                        e,
                    )

        except Exception as e:
            logger.error(
                "shift_auto_checkout error for org {}: {}",
                org_id,
                e,
            )
            await persist_task_error_log(org_id, "Shift auto-checkout", e)
            # Orgs share one session: without this rollback a failed flush
            # leaves the session unusable and every *later* org in this run
            # fails too. Mirrors _for_each_org.
            try:
                await db.rollback()
            except Exception:
                pass

        if org_reminders > 0 or org_checkouts > 0:
            results.append(
                {
                    "org_id": org_id,
                    "reminders": org_reminders,
                    "auto_checkouts": org_checkouts,
                }
            )
        total_reminders += org_reminders
        total_auto_checkouts += org_checkouts

    # Each org already committed its own work above.
    logger.info(
        "Shift auto-checkout: {} reminders, {} auto-checkouts " "across {} orgs",
        total_reminders,
        total_auto_checkouts,
        len(results),
    )

    return {
        "task": "shift_auto_checkout",
        "total_reminders": total_reminders,
        "total_auto_checkouts": total_auto_checkouts,
        "organizations": results,
    }


async def run_external_training_auto_sync(db: AsyncSession) -> dict:
    """Sync training records from external providers that are due.

    Checks all providers with auto_sync_enabled=True and a next_sync_at
    that has passed (or is null), then triggers an incremental sync for
    each one.  Called every 30 minutes by the scheduler.
    """
    from datetime import timezone as dt_timezone

    from app.models.training import ExternalTrainingProvider
    from app.services.external_training_service import ExternalTrainingSyncService

    now = datetime.now(dt_timezone.utc)
    result = await db.execute(
        select(ExternalTrainingProvider)
        .join(
            Organization,
            Organization.id == ExternalTrainingProvider.organization_id,
        )
        .where(
            ExternalTrainingProvider.auto_sync_enabled.is_(True),
            ExternalTrainingProvider.active.is_(True),
            ExternalTrainingProvider.connection_verified.is_(True),
            or_(
                ExternalTrainingProvider.next_sync_at.is_(None),
                ExternalTrainingProvider.next_sync_at <= now,
            ),
            # Same rationale as every Organization-iterating query in this
            # file (CRON-2); this loop is keyed on ExternalTrainingProvider,
            # so it fell outside the original fix (CRON2-31-13).
            Organization.active.isnot(False),
        )
    )
    providers = result.scalars().all()

    synced = 0
    failed = 0
    needs_refresh = False
    for provider in providers:
        if needs_refresh:
            # A prior provider's rollback (below) expires every
            # persistent object in the session, including every other
            # pre-fetched provider still left in this list — not just
            # the one that failed. Reading an attribute without
            # refreshing first would trigger an implicit lazy load
            # outside the async greenlet bridge and raise MissingGreenlet
            # (Codex-caught; same shape as run_publish_scheduled_messages'
            # and run_rolling_recurrence_extend's needs_refresh handling).
            await db.refresh(provider)
        # Captured as plain strings before sync_training_records runs: if
        # it fails on a DB-level error, the session needs an explicit
        # rollback and *any* attribute read on *any* loaded object — not
        # just an expired one — raises PendingRollbackError until that
        # rollback runs (verified against a real connection). Reading
        # provider.name/provider.id in the except block below would
        # therefore itself raise, aborting this exception handler before
        # it reaches its own db.rollback() and crashing the whole batch.
        provider_id = getattr(provider, "id", "?")
        provider_name = getattr(provider, "name", "?")
        sync_service = ExternalTrainingSyncService(db)
        try:
            await sync_service.run_scheduled_sync(provider)
            synced += 1
        except Exception:
            logger.opt(exception=True).warning(
                "Auto-sync failed for provider {} ({})",
                provider_name,
                provider_id,
            )
            failed += 1
            # sync_training_records commits its own outcome internally
            # (success or a caught, logged FAILED sync_log) — an exception
            # here means something failed *before* that internal try/except
            # even started (its own sync_log insert + flush), which leaves
            # the session in a failed transaction state. Providers share
            # this session, so without a rollback every later provider's
            # own sync_log insert raises PendingRollbackError too (same
            # class as CRON-1/CRON2-31-13, missed here since this loop is
            # keyed on ExternalTrainingProvider, not a direct org select).
            try:
                await db.rollback()
                needs_refresh = True
            except Exception:
                pass
        finally:
            await sync_service.close()

    return {
        "task": "external_training_auto_sync",
        "providers_checked": len(providers),
        "synced": synced,
        "failed": failed,
    }


async def run_directory_account_departure_check(db: AsyncSession) -> Dict[str, Any]:
    """Re-suspend departed members' directory accounts found active again.

    Runs before the attention digest so the same morning's email names them.
    """
    from app.services.directory_account_service import DirectoryAccountService

    async def _process(db_session: AsyncSession, org: Organization) -> int:
        found = await DirectoryAccountService(db_session).check_departed_suspensions(
            str(org.id)
        )
        return len(found)

    return await _for_each_org(db, "directory_account_departure_check", _process)


async def run_google_workspace_attention_digest(db: AsyncSession) -> Dict[str, Any]:
    """Email administrators the Google Workspace accounts waiting over a day."""
    from app.services.google_workspace_attention_digest import (
        send_google_workspace_attention_digest,
    )

    async def _process(db_session: AsyncSession, org: Organization) -> int:
        return await send_google_workspace_attention_digest(db_session, org)

    return await _for_each_org(db, "google_workspace_attention_digest", _process)


async def run_outside_database_conflicts(db: AsyncSession) -> Dict[str, Any]:
    """Email the IT Manager what differs from the other application's records."""
    from app.services.outside_conflict_email import send_outside_conflict_email

    return await _for_each_org(
        db, "outside_database_conflicts", send_outside_conflict_email
    )


async def run_google_workspace_suspension_sync(db: AsyncSession) -> Dict[str, Any]:
    """Backstop for the departure hook's after-commit sync (see
    app/models/directory_account_departure.py). Each row is org-scoped and
    locked while it is reconciled, so a run that overlaps the after-commit
    task finds it settled and does nothing. The task keeps its Google-era
    name: it is the identifier schedules and run history already use."""
    from app.services.directory_account_service import DirectoryAccountService

    service = DirectoryAccountService(db)
    attempted = await service.sync_pending_suspensions()
    groups = await service.retry_group_removals()
    renames = await service.sync_pending_names()
    return {
        "task": "google_workspace_suspension_sync",
        "attempted": attempted,
        "group_removals_attempted": groups,
        "renames_attempted": renames,
    }


async def run_mark_overdue_dues(db: AsyncSession) -> Dict[str, Any]:
    """Mark fully-unpaid dues past their due date as OVERDUE.

    Reads already report a past-due PENDING record as overdue (see
    ``effective_dues_status``); this persists that status so the stored column
    catches up. Recalculating a record from its payment ledger is the only
    other writer of OVERDUE. Runs daily. Only PENDING (fully unpaid) records are
    moved — a partially paid record keeps its PARTIAL status so the payment
    information is not lost, and its balance still shows in the amount-based
    outstanding total.
    """
    from sqlalchemy import update as sa_update

    from app.models.finance import DuesStatus, MemberDues
    from app.services.dues_terms import dues_cutoff
    from app.services.finance_service import dues_past_due_unpaid_clause

    count = 0
    # One update per department: when a due day ends depends on its timezone.
    org_ids = (await db.execute(select(Organization.id))).scalars().all()
    for org_id in org_ids:
        # The same predicate the dues list and summary report through, so what
        # this persists is exactly what those screens already showed.
        result = await db.execute(
            sa_update(MemberDues)
            .where(
                MemberDues.organization_id == org_id,
                dues_past_due_unpaid_clause(await dues_cutoff(db, org_id)),
            )
            .values(status=DuesStatus.OVERDUE)
        )
        count += rows_affected(result) or 0
    await db.commit()
    if count:
        logger.info("Marked {} dues record(s) overdue", count)
    return {"task": "mark_overdue_dues", "marked_overdue": count}


async def run_dues_late_fees(db: AsyncSession) -> Dict[str, Any]:
    """Charge each overdue dues record its schedule's late fee, once. Daily.

    Owner decision 2026-11-01; the rule, and why a second run is a no-op, are
    in ``app/services/dues_terms.py``.
    """
    from app.services.dues_terms import apply_late_fees

    charged = await apply_late_fees(db)
    return {"task": "dues_late_fees", "charged": charged}


async def run_dues_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Email members whose dues are coming due or overdue. Daily.

    Owner decision 2026-11-01; see ``app/services/dues_reminders.py``.
    """
    from app.services.dues_reminders import send_dues_reminders

    async def process(db_session: AsyncSession, org: Organization) -> int:
        return await send_dues_reminders(db_session, org)

    return await _for_each_org(db, "dues_reminders", process)


async def run_mark_overdue_maintenance(db: AsyncSession) -> Dict[str, Any]:
    """Flag incomplete maintenance records past their due date as overdue.

    is_overdue is stamped when an apparatus/facility maintenance record is
    created or updated but is never recomputed as time passes, so a record
    entered with a future due date stays is_overdue=False after the date passes
    — understating the overdue count on the apparatus and facility dashboards
    and in is_overdue-filtered lists. Runs daily, flipping only False -> True
    (completion and rescheduling already recompute the flag on their own paths).
    """
    from sqlalchemy import update as sa_update

    from app.models.apparatus import ApparatusMaintenance
    from app.models.facilities import FacilityMaintenance

    total = 0
    # Per department: work due today is not overdue until that department's
    # day is over, and this runs at one UTC hour for every timezone.
    for org_id, today in (await _org_todays(db)).items():
        for model in (ApparatusMaintenance, FacilityMaintenance):
            result = await db.execute(
                sa_update(model)
                .where(
                    model.organization_id == org_id,
                    model.is_completed.is_(False),
                    model.due_date.isnot(None),
                    model.due_date < today,
                    model.is_overdue.is_(False),
                )
                .values(is_overdue=True)
            )
            total += rows_affected(result) or 0
    await db.commit()
    if total:
        logger.info("Marked {} maintenance record(s) overdue", total)
    return {"task": "mark_overdue_maintenance", "marked_overdue": total}


async def run_event_request_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Send the pre-event reminders the request pipeline's settings promise.

    ``request_pipeline.email_triggers.days_before_event`` — enabled with
    ``[7, 1]`` out of the box — and the ``trigger``/``trigger_days_before``
    columns on the pipeline's own email templates both shipped with a settings
    screen, a create form, and no code that read them (CLAUDE.md pitfall #19).
    A coordinator could configure "email the requester a week out", see it
    listed, and nothing was ever sent.

    Each (request, day-offset) pair is sent at most once, recorded as a
    ``reminder_sent:{days}`` activity row on the request. The activity log is
    the ledger rather than a side table because a coordinator asking "did the
    requester get their reminder?" is already looking at it.
    """
    from datetime import timedelta
    from datetime import timezone as dt_timezone

    from app.models.event_request import (
        EventRequest,
        EventRequestActivity,
        EventRequestEmailTemplate,
        EventRequestStatus,
    )
    from app.services.event_request_service import (
        get_pipeline_settings,
        send_request_notification,
    )

    now = datetime.now(dt_timezone.utc)
    orgs = await db.execute(
        select(Organization).where(Organization.active.isnot(False))
    )
    organizations = list(orgs.scalars().all())

    total_sent = 0
    results = []

    # Ids captured while the rows are loaded; see _refresh_if_expired.
    targets = [(org, str(org.id)) for org in organizations]
    for org, org_id in targets:
        org_sent = 0
        try:
            await _refresh_if_expired(db, org)
            pipeline = get_pipeline_settings(org)
            trigger = (pipeline.get("email_triggers", {}) or {}).get(
                "days_before_event", {}
            )
            if not trigger.get("enabled", False):
                continue

            # A day list somebody typed by hand can hold anything; a bad entry
            # must cost that entry, not the organization's whole reminder run.
            offsets = set()
            for raw in trigger.get("days", []) or []:
                try:
                    day = int(raw)
                except (TypeError, ValueError):
                    continue
                if 0 < day <= 365:
                    offsets.add(day)

            templates = list(
                (
                    await db.execute(
                        select(EventRequestEmailTemplate).where(
                            EventRequestEmailTemplate.organization_id == str(org.id),
                            EventRequestEmailTemplate.trigger == "days_before_event",
                            EventRequestEmailTemplate.is_active.is_(True),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for template in templates:
                if template.trigger_days_before:
                    offsets.add(int(template.trigger_days_before))

            if not offsets:
                continue

            horizon = now + timedelta(days=max(offsets))
            requests = list(
                (
                    await db.execute(
                        select(EventRequest).where(
                            EventRequest.organization_id == str(org.id),
                            EventRequest.status == EventRequestStatus.SCHEDULED,
                            EventRequest.event_date.isnot(None),
                            EventRequest.event_date > now,
                            EventRequest.event_date <= horizon,
                        )
                    )
                )
                .scalars()
                .all()
            )

            for listed_request in requests:
                # FOR UPDATE: the ledger check below is an ordinary read, and
                # the marker is only written after the send. The in-process
                # runner and a manual /scheduled/run-task call can overlap, and
                # both would see no marker and email the same requester.
                # Serializing on the request row makes check-send-record atomic
                # per request; a second runner blocks here and then sees the
                # marker the first one wrote.
                event_request = await db.scalar(
                    select(EventRequest)
                    .where(EventRequest.id == listed_request.id)
                    .with_for_update()
                )
                if event_request is None:
                    continue
                event_date = event_request.event_date
                # Re-read under the lock: the date may have been cleared since
                # the candidate query, and an undated request has nothing to
                # count down to.
                if event_date is None:
                    continue
                if event_date.tzinfo is None:
                    event_date = event_date.replace(tzinfo=dt_timezone.utc)

                already = set(
                    (
                        await db.execute(
                            select(EventRequestActivity.action).where(
                                EventRequestActivity.request_id == event_request.id,
                                EventRequestActivity.action.like(
                                    "reminder_sent:%", escape=LIKE_ESCAPE_CHAR
                                ),
                            )
                        )
                    )
                    .scalars()
                    .all()
                )

                # Largest first: a run that has been down for a week must send
                # the 7-day notice's content once, not fire 7, 3 and 1 in the
                # same minute. Once one reminder goes out for a request the
                # closer offsets are marked as covered and stay silent.
                for days in sorted(offsets, reverse=True):
                    action = f"reminder_sent:{days}"
                    if action in already:
                        continue
                    if event_date - timedelta(days=days) > now:
                        continue

                    message = (
                        f"This is a reminder that your event is coming up in "
                        f"{days} {'day' if days == 1 else 'days'}."
                    )
                    # A template attached to this offset is sent as itself —
                    # its own subject and HTML body — rather than having its
                    # plain-text alternative poured into the generic status
                    # email, which discarded everything the department wrote.
                    matched_template = None
                    for template in templates:
                        if int(template.trigger_days_before or 0) == days:
                            matched_template = template
                            break

                    delivered = await send_request_notification(
                        db,
                        event_request,
                        "days_before_event",
                        org,
                        extra_context={"message": message},
                        template=matched_template,
                    )
                    if not delivered:
                        # The ledger is what stops a reminder being sent twice,
                        # so writing it for a send that raised would retire the
                        # reminder permanently on one transient SMTP failure.
                        # Leave the offset unclaimed and let the next run retry.
                        logger.warning(
                            "Event request {} {}-day reminder not delivered; "
                            "leaving it unledgered to retry",
                            event_request.id,
                            days,
                        )
                        break

                    db.add(
                        EventRequestActivity(
                            request_id=event_request.id,
                            action=action,
                            notes=f"Sent {days}-day reminder to the requester",
                            details={"days_before": days},
                        )
                    )
                    already.add(action)
                    org_sent += 1
                    # Only offsets that are ALSO already due are covered by
                    # this send. Suppressing every closer offset unconditionally
                    # is what a catch-up run needs — a task down for a week must
                    # not fire 7, 3 and 1 in the same afternoon — but on a
                    # healthy run at seven days the one-day reminder is not due
                    # for another six, and retiring it here means the department
                    # configured a reminder that could never be sent.
                    for closer in (d for d in offsets if d < days):
                        closer_action = f"reminder_sent:{closer}"
                        if closer_action in already:
                            continue
                        if event_date - timedelta(days=closer) > now:
                            continue
                        db.add(
                            EventRequestActivity(
                                request_id=event_request.id,
                                action=closer_action,
                                notes=(
                                    f"Superseded by the {days}-day reminder "
                                    f"sent in the same run"
                                ),
                                details={"days_before": closer, "superseded": True},
                            )
                        )
                        already.add(closer_action)
                    break

            # Commit per org so a later org's failure cannot discard this
            # one's ledger rows and re-send the same reminders next tick.
            await db.commit()
            total_sent += org_sent
            if org_sent:
                results.append({"organization": str(org.id), "reminders": org_sent})
        except Exception as e:
            logger.warning("Event request reminders failed for org {}: {}", org_id, e)
            await persist_task_error_log(org_id, "Event request reminders", e)
            try:
                await db.rollback()
            except Exception:
                pass

    return {
        "task": "event_request_reminders",
        "reminders_sent": total_sent,
        "organizations": results,
    }


async def run_officer_directory_sync(db: AsyncSession) -> Dict[str, Any]:
    """Refresh each organization's cached office directory.

    Template rendering is synchronous, so the {{president_name}} style
    signature variables are read from a flat snapshot on the organization row
    rather than resolved per send. That snapshot is rebuilt whenever an office
    is saved or the Officers screen is opened — but not when the *member*
    behind an office changes their name or email, or leaves the department.
    This nightly pass closes that gap so a department's signatures cannot
    drift stale between admin visits.
    """
    from app.services.officer_service import OfficerService

    # isnot(False), not a bare truthy filter — a row whose flag was never
    # populated (NULL) must still count as active, matching every other
    # org-active filter in this file (CRON2-31-10).
    org_result = await db.execute(
        select(Organization.id).where(Organization.active.isnot(False))
    )
    org_ids = [str(row) for row in org_result.scalars().all()]

    service = OfficerService(db)
    synced = 0
    for org_id in org_ids:
        try:
            await service.sync_directory(org_id)
            # Commit per org so a later org's failure can't discard this one's
            # work — and its rollback below can't poison the shared session for
            # the orgs still to come (the CRON-1 class).
            await db.commit()
            synced += 1
        except Exception as e:
            logger.warning("Officer directory sync failed for org {}: {}", org_id, e)
            await persist_task_error_log(str(org_id), "Officer directory sync", e)
            try:
                await db.rollback()
            except Exception:
                pass
    return {"task": "officer_directory_sync", "organizations": synced}


async def run_evaluation_due_notices(db: AsyncSession) -> Dict[str, Any]:
    """Send performance-evaluation deadline reminders and overdue notices.

    Email only (CLAUDE.md pitfall #18). The rules, and the per-step stamps
    that make a second run send nothing, are in
    EvaluationNoticeService.send_due_notices, which commits or rolls back each
    step on its own.
    """
    from app.services.evaluation_notice_service import EvaluationNoticeService

    counts = await EvaluationNoticeService(db).send_due_notices()
    return {"task": "evaluation_due_notices", **counts}


async def run_budget_request_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind line owners before a draft year's budget request deadline.

    Email only (CLAUDE.md pitfall #18). The per-department work, the
    sent-log that makes a second run the same day send nothing, and the
    choice of which reminder is due are in
    ``finance_budget_request_notifications.send_deadline_reminders``.
    """
    from app.services.finance_budget_request_notifications import (
        send_deadline_reminders,
    )

    return await _for_each_org(db, "budget_request_reminders", send_deadline_reminders)


async def run_fiscal_year_due_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Email the Treasurers when a fiscal year's start or close is due.

    Email only (CLAUDE.md pitfall #18). Nothing is started or closed: each
    is an officer's decision. The sent-log that makes a second run send
    nothing is in ``finance_year_due_notifications.send_year_due_reminders``.
    """
    from app.services.finance_year_due_notifications import send_year_due_reminders

    return await _for_each_org(db, "fiscal_year_due_reminders", send_year_due_reminders)


async def run_grant_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Remind about grant compliance tasks and pledges coming due, and tell
    fundraising managers of donor names waiting for review.

    Email only (CLAUDE.md pitfall #18). Who is told, which reminder is due,
    and the sent-log that makes a second run the same day send nothing are
    in ``grant_reminder_notifications.send_grant_reminders``.
    """
    from app.services.grant_reminder_notifications import send_grant_reminders

    return await _for_each_org(db, "grant_reminders", send_grant_reminders)


async def run_reimbursement_request_deadlines(db: AsyncSession) -> Dict[str, Any]:
    """Lapse reimbursement requests past their completion deadline and remind
    members before it.

    Email only (CLAUDE.md pitfall #18). Why a second run changes nothing is
    in ``reimbursement_request_expiry.run_for_org``.
    """
    from app.services.reimbursement_request_expiry import run_for_org

    return await _for_each_org(db, "reimbursement_request_deadlines", run_for_org)


async def run_reimbursement_commitment_departures(db: AsyncSession) -> Dict[str, Any]:
    """Record members who left during a reimbursement service commitment.

    Email only (CLAUDE.md pitfall #18). Why a second run changes nothing is
    in ``reimbursement_request_repayment.run_for_org``.
    """
    from app.services.reimbursement_request_repayment import run_for_org

    return await _for_each_org(db, "reimbursement_commitment_departures", run_for_org)


async def run_advance_statements(db: AsyncSession) -> Dict[str, Any]:
    """Email quarterly statements for cash advances on the periodic method.

    Email only (CLAUDE.md pitfall #18). Which statement is due and the
    unique row that makes a second run send nothing are in
    ``cash_advance_statements.send_advance_statements``.
    """
    from app.services.cash_advance_statements import send_advance_statements

    return await _for_each_org(db, "advance_statements", send_advance_statements)


async def run_prospect_attendance_advance(db: AsyncSession) -> Dict[str, Any]:
    """Advance applicants whose meeting attendance has settled without a finalize.

    A prospective-member meeting stage advances on attendance the department
    has settled, and finalizing is what settles it. Finalizing is also a human
    act that routinely never happens: it runs from End Event, from recording an
    actual end time, or from the Finalize Attendance endpoint, and the nightly
    post_event_validation task only *prompts* the organizer to do one of those.
    An event nobody closes out is ordinary, so without this pass an applicant
    who attended it would sit on that stage forever, with no way past it but
    un-ticking Required and skipping.

    ``attendance_is_settled`` therefore also takes an event far enough past its
    end as settled, and this is what re-asks the question once that window has
    elapsed — the finalize hook only ever fires at the moment somebody
    finalizes, so nothing else would notice the day an unfinalized event aged
    into being good enough.

    Driven from the applicants rather than from the events, deliberately. The
    set of active applicants parked on a meeting stage is small and bounded,
    while "events that ended more than N days ago" grows without limit and
    needs a lookback window whose far edge silently drops anything older —
    which is exactly the applicant this exists to rescue. It also re-attempts
    anyone a failed finalize hook missed, at no extra cost.
    """
    from app.models.membership_pipeline import (
        MembershipPipelineStep,
        PipelineStepType,
        ProspectiveMember,
        ProspectStatus,
    )
    from app.services.membership_pipeline_service import (
        MembershipPipelineService,
        effective_step_type,
    )

    # isnot(False), not a bare truthy filter — a row whose flag was never
    # populated (NULL) must still count as active, matching every other
    # org-active filter in this file (CRON2-31-10).
    org_result = await db.execute(
        select(Organization.id).where(Organization.active.isnot(False))
    )
    org_ids = [str(row) for row in org_result.scalars().all()]

    advanced = 0
    considered = 0
    rolled_forward = 0
    for org_id in org_ids:
        try:
            # ACTION is in the filter because a pre-typed stage stores a
            # meeting as action + schedule_meeting; effective_step_type below
            # is what resolves those, and leaving them out would quietly
            # exempt every legacy stage from this pass.
            candidates = await db.execute(
                select(ProspectiveMember.id, MembershipPipelineStep)
                .join(
                    MembershipPipelineStep,
                    MembershipPipelineStep.id == ProspectiveMember.current_step_id,
                )
                .where(
                    ProspectiveMember.organization_id == org_id,
                    ProspectiveMember.status == ProspectStatus.ACTIVE,
                    MembershipPipelineStep.step_type.in_(
                        [PipelineStepType.MEETING, PipelineStepType.ACTION]
                    ),
                )
            )

            service = MembershipPipelineService(db)
            for prospect_id, step in candidates.all():
                if effective_step_type(step) != PipelineStepType.MEETING:
                    continue
                # Every applicant parked on a meeting stage, auto-advancing or
                # not: one who missed their meeting gets the miss recorded and
                # is linked to the next. Anyone checked in at a linked event
                # is left alone here; the advance below is what moves them.
                if await service.roll_forward_missed_meeting(str(prospect_id), org_id):
                    rolled_forward += 1
                if not (step.config or {}).get("auto_advance"):
                    continue
                considered += 1
                # No config_matches: there is no triggering event here, so the
                # stage gate is the only thing that decides, reading the
                # applicant's whole attendance and applying the settled rule.
                if await service.try_auto_advance_current_step(
                    prospect_id=str(prospect_id),
                    organization_id=org_id,
                    step_type=PipelineStepType.MEETING,
                    trigger="attendance settled",
                ):
                    advanced += 1

            # Commit per org so a later org's failure can't discard this one's
            # work — and its rollback below can't poison the shared session for
            # the orgs still to come (the CRON-1 class).
            await db.commit()
        except Exception as e:
            logger.warning(
                "Prospect attendance advance failed for org {}: {}", org_id, e
            )
            await persist_task_error_log(str(org_id), "Prospect attendance advance", e)
            try:
                await db.rollback()
            except Exception:
                pass

    return {
        "task": "prospect_attendance_advance",
        "considered": considered,
        "advanced": advanced,
        "rolled_forward": rolled_forward,
    }


async def run_prospect_follow_up_reminders(db: AsyncSession) -> Dict[str, Any]:
    """Send the follow-up form reminders that are due.

    The rules live in FollowUpFormService.send_due_reminders, which commits or
    rolls back each request on its own, so one failure cannot discard the
    reminders already recorded.
    """
    from app.services.follow_up_form_service import FollowUpFormService

    counts = await FollowUpFormService(db).send_due_reminders()
    return {"task": "prospect_follow_up_reminders", **counts}


async def run_admin_hours_auto_close(db: AsyncSession) -> Dict[str, Any]:
    """Auto-close admin-hours sessions that exceeded their category limit.

    AdminHoursService.auto_close_stale_sessions caps a forgotten clock-in to the
    category's max_hours_per_session and flags it for review, but it was only
    reachable via a manual admin endpoint — nothing ran it on a schedule, so a
    member who forgot to clock out accrued unbounded time until an admin
    happened to trigger cleanup. Runs every 30 minutes.
    """
    from app.services.admin_hours_service import AdminHoursService

    service = AdminHoursService(db)
    closed = await service.auto_close_stale_sessions()
    await db.commit()
    if closed:
        logger.info("Admin-hours auto-close: {} stale session(s)", closed)
    return {"task": "admin_hours_auto_close", "closed": closed}


# Days a session row is kept after its refresh token can no longer be used.
# Long enough to answer "where was I signed in last month", short enough that
# an IP address and browser string do not outlive the session by years
# (owner decision AUTH-17, 2026-10-04).
SESSION_RETENTION_DAYS_AFTER_REFRESH_EXPIRY = 30
_SESSION_REAP_BATCH = 1000


async def run_reap_expired_sessions(db: AsyncSession) -> Dict[str, Any]:
    """Delete session rows well past the point anyone could use them.

    A session ends quietly when its tokens lapse, and nothing deleted the
    row: each one kept an IP address and user agent forever, one per sign-in
    per device. A refresh token is issued at a rotation, which also sets
    ``expires_at`` to that moment plus the access-token lifetime, so the
    refresh token is dead by ``expires_at + REFRESH_TOKEN_EXPIRE_DAYS``. Rows
    past that by the retention window go. Batched, because the first run on
    an older installation can find years of rows on a table every request
    reads.
    """
    from sqlalchemy import delete

    from app.core.config import settings
    from app.models.user import Session as UserSession

    cutoff = datetime.now(timezone.utc) - timedelta(
        days=settings.REFRESH_TOKEN_EXPIRE_DAYS
        + SESSION_RETENTION_DAYS_AFTER_REFRESH_EXPIRY
    )
    deleted = 0
    while True:
        ids = (
            (
                await db.execute(
                    select(UserSession.id)
                    .where(UserSession.expires_at < cutoff)
                    .limit(_SESSION_REAP_BATCH)
                )
            )
            .scalars()
            .all()
        )
        if not ids:
            break
        await db.execute(delete(UserSession).where(UserSession.id.in_(ids)))
        await db.commit()
        deleted += len(ids)
        if len(ids) < _SESSION_REAP_BATCH:
            break
    if deleted:
        logger.info("Reaped {} expired session row(s)", deleted)
    return {"task": "reap_expired_sessions", "deleted": deleted}


# Days a public-portal access-log row is kept, successful and refused alike
# (owner decision PUB-8, 2026-10-12). The anomaly detector (one and five
# minutes), the rate-limit backstop (the current hour) and the usage-statistics
# windows (at most 30 days) all look back far less than this, so pruning never
# changes what they report; only the unbounded Access Logs listing and the
# all-time usage figures become "the last 90 days".
PUBLIC_PORTAL_ACCESS_LOG_RETENTION_DAYS = 90
_ACCESS_LOG_PRUNE_BATCH = 1000


async def run_prune_public_portal_access_log(
    db: AsyncSession, batch_size: Optional[int] = None
) -> Dict[str, Any]:
    """Delete public-portal access-log rows past the retention window.

    Every request to the public API is logged, and since PUB-8 every refused
    authentication is too, so without pruning the table grows with failed
    traffic as well as real use and keeps each requester's IP address forever.
    Platform-wide on purpose: rows with no organization (a key that matched
    nothing) age out with the rest. Batched by primary key, because the first
    run on an older installation can find years of rows on a table every
    public request writes to.
    """
    from sqlalchemy import delete

    from app.models.public_portal import PublicPortalAccessLog

    size = batch_size or _ACCESS_LOG_PRUNE_BATCH
    cutoff = datetime.now(timezone.utc) - timedelta(
        days=PUBLIC_PORTAL_ACCESS_LOG_RETENTION_DAYS
    )
    deleted = 0
    while True:
        ids = (
            (
                await db.execute(
                    select(PublicPortalAccessLog.id)
                    .where(PublicPortalAccessLog.timestamp < cutoff)
                    .limit(size)
                )
            )
            .scalars()
            .all()
        )
        if not ids:
            break
        await db.execute(
            delete(PublicPortalAccessLog).where(PublicPortalAccessLog.id.in_(ids))
        )
        await db.commit()
        deleted += len(ids)
        if len(ids) < size:
            break
    if deleted:
        logger.info("Pruned {} public-portal access-log row(s)", deleted)
    return {"task": "prune_public_portal_access_log", "deleted": deleted}


async def run_notify_expired_passwords(db: AsyncSession) -> Dict[str, Any]:
    """Tell each member whose password has expired, once, and start their grace.

    AUTH-15: the API refuses an expired password
    ``HIPAA_PASSWORD_EXPIRY_GRACE_DAYS`` after the member was told, so the
    telling has to reach members who are not signing in. In-app and by email
    (security notices are always sent). ``password_expiry_notified_at`` makes
    it once per expiry: it is cleared when the password changes.

    A member who signs in through an outside provider is not told: their
    password is a backup, its age blocks nothing they do, and the notice says
    it will. If they do use it once expired, that sign-in tells them.
    """
    from app.core.config import settings
    from app.services.oauth_service import sign_in_button_for
    from app.utils.password_expiry import password_change_deadline
    from app.utils.security_notifications import notify_security_event

    max_age_days = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS
    if max_age_days <= 0:
        return {"task": "notify_expired_passwords", "notified": 0}

    now = datetime.now(timezone.utc)
    expired_before = now - timedelta(days=max_age_days)
    # Ids, not instances: a rollback after one member's failure expires every
    # loaded object, and an async session cannot lazy-load them back.
    pairs = (
        await db.execute(
            select(User.id, User.organization_id)
            .join(Organization, Organization.id == User.organization_id)
            .where(
                Organization.active.isnot(False),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
                User.password_hash.is_not(None),
                User.password_changed_at <= expired_before,
                User.password_expiry_notified_at.is_(None),
            )
            .order_by(User.organization_id)
        )
    ).all()

    notified = 0
    for user_id, org_id in pairs:
        try:
            user = await db.get(User, user_id)
            org = await db.get(Organization, org_id)
            if user is None:
                continue
            # Linked is not enough: the department may have gone back to
            # passwords, or the member's address moved off the allowed domains.
            if user.oauth_provider and sign_in_button_for(org, user.email or ""):
                continue
            user.password_expiry_notified_at = now
            deadline = password_change_deadline(user)
            when = (
                f"{deadline:%B} {deadline.day}, {deadline.year}" if deadline else "soon"
            )
            await notify_security_event(
                db,
                user,
                subject="Your password has expired",
                message=(
                    f"Your password is more than {max_age_days} days old. "
                    f"Change it from your account settings by {when} (UTC); "
                    "after that you will not be able to use The Logbook until "
                    "you do."
                ),
                action_url="/account",
                org=org,
            )
            # Committed per member, so a notice that went out is never sent
            # again because a later one failed.
            await db.commit()
            notified += 1
        except Exception as exc:
            await db.rollback()
            logger.error(f"Expired-password notice failed for user {user_id}: {exc}")

    if notified:
        logger.info("Sent {} expired-password notice(s)", notified)
    return {"task": "notify_expired_passwords", "notified": notified}


async def run_expire_ip_exceptions(db: AsyncSession) -> Dict[str, Any]:
    """Mark approved IP exceptions past their valid_until as EXPIRED.

    IPSecurityService.expire_old_exceptions is documented to run on a daily
    cron but had no caller, so expired allowlist/blocklist exceptions kept an
    APPROVED status indefinitely — admin views and any query filtering on
    approval_status without a live valid_until check would still treat them as
    active. Runs daily.
    """
    from app.services.ip_security_service import ip_security_service

    expired = await ip_security_service.expire_old_exceptions(db)
    return {"task": "expire_ip_exceptions", "expired": expired}


async def run_salesforce_auto_sync(db: AsyncSession) -> Dict[str, Any]:
    """Automatically sync Salesforce for organizations that opted in.

    For each connected Salesforce integration whose config sets
    ``auto_sync_enabled``, runs the operations its ``sync_direction`` permits:
    push members/training/events out, and/or pull Contacts back and apply them
    to members. Each org is isolated — one org's failure does not abort the
    others. Runs every 30 minutes.
    """
    from datetime import timezone as dt_timezone

    from app.models.integration import Integration
    from app.services.integration_health import record_integration_run
    from app.services.integration_services.salesforce_sync_service import (
        run_salesforce_sync,
    )

    result = await db.execute(
        select(Integration)
        .join(Organization, Organization.id == Integration.organization_id)
        .where(
            Integration.integration_type == "salesforce",
            Integration.enabled.is_(True),
            Integration.status == "connected",
            # Same rationale as every Organization-iterating query in this
            # file (CRON-2); this loop is keyed on Integration, so it fell
            # outside the original fix (CRON2-31-13).
            Organization.active.isnot(False),
        )
    )
    # Ids, not the loaded rows: a rollback after one integration fails
    # expires every instance in the session, and reading an expired one
    # outside an await raises MissingGreenlet — which skipped every
    # integration after the first failure.
    targets = [
        (str(i.id), str(i.organization_id))
        for i in result.scalars().all()
        if (i.config or {}).get("auto_sync_enabled")
    ]

    enabled = 0
    synced = 0
    failed = 0
    for integration_id, org_id in targets:
        integration = (
            await db.execute(
                select(Integration).where(
                    Integration.id == integration_id,
                    Integration.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if integration is None:
            continue
        enabled += 1
        started = time.monotonic()
        try:
            counts = await run_salesforce_sync(db, integration)
            integration.last_sync_at = datetime.now(dt_timezone.utc)
            await record_integration_run(
                db,
                integration,
                operation="salesforce_sync",
                trigger="scheduled",
                success=True,
                summary=counts,
                started_monotonic=started,
                mark_synced=True,
            )
            await db.commit()
            synced += 1
        except Exception as e:
            await db.rollback()
            logger.opt(exception=True).warning(
                "Salesforce auto-sync failed for org {}", org_id
            )
            await persist_task_error_log(org_id, "Salesforce auto-sync", e)
            # Recorded on the integration as well, so the failure shows on its
            # detail page and not only in the server's task error log.
            try:
                await db.refresh(integration)
                await record_integration_run(
                    db,
                    integration,
                    operation="salesforce_sync",
                    trigger="scheduled",
                    success=False,
                    error=e,
                    started_monotonic=started,
                )
                await db.commit()
            except Exception:
                await db.rollback()
                logger.warning("Could not record auto-sync failure for org {}", org_id)
            failed += 1

    return {
        "task": "salesforce_auto_sync",
        "integrations_enabled": enabled,
        "synced": synced,
        "failed": failed,
    }


async def run_calendar_sync(db: AsyncSession) -> Dict[str, Any]:
    """Publish department events to connected Google Calendar / Outlook calendars.

    Does nothing while CALENDAR_SYNC_ENABLED is off. Otherwise reconciles each
    enabled, connected integration of the two calendar types in an active
    organization (see app.services.calendar_sync_service). Each integration
    is committed on its own, so one failure does not undo or abort another.
    Runs every 5 minutes.
    """
    from app.core.config import settings
    from app.models.integration import Integration
    from app.services.calendar_sync_service import (
        CALENDAR_INTEGRATION_TYPES,
        SYNC_OPERATION,
        reconcile_integration,
    )
    from app.services.integration_health import record_integration_run

    if not settings.CALENDAR_SYNC_ENABLED:
        return {"task": "calendar_sync", "skipped": "CALENDAR_SYNC_ENABLED is off"}

    result = await db.execute(
        select(Integration)
        .join(Organization, Organization.id == Integration.organization_id)
        .where(
            Integration.integration_type.in_(CALENDAR_INTEGRATION_TYPES),
            Integration.enabled.is_(True),
            Integration.status == "connected",
            Organization.active.isnot(False),
        )
    )
    # Ids, not the loaded rows: a rollback after one integration fails
    # expires every instance in the session, and touching an expired one
    # outside an await raises MissingGreenlet.
    targets = [(str(i.id), str(i.organization_id)) for i in result.scalars().all()]

    reconciled = 0
    skipped = 0
    failed = 0
    for integration_id, org_id in targets:
        started = time.monotonic()
        integration = (
            await db.execute(
                select(Integration).where(
                    Integration.id == integration_id,
                    Integration.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if integration is None:
            continue
        try:
            counts = await reconcile_integration(db, integration)
            await db.commit()
            if counts.get("skipped") or counts.get("paused"):
                skipped += 1
            else:
                reconciled += 1
        except Exception as e:
            await db.rollback()
            logger.opt(exception=True).warning(
                "Calendar sync failed for org {}", org_id
            )
            await persist_task_error_log(org_id, "Calendar sync", e)
            try:
                await db.refresh(integration)
                await record_integration_run(
                    db,
                    integration,
                    operation=SYNC_OPERATION,
                    trigger="scheduled",
                    success=False,
                    error=e,
                    started_monotonic=started,
                )
                await db.commit()
            except Exception:
                await db.rollback()
                logger.warning(
                    "Could not record calendar sync failure for org {}", org_id
                )
            failed += 1

    return {
        "task": "calendar_sync",
        "reconciled": reconciled,
        "skipped": skipped,
        "failed": failed,
    }


async def run_quickbooks_sync(db: AsyncSession) -> Dict[str, Any]:
    """Post due payments to each connected QuickBooks Online company.

    Does nothing while the Intuit app is not configured. Each department runs
    on its own (app.services.quickbooks_sync_service.run_for_organization),
    so one department's failure neither undoes nor stops another's.
    """
    from app.models.finance import QuickBooksConnection
    from app.services import quickbooks_online_client as qbo
    from app.services.quickbooks_sync_service import (
        CONNECTED,
        run_for_organization,
    )

    if qbo.configured_credentials() is None:
        return {"task": "quickbooks_sync", "skipped": "QuickBooks is not configured"}
    result = await db.execute(
        select(QuickBooksConnection.organization_id)
        .join(Organization, Organization.id == QuickBooksConnection.organization_id)
        .where(
            QuickBooksConnection.status == CONNECTED,
            Organization.active.isnot(False),
        )
    )
    org_ids = [str(org_id) for org_id in result.scalars().all()]
    posted = 0
    failed_orgs = 0
    for org_id in org_ids:
        try:
            counts = await run_for_organization(db, org_id)
            posted += int(counts.get("posted", 0) or 0)
        except Exception as e:
            await db.rollback()
            logger.opt(exception=True).warning(
                "QuickBooks sync failed for org {}", org_id
            )
            await persist_task_error_log(org_id, "QuickBooks sync", e)
            failed_orgs += 1
    return {
        "task": "quickbooks_sync",
        "organizations": len(org_ids),
        "posted": posted,
        "failed": failed_orgs,
    }


# Task runner map
async def run_election_lifecycle(db: AsyncSession) -> Dict[str, Any]:
    """Run election lifecycle transitions for every organization.

    Auto-opens DRAFT elections explicitly flagged auto_open once their
    start_date arrives (real open_election path — candidate validation still
    applies), auto-closes OPEN elections past end_date (votes are already
    rejected after end_date, and closing is what runs result finalization,
    runoff creation, and the anonymous-election IP purge / salt destruction,
    so an overdue election left open is a privacy liability), and sends the
    single automatic pre-close reminder to non-voters where configured.
    """
    from uuid import UUID

    from app.services.election_service import ElectionService

    async def _process(db_session, org):
        service = ElectionService(db_session)
        return await service.process_election_lifecycle(UUID(str(org.id)))

    return await _for_each_org(db, "election_lifecycle", _process)


async def run_prune_short_link_clicks(db: AsyncSession) -> Dict[str, Any]:
    """Delete link-shortener click rows past the retention period.

    Platform-wide on purpose, like the portal access-log prune: the rule is an
    age, the same for every department. The service commits each batch, and a
    second run finds nothing left to delete.
    """
    from app.services.short_link_service import ShortLinkService

    deleted = await ShortLinkService(db).prune_old_clicks(datetime.now(timezone.utc))
    return {"task": "prune_short_link_clicks", "deleted": deleted}


TASK_RUNNERS = {
    "leave_ending_reminders": run_leave_ending_reminders,
    "open_ended_leave_digest": run_open_ended_leave_digest,
    "leave_request_upkeep": run_leave_request_upkeep,
    "cert_expiration_alerts": run_cert_expiration_alerts,
    "medical_screening_expiry_reminders": run_medical_screening_expiry_reminders,
    "medical_clearance_digest": run_medical_clearance_digest,
    "screening_awaiting_reminders": run_screening_awaiting_reminders,
    "medical_screening_appointment_reminders": (
        run_medical_screening_appointment_reminders
    ),
    "election_lifecycle": run_election_lifecycle,
    "struggling_member_check": run_struggling_member_check,
    "enrollment_deadline_warnings": run_enrollment_deadline_warnings,
    "enrollment_expiry": run_enrollment_expiry,
    "evaluation_credit_retry": run_evaluation_credit_retry,
    "program_requirement_deadlines": run_program_requirement_deadlines,
    "program_milestones": run_program_milestones,
    "recert_resets": run_recert_resets,
    "membership_tier_advance": run_membership_tier_advance,
    "property_return_reminders": run_property_return_reminders,
    "action_item_reminders": run_action_item_reminders,
    "minutes_action_item_reminders": run_minutes_action_item_reminders,
    "admin_only_folder_digest": run_admin_only_folder_digest,
    "weekly_security_report": run_weekly_security_report,
    "critical_security_alerts": run_critical_security_alerts,
    "inventory_notifications": run_inventory_notifications,
    "event_reminders": run_event_reminders,
    "post_event_validation": run_post_event_validation,
    "apparatus_seat_request_lapse": run_apparatus_seat_request_lapse,
    "guest_headcount_reminders": run_guest_headcount_reminders,
    "outreach_unfilled_roles_reminders": run_outreach_unfilled_roles_reminders,
    "outreach_feedback_reminders": run_outreach_feedback_reminders,
    "training_approval_reminders": run_training_approval_reminders,
    "post_shift_validation": run_post_shift_validation,
    "shift_reminders": run_shift_reminders,
    "equipment_occasion_recording": run_equipment_occasion_recording,
    "end_of_shift_checklist_reminders": run_end_of_shift_checklist_reminders,
    "end_of_shift_summary": run_end_of_shift_summary,
    "trainee_report_escalation": run_trainee_report_escalation,
    "audit_log_archival": run_audit_log_archival,
    "audit_chain_seal": run_audit_chain_seal,
    "audit_log_ship": run_audit_log_ship,
    "retention_enforcement": run_retention_enforcement,
    "self_report_attachment_retention": run_self_report_attachment_retention,
    "crr_resident_details_retention": run_crr_resident_details_retention,
    "youth_firesetter_retention": run_youth_firesetter_retention,
    "attendance_waiver_attachment_retention": (
        run_attendance_waiver_attachment_retention
    ),
    "attendance_waiver_expiry": run_attendance_waiver_expiry,
    "attendance_waiver_closing_reminders": run_attendance_waiver_closing_reminders,
    "attendance_waiver_escalations": run_attendance_waiver_escalations,
    "attendance_waiver_decline_reminders": run_attendance_waiver_decline_reminders,
    "stored_file_malware_scan": run_stored_file_malware_scan,
    "pending_file_deletions": run_pending_file_deletions,
    "scheduled_emails": run_scheduled_emails,
    "storefront_window_lifecycle": run_storefront_window_lifecycle,
    "storefront_payment_reminders": run_storefront_payment_reminders,
    "paypal_capture_backfill": run_paypal_capture_backfill,
    "zeffy_payment_sync": run_zeffy_payment_sync,
    "outside_database_pull": run_outside_database_pull,
    "inventory_low_stock_alerts": run_inventory_low_stock_alerts,
    "inventory_overdue_alerts": run_inventory_overdue_alerts,
    "inventory_audit_digest": run_inventory_audit_digest,
    "nfc_card_tap_purge": run_nfc_card_tap_purge,
    "event_rsvp_needs_retention": run_event_rsvp_needs_retention,
    "history_import_expiry": run_history_import_expiry,
    "history_position_changes": run_history_position_changes,
    "nfpa_retirement_alerts": run_nfpa_retirement_alerts,
    "supply_expiration_alerts": run_supply_expiration_alerts,
    "weather_alert_poll": run_weather_alert_poll,
    "compliance_auto_reports": run_compliance_auto_reports,
    "compliance_member_notices": run_compliance_member_notices,
    "clearance_watch": run_clearance_watch,
    "monthly_training_emails": run_monthly_training_emails,
    "event_count_reminders": run_event_count_reminders,
    "saved_report_delivery": run_saved_report_delivery,
    "saved_report_retries": run_saved_report_retries,
    "message_history_cleanup": run_message_history_cleanup,
    "publish_scheduled_messages": run_publish_scheduled_messages,
    "sync_standing_messages": run_sync_standing_messages,
    "recover_stranded_message_deliveries": run_recover_stranded_message_deliveries,
    "retry_message_deliveries": run_retry_message_deliveries,
    "series_end_reminders": run_series_end_reminders,
    "rolling_recurrence_extend": run_rolling_recurrence_extend,
    "shift_auto_checkout": run_shift_auto_checkout,
    "external_training_auto_sync": run_external_training_auto_sync,
    "salesforce_auto_sync": run_salesforce_auto_sync,
    "calendar_sync": run_calendar_sync,
    "quickbooks_sync": run_quickbooks_sync,
    "mark_overdue_dues": run_mark_overdue_dues,
    "dues_late_fees": run_dues_late_fees,
    "dues_reminders": run_dues_reminders,
    "directory_account_departure_check": run_directory_account_departure_check,
    "google_workspace_attention_digest": run_google_workspace_attention_digest,
    "outside_database_conflicts": run_outside_database_conflicts,
    "google_workspace_suspension_sync": run_google_workspace_suspension_sync,
    "mark_overdue_maintenance": run_mark_overdue_maintenance,
    "admin_hours_auto_close": run_admin_hours_auto_close,
    "expire_ip_exceptions": run_expire_ip_exceptions,
    "reap_expired_sessions": run_reap_expired_sessions,
    "prune_public_portal_access_log": run_prune_public_portal_access_log,
    "prune_short_link_clicks": run_prune_short_link_clicks,
    "notify_expired_passwords": run_notify_expired_passwords,
    "membership_inactivity_warnings": run_membership_inactivity_warnings,
    "membership_auto_purge": run_membership_auto_purge,
    "membership_recruitment_reopen": run_membership_recruitment_reopen,
    "shift_pattern_generation": run_shift_pattern_generation,
    "swap_offer_expiry": run_swap_offer_expiry,
    "officer_directory_sync": run_officer_directory_sync,
    "event_request_reminders": run_event_request_reminders,
    "prospect_attendance_advance": run_prospect_attendance_advance,
    "prospect_follow_up_reminders": run_prospect_follow_up_reminders,
    "budget_request_reminders": run_budget_request_reminders,
    "fiscal_year_due_reminders": run_fiscal_year_due_reminders,
    "evaluation_due_notices": run_evaluation_due_notices,
    "grant_reminders": run_grant_reminders,
    "advance_statements": run_advance_statements,
    "reimbursement_request_deadlines": run_reimbursement_request_deadlines,
    "reimbursement_commitment_departures": run_reimbursement_commitment_departures,
}

# Interval (in seconds) at which each task auto-runs in the in-process
# scheduler (main.py's _scheduled_task_loop), derived from the cron cadences
# documented in SCHEDULE. This is the single source of truth for the loop —
# main.py builds its schedule from this dict so the two can't drift apart. A
# task of a day or longer runs instead at its SCHEDULE cron time on the
# department's clock (scheduled_task_timetable), so its cron entry must be a
# set time that matches its interval (test_scheduled_task_timetable.py).
#
# INVARIANT (regression-guarded by test_scheduled_task_coverage.py): every
# TASK_RUNNERS key must appear here or in _MANUAL_ONLY_TASKS, otherwise the
# task is silently never run in the default (cron-less) deployment — exactly
# how end_of_shift_summary, shift_auto_checkout, trainee_report_escalation and
# others were defined and documented but never actually fired.
TASK_INTERVALS_SECONDS: Dict[str, int] = {
    # First, so it also comes before the reminders its warnings take the place
    # of (WarnedToday) when a late restart catches the day's tasks up: that
    # runs them in this order, not by their set times.
    "clearance_watch": 86400,
    # Every loop tick: the backstop for commit-time audit sealing, so it
    # bounds how long a missed row stays out of verification and shipping.
    "audit_chain_seal": 60,
    # Every 5 minutes: the first retry of a failed message delivery is due 5
    # minutes after it (MSG-12).
    "retry_message_deliveries": 300,
    # Every 5 minutes: the first retry of a failed calendar push is due 5
    # minutes after it (calendar_sync_service.RETRY_DELAYS).
    "calendar_sync": 300,
    # Every 5 minutes: the first retry of a QuickBooks posting is due 5
    # minutes after it fails (quickbooks_sync_service.RETRY_DELAYS).
    "quickbooks_sync": 300,
    # Every 15 minutes
    "inventory_notifications": 900,
    "election_lifecycle": 900,
    "shift_auto_checkout": 900,
    # Often enough that a shift's checklists are recorded while they still
    # apply; an edit in between records them itself.
    "equipment_occasion_recording": 900,
    "publish_scheduled_messages": 900,
    "sync_standing_messages": 900,
    "storefront_window_lifecycle": 900,
    # Each request lapses once: only a still-pending one is picked up.
    "apparatus_seat_request_lapse": 900,
    # Idempotent per (department, NWS alert id); see weather_alert_service.
    "weather_alert_poll": 900,
    # Every 30 minutes
    "event_reminders": 1800,
    "post_event_validation": 1800,
    # Daily; each event is reminded once (guest_headcount_reminder_service).
    "guest_headcount_reminders": 86400,
    # Daily; each event date is reminded once (outreach_unfilled_roles_service).
    "outreach_unfilled_roles_reminders": 86400,
    # Daily; each request is reminded once, stamped in
    # feedback_reminder_sent_at (outreach_feedback_reminder_service).
    "outreach_feedback_reminders": 86400,
    # Daily; each approval is reminded at most twice, stamped in
    # reminder_sent_at (training_approval_reminders).
    "training_approval_reminders": 86400,
    "post_shift_validation": 1800,
    "shift_reminders": 1800,
    "end_of_shift_checklist_reminders": 1800,
    "end_of_shift_summary": 1800,
    "external_training_auto_sync": 1800,
    "recover_stranded_message_deliveries": 1800,
    "salesforce_auto_sync": 1800,
    # Daily (checked each loop tick; runs at most once per interval)
    "leave_ending_reminders": 86400,
    # Daily, sending once a month: the digest is claimed per month.
    "open_ended_leave_digest": 86400,
    "leave_request_upkeep": 86400,
    "cert_expiration_alerts": 86400,
    "medical_screening_expiry_reminders": 86400,
    "medical_clearance_digest": 86400,
    "screening_awaiting_reminders": 86400,
    "medical_screening_appointment_reminders": 3600,
    "action_item_reminders": 86400,
    # Checked daily; the weekly list keeps its own last-sent day per org.
    "minutes_action_item_reminders": 86400,
    # Checked daily; sends at most weekly per org (see admin_only_folder_digest).
    "admin_only_folder_digest": 86400,
    # Checked hourly because each department picks its own hour; it sends at
    # most once a week (see security_weekly_report.is_due).
    "weekly_security_report": 3600,
    # Every minute, so a critical alert is not left for the weekly report. Each
    # alert is stamped once it has been sent (critical_alert_notices).
    "critical_security_alerts": 60,
    "inventory_low_stock_alerts": 86400,
    "inventory_overdue_alerts": 86400,
    # Checked daily; sends at most weekly per org (see run_inventory_audit_digest).
    "inventory_audit_digest": 86400,
    "nfc_card_tap_purge": 86400,
    "event_rsvp_needs_retention": 86400,
    "history_import_expiry": 86400,
    "history_position_changes": 3600,
    "property_return_reminders": 86400,
    "storefront_payment_reminders": 86400,
    "paypal_capture_backfill": 86400,
    "zeffy_payment_sync": 3600,
    "outside_database_pull": 86400,
    "compliance_auto_reports": 86400,
    # Daily; idempotent per (requirement, deadline, offset) and per unmet set
    # through a sent-log (compliance_member_notices).
    "compliance_member_notices": 86400,
    # Daily; sends only in the first week of the month, at most once per
    # recipient, kind and period through monthly_training_email_sends.
    "monthly_training_emails": 86400,
    # Daily; sends only in the first week of a requirement's quarter, at most
    # once per requirement, quarter and member through event_count_reminder_sends.
    "event_count_reminders": 86400,
    # Daily; next_run_date advances on each send, so a second run the same
    # day sends nothing (saved_report_schedule).
    "saved_report_delivery": 86400,
    # Hourly; next_retry_at moves on with each attempt, under the row's lock.
    "saved_report_retries": 3600,
    "message_history_cleanup": 86400,
    "series_end_reminders": 86400,
    "rolling_recurrence_extend": 86400,
    "trainee_report_escalation": 86400,
    "mark_overdue_dues": 86400,
    # Daily; the UPDATE requires late_fee_applied IS NULL, so a second run
    # charges nothing (dues_terms.apply_late_fees).
    "dues_late_fees": 86400,
    # Daily; idempotent per dues record and kind through due_reminder_sent_at
    # and overdue_reminder_sent_at (dues_reminders.send_dues_reminders).
    "dues_reminders": 86400,
    # Checked daily; sends at most once a day per org, only while overdue.
    "directory_account_departure_check": 86400,
    "google_workspace_attention_digest": 86400,
    "outside_database_conflicts": 86400,
    "google_workspace_suspension_sync": 900,
    "mark_overdue_maintenance": 86400,
    "admin_hours_auto_close": 1800,
    "expire_ip_exceptions": 86400,
    "reap_expired_sessions": 86400,
    "prune_public_portal_access_log": 86400,
    "prune_short_link_clicks": 86400,
    "notify_expired_passwords": 86400,
    "membership_inactivity_warnings": 86400,
    "membership_auto_purge": 86400,
    "membership_recruitment_reopen": 3600,
    "recert_resets": 86400,
    "enrollment_expiry": 86400,
    # Hourly; a run with nothing outstanding reads the audit log and stops.
    "evaluation_credit_retry": 3600,
    # Daily; idempotent per (requirement row, due date, ramp step).
    "program_requirement_deadlines": 86400,
    # Every 30 minutes, so a milestone waiting on a course is announced soon
    # after the record arrives; idempotent per (milestone, enrollment).
    "program_milestones": 1800,
    "shift_pattern_generation": 86400,
    "swap_offer_expiry": 86400,
    "officer_directory_sync": 86400,
    "event_request_reminders": 86400,
    "prospect_attendance_advance": 86400,
    # Hourly, so a reminder lands soon after 09:00 department time; each
    # request is reminded at most once a day (FollowUpFormService.reminder_due).
    "prospect_follow_up_reminders": 3600,
    # Daily; idempotent per (year, deadline, member, offset) through a sent-log.
    "budget_request_reminders": 86400,
    # Daily; idempotent per (year, event, date, Treasurer) through a sent-log.
    "fiscal_year_due_reminders": 86400,
    # Daily; idempotent per step through reminder_sent_at and
    # overdue_notice_sent_at (EvaluationNoticeService.send_due_notices).
    "evaluation_due_notices": 86400,
    # Daily; idempotent per (item, due date, reminder, member) through a sent-log.
    "grant_reminders": 86400,
    # Daily; idempotent per (advance, quarter) through a unique row.
    "advance_statements": 86400,
    # Daily; a lapsed request is no longer approved, and a reminder records
    # the deadline it was sent for (reimbursement_request_expiry).
    "reimbursement_request_deadlines": 86400,
    # Daily; a recorded departure sets member_left_on, which the next run
    # skips (reimbursement_request_repayment).
    "reimbursement_commitment_departures": 86400,
    # Weekly
    "struggling_member_check": 604800,
    "enrollment_deadline_warnings": 86400,
    "nfpa_retirement_alerts": 604800,
    "supply_expiration_alerts": 604800,
    "audit_log_archival": 604800,
    # Every 30 minutes — off-host audit shipping (no-op unless configured)
    "audit_log_ship": 1800,
    # Daily — org-configured records retention
    "retention_enforcement": 86400,
    "self_report_attachment_retention": 86400,
    "crr_resident_details_retention": 86400,
    "youth_firesetter_retention": 86400,
    # Idempotent: the file goes first, then its row, and a missing file
    # counts as deleted (attendance_waiver_attachments.sweep).
    "attendance_waiver_attachment_retention": 86400,
    # Hourly, so a request closes within the hour after the end of its
    # seventh day on the department's calendar, which falls at a different UTC
    # hour in each timezone. Idempotent: the expiry is guarded on status
    # pending under the request's lock (attendance_waiver_expiry.sweep).
    "attendance_waiver_expiry": 3600,
    # Hourly, so each department's lists go out within the hour after 08:00
    # on its own clock. Idempotent: each listed request claims its unique
    # (request, stage) row before anything is sent
    # (attendance_waiver_closing_reminders.sweep).
    "attendance_waiver_closing_reminders": 3600,
    # Every minute, so a request is escalated within a minute of settling.
    # Idempotent: each escalation claims the sweep's unique (request, stage)
    # row before it sends (attendance_waiver_closing_reminders.escalate_settled).
    "attendance_waiver_escalations": 60,
    # Every 15 minutes, so a decline inside the last 24 hours before the
    # deadline is reminded within 15 minutes. Idempotent: each reminder claims
    # its unique (event, member, workflow) row before it sends
    # (attendance_waiver_decline_reminders.sweep).
    "attendance_waiver_decline_reminders": 900,
    # Hourly, a bounded batch per run; once every stored object has a ledger
    # row a run only compares references (stored_file_rescan).
    "stored_file_malware_scan": 3600,
    # Hourly. Idempotent: rows are claimed FOR UPDATE SKIP LOCKED, resolved
    # by id with a checked affected count, and a missing file counts as
    # deleted (pending_file_deletions).
    "pending_file_deletions": 3600,
    # Monthly (approx — 30 days)
    "membership_tier_advance": 2592000,
}


# The counts the built-in scheduler adds up to decide whether a run did
# anything worth logging.
_ACTIVITY_KEYS = (
    "total_notifications",
    "total_sent",
    "total_alerts",
    "total_processed",
    "alerts_sent",
    "total_emails_sent",
    # What _for_each_org reports.
    "total",
    "total_reminders",
    "total_in_app_reminders",
    "total_escalations",
    "total_auto_checkouts",
    "total_created",
    "total_generated",
    "total_resent",
    "deleted",
    "advanced",
)


def result_activity_total(result: object) -> int:
    """How much a task's run did, for the scheduler's log.

    A count may be a number or a mapping of counts: ``retention_enforcement``
    reports ``deleted`` per record class. Anything else counts as nothing, so
    an unexpected shape costs a log line, not a run reported as failed.
    """
    if not isinstance(result, dict):
        return 0
    total = 0
    for key in _ACTIVITY_KEYS:
        value = result.get(key)
        values = value.values() if isinstance(value, dict) else [value]
        total += sum(
            v for v in values if isinstance(v, int) and not isinstance(v, bool)
        )
    return total


def result_reports_error(result: object) -> bool:
    """Whether a task that returned says part of its run did not happen.

    Tasks catch a department's failure and return it, as ``error``, as
    ``errors``, or as an ``error`` on that department's entry in a list. Others
    return only how many departments, integrations or messages failed, and the
    compliance report task marks a stored report whose email did not go out;
    each of those runs again only for what is unfinished. The one task whose
    ``failed`` counts recipients, ``scheduled_emails``, is not on the timetable.
    """
    if not isinstance(result, dict):
        return False
    if any(
        result.get(key) for key in ("error", "errors", "failed", "organizations_failed")
    ):
        return True
    return any(
        isinstance(entry, dict)
        and (bool(entry.get("error")) or entry.get("email") == "failed")
        for value in result.values()
        if isinstance(value, list)
        for entry in value
    )


# Tasks intentionally excluded from the interval scheduler because a dedicated
# loop or trigger already drives them.
_MANUAL_ONLY_TASKS = {
    "scheduled_emails",  # driven by main.py's _scheduled_email_loop (every minute)
}
