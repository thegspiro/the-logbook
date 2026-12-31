"""What a suspension stops a member from doing, as the department decided.

A suspended member is not a current member (``ACTIVE_ACCOUNT_STATUSES``), and
by default a suspension stops everything: signing in, attending training and
events, and being scheduled for shifts. A department can relax each of the
three separately in ``settings["suspension"]`` (owner decision 2026-12-16).
Every switch defaults to off, so a department that never opens the screen
keeps exactly the behaviour it had before the switches existed.

Only ``SUSPENDED`` is affected. Dropped, deceased and archived accounts keep
every restriction they had. A leave of absence is not a suspension and does not
borrow these switches: it is a clearance question (staffing_clearance_service).

A suspended member who may sign in does not keep the permissions of their
positions or rank: see ``SUSPENDED_MEMBER_PERMISSIONS`` and
``app.api.dependencies._collect_user_permissions``. The switch lets them reach
their own records, not act as an officer.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping, Optional, Tuple

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, UserStatus

SETTINGS_KEY = "suspension"

#: What a suspended member who may sign in can open: their own profile and
#: records, and the read-only screens those records live on. Narrower than the
#: plain-member baseline on purpose: the directory (``members.view``),
#: requests, orders and sign-ups are participation, which a suspension exists
#: to pause.
#:
#: ``finance.request`` is here so the member can still see the finance
#: requests they submitted (owner decision 2026-12-18): it is the grant every
#: finance request page reads, and those pages show a holder only their own
#: requests. The grant also opens reads that are not the member's own records
#: (restricted funds and their balances, the department's approval rules and
#: approvers, budget lines), so for a suspended member it reaches only the
#: handlers in ``SUSPENDED_FINANCE_READS``; see ``suspended_request_allowed``.
#: Filing a new one stays impossible, because every change a suspended member
#: makes is refused in ``get_current_user`` unless its endpoint is in
#: ``SUSPENDED_WRITE_ENDPOINTS``, and no finance endpoint is.
#:
#: ``scheduling.swap`` is the one non-view grant, because trading is governed
#: by the shifts switch rather than by a permission: the swap endpoints check
#: the grant first, and taking a seat then goes through the eligibility and
#: assignment checks that read the switch. Without it a department that
#: allows suspended members to work shifts would still see their trades
#: refused, and with the switch off a trade still cannot seat them.
SUSPENDED_MEMBER_PERMISSIONS = frozenset(
    {
        "organization.view",
        "documents.view",
        "events.view",
        "training.view",
        "scheduling.view",
        "scheduling.swap",
        "finance.request",
    }
)


#: The only changes a suspended member who may sign in can make, named by the
#: endpoint function that handles them. Every other POST, PUT, PATCH or DELETE
#: under ``/api/v1`` is refused in ``get_current_user`` (owner decision
#: 2026-12-16, "own records only"). Reducing permissions alone does not achieve
#: that: many routes act on a bare sign-in, a position, a rank or a name on a
#: record, and a review of this change kept finding more of them. Refusing by
#: default means a route added later stays closed to a suspended member until
#: someone decides otherwise.
#:
#: Named by function, not by URL template: the request's own route reports
#: only the template local to its router (``/{event_id}/rsvp``), and a function
#: cannot be reached through a crafted path. Each entry decides the suspended
#: case itself, through the events or shifts switch, or concerns only the
#: member's own account. Everything in the auth endpoints (signing out, the
#: password, a second factor) is allowed by module.
_EVENTS = "app.api.v1.endpoints.events"
_SCHEDULING = "app.api.v1.endpoints.scheduling"
_NOTIFICATIONS = "app.api.v1.endpoints.notifications"
SUSPENDED_WRITE_ENDPOINTS = frozenset(
    {
        # Events switch: create_or_update_rsvp and self_check_in decide.
        f"{_EVENTS}.create_or_update_rsvp",
        f"{_EVENTS}.rsvp_to_series",
        f"{_EVENTS}.self_check_in",
        # Shifts switch: seat validation, eligibility and the check-in,
        # waitlist and time-off gates decide. Leaving is always allowed.
        f"{_SCHEDULING}.signup_for_shift",
        f"{_SCHEDULING}.withdraw_from_shift",
        f"{_SCHEDULING}.join_shift_waitlist",
        f"{_SCHEDULING}.leave_shift_waitlist",
        f"{_SCHEDULING}.member_check_in",
        f"{_SCHEDULING}.member_check_out",
        f"{_SCHEDULING}.create_swap_request",
        f"{_SCHEDULING}.pick_up_open_swap",
        f"{_SCHEDULING}.respond_to_swap_offer",
        f"{_SCHEDULING}.cancel_swap_request",
        f"{_SCHEDULING}.create_time_off_request",
        f"{_SCHEDULING}.cancel_time_off_request",
        f"{_SCHEDULING}.confirm_assignment",
        f"{_SCHEDULING}.decline_assignment",
        # A recurring claim: the endpoint checks the shifts switch, and each
        # date goes through the ordinary seat validation. Ending one's own is
        # allowed, as leaving a seat is.
        f"{_SCHEDULING}.create_standing_shift",
        f"{_SCHEDULING}.end_standing_shift",
        # Stopping a timer already running records the time worked, as
        # checking out does. Starting one is not allowed.
        f"{_SCHEDULING}.end_pre_shift_work",
        # The member's own inbox and devices.
        f"{_NOTIFICATIONS}.mark_my_category_read",
        f"{_NOTIFICATIONS}.mark_all_my_notifications_read",
        f"{_NOTIFICATIONS}.mark_my_notification_read",
        f"{_NOTIFICATIONS}.toggle_my_notification_pin",
        f"{_NOTIFICATIONS}.subscribe_to_push",
        f"{_NOTIFICATIONS}.unsubscribe_from_push",
        # Reads by POST, so the key stays out of URLs and logs: an anonymous
        # suggestion's author reading it, and its files, by follow-up key.
        "app.api.v1.endpoints.suggestions.lookup_by_key",
        "app.api.v1.endpoints.suggestions.download_attachment_by_key",
        # The browser's own error reports.
        "app.api.v1.endpoints.error_logs.log_error",
    }
)
_AUTH_MODULE = "app.api.v1.endpoints.auth"

#: The finance endpoint modules a suspended member's ``finance.request`` opens.
#: Every read in them is refused to a suspended member unless its handler is
#: in ``SUSPENDED_FINANCE_READS``, so a read added later stays closed until
#: someone decides it shows only the member's own records.
_FINANCE = "app.api.v1.endpoints.finance"
_REIMBURSEMENT = "app.api.v1.endpoints.reimbursement_requests"
SUSPENDED_FINANCE_MODULES = frozenset({_FINANCE, _REIMBURSEMENT})

#: The finance reads that show the member only their own records: the
#: requests they raised, the files attached to them, and their own dues.
SUSPENDED_FINANCE_READS = frozenset(
    {
        f"{_FINANCE}.list_my_dues_endpoint",
        f"{_FINANCE}.list_purchase_requests",
        f"{_FINANCE}.get_purchase_request",
        f"{_FINANCE}.download_purchase_request_receipt",
        f"{_FINANCE}.list_expense_reports",
        f"{_FINANCE}.get_expense_report",
        f"{_FINANCE}.download_expense_line_item_receipt",
        f"{_FINANCE}.list_check_requests",
        f"{_FINANCE}.get_check_request",
        f"{_FINANCE}.download_check_request_receipt",
        f"{_FINANCE}.list_advances",
        f"{_FINANCE}.get_advance",
        f"{_REIMBURSEMENT}.list_reimbursement_requests",
        f"{_REIMBURSEMENT}.get_reimbursement_request",
        f"{_REIMBURSEMENT}.download_reimbursement_document",
    }
)

#: The suspended set as a document folder's restriction reads it. A folder
#: restricted to ``finance.request`` holds the department's finance files, not
#: the member's own requests, so the grant does not open it.
SUSPENDED_FOLDER_PERMISSIONS = SUSPENDED_MEMBER_PERMISSIONS - {"finance.request"}
_READ_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

SUSPENDED_READ_ONLY = (
    "Your membership is suspended. You can view your own records, but not "
    "make changes."
)


def endpoint_name(endpoint: Any) -> str:
    """``module.qualname`` of a route's endpoint function, or ``""``."""
    module = getattr(endpoint, "__module__", None)
    qualname = getattr(endpoint, "__qualname__", None)
    if not module or not qualname:
        return ""
    return f"{module}.{qualname}"


def suspended_write_allowed(method: str, endpoint: Any) -> bool:
    """Whether a suspended member's request may go ahead.

    ``endpoint`` is the matched route's handler (``scope["endpoint"]``).
    """
    if method.upper() in _READ_METHODS:
        return True
    name = endpoint_name(endpoint)
    # An unidentifiable handler is not given the benefit of the doubt. Nor is
    # a public route reached signed in: this gate runs only once a request
    # has resolved to the suspended account, and a public form that reads
    # its submitter (``get_optional_current_user``) would otherwise record
    # them as a member, RSVP included, past the events switch. Anonymous
    # public requests never reach here.
    if not name:
        return False
    if name.startswith(_AUTH_MODULE + "."):
        return True
    return name in SUSPENDED_WRITE_ENDPOINTS


def suspended_request_allowed(method: str, endpoint: Any) -> bool:
    """Whether a suspended member's request may go ahead, reads included.

    Changes are decided by ``suspended_write_allowed``. A read is allowed
    everywhere but the finance modules, where only ``SUSPENDED_FINANCE_READS``
    are.
    """
    if not suspended_write_allowed(method, endpoint):
        return False
    if method.upper() not in _READ_METHODS:
        return True
    name = endpoint_name(endpoint)
    module = name.rsplit(".", 1)[0] if name else ""
    if module in SUSPENDED_FINANCE_MODULES:
        return name in SUSPENDED_FINANCE_READS
    return True


@dataclass(frozen=True)
class SuspensionPolicy:
    """The three department switches. All ``False`` is today's behaviour."""

    may_sign_in: bool = False
    may_attend_events: bool = False
    may_work_shifts: bool = False

    @classmethod
    def from_settings(cls, settings: Optional[Mapping[str, Any]]) -> "SuspensionPolicy":
        """Read the policy from an organization's stored settings.

        Settings are free-form JSON. Anything other than a literal ``True``
        reads as off, so a malformed value fails closed to the default rather
        than opening a door the department did not open.
        """
        if not isinstance(settings, Mapping):
            return cls()
        section = settings.get(SETTINGS_KEY)
        if not isinstance(section, Mapping):
            return cls()
        return cls(
            may_sign_in=section.get("may_sign_in") is True,
            may_attend_events=section.get("may_attend_events") is True,
            may_work_shifts=section.get("may_work_shifts") is True,
        )

    @classmethod
    def for_org(cls, org: Any) -> "SuspensionPolicy":
        """The policy of an ``Organization`` row, or of a stub with no settings."""
        return cls.from_settings(getattr(org, "settings", None))

    def event_statuses(self) -> Tuple[UserStatus, ...]:
        """Account statuses that may be invited to and attend events."""
        return _with_suspended(self.may_attend_events)

    def shift_statuses(self) -> Tuple[UserStatus, ...]:
        """Account statuses that may be scheduled for shifts."""
        return _with_suspended(self.may_work_shifts)


def _with_suspended(allowed: bool) -> Tuple[UserStatus, ...]:
    if allowed:
        return (*ACTIVE_ACCOUNT_STATUSES, UserStatus.SUSPENDED)
    return tuple(ACTIVE_ACCOUNT_STATUSES)


def authority_positions(user: Any) -> list:
    """The positions that give ``user`` authority over anyone else's records.

    None while suspended: a check that reads positions directly, rather than
    through permissions, must use this so a suspension reaches it as well.
    """
    if is_suspended(user):
        return []
    return list(getattr(user, "positions", None) or [])


def status_value(user: Any) -> Optional[str]:
    """A member's status as a plain string, whether stored as enum or string."""
    raw = getattr(user, "status", None)
    if raw is None:
        return None
    return str(getattr(raw, "value", raw))


def is_suspended(user: Any) -> bool:
    """Whether ``user`` is a live (not deleted) suspended account."""
    return status_value(user) == UserStatus.SUSPENDED.value and not getattr(
        user, "deleted_at", None
    )


async def load_suspension_policy(
    db: AsyncSession, organization_id: Any
) -> SuspensionPolicy:
    """Read one organization's policy.

    ``Session.get`` rather than a query: the organization row is usually
    already in the session's identity map by the time a gate asks, so most
    reads cost no round trip at all.
    """
    org = await db.get(Organization, str(organization_id))
    return SuspensionPolicy.for_org(org)


async def may_sign_in(db: AsyncSession, user: Any) -> bool:
    """Whether ``user``'s account may hold a session.

    Current members always may. A suspended member may only when their
    department has switched it on; the settings are read only in that case, so
    every other sign-in pays nothing for the check.
    """
    if user is None:
        return False
    if user.is_active:
        return True
    if not is_suspended(user):
        return False
    policy = await load_suspension_policy(db, user.organization_id)
    return policy.may_sign_in


# Every code ``sign_in_refusal`` can answer.
SIGN_IN_REFUSALS = ("suspended", "membership_ended", "inactive")


def sign_in_refusal(user: Any) -> Tuple[str, str]:
    """Why ``may_sign_in`` said no: a code for a redirect, and the sentence.

    Only ever told to somebody who has proved who they are, with the right
    password or their identity provider. Anybody else gets the same answer as
    for a wrong password, so an address cannot be tested for a former member.
    """
    status = status_value(user)
    if status == UserStatus.SUSPENDED.value:
        return (
            "suspended",
            "Your membership is suspended, so you cannot sign in. Contact your "
            "department with any questions.",
        )
    if status in (
        UserStatus.DROPPED_VOLUNTARY.value,
        UserStatus.DROPPED_INVOLUNTARY.value,
        UserStatus.ARCHIVED.value,
    ):
        return (
            "membership_ended",
            "Your membership has ended, so you cannot sign in. Contact your "
            "department with any questions.",
        )
    # Deceased as well: whoever is reading this is not the member.
    return "inactive", "This account is closed. Contact your department."


async def may_attend_events(db: AsyncSession, user: Any) -> bool:
    """Whether ``user`` may RSVP to, be added to, or check in to an event.

    Only the suspended case is decided here. Every other status keeps the
    rules its callers already apply.
    """
    if not is_suspended(user):
        return True
    policy = await load_suspension_policy(db, user.organization_id)
    return policy.may_attend_events


async def may_work_shifts(db: AsyncSession, user: Any) -> bool:
    """Whether ``user`` may take part in shifts: sign up, check in, ask for time off.

    Only the suspended case is decided here, as for ``may_attend_events``.
    """
    if not is_suspended(user):
        return True
    policy = await load_suspension_policy(db, user.organization_id)
    return policy.may_work_shifts


SUSPENDED_FROM_SHIFTS = (
    "This member is suspended, and the department does not allow suspended "
    "members to work shifts."
)

SUSPENDED_FROM_EVENTS = (
    "This member is suspended, and the department does not allow suspended "
    "members to attend training or events."
)
