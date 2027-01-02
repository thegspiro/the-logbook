"""
Historical data import: the upload, its column settings, routing, the shift
review batches it hands on, and the per-row log of what became of each row.

The rules live in ``historical_import_engine`` as pure functions. This service
loads and stores what they need. It writes no shifts, attendance or hours
itself — the shift history import does that when a batch is committed, and
enters every row it writes in the ``imported_source_records`` ledger, which is
what this service reads back to report a row as imported.
"""

import copy
import csv
import hashlib
import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from difflib import SequenceMatcher
from types import SimpleNamespace
from typing import (
    Any,
    Dict,
    FrozenSet,
    Iterator,
    List,
    Mapping,
    NamedTuple,
    Optional,
    Tuple,
)
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from loguru import logger
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.event import Event, EventType
from app.models.historical_import import (
    HistoricalImport,
    HistoricalImportRow,
    HistoricalImportStatus,
    ImportedRecordKind,
    ImportedSourceRecord,
)
from app.models.meeting import (
    AttendanceRecordedVia,
    AttendanceReview,
    Meeting,
    MeetingAttendee,
    MeetingStatus,
    MeetingType,
)
from app.models.shift_history_import import (
    ShiftHistoryImport,
    ShiftHistoryImportRow,
    ShiftHistoryImportStatus,
)
from app.models.training import (
    RequirementType,
    TrainingCourse,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingSessionRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    MemberServicePeriod,
    Organization,
    User,
)
from app.services import historical_import_engine as engine
from app.services import shift_history_import_engine as shift_engine
from app.services.external_course_mapping import (
    SUGGESTION_THRESHOLD,
    course_category_id,
    normalize_course_title,
)
from app.services.historical_import_undo import DRILL_EVENTS_REUSED, meeting_content
from app.services.imported_gathering import event_already_held
from app.services.imported_signup_service import ImportedSignupService
from app.services.membership_tier_service import current_stint_start
from app.services.shift_history_import_service import (
    ShiftHistoryImportService,
    member_mapping_entries,
)
from app.utils.counted import counted
from app.utils.csv_reading import readable_csv, surplus_values_problem
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_timezone import (
    resolve_scheduling_timezone,
    scheduling_timezone,
    to_local,
    today_in,
)

_DRAFT_BATCH = ShiftHistoryImportStatus.DRAFT.value

# Rows are inserted in chunks: a whole department's history is tens of
# thousands of rows, and one INSERT that size is a packet MySQL may refuse.
_INSERT_CHUNK = 2_000


class HistoricalImportNotFound(LookupError):
    pass


class HistoricalImportLocked(ValueError):
    """A change refused because review batches built from it are open."""


class HistoricalImportNotReady(ValueError):
    """A commit refused: decisions remain, or there is nothing to write."""


def read_csv(text: str) -> Tuple[List[str], List[Tuple[int, Dict[str, str]]]]:
    """Header row, and data rows with the line each is on in the file.

    Refuses what cannot be read faithfully.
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
    named = [h for h in headers if h]
    if not named:
        raise ValueError("The file has no header row.")
    if len(set(h.casefold() for h in named)) != len(named):
        raise ValueError(
            "The header row repeats a column name. Rename the duplicate so each "
            "column can be told apart."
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
    return named, rows


def _validate_timezone(name: str) -> str:
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"'{name}' is not a time zone.")
    return name


def _clean_source_system(value: str) -> str:
    cleaned = " ".join(value.split())
    if not cleaned:
        raise ValueError("Name the system the file came from.")
    if len(cleaned) > 100:
        raise ValueError("The source system name is longer than 100 characters.")
    return cleaned


class _MeetingSpan(NamedTuple):
    """When an imported meeting ran: the event's UTC bounds, and the meeting
    record's date and times on the department's wall clock."""

    starts_at: datetime
    ends_at: datetime
    meeting_date: date
    start_time: time
    end_time: time
    # engine.meeting_source_id: of the rows' earliest start, or of the file
    # date when no row wrote one.
    source_id: str
    # Every key the meeting could have been made under: the other mode reads
    # the same evening and keys it the other way, and a meeting made in one
    # and deleted must not be made again by switching to the other.
    aliases: FrozenSet[str] = frozenset()

    def made_in(self, made: Mapping[str, str]) -> bool:
        return any(key in made for key in self.aliases | {self.source_id})


@dataclass
class _MeetingGroup:
    """The rows of one department date, gathered into one meeting."""

    day: engine.MeetingDay
    # The schedule's window on the first file date seen: the meeting's times
    # in schedule mode, and in column mode when no row wrote a start.
    window: Tuple[datetime, datetime]
    file_dates: set[date] = field(default_factory=set)
    # The file dates whose schedule window falls on this meeting's department
    # date: the meeting schedule mode reads from them is this one. A file
    # date can hold a second evening, which that key must not stand for.
    schedule_dates: set[date] = field(default_factory=set)
    # Each row's own start, in either mode: column mode groups by it, and
    # schedule mode needs it to recognise a meeting column mode made.
    row_starts: List[datetime] = field(default_factory=list)
    starts: List[datetime] = field(default_factory=list)
    ends: List[datetime] = field(default_factory=list)

    def span(self, department_tz: ZoneInfo) -> _MeetingSpan:
        """The evening as the members logged it, the window when they wrote
        no start, and the window's length when no end follows the start."""
        starts_at, ends_at = self.window
        source_id = engine.meeting_source_id(
            min(self.starts) if self.starts else min(self.file_dates)
        )
        if self.starts:
            length = ends_at - starts_at
            starts_at = min(self.starts)
            latest = max(self.ends) if self.ends else None
            ends_at = latest if latest and latest > starts_at else starts_at + length
        return _MeetingSpan(
            starts_at=starts_at,
            ends_at=ends_at,
            meeting_date=self.day.day,
            start_time=to_local(starts_at, department_tz).time().replace(tzinfo=None),
            end_time=to_local(ends_at, department_tz).time().replace(tzinfo=None),
            source_id=source_id,
            aliases=frozenset(
                {engine.meeting_source_id(d) for d in self.schedule_dates}
                # Every row's start, not the earliest: the other mode may
                # have read fewer rows, and keyed on a later one.
                | {engine.meeting_source_id(start) for start in self.row_starts}
            ),
        )


class HistoricalImportService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.shift_imports = ShiftHistoryImportService(db)

    # ------------------------------------------------------------------
    # Imports
    # ------------------------------------------------------------------

    async def create(
        self,
        organization_id: str,
        created_by: str,
        filename: str,
        text: str,
        source_system: str,
        timezone_name: Optional[str],
    ) -> HistoricalImport:
        headers, rows = read_csv(text)
        record = await self.stage(
            organization_id,
            created_by,
            filename,
            headers,
            rows,
            source_system,
            timezone_name,
        )
        await self.db.commit()
        await self.db.refresh(record)
        return record

    async def stage(
        self,
        organization_id: str,
        created_by: str,
        filename: str,
        headers: List[str],
        rows: List[Tuple[int, Dict[str, str]]],
        source_system: str,
        timezone_name: Optional[str],
        settings: Optional[engine.Settings] = None,
    ) -> HistoricalImport:
        """Store rows already read, without committing.

        An uploaded file arrives here through ``create``; rows read from
        another application's database come straight here, so that what was
        pulled is remembered in the same transaction as the import.
        ``settings`` says what each column is when the caller knows, rather
        than guessing from the headers.
        """
        system = _clean_source_system(source_system)
        tz_name = await self._file_timezone(organization_id, timezone_name)
        if settings is None:
            settings = await self._detect_settings(organization_id, headers)
        record = HistoricalImport(
            id=generate_uuid(),
            organization_id=str(organization_id),
            status=HistoricalImportStatus.DRAFT.value,
            source_filename=filename[:255],
            source_system=system,
            timezone=tz_name,
            headers=headers,
            column_mapping=dict(settings.column_mapping),
            hour_columns=dict(settings.hour_columns),
            call_columns=dict(settings.call_columns),
            row_count=len(rows),
            created_by=str(created_by),
        )
        record.summary = engine.summarize(
            engine.route_rows(
                [
                    engine.RowInput(id=str(line), line_number=line, raw=row)
                    for line, row in rows
                ],
                self.settings(record),
            )
        )
        self.db.add(record)
        await self.db.flush()
        for start in range(0, len(rows), _INSERT_CHUNK):
            self.db.add_all(
                HistoricalImportRow(
                    id=generate_uuid(),
                    import_id=record.id,
                    line_number=line_number,
                    raw=row,
                )
                for line_number, row in rows[start : start + _INSERT_CHUNK]
            )
            await self.db.flush()
        return record

    async def _detect_settings(
        self, organization_id: str, headers: List[str]
    ) -> engine.Settings:
        column_mapping = engine.detect_column_mapping(headers)
        taken = list(column_mapping.values())
        hour_columns = engine.detect_hour_columns(headers, taken)
        return engine.Settings(
            column_mapping=column_mapping,
            hour_columns=hour_columns,
            call_columns=engine.detect_call_columns(
                headers,
                await self.shift_imports.call_type_options(organization_id),
                taken + list(hour_columns),
            ),
        )

    async def list_imports(self, organization_id: str) -> List[HistoricalImport]:
        result = await self.db.execute(
            select(HistoricalImport)
            .where(HistoricalImport.organization_id == str(organization_id))
            .order_by(HistoricalImport.created_at.desc())
        )
        return list(result.scalars().all())

    async def get(
        self, organization_id: str, import_id: str, *, for_update: bool = False
    ) -> HistoricalImport:
        if for_update:
            # Before the row: matching sign-ups holds this and then reads every
            # import's row, so taking them the other way round would deadlock.
            await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        query = select(HistoricalImport).where(
            HistoricalImport.id == str(import_id),
            HistoricalImport.organization_id == str(organization_id),
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        found: Optional[HistoricalImport] = (
            await self.db.execute(query)
        ).scalar_one_or_none()
        if found is None:
            raise HistoricalImportNotFound("Import not found")
        return found

    async def rows(self, record: HistoricalImport) -> List[engine.RowInput]:
        result = await self.db.execute(
            select(
                HistoricalImportRow.id,
                HistoricalImportRow.line_number,
                HistoricalImportRow.raw,
            )
            .where(HistoricalImportRow.import_id == record.id)
            .order_by(HistoricalImportRow.line_number)
        )
        return [
            engine.RowInput(id=r.id, line_number=r.line_number, raw=r.raw or {})
            for r in result.all()
        ]

    async def batches(self, record: HistoricalImport) -> List[ShiftHistoryImport]:
        result = await self.db.execute(
            select(ShiftHistoryImport)
            .where(
                ShiftHistoryImport.historical_import_id == record.id,
                ShiftHistoryImport.organization_id == record.organization_id,
            )
            .order_by(ShiftHistoryImport.created_at, ShiftHistoryImport.source_filename)
        )
        return list(result.scalars().all())

    async def discard(self, organization_id: str, import_id: str) -> int:
        """Delete the import and its batches still in review.

        Batches already committed stay: what they wrote is ordinary schedule
        data now, and the ledger keeps recognising their rows. Returns how many
        open batches went with it.
        """
        record = await self.get(organization_id, import_id, for_update=True)
        open_batches = [
            b for b in await self.batches(record) if b.status == _DRAFT_BATCH
        ]
        for batch in open_batches:
            await self.db.delete(batch)
        await self.db.delete(record)
        await self.db.commit()
        return len(open_batches)

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------

    def settings(self, record: HistoricalImport) -> engine.Settings:
        return engine.Settings(
            column_mapping=_as_str_mapping(record.column_mapping),
            hour_columns=_as_str_mapping(record.hour_columns),
            call_columns=_as_str_mapping(record.call_columns),
        )

    async def _file_timezone(
        self, organization_id: str, timezone_name: Optional[str]
    ) -> str:
        """The zone a file is read in: always the department's.

        A file read in another zone has dates that are not the department's,
        and every step that groups rows by date (drills, meetings) would then
        split one evening across two dates or merge two into one. Naming the
        department's own zone is accepted; any other is refused.
        """
        department = scheduling_timezone(await self._organization(organization_id))
        if timezone_name and _validate_timezone(timezone_name) != department.key:
            raise ValueError(
                f"Files are read in the department's time zone, {department.key}. "
                "Export the file in that time zone and upload it again."
            )
        return department.key

    async def update_settings(
        self,
        record: HistoricalImport,
        *,
        source_system: Optional[str] = None,
        timezone_name: Optional[str] = None,
        column_mapping: Optional[Mapping[str, Optional[str]]] = None,
        hour_columns: Optional[Mapping[str, Optional[str]]] = None,
        call_columns: Optional[Mapping[str, Optional[str]]] = None,
    ) -> None:
        """Change how the file is read.

        Refused while a shift batch built from these settings is still in
        review: it would go on reading the file the old way, and its rows would
        no longer match the log. Committed batches do not lock anything — the
        ledger skips their rows if the file is routed again. A change that
        would keep the ledger from recognising them is refused.
        """
        if await self._open_batch_count(record):
            raise HistoricalImportLocked(
                "Shift batches built from these settings are still in review. "
                "Commit or discard them before changing how the file is read."
            )
        headers = set(record.headers or [])
        previous_system = record.source_system
        previous_settings = self.settings(record)
        if source_system is not None:
            record.source_system = _clean_source_system(source_system)
        if timezone_name is not None:
            record.timezone = await self._file_timezone(
                record.organization_id, timezone_name
            )

        mapping = (
            _as_str_mapping(record.column_mapping)
            if column_mapping is None
            else self._clean_column_mapping(headers, column_mapping)
        )
        hours = (
            _as_str_mapping(record.hour_columns)
            if hour_columns is None
            else self._clean_hour_columns(headers, hour_columns)
        )
        calls = (
            _as_str_mapping(record.call_columns)
            if call_columns is None
            else await self._clean_call_columns(
                record.organization_id, headers, call_columns
            )
        )
        used: Dict[str, str] = {}
        for role, columns in (
            ("a field", mapping.values()),
            ("hours", hours.keys()),
            ("calls", calls.keys()),
        ):
            for header in columns:
                if header in used:
                    raise ValueError(
                        f"'{header}' is mapped as both {used[header]} and {role}."
                    )
                used[header] = role
        record.column_mapping = mapping
        record.hour_columns = hours
        record.call_columns = calls
        rows, routings = await self.route(record)
        await self._refuse_importing_again(
            record, previous_system, previous_settings, rows, routings
        )
        record.summary = engine.summarize(routings)
        await self.db.commit()

    async def _refuse_importing_again(
        self,
        record: HistoricalImport,
        previous_system: str,
        previous_settings: engine.Settings,
        rows: List[engine.RowInput],
        routings: List[engine.RowRouting],
    ) -> None:
        """Refuse settings under which this import's committed rows look new.

        The ledger knows a row by its source system and row id. Change either
        and the next commit of the same step writes every record again.
        """
        result = await self.db.execute(
            select(ImportedSourceRecord.source_id).where(
                ImportedSourceRecord.organization_id == record.organization_id,
                ImportedSourceRecord.historical_import_id == record.id,
            )
        )
        written = {source_id for (source_id,) in result.all()}
        if not written:
            return
        now = {
            (item.row_id, item.hours_column): item.source_id
            for routing in routings
            for item in routing.items
        }
        if record.source_system != previous_system or any(
            item.source_id in written
            and now.get((item.row_id, item.hours_column), item.source_id) not in written
            for routing in engine.route_rows(rows, previous_settings)
            for item in routing.items
        ):
            raise HistoricalImportLocked(
                "Rows from this file are already imported, and this change would "
                "make them look new, so the next commit would import them a second "
                "time. Undo the imported steps first, or keep the source system, "
                "the row id column and the hours columns they were read with."
            )

    @staticmethod
    def _clean_column_mapping(
        headers: set, column_mapping: Mapping[str, Optional[str]]
    ) -> Dict[str, str]:
        cleaned: Dict[str, str] = {}
        for field_name, header in column_mapping.items():
            if field_name not in engine.FIELDS:
                raise ValueError(f"'{field_name}' is not an import field.")
            if not header:
                continue
            if header not in headers:
                raise ValueError(f"'{header}' is not a column in the file.")
            if header in cleaned.values():
                raise ValueError(f"'{header}' is mapped to two fields.")
            cleaned[field_name] = header
        return cleaned

    @staticmethod
    def _clean_hour_columns(
        headers: set, hour_columns: Mapping[str, Optional[str]]
    ) -> Dict[str, str]:
        cleaned: Dict[str, str] = {}
        for header, record_type in hour_columns.items():
            if header not in headers:
                raise ValueError(f"'{header}' is not a column in the file.")
            if not record_type or record_type == engine.IGNORE:
                continue
            if record_type not in engine.RECORD_TYPES:
                raise ValueError(f"'{record_type}' is not a kind of hours.")
            cleaned[header] = record_type
        return cleaned

    async def _clean_call_columns(
        self,
        organization_id: str,
        headers: set,
        call_columns: Mapping[str, Optional[str]],
    ) -> Dict[str, str]:
        slugs = await self.shift_imports.call_type_slugs(organization_id)
        cleaned: Dict[str, str] = {}
        for header, slug in call_columns.items():
            if header not in headers:
                raise ValueError(f"'{header}' is not a column in the file.")
            if not slug:
                continue
            if slug not in slugs:
                raise ValueError(
                    f"'{slug}' is not one of this department's call types."
                )
            if slug in cleaned.values():
                raise ValueError(f"Two columns are mapped to the '{slug}' call type.")
            cleaned[header] = slug
        return cleaned

    async def _open_batch_count(self, record: HistoricalImport) -> int:
        return sum(1 for b in await self.batches(record) if b.status == _DRAFT_BATCH)

    # ------------------------------------------------------------------
    # Routing
    # ------------------------------------------------------------------

    async def route(
        self, record: HistoricalImport
    ) -> Tuple[List[engine.RowInput], List[engine.RowRouting]]:
        rows = await self.rows(record)
        return rows, engine.route_rows(rows, self.settings(record))

    async def imported_source_ids(
        self, record: HistoricalImport, routings: List[engine.RowRouting]
    ) -> frozenset:
        ids = sorted({i.source_id for r in routings for i in r.items})
        found: set = set()
        for start in range(0, len(ids), 1000):
            result = await self.db.execute(
                select(ImportedSourceRecord.source_id).where(
                    ImportedSourceRecord.organization_id == record.organization_id,
                    ImportedSourceRecord.source_system == record.source_system,
                    ImportedSourceRecord.source_id.in_(ids[start : start + 1000]),
                )
            )
            found.update(r[0] for r in result.all())
        return frozenset(found)

    async def detail(self, record: HistoricalImport) -> Dict[str, Any]:
        summary = record.summary
        if not isinstance(summary, dict):
            _, routings = await self.route(record)
            summary = engine.summarize(routings)
        # The shift rows committed through shift review: the screen shows this
        # under "Shifts and on-call time". Each of these entries is one file
        # row; the other steps' entries (training records, drill sessions,
        # admin hours, the staffing roster) are not shift rows, and a drill
        # session or a roster seat is not a file row at all.
        imported = (
            await self.db.execute(
                select(func.count(ImportedSourceRecord.id)).where(
                    ImportedSourceRecord.organization_id == record.organization_id,
                    ImportedSourceRecord.historical_import_id == record.id,
                    ImportedSourceRecord.record_kind.in_(
                        [
                            ImportedRecordKind.SHIFT_ATTENDANCE.value,
                            ImportedRecordKind.EXTERNAL_SHIFT_HOURS.value,
                        ]
                    ),
                )
            )
        ).scalar() or 0
        batches = await self.batches(record)
        return {
            "import": summary_view(record),
            "headers": list(record.headers or []),
            "column_mapping": _as_str_mapping(record.column_mapping),
            "hour_columns": _as_str_mapping(record.hour_columns),
            "call_columns": _as_str_mapping(record.call_columns),
            "fields": list(engine.FIELDS),
            "record_types": list(engine.RECORD_TYPES),
            "importable_types": list(
                engine.SHIFT_TYPES + engine.ADMIN_TYPES + engine.TRAINING_TYPES_ROUTED
            ),
            "call_types": await self.shift_imports.call_type_options(
                record.organization_id
            ),
            "routing": summary,
            "rows_imported": int(imported),
            "batches": [batch_view(b) for b in batches],
            "settings_locked": any(b.status == _DRAFT_BATCH for b in batches),
        }

    async def create_shift_batches(
        self, organization_id: str, import_id: str, routed_by: str
    ) -> List[ShiftHistoryImport]:
        """Hand the shift and on-call rows to the shift history import.

        Each batch is an ordinary shift history draft, reviewed and committed
        on that screen. Rows the ledger already holds are left out, which is
        what makes routing the file again — after a batch is discarded, or to
        pick up rows an earlier pass could not read — safe.
        """
        record = await self.get(organization_id, import_id, for_update=True)
        if await self._open_batch_count(record):
            raise HistoricalImportLocked(
                "Shift batches from this file are already in review. Commit or "
                "discard them first."
            )
        settings = self.settings(record)
        if not any(t in engine.SHIFT_TYPES for t in settings.hour_columns.values()):
            raise ValueError(
                "No column is marked as shift or on-call hours, so there is "
                "nothing to send."
            )
        rows, routings = await self.route(record)
        imported = await self.imported_source_ids(record, routings)
        planned = engine.build_shift_batches(rows, routings, settings, imported)
        if not planned:
            raise ValueError(
                "Every shift and on-call row in this file has already been " "imported."
            )
        column_mapping = engine.shift_column_mapping(settings)
        headers = list(column_mapping)
        created: List[ShiftHistoryImport] = []
        for batch in planned:
            draft = ShiftHistoryImport(
                id=generate_uuid(),
                organization_id=record.organization_id,
                status=_DRAFT_BATCH,
                source_filename=f"{record.source_filename} (shifts {batch.label})"[
                    :255
                ],
                timezone=record.timezone,
                headers=headers,
                column_mapping=column_mapping,
                member_mappings={},
                unit_mappings={},
                position_mappings={},
                existing_shift_decisions={},
                historical_import_id=record.id,
                source_system=record.source_system,
                row_count=len(batch.rows),
                created_by=str(routed_by),
            )
            self.db.add(draft)
            await self.db.flush()
            for start in range(0, len(batch.rows), _INSERT_CHUNK):
                self.db.add_all(
                    ShiftHistoryImportRow(
                        id=generate_uuid(),
                        import_id=draft.id,
                        line_number=line_number,
                        raw=values,
                        excluded=False,
                    )
                    for line_number, values in batch.rows[start : start + _INSERT_CHUNK]
                )
                await self.db.flush()
            created.append(draft)
        record.status = HistoricalImportStatus.ROUTED.value
        record.routed_by = str(routed_by)
        record.routed_at = datetime.now(timezone.utc)
        await self.db.commit()
        logger.info(
            "Historical import {} sent {} shift batch(es) for org {}",
            record.id,
            len(created),
            record.organization_id,
        )
        return created

    async def discard_open_batches(self, organization_id: str, import_id: str) -> int:
        """Throw away the shift batches still in review, unlocking the settings."""
        record = await self.get(organization_id, import_id, for_update=True)
        open_ids = [
            b.id for b in await self.batches(record) if b.status == _DRAFT_BATCH
        ]
        if open_ids:
            await self.db.execute(
                delete(ShiftHistoryImport).where(
                    ShiftHistoryImport.id.in_(open_ids),
                    ShiftHistoryImport.organization_id == record.organization_id,
                )
            )
        await self.db.commit()
        return len(open_ids)

    # ------------------------------------------------------------------
    # Log
    # ------------------------------------------------------------------

    async def log_rows(self, record: HistoricalImport) -> Iterator[List[str]]:
        """One line per record a row became — or per row that became nothing —
        with where it stands: imported, in review, skipped, or still to come."""
        rows, routings = await self.route(record)
        imported = await self.imported_source_ids(record, routings)
        batches = await self.batches(record)
        batch_rows = await self._batch_rows(batches)
        by_id = {b.id: b for b in batches}

        def placement(item: engine.RoutedItem) -> Tuple[str, str]:
            found = batch_rows.get(item.source_id)
            if found is not None:
                batch = by_id[found.import_id]
                if batch.status == _DRAFT_BATCH:
                    return "in_review", f"In review in {batch.source_filename}."
                if found.outcome:
                    return found.outcome, found.outcome_detail or ""
            if item.source_id in imported:
                if item.record_type in engine.ADMIN_TYPES:
                    return "imported", "Imported as an Admin Hours entry."
                if item.record_type in engine.TRAINING_TYPES_ROUTED:
                    return "imported", "Imported as a training record."
                return "imported", "Imported by an earlier import."
            if item.record_type in engine.SHIFT_TYPES:
                return "not_sent", "Not yet sent to shift review."
            if item.record_type in engine.ADMIN_TYPES:
                return "not_sent", "Not yet committed as Admin Hours."
            if item.record_type in engine.TRAINING_TYPES_ROUTED:
                return "not_sent", "Not yet committed as training records."
            return (
                "waiting",
                f"{item.record_type.replace('_', ' ').capitalize()} hours are "
                "imported in a later step.",
            )

        def generate() -> Iterator[List[str]]:
            yield [
                "line",
                "source_id",
                "record_type",
                "hours",
                "date",
                "outcome",
                "detail",
                "clean_up",
            ]
            for routing in routings:
                if not routing.items:
                    yield [
                        str(routing.line_number),
                        "",
                        "",
                        "",
                        "",
                        "error" if routing.errors else "skipped",
                        " ".join(routing.errors) or (routing.skipped_reason or ""),
                        "",
                    ]
                    continue
                for item in routing.items:
                    outcome, detail = placement(item)
                    if routing.errors:
                        detail = " ".join(routing.errors + [detail])
                    yield [
                        str(item.line_number),
                        item.source_id,
                        item.record_type,
                        f"{item.minutes / 60:g}",
                        item.local_date.isoformat() if item.local_date else "",
                        outcome,
                        detail,
                        item.note_text,
                    ]

        return generate()

    async def _batch_rows(
        self, batches: List[ShiftHistoryImport]
    ) -> Dict[str, ShiftHistoryImportRow]:
        """Each batch row by the source id it carries. A source id appears in
        one batch at a time, because a file is only routed again once its open
        batches are gone and the ledger then removes what was committed."""
        if not batches:
            return {}
        result = await self.db.execute(
            select(ShiftHistoryImportRow).where(
                ShiftHistoryImportRow.import_id.in_([b.id for b in batches])
            )
        )
        found: Dict[str, ShiftHistoryImportRow] = {}
        order = {b.id: i for i, b in enumerate(batches)}
        for row in sorted(result.scalars().all(), key=lambda r: order[r.import_id]):
            source_id = str((row.raw or {}).get("source_id") or "")
            if source_id:
                # A later batch's row supersedes an earlier, discarded or
                # committed one carrying the same id.
                found[source_id] = row
        return found

    # ------------------------------------------------------------------
    # Administrative hours
    # ------------------------------------------------------------------

    async def admin_categories(self, organization_id: str) -> List[AdminHoursCategory]:
        result = await self.db.execute(
            select(AdminHoursCategory)
            .where(AdminHoursCategory.organization_id == str(organization_id))
            .order_by(AdminHoursCategory.sort_order, AdminHoursCategory.name)
        )
        return list(result.scalars().all())

    async def update_admin_settings(
        self, record: HistoricalImport, payload: Mapping[str, Any]
    ) -> None:
        """Store how administrative rows become entries, checked against the
        file's columns and the department's categories."""
        headers = set(record.headers or [])
        category_ids = {
            c.id for c in await self.admin_categories(record.organization_id)
        }
        settings = engine.AdminSettings.from_stored(payload)
        admin_columns = {
            h
            for h, t in self.settings(record).hour_columns.items()
            if t in engine.ADMIN_TYPES
        }
        for column in settings.description_columns:
            if column not in headers:
                raise ValueError(f"'{column}' is not a column in the file.")
        seen: set = set()
        for column, category in settings.flag_categories:
            if column not in headers:
                raise ValueError(f"'{column}' is not a column in the file.")
            if column in seen:
                raise ValueError(f"'{column}' has two category rules.")
            seen.add(column)
            if category not in category_ids:
                raise ValueError(
                    "Choose one of the department's Admin Hours categories."
                )
        for column, category in settings.default_categories.items():
            if column not in admin_columns:
                raise ValueError(
                    f"'{column}' is not a column marked as administrative hours."
                )
            if category not in category_ids:
                raise ValueError(
                    "Choose one of the department's Admin Hours categories."
                )
        record.admin_settings = settings.to_stored()
        await self.db.commit()

    async def update_member_mappings(
        self,
        record: HistoricalImport,
        members: Mapping[str, Optional[Mapping[str, Any]]],
    ) -> None:
        """Decide who a member is, for rows outside a shift review. A decision
        is merged in by key; ``None`` removes one."""
        stored = copy.deepcopy(record.member_mappings or {})
        for key, mapping in members.items():
            if mapping is None:
                stored.pop(key, None)
                continue
            stored[key] = await self.shift_imports.validated_member_mapping(
                record.organization_id, mapping
            )
        record.member_mappings = stored
        await self.db.commit()

    async def _admin_plan(self, record: HistoricalImport) -> "_AdminPlan":
        rows, routings = await self.route(record)
        imported = await self.imported_source_ids(record, routings)
        admin = engine.AdminSettings.from_stored(record.admin_settings)
        members = await self._member_resolver(record)
        raw_by_id = {r.id: r.raw for r in rows}
        plan = _AdminPlan()
        repeats = _repeated_rows(routings)
        for routing in routings:
            for item in routing.items:
                if item.record_type not in engine.ADMIN_TYPES:
                    continue
                if item.source_id in imported:
                    plan.already_imported += 1
                    continue
                if (item.row_id, item.source_id) in repeats:
                    plan.problems.append(repeats[item.row_id, item.source_id])
                raw = raw_by_id.get(item.row_id, {})
                resolution = members.resolve(raw, item)
                if resolution is None:
                    plan.problems.append(
                        f"Line {item.line_number}: the row names no member."
                    )
                    continue
                if item.minutes > engine.ADMIN_ROW_MAX_HOURS * 60:
                    plan.problems.append(
                        f"Line {item.line_number}: {item.hours_cell} hours is more "
                        f"than the {engine.ADMIN_ROW_MAX_HOURS:,} hours one row may "
                        "hold. Correct the file and upload it again."
                    )
                elif item.minutes > engine.ADMIN_ROW_CONFIRM_HOURS * 60:
                    plan.long_rows.append(
                        f"Line {item.line_number}: {item.hours_cell} hours."
                    )
                    plan.long_row_ids.append(
                        f"{item.source_id}\n{item.hours_column}\n{item.minutes}"
                    )
                category = engine.admin_category(raw, item, admin)
                if category is None:
                    plan.uncategorized += 1
                if item.local_date is None:
                    plan.problems.append(
                        f"Line {item.line_number}: the row has no date."
                    )
                plan.items.append(
                    (
                        item,
                        resolution.key,
                        category,
                        engine.admin_description(raw, admin),
                    )
                )
        plan.resolutions = members.resolutions
        plan.conflicts = engine.flag_conflicts(rows, routings, admin)
        return plan

    async def admin_preview(self, record: HistoricalImport) -> Dict[str, Any]:
        plan = await self._admin_plan(record)
        categories = await self.admin_categories(record.organization_id)
        names = {c.id: c.name for c in categories}
        by_category: Dict[str, Dict[str, Any]] = {}
        for item, _, category, _ in plan.items:
            key = category or ""
            bucket = by_category.setdefault(
                key,
                {
                    "category_id": category,
                    "name": names.get(key, ""),
                    "records": 0,
                    "minutes": 0,
                },
            )
            bucket["records"] += 1
            bucket["minutes"] += item.minutes
        unresolved = [r for r in plan.resolutions.values() if r.ref is None]
        results = record.results if isinstance(record.results, dict) else {}
        return {
            "settings": engine.AdminSettings.from_stored(
                record.admin_settings
            ).to_stored(),
            "categories": [
                {"id": c.id, "name": c.name, "is_active": bool(c.is_active)}
                for c in categories
            ],
            "pending_records": len(plan.items),
            "already_imported": plan.already_imported,
            "by_category": [
                {
                    "category_id": b["category_id"],
                    "name": b["name"],
                    "records": b["records"],
                    "hours": round(b["minutes"] / 60, 2),
                }
                for b in sorted(by_category.values(), key=lambda b: -b["records"])
            ],
            "uncategorized": plan.uncategorized,
            "flag_conflicts": plan.conflicts,
            "problems": plan.problems[:50],
            "problem_count": len(plan.problems),
            "long_rows": plan.long_rows[:50],
            "long_row_count": len(plan.long_rows),
            "long_rows_key": plan.long_rows_key,
            "members": _member_views(plan.resolutions),
            "member_options": await self._member_options(record.organization_id),
            "can_commit": bool(plan.items)
            and not unresolved
            and not plan.uncategorized
            and not plan.problems,
            "result": results.get("admin"),
        }

    async def commit_admin(
        self,
        organization_id: str,
        import_id: str,
        committed_by: str,
        *,
        confirm_long_rows: Optional[str] = None,
    ) -> Dict[str, int]:
        """Write the administrative rows as approved Admin Hours entries.

        Approved, not pending: the previous system had already credited these
        hours, and the department decided they come across as they stand. The
        manual-entry path is deliberately not used — it marks every entry
        pending, caps an entry at 24 hours and locks the member for an overlap
        check, each right for a member typing today's hours and wrong for
        years of settled history.
        """
        record = await self.get(organization_id, import_id, for_update=True)
        plan = await self._admin_plan(record)
        unresolved = [r for r in plan.resolutions.values() if r.ref is None]
        if unresolved:
            raise HistoricalImportNotReady(
                f"{_members_need(len(unresolved))} a decision before the "
                "administrative rows are imported."
            )
        if plan.uncategorized:
            raise HistoricalImportNotReady(
                "Administrative rows with no category: "
                f"{plan.uncategorized}. Set a category for every administrative "
                "hours column."
            )
        if plan.problems:
            raise HistoricalImportNotReady(plan.problems[0])
        if plan.long_rows and confirm_long_rows != plan.long_rows_key:
            changed = " They are not the rows you checked." if confirm_long_rows else ""
            raise HistoricalImportNotReady(
                f"{counted(len(plan.long_rows), 'administrative row holds', 'administrative rows hold')} more than "
                f"{engine.ADMIN_ROW_CONFIRM_HOURS:,} hours.{changed} Confirm that "
                "they are correct before importing."
            )
        if not plan.items:
            raise HistoricalImportNotReady(
                "Every administrative row in this file has already been imported."
            )

        org_id = record.organization_id
        now = datetime.now(timezone.utc)
        tz = ZoneInfo(record.timezone)
        counts: Dict[str, int] = {"entries_created": 0, "members_created": 0}
        resolutions = list(plan.resolutions.values())
        created, user_by_key = await self._settle_members(
            record, resolutions, now, counts
        )

        note = f"Imported from {record.source_filename}"
        pending = 0
        for item, member_key, category, description in plan.items:
            span = engine.entry_span(item, tz)
            if span is None or category is None:
                # Both are refused above; kept so a type checker agrees.
                continue
            entry = AdminHoursEntry(
                id=generate_uuid(),
                organization_id=org_id,
                user_id=user_by_key[member_key],
                category_id=category,
                clock_in_at=span[0],
                clock_out_at=span[1],
                duration_minutes=item.minutes,
                times_assumed=not engine.has_clock_times(item),
                description=(description or note)[:5000],
                entry_method=AdminHoursEntryMethod.IMPORT,
                status=AdminHoursEntryStatus.APPROVED,
                approved_by=str(committed_by),
                approved_at=now,
            )
            self.db.add(entry)
            self.db.add(
                ImportedSourceRecord(
                    id=generate_uuid(),
                    organization_id=org_id,
                    source_system=record.source_system,
                    source_id=item.source_id,
                    record_kind=ImportedRecordKind.ADMIN_HOURS_ENTRY.value,
                    record_id=entry.id,
                    historical_import_id=record.id,
                )
            )
            counts["entries_created"] += 1
            pending += 1
            if pending >= _INSERT_CHUNK:
                await self._flush_ledgered()
                pending = 0
        await self._flush_ledgered()

        await self.shift_imports.upsert_mappings(
            org_id, member_mapping_entries(resolutions, created), str(committed_by), now
        )
        results = (
            copy.deepcopy(record.results) if isinstance(record.results, dict) else {}
        )
        results["admin"] = {
            **counts,
            "committed_at": now.isoformat(),
            "committed_by": str(committed_by),
        }
        record.results = results
        # These hours may answer sign-ups the roster left unbacked.
        await ImportedSignupService(self.db).recheck(org_id)
        await self.db.commit()
        logger.info(
            "Historical import {} committed {} admin hours entries for org {}",
            record.id,
            counts["entries_created"],
            org_id,
        )
        return counts

    # ------------------------------------------------------------------
    # Training
    # ------------------------------------------------------------------

    def training_settings(self, record: HistoricalImport) -> engine.TrainingSettings:
        if isinstance(record.training_settings, dict):
            return engine.TrainingSettings.from_stored(record.training_settings)
        return engine.detect_training_settings(record.headers or [])

    async def _courses(self, organization_id: str) -> List[TrainingCourse]:
        result = await self.db.execute(
            select(TrainingCourse)
            .where(TrainingCourse.organization_id == str(organization_id))
            .where(TrainingCourse.active.is_(True))
            .order_by(TrainingCourse.name)
        )
        return list(result.scalars().all())

    async def update_training_settings(
        self, record: HistoricalImport, payload: Mapping[str, Any]
    ) -> None:
        """Store how training rows are read, checked against the file's
        columns and the department's active courses. ``subject_courses`` is
        merged by key; a null course removes a subject's mapping."""
        headers = set(record.headers or [])
        current = self.training_settings(record)
        for key in ("subject_column", "instructor_column", "taught_column"):
            value = payload.get(key)
            if value is None:
                continue
            if value and value not in headers:
                raise ValueError(f"'{value}' is not a column in the file.")
            setattr(current, key, str(value))
        if payload.get("provider_patterns") is not None:
            patterns = [
                p
                for p in (
                    re.sub(r"[^a-z0-9]", "", str(p).casefold())
                    for p in payload["provider_patterns"]
                )
                if p
            ]
            current.provider_patterns = patterns
        if "unmatched_provider_action" in payload:
            action = payload["unmatched_provider_action"]
            if action is not None and action not in engine.UNMATCHED_ACTIONS:
                raise ValueError("Choose to import or skip the unmatched rows.")
            current.unmatched_provider_action = action
        drill_column = payload.get("drill_column")
        if drill_column is not None:
            if drill_column and drill_column not in headers:
                raise ValueError(f"'{drill_column}' is not a column in the file.")
            current.drill_column = str(drill_column)
        if payload.get("drill_min_members") is not None:
            current.drill_min_members = min(
                max(int(payload["drill_min_members"]), 1),
                engine.MAX_DRILL_MIN_MEMBERS,
            )
        if payload.get("drill_requirement_ids") is not None:
            wanted = list(
                dict.fromkeys(str(i) for i in payload["drill_requirement_ids"])
            )
            options = {
                r.id
                for r in await self._attendance_requirements(record.organization_id)
            }
            if any(i not in options for i in wanted):
                raise ValueError(
                    "Choose session-attendance requirements of this department."
                )
            current.drill_requirement_ids = wanted
        changes = payload.get("subject_courses")
        if changes:
            course_ids = {c.id for c in await self._courses(record.organization_id)}
            merged = dict(current.subject_courses)
            for key, course_id in changes.items():
                if not course_id:
                    merged.pop(key, None)
                    continue
                if course_id not in course_ids:
                    raise ValueError("Choose one of the department's active courses.")
                merged[key] = course_id
            current.subject_courses = merged
        record.training_settings = current.to_stored()
        await self.db.commit()

    async def _training_plan(self, record: HistoricalImport) -> "_TrainingPlan":
        rows, routings = await self.route(record)
        imported = await self.imported_source_ids(record, routings)
        training = self.training_settings(record)
        members = await self._member_resolver(record)
        raw_by_id = {r.id: r.raw for r in rows}
        plan = _TrainingPlan(training)
        provider_items: List[Tuple[engine.RoutedItem, str]] = []
        for routing in routings:
            for item in routing.items:
                if item.record_type not in engine.TRAINING_TYPES_ROUTED:
                    continue
                if item.source_id in imported:
                    plan.already_imported += 1
                    continue
                raw = raw_by_id.get(item.row_id, {})
                resolution = members.resolve(raw, item)
                if resolution is None:
                    plan.problems.append(
                        f"Line {item.line_number}: the row names no member."
                    )
                    continue
                if item.local_date is None:
                    plan.problems.append(
                        f"Line {item.line_number}: the row has no date."
                    )
                    continue
                subject = engine.cell(raw, training.subject_column)
                entry = _TrainingItem(item, resolution.key, subject, raw)
                plan.items.append(entry)
                instructor = engine.cell(raw, training.instructor_column)
                if engine.is_provider_row(instructor, training):
                    provider_items.append((item, resolution.key))
                    entry.provider = True
        plan.resolutions = members.resolutions
        plan.members = members
        await self._match_provider_rows(record, plan, provider_items)
        # Only the rows a commit would write need telling apart.
        repeats = _repeated_rows(routings)
        skip_unmatched = training.unmatched_provider_action == engine.UNMATCHED_SKIP
        for entry in plan.items:
            key = (entry.item.row_id, entry.item.source_id)
            if key in repeats and not (
                entry.synced_duplicate or (entry.provider and skip_unmatched)
            ):
                plan.problems.append(repeats[key])
        return plan

    async def _match_provider_rows(
        self,
        record: HistoricalImport,
        plan: "_TrainingPlan",
        provider_items: List[Tuple[engine.RoutedItem, str]],
    ) -> None:
        """Mark provider rows a synced record already covers.

        A synced record is a training record the provider integration wrote
        (``external_provider_id`` set) for the same member within a day of the
        row. A member the import will create has no synced records, so every
        one of their provider rows is unmatched.
        """
        user_by_key = {
            key: r.user_id
            for key, r in plan.resolutions.items()
            if r.user_id and r.status != shift_engine.MEMBER_CREATE
        }
        days = [i.local_date for i, _ in provider_items if i.local_date]
        users = sorted({user_by_key[k] for _, k in provider_items if k in user_by_key})
        synced: Dict[str, List[Any]] = {}
        if days and users:
            window = timedelta(days=engine.PROVIDER_MATCH_DAYS)
            for start in range(0, len(users), 500):
                result = await self.db.execute(
                    select(
                        TrainingRecord.user_id, TrainingRecord.completion_date
                    ).where(
                        TrainingRecord.organization_id == record.organization_id,
                        TrainingRecord.user_id.in_(users[start : start + 500]),
                        TrainingRecord.external_provider_id.isnot(None),
                        TrainingRecord.completion_date >= min(days) - window,
                        TrainingRecord.completion_date <= max(days) + window,
                    )
                )
                for user_id, day in result.all():
                    if day is not None:
                        synced.setdefault(str(user_id), []).append(day)
        matched_ids = set()
        for item, key in provider_items:
            member_id = user_by_key.get(key)
            if member_id and engine.provider_match(
                item.local_date, synced.get(member_id, [])
            ):
                matched_ids.add(item.row_id)
        for entry in plan.items:
            if not entry.provider:
                continue
            if entry.item.row_id in matched_ids:
                plan.provider_matched += 1
                entry.synced_duplicate = True
            else:
                plan.provider_unmatched += 1

    async def training_preview(
        self,
        record: HistoricalImport,
        *,
        search: str = "",
        offset: int = 0,
        limit: int = 50,
    ) -> Dict[str, Any]:
        plan = await self._training_plan(record)
        training = plan.settings
        courses = await self._courses(record.organization_id)
        course_names = {c.id: c.name for c in courses}
        subjects: Dict[str, Dict[str, Any]] = {}
        for entry in plan.items:
            key = engine.subject_key(entry.subject)
            bucket = subjects.setdefault(
                key,
                {"key": key, "subject": entry.subject, "records": 0, "minutes": 0},
            )
            bucket["records"] += 1
            bucket["minutes"] += entry.item.minutes
        wanted = normalize_course_title(search) if search else ""
        listed = sorted(
            (
                b
                for b in subjects.values()
                if not wanted or wanted in b["key"] or wanted in b["subject"].casefold()
            ),
            key=lambda b: (-b["records"], b["key"]),
        )
        page = listed[offset : offset + limit]
        library = [(normalize_course_title(c.name), c.id) for c in courses]
        mapped_records = sum(
            b["records"] for k, b in subjects.items() if k in training.subject_courses
        )
        unresolved = [r for r in plan.resolutions.values() if r.ref is None]
        needs_provider_decision = (
            plan.provider_unmatched > 0 and training.unmatched_provider_action is None
        )
        results = record.results if isinstance(record.results, dict) else {}
        return {
            "settings": training.to_stored(),
            "headers": list(record.headers or []),
            "pending_records": plan.writable,
            "already_imported": plan.already_imported,
            "provider_rows": plan.provider_matched + plan.provider_unmatched,
            "provider_matched": plan.provider_matched,
            "provider_unmatched": plan.provider_unmatched,
            "subject_count": len(subjects),
            "subjects_mapped": sum(
                1 for k in subjects if k in training.subject_courses
            ),
            "records_mapped": mapped_records,
            "subjects": [
                {
                    "key": b["key"],
                    "subject": b["subject"],
                    "records": b["records"],
                    "hours": round(b["minutes"] / 60, 2),
                    "course_id": training.subject_courses.get(b["key"]),
                    "course_name": course_names.get(
                        training.subject_courses.get(b["key"], ""), ""
                    ),
                    "suggested_course_id": _suggest(b["key"], library),
                }
                for b in page
            ],
            "subject_total": len(listed),
            "courses": [
                {
                    "id": c.id,
                    "name": c.name,
                    "training_type": _type_value(c.training_type),
                }
                for c in courses
            ],
            "problems": plan.problems[:50],
            "problem_count": len(plan.problems),
            "members": _member_views(plan.resolutions),
            "member_options": await self._member_options(record.organization_id),
            "can_commit": plan.writable > 0
            and not unresolved
            and not plan.problems
            and not needs_provider_decision,
            "result": results.get("training"),
        }

    async def accept_suggested_courses(self, record: HistoricalImport) -> int:
        """Map every subject that has a course suggestion and no mapping yet.

        A suggestion is the same evidence the Target Solutions mapping tool
        offers: a library course whose normalized name is at least
        ``SUGGESTION_THRESHOLD`` alike. Subjects with no suggestion stay as
        written. Returns how many subjects were mapped.
        """
        plan = await self._training_plan(record)
        training = plan.settings
        library = [
            (normalize_course_title(c.name), c.id)
            for c in await self._courses(record.organization_id)
        ]
        additions: Dict[str, str] = {}
        for key in {engine.subject_key(e.subject) for e in plan.items}:
            if not key or key in training.subject_courses:
                continue
            suggestion = _suggest(key, library)
            if suggestion:
                additions[key] = suggestion
        if additions:
            await self.update_training_settings(record, {"subject_courses": additions})
        return len(additions)

    async def commit_training(
        self, organization_id: str, import_id: str, committed_by: str
    ) -> Dict[str, int]:
        """Write the training rows as completed training records.

        A row a provider sync already recorded is left out. A provider row no
        synced record matches follows the reviewer's decision. A subject mapped
        to a course takes the course's name, code, type and first active
        category, exactly as a synced record mapped to that course would; any
        other subject is imported as written, as continuing education.

        The committer's own rows stay pending (owner decision 2026-12-15,
        TR2-8): a second officer runs the same commit and writes only those,
        since everything else is in the ledger by then.
        """
        record = await self.get(organization_id, import_id, for_update=True)
        plan = await self._training_plan(record)
        training = plan.settings
        unresolved = [r for r in plan.resolutions.values() if r.ref is None]
        if unresolved:
            raise HistoricalImportNotReady(
                f"{_members_need(len(unresolved))} a decision before the training "
                "rows are imported."
            )
        if plan.problems:
            raise HistoricalImportNotReady(plan.problems[0])
        if plan.provider_unmatched and training.unmatched_provider_action is None:
            raise HistoricalImportNotReady(
                "Provider rows that match no synced record: "
                f"{plan.provider_unmatched}. Choose whether to import or skip them."
            )
        if not plan.writable:
            raise HistoricalImportNotReady(
                "Every training row in this file has already been imported, or "
                "is already recorded by a provider sync."
            )
        own_keys = {
            key
            for key, resolution in plan.resolutions.items()
            if str(resolution.ref) == str(committed_by)
        }
        if own_keys and all(
            e.member_key in own_keys for e in plan.items if plan.will_write(e)
        ):
            raise HistoricalImportNotReady(
                "The training rows left in this file are your own. Another "
                "officer has to import them."
            )

        org_id = record.organization_id
        now = datetime.now(timezone.utc)
        counts: Dict[str, int] = {
            "records_created": 0,
            "provider_duplicates_skipped": 0,
            "provider_unmatched_skipped": 0,
            "own_records_skipped": 0,
            "members_created": 0,
        }
        resolutions = list(plan.resolutions.values())
        created, user_by_key = await self._settle_members(
            record, resolutions, now, counts
        )
        courses = {c.id: c for c in await self._courses(org_id)}
        categories: Dict[str, Optional[str]] = {}
        note = f"Imported from {record.source_filename}"
        pending = 0
        certifying: List[TrainingRecord] = []
        for entry in plan.items:
            item = entry.item
            if entry.synced_duplicate:
                counts["provider_duplicates_skipped"] += 1
                continue
            if entry.provider and training.unmatched_provider_action == (
                engine.UNMATCHED_SKIP
            ):
                counts["provider_unmatched_skipped"] += 1
                continue
            if entry.member_key in own_keys:
                counts["own_records_skipped"] += 1
                continue
            if item.local_date is None:
                continue
            course = courses.get(
                training.subject_courses.get(engine.subject_key(entry.subject), "")
            )
            if course is not None and course.id not in categories:
                categories[course.id] = await course_category_id(
                    self.db, course.id, org_id
                )
            taught = engine.taught(entry.raw, training)
            instructor = engine.record_instructor(
                entry.raw, training, plan.members.display_name(entry.member_key)
            )
            start = shift_engine.parse_clock(item.start_cell)
            training_record = TrainingRecord(
                id=generate_uuid(),
                organization_id=org_id,
                user_id=user_by_key[entry.member_key],
                course_id=course.id if course else None,
                category_id=categories.get(course.id) if course else None,
                course_name=(course.name if course else entry.subject or "Training")[
                    :255
                ],
                course_code=course.code if course else None,
                training_type=(
                    course.training_type
                    if course is not None and course.training_type
                    else TrainingType.CONTINUING_EDUCATION
                ),
                completion_date=item.local_date,
                start_time=start,
                hours_completed=round(item.minutes / 60, 2),
                status=TrainingStatus.COMPLETED,
                instructor=instructor[:255] or None,
                notes=f"{note}; taught this class." if taught else note,
            )
            self.db.add(training_record)
            if course is not None and course.grants_qualification:
                certifying.append(training_record)
            self.db.add(
                ImportedSourceRecord(
                    id=generate_uuid(),
                    organization_id=org_id,
                    source_system=record.source_system,
                    source_id=item.source_id,
                    record_kind=ImportedRecordKind.TRAINING_RECORD.value,
                    record_id=training_record.id,
                    historical_import_id=record.id,
                )
            )
            counts["records_created"] += 1
            pending += 1
            if pending >= _INSERT_CHUNK:
                await self._flush_ledgered()
                pending = 0
        await self._flush_ledgered()
        if certifying:
            # A backfilled completion on a course that certifies confers the
            # qualification, as one recorded today does. Each record takes it
            # for itself: only a completion that was synced counts toward a
            # card, so one left out here would never support it.
            from app.services.qualification_service import QualificationService

            qualifications = QualificationService(self.db)
            for training_record in certifying:
                await qualifications.sync_from_training_record(training_record)

        await self.shift_imports.upsert_mappings(
            org_id, member_mapping_entries(resolutions, created), str(committed_by), now
        )
        results = (
            copy.deepcopy(record.results) if isinstance(record.results, dict) else {}
        )
        results["training"] = {
            **counts,
            "committed_at": now.isoformat(),
            "committed_by": str(committed_by),
        }
        record.results = results
        # These hours may answer sign-ups the roster left unbacked.
        await ImportedSignupService(self.db).recheck(org_id)
        await self.db.commit()
        logger.info(
            "Historical import {} committed {} training records for org {}",
            record.id,
            counts["records_created"],
            org_id,
        )
        return counts

    # ------------------------------------------------------------------
    # Company drills: held training sessions from the CompanyDrill rows
    # ------------------------------------------------------------------

    async def _attendance_requirements(
        self, organization_id: str
    ) -> List[TrainingRequirement]:
        result = await self.db.execute(
            select(TrainingRequirement)
            .where(
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.requirement_type
                == RequirementType.SESSION_ATTENDANCE,
                TrainingRequirement.active.is_(True),
            )
            .order_by(TrainingRequirement.name)
        )
        return list(result.scalars().all())

    async def _drill_days(
        self, record: HistoricalImport
    ) -> Tuple[engine.TrainingSettings, List[engine.DrillDay]]:
        """Every date the CompanyDrill rows name, oldest first.

        Read from every training row, imported or not: the drills attach the
        records the training step wrote, so a row already imported is exactly
        the one that matters here.
        """
        training = self.training_settings(record)
        if not training.drill_column:
            return training, []
        rows, routings = await self.route(record)
        raw_by_id = {r.id: r.raw for r in rows}
        members = await self._member_resolver(record)
        days: Dict[date, engine.DrillDay] = {}
        for routing in routings:
            for item in routing.items:
                if item.record_type not in engine.TRAINING_TYPES_ROUTED:
                    continue
                raw = raw_by_id.get(item.row_id, {})
                if item.local_date is None or not engine.is_drill_row(raw, training):
                    continue
                resolution = members.resolve(raw, item)
                if resolution is None:
                    continue
                day = days.setdefault(
                    item.local_date, engine.DrillDay(day=item.local_date)
                )
                day.member_keys.add(resolution.key)
                day.source_ids.append((item.source_id, resolution.key))
                if item.start_cell:
                    day.start_cells.append(item.start_cell)
                day.minutes.append(item.minutes)
        return training, sorted(days.values(), key=lambda d: d.day)

    async def _ledger(
        self, record: HistoricalImport, source_ids: List[str], kind: str
    ) -> Dict[str, str]:
        """source_id -> record_id for this source system's ledger entries."""
        found: Dict[str, str] = {}
        for start in range(0, len(source_ids), 1000):
            result = await self.db.execute(
                select(
                    ImportedSourceRecord.source_id, ImportedSourceRecord.record_id
                ).where(
                    ImportedSourceRecord.organization_id == record.organization_id,
                    ImportedSourceRecord.source_system == record.source_system,
                    ImportedSourceRecord.record_kind == kind,
                    ImportedSourceRecord.source_id.in_(
                        source_ids[start : start + 1000]
                    ),
                )
            )
            found.update({str(s): str(r) for s, r in result.all()})
        return found

    async def drill_preview(
        self, record: HistoricalImport, *, offset: int = 0, limit: int = 100
    ) -> Dict[str, Any]:
        training, days = await self._drill_days(record)
        qualifying = [d for d in days if d.qualifies(training.drill_min_members)]
        created = await self._ledger(
            record,
            [engine.drill_source_id(d.day) for d in qualifying],
            ImportedRecordKind.TRAINING_SESSION.value,
        )
        results = record.results if isinstance(record.results, dict) else {}
        training_committed = isinstance(results.get("training"), dict)
        stored = results.get("drills")
        result = (
            {k: v for k, v in stored.items() if k != DRILL_EVENTS_REUSED}
            if isinstance(stored, dict)
            else None
        )
        newest_first = list(reversed(qualifying))
        return {
            "settings": training.to_stored(),
            "headers": list(record.headers or []),
            "drill_rows": sum(len(d.source_ids) for d in days),
            "drill_dates": len(days),
            "qualifying_dates": len(qualifying),
            "qualifying_rows": sum(len(d.source_ids) for d in qualifying),
            "sessions_created": len(created),
            "dates": [
                {
                    "date": d.day,
                    "members": len(d.member_keys),
                    "session_created": engine.drill_source_id(d.day) in created,
                }
                for d in newest_first[offset : offset + limit]
            ],
            "requirements": [
                {
                    "id": r.id,
                    "name": r.name,
                    "required_attendance_pct": r.required_attendance_pct,
                }
                for r in await self._attendance_requirements(record.organization_id)
            ],
            "training_committed": training_committed,
            "can_commit": training_committed
            and bool(qualifying)
            and bool(training.drill_requirement_ids),
            "result": result,
        }

    async def commit_drills(
        self, organization_id: str, import_id: str, committed_by: str
    ) -> Dict[str, int]:
        """Make each qualifying drill date a held session and attach its records.

        Runs after the training step, whose records it attaches: one past,
        finalized training session per date, linked to the chosen
        session-attendance requirements, and each member's imported record of
        that date pointed at it by ``source_event_id``, which is how the
        attendance rule finds who attended. Ledgered per date, so running it
        again creates nothing twice; it re-links the sessions it made to the
        requirements chosen now, and attaches records imported since.
        """
        record = await self.get(organization_id, import_id, for_update=True)
        results = (
            copy.deepcopy(record.results) if isinstance(record.results, dict) else {}
        )
        if not isinstance(results.get("training"), dict):
            raise HistoricalImportNotReady(
                "Import the training rows first: the drills attach the records "
                "that step writes."
            )
        training, days = await self._drill_days(record)
        qualifying = [d for d in days if d.qualifies(training.drill_min_members)]
        if not qualifying:
            raise HistoricalImportNotReady(
                "No drill date has enough members to count as a held drill."
            )
        valid = {
            r.id for r in await self._attendance_requirements(record.organization_id)
        }
        requirement_ids = [i for i in training.drill_requirement_ids if i in valid]
        if not requirement_ids:
            raise HistoricalImportNotReady(
                "Choose the session-attendance requirements the drills count toward."
            )

        org_id = record.organization_id
        now = datetime.now(timezone.utc)
        tz = ZoneInfo(record.timezone)
        sessions = await self._ledger(
            record,
            [engine.drill_source_id(d.day) for d in qualifying],
            ImportedRecordKind.TRAINING_SESSION.value,
        )
        record_ids = await self._ledger(
            record,
            [sid for d in qualifying for sid, _ in d.source_ids],
            ImportedRecordKind.TRAINING_RECORD.value,
        )
        counts = {"sessions_created": 0, "sessions_relinked": 0, "records_attached": 0}
        note = f"Imported from {record.source_filename}"
        before = results.get("drills")
        reused = set(
            (before.get(DRILL_EVENTS_REUSED) or []) if isinstance(before, dict) else []
        )
        for day in qualifying:
            source_id = engine.drill_source_id(day.day)
            session_id = sessions.get(source_id)
            if session_id is None:
                session, event_reused = await self._drill_session(
                    org_id, day, tz, now, str(committed_by), note
                )
                if event_reused:
                    reused.add(session.event_id)
                self.db.add(
                    ImportedSourceRecord(
                        id=generate_uuid(),
                        organization_id=org_id,
                        source_system=record.source_system,
                        source_id=source_id,
                        record_kind=ImportedRecordKind.TRAINING_SESSION.value,
                        record_id=session.id,
                        historical_import_id=record.id,
                    )
                )
                await self.db.flush()
                session_id = session.id
                event_id = session.event_id
                counts["sessions_created"] += 1
            else:
                existing = await self.db.get(TrainingSession, session_id)
                if existing is None or existing.organization_id != org_id:
                    # Deleted since: the ledger keeps it from being recreated
                    # behind the department's back.
                    continue
                event_id = existing.event_id
                counts["sessions_relinked"] += 1
            await self.db.execute(
                delete(TrainingSessionRequirement).where(
                    TrainingSessionRequirement.session_id == session_id
                )
            )
            for requirement_id in requirement_ids:
                self.db.add(
                    TrainingSessionRequirement(
                        organization_id=org_id,
                        session_id=session_id,
                        requirement_id=requirement_id,
                    )
                )
            counts["records_attached"] += await self._attach_drill_records(
                org_id,
                event_id,
                [record_ids[sid] for sid, _ in day.source_ids if sid in record_ids],
            )
            await self.db.flush()

        results["drills"] = {
            **counts,
            "requirement_ids": requirement_ids,
            DRILL_EVENTS_REUSED: sorted(reused),
            "committed_at": now.isoformat(),
            "committed_by": str(committed_by),
        }
        record.results = results
        await self.db.commit()
        logger.info(
            "Historical import {} made {} drill sessions for org {}",
            record.id,
            counts["sessions_created"],
            org_id,
        )
        return counts

    async def _drill_session(
        self,
        org_id: str,
        day: engine.DrillDay,
        tz: ZoneInfo,
        now: datetime,
        created_by: str,
        note: str,
    ) -> Tuple[TrainingSession, bool]:
        """A held drill: a past Training event with its attendance closed, or
        the one already on the calendar, and whether it was already there."""
        starts = [
            t for t in (shift_engine.parse_clock(c) for c in day.start_cells) if t
        ]
        # The drill's evening as the members logged it; 19:00 when nobody
        # wrote a time. Only the date grades the requirement.
        start_local = datetime.combine(day.day, min(starts) if starts else time(19))
        start = start_local.replace(tzinfo=tz).astimezone(timezone.utc)
        minutes = sorted(day.minutes)
        typical = minutes[len(minutes) // 2] if minutes else 120
        end = start + timedelta(minutes=max(typical, 1))
        event = await event_already_held(
            self.db, org_id, EventType.TRAINING, day.day, start, end, tz
        )
        event_reused = event is not None
        if event is None:
            event = Event(
                id=generate_uuid(),
                organization_id=org_id,
                title="Company Drill",
                description=note,
                event_type=EventType.TRAINING,
                start_datetime=start,
                end_datetime=end,
                requires_rsvp=False,
                send_reminders=False,
                created_by=created_by,
                # One time for both: a later close is then an officer's.
                created_at=now,
                attendance_finalized_at=now,
                attendance_finalized_by=created_by,
            )
            self.db.add(event)
        session = TrainingSession(
            id=generate_uuid(),
            organization_id=org_id,
            event_id=event.id,
            course_name="Company Drill",
            training_type=TrainingType.CONTINUING_EDUCATION,
            credit_hours=round(typical / 60, 2),
            auto_create_records=False,
            is_finalized=True,
            finalized_at=now,
            finalized_by=created_by,
            created_by=created_by,
        )
        self.db.add(session)
        return session, event_reused

    async def _attach_drill_records(
        self, org_id: str, event_id: str, record_ids: List[str]
    ) -> int:
        """Point a drill's imported records at its event; how many were.

        One record per member per event (uq_training_record_event_user): a
        member with two rows for the evening attended once, so their second
        record stays unattached. A record already attached to another event
        is left where it is.
        """
        if not record_ids:
            return 0
        result = await self.db.execute(
            select(TrainingRecord)
            .where(
                TrainingRecord.organization_id == org_id,
                TrainingRecord.id.in_(record_ids),
            )
            .order_by(TrainingRecord.id)
        )
        records = list(result.scalars().all())
        # Read from the event, not only these records: one already on the
        # calendar has the records its own close-out made.
        held = await self.db.execute(
            select(TrainingRecord.user_id).where(
                TrainingRecord.organization_id == org_id,
                TrainingRecord.source_event_id == event_id,
            )
        )
        taken = {str(user_id) for user_id in held.scalars().all()}
        attached = 0
        for training_record in records:
            if training_record.source_event_id is not None:
                continue
            if str(training_record.user_id) in taken:
                continue
            training_record.source_event_id = event_id
            taken.add(str(training_record.user_id))
            attached += 1
        return attached

    # ------------------------------------------------------------------
    # Business meetings
    # ------------------------------------------------------------------

    def meeting_settings(self, record: HistoricalImport) -> engine.MeetingSettings:
        if isinstance(record.meeting_settings, dict):
            return engine.MeetingSettings.from_stored(record.meeting_settings)
        return engine.detect_meeting_settings(record.headers or [])

    async def update_meeting_settings(
        self, record: HistoricalImport, payload: Mapping[str, Any]
    ) -> None:
        """Store how meeting rows are found, the column checked against the
        file's own. Omitted keys keep their current value."""
        current = self.meeting_settings(record).to_stored()
        column = payload.get("column")
        if column is not None and column and column not in (record.headers or []):
            raise ValueError(f"'{column}' is not a column in the file.")
        for key in ("mode", "column", "week", "weekday", "start", "end"):
            if payload.get(key) is not None:
                value = payload[key]
                current[key] = (
                    value.strftime("%H:%M") if isinstance(value, time) else value
                )
        for key in ("min_members", "lookback_months"):
            if payload.get(key) is not None:
                current[key] = payload[key]
        # Checked on the merged window, since a change may carry one bound:
        # reading stored settings puts a reversed window back to the default,
        # which here would save a time other than the one the user chose.
        if str(current["end"]) <= str(current["start"]):
            raise ValueError("The meeting must end after it starts.")
        settings = engine.MeetingSettings.from_stored(current)
        if settings.mode == engine.MEETING_MODE_COLUMN and not settings.column:
            raise ValueError("Choose the column that marks a business meeting.")
        record.meeting_settings = settings.to_stored()
        await self.db.commit()

    async def _meeting_today(
        self, record: HistoricalImport, today: Optional[date]
    ) -> date:
        """Today on the department's calendar, which dates the meetings and
        the look-back; the file's timezone only reads its rows."""
        if today:
            return today
        return today_in(
            await resolve_scheduling_timezone(self.db, record.organization_id)
        )

    async def _meeting_days(self, record: HistoricalImport, today: date) -> Tuple[
        engine.MeetingSettings,
        List[engine.MeetingDay],
        int,
        Dict[date, _MeetingSpan],
    ]:
        """Every meeting in the look-back, oldest first, how many meeting rows
        named a member the department does not have yet, and each meeting's
        span keyed by its date.

        Read from every routed row, imported or not: this step adds meetings
        beside the hours the other steps write, it does not replace them.

        A meeting is dated on the department's clock, and each row is placed
        on the department date it began, not the file's date: a file in
        another timezone can split one evening across two of its dates, or
        hold two evenings in one (00:15 and 23:45 UTC are two Eastern
        evenings). Grouped by the file's date, the members of one evening
        would be charged for two meetings, or counted toward one they did not
        attend.
        """
        settings = self.meeting_settings(record)
        earliest = settings.earliest(today)
        rows, routings = await self.route(record)
        raw_by_id = {r.id: r.raw for r in rows}
        members = await self._member_resolver(record)
        file_tz = ZoneInfo(record.timezone)
        department_tz = await resolve_scheduling_timezone(
            self.db, record.organization_id
        )
        # Resolved meeting rows first, then grouped: an untimed row is placed
        # by the timed rows of its file date, which may come after it.
        found: List[
            Tuple[
                engine.RoutedItem,
                str,
                Tuple[datetime, datetime],
                Optional[Tuple[datetime, Optional[datetime]]],
            ]
        ] = []
        skipped = 0
        seen_rows: set = set()
        engine_settings = self.settings(record)
        for row, routing in zip(rows, routings):
            items = routing.items
            if not items and not routing.errors:
                flagged = engine.flagged_meeting_item(row, engine_settings, settings)
                items = [flagged] if flagged else []
            for item in items:
                # A row with two hours columns routes twice; it is one
                # member at one meeting.
                if item.row_id in seen_rows or item.local_date is None:
                    continue
                # Two days' slack each side: the window is read on the
                # department's dates below, and two timezones can be 26
                # hours apart (UTC-12 to UTC+14), two dates at the extremes.
                if not earliest - timedelta(days=2) <= item.local_date:
                    continue
                if item.local_date > today + timedelta(days=2):
                    continue
                raw = raw_by_id.get(item.row_id, {})
                if not engine.is_meeting_row(raw, item, settings):
                    continue
                seen_rows.add(item.row_id)
                resolution = members.resolve(raw, item)
                if resolution is None:
                    continue
                if not resolution.user_id:
                    skipped += 1
                    continue
                found.append(
                    (
                        item,
                        str(resolution.user_id),
                        self._meeting_window(item.local_date, settings, file_tz),
                        (
                            self._row_times(item, file_tz)
                            if settings.mode == engine.MEETING_MODE_COLUMN
                            else None
                        ),
                    )
                )

        def department_date(moment: datetime) -> date:
            return to_local(moment, department_tz).date()

        # The evenings each file date's timed rows name. A row without a
        # start joins the one its timed peers name; with none, or with two
        # evenings to choose from, the schedule's window decides. Peers are
        # found by the date the file wrote: a start past 24:00 moves its
        # row's date, not the date it was filed under.
        named: Dict[date, set[date]] = {}
        for item, _, _, times in found:
            if times is not None and item.source_date is not None:
                named.setdefault(item.source_date, set()).add(department_date(times[0]))
        groups: Dict[date, _MeetingGroup] = {}
        for item, user_id, window, times in found:
            if times is not None:
                key = department_date(times[0])
            else:
                peers = named.get(item.source_date) if item.source_date else None
                key = (
                    next(iter(peers))
                    if peers and len(peers) == 1
                    else department_date(window[0])
                )
            if not earliest <= key <= today:
                continue
            group = groups.setdefault(
                key, _MeetingGroup(engine.MeetingDay(day=key), window)
            )
            group.day.user_ids.add(user_id)
            if item.local_date is not None:
                group.file_dates.add(item.local_date)
                if department_date(window[0]) == key:
                    group.schedule_dates.add(item.local_date)
            own = times or self._row_times(item, file_tz)
            # Only a start on this meeting's date or inside its window: a
            # long shift begun the evening before names that evening's
            # meeting, but a row begun in a window that crosses midnight is
            # at this one.
            if own is not None and (
                department_date(own[0]) == key or window[0] <= own[0] < window[1]
            ):
                group.row_starts.append(own[0])
            if times is not None:
                group.starts.append(times[0])
                if times[1] is not None:
                    group.ends.append(times[1])
        days = sorted((g.day for g in groups.values()), key=lambda d: d.day)
        spans = {key: group.span(department_tz) for key, group in groups.items()}
        return settings, days, skipped, spans

    @staticmethod
    def _meeting_window(
        day: date, settings: engine.MeetingSettings, file_tz: ZoneInfo
    ) -> Tuple[datetime, datetime]:
        """The schedule's meeting window on a file date, in UTC."""
        return (
            datetime.combine(day, settings.start, file_tz).astimezone(timezone.utc),
            datetime.combine(day, settings.end, file_tz).astimezone(timezone.utc),
        )

    @staticmethod
    def _row_times(
        item: engine.RoutedItem, file_tz: ZoneInfo
    ) -> Optional[Tuple[datetime, Optional[datetime]]]:
        """A meeting row's own start and end in UTC; None without a start.

        An end at or before the start, or one the file wrote past 24:00, is
        the next day (23:30 to 01:00, or 07:00 to "3200").
        """
        start = shift_engine.parse_clock(item.start_cell) if item.start_cell else None
        if start is None or item.local_date is None:
            return None
        starts_at = datetime.combine(item.local_date, start, file_tz)
        end = shift_engine.parse_clock(item.end_cell) if item.end_cell else None
        ends_at = None
        if end is not None:
            ends_at = datetime.combine(item.local_date, end, file_tz)
            if item.end_next_day or ends_at <= starts_at:
                ends_at = datetime.combine(
                    item.local_date + timedelta(days=1), end, file_tz
                )
        return (
            starts_at.astimezone(timezone.utc),
            ends_at.astimezone(timezone.utc) if ends_at else None,
        )

    async def _member_names(self, org_id: str, user_ids: List[str]) -> Dict[str, str]:
        names: Dict[str, str] = {}
        for start in range(0, len(user_ids), 500):
            result = await self.db.execute(
                select(User.id, User.first_name, User.last_name).where(
                    User.organization_id == org_id,
                    User.id.in_(user_ids[start : start + 500]),
                )
            )
            for user_id, first, last in result.all():
                names[str(user_id)] = " ".join(p for p in (first, last) if p)
        return names

    async def _meeting_plan(
        self, record: HistoricalImport, today: Optional[date], *, lock: bool = False
    ) -> Tuple[
        engine.MeetingSettings,
        List[engine.MeetingDay],
        List[engine.MeetingDay],
        List[date],
        Dict[str, str],
        int,
        Dict[date, _MeetingSpan],
    ]:
        """The meeting dates sorted for the preview and the commit.

        Returns the settings, the qualifying days, the days short of the
        minimum, the dates that already have a business meeting this import
        did not make (left alone: the voting rule counts every meeting, so a
        second one on that date would charge each member twice), the ledger of
        meetings this import made, the skipped-row count, and each meeting's
        span keyed by its date.
        """
        settings, days, skipped, spans = await self._meeting_days(
            record, await self._meeting_today(record, today)
        )
        enough = [d for d in days if d.qualifies(settings.min_members)]
        short = [d for d in days if not d.qualifies(settings.min_members)]
        made = await self._ledger(
            record,
            sorted(
                {
                    key
                    for d in enough
                    for key in spans[d.day].aliases | {spans[d.day].source_id}
                }
            ),
            ImportedRecordKind.MEETING.value,
        )
        held: set[date] = set()
        if enough:
            # Existing meetings are dated on the department's clock, so the
            # check is too: a file in another timezone can name the day after.
            query = select(Meeting.id, Meeting.meeting_date).where(
                Meeting.organization_id == record.organization_id,
                Meeting.meeting_type == MeetingType.BUSINESS,
                Meeting.meeting_date.in_({spans[d.day].meeting_date for d in enough}),
            )
            # A commit reads under the department's lock, and must read
            # what the commit it waited on wrote: a plain read answers from
            # the transaction's earlier snapshot (pitfall #27).
            found = await self.db.execute(query.with_for_update() if lock else query)
            ours = set(made.values())
            held = {day for meeting_id, day in found.all() if meeting_id not in ours}
        qualifying = [d for d in enough if spans[d.day].meeting_date not in held]
        return settings, qualifying, short, sorted(held), made, skipped, spans

    async def meeting_preview(
        self,
        record: HistoricalImport,
        *,
        offset: int = 0,
        limit: int = 100,
        today: Optional[date] = None,
    ) -> Dict[str, Any]:
        (
            settings,
            qualifying,
            short,
            held,
            created,
            skipped,
            spans,
        ) = await self._meeting_plan(record, today)
        days_count = len(qualifying) + len(short) + len(held)
        attended: Dict[str, int] = {}
        for day in qualifying:
            for user_id in day.user_ids:
                attended[user_id] = attended.get(user_id, 0) + 1
        names = await self._member_names(record.organization_id, list(attended))
        results = record.results if isinstance(record.results, dict) else {}
        stored = results.get("meetings")
        result = (
            {k: v for k, v in stored.items() if k != "snapshots"}
            if isinstance(stored, dict)
            else None
        )
        newest_first = list(reversed(qualifying))
        return {
            "settings": settings.to_stored(),
            "headers": list(record.headers or []),
            "meeting_rows": sum(len(d.user_ids) for d in qualifying + short),
            "meeting_dates": days_count,
            "qualifying_dates": len(qualifying),
            "first_date": spans[qualifying[0].day].meeting_date if qualifying else None,
            "last_date": spans[qualifying[-1].day].meeting_date if qualifying else None,
            "skipped_rows": skipped,
            "meetings_created": len(created),
            "already_held_dates": held,
            "short_dates": [
                {"date": spans[d.day].meeting_date, "members": len(d.user_ids)}
                for d in reversed(short)
            ],
            "dates": [
                {
                    "date": spans[d.day].meeting_date,
                    "members": len(d.user_ids),
                    "meeting_created": spans[d.day].made_in(created),
                }
                for d in newest_first[offset : offset + limit]
            ],
            "members": sorted(
                (
                    {
                        "user_id": user_id,
                        "name": names.get(user_id, ""),
                        "attended": count,
                    }
                    for user_id, count in attended.items()
                ),
                key=lambda m: (m["name"].casefold(), m["user_id"]),
            ),
            "can_commit": any(not spans[d.day].made_in(created) for d in qualifying),
            "result": result,
        }

    async def _meeting_roster(self, org_id: str) -> List[Tuple[str, Optional[date]]]:
        """Each current member and the day their current stint began.

        ``current_stint_start`` is the function the voting attendance rule
        judges a member's window by, so a member is listed absent for exactly
        the meetings that rule would charge them with (pitfall #29).
        """
        result = await self.db.execute(
            select(User.id, User.hire_date).where(
                User.organization_id == org_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        members = [(str(i), hired) for i, hired in result.all()]
        periods: Dict[str, List[MemberServicePeriod]] = {}
        ids = [m[0] for m in members]
        for start in range(0, len(ids), 500):
            found = await self.db.execute(
                select(MemberServicePeriod).where(
                    MemberServicePeriod.organization_id == org_id,
                    MemberServicePeriod.user_id.in_(ids[start : start + 500]),
                )
            )
            for period in found.scalars().all():
                periods.setdefault(str(period.user_id), []).append(period)
        return [
            (
                user_id,
                current_stint_start(
                    SimpleNamespace(hire_date=hired), periods.get(user_id, [])
                ),
            )
            for user_id, hired in members
        ]

    async def commit_meetings(
        self,
        organization_id: str,
        import_id: str,
        committed_by: str,
        *,
        today: Optional[date] = None,
    ) -> Dict[str, int]:
        """Make each qualifying meeting date a past business meeting.

        One Business Meeting event and its draft meeting record per date, the
        members on its rows present and every other current member whose
        stint had begun listed absent. None counts toward voting until a
        secretary confirms it (``PastMeetingService``). Ledgered per date, so running it
        again creates nothing twice, and a meeting the department deleted is
        not made again behind its back.
        """
        record = await self.get(organization_id, import_id, for_update=True)
        # The import's own lock does not stop an import from another system
        # making a meeting on the same date at the same moment; both would
        # pass the held-date check and every member would count twice.
        await self.db.execute(
            select(Organization.id)
            .where(Organization.id == record.organization_id)
            .with_for_update()
        )
        results = (
            copy.deepcopy(record.results) if isinstance(record.results, dict) else {}
        )
        settings, qualifying, _, _, made, _, spans = await self._meeting_plan(
            record, today, lock=True
        )
        if not qualifying:
            raise HistoricalImportNotReady(
                "No date has enough members to count as a business meeting."
            )
        org_id = record.organization_id
        now = datetime.now(timezone.utc)
        roster = await self._meeting_roster(org_id)
        department_tz = await resolve_scheduling_timezone(self.db, org_id)
        previous = results.get("meetings")
        snapshots: Dict[str, Any] = (
            dict(previous.get("snapshots") or {}) if isinstance(previous, dict) else {}
        )
        counts = {"meetings_created": 0, "present": 0, "absent": 0}
        note = f"Imported from {record.source_filename}"
        for day in qualifying:
            span = spans[day.day]
            if span.made_in(made):
                continue
            # The roster, a CSV events import or the calendar may have it.
            event = await event_already_held(
                self.db,
                org_id,
                EventType.BUSINESS_MEETING,
                span.meeting_date,
                span.starts_at,
                span.ends_at,
                department_tz,
            )
            event_reused = event is not None
            if event is None:
                event = Event(
                    id=generate_uuid(),
                    organization_id=org_id,
                    title="Business Meeting",
                    description=note,
                    event_type=EventType.BUSINESS_MEETING,
                    start_datetime=span.starts_at,
                    end_datetime=span.ends_at,
                    requires_rsvp=False,
                    send_reminders=False,
                    created_by=str(committed_by),
                    # One time for both: a later close is then an officer's.
                    created_at=now,
                    attendance_finalized_at=now,
                    attendance_finalized_by=str(committed_by),
                )
                self.db.add(event)
            meeting = Meeting(
                id=generate_uuid(),
                organization_id=org_id,
                title="Business Meeting",
                meeting_type=MeetingType.BUSINESS,
                meeting_date=span.meeting_date,
                start_time=span.start_time,
                end_time=span.end_time,
                event_id=event.id,
                status=MeetingStatus.DRAFT,
                attendance_review=AttendanceReview.PENDING,
                created_by=str(committed_by),
            )
            self.db.add(meeting)
            absent = sorted(
                user_id
                for user_id, stint_start in roster
                if user_id not in day.user_ids
                and (stint_start is None or stint_start <= span.meeting_date)
            )
            present = sorted(day.user_ids)
            for user_id, is_present in [(u, True) for u in present] + [
                (u, False) for u in absent
            ]:
                self.db.add(
                    MeetingAttendee(
                        id=generate_uuid(),
                        organization_id=org_id,
                        meeting_id=meeting.id,
                        user_id=user_id,
                        present=is_present,
                        excused=False,
                        recorded_by=str(committed_by),
                        recorded_via=AttendanceRecordedVia.HISTORICAL_IMPORT,
                    )
                )
            # Only the meeting is ledgered; its event is reached through
            # meeting.event_id, as a drill's is through its session. An EVENT
            # entry would be read by the staffing roster's undo as its own.
            self.db.add(
                ImportedSourceRecord(
                    id=generate_uuid(),
                    organization_id=org_id,
                    source_system=record.source_system,
                    source_id=span.source_id,
                    record_kind=ImportedRecordKind.MEETING.value,
                    record_id=meeting.id,
                    historical_import_id=record.id,
                )
            )
            snapshots[meeting.id] = {
                "present": present,
                "absent": absent,
                "content": meeting_content(meeting, event),
                # Undoing the step leaves an event it did not make.
                "event_reused": event_reused,
            }
            counts["meetings_created"] += 1
            counts["present"] += len(present)
            counts["absent"] += len(absent)
            await self.db.flush()

        # Added to what earlier runs made, so a rerun that finds nothing new
        # does not report the step as having made nothing.
        totals = {
            key: value
            + (int(previous.get(key) or 0) if isinstance(previous, dict) else 0)
            for key, value in counts.items()
        }
        results["meetings"] = {
            **totals,
            "committed_at": now.isoformat(),
            "committed_by": str(committed_by),
            "snapshots": snapshots,
        }
        record.results = results
        await self.db.commit()
        logger.info(
            "Historical import {} made {} meetings for org {}",
            record.id,
            counts["meetings_created"],
            org_id,
        )
        return counts

    # ------------------------------------------------------------------
    # Members, shared by the administrative and training steps
    # ------------------------------------------------------------------

    async def _member_resolver(self, record: HistoricalImport) -> "_MemberResolver":
        """Who each member a row names is: the import's own decisions first,
        then decisions remembered from earlier imports (the shift review's
        included), then an exact match."""
        decisions = (
            record.member_mappings if isinstance(record.member_mappings, dict) else {}
        )
        return _MemberResolver(
            self.settings(record),
            await self.shift_imports.member_directory(record.organization_id),
            await self.shift_imports.saved_member_mappings(record.organization_id),
            decisions,
        )

    async def _member_options(self, organization_id: str) -> List[Dict[str, str]]:
        directory = await self.shift_imports.member_directory(organization_id)
        return sorted(
            (
                {
                    "id": m.id,
                    "name": m.display_name or m.username,
                    "membership_number": m.membership_number,
                    "status": m.status,
                }
                for m in directory
            ),
            key=lambda m: m["name"].casefold(),
        )

    async def _settle_members(
        self,
        record: HistoricalImport,
        resolutions: List[shift_engine.MemberResolution],
        now: datetime,
        counts: Dict[str, int],
    ) -> Tuple[Dict[str, str], Dict[str, str]]:
        """Create the former members decided on; map every member key to a
        user id. Returns ``(created refs -> ids, member key -> user id)``."""
        created = await self.shift_imports.create_former_members(
            record.organization_id,
            resolutions,
            f"historical import of {record.source_filename}",
            now,
            counts,
        )
        user_by_key: Dict[str, str] = {}
        for resolution in resolutions:
            ref = resolution.ref or ""
            user_by_key[resolution.key] = created.get(ref, ref)
        if created:
            # A "create" decision is spent once the member exists. Left as it
            # was, the next step of this import (or a second run of this one)
            # would create them again, and the second record collides on the
            # membership number. It now names the member it made, and keeps the
            # name the reviewer typed: an undo that removes the member turns
            # the decision back into "create", and without the name there a
            # recommit would call them "Former member <number>".
            stored = copy.deepcopy(record.member_mappings or {})
            for resolution in resolutions:
                made = created.get(resolution.ref or "")
                if made:
                    decision = {"action": "map", "user_id": made}
                    if resolution.new_first:
                        decision["first_name"] = resolution.new_first
                    if resolution.new_last:
                        decision["last_name"] = resolution.new_last
                    stored[resolution.key] = decision
            record.member_mappings = stored
        return created, user_by_key

    async def _flush_ledgered(self) -> None:
        try:
            await self.db.flush()
        except IntegrityError:
            # Another commit entered one of these rows first. Nothing here is
            # kept: the caller's session rolls back.
            raise HistoricalImportNotReady(
                "Another import recorded some of these rows at the same time. "
                "Reload and commit again."
            )

    async def _organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == str(organization_id))
        )
        org: Optional[Organization] = result.scalar_one_or_none()
        return org


class _MemberResolver:
    """Resolves the member each row names, once per distinct member."""

    def __init__(
        self,
        settings: engine.Settings,
        directory: List[shift_engine.MemberRecord],
        saved: Mapping[str, Any],
        decisions: Mapping[str, Any],
    ) -> None:
        self.settings = settings
        self.directory = directory
        self.saved = saved
        self.decisions = decisions
        self.resolutions: Dict[str, shift_engine.MemberResolution] = {}

    def resolve(
        self, raw: Mapping[str, Any], item: engine.RoutedItem
    ) -> Optional[shift_engine.MemberResolution]:
        identity = shift_engine.identity_from_values(
            engine.member_values(raw, self.settings)
        )
        if not identity.has_any:
            return None
        resolution = self.resolutions.get(identity.key)
        if resolution is None:
            mapping = self.decisions.get(identity.key, self.saved.get(identity.key))
            resolution = shift_engine.resolve_member(identity, self.directory, mapping)
            self.resolutions[identity.key] = resolution
        resolution.row_ids.append(item.row_id)
        return resolution

    def display_name(self, key: str) -> str:
        """The member's name as the department has it, for a record that has
        to name them (an instructor). Falls back to the file's name."""
        resolution = self.resolutions.get(key)
        if resolution is None:
            return ""
        record = next((m for m in self.directory if m.id == resolution.user_id), None)
        if record is not None and record.display_name:
            return record.display_name
        named = shift_engine.new_member_name(resolution)
        return " ".join(p for p in (named or ("", "")) if p)


def _created_name(resolution: shift_engine.MemberResolution) -> Tuple[str, str]:
    if resolution.status != shift_engine.MEMBER_CREATE:
        return resolution.new_first, resolution.new_last
    return shift_engine.new_member_name(resolution) or ("", "")


def _member_views(
    resolutions: Mapping[str, shift_engine.MemberResolution],
) -> List[Dict[str, Any]]:
    """Members still to decide, and members the commit will create."""
    shown = [
        r
        for r in resolutions.values()
        if r.ref is None or r.status == shift_engine.MEMBER_CREATE
    ]
    return [
        {
            "key": r.key,
            "display_name": r.identity.display_name,
            "membership_number": r.identity.membership_number,
            "status": r.status,
            "reason": r.reason,
            "candidate_ids": r.candidate_ids,
            # The name the commit will give the record, not only one the
            # reviewer typed: the screens read "will be created as" from these,
            # and a named member left blank here read as "Former member <n>".
            "new_first_name": _created_name(r)[0],
            "new_last_name": _created_name(r)[1],
            "row_count": len(r.row_ids),
        }
        for r in sorted(shown, key=lambda r: r.key)
    ]


def _members_need(count: int) -> str:
    return "1 member still needs" if count == 1 else f"{count} members still need"


def _repeated_rows(
    routings: List[engine.RowRouting],
) -> Dict[Tuple[str, str], str]:
    """Why each row that repeats an earlier one's id cannot be imported.

    Keyed by row and source id. The ledger holds one record per source id, so
    a commit carrying both rows can never be written.
    """
    first_line: Dict[str, int] = {}
    repeats: Dict[Tuple[str, str], str] = {}
    for routing in routings:
        for item in routing.items:
            line = first_line.setdefault(item.source_id, item.line_number)
            if line == item.line_number:
                continue
            repeats[item.row_id, item.source_id] = (
                f"Line {item.line_number} is the same as line {line} in every "
                "column, so only one of them could be imported. Make them differ, "
                "or remove one, and upload the file again."
                if engine.is_fingerprint(item.source_id)
                else f"Line {item.line_number} has the same row id as line {line}, "
                "so only one of them could be imported. Give each its own id, or "
                "remove one, and upload the file again."
            )
    return repeats


class _TrainingItem:
    def __init__(
        self,
        item: engine.RoutedItem,
        member_key: str,
        subject: str,
        raw: Mapping[str, Any],
    ) -> None:
        self.item = item
        self.member_key = member_key
        self.subject = subject
        self.raw = raw
        # The instructor names a training provider whose records may be synced.
        self.provider = False
        # ...and a synced record already covers this row.
        self.synced_duplicate = False


class _TrainingPlan:
    """What a training commit would write, and what stops it."""

    def __init__(self, settings: engine.TrainingSettings) -> None:
        self.settings = settings
        self.items: List[_TrainingItem] = []
        self.resolutions: Dict[str, shift_engine.MemberResolution] = {}
        self.members: "_MemberResolver"
        self.already_imported = 0
        self.provider_matched = 0
        self.provider_unmatched = 0
        self.problems: List[str] = []

    @property
    def writable(self) -> int:
        """Records a commit would write: every pending row but those a sync
        already recorded, and the unmatched provider rows when the reviewer
        chose to skip them."""
        return sum(1 for e in self.items if self.will_write(e))

    def will_write(self, entry: "_TrainingItem") -> bool:
        skip_unmatched = (
            self.settings.unmatched_provider_action == engine.UNMATCHED_SKIP
        )
        return not entry.synced_duplicate and not (entry.provider and skip_unmatched)


def _suggest(key: str, library: List[Tuple[str, str]]) -> Optional[str]:
    """The library course a subject most resembles, at or above the Target
    Solutions mapping tool's threshold. ``quick_ratio`` is an upper bound on
    ``ratio``, so it prunes most courses without the full comparison."""
    if not key:
        return None
    best_score, best_id = 0.0, None
    for name, course_id in library:
        if not name:
            continue
        if name == key:
            return course_id
        matcher = SequenceMatcher(None, key, name)
        if matcher.quick_ratio() < SUGGESTION_THRESHOLD:
            continue
        score = matcher.ratio()
        if score > best_score:
            best_score, best_id = score, course_id
    return best_id if best_score >= SUGGESTION_THRESHOLD else None


def _type_value(value: Any) -> str:
    return str(getattr(value, "value", value) or "")


class _AdminPlan:
    """What an administrative commit would write, and what stops it."""

    def __init__(self) -> None:
        self.items: List[Tuple[engine.RoutedItem, str, Optional[str], str]] = []
        self.resolutions: Dict[str, shift_engine.MemberResolution] = {}
        self.already_imported = 0
        self.uncategorized = 0
        self.conflicts = 0
        self.problems: List[str] = []
        # Rows the importer has to confirm: long enough to be a typo.
        self.long_rows: List[str] = []
        self.long_row_ids: List[str] = []

    @property
    def long_rows_key(self) -> Optional[str]:
        """Names this exact set of long rows; ``None`` when there are none."""
        if not self.long_row_ids:
            return None
        return hashlib.sha256("\0".join(sorted(self.long_row_ids)).encode()).hexdigest()


def _as_str_mapping(value: Any) -> Dict[str, str]:
    if not isinstance(value, dict):
        return {}
    return {str(k): str(v) for k, v in value.items() if v}


def summary_view(record: HistoricalImport) -> Dict[str, Any]:
    return {
        "id": record.id,
        "status": record.status,
        "source_filename": record.source_filename,
        "source_system": record.source_system,
        "timezone": record.timezone,
        "row_count": record.row_count,
        "created_by": record.created_by,
        "created_at": record.created_at,
        "routed_at": record.routed_at,
    }


def batch_view(batch: ShiftHistoryImport) -> Dict[str, Any]:
    return {
        "id": batch.id,
        "status": batch.status,
        "source_filename": batch.source_filename,
        "row_count": batch.row_count,
        "created_at": batch.created_at,
        "committed_at": batch.committed_at,
        "summary": batch.summary,
    }
