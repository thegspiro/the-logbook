"""
Salesforce Bidirectional Sync Service

Maps Logbook entities to Salesforce sObjects and provides push/pull
sync operations for members, events, training records, and incidents.

Mapping strategy:
  Logbook Member   → Salesforce Contact
  Logbook Event    → Salesforce Event
  Training Record  → Salesforce Task  (with custom fields)
  Shift Call       → Salesforce Task  (with custom fields)
"""

import re
from datetime import date, datetime, timezone
from typing import Any, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import email_fingerprints
from app.core.utils import sanitize_connector_error
from app.models.integration import Integration
from app.models.user import User
from app.services.integration_services.salesforce_oauth_service import (
    get_client_credentials,
)
from app.services.integration_services.salesforce_service import (
    SalesforceMissingFieldError,
    SalesforceService,
)
from app.services.integration_services.salesforce_token_store import (
    SalesforceTokenStore,
)

# Logbook User attributes an inbound Salesforce sync may overwrite. Deliberately
# limited to contact/demographic fields. Authorization and identity fields
# (rank, email, membership number), the status state machine, and typed date
# fields are intentionally excluded — Salesforce is not authoritative for those,
# and changing email would break login/matching.
INBOUND_UPDATABLE_FIELDS: frozenset[str] = frozenset(
    {
        "first_name",
        "last_name",
        "phone",
        "mobile",
        "station",
        "address_street",
        "address_city",
        "address_state",
        "address_zip",
        "address_country",
    }
)

# ============================================================
# Default field mappings  (Logbook field → Salesforce field)
# Departments can override via the integration config JSON.
# ============================================================

MEMBER_TO_CONTACT: dict[str, str] = {
    "first_name": "FirstName",
    "last_name": "LastName",
    "email": "Email",
    "phone": "Phone",
    "mobile": "MobilePhone",
    "rank": "Title",
    "station": "Department",
    "address_street": "MailingStreet",
    "address_city": "MailingCity",
    "address_state": "MailingState",
    "address_zip": "MailingPostalCode",
    "address_country": "MailingCountry",
    "date_of_birth": "Birthdate",
    "membership_number": "Employee_Number__c",
    "membership_type": "Membership_Type__c",
    "status": "Member_Status__c",
    "hire_date": "Hire_Date__c",
}

EVENT_TO_SF_EVENT: dict[str, str] = {
    "title": "Subject",
    "description": "Description",
    "location": "Location",
    "start_datetime": "StartDateTime",
    "end_datetime": "EndDateTime",
    "event_type": "Type",
    "is_mandatory": "Mandatory__c",
}

TRAINING_RECORD_TO_TASK: dict[str, str] = {
    "course_name": "Subject",
    "completion_date": "ActivityDate",
    "hours_completed": "Hours_Completed__c",
    "status": "Status",
    "certification_number": "Certification_Number__c",
    "expiration_date": "Certification_Expiration__c",
    "training_type": "Training_Type__c",
    "instructor": "Description",
}

INCIDENT_TO_TASK: dict[str, str] = {
    "incident_number": "Subject",
    "incident_type": "Type",
    "dispatched_at": "Dispatch_Time__c",
    "on_scene_at": "On_Scene_Time__c",
    "cleared_at": "Clear_Time__c",
    "notes": "Description",
}

# Every Contact field the inbound pull reads.
_PULLED_CONTACT_FIELDS: tuple[str, ...] = (
    "Id",
    *MEMBER_TO_CONTACT.values(),
    "Logbook_Member_ID__c",
    "LastModifiedDate",
)

# Reverse mappings for inbound (Salesforce → Logbook)
CONTACT_TO_MEMBER: dict[str, str] = {v: k for k, v in MEMBER_TO_CONTACT.items()}

# Logbook-owned external-ID custom fields. These are the fields the sync stamps
# onto Salesforce records so a re-sync updates rather than duplicates. Their
# presence in the target org is what makes the sync idempotent, so the
# readiness check reports on them specifically.
EXTERNAL_ID_FIELDS: dict[str, str] = {
    "Contact": "Logbook_Member_ID__c",
    "Event": "Logbook_Event_ID__c",
}
# Tasks carry two different external IDs depending on what they represent.
TASK_EXTERNAL_ID_FIELDS: tuple[str, ...] = (
    "Logbook_Training_ID__c",
    "Logbook_Call_ID__c",
)

# Key in ``Integration.config`` holding how far the inbound pull has read. Kept
# apart from ``last_sync_at``, which every push advances too: a pull that
# started from there never saw a Contact edited before an events push.
CONTACTS_CURSOR_KEY = "contacts_cursor"

# Supported per-org matching strategies for reconciling members with Contacts
# that may already exist in the department's Salesforce org.
VALID_MATCH_STRATEGIES = ("email", "email_lastname", "external_id")
DEFAULT_MATCH_STRATEGY = "email"


_SOQL_IDENTIFIER_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")


def _soql_quote(value: str) -> str:
    """Escape a value for interpolation inside a SOQL single-quoted literal.

    Backslash must be escaped before the quote — escaping only the quote
    lets a trailing backslash neutralise the closing quote and break out of
    the literal.
    """
    return value.replace("\\", "\\\\").replace("'", "\\'")


def _soql_identifier(name: str) -> str:
    """Validate an sobject/field name for direct SOQL interpolation.

    Identifiers can't be parameterized in SOQL; restrict them to the
    Salesforce identifier alphabet so only code-defined names pass.
    """
    if not _SOQL_IDENTIFIER_RE.match(name):
        raise ValueError(f"Invalid SOQL identifier: {name!r}")
    return name


def _custom_fields(mapping: dict[str, str]) -> set[str]:
    """Return the custom (``__c``) Salesforce fields used by a mapping."""
    return {sf for sf in mapping.values() if sf.endswith("__c")}


def _serialize_value(value: Any) -> Any:
    """Convert Python values to Salesforce-compatible JSON types."""
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if value is None:
        return None
    return str(value) if not isinstance(value, (int, float, bool)) else value


def _map_fields(
    source: dict[str, Any],
    mapping: dict[str, str],
    *,
    custom_overrides: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Apply a field mapping to produce a Salesforce-ready dict."""
    effective_mapping = {**mapping}
    if custom_overrides:
        effective_mapping.update(custom_overrides)

    result: dict[str, Any] = {}
    for src_field, sf_field in effective_mapping.items():
        if src_field in source and source[src_field] is not None:
            result[sf_field] = _serialize_value(source[src_field])
    return result


def _reverse_map_fields(
    source: dict[str, Any],
    mapping: dict[str, str],
) -> dict[str, Any]:
    """Apply a reverse mapping (Salesforce → Logbook)."""
    result: dict[str, Any] = {}
    for sf_field, lb_field in mapping.items():
        if sf_field in source and source[sf_field] is not None:
            result[lb_field] = source[sf_field]
    return result


class SalesforceSyncService:
    """Orchestrates bidirectional data sync between Logbook and Salesforce."""

    def __init__(
        self,
        db: AsyncSession,
        sf_service: SalesforceService,
        integration: Integration,
    ):
        self.db = db
        self.sf = sf_service
        self.integration = integration
        config = integration.config or {}
        self._custom_mappings: dict[str, Any] = config.get("field_mappings", {})
        strategy = str(config.get("match_strategy", DEFAULT_MATCH_STRATEGY)).lower()
        if strategy not in VALID_MATCH_STRATEGIES:
            strategy = DEFAULT_MATCH_STRATEGY
        self._match_strategy: str = strategy

    # ============================================================
    # Outbound: Logbook → Salesforce
    # ============================================================

    async def upsert_member(self, member: dict[str, Any]) -> tuple[str | None, str]:
        """Create, update, or adopt a Salesforce Contact for a member.

        Returns ``(salesforce_id, action)`` where action is one of:
          - ``created``  — no existing record; a new Contact was made
          - ``updated``  — a Contact previously synced by Logbook was updated
          - ``adopted``  — a pre-existing Contact (matched by email/name) was
            claimed: its Logbook external ID was stamped on and mapped fields
            updated, so future syncs match it directly. This is what prevents
            duplicate Contacts in a Salesforce org that already holds data.
          - ``skipped``  — the member lacked the required LastName
          - ``failed``   — the Salesforce write did not succeed
        """
        sf_fields = _map_fields(
            member,
            MEMBER_TO_CONTACT,
            custom_overrides=self._custom_mappings.get("member"),
        )
        if not sf_fields.get("LastName"):
            logger.warning(
                "Skipping member push — missing LastName: {}",
                member.get("id", "?"),
            )
            return None, "skipped"

        # Use Logbook ID as the external ID for upsert-style sync
        sf_fields["Logbook_Member_ID__c"] = member.get("id", "")

        existing_id, match_type = await self._find_contact_for_member(member)
        if existing_id:
            ok = await self.sf.update_record("Contact", existing_id, sf_fields)
            if not ok:
                return None, "failed"
            # A record found by our own external ID is one we already own; a
            # record found by email/name is a pre-existing one we are adopting.
            action = "updated" if match_type == "external" else "adopted"
            logger.info(
                "{} Salesforce Contact {} (match={})",
                action.capitalize(),
                existing_id,
                match_type,
            )
            return existing_id, action

        record_id = await self.sf.create_record("Contact", sf_fields)
        logger.info("Created Salesforce Contact {}", record_id)
        return record_id, "created"

    async def _find_contact_for_member(
        self, member: dict[str, Any]
    ) -> tuple[str | None, str | None]:
        """Locate an existing Salesforce Contact for a member.

        Resolution order:
          1. The Logbook external ID (records we previously synced).
          2. The configured fallback strategy (email, or email + last name)
             to catch Contacts the department already had in Salesforce.

        Returns ``(salesforce_id, match_type)`` — match_type is ``"external"``,
        the strategy name, or ``None`` when no match was found.
        """
        logbook_id = member.get("id", "")
        existing = await self._find_contact_by_logbook_id(logbook_id)
        if existing:
            return existing, "external"

        if self._match_strategy == "external_id":
            return None, None

        email = (member.get("email") or "").strip()
        if not email:
            return None, None

        if self._match_strategy == "email_lastname":
            last_name = (member.get("last_name") or "").strip()
            if not last_name:
                return None, None
            sf_id = await self._find_contact_by_email(email, last_name=last_name)
        else:  # "email"
            sf_id = await self._find_contact_by_email(email)

        if sf_id:
            return sf_id, self._match_strategy
        return None, None

    async def _find_contact_by_email(
        self, email: str, *, last_name: str | None = None
    ) -> str | None:
        """Find a Salesforce Contact by email (optionally also last name)."""
        if not email:
            return None
        safe_email = _soql_quote(email)
        # Values are backslash+quote escaped; identifiers are literals (B608)
        soql = f"SELECT Id FROM Contact WHERE Email = '{safe_email}'"  # nosec B608
        if last_name:
            safe_last = _soql_quote(last_name)
            soql += f" AND LastName = '{safe_last}'"
        soql += " LIMIT 1"
        # A failed lookup propagates: answering "no match" would create a
        # second Contact for somebody Salesforce already has.
        records = await self.sf.query(soql)
        return records[0].get("Id") if records else None

    async def push_event(self, event: dict[str, Any]) -> tuple[str | None, str]:
        """Push an event to Salesforce as an Event object.

        Returns ``(salesforce_id, action)`` where action is ``created``,
        ``updated`` or ``failed``.
        """
        sf_fields = _map_fields(
            event,
            EVENT_TO_SF_EVENT,
            custom_overrides=self._custom_mappings.get("event"),
        )
        if not sf_fields.get("Subject"):
            return None, "failed"

        sf_fields["Logbook_Event_ID__c"] = event.get("id", "")
        # Salesforce Events require DurationInMinutes or EndDateTime
        if "StartDateTime" in sf_fields and "EndDateTime" not in sf_fields:
            sf_fields["DurationInMinutes"] = 60

        existing = await self._find_record_by_external_id(
            "Event", "Logbook_Event_ID__c", event.get("id", "")
        )
        if existing:
            if not await self.sf.update_record("Event", existing, sf_fields):
                return None, "failed"
            return existing, "updated"

        record_id = await self.sf.create_record("Event", sf_fields)
        logger.info("Created Salesforce Event {}", record_id)
        return record_id, "created"

    async def push_training_record(
        self,
        record: dict[str, Any],
        contact_id: str | None = None,
    ) -> tuple[str | None, str]:
        """Push a training completion to Salesforce as a Task.

        Returns ``(salesforce_id, action)`` as ``push_event`` does.
        """
        sf_fields = _map_fields(
            record,
            TRAINING_RECORD_TO_TASK,
            custom_overrides=self._custom_mappings.get("training"),
        )
        if not sf_fields.get("Subject"):
            return None, "failed"

        sf_fields["Logbook_Training_ID__c"] = record.get("id", "")
        # Link to the Contact if we know the Salesforce ID
        if contact_id:
            sf_fields["WhoId"] = contact_id
        # Tag so it's identifiable as a training record
        sf_fields["Task_Source__c"] = "Logbook Training"

        # Map Logbook statuses to Salesforce Task statuses
        status_map = {
            "completed": "Completed",
            "scheduled": "Not Started",
            "in_progress": "In Progress",
            "cancelled": "Deferred",
            "failed": "Completed",
        }
        raw_status = record.get("status", "")
        if isinstance(raw_status, str):
            sf_fields["Status"] = status_map.get(raw_status, "Not Started")

        existing = await self._find_record_by_external_id(
            "Task", "Logbook_Training_ID__c", record.get("id", "")
        )
        if existing:
            if not await self.sf.update_record("Task", existing, sf_fields):
                return None, "failed"
            return existing, "updated"

        record_id = await self.sf.create_record("Task", sf_fields)
        logger.info("Created Salesforce Task (training) {}", record_id)
        return record_id, "created"

    # ============================================================
    # Inbound: Salesforce → Logbook
    # ============================================================

    async def pull_contacts(
        self, since: Optional[datetime] = None
    ) -> list[dict[str, Any]]:
        """Pull Contacts from Salesforce, returning Logbook-shaped dicts.

        If *since* is provided only Contacts modified after that timestamp
        are returned (incremental sync).
        """
        try:
            records = await self._query_contacts(_PULLED_CONTACT_FIELDS, since)
        except SalesforceMissingFieldError as exc:
            if not self.sf.skip_unknown_fields:
                # The base type: connector errors of any other type reach the
                # administrator as a generic message.
                raise Exception(str(exc)) from exc
            # The org has not created every custom field yet, so ask it which
            # ones it has rather than failing a pull that does not need them.
            present = await self.sf.get_field_names("Contact")
            fields = tuple(
                f
                for f in _PULLED_CONTACT_FIELDS
                if f in present or not f.endswith("__c")
            )
            records = await self._query_contacts(fields, since)
        mapped: list[dict[str, Any]] = []
        for rec in records:
            lb_fields = _reverse_map_fields(rec, CONTACT_TO_MEMBER)
            lb_fields["salesforce_id"] = rec.get("Id", "")
            lb_fields["logbook_member_id"] = rec.get("Logbook_Member_ID__c", "")
            lb_fields["last_modified"] = rec.get("LastModifiedDate", "")
            mapped.append(lb_fields)
        return mapped

    async def _query_contacts(
        self, fields: tuple[str, ...], since: Optional[datetime]
    ) -> list[dict[str, Any]]:
        soql = f"SELECT {', '.join(fields)} FROM Contact"  # nosec B608
        if since:
            ts = since.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            soql += f" WHERE LastModifiedDate > {ts}"
        return await self.sf.query(soql + " ORDER BY LastModifiedDate ASC")

    def parse_inbound_contact(self, sf_contact: dict[str, Any]) -> dict[str, Any]:
        """Convert an inbound Salesforce Contact payload to Logbook fields.

        Used by the webhook handler to process Salesforce Outbound Messages.
        """
        lb_fields = _reverse_map_fields(sf_contact, CONTACT_TO_MEMBER)
        lb_fields["salesforce_id"] = sf_contact.get("Id", "")
        lb_fields["logbook_member_id"] = sf_contact.get("Logbook_Member_ID__c", "")
        return lb_fields

    # ============================================================
    # Inbound persistence: Salesforce → Logbook
    # ============================================================

    @property
    def inbound_enabled(self) -> bool:
        """Whether the org's sync direction permits writing inbound changes.

        A push-only org receives no updates from Salesforce even if a webhook
        fires or a pull is triggered.
        """
        direction = str(
            (self.integration.config or {}).get("sync_direction", "push")
        ).lower()
        return direction in ("pull", "both")

    async def _find_user_for_inbound(self, lb_fields: dict[str, Any]) -> Optional[User]:
        """Match an inbound Salesforce Contact to an existing Logbook user.

        Resolution mirrors the outbound path: the Logbook external ID first,
        then email — both scoped to this integration's organization. Never
        creates a user (link-to-existing policy, matching the app's OAuth
        account model).
        """
        org_id = self.integration.organization_id

        logbook_id = (lb_fields.get("logbook_member_id") or "").strip()
        if logbook_id:
            result = await self.db.execute(
                select(User).where(
                    User.id == logbook_id,
                    User.organization_id == org_id,
                    User.deleted_at.is_(None),
                )
            )
            user: Optional[User] = result.scalar_one_or_none()
            if user:
                return user

        email = (lb_fields.get("email") or "").strip()
        if email:
            result = await self.db.execute(
                select(User).where(
                    User.email_hash.in_(email_fingerprints(email)),
                    User.organization_id == org_id,
                    User.deleted_at.is_(None),
                )
            )
            user = result.scalar_one_or_none()
            return user

        return None

    async def apply_inbound_contact(self, lb_fields: dict[str, Any]) -> str:
        """Apply one inbound Salesforce Contact to a Logbook user.

        Returns one of:
          - ``updated``   — a matched user had one or more fields changed
          - ``unchanged`` — a user matched but no whitelisted field differed
          - ``unmatched`` — no existing Logbook user matched (nothing created)

        Only fields in ``INBOUND_UPDATABLE_FIELDS`` are written, and only when
        the inbound value is non-empty, so Salesforce never blanks out Logbook
        data. The row is mutated on the session but not committed here.
        """
        user = await self._find_user_for_inbound(lb_fields)
        if not user:
            return "unmatched"

        changes = {
            field: lb_fields[field]
            for field in INBOUND_UPDATABLE_FIELDS
            if lb_fields.get(field) not in (None, "")
            and getattr(user, field, None) != lb_fields[field]
        }
        if not changes:
            return "unchanged"
        try:
            # Its own savepoint, flushed here: a value the database refuses (a
            # station name longer than the column) would otherwise surface on
            # a later contact and undo every one before it.
            async with self.db.begin_nested():
                for field, value in changes.items():
                    setattr(user, field, value)
                await self.db.flush()
        except Exception:
            # The rollback expired this row, which may be the signed-in
            # administrator's own; reading it later would fail.
            await self.db.refresh(user)
            raise
        return "updated"

    async def sync_inbound_contacts(
        self, contacts: list[dict[str, Any]]
    ) -> dict[str, int]:
        """Apply a batch of inbound Salesforce Contacts to Logbook users.

        *contacts* are Logbook-shaped dicts (from ``parse_inbound_contact`` or
        ``pull_contacts``). Returns counts keyed by action. Does not commit —
        the caller owns the transaction.
        """
        counts = {"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
        for lb_fields in contacts:
            try:
                action = await self.apply_inbound_contact(lb_fields)
                counts[action] += 1
            except Exception:
                logger.opt(exception=True).warning(
                    "Failed to apply inbound contact {}",
                    lb_fields.get("salesforce_id", "?"),
                )
                counts["failed"] += 1
        return counts

    # ============================================================
    # Bulk sync helpers
    # ============================================================

    async def sync_all_members_to_salesforce(
        self, members: list[dict[str, Any]]
    ) -> dict[str, Any]:
        """Push all members. Returns counts keyed by action.

        Includes ``adopted`` (pre-existing Contacts claimed by email/name
        match) and ``skipped_fields`` (custom fields dropped because the org
        has not created them yet).
        """
        counts = {"created": 0, "updated": 0, "adopted": 0, "skipped": 0, "failed": 0}
        for member in members:
            try:
                _sf_id, action = await self.upsert_member(member)
                counts[action] = counts.get(action, 0) + 1
            except Exception:
                logger.opt(exception=True).warning(
                    "Failed to sync member {}",
                    member.get("id", "?"),
                )
                counts["failed"] += 1
        return {**counts, "skipped_fields": sorted(self.sf.skipped_fields)}

    async def sync_all_training_to_salesforce(
        self, records: list[dict[str, Any]]
    ) -> dict[str, Any]:
        """Push all training records. Returns counts keyed by action."""
        counts = {"created": 0, "updated": 0, "failed": 0}
        for rec in records:
            try:
                _sf_id, action = await self.push_training_record(rec)
                counts[action] += 1
            except Exception:
                logger.opt(exception=True).warning(
                    "Failed to sync training record {}",
                    rec.get("id", "?"),
                )
                counts["failed"] += 1
        return {**counts, "skipped_fields": sorted(self.sf.skipped_fields)}

    async def sync_all_events_to_salesforce(
        self, events: list[dict[str, Any]]
    ) -> dict[str, Any]:
        """Push events. Returns counts keyed by action."""
        counts = {"created": 0, "updated": 0, "failed": 0}
        for event in events:
            try:
                _sf_id, action = await self.push_event(event)
                counts[action] += 1
            except Exception:
                logger.opt(exception=True).warning(
                    "Failed to sync event {}", event.get("id", "?")
                )
                counts["failed"] += 1
        return {**counts, "skipped_fields": sorted(self.sf.skipped_fields)}

    # ============================================================
    # Dry-run preview  (read-only; nothing is written to Salesforce)
    # ============================================================

    async def preview_member_sync(
        self, members: list[dict[str, Any]]
    ) -> dict[str, int]:
        """Preview a member push without writing anything.

        Runs the same matching logic as ``upsert_member`` but only issues
        read-only queries, so an admin can see how many records would be
        created versus matched against existing Salesforce data before
        committing to a sync.
        """
        counts = {
            "total": len(members),
            "would_create": 0,
            "would_update": 0,
            "would_adopt": 0,
            "skipped": 0,
        }
        for member in members:
            sf_fields = _map_fields(
                member,
                MEMBER_TO_CONTACT,
                custom_overrides=self._custom_mappings.get("member"),
            )
            if not sf_fields.get("LastName"):
                counts["skipped"] += 1
                continue
            existing_id, match_type = await self._find_contact_for_member(member)
            if not existing_id:
                counts["would_create"] += 1
            elif match_type == "external":
                counts["would_update"] += 1
            else:
                counts["would_adopt"] += 1
        return counts

    # ============================================================
    # Readiness  (does the target org have the fields the sync needs?)
    # ============================================================

    async def check_readiness(self) -> dict[str, Any]:
        """Report whether the target Salesforce org is ready for sync.

        Checks connectivity and, for each mapped sObject, which expected
        custom fields exist. The Logbook external-ID fields are called out
        separately because idempotent (non-duplicating) sync depends on them;
        other missing custom fields are merely dropped at write time.
        """
        report: dict[str, Any] = {
            "connected": False,
            "objects": {},
            "external_id_fields_ready": False,
            "ready": False,
        }

        try:
            await self.sf.test_connection()
            report["connected"] = True
        except Exception as exc:
            # test_connection() raises bare Exception on its own expected
            # paths, but doesn't wrap every outbound call — an unhandled
            # infra-level exception (DNS, TLS, timeout) can still reach here.
            # sanitize_connector_error only trusts an exact-type Exception
            # and generic-fallbacks anything else (INT-6 follow-up).
            report["error"] = sanitize_connector_error(exc)
            return report

        expected: dict[str, set[str]] = {
            "Contact": (
                _custom_fields(MEMBER_TO_CONTACT) | {EXTERNAL_ID_FIELDS["Contact"]}
            ),
            "Event": (
                _custom_fields(EVENT_TO_SF_EVENT) | {EXTERNAL_ID_FIELDS["Event"]}
            ),
            "Task": (
                _custom_fields(TRAINING_RECORD_TO_TASK)
                | _custom_fields(INCIDENT_TO_TASK)
                | {"Task_Source__c", *TASK_EXTERNAL_ID_FIELDS}
            ),
        }

        external_id_ready = True
        for sobject, expected_fields in expected.items():
            entry: dict[str, Any] = {
                "accessible": False,
                "missing_fields": [],
                "error": None,
            }
            try:
                present = await self.sf.get_field_names(sobject)
                entry["accessible"] = True
                missing = sorted(expected_fields - present)
                entry["missing_fields"] = missing
                # Is every Logbook external-ID field for this object present?
                ext_ids = {
                    f
                    for f in expected_fields
                    if f.startswith("Logbook_") and f.endswith("__c")
                }
                if ext_ids & set(missing):
                    external_id_ready = False
            except Exception as exc:
                # Same defect class as the test_connection() catch above —
                # get_field_names() doesn't wrap every outbound call either.
                entry["error"] = sanitize_connector_error(exc)
                external_id_ready = False
            report["objects"][sobject] = entry

        report["external_id_fields_ready"] = external_id_ready
        report["ready"] = report["connected"] and external_id_ready
        return report

    # ============================================================
    # Internal helpers
    # ============================================================

    async def _find_contact_by_logbook_id(self, logbook_id: str) -> str | None:
        """Find a Salesforce Contact by the Logbook external ID."""
        if not logbook_id:
            return None
        return await self._find_record_by_external_id(
            "Contact", "Logbook_Member_ID__c", logbook_id
        )

    async def _find_record_by_external_id(
        self, sobject: str, field: str, value: str
    ) -> str | None:
        """Query Salesforce for a record with a specific external ID value."""
        if not value:
            return None
        # Identifiers can't be bound params in SOQL — validate them against the
        # identifier alphabet; the value is backslash+quote escaped (B608).
        safe_sobject = _soql_identifier(sobject)
        safe_field = _soql_identifier(field)
        safe_value = _soql_quote(value)
        soql = (
            f"SELECT Id FROM {safe_sobject} "  # nosec B608
            f"WHERE {safe_field} = '{safe_value}' LIMIT 1"
        )
        try:
            records = await self.sf.query(soql)
        except SalesforceMissingFieldError:
            # The org has not created the ID field yet, so nothing can carry
            # it. Any other failure propagates: answering "no match" for a
            # lookup that never ran would create a duplicate.
            logger.debug("{} has no {} field to match on", sobject, field)
            return None
        return records[0].get("Id") if records else None


# ============================================================
# Factory: build a sync service from an Integration record
# ============================================================


def build_salesforce_credentials(integration: Integration) -> dict[str, Any]:
    """Extract Salesforce credentials from an Integration record."""
    config = integration.config or {}
    client_id, client_secret = get_client_credentials(integration)
    creds: dict[str, Any] = {
        "instance_url": config.get("instance_url", ""),
        "api_version": config.get("api_version", "v62.0"),
        "environment": config.get("environment", "production"),
    }
    if client_id:
        creds["client_id"] = client_id
    if client_secret:
        creds["client_secret"] = client_secret
    for key in ("refresh_token", "access_token"):
        val = integration.get_secret(key)
        if val:
            creds[key] = val
    return creds


async def get_salesforce_sync_service(
    db: AsyncSession,
    organization_id: str,
) -> SalesforceSyncService | None:
    """Load the Salesforce integration for an org and return a sync service.

    Returns None if Salesforce is not connected for this org.
    """
    result = await db.execute(
        select(Integration).where(
            Integration.organization_id == organization_id,
            Integration.integration_type == "salesforce",
            Integration.enabled.is_(True),
            Integration.status == "connected",
        )
    )
    integration = result.scalar_one_or_none()
    if not integration:
        return None

    creds = build_salesforce_credentials(integration)
    config = integration.config or {}
    graceful = bool(config.get("graceful_fields", True))
    sf_service = SalesforceService(
        creds,
        skip_unknown_fields=graceful,
        token_store=SalesforceTokenStore.for_integration(integration),
    )
    return SalesforceSyncService(db, sf_service, integration)


# ============================================================
# Entity → sync-dict converters (shared by the manual endpoints and the
# scheduled auto-sync so the field set stays in one place)
# ============================================================


def user_to_member_dict(user: User) -> dict[str, Any]:
    """Convert a User model to the plain dict the sync service expects."""
    return {
        "id": user.id,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "email": user.email,
        "phone": user.phone,
        "mobile": user.mobile,
        "rank": user.rank,
        "station": user.station,
        "address_street": user.address_street,
        "address_city": user.address_city,
        "address_state": user.address_state,
        "address_zip": user.address_zip,
        "address_country": user.address_country,
        "date_of_birth": user.date_of_birth,
        "membership_number": user.membership_number,
        "membership_type": user.membership_type,
        "status": user.status.value if user.status else "active",
        "hire_date": user.hire_date,
    }


def training_record_to_dict(rec: Any) -> dict[str, Any]:
    """Convert a TrainingRecord model to a plain dict for the sync service."""
    return {
        "id": rec.id,
        "user_id": rec.user_id,
        "course_name": rec.course_name,
        "completion_date": rec.completion_date,
        "hours_completed": rec.hours_completed,
        "status": rec.status.value if rec.status else "completed",
        "certification_number": rec.certification_number,
        "expiration_date": rec.expiration_date,
        "training_type": (rec.training_type.value if rec.training_type else ""),
        "instructor": rec.instructor,
    }


def event_to_dict(event: Any) -> dict[str, Any]:
    """Convert an Event model to a plain dict for the sync service."""
    return {
        "id": event.id,
        "title": event.title,
        "description": event.description,
        "event_type": (event.event_type.value if event.event_type else "other"),
        "location": event.location,
        "start_datetime": event.start_datetime,
        "end_datetime": event.end_datetime,
        "is_mandatory": event.is_mandatory,
    }


# ============================================================
# Org-level orchestration (used by the manual endpoints and auto-sync)
# ============================================================


def events_for_salesforce(organization_id: str) -> Any:
    """The events a push sends: published, not cancelled, open to everyone."""
    from app.core.event_audience import public_event_clause
    from app.models.event import Event

    return select(Event).where(
        Event.organization_id == organization_id,
        Event.is_cancelled.is_(False),
        # A draft is not announced inside the department yet.
        Event.is_draft.is_not(True),
        # A restricted meeting never leaves the department, whoever presses
        # the button.
        public_event_clause(),
    )


async def push_org_to_salesforce(
    db: AsyncSession,
    sync_service: "SalesforceSyncService",
    organization_id: str,
    sync_types: list[str],
) -> dict[str, Any]:
    """Push the requested entity types for one organization.

    Does not commit — outbound pushes write to Salesforce, not the local DB.
    The caller owns any local writes (e.g. last_sync_at).
    """
    from app.core.event_audience import not_from_restricted_event
    from app.models.training import TrainingRecord

    results: dict[str, Any] = {}

    if "members" in sync_types:
        member_rows = (
            (
                await db.execute(
                    select(User).where(
                        User.organization_id == organization_id,
                        User.deleted_at.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        results["members"] = await sync_service.sync_all_members_to_salesforce(
            [user_to_member_dict(u) for u in member_rows]
        )

    if "training" in sync_types:
        training_rows = (
            (
                await db.execute(
                    select(TrainingRecord).where(
                        TrainingRecord.organization_id == organization_id,
                        not_from_restricted_event(TrainingRecord.source_event_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        results["training"] = await sync_service.sync_all_training_to_salesforce(
            [training_record_to_dict(r) for r in training_rows]
        )

    if "events" in sync_types:
        event_rows = (
            (await db.execute(events_for_salesforce(organization_id))).scalars().all()
        )
        results["events"] = await sync_service.sync_all_events_to_salesforce(
            [event_to_dict(e) for e in event_rows]
        )

    return results


def read_contacts_cursor(integration: Integration) -> Optional[datetime]:
    """How far the inbound pull has read, or None to read every Contact.

    A cursor belongs to the Salesforce org it was read from, so one saved
    before the department moved to another org is ignored.
    """
    config = integration.config or {}
    cursor = config.get(CONTACTS_CURSOR_KEY)
    if not isinstance(cursor, dict):
        return None
    if cursor.get("instance") != config.get("instance_url"):
        return None
    return _parse_timestamp(cursor.get("at"))


def _parse_timestamp(value: Any) -> Optional[datetime]:
    """An ISO timestamp, or Salesforce's ``...T10:00:00.000+0000``, as UTC."""
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


async def advance_contacts_cursor(
    db: AsyncSession, integration: Integration, reached: Optional[datetime]
) -> None:
    """Move the pull cursor forward to *reached*. Does not commit.

    The row is locked and re-read first: a sync can run for minutes, and
    writing back the config it started with would undo a setting saved in the
    meantime.
    """
    if reached is None:
        return
    instance = (integration.config or {}).get("instance_url")
    await db.execute(
        select(Integration)
        .where(
            Integration.id == integration.id,
            Integration.organization_id == integration.organization_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    config = dict(integration.config or {})
    if config.get("instance_url") != instance:
        return
    current = read_contacts_cursor(integration)
    if current is not None and current >= reached:
        return
    config[CONTACTS_CURSOR_KEY] = {"instance": instance, "at": reached.isoformat()}
    integration.config = config


async def pull_and_apply_contacts(
    db: AsyncSession,
    sync_service: "SalesforceSyncService",
    integration: Integration,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Read the Contacts changed since the last pull and apply them.

    Returns the Contacts and the counts by action. A push-only department's
    Contacts are read for review and not applied, and leave the cursor where
    it is so they are still there once the direction changes. A Contact that
    could not be applied leaves it too, so the next pull tries it again.
    Does not commit.
    """
    counts = {"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
    contacts = await sync_service.pull_contacts(since=read_contacts_cursor(integration))
    if not contacts or not sync_service.inbound_enabled:
        return contacts, counts
    counts = await sync_service.sync_inbound_contacts(contacts)
    if not counts["failed"]:
        stamps = [_parse_timestamp(c.get("last_modified")) for c in contacts]
        await advance_contacts_cursor(
            db, integration, max((s for s in stamps if s), default=None)
        )
    return contacts, counts


async def skip_own_contact_writes(
    db: AsyncSession,
    sync_service: "SalesforceSyncService",
    integration: Integration,
) -> None:
    """After a members push, move the pull cursor past the push itself.

    The push stamps every Contact as just modified. Left in the next pull,
    they would put back the value a member had at the push over a change made
    in The Logbook since. With no cursor yet the first pull still reads every
    Contact, which is what brings over details only Salesforce holds.
    """
    if sync_service.inbound_enabled and read_contacts_cursor(integration):
        await advance_contacts_cursor(db, integration, datetime.now(timezone.utc))


async def pull_org_from_salesforce(
    db: AsyncSession,
    sync_service: "SalesforceSyncService",
    integration: Integration,
) -> dict[str, int]:
    """Pull Salesforce Contacts and apply them to members for one org.

    Mutates matched User rows on the session but does not commit — the caller
    owns the transaction. Respects the org's sync direction.
    """
    if not sync_service.inbound_enabled:
        return {"updated": 0, "unchanged": 0, "unmatched": 0, "failed": 0}
    _contacts, counts = await pull_and_apply_contacts(db, sync_service, integration)
    return counts


async def run_salesforce_sync(
    db: AsyncSession, integration: Integration
) -> dict[str, Any]:
    """Run one full sync for an org, as its ``sync_direction`` allows.

    Shared by the scheduled auto-sync and Retry Sync so both do the same
    thing. Returns the per-direction counts; raises when Salesforce is not
    connected or a call fails. Does not touch ``last_sync_at`` — the caller
    records the run and commits.

    A two-way sync pulls before it pushes, because the push writes every
    mapped field of every Contact and would overwrite an edit made in
    Salesforce before it was read. The first one is the other way round: with
    nothing read yet, a pull brings every Contact, and The Logbook's own
    records must not be replaced by whatever Salesforce held before.
    """
    org_id = str(integration.organization_id)
    sync_service = await get_salesforce_sync_service(db, org_id)
    if not sync_service:
        raise Exception("Salesforce is not connected for this department")
    config = integration.config or {}
    direction = str(config.get("sync_direction", "push")).lower()
    sync_types = config.get("sync_types") or ["members", "training", "events"]
    results: dict[str, Any] = {}
    pull_first = direction == "both" and read_contacts_cursor(integration) is not None
    if pull_first:
        results["pull"] = await pull_org_from_salesforce(db, sync_service, integration)
        # Committed before the push, which can take minutes, so the members it
        # changed are not locked meanwhile and a failed push does not undo them.
        await db.commit()
    if direction in ("push", "both"):
        results["push"] = await push_org_to_salesforce(
            db, sync_service, org_id, sync_types
        )
        if pull_first and "members" in sync_types:
            await skip_own_contact_writes(db, sync_service, integration)
    if direction in ("pull", "both") and not pull_first:
        results["pull"] = await pull_org_from_salesforce(db, sync_service, integration)
    return results
