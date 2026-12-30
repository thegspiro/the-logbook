"""
Shift history import: drafts, review, and the commit that writes the schedule.

The rules (parsing, matching, joining, grouping) live in
``shift_history_import_engine`` as pure functions. This service loads what
those rules need from the database, stores the reviewer's decisions on the
draft, and turns a clean analysis into records.

**What a commit writes, and what it deliberately does not.** An imported shift
is a finalized ``Shift`` with a confirmed ``ShiftAssignment`` and a
``ShiftAttendance`` per member, which is exactly what the hours report, My
Hours and shift-credited compliance count. It does **not** go through
``SchedulingService.finalize_shift``: that path notifies the officer, enforces
end-of-shift equipment checks and drafts trainee completion reports, all of
which are about a shift that just happened and would be noise — or a flood of
notifications — for one from 2019. Time on another agency's unit becomes
``ExternalShiftHours``, counted on arrival like a member's own entry.

A commit is final. Imported shifts are corrected one at a time like any other
shift, except that the shift batches a Historical Data Import sent here are
undone together by undoing that import's shift hours step
(``historical_import_undo``).
"""

import copy
import csv
import io
import re
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.apparatus import Apparatus
from app.models.call_tracking import CallSource
from app.models.external_shift_hours import (
    ExternalAgency,
    ExternalApparatus,
    ExternalShiftHours,
    ExternalShiftHoursStatus,
)
from app.models.historical_import import ImportedRecordKind, ImportedSourceRecord
from app.models.shift_history_import import (
    ShiftHistoryImport,
    ShiftHistoryImportMapping,
    ShiftHistoryImportMappingKind,
    ShiftHistoryImportRow,
    ShiftHistoryImportStatus,
)
from app.models.training import (
    AssignmentStatus,
    BasicApparatus,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftStatus,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.auth import SIGN_IN_USERNAME_PATTERN
from app.services import shift_history_import_engine as engine
from app.services.call_tracking_service import CallTrackingService
from app.services.imported_signup_service import ImportedSignupService
from app.services.pre_shift_work_service import PreShiftWorkService
from app.services.scheduling_service import SchedulingService
from app.utils.csv_reading import readable_csv, surplus_values_problem
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_timezone import scheduling_timezone
from app.utils.positions import (
    CANONICAL_POSITIONS,
    UnknownSeatError,
    resolve_department_seat,
)

_DRAFT = ShiftHistoryImportStatus.DRAFT.value
_COMMITTED = ShiftHistoryImportStatus.COMMITTED.value

# Placeholder addresses for imported former members the file gave no email.
# ``.invalid`` is reserved (RFC 2606) and can never resolve, so nothing sent to
# one can reach a stranger, and the address is plainly not a real one to
# whoever reads the member record.
_PLACEHOLDER_EMAIL_DOMAIN = "import.invalid"

_MATCH_DECISIONS = ("accept", "separate")

# The ledger namespace for source ids on a file uploaded here directly, which
# names no source system. A historical data import names its own.
DIRECT_UPLOAD_SOURCE_SYSTEM = "shift_history_import"

ROW_IMPORTED = "imported"
ROW_DUPLICATE = "duplicate"
ROW_SKIPPED = "skipped"
ROW_EXCLUDED = "excluded"


class ImportNotFound(LookupError):
    pass


class ImportNotDraft(ValueError):
    pass


class ImportNotReady(ValueError):
    """Commit refused: issues remain, or there is nothing to write."""


def decode_upload(contents: bytes) -> str:
    try:
        return contents.decode("utf-8-sig")
    except UnicodeDecodeError:
        # Spreadsheet exports from older Windows tools are often cp1252;
        # latin-1 decodes any byte sequence, so it is the last resort.
        return contents.decode("latin-1")


def read_csv(text: str) -> Tuple[List[str], List[Tuple[int, Dict[str, str]]]]:
    """Header row, and data rows with the line each is on in the file.

    Refuses what cannot be imported faithfully.
    """
    with readable_csv():
        return _read_csv_rows(text)


def _read_csv_rows(
    text: str,
) -> Tuple[List[str], List[Tuple[int, Dict[str, str]]]]:
    reader = csv.reader(io.StringIO(text))
    try:
        header_row = next(reader)
    except StopIteration:
        raise ValueError("The file is empty.")
    headers = [h.strip() for h in header_row]
    if not any(headers):
        raise ValueError("The file has no header row.")
    named = [h for h in headers if h]
    if len(set(h.casefold() for h in named)) != len(named):
        raise ValueError(
            "The header row repeats a column name. Rename the duplicate so "
            "each column can be told apart."
        )
    rows: List[Tuple[int, Dict[str, str]]] = []
    for cells in reader:
        if not any(c.strip() for c in cells):
            continue
        problem = surplus_values_problem(f"Line {reader.line_num}", cells, len(headers))
        if problem:
            raise ValueError(problem)
        rows.append(
            (
                reader.line_num,
                {
                    header: (cells[i] if i < len(cells) else "")
                    for i, header in enumerate(headers)
                    if header
                },
            )
        )
        if len(rows) > engine.MAX_IMPORT_ROWS:
            raise ValueError(
                f"The file has more than {engine.MAX_IMPORT_ROWS:,} rows. Split "
                "it — by year, for example — and import each part."
            )
    if not rows:
        raise ValueError("The file has a header row but no data rows.")
    return [h for h in headers if h], rows


def template_csv() -> List[List[str]]:
    return [list(engine.TEMPLATE_HEADERS)]


def _validate_timezone(name: str) -> str:
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"'{name}' is not a time zone.")
    return name


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", ".", value.casefold()).strip(".")


class ShiftHistoryImportService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Drafts
    # ------------------------------------------------------------------

    async def create_draft(
        self,
        organization_id: str,
        created_by: str,
        filename: str,
        text: str,
        timezone_name: Optional[str],
    ) -> ShiftHistoryImport:
        headers, rows = read_csv(text)
        tz_name = await self._file_timezone(organization_id, timezone_name)
        draft = ShiftHistoryImport(
            id=generate_uuid(),
            organization_id=str(organization_id),
            status=_DRAFT,
            source_filename=filename[:255],
            timezone=tz_name,
            headers=headers,
            column_mapping=engine.detect_column_mapping(headers),
            member_mappings={},
            unit_mappings={},
            position_mappings={},
            existing_shift_decisions={},
            row_count=len(rows),
            created_by=str(created_by),
        )
        self.db.add(draft)
        await self.db.flush()
        self.db.add_all(
            ShiftHistoryImportRow(
                id=generate_uuid(),
                import_id=draft.id,
                line_number=line_number,
                raw=row,
                excluded=False,
            )
            for line_number, row in rows
        )
        await self.db.commit()
        await self.db.refresh(draft)
        return draft

    async def list_imports(self, organization_id: str) -> List[ShiftHistoryImport]:
        result = await self.db.execute(
            select(ShiftHistoryImport)
            .where(ShiftHistoryImport.organization_id == str(organization_id))
            .order_by(ShiftHistoryImport.created_at.desc())
        )
        return list(result.scalars().all())

    async def get_import(
        self, organization_id: str, import_id: str, *, for_update: bool = False
    ) -> ShiftHistoryImport:
        query = select(ShiftHistoryImport).where(
            ShiftHistoryImport.id == str(import_id),
            ShiftHistoryImport.organization_id == str(organization_id),
        )
        if for_update:
            query = query.with_for_update()
        found: Optional[ShiftHistoryImport] = (
            await self.db.execute(query)
        ).scalar_one_or_none()
        if found is None:
            raise ImportNotFound("Import not found")
        return found

    async def get_draft(
        self, organization_id: str, import_id: str, *, for_update: bool = False
    ) -> ShiftHistoryImport:
        draft = await self.get_import(organization_id, import_id, for_update=for_update)
        if draft.status != _DRAFT:
            raise ImportNotDraft(
                "This import has been committed and can no longer be changed. "
                "Correct its shifts individually."
            )
        return draft

    async def rows(self, draft: ShiftHistoryImport) -> List[ShiftHistoryImportRow]:
        result = await self.db.execute(
            select(ShiftHistoryImportRow)
            .where(ShiftHistoryImportRow.import_id == draft.id)
            .order_by(ShiftHistoryImportRow.line_number)
        )
        return list(result.scalars().all())

    async def discard(self, organization_id: str, import_id: str) -> None:
        draft = await self.get_draft(organization_id, import_id, for_update=True)
        await self.db.delete(draft)
        await self.db.commit()

    # ------------------------------------------------------------------
    # Review edits
    # ------------------------------------------------------------------

    async def update_settings(
        self,
        draft: ShiftHistoryImport,
        *,
        timezone_name: Optional[str] = None,
        column_mapping: Optional[Mapping[str, Optional[str]]] = None,
    ) -> None:
        if timezone_name is not None:
            zone = await self._file_timezone(draft.organization_id, timezone_name)
            if zone != draft.timezone:
                # An answer to a probable match is keyed by the row, and the
                # candidate is chosen again on every analysis. Read in another
                # zone, the row can pair with a different scheduled shift, and
                # the old "add them to it" would be applied to a shift the
                # officer never saw. Every match is asked again.
                draft.existing_shift_decisions = {}
            draft.timezone = zone
        if column_mapping is not None:
            cleaned = await self.validated_column_mapping(
                draft.organization_id, draft.headers or [], column_mapping
            )
            before = draft.column_mapping or {}
            if any(
                before.get(f) != cleaned.get(f) for f in engine.SHIFT_PLACEMENT_FIELDS
            ):
                draft.existing_shift_decisions = {}
                for row in await self.rows(draft):
                    row.match_decision = None
            draft.column_mapping = cleaned
        await self.db.commit()

    async def validated_column_mapping(
        self,
        organization_id: str,
        headers: List[str],
        column_mapping: Mapping[str, Optional[str]],
    ) -> Dict[str, str]:
        """``{field: header}`` checked against the file and the department.

        A ``calls:<slug>`` field must name one of the department's call types,
        and typed call columns replace the single call-count column rather
        than adding to it — a file mapping both would count every call twice.
        """
        known = set(headers)
        slugs = await self.call_type_slugs(organization_id)
        cleaned: Dict[str, str] = {}
        for field_name, header in column_mapping.items():
            slug = engine.call_type_slug(field_name)
            if field_name not in engine.FIELDS and slug is None:
                raise ValueError(f"'{field_name}' is not an import field.")
            if slug is not None and slug not in slugs:
                raise ValueError(
                    f"'{slug}' is not one of this department's call types."
                )
            if header is None or header == "":
                continue
            if header not in known:
                raise ValueError(f"'{header}' is not a column in the file.")
            if header in cleaned.values():
                raise ValueError(f"'{header}' is mapped to two fields.")
            cleaned[field_name] = header
        if "call_count" in cleaned and any(engine.call_type_slug(f) for f in cleaned):
            raise ValueError(
                "Map calls either as one total or by type, not both: together "
                "they would count every call twice."
            )
        return cleaned

    async def call_type_slugs(self, organization_id: str) -> set:
        settings = await CallTrackingService(self.db).get_settings(str(organization_id))
        return {t["slug"] for t in settings.get("call_types", []) if t.get("slug")}

    async def call_type_options(self, organization_id: str) -> List[Dict[str, str]]:
        settings = await CallTrackingService(self.db).get_settings(str(organization_id))
        return [
            {"slug": str(t["slug"]), "label": str(t.get("label") or t["slug"])}
            for t in settings.get("call_types", [])
            if t.get("slug")
        ]

    async def update_row(
        self,
        draft: ShiftHistoryImport,
        row_id: str,
        *,
        edits: Optional[Mapping[str, Optional[str]]] = None,
        excluded: Optional[bool] = None,
        match_decision: Optional[str] = None,
        clear_match_decision: bool = False,
        keep_separate: Optional[bool] = None,
    ) -> ShiftHistoryImportRow:
        row: Optional[ShiftHistoryImportRow] = (
            await self.db.execute(
                select(ShiftHistoryImportRow).where(
                    ShiftHistoryImportRow.id == str(row_id),
                    ShiftHistoryImportRow.import_id == draft.id,
                )
            )
        ).scalar_one_or_none()
        if row is None:
            raise ImportNotFound("Row not found")
        if edits is not None:
            merged = copy.deepcopy(row.edits or {})
            mapped_call_fields = {
                f for f in (draft.column_mapping or {}) if engine.call_type_slug(f)
            }
            for field_name, value in edits.items():
                if (
                    field_name not in engine.FIELDS
                    and field_name not in mapped_call_fields
                ):
                    raise ValueError(f"'{field_name}' is not an import field.")
                if value is None:
                    merged.pop(field_name, None)
                else:
                    merged[field_name] = str(value)
            if _moves_the_shift(row, merged, draft.column_mapping or {}):
                # Both answers were given about where the row used to sit.
                row.match_decision = None
                self._forget_existing_decisions(draft, [row.id])
            row.edits = merged or None
        if excluded is not None:
            row.excluded = excluded
        if clear_match_decision:
            row.match_decision = None
        elif match_decision is not None:
            if match_decision not in _MATCH_DECISIONS:
                raise ValueError("Decision must be 'accept' or 'separate'.")
            row.match_decision = match_decision
        if keep_separate is not None:
            row.keep_separate = keep_separate
        await self.db.commit()
        return row

    async def decide_probable_matches(
        self, draft: ShiftHistoryImport, decision: str
    ) -> int:
        """Answer every probable crew match in the draft at once.

        A department's years of history raise hundreds of these — a crew whose
        members signed in up to two hours apart — and each is the same
        question. Only rows waiting on a decision are touched; one already
        answered keeps its answer. Returns how many were decided.
        """
        if decision not in _MATCH_DECISIONS:
            raise ValueError("Decision must be 'accept' or 'separate'.")
        analysis, stored_rows = await self.analyze(draft)
        waiting = {
            att.seed.id
            for shift in analysis.shifts
            for att in shift.attendances
            if att.needs_confirmation
        }
        for row in stored_rows:
            if row.id in waiting:
                row.match_decision = decision
        await self.db.commit()
        return len(waiting)

    async def update_mappings(
        self,
        draft: ShiftHistoryImport,
        *,
        members: Optional[Mapping[str, Optional[Mapping[str, Any]]]] = None,
        units: Optional[Mapping[str, Optional[Mapping[str, Any]]]] = None,
        positions: Optional[Mapping[str, Optional[Mapping[str, Any]]]] = None,
        existing_shifts: Optional[Mapping[str, Optional[str]]] = None,
    ) -> None:
        org = draft.organization_id
        if members:
            stored = copy.deepcopy(draft.member_mappings or {})
            for key, mapping in members.items():
                if mapping is None:
                    stored.pop(key, None)
                    continue
                stored[key] = await self._validated_member_mapping(org, mapping)
            draft.member_mappings = stored
        if units:
            stored = copy.deepcopy(draft.unit_mappings or {})
            for key, mapping in units.items():
                if mapping is None:
                    stored.pop(key, None)
                    continue
                stored[key] = await self._validated_unit_mapping(org, mapping)
            moved = {
                key
                for key in units
                if _unit_target(stored.get(key))
                != _unit_target((draft.unit_mappings or {}).get(key))
            }
            draft.unit_mappings = stored
            if moved and draft.existing_shift_decisions:
                self._forget_existing_decisions(
                    draft,
                    [
                        row.id
                        for row in await self.rows(draft)
                        if _row_unit_key(row, row.edits, draft.column_mapping or {})
                        in moved
                    ],
                )
        if positions:
            stored = copy.deepcopy(draft.position_mappings or {})
            seats = await SchedulingService(self.db).department_seat_names(org)
            for key, mapping in positions.items():
                if mapping is None:
                    stored.pop(key, None)
                    continue
                try:
                    seat = resolve_department_seat(mapping.get("seat"), seats)
                except UnknownSeatError as exc:
                    raise ValueError(str(exc))
                stored[key] = {"seat": seat}
            draft.position_mappings = stored
        if existing_shifts:
            stored = copy.deepcopy(draft.existing_shift_decisions or {})
            for key, decision in existing_shifts.items():
                if decision is None:
                    stored.pop(key, None)
                elif decision in _MATCH_DECISIONS:
                    stored[key] = decision
                else:
                    raise ValueError("Decision must be 'accept' or 'separate'.")
            draft.existing_shift_decisions = stored
        await self.db.commit()

    @staticmethod
    def _forget_existing_decisions(
        draft: ShiftHistoryImport, row_ids: List[str]
    ) -> None:
        """Ask again whether these rows' shift is one already scheduled.

        The stored answer is keyed by the row and names no shift, so a row
        moved to another date, time or unit would carry "add them to it" over
        to a shift the officer never saw.
        """
        stored = copy.deepcopy(draft.existing_shift_decisions or {})
        for row_id in row_ids:
            stored.pop(row_id, None)
        draft.existing_shift_decisions = stored

    # Shared with the historical import, which resolves members for rows
    # that never pass through a shift review (administrative hours).
    async def validated_member_mapping(
        self, organization_id: str, mapping: Mapping[str, Any]
    ) -> Dict[str, Any]:
        return await self._validated_member_mapping(organization_id, mapping)

    async def member_directory(
        self, organization_id: str, *, include_removed: bool = False
    ) -> List[engine.MemberRecord]:
        return await self._members(organization_id, include_removed=include_removed)

    async def saved_member_mappings(self, organization_id: str) -> Dict[str, Any]:
        return (await self._saved_mappings(organization_id))[
            ShiftHistoryImportMappingKind.MEMBER.value
        ]

    async def _validated_member_mapping(
        self, organization_id: str, mapping: Mapping[str, Any]
    ) -> Dict[str, Any]:
        action = mapping.get("action")
        if action == "create":
            created: Dict[str, Any] = {"action": "create"}
            for key in ("first_name", "last_name"):
                value = " ".join(str(mapping.get(key) or "").split())
                if len(value) > 100:
                    raise ValueError("A name is longer than 100 characters.")
                if value:
                    created[key] = value
            return created
        if action == "map":
            user_id = str(mapping.get("user_id") or "")
            found = (
                await self.db.execute(
                    select(User.id).where(
                        User.id == user_id,
                        User.organization_id == str(organization_id),
                        User.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            if found is None:
                raise ValueError("Invalid member")
            return {"action": "map", "user_id": user_id}
        raise ValueError("Member mapping action must be 'map' or 'create'.")

    async def _validated_unit_mapping(
        self, organization_id: str, mapping: Mapping[str, Any]
    ) -> Dict[str, Any]:
        action = mapping.get("action")
        org = str(organization_id)
        if action == engine.OWN:
            unit_id = str(mapping.get("id") or "")
            own = await self._own_units(org)
            if not any(u.id == unit_id for u in own):
                raise ValueError("Invalid apparatus")
            validated: Dict[str, Any] = {"action": engine.OWN, "id": unit_id}
            if mapping.get("default_seat"):
                seats = await SchedulingService(self.db).department_seat_names(org)
                try:
                    validated["default_seat"] = resolve_department_seat(
                        mapping.get("default_seat"), seats
                    )
                except UnknownSeatError as exc:
                    raise ValueError(str(exc))
            return validated
        if action == engine.EXTERNAL:
            unit_id = str(mapping.get("id") or "")
            found = (
                await self.db.execute(
                    select(ExternalApparatus.id).where(
                        ExternalApparatus.id == unit_id,
                        ExternalApparatus.organization_id == org,
                    )
                )
            ).scalar_one_or_none()
            if found is None:
                raise ValueError("Invalid outside apparatus")
            return {"action": engine.EXTERNAL, "id": unit_id}
        if action == "create_external":
            agency_id = str(mapping.get("agency_id") or "")
            agency_name = str(mapping.get("agency_name") or "").strip()
            unit_name = str(mapping.get("unit_name") or "").strip()
            if agency_id:
                # A picked agency is stored under its own name, so the review
                # screen shows the department's spelling, not the file's.
                agency = (
                    await self.db.execute(
                        select(ExternalAgency).where(
                            ExternalAgency.id == agency_id,
                            ExternalAgency.organization_id == org,
                        )
                    )
                ).scalar_one_or_none()
                if agency is None:
                    raise ValueError("Invalid outside agency")
                agency_name = agency.name
            if not agency_name or not unit_name:
                raise ValueError("A new outside unit needs an agency and a unit name.")
            if len(agency_name) > 255 or len(unit_name) > 100:
                raise ValueError("The agency or unit name is too long.")
            validated_new: Dict[str, Any] = {
                "action": "create_external",
                "agency_name": agency_name,
                "unit_name": unit_name,
            }
            if agency_id:
                validated_new["agency_id"] = agency_id
            return validated_new
        raise ValueError(
            "Unit mapping action must be 'own', 'external' or 'create_external'."
        )

    # ------------------------------------------------------------------
    # Analysis
    # ------------------------------------------------------------------

    @staticmethod
    def _stale_zone_message(
        draft: ShiftHistoryImport, org: Optional[Organization]
    ) -> Optional[str]:
        """Why a draft read in a zone the department no longer has cannot be
        committed, or None when it can.

        A draft keeps the zone it was uploaded in. If the department's zone
        was corrected since, committing would write every time in the old
        one. Re-reading the draft in the current zone (update_settings)
        clears this. A batch sent by the historical import is held to the same
        rule (owner decision 2026-12-22): it copies its parent import's zone,
        which can be older than the correction.

        Shared by the analysis, so the review page shows the draft as not
        ready, and by commit, which refuses it either way.
        """
        department = scheduling_timezone(org).key
        if draft.timezone == department:
            return None
        return (
            f"This file was read in {draft.timezone}, but the department's "
            f"time zone is now {department}. Re-read it in {department} "
            "and check the times before committing."
        )

    async def _refuse_a_stale_zone(self, draft: ShiftHistoryImport) -> None:
        message = self._stale_zone_message(
            draft, await self._organization(draft.organization_id)
        )
        if message:
            raise ImportNotReady(message)

    async def _file_timezone(
        self, organization_id: str, timezone_name: Optional[str]
    ) -> str:
        """The zone a file is read in: always the department's.

        Owner decision, 2026-12-20, the same rule the historical import
        follows: a shift read in another zone lands hours off on the schedule.
        Naming the department's own zone is accepted, so a form can repeat
        the zone it showed and be refused if the department's has since moved.
        """
        department = scheduling_timezone(await self._organization(organization_id))
        if timezone_name and _validate_timezone(timezone_name) != department.key:
            raise ValueError(
                f"Files are read in the department's time zone, {department.key}. "
                "Export the file in that time zone and upload it again."
            )
        return department.key

    async def _organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org: Optional[Organization] = result.scalar_one_or_none()
        return org

    async def _members(
        self, organization_id: str, *, include_removed: bool = False
    ) -> List[engine.MemberRecord]:
        query = select(User).where(User.organization_id == str(organization_id))
        if not include_removed:
            query = query.where(User.deleted_at.is_(None))
        result = await self.db.execute(query)
        return [
            engine.MemberRecord(
                id=u.id,
                first_name=u.first_name or "",
                last_name=u.last_name or "",
                preferred_name=u.preferred_name or "",
                membership_number=u.membership_number or "",
                email=u.email or "",
                personal_email=u.personal_email or "",
                username=u.username or "",
                status=str(getattr(u.status, "value", u.status) or ""),
            )
            for u in result.scalars().all()
        ]

    async def _own_units(self, organization_id: str) -> List[engine.OwnUnit]:
        # Both inventories: a department on full apparatus management and one
        # on the basic list both run shifts against their units, and a shift's
        # ``apparatus_id`` may name either (see ``resolve_apparatus_ref``).
        # Retired units are included — years of history ran on them.
        full = await self.db.execute(
            select(
                Apparatus.id,
                Apparatus.unit_number,
                Apparatus.name,
                Apparatus.crew_positions.label("positions"),
                Apparatus.is_archived.label("retired"),
            ).where(Apparatus.organization_id == str(organization_id))
        )
        basic = await self.db.execute(
            select(
                BasicApparatus.id,
                BasicApparatus.unit_number,
                BasicApparatus.name,
                BasicApparatus.positions,
                BasicApparatus.is_active,
            ).where(BasicApparatus.organization_id == str(organization_id))
        )
        units = [
            engine.OwnUnit(
                id=r.id,
                unit_number=r.unit_number or "",
                name=r.name or "",
                seats=_seat_names(r.positions),
                active=not r.retired,
            )
            for r in full.all()
        ]
        # ``is_active`` is nullable on the basic list; a NULL row predates the
        # default and has always been offered, so only an explicit False is
        # retired.
        units.extend(
            engine.OwnUnit(
                id=r.id,
                unit_number=r.unit_number or "",
                name=r.name or "",
                seats=_seat_names(r.positions),
                active=r.is_active is not False,
            )
            for r in basic.all()
        )
        return units

    async def _external_units(self, organization_id: str) -> List[engine.ExternalUnit]:
        result = await self.db.execute(
            select(
                ExternalApparatus.id,
                ExternalApparatus.name,
                ExternalApparatus.is_active,
                ExternalAgency.id.label("agency_id"),
                ExternalAgency.name.label("agency_name"),
                ExternalAgency.is_active.label("agency_is_active"),
            )
            .join(ExternalAgency, ExternalAgency.id == ExternalApparatus.agency_id)
            .where(
                ExternalApparatus.organization_id == str(organization_id),
                ExternalAgency.organization_id == str(organization_id),
            )
        )
        return [
            engine.ExternalUnit(
                id=r.id,
                name=r.name,
                agency_id=r.agency_id,
                agency_name=r.agency_name,
                active=bool(r.is_active and r.agency_is_active),
            )
            for r in result.all()
        ]

    async def _existing_shifts(
        self,
        organization_id: str,
        apparatus_ids: List[str],
        span: Tuple[Any, Any],
    ) -> List[engine.ExistingShift]:
        if not apparatus_ids:
            return []
        result = await self.db.execute(
            select(Shift).where(
                Shift.organization_id == str(organization_id),
                Shift.apparatus_id.in_(apparatus_ids),
                Shift.shift_date >= span[0],
                Shift.shift_date <= span[1],
                Shift.status != ShiftStatus.CANCELLED,
            )
        )
        shifts = list(result.scalars().all())
        attendees: Dict[str, set] = {s.id: set() for s in shifts}
        if shifts:
            att = await self.db.execute(
                select(ShiftAttendance.shift_id, ShiftAttendance.user_id).where(
                    ShiftAttendance.shift_id.in_(list(attendees))
                )
            )
            for shift_id, user_id in att.all():
                attendees[shift_id].add(user_id)
        return [
            engine.ExistingShift(
                id=s.id,
                apparatus_id=s.apparatus_id or "",
                shift_date=s.shift_date,
                start=_aware(s.start_time),
                end=_aware(s.end_time) if s.end_time else None,
                attendee_ids=frozenset(attendees[s.id]),
                duty_type=s.duty_type or engine.DUTY_IN_STATION,
            )
            for s in shifts
        ]

    async def _existing_external(
        self, organization_id: str, span: Tuple[Any, Any]
    ) -> List[engine.ExistingExternalEntry]:
        result = await self.db.execute(
            select(ExternalShiftHours).where(
                ExternalShiftHours.organization_id == str(organization_id),
                # A rejected entry counts as existing too. Matching only
                # counted ones let a later file covering the same dates
                # recreate an entry an officer had rejected, silently undoing
                # the rejection. A pending one likewise: importing over it
                # would add a counted duplicate of a shift still under review.
                ExternalShiftHours.status.in_(
                    [
                        ExternalShiftHoursStatus.PENDING.value,
                        ExternalShiftHoursStatus.COUNTED.value,
                        ExternalShiftHoursStatus.REJECTED.value,
                    ]
                ),
                ExternalShiftHours.shift_date >= span[0],
                ExternalShiftHours.shift_date <= span[1],
            )
        )
        return [
            engine.ExistingExternalEntry(
                user_id=e.user_id,
                external_apparatus_id=e.external_apparatus_id,
                shift_date=e.shift_date,
                start=_aware(e.start_at) if e.start_at else None,
                end=_aware(e.end_at) if e.end_at else None,
            )
            for e in result.scalars().all()
        ]

    async def analyze(
        self,
        draft: ShiftHistoryImport,
        *,
        now: Optional[datetime] = None,
    ) -> Tuple[engine.Analysis, List[ShiftHistoryImportRow]]:
        org_id = draft.organization_id
        stored_rows = await self.rows(draft)
        parsed = engine.parse_rows(
            (
                engine.RowInput(
                    id=r.id,
                    line_number=r.line_number,
                    raw=r.raw or {},
                    edits=r.edits,
                    excluded=bool(r.excluded),
                    match_decision=r.match_decision,
                    keep_separate=bool(r.keep_separate),
                )
                for r in stored_rows
            ),
            draft.column_mapping or {},
            ZoneInfo(draft.timezone),
            now or datetime.now(timezone.utc),
        )
        org = await self._organization(org_id)
        own_units = await self._own_units(org_id)
        saved = await self._saved_mappings(org_id)
        context = engine.AnalysisContext(
            organization_name=org.name if org else "",
            members=await self._members(org_id),
            identifier_holders=await self._members(org_id, include_removed=True),
            own_units=own_units,
            external_units=await self._external_units(org_id),
            department_seats=await SchedulingService(self.db).department_seat_names(
                org_id
            ),
            member_mappings=_as_mapping(draft.member_mappings),
            unit_mappings=_as_mapping(draft.unit_mappings),
            position_mappings=_as_mapping(draft.position_mappings),
            existing_shift_decisions=_as_mapping(draft.existing_shift_decisions),
            saved_member_mappings=saved["member"],
            saved_unit_mappings=saved["unit"],
            saved_position_mappings=saved["position"],
        )
        context.imported_source_ids = await self._imported_source_ids(
            org_id, _source_system(draft), engine.source_ids(parsed)
        )
        span = engine.date_span(parsed)
        if span is not None:
            context.existing_shifts = await self._existing_shifts(
                org_id, [u.id for u in own_units], span
            )
            context.existing_external = await self._existing_external(org_id, span)
        analysis = engine.analyze(parsed, context)
        stale = self._stale_zone_message(draft, org)
        if stale:
            analysis.issues.insert(
                0, engine.Issue(code="timezone_changed", message=stale, blocking=True)
            )
        return analysis, stored_rows

    async def _imported_source_ids(
        self, organization_id: str, source_system: str, ids: List[str]
    ) -> frozenset:
        if not ids:
            return frozenset()
        found: set = set()
        # Chunked: a draft can carry thousands of ids, and one IN list that long
        # is a statement MySQL has to parse whole.
        for start in range(0, len(ids), 1000):
            chunk = ids[start : start + 1000]
            result = await self.db.execute(
                select(ImportedSourceRecord.source_id).where(
                    ImportedSourceRecord.organization_id == str(organization_id),
                    ImportedSourceRecord.source_system == source_system,
                    ImportedSourceRecord.source_id.in_(chunk),
                )
            )
            found.update(r[0] for r in result.all())
        return frozenset(found)

    async def detail(self, draft: ShiftHistoryImport) -> Dict[str, Any]:
        detail: Dict[str, Any] = {
            "import": summary_view(draft),
            "headers": list(draft.headers or []),
            "column_mapping": dict(draft.column_mapping or {}),
            "fields": list(engine.FIELDS),
            "call_types": await self.call_type_options(draft.organization_id),
            "member_mappings": _as_mapping(draft.member_mappings),
            "unit_mappings": _as_mapping(draft.unit_mappings),
            "position_mappings": _as_mapping(draft.position_mappings),
            "existing_shift_decisions": _as_mapping(draft.existing_shift_decisions),
            # Read from the server, not the viewer's session, so the review
            # page can tell a draft uploaded before the zone was corrected.
            "department_timezone": scheduling_timezone(
                await self._organization(draft.organization_id)
            ).key,
            "analysis": None,
        }
        if draft.status != _DRAFT:
            return detail
        analysis, stored_rows = await self.analyze(draft)
        detail["analysis"] = analysis_view(
            analysis, stored_rows, await self._options(draft.organization_id)
        )
        return detail

    async def _options(self, organization_id: str) -> Dict[str, Any]:
        members = await self._members(organization_id)
        units: List[Dict[str, Any]] = [
            {
                "kind": engine.OWN,
                "id": u.id,
                "name": " - ".join(p for p in (u.unit_number, u.name) if p),
                "seats": list(u.seats),
                "is_active": u.active,
            }
            for u in await self._own_units(organization_id)
        ]
        units.extend(
            {
                "kind": engine.EXTERNAL,
                "id": u.id,
                "name": u.name,
                "agency_name": u.agency_name,
                "is_active": u.active,
            }
            for u in await self._external_units(organization_id)
        )
        agencies = [
            {"id": a.id, "name": a.name, "is_active": bool(a.is_active)}
            for a in (
                await self.db.execute(
                    select(ExternalAgency)
                    .where(ExternalAgency.organization_id == str(organization_id))
                    .order_by(ExternalAgency.name)
                )
            )
            .scalars()
            .all()
        ]
        seats = sorted(
            set(CANONICAL_POSITIONS)
            | set(
                await SchedulingService(self.db).department_seat_names(organization_id)
            )
        )
        return {
            "members": sorted(
                (
                    {
                        "id": m.id,
                        "name": m.display_name or m.username,
                        "membership_number": m.membership_number,
                        "status": m.status,
                    }
                    for m in members
                ),
                key=lambda m: m["name"].casefold(),
            ),
            "units": units,
            "agencies": agencies,
            "seats": seats,
        }

    # ------------------------------------------------------------------
    # Commit
    # ------------------------------------------------------------------

    async def commit(
        self, organization_id: str, import_id: str, committed_by: str
    ) -> ShiftHistoryImport:
        # Before the draft and the shifts it adds to: settling an imported
        # sign-up takes them this way round, and the hours written here weigh
        # those sign-ups again.
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        # Locked for the whole commit so two admins pressing Commit on the
        # same draft cannot both write it: the second waits, then finds it no
        # longer a draft.
        draft = await self.get_draft(organization_id, import_id, for_update=True)
        await self._refuse_a_stale_zone(draft)
        analysis, stored_rows = await self.analyze(draft)
        if analysis.blocking_issue_count:
            count = analysis.blocking_issue_count
            raise ImportNotReady(
                f"{count} {'issue still needs' if count == 1 else 'issues still need'} "
                "a decision before this import can be committed."
            )
        if not analysis.can_commit:
            raise ImportNotReady(
                "Nothing in this import is new: every row is excluded, skipped "
                "or already recorded."
            )

        org_id = str(organization_id)
        now = datetime.now(timezone.utc)
        note = f"Imported from {draft.source_filename}"
        source_system = _source_system(draft)
        outcomes: Dict[str, Tuple[str, str]] = {}
        ledger: List[ImportedSourceRecord] = []
        calls = CallTrackingService(self.db)

        def record(
            att: engine.Attendance, kind: str, record_id: str, where: str
        ) -> None:
            for row in att.rows:
                outcomes[row.id] = (ROW_IMPORTED, where)
                if row.source_id:
                    ledger.append(
                        ImportedSourceRecord(
                            id=generate_uuid(),
                            organization_id=org_id,
                            source_system=source_system,
                            source_id=row.source_id,
                            record_kind=kind,
                            record_id=record_id,
                            historical_import_id=draft.historical_import_id,
                        )
                    )

        def duplicate(att: engine.Attendance, where: str) -> None:
            for row in att.rows:
                outcomes[row.id] = (ROW_DUPLICATE, where)

        counts = {
            "shifts_created": 0,
            "shifts_updated": 0,
            "attendance_created": 0,
            "external_hours_created": 0,
            "members_created": 0,
            "agencies_created": 0,
            "external_units_created": 0,
            "duplicates_skipped": 0,
            "rows_skipped": sum(
                1 for r in analysis.rows if r.skipped_reason and not r.excluded
            ),
            "rows_excluded": sum(1 for r in analysis.rows if r.excluded),
        }

        new_members = await self._create_members(org_id, analysis, draft, now, counts)
        new_units = await self._create_external_units(org_id, analysis, counts)

        def member_id(ref: str) -> str:
            return new_members[ref] if ref.startswith("new:") else ref

        for proposed in analysis.shifts:
            work = [a for a in proposed.attendances if not a.duplicate_existing]
            counts["duplicates_skipped"] += len(proposed.attendances) - len(work)
            for att in proposed.attendances:
                if att.duplicate_existing:
                    duplicate(att, "Already on the schedule.")
            if not work:
                continue
            shift: Optional[Shift] = None
            if proposed.attaches_to_existing and proposed.existing_shift_id:
                # None if the shift was cancelled since the review; the crew
                # then gets a shift of its own rather than being dropped.
                shift = await self._lock_existing_shift(
                    org_id, proposed.existing_shift_id
                )
            created_shift = shift is None
            if shift is not None:
                counts["shifts_updated"] += 1
                existing_attendees, existing_assignees = await self._shift_people(
                    shift.id
                )
            else:
                shift = Shift(
                    id=generate_uuid(),
                    organization_id=org_id,
                    shift_date=proposed.shift_date,
                    start_time=min(a.start for a in work),
                    end_time=max(a.end for a in work),
                    apparatus_id=proposed.apparatus_id,
                    status=ShiftStatus.SCHEDULED,
                    duty_type=proposed.duty_type,
                    notes=note,
                    is_finalized=True,
                    finalized_at=now,
                    finalized_by=str(committed_by),
                    created_by=str(committed_by),
                )
                self.db.add(shift)
                await self.db.flush()
                counts["shifts_created"] += 1
                existing_attendees, existing_assignees = set(), set()

            for att in work:
                user_id = member_id(att.member_ref)
                if user_id in existing_attendees:
                    counts["duplicates_skipped"] += 1
                    duplicate(att, "Already on the schedule.")
                    continue
                if user_id not in existing_assignees:
                    self.db.add(
                        ShiftAssignment(
                            id=generate_uuid(),
                            organization_id=org_id,
                            shift_id=shift.id,
                            user_id=user_id,
                            position=att.seat,
                            assignment_status=AssignmentStatus.CONFIRMED,
                            assigned_by=str(committed_by),
                            confirmed_at=now,
                            notes=note,
                        )
                    )
                    existing_assignees.add(user_id)
                attendance = ShiftAttendance(
                    id=generate_uuid(),
                    shift_id=shift.id,
                    user_id=user_id,
                    checked_in_at=att.start,
                    checked_out_at=att.end,
                    duration_minutes=att.minutes,
                    call_count=att.call_count,
                )
                self.db.add(attendance)
                record(
                    att,
                    ImportedRecordKind.SHIFT_ATTENDANCE.value,
                    attendance.id,
                    f"Shift on {proposed.shift_date.isoformat()}.",
                )
                existing_attendees.add(user_id)
                counts["attendance_created"] += 1
            await self.db.flush()
            await self._snapshot_totals(shift, work)
            await self._record_typed_calls(
                calls, shift, org_id, work, str(committed_by), created_shift, counts
            )

        units_by_id = {u.id: u for u in await self._external_units(org_id)}
        for att in analysis.external:
            if att.duplicate_existing:
                counts["duplicates_skipped"] += 1
                duplicate(att, "Already logged as outside-agency hours.")
                continue
            kind, ref = att.unit_ref
            unit_id = new_units[ref] if kind == engine.NEW_EXTERNAL else ref
            unit = units_by_id[unit_id]
            role = att.role
            if not role and att.duty_type == engine.DUTY_ON_CALL:
                # Outside-agency hours have no duty type of their own; the role
                # is where the entry screen shows what the time was.
                role = "On call"
            entry = ExternalShiftHours(
                id=generate_uuid(),
                organization_id=org_id,
                user_id=member_id(att.member_ref),
                shift_date=att.local_date,
                duration_minutes=att.minutes,
                start_at=att.start,
                end_at=att.end,
                external_apparatus_id=unit.id,
                agency_name=unit.agency_name,
                apparatus_name=unit.name,
                role=role[:100] or None,
                call_count=att.call_count,
                notes=note,
                status=ExternalShiftHoursStatus.COUNTED.value,
                vouched_for=True,
            )
            self.db.add(entry)
            record(
                att,
                ImportedRecordKind.EXTERNAL_SHIFT_HOURS.value,
                entry.id,
                f"Outside-agency hours on {unit.name}.",
            )
            counts["external_hours_created"] += 1

        await self._remember(
            org_id, analysis, new_members, new_units, str(committed_by), now
        )

        self.db.add_all(ledger)
        try:
            await self.db.flush()
        except IntegrityError:
            # Another import entered one of these source rows between this
            # commit's ledger read and its write. Nothing here is kept: the
            # caller's session rolls back, and a reload shows the row skipped.
            raise ImportNotReady(
                "Another import recorded some of these rows while this one was "
                "being committed. Reload the review and commit again."
            )
        counts["source_rows_recorded"] = len(ledger)
        _set_row_outcomes(analysis, stored_rows, outcomes)

        draft.status = _COMMITTED
        draft.committed_by = str(committed_by)
        draft.committed_at = now
        draft.summary = counts
        # These hours may answer sign-ups the roster left unbacked.
        await ImportedSignupService(self.db).recheck(org_id)
        await self.db.commit()
        logger.info(
            "Shift history import {} committed for org {}: {}",
            draft.id,
            org_id,
            counts,
        )
        return draft

    async def _saved_mappings(self, organization_id: str) -> Dict[str, Dict[str, Any]]:
        """Remembered decisions by kind (member / unit / position), then key."""
        result = await self.db.execute(
            select(
                ShiftHistoryImportMapping.kind,
                ShiftHistoryImportMapping.source_key,
                ShiftHistoryImportMapping.mapping,
            ).where(ShiftHistoryImportMapping.organization_id == str(organization_id))
        )
        saved: Dict[str, Dict[str, Any]] = {
            kind.value: {} for kind in ShiftHistoryImportMappingKind
        }
        for kind, key, mapping in result.all():
            target = saved.get(kind)
            if target is not None and isinstance(mapping, dict):
                target[key] = mapping
        return saved

    async def _remember(
        self,
        organization_id: str,
        analysis: engine.Analysis,
        new_members: Dict[str, str],
        new_units: Dict[str, str],
        updated_by: str,
        now: datetime,
    ) -> None:
        """Keep this import's decisions for the department's next file.

        Only decisions a reviewer made (or a remembered one that was used
        again) are kept; automatic matches are re-derived each time. Members
        and outside units this commit created are remembered as the records
        created, so a later file maps to them instead of creating them again.
        """
        entries = member_mapping_entries(analysis.members, new_members)
        for unit in analysis.units:
            if unit.status != engine.UNIT_MAPPED:
                continue
            if unit.target_kind == engine.NEW_EXTERNAL:
                kind, unit_id = engine.EXTERNAL, new_units.get(unit.key)
            else:
                kind, unit_id = unit.target_kind or "", unit.target_id
            if kind and unit_id:
                remembered: Dict[str, Any] = {"action": kind, "id": unit_id}
                if kind == engine.OWN and unit.default_seat:
                    remembered["default_seat"] = unit.default_seat
                entries.append(
                    (ShiftHistoryImportMappingKind.UNIT.value, unit.key, remembered)
                )
        for position in analysis.positions:
            if position.status == engine.POSITION_MAPPED and position.seat:
                entries.append(
                    (
                        ShiftHistoryImportMappingKind.POSITION.value,
                        position.key,
                        {"seat": position.seat},
                    )
                )
        await self.upsert_mappings(organization_id, entries, updated_by, now)

    async def upsert_mappings(
        self,
        organization_id: str,
        entries: List[Tuple[str, str, Dict[str, Any]]],
        updated_by: str,
        now: datetime,
    ) -> None:
        """Store remembered decisions ``(kind, source key, mapping)``."""
        for kind, key, mapping in entries:
            # An upsert, so two imports committed at once that both settle the
            # same name cannot fail on the unique key and roll a commit back.
            statement = mysql_insert(ShiftHistoryImportMapping).values(
                id=generate_uuid(),
                organization_id=str(organization_id),
                kind=kind,
                source_key=key,
                mapping=mapping,
                updated_by=updated_by,
            )
            await self.db.execute(
                statement.on_duplicate_key_update(
                    mapping=statement.inserted.mapping,
                    updated_by=statement.inserted.updated_by,
                    updated_at=now,
                )
            )

    async def _create_members(
        self,
        organization_id: str,
        analysis: engine.Analysis,
        draft: ShiftHistoryImport,
        now: datetime,
        counts: Dict[str, int],
    ) -> Dict[str, str]:
        return await self.create_former_members(
            organization_id,
            analysis.members,
            f"shift history import of {draft.source_filename}",
            now,
            counts,
        )

    async def create_former_members(
        self,
        organization_id: str,
        resolutions: List[engine.MemberResolution],
        source_label: str,
        now: datetime,
        counts: Dict[str, int],
    ) -> Dict[str, str]:
        """Archived member records for the people the reviewer chose to create.

        No password and no invitation: these are records of people who served,
        not accounts. An archived member cannot sign in, and no email is sent.
        Archived rather than inactive, because these are former members:
        inactive reads as a current member who has stopped attending, which
        kept them on the current roster as though they might be expected back.
        """
        created: Dict[str, str] = {}
        taken_usernames = {
            (u.username or "").casefold()
            for u in (
                await self.db.execute(
                    select(User.username).where(
                        User.organization_id == str(organization_id)
                    )
                )
            ).all()
        }
        for resolution in resolutions:
            if resolution.status != engine.MEMBER_CREATE:
                continue
            identity = resolution.identity
            # Never None here: a member with nothing to be called by is a
            # blocking issue, and a commit with issues is refused.
            first, last = engine.new_member_name(resolution) or ("", "")
            username = identity.username
            # A name sign-in would refuse, or read as someone's email, is replaced.
            if not username or not SIGN_IN_USERNAME_PATTERN.fullmatch(username):
                base = _slug(f"{first} {last}") or "former.member"
                username = f"{base[:80]}.{secrets.token_hex(3)}"
                while username.casefold() in taken_usernames:
                    username = f"{base[:80]}.{secrets.token_hex(3)}"
            taken_usernames.add(username.casefold())
            user = User(
                id=generate_uuid(),
                organization_id=str(organization_id),
                username=username,
                email=identity.email
                or f"former-member-{secrets.token_hex(6)}@{_PLACEHOLDER_EMAIL_DOMAIN}",
                first_name=first or None,
                last_name=last or None,
                membership_number=identity.membership_number or None,
                password_hash=None,
                email_verified=False,
                status=UserStatus.ARCHIVED,
                status_changed_at=now,
                archived_at=now,
                status_change_reason=f"Created by {source_label}"[:1000],
            )
            self.db.add(user)
            created[resolution.ref or ""] = user.id
            counts["members_created"] = counts.get("members_created", 0) + 1
        await self.db.flush()
        return created

    async def _create_external_units(
        self,
        organization_id: str,
        analysis: engine.Analysis,
        counts: Dict[str, int],
    ) -> Dict[str, str]:
        """Outside agencies and units the reviewer chose to add, by unit key.

        Reuses an agency or unit of the same name if one exists by commit time
        — another admin may have added it while this draft sat — since both
        names are unique per organization / agency.
        """
        created: Dict[str, str] = {}
        org = str(organization_id)
        for unit in analysis.units:
            if unit.target_kind != engine.NEW_EXTERNAL:
                continue
            agency = None
            if unit.new_agency_id:
                agency = (
                    await self.db.execute(
                        select(ExternalAgency).where(
                            ExternalAgency.id == unit.new_agency_id,
                            ExternalAgency.organization_id == org,
                        )
                    )
                ).scalar_one_or_none()
            if agency is None:
                agency = (
                    await self.db.execute(
                        select(ExternalAgency).where(
                            ExternalAgency.organization_id == org,
                            func.lower(ExternalAgency.name)
                            == unit.new_agency_name.casefold(),
                        )
                    )
                ).scalar_one_or_none()
            if agency is None:
                agency = ExternalAgency(
                    id=generate_uuid(), organization_id=org, name=unit.new_agency_name
                )
                self.db.add(agency)
                await self.db.flush()
                counts["agencies_created"] += 1
            apparatus = (
                await self.db.execute(
                    select(ExternalApparatus).where(
                        ExternalApparatus.organization_id == org,
                        ExternalApparatus.agency_id == agency.id,
                        func.lower(ExternalApparatus.name)
                        == unit.new_unit_name.casefold(),
                    )
                )
            ).scalar_one_or_none()
            if apparatus is None:
                # Hidden from members until an officer offers it: a unit named
                # in an old file is as likely retired as in service, and a
                # hidden one cannot be logged against by mistake. The agency is
                # left as it is, so switching the unit on is the one step.
                apparatus = ExternalApparatus(
                    id=generate_uuid(),
                    organization_id=org,
                    agency_id=agency.id,
                    name=unit.new_unit_name,
                    is_active=False,
                )
                self.db.add(apparatus)
                await self.db.flush()
                counts["external_units_created"] += 1
            created[unit.key] = apparatus.id
        return created

    async def _record_typed_calls(
        self,
        calls: CallTrackingService,
        shift: Shift,
        organization_id: str,
        imported: List[engine.Attendance],
        recorded_by: str,
        created_shift: bool,
        counts: Dict[str, int],
    ) -> None:
        """File a shift's typed calls the way a close-out does.

        Each type's count is the most any one member logged on this shift —
        four members on one EMS call is one EMS call. A shift already on the
        schedule that has calls recorded keeps them: the people who closed it
        out knew better than a per-member export does.
        """
        type_counts: Dict[str, int] = {}
        for att in imported:
            for slug, value in att.call_counts.items():
                type_counts[slug] = max(type_counts.get(slug, 0), value)
        total = sum(type_counts.values())
        if not total:
            return
        if not created_shift and await calls.shift_response_count(str(shift.id)):
            return
        _, error = await calls.record_shift_calls(
            shift,
            organization_id,
            total,
            type_counts,
            recorded_by=recorded_by,
            source=CallSource.IMPORT,
        )
        if error:
            raise ImportNotReady(
                f"The shift on {shift.shift_date.isoformat()} could not record "
                f"its calls: {error}"
            )
        counts["calls_recorded"] = counts.get("calls_recorded", 0) + total
        if shift.call_count is None or created_shift:
            shift.call_count = total

    async def _lock_existing_shift(
        self, organization_id: str, shift_id: str
    ) -> Optional[Shift]:
        result = await self.db.execute(
            select(Shift)
            .where(
                Shift.id == str(shift_id),
                Shift.organization_id == str(organization_id),
                Shift.status != ShiftStatus.CANCELLED,
            )
            .with_for_update()
        )
        shift: Optional[Shift] = result.scalar_one_or_none()
        return shift

    async def _shift_people(self, shift_id: str) -> Tuple[set, set]:
        # Locking reads: the shift row is locked, but this transaction's
        # REPEATABLE READ snapshot predates that lock (pitfall #27), so a plain
        # read could miss a check-in committed while the commit waited.
        attendees = await self.db.execute(
            select(ShiftAttendance.user_id)
            .where(ShiftAttendance.shift_id == shift_id)
            .with_for_update()
        )
        assignees = await self.db.execute(
            select(ShiftAssignment.user_id)
            .where(ShiftAssignment.shift_id == shift_id)
            .with_for_update()
        )
        return {r[0] for r in attendees.all()}, {r[0] for r in assignees.all()}

    async def _snapshot_totals(
        self, shift: Shift, imported: List[engine.Attendance]
    ) -> None:
        """Keep a finalized shift's stored totals agreeing with its rows.

        ``total_hours`` is attendance plus approved pre-shift work, the same
        snapshot ``finalize_shift`` takes — recomputing it from attendance
        alone dropped an existing shift's approved prep time from its total
        whenever an import added crew to it. ``call_count`` is the shift's calls, not a sum over the crew —
        four members on one call is one call — so the best a per-member file
        can say is the largest count any one member logged. An existing
        shift's call count is left alone when it already has one.
        """
        if not shift.is_finalized:
            return
        shift.total_hours = await PreShiftWorkService(self.db).shift_total_hours(
            str(shift.id)
        )
        if shift.call_count is None:
            counts = [a.call_count for a in imported if a.call_count is not None]
            if counts:
                shift.call_count = max(counts)


def _row_unit_key(
    row: ShiftHistoryImportRow,
    edits: Optional[Mapping[str, Any]],
    column_mapping: Mapping[str, Any],
) -> str:
    values = engine.effective_values(row.raw or {}, edits, column_mapping)
    return engine.unit_key(values["unit"], values["agency"])


def _moves_the_shift(
    row: ShiftHistoryImportRow,
    edits: Mapping[str, Any],
    column_mapping: Mapping[str, Any],
) -> bool:
    """Whether these edits change which shift the row belongs to."""
    before = engine.effective_values(row.raw or {}, row.edits, column_mapping)
    after = engine.effective_values(row.raw or {}, edits, column_mapping)
    return any(before[f] != after[f] for f in engine.SHIFT_PLACEMENT_FIELDS)


def _unit_target(mapping: Any) -> Any:
    """What a unit mapping points at, leaving out the default seat."""
    if not isinstance(mapping, Mapping):
        return None
    return {k: v for k, v in mapping.items() if k != "default_seat"}


def _aware(value: datetime) -> datetime:
    # MySQL returns naive datetimes for DateTime(timezone=True); they are UTC.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _as_mapping(value: Any) -> Dict[str, Any]:
    return dict(value) if isinstance(value, dict) else {}


def member_mapping_entries(
    resolutions: List[engine.MemberResolution], new_members: Mapping[str, str]
) -> List[Tuple[str, str, Dict[str, Any]]]:
    """Member decisions worth remembering for the department's next file: a
    reviewer's mapping, and a created member as a mapping to its record."""
    entries: List[Tuple[str, str, Dict[str, Any]]] = []
    for member in resolutions:
        if member.status == engine.MEMBER_MAPPED and member.user_id:
            user_id: Optional[str] = member.user_id
        elif member.status == engine.MEMBER_CREATE and member.ref in new_members:
            user_id = new_members[member.ref or ""]
        else:
            continue
        entries.append(
            (
                ShiftHistoryImportMappingKind.MEMBER.value,
                member.key,
                {"action": "map", "user_id": user_id},
            )
        )
    return entries


def _source_system(draft: ShiftHistoryImport) -> str:
    return draft.source_system or DIRECT_UPLOAD_SOURCE_SYSTEM


def _seat_names(positions: Any) -> Tuple[str, ...]:
    """The seat names an apparatus record lists, in its own order."""
    names: List[str] = []
    for slot in SchedulingService.normalize_positions(positions):
        name = str(slot.get("position") or "").strip()
        if name and name not in names:
            names.append(name)
    return tuple(names)


def _set_row_outcomes(
    analysis: engine.Analysis,
    stored_rows: List[ShiftHistoryImportRow],
    written: Mapping[str, Tuple[str, str]],
) -> None:
    """Record on every row what the commit did with it."""
    parsed = {r.id: r for r in analysis.rows}
    for row in stored_rows:
        result = parsed.get(row.id)
        if row.id in written:
            outcome, detail = written[row.id]
        elif result is not None and result.excluded:
            outcome, detail = ROW_EXCLUDED, "Excluded during review."
        elif result is not None and result.skipped_reason:
            outcome, detail = ROW_SKIPPED, result.skipped_reason
        else:
            outcome, detail = ROW_SKIPPED, "Not imported."
        row.outcome = outcome
        row.outcome_detail = detail[:255]


# ----------------------------------------------------------------------
# Presentation
# ----------------------------------------------------------------------


def summary_view(draft: ShiftHistoryImport) -> Dict[str, Any]:
    return {
        "id": draft.id,
        "status": draft.status,
        "source_filename": draft.source_filename,
        "timezone": draft.timezone,
        "row_count": draft.row_count,
        "created_by": draft.created_by,
        "committed_by": draft.committed_by,
        "created_at": draft.created_at,
        "committed_at": draft.committed_at,
        "summary": draft.summary,
        "source_system": draft.source_system,
        "historical_import_id": draft.historical_import_id,
    }


def _attendance_view(att: engine.Attendance) -> Dict[str, Any]:
    return {
        "key": att.key,
        "row_ids": [r.id for r in att.rows],
        "line_numbers": [r.line_number for r in att.rows],
        "member_ref": att.member_ref,
        "unit_kind": att.unit_ref[0],
        "unit_ref": att.unit_ref[1],
        "seat": att.seat,
        "role": att.role,
        "start": att.start,
        "end": att.end,
        "local_date": att.local_date,
        "minutes": att.minutes,
        "call_count": att.call_count,
        "call_counts": dict(att.call_counts),
        "duty_type": att.duty_type,
        "joined": att.joined,
        "confidence": att.confidence,
        "needs_confirmation": att.needs_confirmation,
        "duplicate_existing": att.duplicate_existing,
    }


def analysis_view(
    analysis: engine.Analysis,
    stored_rows: List[ShiftHistoryImportRow],
    options: Dict[str, Any],
) -> Dict[str, Any]:
    stored = {r.id: r for r in stored_rows}
    placement: Dict[str, Dict[str, str]] = {}
    for shift in analysis.shifts:
        for att in shift.attendances:
            for row in att.rows:
                placement[row.id] = {"shift_key": shift.key, "attendance_key": att.key}
    for att in analysis.external:
        for row in att.rows:
            placement[row.id] = {"external_key": att.key, "attendance_key": att.key}

    rows = []
    for row in analysis.rows:
        source = stored.get(row.id)
        rows.append(
            {
                "id": row.id,
                "line_number": row.line_number,
                "raw": (source.raw if source else {}) or {},
                "edits": source.edits if source else None,
                "values": row.values,
                "excluded": row.excluded,
                "match_decision": row.match_decision,
                "keep_separate": row.keep_separate,
                "skipped_reason": row.skipped_reason,
                "errors": row.errors,
                "start": row.start,
                "end": row.end,
                "local_date": row.local_date,
                "minutes": row.minutes,
                "stated_minutes": row.stated_minutes,
                "duty_type": row.duty_type,
                "source_id": row.source_id or None,
                "member_key": row.identity.key if row.identity.has_any else None,
                "unit_key": row.unit_key if row.values["unit"] else None,
                "position_key": row.position_key,
                **placement.get(row.id, {}),
            }
        )

    attendances = [a for s in analysis.shifts for a in s.attendances]
    duplicates = sum(1 for a in attendances + analysis.external if a.duplicate_existing)
    return {
        "can_commit": analysis.can_commit,
        "blocking_issue_count": analysis.blocking_issue_count,
        "counts": {
            "rows": len(analysis.rows),
            "excluded": sum(1 for r in analysis.rows if r.excluded),
            "skipped": sum(
                1 for r in analysis.rows if r.skipped_reason and not r.excluded
            ),
            "with_errors": sum(
                1
                for r in analysis.rows
                if r.errors and not r.excluded and not r.skipped_reason
            ),
            "new_shifts": sum(1 for s in analysis.shifts if not s.attaches_to_existing),
            "existing_shifts": sum(
                1 for s in analysis.shifts if s.attaches_to_existing
            ),
            "attendances": len(attendances),
            "external_entries": len(analysis.external),
            "duplicates": duplicates,
        },
        "rows": rows,
        "members": [
            {
                "key": m.key,
                "display_name": m.identity.display_name,
                "first_name": m.identity.first,
                "last_name": m.identity.last,
                "membership_number": m.identity.membership_number,
                "email": m.identity.email,
                "username": m.identity.username,
                "status": m.status,
                "user_id": m.user_id,
                "new_first_name": m.new_first,
                "new_last_name": m.new_last,
                "candidate_ids": m.candidate_ids,
                "reason": m.reason,
                "row_count": len(m.row_ids),
                "remembered": m.remembered,
            }
            for m in analysis.members
        ],
        "units": [
            {
                "key": u.key,
                "unit": u.unit,
                "agency": u.agency,
                "status": u.status,
                "target_kind": u.target_kind,
                "target_id": u.target_id,
                "candidates": [{"kind": k, "id": i} for k, i in u.candidates],
                "new_agency_name": u.new_agency_name,
                "new_agency_id": u.new_agency_id,
                "new_unit_name": u.new_unit_name,
                "default_seat": u.default_seat,
                "row_count": len(u.row_ids),
                "remembered": u.remembered,
            }
            for u in analysis.units
        ],
        "positions": [
            {
                "key": p.key,
                "source": p.source,
                "status": p.status,
                "seat": p.seat,
                "row_count": len(p.row_ids),
                "remembered": p.remembered,
            }
            for p in analysis.positions
        ],
        "shifts": [
            {
                "key": s.key,
                "apparatus_id": s.apparatus_id,
                "shift_date": s.shift_date,
                "start": s.start,
                "end": s.end,
                "existing_shift_id": s.existing_shift_id,
                "existing_confidence": s.existing_confidence,
                "existing_status": s.existing_status,
                "duty_type": s.duty_type,
                "attendances": [_attendance_view(a) for a in s.attendances],
            }
            for s in analysis.shifts
        ],
        "external": [_attendance_view(a) for a in analysis.external],
        "issues": [
            {
                "code": i.code,
                "message": i.message,
                "blocking": i.blocking,
                "row_ids": i.row_ids,
                "ref": i.ref,
            }
            for i in analysis.issues
        ],
        "options": options,
    }
