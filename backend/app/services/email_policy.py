"""Which emails a member may opt out of, and which they always receive.

Every email this application sends to a member's account belongs to one
:class:`EmailKind` in :data:`EMAIL_POLICIES`, classified once:

* **Required** — the department must be able to show the member was told, so
  no preference can stop it: sign-in and security mail, ballots, department
  messages, receipts, and notices about property the member holds.
* **Optional** — the member may turn it off. ``default_on`` is what a member
  receives before they have made any choice.

Senders ask :func:`member_receives_email` (or :func:`recipients_for`) rather
than reading preferences themselves. Before this module each sender decided on
its own and they disagreed: some honoured the member's ``email_notifications``
switch, most ignored it, so the switch did not do what its label said.
Classifying a kind here is a visible, reviewable decision instead of a call
site nobody notices — the same reason ``SmsAlert`` exists for texts. The
Member Emails & Texts page lists this table for administrators.

How an optional kind is decided, in order:

1. ``email_notifications`` off turns every optional kind off. It is the switch
   members already have, labelled as covering reminders and alerts.
2. The member's explicit choice for the kind, in
   ``notification_preferences["email_kinds"]``.
3. The older per-topic switch the kind replaces (``event_reminders``,
   ``training_reminders``), so a member who turned one off stays off.
4. ``default_on``.

A department's leadership can make any optional kind required for its own
members, on the Member Emails & Texts page. That wins over every step above,
and members see the kind as always sent rather than as a choice. Only that
direction is allowed: nothing a department sets can make a system-required
kind optional.

Not governed here: mail to people who are not members (applicants, event
requesters, outside approvers), addresses an administrator types in (report
recipients, CC lists, test sends), and the in-app bell entry, which is how a
member finds out inside the application and which turning off an email never
removes.
"""

import enum
from dataclasses import dataclass
from typing import (
    AbstractSet,
    Any,
    FrozenSet,
    Iterable,
    List,
    Mapping,
    Optional,
    Sequence,
    TypeVar,
)


class EmailKind(str, enum.Enum):
    """A category of member-facing email, as the member would think of it.

    The values are stored in members' preferences, so renaming one discards
    every choice made for it.
    """

    # Required
    ACCOUNT_SECURITY = "account_security"
    ELECTION_BALLOTS = "election_ballots"
    DEPARTMENT_MESSAGES = "department_messages"
    DEPARTURE_NOTICES = "departure_notices"
    STORE_RECEIPTS = "store_receipts"
    SKILLS_TEST_RESULTS = "skills_test_results"
    OVERDUE_EQUIPMENT = "overdue_equipment"
    TRAINING_RECORD_CHANGES = "training_record_changes"
    SECURITY_REPORT = "security_report"
    PERFORMANCE_EVALUATIONS = "performance_evaluations"
    STAFFING_CLEARANCE = "staffing_clearance"

    # Optional, about the member's own activity
    EVENT_REMINDERS = "event_reminders"
    EVENT_WAITLIST = "event_waitlist"
    EVENT_CHANGES = "event_changes"
    TRAINING_REMINDERS = "training_reminders"
    SHIFT_NOTICES = "shift_notices"
    INVENTORY_UPDATES = "inventory_updates"
    STORE_ANNOUNCEMENTS = "store_announcements"
    STORE_BALANCE = "store_balance"
    VOLUNTEER_CALLS = "volunteer_calls"
    ELECTION_NOTICES = "election_notices"
    SUGGESTION_BOX = "suggestion_box"
    BUDGET_REQUESTS = "budget_requests"
    FINANCE_REQUESTS = "finance_requests"
    DUES_REMINDERS = "dues_reminders"
    MINUTES_ACTION_ITEMS = "minutes_action_items"
    MINUTES_CIRCULATED = "minutes_circulated"
    WEATHER_ALERTS = "weather_alerts"
    MONTHLY_TRAINING_SUMMARY = "monthly_training_summary"
    EVENT_REQUIREMENT_REMINDERS = "event_requirement_reminders"

    # Optional, sent to officers because of a role they hold
    EVENT_DUTIES = "event_duties"
    SCHEDULING_DUTIES = "scheduling_duties"
    MEDICAL_SCREENING_DUTIES = "medical_screening_duties"
    TRAINING_DUTIES = "training_duties"
    ELECTION_ADMIN = "election_admin"
    INVENTORY_DUTIES = "inventory_duties"
    MEMBERSHIP_ADMIN = "membership_admin"
    FINANCE_DUTIES = "finance_duties"
    MINUTES_DUTIES = "minutes_duties"
    DOCUMENT_DUTIES = "document_duties"
    FUNDRAISING_DUTIES = "fundraising_duties"
    EVALUATION_DUTIES = "evaluation_duties"
    HISTORY_DUTIES = "history_duties"
    TRAINING_OFFICER_MONTHLY_REPORT = "training_officer_monthly_report"
    CHIEF_TRAINING_ESCALATION = "chief_training_escalation"


class EmailAudience(str, enum.Enum):
    MEMBERS = "members"
    OFFICERS = "officers"


@dataclass(frozen=True)
class EmailPolicy:
    label: str
    required: bool
    audience: EmailAudience
    # What the kind covers, as an administrator would recognise each email.
    includes: Sequence[str]
    # Why it is required, or what turning it off costs; shown to admins.
    rationale: str
    default_on: bool = True
    # The older per-topic preference this kind replaces, still honoured.
    legacy_preference: Optional[str] = None


_M = EmailAudience.MEMBERS
_O = EmailAudience.OFFICERS

EMAIL_POLICIES: Mapping[EmailKind, EmailPolicy] = {
    EmailKind.ACCOUNT_SECURITY: EmailPolicy(
        label="Account and security",
        required=True,
        audience=_M,
        includes=(
            "Password reset",
            "Welcome and sign-in details",
            "Security alerts (two-factor changes, recovery codes)",
        ),
        rationale="A member cannot sign in or secure their account without these.",
    ),
    EmailKind.SECURITY_REPORT: EmailPolicy(
        label="Security report and critical alerts",
        required=True,
        audience=_O,
        includes=(
            "A weekly count of security alerts, application errors and audit "
            "log health, sent to the IT Manager",
            "A critical security alert, as soon as it is raised",
        ),
        rationale=(
            "Regular review of system activity is a HIPAA Security Rule "
            "requirement (164.308(a)(1)(ii)(D)); a report that can be switched "
            "off by its recipient is not a review the department can show."
        ),
    ),
    EmailKind.ELECTION_BALLOTS: EmailPolicy(
        label="Election ballots",
        required=True,
        audience=_M,
        includes=("Ballots and voting links",),
        rationale="Every eligible voter must receive their ballot.",
    ),
    EmailKind.DEPARTMENT_MESSAGES: EmailPolicy(
        label="Department messages",
        required=True,
        audience=_M,
        includes=(
            "Messages sent from Communications > Messages",
            "Announcements an event's organizer sends about an event",
            "A message the coordinator sends the crew of an apparatus night "
            "you hold a seat on",
        ),
        rationale=(
            "Email is the channel of record for department announcements; "
            "urgent ones may also be texted to members who agreed to texts."
        ),
    ),
    EmailKind.DEPARTURE_NOTICES: EmailPolicy(
        label="Leaving the department",
        required=True,
        audience=_M,
        includes=("Separation notice", "Property return reminders"),
        rationale=("A formal notice about department property the member still holds."),
    ),
    EmailKind.STAFFING_CLEARANCE: EmailPolicy(
        label="Whether you can staff shifts",
        required=True,
        audience=_M,
        includes=(
            "Something you need to staff shifts is lapsing, and by when",
            "You are not cleared to staff, and why",
            "You are cleared to staff again",
            "Shifts you were taken off because of a leave of absence",
        ),
        rationale=(
            "A member is never taken off shifts, or marked not cleared, "
            "without being told why."
        ),
    ),
    EmailKind.STORE_RECEIPTS: EmailPolicy(
        label="Store receipts",
        required=True,
        audience=_M,
        includes=(
            "Order confirmation",
            "Payment received",
            "Order updates and cancellations",
        ),
        rationale="A record of the member's own purchase and payment.",
    ),
    EmailKind.SKILLS_TEST_RESULTS: EmailPolicy(
        label="Skills test results",
        required=True,
        audience=_M,
        includes=("Results an officer chooses to email",),
        rationale="Sent deliberately by an officer, one member at a time.",
    ),
    EmailKind.OVERDUE_EQUIPMENT: EmailPolicy(
        label="Overdue equipment",
        required=True,
        audience=_M,
        includes=("Checked-out equipment past its return date",),
        rationale="Department property the member is responsible for.",
    ),
    EmailKind.PERFORMANCE_EVALUATIONS: EmailPolicy(
        label="Your performance evaluations",
        required=True,
        audience=_M,
        includes=(
            "Your self-evaluation is open",
            "Your evaluation is ready for you to read and acknowledge",
            "A step of yours is due soon, or overdue",
            "Your evaluation is final",
            "Your evaluation was amended",
            "One of your evaluations was deleted",
        ),
        rationale=(
            "A personnel record the member is asked to act on by a deadline, "
            "and to which they may respond once it is final."
        ),
    ),
    EmailKind.TRAINING_RECORD_CHANGES: EmailPolicy(
        label="Changes to your training record",
        required=True,
        audience=_M,
        includes=(
            "An officer voided one of your training records, and why",
            "An officer edited one of your training records",
            "A decision on your request to be excused from a training session",
            "Your request to be excused closed undecided, so the session "
            "counts as missed",
            "A session you asked to be excused from moved, so the request "
            "needs your confirmation",
            "A question about your request to be excused, which it waits on",
            "The same three notices for a business meeting you asked to be "
            "excused from: the request closed undecided, the meeting moved, "
            "or a question waits on you",
            "A leave of absence recorded, changed or removed, and what it does "
            "to your training requirements",
        ),
        rationale=(
            "Changes to the member's official training record, which they "
            "need to know about to question one."
        ),
    ),
    EmailKind.EVENT_REMINDERS: EmailPolicy(
        label="Event reminders",
        required=False,
        audience=_M,
        includes=(
            "Reminders before events",
            "An event series you created is ending",
            "The answer to an attendance request you made",
            "Reminders, check-in confirmations and missed-event notices an "
            "event's organizer sends",
            "A reminder to ask to be excused from a business meeting you "
            "said you cannot attend, before the deadline to ask",
        ),
        rationale="The events calendar and the bell carry the same dates.",
        legacy_preference="event_reminders",
    ),
    # Its own switch rather than a line under Event reminders (W19-1, owner
    # decision): a promotion is news the member is now expected somewhere, not
    # a reminder, and a member who mutes reminders should still be told.
    EmailKind.EVENT_WAITLIST: EmailPolicy(
        label="Off the waitlist",
        required=False,
        audience=_M,
        includes=(
            "A spot opened up on an event you were waitlisted for, and you "
            "are now confirmed as going",
        ),
        rationale=(
            "The bell carries the same notice, and the event shows you as "
            "Going; with this off, a member who reads only email may not "
            "learn their seat is confirmed."
        ),
    ),
    # Not under Event reminders either: a reminder repeats what the member
    # already knows, while a cancellation or a moved start time is news that
    # changes whether they turn up. No legacy switch, so muting reminders
    # leaves this on.
    EmailKind.EVENT_CHANGES: EmailPolicy(
        label="Event changes and cancellations",
        required=False,
        audience=_M,
        includes=(
            "An event you said you are going to, or might go to, was cancelled",
            "An event you said you are going to, or might go to, changed its "
            "title, time or location",
            "A follow-up an event's organizer sends about the event",
            "Your request for a seat on an apparatus night was approved, "
            "declined, or not answered before the night",
        ),
        rationale=(
            "The bell carries the same notice and the event page shows the "
            "change; with this off, a member who reads only email may turn up "
            "to an event that moved or was called off."
        ),
    ),
    EmailKind.TRAINING_REMINDERS: EmailPolicy(
        label="Training and certification reminders",
        required=False,
        audience=_M,
        includes=(
            "Certifications expiring or expired",
            "A medical screening due within 90 days",
            "A medical screening scheduled for you or moved to a new date, "
            "and a reminder the day before or the morning of the appointment",
            "Your medical office needs something more after a screening, or "
            "your clearance is about to end while you wait on the doctor",
            "Training requirement due soon",
            "Training requirements not met",
            "Training pipeline milestones you reach",
            "A training program completed, its deadline passed, or its "
            "recertification cycle started over",
            "A reminder to ask to be excused from a training session you "
            "said you cannot attend, before the deadline to ask",
        ),
        rationale=(
            "Officers are still copied on escalations when the department "
            "has escalation turned on."
        ),
        legacy_preference="training_reminders",
    ),
    EmailKind.SHIFT_NOTICES: EmailPolicy(
        label="Shift notices",
        required=False,
        audience=_M,
        includes=(
            "Shift reminders",
            "Shift assignments",
            "A shift you were on was cancelled",
            "Shift swap expired",
            "End-of-shift summary",
            "Overdue trainee shift reports",
        ),
        rationale="The schedule and the bell carry the same information.",
    ),
    EmailKind.INVENTORY_UPDATES: EmailPolicy(
        label="Equipment and inventory updates",
        required=False,
        audience=_M,
        includes=(
            "Equipment request approved, declined or issued",
            "Changes to the gear assigned to you",
        ),
        rationale="My Equipment and the bell carry the same news.",
    ),
    EmailKind.STORE_ANNOUNCEMENTS: EmailPolicy(
        label="Store announcements",
        required=False,
        audience=_M,
        includes=(
            "Ordering window open, closing or closed",
            "Vendor order updates",
        ),
        rationale="Receipts for the member's own orders are still sent.",
    ),
    # Owner decision 2026-11-22 (W67b-17): payment reminders were part of
    # Store announcements, so muting "ordering is open" also muted being told
    # what the member owes. Their own choice, like Your dues, and on for
    # everyone: no legacy switch, so a member who muted announcements still
    # receives reminders until they turn this off too.
    EmailKind.STORE_BALANCE: EmailPolicy(
        label="Your store balance",
        required=False,
        audience=_M,
        includes=("Reminders that a store order still has a balance to pay",),
        rationale="My Orders in the store shows the same balance and how to pay.",
    ),
    EmailKind.VOLUNTEER_CALLS: EmailPolicy(
        label="Volunteer calls",
        required=False,
        audience=_M,
        includes=("Calls for members to cover community events",),
        rationale="Open signups also appear on the schedule.",
    ),
    EmailKind.ELECTION_NOTICES: EmailPolicy(
        label="Election notices",
        required=False,
        audience=_M,
        includes=("Nominations are open", "You have been nominated"),
        rationale="The ballot itself is always sent.",
    ),
    EmailKind.SUGGESTION_BOX: EmailPolicy(
        label="Suggestion box",
        required=False,
        audience=_M,
        includes=(
            "New submissions, replies and forwards, for reviewers",
            "Updates on a submission you made",
        ),
        rationale="The suggestion box and the bell carry the same notices.",
    ),
    # Members, not officers: a budget line is owned by a position, and the
    # holder of "Station 2 Captain" may hold no management grant at all, so an
    # officer-only toggle would be hidden from the people who receive these.
    EmailKind.BUDGET_REQUESTS: EmailPolicy(
        label="Next year's budget requests",
        required=False,
        audience=_M,
        includes=(
            "Budget requests are open for a budget line your position owns, "
            "or the deadline changed",
            "Reminders before the request deadline",
            "The Treasurer's decision on a budget request",
            "Senior leadership changing the amount of a budget request",
        ),
        rationale="Finance > Next year's budget shows the same deadline and decisions.",
    ),
    EmailKind.FINANCE_REQUESTS: EmailPolicy(
        label="Your purchase, expense and check requests",
        required=False,
        audience=_M,
        includes=(
            "A purchase request, expense report or check request you raised "
            "was approved or denied",
        ),
        rationale="The request's own page shows the same decision.",
    ),
    # Owner decision 2026-11-01 ("My dues view + email reminders"); sent by
    # app/services/dues_reminders.py.
    EmailKind.DUES_REMINDERS: EmailPolicy(
        label="Your dues",
        required=False,
        audience=_M,
        includes=(
            "Your dues fall due within a week",
            "Your dues are overdue, with any late fee and when it is added",
        ),
        rationale="Finance > My Dues shows the same balances and due dates.",
    ),
    # Sent only when the department turned on email for its NWS weather
    # integration (owner decision 2026-10-29); otherwise no member gets one.
    EmailKind.WEATHER_ALERTS: EmailPolicy(
        label="Severe weather alerts",
        required=False,
        audience=_M,
        includes=(
            "A severe or extreme National Weather Service alert for the "
            "department's area, when the department sends these by email",
        ),
        rationale=(
            "The dashboard banner and the bell carry the same alert when the "
            "department has them on; the National Weather Service publishes "
            "it too."
        ),
    ),
    EmailKind.MONTHLY_TRAINING_SUMMARY: EmailPolicy(
        label="Monthly training summary",
        required=False,
        audience=_M,
        includes=(
            "On the 1st, where you stood on each training requirement at the "
            "end of last month, what you logged that month, and anything "
            "expiring soon",
        ),
        rationale=(
            "My Training shows the same standing at any time; the department "
            "can make this summary required."
        ),
    ),
    EmailKind.EVENT_REQUIREMENT_REMINDERS: EmailPolicy(
        label="Event attendance requirement reminders",
        required=False,
        audience=_M,
        includes=(
            "At the start of each quarter, how many events you have attended "
            "toward a requirement such as community outreach, when you have "
            "not met it yet and the department sends these reminders",
        ),
        rationale=(
            "Your profile shows the same count and the events that counted at "
            "any time; the department can make these reminders required."
        ),
    ),
    EmailKind.EVENT_DUTIES: EmailPolicy(
        label="Event officer duties",
        required=False,
        audience=_O,
        includes=(
            "Attendance to validate after an event",
            "A guest headcount to record after an outreach event",
            "A requester sent feedback on an outreach request you handle",
            "A member asked to be marked present at your event",
            "You were made an event's organizer or alternate, or relieved of it",
            "An event request was assigned to you",
            "A member asked for a seat on an apparatus night you organize",
        ),
        rationale="The task also waits in the bell and on the event.",
    ),
    EmailKind.MEDICAL_SCREENING_DUTIES: EmailPolicy(
        label="Medical screening officer duties",
        required=False,
        audience=_O,
        includes=(
            "Physicals still without the doctor's answer after 30 days, and "
            "every 30 days after that",
            "Follow-up a member still owes once its date has come",
            "A clearance about to reach your hard limit while the member "
            "waits on the doctor",
        ),
        rationale="Compliance shows who is waiting on the doctor at any time.",
    ),
    EmailKind.SCHEDULING_DUTIES: EmailPolicy(
        label="Scheduling officer duties",
        required=False,
        audience=_O,
        includes=(
            "A member declined a shift",
            "Shift drafts finalized",
            "Attendance to validate after a shift",
            "Seats automatic shift generation could not fill",
            "A rig with upcoming shifts going out of service",
            "An outside-department shift waiting for approval",
            "Members in seats that need medical clearance who will not be "
            "cleared on the day (medical screening viewers)",
        ),
        rationale="The task also waits in the bell and on the schedule.",
    ),
    EmailKind.HISTORY_DUTIES: EmailPolicy(
        label="History clearance",
        required=False,
        audience=_O,
        includes=(
            "A history record is waiting for your clearance",
            "A record you submitted was cleared or returned",
            "The History clearance list changed (administrators)",
        ),
        rationale=(
            "History > Awaiting my clearance lists every record waiting on you, "
            "and the bell shows each notice either way."
        ),
    ),
    EmailKind.EVALUATION_DUTIES: EmailPolicy(
        label="Evaluation duties",
        required=False,
        audience=_O,
        includes=(
            "An evaluation you conduct, calibrate or approve is waiting on you",
            "A step you act on is due soon, or overdue",
            "A step is overdue on any evaluation (evaluation managers)",
            "An evaluation you conducted is final",
            "An evaluation you signed was amended",
            "A member responded to an evaluation you conducted, or as a manager",
        ),
        rationale=(
            "Reports > Evaluations lists every evaluation waiting on you, "
            "with its due date."
        ),
    ),
    EmailKind.TRAINING_DUTIES: EmailPolicy(
        label="Training officer duties",
        required=False,
        audience=_O,
        includes=(
            "Training sessions awaiting approval",
            "New provider course versions to map",
            "A new member not enrolled automatically for a missing prerequisite",
            "A member reaching a pipeline milestone you are notified of",
            "A member asking to be excused from a training session, or "
            "withdrawing the request",
        ),
        rationale=(
            "Pending approvals are also listed in Training, and unmapped "
            "courses under the provider's Mappings."
        ),
    ),
    EmailKind.TRAINING_OFFICER_MONTHLY_REPORT: EmailPolicy(
        label="Monthly training officer report",
        required=False,
        audience=_O,
        includes=(
            "On the 1st, the members out of compliance at the end of last "
            "month, those whose certifications lapse before the next report, "
            "and those back in compliance",
        ),
        rationale=(
            "Training > Compliance lists every member's standing at any time; "
            "the department can make this report required."
        ),
    ),
    EmailKind.CHIEF_TRAINING_ESCALATION: EmailPolicy(
        label="Chief's training escalation",
        required=False,
        audience=_O,
        includes=(
            "On the 1st, members out of compliance on a requirement for longer "
            "than its escalation limit, those who will pass it before the next "
            "email, and periodic requirements missed",
        ),
        rationale=(
            "Nothing else tells the chief a lapse has gone unaddressed, so the "
            "department is asked to make this required when it turns it on."
        ),
    ),
    EmailKind.ELECTION_ADMIN: EmailPolicy(
        label="Election administration",
        required=False,
        audience=_O,
        includes=(
            "Election rolled back or deleted",
            "Election results report sent automatically when voting closes",
        ),
        rationale=(
            "The same records are kept on the election. A report or "
            "eligibility summary an officer asks for is always sent."
        ),
    ),
    EmailKind.INVENTORY_DUTIES: EmailPolicy(
        label="Quartermaster duties",
        required=False,
        audience=_O,
        includes=(
            "A member asked for gear, or is returning some",
            "Low stock",
            "Shelf audit digest",
            "Gear due for retirement",
            "Supplies expiring or to restock",
            "Failed equipment checks",
        ),
        rationale="The bell carries the same alerts, and Inventory shows them.",
    ),
    EmailKind.MEMBERSHIP_ADMIN: EmailPolicy(
        label="Membership and store administration",
        required=False,
        audience=_O,
        includes=(
            "An applicant withdrew",
            "Property return summary",
            "Members waiting for a decision on their clearance to staff",
            "Member archived",
            "New store orders",
            "Google Workspace accounts needing attention (administrators)",
            "Records that differ from another application's (IT Manager)",
        ),
        rationale=(
            "The bell carries the same notices, and the records are kept in "
            "Membership and the store."
        ),
    ),
    EmailKind.MINUTES_ACTION_ITEMS: EmailPolicy(
        label="Action items from meetings and minutes",
        required=False,
        audience=_M,
        includes=(
            "Action items assigned to you when meeting minutes are approved",
            "Reminders before an action item is due and while it is overdue",
            "Reminders for action items recorded on a meeting",
        ),
        rationale=(
            "Action Items lists everything assigned to you, and due-date "
            "reminders continue on the bell."
        ),
    ),
    EmailKind.MINUTES_CIRCULATED: EmailPolicy(
        label="Meeting minutes circulated for review",
        required=False,
        audience=_M,
        includes=(
            "A notice that meeting minutes are ready to read and comment on "
            "before they are adopted",
        ),
        rationale=(
            "The minutes stay in Minutes, where members can read them and "
            "suggest changes; the email only says they are there."
        ),
    ),
    EmailKind.MINUTES_DUTIES: EmailPolicy(
        label="Secretary duties",
        required=False,
        audience=_O,
        includes=("A weekly list of open action items and who owns them",),
        rationale="Minutes > Action Items lists every open item.",
    ),
    EmailKind.FINANCE_DUTIES: EmailPolicy(
        label="Finance duties",
        required=False,
        audience=_O,
        includes=(
            "A budget request submitted for your review",
            "A purchase request, expense report or check request reaching an "
            "approval step that names you",
            "A large request waiting for a second approval you could give",
            "A budget amendment or reversal waiting for your confirmation",
        ),
        rationale=(
            "Finance Administration > Budgets and Finance Administration > "
            "Approvals list every request waiting."
        ),
    ),
    EmailKind.DOCUMENT_DUTIES: EmailPolicy(
        label="Document folder access",
        required=False,
        audience=_O,
        includes=(
            "A weekly list of document folders only full administrators can open",
        ),
        rationale="Documents lists the same folders to full administrators.",
    ),
    EmailKind.FUNDRAISING_DUTIES: EmailPolicy(
        label="Grants and fundraising reminders",
        required=False,
        audience=_O,
        includes=(
            "A grant compliance task coming due, due today or overdue",
            "A pledge coming due with money still outstanding",
            "Donor names waiting for review before a campaign can show them "
            "on the public website",
        ),
        rationale=(
            "Grants & Fundraising lists the same tasks and pledges with "
            "their due dates, and the Campaigns page shows the same count of "
            "names waiting."
        ),
    ),
}

# Where a member's per-kind choices live inside User.notification_preferences:
# {"email_kinds": {"shift_notices": false}}.
PREFERENCE_KEY = "email_kinds"
MASTER_SWITCH = "email_notifications"

# Where a department's own additions to the required list live, inside
# Organization.settings: {"email_policy": {"required_kinds": ["shift_notices"]}}.
ORG_SETTINGS_KEY = "email_policy"
ORG_REQUIRED_KEY = "required_kinds"

OPTIONAL_KINDS = frozenset(k for k, p in EMAIL_POLICIES.items() if not p.required)

DepartmentRequired = AbstractSet[EmailKind]


def department_required_kinds(organization: Any) -> FrozenSet[EmailKind]:
    """The optional kinds this department has made required for its members.

    Leadership can only move a kind from optional to required, never the
    reverse, so anything here that is not an optional kind is ignored — as is
    a malformed value, which must not start or stop anyone's email.
    Takes an Organization (or anything with ``settings``), or None.
    """
    settings = getattr(organization, "settings", None)
    if not isinstance(settings, Mapping):
        return frozenset()
    section = settings.get(ORG_SETTINGS_KEY)
    if not isinstance(section, Mapping):
        return frozenset()
    stored = section.get(ORG_REQUIRED_KEY)
    if not isinstance(stored, (list, tuple)):
        return frozenset()
    optional = {kind.value: kind for kind in OPTIONAL_KINDS}
    return frozenset(
        optional[v] for v in stored if isinstance(v, str) and v in optional
    )


def is_required(kind: EmailKind, department_required: DepartmentRequired) -> bool:
    """Required by the system, or by this department."""
    return EMAIL_POLICIES[kind].required or kind in department_required


def member_receives_email(
    preferences: Optional[Mapping[str, Any]],
    kind: EmailKind,
    department_required: DepartmentRequired,
) -> bool:
    """Whether a member with *preferences* is emailed a notice of *kind*.

    *department_required* is :func:`department_required_kinds` for the
    member's organization. It is a required argument on purpose: a sender that
    left it out would quietly let members opt out of an email their
    department made mandatory.

    The order of decisions is in the module docstring. A malformed preference
    is treated as no choice: a bad value in a JSON blob must not silently stop
    someone's email.
    """
    if is_required(kind, department_required):
        return True
    prefs = preferences if isinstance(preferences, Mapping) else {}
    if prefs.get(MASTER_SWITCH) is False:
        return False
    return member_choice(prefs, kind)


def member_choice(preferences: Optional[Mapping[str, Any]], kind: EmailKind) -> bool:
    """The member's own setting for an optional *kind*, ignoring the master
    switch and any department requirement — steps 2 to 4 of the order in the
    module docstring.

    This is what a per-kind toggle shows. It is kept separate so turning
    Email notifications off and on again restores every toggle as it was,
    and so a kind the department stops requiring returns to the member's own
    earlier choice.
    """
    policy = EMAIL_POLICIES[kind]
    if policy.required:
        return True
    prefs = preferences if isinstance(preferences, Mapping) else {}
    choices = prefs.get(PREFERENCE_KEY)
    if isinstance(choices, Mapping):
        choice = choices.get(kind.value)
        if isinstance(choice, bool):
            return choice
    if policy.legacy_preference and prefs.get(policy.legacy_preference) is False:
        return False
    return policy.default_on


_U = TypeVar("_U")


def recipients_for(
    users: Iterable[_U], kind: EmailKind, department_required: DepartmentRequired
) -> List[_U]:
    """The members of *users* who receive *kind*, in their original order.

    Takes anything with a ``notification_preferences`` attribute — ORM users
    or the lightweight rows some senders select.
    """
    return [
        user
        for user in users
        if member_receives_email(
            getattr(user, "notification_preferences", None), kind, department_required
        )
    ]


def clean_email_kind_choices(value: Any) -> dict:
    """Keep only choices a member may make: optional kinds, as booleans.

    A required kind cannot be switched off, so a stored ``false`` for one
    would only mislead whoever reads the blob next.
    """
    if not isinstance(value, Mapping):
        return {}
    optional = {kind.value for kind in OPTIONAL_KINDS}
    return {
        key: choice
        for key, choice in value.items()
        if key in optional and isinstance(choice, bool)
    }


@dataclass(frozen=True)
class MemberOptOuts:
    """What one member has turned off, for the administrators' opt-out view."""

    # The member's Email Notifications switch is off, which stops every
    # optional kind the department has not made required.
    email_notifications_off: bool
    # Optional kinds the member's own setting turns off, in the order of
    # EMAIL_POLICIES. Kept apart from the master switch because turning that
    # back on restores exactly these choices.
    turned_off: Sequence[EmailKind]

    @property
    def has_any(self) -> bool:
        return self.email_notifications_off or bool(self.turned_off)


def member_opt_outs(preferences: Optional[Mapping[str, Any]]) -> MemberOptOuts:
    """The member's own opt-outs, read the way :func:`member_choice` reads them.

    Department requirements are deliberately not applied: the view reports
    what the member chose, and :func:`not_emailed` says what that costs.
    """
    prefs = preferences if isinstance(preferences, Mapping) else {}
    return MemberOptOuts(
        email_notifications_off=prefs.get(MASTER_SWITCH) is False,
        turned_off=tuple(
            kind
            for kind in EMAIL_POLICIES
            if kind in OPTIONAL_KINDS and not member_choice(prefs, kind)
        ),
    )


def not_emailed(
    opt_outs: MemberOptOuts,
    kind: EmailKind,
    department_required: DepartmentRequired,
) -> bool:
    """Whether a member with *opt_outs* misses *kind*.

    The same answer as ``not member_receives_email`` for the preferences the
    opt-outs were read from; the opt-out view filters on it, so its counts
    agree with who the senders actually skip (CLAUDE.md pitfall #29).
    """
    if is_required(kind, department_required):
        return False
    return opt_outs.email_notifications_off or kind in opt_outs.turned_off
