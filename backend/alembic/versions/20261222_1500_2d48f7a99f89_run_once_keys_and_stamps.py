"""Run-once keys and sent stamps the owner approved for 1.0

What each step closes, by its entry in docs/KNOWN_LIMITATIONS.md:

* FIN2-4 — ``uq_member_dues_schedule_user``: a schedule bills a member once.
* ELEC2-48 — ``uq_candidates_election_user_position``: a member stands once
  for a position.
* ELEC2-31 — ``manual_ballot_batches.client_batch_key``, unique per election.
* SCH2-41 — ``external_shift_hours.client_request_id``, unique per member.
* EC2-21 — ``uq_shift_equip_check_item_line``: one result per checklist line.
* MM6-22 — ``reminder_bell_on`` on both action item tables, and
  ``assignment_emailed_to`` / ``assignment_emailed_at`` on minutes items.
* SEC7-6 — ``ip_exception_audit_log.performed_by`` may be NULL, for the daily
  expiry sweep.
* DOC2-28 — every organization without a Medical Screening system folder gets
  one, at the top of its library.

**Rows already stored are settled before each key (pitfall #35):**

* Candidates. The row holding votes is kept, else the oldest. An extra with no
  votes is deleted, after its acceptance and statement are carried over where
  the kept row has none. An extra that holds votes stays, because a vote's
  signature names its candidate: it loses its member link and is marked as
  merged into the kept row, which is how the count already treats two
  spellings of one write-in, so its votes count for the kept candidate. It
  stops being an accepted candidate, so no ballot offers it again. One ballot
  that picked both counts once; paper votes name no ballot, so a sheet that
  picked both still counts twice, and an officer who finds one voids and
  re-enters that batch.
* Check results. The failing row is kept over a passing one, and an answered
  row over an unanswered one, then the newest: two people disagreeing about a
  safety item is settled as a fault. Photos and differing notes on the others
  are carried onto it, and the others are deleted. A check stored as passed
  that now holds a fault is restated as failed, and its apparatus flagged
  unless a check finished later settled the matter.
* Dues. An extra nothing was ever paid, waived or linked to is deleted. If two
  rows for one member and schedule both carry money, the upgrade stops and
  names them: how to merge payments is a treasurer's decision, not this
  migration's.

The deletions are not undone by the downgrade, which drops the keys and
columns. It leaves the Medical Screening folders in place, since a department
may have filed documents in one, and it leaves ``performed_by`` nullable once
the sweep has written a NULL there.

Every step is guarded on existence (pitfall #26) and safe to run twice.

Revision ID: 2d48f7a99f89
Revises: 58196fa56cd7
Create Date: 2026-12-22 15:00:00.000000

"""

import json
from typing import Any, Sequence, Union
from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision: str = "2d48f7a99f89"
down_revision: Union[str, None] = "58196fa56cd7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UNIQUE_KEYS = (
    ("member_dues", "uq_member_dues_schedule_user", ["dues_schedule_id", "user_id"]),
    (
        "candidates",
        "uq_candidates_election_user_position",
        ["election_id", "user_id", "position"],
    ),
    (
        "manual_ballot_batches",
        "uq_manual_ballot_batches_client_key",
        ["election_id", "client_batch_key"],
    ),
    (
        "external_shift_hours",
        "uq_external_shift_hours_client_request",
        ["user_id", "client_request_id"],
    ),
    (
        "shift_equipment_check_items",
        "uq_shift_equip_check_item_line",
        ["check_id", "template_item_id"],
    ),
)

NEW_COLUMNS = (
    ("manual_ballot_batches", "client_batch_key", sa.String(64)),
    ("external_shift_hours", "client_request_id", sa.String(64)),
    ("meeting_action_items", "reminder_bell_on", sa.Date()),
    ("minutes_action_items", "reminder_bell_on", sa.Date()),
    ("minutes_action_items", "assignment_emailed_to", sa.String(36)),
    ("minutes_action_items", "assignment_emailed_at", sa.DateTime(timezone=True)),
)

EMAILED_TO_FK = "fk_minutes_action_items_assignment_emailed_to"
FAILING = ("fail", "out_of_service")

# Frozen copy of the folder's definition on the day this was written.
FOLDER = {
    "slug": "medical-screening",
    "name": "Medical Screening",
    "description": "Blank forms and handouts for physicals (no member results)",
    "sort_order": 14,
    "icon": "stethoscope",
    "color": "text-sky-400",
    "visibility": "organization",
}


def _has_table(table: str) -> bool:
    return sa.inspect(op.get_bind()).has_table(table)


def _columns(table: str) -> set:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _has_unique(table: str, name: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    names = {c["name"] for c in inspector.get_unique_constraints(table)}
    names |= {i["name"] for i in inspector.get_indexes(table) if i.get("unique")}
    return name in names


def _rows(sql: str, **params: Any) -> list:
    return list(op.get_bind().execute(sa.text(sql), params).mappings().all())


def _run(sql: str, **params: Any) -> None:
    op.get_bind().execute(sa.text(sql), params)


def _settle_dues() -> None:
    if not _has_table("member_dues"):
        return
    # A row counts as used once money, a waiver or a Zeffy payment touches it.
    used = "(d.amount_paid <> 0 OR d.waived_at IS NOT NULL"
    if _has_table("dues_payments"):
        used += (
            " OR EXISTS (SELECT 1 FROM dues_payments p WHERE p.member_dues_id = d.id)"
        )
    if _has_table("zeffy_payments") and "member_dues_id" in _columns("zeffy_payments"):
        used += (
            " OR EXISTS (SELECT 1 FROM zeffy_payments z WHERE z.member_dues_id = d.id)"
        )
    used += ")"
    clashes = []
    for group in _rows(
        "SELECT dues_schedule_id AS s, user_id AS u FROM member_dues "
        "GROUP BY dues_schedule_id, user_id HAVING COUNT(*) > 1"
    ):
        rows = _rows(
            f"SELECT d.id, {used} AS used FROM member_dues d "
            "WHERE d.dues_schedule_id = :s AND d.user_id = :u "
            "ORDER BY d.created_at, d.id",
            s=group["s"],
            u=group["u"],
        )
        touched = [r["id"] for r in rows if r["used"]]
        if len(touched) > 1:
            clashes.append(", ".join(touched))
            continue
        keep = touched[0] if touched else rows[0]["id"]
        for row in rows:
            if row["id"] != keep:
                _run("DELETE FROM member_dues WHERE id = :id", id=row["id"])
    if clashes:
        raise RuntimeError(
            "member_dues holds more than one paid or waived record for the same "
            "member and schedule. Move the payments onto one record, delete the "
            "other, and start the upgrade again. Records: " + "; ".join(clashes)
        )


def _settle_candidates() -> None:
    if not _has_table("candidates"):
        return
    votes = (
        "(SELECT COUNT(*) FROM votes v WHERE v.candidate_id = c.id)"
        if _has_table("votes")
        else "0"
    )
    for group in _rows(
        "SELECT election_id AS e, user_id AS u, position AS p FROM candidates "
        "WHERE user_id IS NOT NULL AND position IS NOT NULL "
        "GROUP BY election_id, user_id, position HAVING COUNT(*) > 1"
    ):
        rows = _rows(
            f"SELECT c.id, c.accepted, c.statement, {votes} AS votes "
            "FROM candidates c WHERE c.election_id = :e AND c.user_id = :u "
            "AND c.position = :p ORDER BY c.created_at, c.id",
            e=group["e"],
            u=group["u"],
            p=group["p"],
        )
        keep = next((r for r in rows if r["votes"]), rows[0])
        extras = [r for r in rows if r["id"] != keep["id"]]
        _run(
            "UPDATE candidates SET accepted = :a, statement = :s, "
            "merged_into_candidate_id = NULL WHERE id = :id",
            a=any(r["accepted"] for r in rows),
            s=next((r["statement"] for r in [keep, *extras] if r["statement"]), None),
            id=keep["id"],
        )
        for extra in extras:
            # Anything already merged into the extra follows it.
            _run(
                "UPDATE candidates SET merged_into_candidate_id = :k "
                "WHERE merged_into_candidate_id = :id",
                k=keep["id"],
                id=extra["id"],
            )
            if extra["votes"]:
                _run(
                    "UPDATE candidates SET user_id = NULL, accepted = 0, "
                    "merged_into_candidate_id = :k WHERE id = :id",
                    k=keep["id"],
                    id=extra["id"],
                )
            else:
                _run("DELETE FROM candidates WHERE id = :id", id=extra["id"])


def _photo_list(value: Any) -> list:
    loaded = json.loads(value) if isinstance(value, (str, bytes)) else value
    return loaded if isinstance(loaded, list) else []


def _restate_check(check_id: str) -> None:
    """Fail a check that was stored as passed and holds a fault that was kept.

    Reports read the stored outcome, so a check whose passing completion was
    saved last would go on counting as a pass beside the fault. Every other
    total stays as the crew's own completion stored it, because the rows left
    cannot say which of them it counted. A line since taken off the checklist
    (``template_item_id`` NULL) is history and cannot fail a check.
    """
    checks = _rows(
        "SELECT organization_id, apparatus_id, "
        "COALESCE(updated_at, checked_at) AS finished_at "
        "FROM shift_equipment_checks WHERE id = :id AND overall_status = 'pass'",
        id=check_id,
    )
    failed = _rows(
        "SELECT COUNT(*) AS n FROM shift_equipment_check_items WHERE check_id = :id "
        "AND template_item_id IS NOT NULL AND status IN ('fail', 'out_of_service')",
        id=check_id,
    )[0]["n"]
    if not checks or not failed:
        return
    _run(
        "UPDATE shift_equipment_checks SET overall_status = 'fail', "
        "failed_items = :n WHERE id = :id",
        n=failed,
        id=check_id,
    )
    _flag_apparatus(checks[0])


def _flag_apparatus(check: Any) -> None:
    """Flag the apparatus a check found a fault on, as completing it would
    have, unless a check finished later has settled the matter either way.

    Ordered by when each was finished, not begun: a draft keeps the
    ``checked_at`` of its first save.
    """
    if not check["apparatus_id"] or not _has_table("apparatus"):
        return
    if _rows(
        "SELECT id FROM shift_equipment_checks WHERE organization_id = :org "
        "AND apparatus_id = :a AND COALESCE(updated_at, checked_at) > :at "
        "AND overall_status IN ('pass', 'fail')",
        org=check["organization_id"],
        a=check["apparatus_id"],
        at=check["finished_at"],
    ):
        return
    _run(
        "UPDATE apparatus SET has_deficiency = 1, deficiency_since = :at "
        "WHERE id = :a AND organization_id = :org AND has_deficiency = 0",
        at=check["finished_at"],
        a=check["apparatus_id"],
        org=check["organization_id"],
    )


def _settle_check_items() -> None:
    if not _has_table("shift_equipment_check_items"):
        return
    settled = set()
    for group in _rows(
        "SELECT check_id AS c, template_item_id AS t FROM shift_equipment_check_items "
        "WHERE template_item_id IS NOT NULL "
        "GROUP BY check_id, template_item_id HAVING COUNT(*) > 1"
    ):
        rows = _rows(
            "SELECT id, status, notes, photo_urls FROM shift_equipment_check_items "
            "WHERE check_id = :c AND template_item_id = :t "
            "ORDER BY created_at DESC, id DESC",
            c=group["c"],
            t=group["t"],
        )

        def rank(row: Any) -> int:
            if row["status"] in FAILING:
                return 0
            return 2 if row["status"] == "not_checked" else 1

        # Stable, so the newest wins among equals.
        ordered = sorted(rows, key=rank)
        photos: list = []
        notes: list = []
        for row in ordered:
            photos += [p for p in _photo_list(row["photo_urls"]) if p not in photos]
            if row["notes"] and row["notes"] not in notes:
                notes.append(row["notes"])
        _run(
            "UPDATE shift_equipment_check_items SET photo_urls = :p, notes = :n "
            "WHERE id = :id",
            p=json.dumps(photos) if photos else None,
            n="\n".join(notes) or None,
            id=ordered[0]["id"],
        )
        for row in ordered[1:]:
            _run("DELETE FROM shift_equipment_check_items WHERE id = :id", id=row["id"])
        settled.add(group["c"])
    for check_id in sorted(settled):
        _restate_check(check_id)


def _add_medical_screening_folders() -> None:
    if not (_has_table("organizations") and _has_table("document_folders")):
        return
    for org in _rows(
        "SELECT o.id FROM organizations o WHERE NOT EXISTS ("
        "SELECT 1 FROM document_folders f WHERE f.organization_id = o.id "
        "AND f.slug = :slug AND f.is_system = 1 AND f.parent_id IS NULL)",
        slug=FOLDER["slug"],
    ):
        _run(
            "INSERT INTO document_folders (id, organization_id, slug, name, "
            "description, sort_order, icon, color, visibility, is_system) VALUES "
            "(:id, :org, :slug, :name, :description, :sort_order, :icon, :color, "
            ":visibility, 1)",
            id=str(uuid4()),
            org=org["id"],
            **FOLDER,
        )


def upgrade() -> None:
    for table, column, kind in NEW_COLUMNS:
        if _has_table(table) and column not in _columns(table):
            op.add_column(table, sa.Column(column, kind, nullable=True))
            if column == "assignment_emailed_to":
                op.create_foreign_key(
                    EMAILED_TO_FK,
                    table,
                    "users",
                    [column],
                    ["id"],
                    ondelete="SET NULL",
                )

    _settle_dues()
    _settle_candidates()
    _settle_check_items()
    for table, name, columns in UNIQUE_KEYS:
        if _has_table(table) and not _has_unique(table, name):
            op.create_unique_constraint(name, table, columns)

    if _has_table("ip_exception_audit_log"):
        op.alter_column(
            "ip_exception_audit_log",
            "performed_by",
            existing_type=sa.String(36),
            nullable=True,
        )

    _add_medical_screening_folders()


def downgrade() -> None:
    if _has_table("ip_exception_audit_log") and not _rows(
        "SELECT id FROM ip_exception_audit_log WHERE performed_by IS NULL LIMIT 1"
    ):
        op.alter_column(
            "ip_exception_audit_log",
            "performed_by",
            existing_type=sa.String(36),
            nullable=False,
        )

    for table, name, columns in reversed(UNIQUE_KEYS):
        if not (_has_table(table) and _has_unique(table, name)):
            continue
        # The key may be the only index a foreign key on its first column
        # has, and MySQL will not drop an index a foreign key needs.
        others = [
            i
            for i in sa.inspect(op.get_bind()).get_indexes(table)
            if i["name"] != name and i["column_names"][0] == columns[0]
        ]
        if not others:
            op.create_index(f"ix_{table}_{columns[0]}", table, [columns[0]])
        op.drop_constraint(name, table, type_="unique")

    for table, column, _kind in reversed(NEW_COLUMNS):
        if not (_has_table(table) and column in _columns(table)):
            continue
        for fk in sa.inspect(op.get_bind()).get_foreign_keys(table):
            if fk["constrained_columns"] == [column] and fk["name"]:
                op.drop_constraint(fk["name"], table, type_="foreignkey")
        op.drop_column(table, column)
