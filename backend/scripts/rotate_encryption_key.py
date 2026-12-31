#!/usr/bin/env python3
"""
Re-encrypt all at-rest encrypted fields under the CURRENT ENCRYPTION_KEY.

This is the drain step of a key rotation (full runbook:
docs/KEY_ROTATION.md):

1. Move the old key into ENCRYPTION_KEYS_LEGACY and set a new
   ENCRYPTION_KEY. The application keeps working immediately — decryption
   tries the current key first, then each legacy key.
2. Run this script (--commit) to rewrite every value that still depends on
   a legacy key so it is encrypted under the current key.
3. When a --commit run reports the fields done, move the stored files too:
   encrypt_uploads.py --rewrap --apply. They are encrypted under the same
   key, and this script does not touch them.
4. When both report nothing left under the old key, remove it from
   ENCRYPTION_KEYS_LEGACY.

Covers the same encrypted-field inventory as reencrypt_to_aesgcm.py:
single-value ciphertext columns, the users.mfa_backup_codes JSON list, and
`enc:`-prefixed secrets nested in organizations.settings.
It also recomputes the email fingerprint columns (users.email_hash and
the rest of _FINGERPRINT_COLUMNS) under the current key; they are keyed
HMACs, not ciphertext, and lookups stop finding a row once its fingerprint's
key leaves the ring.

Safety:
- Idempotent: values already readable with the current key are skipped.
- Safe beside a running application: a value edited after this run read it
  (a column, a member's backup codes, the organization settings) is left as
  edited, and the next run rotates it. An email changed after it was read
  keeps the fingerprint the application gave it.
- Dry-run by DEFAULT — pass --commit to persist.
- A value that decrypts with NO configured key is reported and left
  untouched (never destroy data the ring can't read).

    # Report what would change (no writes):
    docker exec -it intranet-backend python scripts/rotate_encryption_key.py
    # Apply:
    docker exec -it intranet-backend python scripts/rotate_encryption_key.py --commit
"""

import argparse
import asyncio
import copy
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from cryptography.exceptions import InvalidTag  # noqa: E402
from cryptography.fernet import InvalidToken  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.database import async_session_factory, database_manager  # noqa: E402
from app.core.security import (  # noqa: E402
    canonical_name,
    decrypt_data,
    decrypts_with_current_key,
    email_fingerprint,
    encrypt_data,
)

_ENC_PREFIX = "enc:"

# (table, pk_column, [ciphertext columns]) — keep in sync with
# reencrypt_to_aesgcm.py and the EncryptedText columns in app/models/.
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


def _rotate_value(value: str, stats: dict) -> str | None:
    """Return the re-encrypted value, or None when no rewrite is needed."""
    # Blank text is left unencrypted by the encrypting migrations, so there is
    # nothing here a key could open.
    if not value or not value.strip():
        return None
    if decrypts_with_current_key(value):
        stats["current"] += 1
        return None
    try:
        plaintext = decrypt_data(value)  # ring: legacy keys
    except (InvalidTag, InvalidToken, ValueError):
        stats["unreadable"] += 1
        return None
    stats["rotated"] += 1
    return encrypt_data(plaintext)


async def _rotate_plain_columns(session, stats, commit: bool) -> None:
    for table, pk, columns in _PLAIN_COLUMNS:
        col_list = ", ".join([pk] + columns)
        rows = (
            (await session.execute(text(f"SELECT {col_list} FROM {table}")))
            .mappings()
            .all()
        )
        for row in rows:
            updates = {}
            for column in columns:
                rotated = _rotate_value(row[column], stats)
                if rotated is not None:
                    updates[column] = rotated
            if updates and commit:
                # The application stays up during the drain, so a value can
                # be edited after it was read. Writing only where the stored
                # value is still the one read keeps that edit; a skipped
                # value stays under the old key for the next run to find.
                sets = ", ".join(f"{c} = :{c}" for c in updates)
                unchanged = " AND ".join(f"{c} = :read_{c}" for c in updates)
                result = await session.execute(
                    text(f"UPDATE {table} SET {sets} WHERE {pk} = :pk AND {unchanged}"),
                    {
                        **updates,
                        **{f"read_{c}": row[c] for c in updates},
                        "pk": row[pk],
                    },
                )
                if result.rowcount == 0:
                    stats["changed_during_run"] += 1


# (table, address column, fingerprint column). A fingerprint is an HMAC under
# a key derived from ENCRYPTION_KEY, so it has to be recomputed under the new
# key too: lookups only try legacy keys while they stay in the ring, and every
# sign-in by email would fail the day the drained key is removed.
_FINGERPRINT_COLUMNS = [
    ("users", "email", "email_hash"),
    ("prospective_members", "email", "email_hash"),
    ("event_external_attendees", "email", "email_hash"),
    ("store_orders", "customer_email", "customer_email_hash"),
    ("donors", "email", "email_hash"),
    ("screening_invoices", "vendor_name", "vendor_name_hash"),
]

# Tables whose fingerprint is of a canonical form, not the value as typed:
# the same ``canonical`` the model's keep_email_fingerprint call passes.
_FINGERPRINT_CANONICAL = {"screening_invoices": canonical_name}


def _summary_addresses(summary: str) -> list[str]:
    head = summary.split("\u2026", 1)[0]
    return [part.strip() for part in head.split(",") if "@" in part]


async def _rotate_fingerprints(session, stats, commit: bool) -> None:
    for table, address, fingerprint in _FINGERPRINT_COLUMNS:
        rows = (
            await session.execute(
                text(
                    f"SELECT id, {address}, {fingerprint} FROM {table} "
                    f"WHERE {address} IS NOT NULL"
                )
            )
        ).all()
        for row_id, stored, current in rows:
            try:
                plain = decrypt_data(stored) if stored.startswith("$gcm") else stored
            except (InvalidTag, InvalidToken, ValueError):
                stats["unreadable"] += 1
                continue
            canonical = _FINGERPRINT_CANONICAL.get(table)
            expected = email_fingerprint(canonical(plain) if canonical else plain)
            if expected == current:
                stats["current"] += 1
                continue
            stats["rotated"] += 1
            if not commit:
                continue
            # The fingerprint is computed from the address read above, so it
            # is written only if that address is still the one stored: an
            # email changed meanwhile already carries its own fingerprint.
            result = await session.execute(
                text(
                    f"UPDATE {table} SET {fingerprint} = :fp "
                    f"WHERE id = :pk AND {address} = :read"
                ),
                {"fp": expected, "pk": row_id, "read": stored},
            )
            if result.rowcount == 0:
                stats["changed_during_run"] += 1

    # Message history keeps one fingerprint per To address, but only the
    # addresses in the to_email summary can be recovered, so a rotated batch
    # is searchable by those alone once the legacy key is removed.
    rows = (
        await session.execute(
            text("SELECT id, to_email, recipient_fingerprints FROM message_history")
        )
    ).all()
    for row_id, stored, prints in rows:
        if not stored:
            continue
        try:
            summary = decrypt_data(stored) if stored.startswith("$gcm") else stored
        except (InvalidTag, InvalidToken, ValueError):
            stats["unreadable"] += 1
            continue
        held = set(json.loads(prints) if isinstance(prints, str) else prints or [])
        expected_prints = [
            fp
            for fp in (email_fingerprint(a) for a in _summary_addresses(summary))
            if fp
        ]
        if set(expected_prints) <= held:
            stats["current"] += 1
            continue
        stats["rotated"] += 1
        if not commit:
            continue
        result = await session.execute(
            text(
                "UPDATE message_history SET recipient_fingerprints = :fps "
                "WHERE id = :pk AND to_email = :read"
            ),
            {
                "fps": json.dumps(list(dict.fromkeys(expected_prints))),
                "pk": row_id,
                "read": stored,
            },
        )
        if result.rowcount == 0:
            stats["changed_during_run"] += 1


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


async def _rotate_backup_codes(session, stats, commit: bool) -> None:
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, mfa_backup_codes FROM users "
                    "WHERE mfa_backup_codes IS NOT NULL"
                )
            )
        )
        .mappings()
        .all()
    )
    for row in rows:
        codes = row["mfa_backup_codes"]
        if isinstance(codes, str):
            codes = json.loads(codes)
        if not isinstance(codes, list):
            continue
        changed = False
        rotated_codes = []
        for code in codes:
            rotated = _rotate_value(code, stats) if isinstance(code, str) else None
            if rotated is not None:
                changed = True
                rotated_codes.append(rotated)
            else:
                rotated_codes.append(code)
        if not (changed and commit):
            continue
        if not await _json_unchanged(
            session, "users", "mfa_backup_codes", row["id"], codes
        ):
            stats["changed_during_run"] += 1
            continue
        await session.execute(
            text("UPDATE users SET mfa_backup_codes = :codes WHERE id = :pk"),
            {"codes": json.dumps(rotated_codes), "pk": row["id"]},
        )


def _rotate_nested(obj, stats: dict):
    """Recursively rotate `enc:`-prefixed strings inside a JSON structure."""
    changed = False
    if isinstance(obj, dict):
        for key, value in obj.items():
            if isinstance(value, str) and value.startswith(_ENC_PREFIX):
                rotated = _rotate_value(value[len(_ENC_PREFIX) :], stats)
                if rotated is not None:
                    obj[key] = _ENC_PREFIX + rotated
                    changed = True
            elif isinstance(value, (dict, list)):
                changed = _rotate_nested(value, stats) or changed
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, (dict, list)):
                changed = _rotate_nested(item, stats) or changed
    return changed


async def _rotate_org_settings(session, stats, commit: bool) -> None:
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, settings FROM organizations "
                    "WHERE settings IS NOT NULL"
                )
            )
        )
        .mappings()
        .all()
    )
    for row in rows:
        settings_json = row["settings"]
        if isinstance(settings_json, str):
            settings_json = json.loads(settings_json)
        if not isinstance(settings_json, dict):
            continue
        read = copy.deepcopy(settings_json)
        if not (_rotate_nested(settings_json, stats) and commit):
            continue
        if not await _json_unchanged(
            session, "organizations", "settings", row["id"], read
        ):
            stats["changed_during_run"] += 1
            continue
        await session.execute(
            text("UPDATE organizations SET settings = :s WHERE id = :pk"),
            {"s": json.dumps(settings_json), "pk": row["id"]},
        )


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--commit",
        action="store_true",
        help="Persist rewrites (default is a dry-run report)",
    )
    args = parser.parse_args()

    stats = {"current": 0, "rotated": 0, "unreadable": 0, "changed_during_run": 0}
    await database_manager.connect()
    try:
        async with async_session_factory() as session:
            await _rotate_fingerprints(session, stats, args.commit)
            await _rotate_plain_columns(session, stats, args.commit)
            await _rotate_backup_codes(session, stats, args.commit)
            await _rotate_org_settings(session, stats, args.commit)
            if args.commit:
                await session.commit()
    finally:
        await database_manager.disconnect()

    mode = "APPLIED" if args.commit else "DRY-RUN (pass --commit to apply)"
    print(f"[{mode}]")
    print(f"  already under current key: {stats['current']}")
    print(f"  rotated to current key:    {stats['rotated']}")
    print(f"  unreadable with any key:   {stats['unreadable']}")
    if stats["changed_during_run"]:
        print(
            f"  edited while this ran:     {stats['changed_during_run']} row(s), "
            "left as edited; run again to rotate them"
        )
    if stats["unreadable"]:
        print(
            "  WARNING: unreadable values were left untouched — is the "
            "right old key present in ENCRYPTION_KEYS_LEGACY?"
        )
        return 1
    if args.commit and stats["rotated"] == 0 and not stats["changed_during_run"]:
        print(
            "  Database fields drained: none is left under a legacy key.\n"
            "  Stored files use the same keys and are moved separately:\n"
            "    python scripts/encrypt_uploads.py --rewrap --apply\n"
            "  Remove the old key from ENCRYPTION_KEYS_LEGACY only when\n"
            "    python scripts/encrypt_uploads.py --rewrap\n"
            "  reports nothing left under a retired key."
        )
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
