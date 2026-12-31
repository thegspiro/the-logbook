#!/usr/bin/env python3
"""
Re-encrypt at-rest encrypted fields from legacy Fernet (AES-128-CBC + HMAC) to
AES-256-GCM.

Context
-------
`app.core.security.encrypt_data` now writes AES-256-GCM (version-marked with the
`$gcm1$` prefix), and `decrypt_data` transparently reads BOTH the new GCM format
and legacy Fernet tokens. So the application is correct WITHOUT running this
script — existing Fernet ciphertext stays readable indefinitely. This script is
the optional Phase-2 backfill: it rewrites every legacy value as AES-256-GCM so
that, once complete, Fernet read-support can eventually be retired.

It also upgrades any *legacy plaintext* value found in an encrypted column (rows
written before encryption was added) to AES-256-GCM.

What it covers
--------------
- Plain single-value ciphertext columns:
    shift_completion_reports: areas_of_strength, areas_for_improvement,
                              officer_narrative, reviewer_notes
    shift_evaluations:        responses, closing_comments
    shift_evaluation_versions: replaced
    shift_evaluation_links:   token, preceptor_email
    users:                    mfa_secret
    integrations:             encrypted_config
    external_training_providers: api_key, api_secret, client_secret
- JSON list of ciphertext strings:
    users.mfa_backup_codes
- Nested `enc:`-prefixed secrets anywhere inside:
    organizations.settings

Safety
------
- Idempotent: values already in `$gcm1$` form are skipped.
- Dry-run by DEFAULT — pass --commit to persist.
- Safe beside a running application: a value edited after this run read it
  (a column, a member's backup codes, the organization settings) is left as
  edited, and the next run migrates it.
- **Untested against a live database in the authoring environment.** Take a DB
  backup and run against staging first, then production. Values are only ever
  rewritten to a form that `decrypt_data` can read, so a partial run is safe to
  resume.

    # Report what would change (no writes):
    docker exec -it intranet-backend python scripts/reencrypt_to_aesgcm.py
    # Apply:
    docker exec -it intranet-backend python scripts/reencrypt_to_aesgcm.py --commit

Full operator runbook (pre-flight, verification, rollback):
docs/AES256_GCM_BACKFILL_RUNBOOK.md
"""

import argparse
import asyncio
import copy
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from cryptography.fernet import InvalidToken  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.database import async_session_factory, database_manager  # noqa: E402
from app.core.security import (  # noqa: E402
    _GCM_PREFIX,
    decrypt_data,
    encrypt_data,
)

_ENC_PREFIX = "enc:"

# (table, pk_column, [ciphertext columns])
_PLAIN_COLUMNS = [
    (
        "shift_completion_reports",
        "id",
        [
            "areas_of_strength",
            "areas_for_improvement",
            "officer_narrative",
            "reviewer_notes",
            "trainee_comments",
        ],
    ),
    (
        "shift_evaluations",
        "id",
        ["responses", "closing_comments"],
    ),
    (
        "shift_evaluation_versions",
        "id",
        ["replaced"],
    ),
    (
        "shift_evaluation_links",
        "id",
        ["token", "preceptor_email"],
    ),
    (
        "event_rsvps",
        "id",
        ["dietary_restrictions", "accessibility_needs"],
    ),
    (
        "users",
        "id",
        [
            "mfa_secret",
            "date_of_birth",
            "emergency_contacts",
            "event_dietary_restrictions",
            "event_accessibility_needs",
            "phone",
            "mobile",
            "address_street",
            "address_city",
            "address_state",
            "address_zip",
            "email",
            "personal_email",
            "status_change_reason",
            "interest_reason",
            "calendar_feed_token",
        ],
    ),
    (
        "prospective_members",
        "id",
        [
            "date_of_birth",
            "phone",
            "mobile",
            "address_street",
            "address_city",
            "address_state",
            "address_zip",
            "email",
            "status_token",
            "interest_reason",
            "deactivated_reason",
            "withdrawal_reason",
            "notes",
        ],
    ),
    ("member_leaves_of_absence", "id", ["reason"]),
    ("staffing_holds", "id", ["note", "end_note", "label"]),
    ("member_service_periods", "id", ["notes"]),
    ("membership_tier_deferrals", "id", ["note"]),
    ("meeting_attendees", "id", ["waiver_reason"]),
    ("imported_signup_reviews", "id", ["note"]),
    ("prospect_election_packages", "id", ["coordinator_notes"]),
    ("prospect_interviews", "id", ["notes", "recommendation_notes"]),
    ("evaluations", "id", ["data_snapshot"]),
    ("evaluation_parts", "id", ["content"]),
    ("evaluation_signatures", "id", ["comment"]),
    ("evaluation_amendments", "id", ["reason"]),
    ("evaluation_deletion_records", "id", ["reason"]),
    ("events", "id", ["guest_check_in_token"]),
    ("approval_step_records", "id", ["approval_token"]),
    ("training_waivers", "id", ["reason"]),
    ("attendance_waiver_requests", "id", ["reason"]),
    ("leave_requests", "id", ["reason"]),
    ("leave_request_votes", "id", ["note"]),
    ("leave_request_messages", "id", ["body"]),
    ("attendance_waiver_request_actions", "id", ["note"]),
    ("training_requirement_overrides", "id", ["reason"]),
    (
        "prospects",
        "id",
        [
            "phone",
            "mobile",
            "address_street",
            "address_city",
            "address_state",
            "address_zip",
            "email",
            "notes",
        ],
    ),
    ("event_external_attendees", "id", ["phone", "email"]),
    ("store_orders", "id", ["customer_phone", "shipping_address", "customer_email"]),
    (
        "donors",
        "id",
        [
            "phone",
            "address_line1",
            "address_line2",
            "city",
            "state",
            "postal_code",
            "email",
        ],
    ),
    ("check_requests", "id", ["payee_address"]),
    ("organization_officers", "id", ["phone", "email"]),
    ("facility_emergency_contacts", "id", ["phone", "alt_phone", "email"]),
    ("facility_capital_projects", "id", ["contractor_phone", "contractor_email"]),
    ("facility_insurance_policies", "id", ["agent_phone", "agent_email"]),
    ("facility_occupants", "id", ["contact_phone"]),
    ("inventory_vendor_contacts", "id", ["phone", "email"]),
    (
        "event_requests",
        "id",
        ["contact_phone", "venue_address", "contact_email", "status_token"],
    ),
    (
        "crr_activities",
        "id",
        [
            "street_address",
            "resident_name",
            "resident_phone",
            "resident_email",
            "notes",
        ],
    ),
    (
        "youth_firesetter_cases",
        "id",
        [
            "child_first_name",
            "child_age",
            "guardian_name",
            "guardian_phone",
            "guardian_email",
            "notes",
        ],
    ),
    ("form_submissions", "id", ["sensitive_data"]),
    ("screening_invoices", "id", ["vendor_name", "notes"]),
    ("prospect_form_requests", "id", ["token", "draft_data", "changes"]),
    ("prospect_references", "id", ["contact_info", "notes"]),
    (
        "screening_records",
        "id",
        [
            "provider_name",
            "result_summary",
            "notes",
            "follow_up_needed",
            "result_data",
            "status",
            "screening_type",
            "requirement_id",
        ],
    ),
    (
        "historical_members",
        "id",
        ["birth_date", "addresses", "verification_sources", "research_notes"],
    ),
    ("history_revisions", "id", ["snapshot"]),
    ("history_import_rows", "id", ["cells", "edits"]),
    ("history_media", "id", ["research_notes"]),
    ("history_documents", "document_id", ["research_notes"]),
    ("history_apparatus", "id", ["research_notes"]),
    ("history_events", "id", ["research_notes"]),
    ("history_articles", "id", ["research_notes"]),
    ("history_stations", "id", ["research_notes"]),
    ("integrations", "id", ["encrypted_config"]),
    (
        "quickbooks_connections",
        "id",
        ["access_token", "refresh_token", "pending_attempt"],
    ),
    ("external_training_providers", "id", ["api_key", "api_secret", "client_secret"]),
    ("approval_chain_steps", "id", ["notification_emails"]),
    ("compliance_configs", "id", ["report_email_recipients"]),
    ("compliance_reports", "id", ["emailed_to"]),
    ("directory_account_provisions", "id", ["primary_email"]),
    ("donations", "id", ["donor_email"]),
    ("external_user_mappings", "id", ["external_email"]),
    ("form_submissions", "id", ["submitter_email"]),
    ("forms", "id", ["notification_emails"]),
    ("message_history", "id", ["bcc_emails", "cc_emails", "to_email"]),
    ("notification_logs", "id", ["recipient_email"]),
    ("onboarding_status", "id", ["admin_email"]),
    ("saved_reports", "id", ["email_recipients", "retry_recipients"]),
    ("scheduled_emails", "id", ["bcc_emails", "cc_emails", "to_emails"]),
    ("store_payment_events", "id", ["payer_email"]),
    ("xapi_statements", "id", ["actor_email"]),
    ("zeffy_payments", "id", ["payer_email"]),
]


def _needs_migration(raw) -> bool:
    """True if `raw` is a non-empty value not already in AES-256-GCM form."""
    return isinstance(raw, str) and raw != "" and not raw.startswith(_GCM_PREFIX)


def _reencrypt(raw: str) -> str:
    """Return an AES-256-GCM ciphertext for a legacy Fernet token or plaintext."""
    try:
        plaintext = decrypt_data(raw)
    except InvalidToken:
        # Legacy plaintext written before encryption existed — encrypt it as-is.
        plaintext = raw
    return encrypt_data(plaintext)


async def _migrate_plain(db, commit: bool) -> tuple[int, int]:
    scanned = migrated = 0
    for table, pk, columns in _PLAIN_COLUMNS:
        col_list = ", ".join(columns)
        rows = (await db.execute(text(f"SELECT {pk}, {col_list} FROM {table}"))).all()
        for row in rows:
            row_id = row[0]
            updates = {}
            for i, col in enumerate(columns, start=1):
                raw = row[i]
                scanned += 1
                if _needs_migration(raw):
                    updates[col] = _reencrypt(raw)
            if updates and commit:
                # Written only where the stored value is still the one read,
                # so an edit saved while this runs is kept; a skipped value
                # is found again by the next run.
                set_clause = ", ".join(f"{c} = :{c}" for c in updates)
                read = {c: row[i] for i, c in enumerate(columns, start=1)}
                unchanged = " AND ".join(f"{c} = :read_{c}" for c in updates)
                result = await db.execute(
                    text(
                        f"UPDATE {table} SET {set_clause} "
                        f"WHERE {pk} = :pk AND {unchanged}"
                    ),
                    {
                        **updates,
                        **{f"read_{c}": read[c] for c in updates},
                        "pk": row_id,
                    },
                )
                if result.rowcount:
                    migrated += len(updates)
            elif updates:
                migrated += len(updates)
        print(f"  {table}: scanned {len(rows)} row(s)")
    return scanned, migrated


async def _json_unchanged(session, table: str, column: str, pk, read) -> bool:
    """Whether a JSON column still holds the value the drain read.

    The value is compared after parsing rather than in the UPDATE's WHERE
    clause because MySQL stores these columns as JSON and MariaDB as
    LONGTEXT, so no one comparison works on both. The locking read holds the
    row until the transaction commits, so nothing can change it between this
    check and the write that follows.
    """
    current = (
        await session.execute(
            text(f"SELECT {column} FROM {table} WHERE id = :pk FOR UPDATE"),
            {"pk": pk},
        )
    ).scalar_one_or_none()
    if isinstance(current, str):
        current = json.loads(current)
    return current == read


async def _migrate_mfa_backup_codes(db, commit: bool) -> tuple[int, int]:
    scanned = migrated = 0
    rows = (
        await db.execute(
            text(
                "SELECT id, mfa_backup_codes FROM users "
                "WHERE mfa_backup_codes IS NOT NULL"
            )
        )
    ).all()
    for row_id, raw_json in rows:
        codes = raw_json if isinstance(raw_json, list) else json.loads(raw_json or "[]")
        if not isinstance(codes, list):
            continue
        scanned += len(codes)
        new_codes = [_reencrypt(c) if _needs_migration(c) else c for c in codes]
        if new_codes == codes:
            continue
        changed = sum(1 for a, b in zip(codes, new_codes) if a != b)
        if commit:
            if not await _json_unchanged(
                db, "users", "mfa_backup_codes", row_id, codes
            ):
                continue
            await db.execute(
                text("UPDATE users SET mfa_backup_codes = :v WHERE id = :pk"),
                {"v": json.dumps(new_codes), "pk": row_id},
            )
        migrated += changed
    print(f"  users.mfa_backup_codes: scanned {len(rows)} row(s)")
    return scanned, migrated


def _reencrypt_enc_fields(node) -> int:
    """Recursively re-encrypt every `enc:`-prefixed string in a settings tree.

    Mutates `node` in place. Returns the number of values migrated.
    """
    count = 0
    if isinstance(node, dict):
        for key, val in node.items():
            if (
                isinstance(val, str)
                and val.startswith(_ENC_PREFIX)
                and _needs_migration(val[len(_ENC_PREFIX) :])
            ):
                node[key] = _ENC_PREFIX + _reencrypt(val[len(_ENC_PREFIX) :])
                count += 1
            else:
                count += _reencrypt_enc_fields(val)
    elif isinstance(node, list):
        for item in node:
            count += _reencrypt_enc_fields(item)
    return count


async def _migrate_org_settings(db, commit: bool) -> tuple[int, int]:
    rows = (
        await db.execute(
            text("SELECT id, settings FROM organizations WHERE settings IS NOT NULL")
        )
    ).all()
    migrated = 0
    for row_id, raw_json in rows:
        settings = (
            raw_json if isinstance(raw_json, dict) else json.loads(raw_json or "{}")
        )
        read = copy.deepcopy(settings)
        changed = _reencrypt_enc_fields(settings)
        if not changed:
            continue
        if commit:
            if not await _json_unchanged(db, "organizations", "settings", row_id, read):
                continue
            await db.execute(
                text("UPDATE organizations SET settings = :v WHERE id = :pk"),
                {"v": json.dumps(settings), "pk": row_id},
            )
        migrated += changed
    print(f"  organizations.settings: scanned {len(rows)} row(s)")
    return len(rows), migrated


async def _run(commit: bool) -> int:
    total_migrated = 0
    async with async_session_factory() as db:
        print("Scanning encrypted fields...")
        for coro in (
            _migrate_plain,
            _migrate_mfa_backup_codes,
            _migrate_org_settings,
        ):
            _, migrated = await coro(db, commit)
            total_migrated += migrated
        if commit:
            await db.commit()

    verb = "Re-encrypted" if commit else "Would re-encrypt"
    print(f"\n{verb} {total_migrated} value(s) to AES-256-GCM.")
    if not commit and total_migrated:
        print("Run again with --commit to apply.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Re-encrypt at-rest fields from legacy Fernet to AES-256-GCM."
    )
    parser.add_argument(
        "--commit",
        action="store_true",
        help="Persist the re-encrypted values (default: dry-run, no writes).",
    )
    args = parser.parse_args()

    async def _main() -> int:
        await database_manager.connect()
        try:
            return await _run(args.commit)
        finally:
            await database_manager.disconnect()

    return asyncio.run(_main())


if __name__ == "__main__":
    raise SystemExit(main())
