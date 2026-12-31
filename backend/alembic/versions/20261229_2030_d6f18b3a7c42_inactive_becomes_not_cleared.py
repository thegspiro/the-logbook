"""Inactive and On Leave become clearance; Retired becomes Deceased

Owner decision 2026-12-27. Whether a member may staff is their clearance, not
their account status, so two statuses go and one is renamed:

- ``inactive``: active again (probationary where their standing is), and not
  cleared by an officer's decision. The reason recorded with the status is the
  note.
- ``leave``: active again. A leave record covering today, on the department's
  calendar, already says they are not cleared. Without one they are not cleared by an officer's decision, with
  a note asking for the leave's dates.
- ``retired``: ``deceased``, on the member and on the period of service it
  closed. (A living Life member who stepped away is ``users.retired_on``.)

Suspended, dropped and archived members are not touched. The holds carry the
causes ``converted_inactive`` and ``converted_leave``, and are on the
officers' clearance page like any other, which is the list to review. Each
converted member is in the audit log. Nobody is emailed.

ID cards follow: one the system suspended for an Inactive member works again,
and a deceased member's is suspended. A deceased member's Google or Microsoft
account is queued for suspension, as marking somebody Deceased in the app does;
the scheduled job carries it out. Saved settings that name a removed
status are rewritten: message audiences, reimbursement gates, saved reports
and the administration page's chosen numbers.

Idempotent: a second run finds nobody on the old statuses.

The downgrade puts members still held by a conversion back on Inactive or On
Leave, and Deceased back to Retired. A member an officer has cleared since, or
whose leave record already covered them, stays active. Rewritten settings
stay as they are, and so do accounts already queued for suspension: Retired
does not say whether the department wants them back.

Revision ID: d6f18b3a7c42
Revises: 2d8f5a1c7e93
Create Date: 2026-12-29 20:30:00.000000

"""

import json
import time
import uuid
from datetime import date, datetime
from typing import Any, Callable, Optional, Sequence, Union
from zoneinfo import ZoneInfo

import sqlalchemy as sa
from alembic import op

revision: str = "d6f18b3a7c42"
down_revision: Union[str, None] = "2d8f5a1c7e93"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_KEPT = (
    "active",
    "suspended",
    "probationary",
    "dropped_voluntary",
    "dropped_involuntary",
    "archived",
)
_BEFORE = _KEPT + ("inactive", "leave", "retired")
_AFTER = _KEPT + ("deceased",)

_INACTIVE = "converted_inactive"
_LEAVE = "converted_leave"
_NOTES = {
    _INACTIVE: "Was Inactive before clearance to staff replaced that status.",
    _LEAVE: (
        "Was On Leave with no leave of absence on file. Record the leave's "
        "dates, then clear this."
    ),
}
_CARD_REASON = "Suspended automatically: the card holder is no longer an active member"


_DEFAULT_TIMEZONE = "America/New_York"


def _run(sql: str, **params: Any) -> Any:
    return op.get_bind().execute(sa.text(sql), params)


def _has(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def _set_statuses(values: Sequence[str]) -> None:
    listed = ", ".join(f"'{value}'" for value in values)
    op.execute(
        sa.text(
            f"ALTER TABLE users MODIFY status ENUM({listed}) "
            "NOT NULL DEFAULT 'active'"
        )
    )


def _loads(value: Any) -> Any:
    if isinstance(value, (str, bytes)):
        try:
            return json.loads(value)
        except ValueError:
            return None
    return value


def _probationary_tiers() -> dict[str, set[str]]:
    """Each department's own tiers that count as probationary."""
    found: dict[str, set[str]] = {}
    for org_id, raw in _run("SELECT id, settings FROM organizations"):
        settings = _loads(raw)
        section = (
            settings.get("membership_tiers") if isinstance(settings, dict) else None
        )
        tiers = section.get("tiers") if isinstance(section, dict) else None
        if not isinstance(tiers, list):
            continue
        found[org_id] = {
            str(tier.get("id")).strip().lower()
            for tier in tiers
            if isinstance(tier, dict)
            and str(tier.get("ranks_as") or "").strip().lower() == "probationary"
        }
    return found


def _todays() -> dict[str, date]:
    """Each department's own date, which the database's can be a day off."""
    found: dict[str, date] = {}
    for org_id, name in _run("SELECT id, timezone FROM organizations"):
        try:
            zone = ZoneInfo(name or _DEFAULT_TIMEZONE)
        except Exception:
            # Typed by hand once, so it can be nonsense; the app falls back too.
            zone = ZoneInfo(_DEFAULT_TIMEZONE)
        found[org_id] = datetime.now(zone).date()
    return found


def _audit(
    organization_id: str,
    user_id: str,
    before: str,
    after: str,
    event_type: str = "member_status_converted",
) -> None:
    # Left unsealed, as every audit row is when written: the sealer gives it
    # its place in the chain.
    _run(
        "INSERT INTO audit_logs (timestamp, timestamp_nanos, event_type, "
        "event_category, severity, organization_id, event_data) VALUES "
        "(UTC_TIMESTAMP(), :nanos, :event_type, 'user_management', 'info', "
        ":org, :data)",
        nanos=time.time_ns(),
        event_type=event_type,
        org=organization_id,
        data=json.dumps(
            {
                "target_user_id": user_id,
                "previous_status": before,
                "new_status": after,
                "migration": revision,
            }
        ),
    )


def _hold(organization_id: str, user_id: str, cause: str, reason: Any) -> None:
    key = f"{user_id}:officer_decision:"
    if _run(
        "SELECT 1 FROM staffing_holds WHERE open_key = :key", key=key
    ).scalar_one_or_none():
        # An officer has already said so, and why.
        return
    note = reason if cause == _INACTIVE else None
    if not note:
        from app.core.security import encrypt_data

        note = encrypt_data(_NOTES[cause])
    # A stored reason is copied as it stands: both columns hold the same kind
    # of ciphertext, so nothing has to be decrypted here.
    _run(
        "INSERT INTO staffing_holds (id, organization_id, user_id, reason, "
        "state, cause, open_key, note, effective_at) VALUES (:id, :org, :user, "
        "'officer_decision', 'in_effect', :cause, :key, :note, UTC_TIMESTAMP())",
        id=str(uuid.uuid4()),
        org=organization_id,
        user=user_id,
        cause=cause,
        key=key,
        note=note,
    )


def _rewrite(
    table: str, column: str, convert: Callable[[Any], Any], where: str = ""
) -> None:
    """Rewrite one JSON column wherever ``convert`` changes the value."""
    if not _has(table):
        return
    for row_id, raw in _run(f"SELECT id, {column} FROM {table} {where}").fetchall():
        value = _loads(raw)
        changed = convert(value)
        if changed != value:
            _run(
                f"UPDATE {table} SET {column} = :value WHERE id = :id",
                value=json.dumps(changed),
                id=row_id,
            )


def _without_removed(statuses: Any) -> Any:
    if not isinstance(statuses, list):
        return statuses
    return [status for status in statuses if status not in ("inactive", "leave")]


def _gates(gates: Any) -> Any:
    gate = gates.get("allowed_statuses") if isinstance(gates, dict) else None
    if not isinstance(gate, dict) or not isinstance(gate.get("value"), list):
        return gates
    kept = _without_removed(gate["value"])
    if kept != gate["value"] and "active" not in kept:
        # The members it named are active now, so it goes on admitting them.
        kept.append("active")
    return {**gates, "allowed_statuses": {**gate, "value": kept}}


def _report_filters(filters: Any) -> Any:
    if not isinstance(filters, dict):
        return filters
    renamed = {"inactive": "active", "leave": "active", "retired": "deceased"}
    status = filters.get("status")
    if not isinstance(status, str) or status not in renamed:
        return filters
    return {**filters, "status": renamed[status]}


def _hub_numbers(before: str, after: str) -> Callable[[Any], Any]:
    def convert(keys: Any) -> Any:
        if not isinstance(keys, list):
            return keys
        return [after if key == before else key for key in keys]

    return convert


def _cards(where: str, *, suspend: bool) -> None:
    if not _has("nfc_tags"):
        return
    if suspend:
        _run(
            "UPDATE nfc_tags t JOIN users u ON u.id = t.user_id SET "
            "t.status = 'suspended', t.auto_suspended = 1, "
            "t.revoked_at = UTC_TIMESTAMP(), t.revoked_reason = :reason "
            f"WHERE t.status = 'active' AND {where}",
            reason=_CARD_REASON,
        )
        return
    _run(
        "UPDATE nfc_tags t JOIN users u ON u.id = t.user_id SET "
        "t.status = 'active', t.auto_suspended = 0, t.revoked_at = NULL, "
        "t.revoked_reason = NULL "
        f"WHERE t.status = 'suspended' AND t.auto_suspended = 1 AND {where}"
    )


def _queue_directory_suspensions() -> None:
    """What the app does when a member is marked Deceased, for those who were
    Retired: raw SQL does not run its listener, and a department could have
    chosen to leave a retired member's account alone."""
    if not _has("directory_account_provisions"):
        return
    _run(
        "UPDATE directory_account_provisions p JOIN users u ON u.id = p.user_id "
        "AND u.organization_id = p.organization_id SET p.suspension_wanted = 1, "
        "p.suspension_settled = 0, p.suspension_error = NULL, "
        "p.suspension_requested_at = UTC_TIMESTAMP() "
        "WHERE u.status = 'retired' AND p.suspension_wanted = 0 "
        "AND p.status IN ('created', 'linked_existing')"
    )


def _statuses_in_use() -> Optional[str]:
    if not _has("users"):
        return None
    return str(
        _run(
            "SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE "
            "TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' "
            "AND COLUMN_NAME = 'status'"
        ).scalar_one()
    )


def upgrade() -> None:
    column = _statuses_in_use()
    if column is None or "'inactive'" not in column:
        return
    _set_statuses(_BEFORE + ("deceased",))

    # Before the status changes: which cards come back is read off it.
    _cards("u.status = 'inactive'", suspend=False)
    _cards("u.status = 'retired'", suspend=True)
    _queue_directory_suspensions()

    probationary = _probationary_tiers()
    todays = _todays()
    members = _run(
        "SELECT id, organization_id, status, member_status, "
        "status_change_reason, deleted_at FROM users "
        "WHERE status IN ('inactive', 'leave', 'retired')"
    ).fetchall()
    for user_id, org_id, status, standing, reason, deleted_at in members:
        if status == "retired":
            after = "deceased"
        else:
            standing = (standing or "").strip().lower()
            on_probation = standing == "probationary" or standing in probationary.get(
                org_id, set()
            )
            after = "probationary" if on_probation else "active"
        _run("UPDATE users SET status = :after WHERE id = :id", after=after, id=user_id)
        _audit(org_id, user_id, status, after)
        if status == "retired" or deleted_at is not None:
            continue
        if status == "inactive":
            _hold(org_id, user_id, _INACTIVE, reason)
        elif not _run(
            "SELECT 1 FROM member_leaves_of_absence WHERE user_id = :id "
            "AND active = 1 AND start_date <= :today "
            "AND (end_date IS NULL OR end_date >= :today) LIMIT 1",
            id=user_id,
            today=todays[org_id],
        ).scalar_one_or_none():
            _hold(org_id, user_id, _LEAVE, None)

    if _has("member_service_periods"):
        _run(
            "UPDATE member_service_periods SET separation_status = 'deceased' "
            "WHERE separation_status = 'retired'"
        )
    _rewrite("department_messages", "target_statuses", _without_removed)
    _rewrite("reimbursement_request_types", "gates", _gates)
    _rewrite(
        "saved_reports",
        "filters",
        _report_filters,
        "WHERE report_type = 'member_roster'",
    )
    _rewrite(
        "admin_hub_metric_preferences",
        "metric_keys",
        _hub_numbers("inactive_members", "not_cleared_members"),
    )
    _set_statuses(_AFTER)


def downgrade() -> None:
    column = _statuses_in_use()
    if column is None or "'deceased'" not in column:
        return
    _set_statuses(_BEFORE + ("deceased",))
    held = _run(
        "SELECT h.id, h.cause, u.id, u.organization_id, u.status "
        "FROM staffing_holds h JOIN users u ON u.id = h.user_id "
        "WHERE h.state = 'in_effect' AND h.cause IN (:inactive, :on_leave) "
        "AND u.status IN ('active', 'probationary')",
        inactive=_INACTIVE,
        on_leave=_LEAVE,
    ).fetchall()
    for hold_id, cause, user_id, org_id, status in held:
        before = "inactive" if cause == _INACTIVE else "leave"
        _run("UPDATE users SET status = :s WHERE id = :id", s=before, id=user_id)
        _run("DELETE FROM staffing_holds WHERE id = :id", id=hold_id)
        _audit(org_id, user_id, status, before)
    _cards("u.status = 'inactive'", suspend=True)
    _cards("u.status = 'deceased'", suspend=False)
    _run("UPDATE users SET status = 'retired' WHERE status = 'deceased'")
    if _has("member_service_periods"):
        _run(
            "UPDATE member_service_periods SET separation_status = 'retired' "
            "WHERE separation_status = 'deceased'"
        )
    _rewrite(
        "admin_hub_metric_preferences",
        "metric_keys",
        _hub_numbers("not_cleared_members", "inactive_members"),
    )
    _set_statuses(_BEFORE)
