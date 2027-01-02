"""Hours from another application's database.

A pull reads that application's hours table, leaves out every row it has
brought over before, and stores the rest as a historical import. The first
pull of each kind of hours is reviewed and committed by a person on the
Historical Data Import screens. After that a nightly pull commits that kind by
itself, and leaves anything that needs a decision waiting there.
"""

import copy
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.historical_import import (
    HistoricalImport,
    HistoricalImportRow,
    HistoricalRecordType,
    ImportedRecordKind,
    ImportedSourceRecord,
)
from app.models.outside_database import (
    OutsideDatabasePull,
    OutsidePullKind,
    OutsideSourceRow,
)
from app.schemas.outside_database import HoursMapping
from app.services import historical_import_engine as engine
from app.services import outside_hours_conflicts
from app.services import outside_hours_mapping as reading
from app.services.historical_import_service import HistoricalImportService
from app.services.integration_services.outside_database import (
    PULL_TIMEOUT_SECONDS,
    ConnectionSettings,
    Join,
    OutsideDatabase,
    OutsideDatabaseError,
    open_outside_database,
    text_value,
)
from app.services.outside_conflict_service import OPEN, OutsideConflictService
from app.services.outside_hours_mapping import PulledRow, SkippedRow
from app.services.outside_pull_service import OutsidePullService
from app.services.shift_history_import_service import ShiftHistoryImportService

_CHUNK = 1_000
_EXAMPLES = 10
# Each shown with its count; a description column chosen by mistake has one
# "activity" per row.
_MAX_NEW_ACTIVITIES = 50

_ROW_FIELDS = (
    "id_column",
    "date_column",
    "start_column",
    "end_column",
    "hours_column",
    "kind_column",
    "unit_column",
    "position_column",
    "subject_column",
    "description_column",
    "only_column",
)

# What a person approves when they commit, by the ledger's record kind.
_APPROVAL_OF = {
    ImportedRecordKind.SHIFT_ATTENDANCE.value: HistoricalRecordType.SHIFT.value,
    ImportedRecordKind.EXTERNAL_SHIFT_HOURS.value: HistoricalRecordType.SHIFT.value,
    ImportedRecordKind.TRAINING_RECORD.value: HistoricalRecordType.TRAINING.value,
    ImportedRecordKind.ADMIN_HOURS_ENTRY.value: HistoricalRecordType.ADMIN.value,
}


@dataclass(frozen=True)
class Reading:
    """Every row of the other table, sorted into rows to use and rows to skip."""

    rows: Sequence[PulledRow]
    skipped: Sequence[SkippedRow]


@dataclass(frozen=True)
class _Known:
    content_hash: str
    import_id: Optional[str]
    imported: bool


@dataclass(frozen=True)
class Comparison:
    """A reading set against what was pulled before."""

    new: Sequence[PulledRow]
    changed: Sequence[PulledRow]
    missing: Sequence[str]
    known: int


async def read_hours(
    database: OutsideDatabase,
    mapping: HoursMapping,
    tz: ZoneInfo,
    timeout: int = PULL_TIMEOUT_SECONDS,
) -> Reading:
    people = {
        field: column
        for field in reading.MEMBER_FIELDS
        if (column := getattr(mapping, field))
    }
    columns = {
        field: column for field in _ROW_FIELDS if (column := getattr(mapping, field))
    }
    join: Optional[Join] = None
    if mapping.link_column and mapping.member_table and mapping.member_key:
        columns["member_link"] = mapping.link_column
        join = Join(
            table=mapping.member_table,
            key=mapping.member_key,
            column=mapping.link_column,
            columns=people,
        )
    else:
        columns.update(people)
    cells, utc_columns = await database.rows(
        mapping.table,
        columns,
        join=join,
        limit=engine.MAX_IMPORT_ROWS + 1,
        timeout=timeout,
    )
    if len(cells) > engine.MAX_IMPORT_ROWS:
        raise OutsideDatabaseError(
            f"{mapping.table} holds more than {engine.MAX_IMPORT_ROWS:,} rows, "
            "which is the most one pull can read. Ask whoever runs that database "
            "for a view with only the rows you need, and choose it instead."
        )
    _require_one_id_each(cells, mapping)
    read = [reading.read_row(row, mapping, tz, utc_columns) for row in cells]
    rows = [r for r in read if isinstance(r, PulledRow)]
    rows.sort(key=lambda r: (r.local_date, r.source_id))
    return Reading(rows=rows, skipped=[r for r in read if isinstance(r, SkippedRow)])


def _require_one_id_each(
    cells: Sequence[dict[str, Any]], mapping: HoursMapping
) -> None:
    seen: set[str] = set()
    for row in cells:
        row_id = text_value(row.get("id_column")).strip()
        if not row_id:
            raise OutsideDatabaseError(
                f"Some rows of {mapping.table} have nothing in {mapping.id_column}, "
                "so they could not be told apart later. Choose the column that "
                "holds each row's own ID."
            )
        if row_id in seen:
            repeats = (
                f"or {mapping.member_key} is in {mapping.member_table} twice"
                if mapping.member_table
                else "which an ID never does"
            )
            raise OutsideDatabaseError(
                f"{mapping.id_column} holds {row_id[:40]} more than once, {repeats}. "
                "Choose the column that holds each row's own ID."
            )
        seen.add(row_id)


def summarize(read: Reading, found: Comparison) -> dict[str, Any]:
    """``HoursPullCounts``, as a dict for the JSON column."""
    reasons = Counter(s.reason for s in read.skipped)
    kinds: dict[str, list[float]] = {}
    for row in found.new:
        bucket = kinds.setdefault(row.kind, [0, 0.0])
        bucket[0] += 1
        bucket[1] += next(
            float(row.raw[h]) for h in row.raw if "Hours" in h and row.raw[h]
        )
    return {
        "rows_read": len(read.rows) + len(read.skipped),
        "new_rows": len(found.new),
        "known_rows": found.known,
        "changed_rows": len(found.changed),
        "missing_rows": len(found.missing),
        "ignored": reasons["ignored"],
        "before_start": reasons["before_start"],
        "unfinished": reasons["unfinished"],
        "unreadable": reasons["unreadable"],
        "unreadable_examples": [
            f"{s.source_id}: {s.detail}"
            for s in read.skipped
            if s.reason == "unreadable"
        ][:_EXAMPLES],
        "new_activities": dict(
            Counter(
                s.detail for s in read.skipped if s.reason == "new_activity"
            ).most_common(_MAX_NEW_ACTIVITIES)
        ),
        "by_kind": [
            {"kind": kind, "rows": int(count), "hours": round(hours, 2)}
            for kind, (count, hours) in sorted(kinds.items())
        ],
    }


class OutsideHoursService(OutsidePullService):
    kind = OutsidePullKind.HOURS

    def __init__(self, db: AsyncSession) -> None:
        super().__init__(db)
        self.imports = HistoricalImportService(db)

    # ------------------------------------------------------------------
    # Set-up
    # ------------------------------------------------------------------

    async def view(self, pull: OutsideDatabasePull) -> dict[str, Any]:
        """``HoursPullView``."""
        last = pull.last_result if isinstance(pull.last_result, dict) else {}
        waiting, review_import_id = await self._waiting(pull)
        return {
            "source_system": pull.source_system,
            "mapping": pull.mapping,
            "locked": await self.is_locked(pull),
            "nightly": bool(pull.nightly),
            "approved_kinds": sorted(await self._approved_kinds(pull)),
            "last_run_at": pull.last_run_at,
            "last_error": pull.last_error,
            "last_counts": last.get("counts"),
            "last_imported": last.get("imported"),
            "waiting": waiting,
            "review_import_id": review_import_id,
        }

    async def _waiting(self, pull: OutsideDatabasePull) -> tuple[int, Optional[str]]:
        """Rows brought over that no one has imported yet, and the newest
        import holding any."""
        found = (
            await self.db.execute(
                select(HistoricalImport.id, func.count(OutsideSourceRow.id))
                .join(
                    OutsideSourceRow,
                    OutsideSourceRow.historical_import_id == HistoricalImport.id,
                )
                .outerjoin(ImportedSourceRecord, self.ledger_join(pull))
                .where(
                    OutsideSourceRow.pull_id == pull.id,
                    HistoricalImport.organization_id == pull.organization_id,
                    ImportedSourceRecord.id.is_(None),
                )
                .group_by(HistoricalImport.id, HistoricalImport.created_at)
                .order_by(HistoricalImport.created_at.desc())
            )
        ).all()
        return sum(rows for _, rows in found), found[0][0] if found else None

    async def may_go_nightly(self, pull: OutsideDatabasePull) -> None:
        if not await self._approved_kinds(pull):
            raise ValueError(
                "Review and import the first hours on the Historical Data Import "
                "page before turning nightly pulls on"
            )

    async def _approved_kinds(self, pull: OutsideDatabasePull) -> set[str]:
        """The kinds of hours already committed from this database once."""
        found = await self.db.execute(
            select(ImportedSourceRecord.record_kind)
            .join(OutsideSourceRow, self.ledger_join(pull))
            .where(OutsideSourceRow.pull_id == pull.id)
            .distinct()
        )
        return {
            _APPROVAL_OF[kind] for kind in found.scalars().all() if kind in _APPROVAL_OF
        }

    # ------------------------------------------------------------------
    # Comparing with what was pulled before
    # ------------------------------------------------------------------

    async def _known(self, pull: OutsideDatabasePull) -> dict[str, _Known]:
        found = await self.db.execute(
            select(
                OutsideSourceRow.source_id,
                OutsideSourceRow.content_hash,
                OutsideSourceRow.historical_import_id,
                ImportedSourceRecord.id,
            )
            .outerjoin(ImportedSourceRecord, self.ledger_join(pull))
            .where(OutsideSourceRow.pull_id == pull.id)
        )
        return {
            source_id: _Known(content_hash, import_id, ledger_id is not None)
            for source_id, content_hash, import_id, ledger_id in found.all()
        }

    def _compare(
        self,
        read: Reading,
        known: dict[str, _Known],
        same_mapping: bool,
        retake: Optional[str] = None,
    ) -> Comparison:
        """``retake`` is an import whose rows count as never pulled."""
        new: list[PulledRow] = []
        changed: list[PulledRow] = []
        for row in read.rows:
            before = known.get(row.source_id)
            if before is None or (
                not before.imported and before.import_id in (None, retake)
            ):
                new.append(row)
            elif (
                before.imported
                and same_mapping
                and before.content_hash != row.content_hash
            ):
                changed.append(row)
        present = {r.source_id for r in read.rows} | {s.source_id for s in read.skipped}
        return Comparison(
            new=new,
            changed=changed,
            missing=[
                source_id
                for source_id, before in known.items()
                if before.imported and source_id not in present
            ],
            known=len(read.rows) - len(new),
        )

    async def preview(
        self, organization_id: str, mapping: HoursMapping, read: Reading
    ) -> dict[str, Any]:
        """``HoursPreview``: what a pull would bring over. Stores nothing."""
        pull = await self.get(organization_id)
        known = await self._known(pull) if pull else {}
        same = pull is not None and pull.hashed_under == reading.mapping_digest(mapping)
        found = self._compare(read, known, same)
        examples = [
            {
                header: value
                for header, value in row.raw.items()
                if value and header != reading.ROW_ID
            }
            for row in found.new[-_EXAMPLES:][::-1]
        ]
        return {"counts": summarize(read, found), "examples": examples}

    # ------------------------------------------------------------------
    # Pulling
    # ------------------------------------------------------------------

    async def store(
        self,
        organization_id: str,
        user_id: str,
        mapping: HoursMapping,
        read: Reading,
        *,
        nightly: bool = False,
    ) -> tuple[dict[str, Any], Optional[str]]:
        """Put the new rows in an import. Returns the counts and the import.

        The pull's row is locked first, so two pulls at once cannot both take
        the same rows; the unique key on them is the last word.
        """
        pull = await self.get(organization_id, for_update=True)
        if pull is None or pull.mapping != mapping.model_dump(mode="json"):
            raise ValueError("The set-up changed while the rows were read. Try again.")
        digest = reading.mapping_digest(mapping)
        known = await self._known(pull)
        retake = await self._untouched_nightly_import(pull) if nightly else None
        found = self._compare(
            read,
            known,
            pull.hashed_under == digest,
            retake.id if retake is not None else None,
        )
        counts = summarize(read, found)

        record: Optional[HistoricalImport] = None
        if found.new:
            previous = await self._previous_import(pull)
            day = datetime.now(await self.timezone(organization_id)).date()
            record = await self.imports.stage(
                organization_id,
                user_id,
                f"{pull.source_system} hours, {day.isoformat()}",
                reading.headers(mapping),
                [(line, row.raw) for line, row in enumerate(found.new, start=2)],
                pull.source_system,
                None,
                settings=engine.Settings(
                    column_mapping=dict(reading.COLUMN_MAPPING),
                    hour_columns=reading.hour_columns(mapping),
                    call_columns={},
                ),
            )
            await self._carry_decisions(record, previous)
            if retake is not None:
                await self.db.delete(retake)
            await self._remember(pull, found.new, known, record.id)
        same_mapping = pull.hashed_under == digest
        unsettled = await self._report_conflicts(pull, read, found, same_mapping)
        if not same_mapping:
            await self._rehash(
                pull,
                read.rows,
                known,
                {r.source_id for r in found.new} | unsettled,
            )
            pull.hashed_under = digest
        pull.last_run_at = datetime.now(timezone.utc)
        pull.last_error = None
        pull.last_import_id = record.id if record is not None else pull.last_import_id
        last = pull.last_result if isinstance(pull.last_result, dict) else {}
        pull.last_result = {
            "counts": counts,
            "nightly_import_id": (
                (record.id if nightly else None)
                if record is not None
                else last.get("nightly_import_id")
            ),
        }
        await self.db.commit()
        logger.info(
            "Outside hours pull for org {}: {} rows read, {} new",
            organization_id,
            counts["rows_read"],
            counts["new_rows"],
        )
        return counts, record.id if record is not None else None

    async def _report_conflicts(
        self,
        pull: OutsideDatabasePull,
        read: Reading,
        found: Comparison,
        same_mapping: bool,
    ) -> set[str]:
        """Open a conflict for each imported row that changed or went. Returns
        the rows of those still open.

        A new mapping makes every row read differently, so under one nothing is
        opened, and a row with an open conflict keeps its old fingerprint: it
        still counts as changed at the next pull.
        """
        conflicts = OutsideConflictService(self.db)
        cells = await self._imported_cells(
            pull, [r.source_id for r in found.changed] + list(found.missing)
        )
        reported = [
            outside_hours_conflicts.changed(
                row.source_id, row.raw, cells[row.source_id], row.content_hash
            )
            for row in found.changed
            if row.source_id in cells
        ]
        # A table or view that keeps only recent rows drops its oldest all the
        # time. Only a row newer than the oldest one left was deleted.
        oldest = min((row.local_date for row in read.rows), default=None)
        reported += [
            conflict
            for source_id in found.missing
            if source_id in cells
            and (conflict := outside_hours_conflicts.gone(source_id, cells[source_id]))
            and conflict.on_date is not None
            and oldest is not None
            and conflict.on_date > oldest
        ]
        unclear = {s.source_id for s in read.skipped}
        if not same_mapping:
            unclear |= {r.source_id for r in read.rows}
        await conflicts.sync(pull, reported, unclear=unclear)
        await self.db.flush()
        return {
            source_id
            for source_id, row in (await conflicts.stored(pull)).items()
            if row.status == OPEN
        }

    async def _imported_cells(
        self, pull: OutsideDatabasePull, source_ids: Sequence[str]
    ) -> dict[str, dict[str, str]]:
        """What these rows held when they were imported."""
        cells: dict[str, dict[str, str]] = {}
        row_id = func.json_unquote(
            func.json_extract(HistoricalImportRow.raw, f'$."{reading.ROW_ID}"')
        )
        for start in range(0, len(source_ids), _CHUNK):
            chunk = source_ids[start : start + _CHUNK]
            imports = (
                select(OutsideSourceRow.historical_import_id)
                .where(
                    OutsideSourceRow.pull_id == pull.id,
                    OutsideSourceRow.source_id.in_(chunk),
                )
                .distinct()
            )
            found = await self.db.execute(
                select(HistoricalImportRow.raw)
                .join(
                    HistoricalImport,
                    HistoricalImport.id == HistoricalImportRow.import_id,
                )
                .where(
                    HistoricalImport.organization_id == pull.organization_id,
                    HistoricalImport.id.in_(imports),
                    row_id.in_(chunk),
                )
            )
            for raw in found.scalars():
                cells[raw[reading.ROW_ID]] = raw
        return cells

    async def _untouched_nightly_import(
        self, pull: OutsideDatabasePull
    ) -> Optional[HistoricalImport]:
        """The last nightly import, if it is still waiting whole.

        Its rows are taken into tonight's, so a person finds one import to
        review however many nights went by. One a person uploaded or pulled,
        or has imported any part of, is theirs and is left alone.
        """
        last = pull.last_result if isinstance(pull.last_result, dict) else {}
        import_id = last.get("nightly_import_id")
        if not isinstance(import_id, str):
            return None
        record: Optional[HistoricalImport] = (
            await self.db.execute(
                select(HistoricalImport).where(
                    HistoricalImport.id == import_id,
                    HistoricalImport.organization_id == pull.organization_id,
                )
            )
        ).scalar_one_or_none()
        if record is None:
            return None
        if record.results or await self.imports.batches(record):
            return None
        return None if await self._imported_from(record) else record

    async def _imported_from(self, record: HistoricalImport) -> int:
        return int(
            (
                await self.db.execute(
                    select(func.count(ImportedSourceRecord.id)).where(
                        ImportedSourceRecord.organization_id == record.organization_id,
                        ImportedSourceRecord.historical_import_id == record.id,
                    )
                )
            ).scalar()
            or 0
        )

    async def _previous_import(
        self, pull: OutsideDatabasePull
    ) -> Optional[HistoricalImport]:
        previous: Optional[HistoricalImport] = (
            await self.db.execute(
                select(HistoricalImport)
                .where(
                    HistoricalImport.organization_id == pull.organization_id,
                    HistoricalImport.id.in_(
                        select(OutsideSourceRow.historical_import_id).where(
                            OutsideSourceRow.pull_id == pull.id
                        )
                    ),
                )
                .order_by(HistoricalImport.created_at.desc(), HistoricalImport.id)
                .limit(1)
            )
        ).scalar_one_or_none()
        return previous

    async def _carry_decisions(
        self, record: HistoricalImport, previous: Optional[HistoricalImport]
    ) -> None:
        """Start from the decisions made on the pull before this one."""
        admin = engine.AdminSettings(
            description_columns=[reading.DESCRIPTION, reading.ACTIVITY]
        )
        training = engine.TrainingSettings(subject_column=reading.SUBJECT)
        if previous is not None:
            if isinstance(previous.admin_settings, dict):
                admin = engine.AdminSettings.from_stored(previous.admin_settings)
            if isinstance(previous.training_settings, dict):
                training = engine.TrainingSettings.from_stored(
                    previous.training_settings
                )
            record.member_mappings = copy.deepcopy(previous.member_mappings)
        # An activity can have left the mapping since, and a category or a
        # course the department.
        categories = {
            c.id for c in await self.imports.admin_categories(record.organization_id)
        }
        headers = set(record.headers)
        admin = engine.AdminSettings(
            description_columns=[c for c in admin.description_columns if c in headers],
            flag_categories=[
                (column, category)
                for column, category in admin.flag_categories
                if column in headers and category in categories
            ],
            default_categories={
                column: category
                for column, category in admin.default_categories.items()
                if column in headers and category in categories
            },
        )
        record.admin_settings = admin.to_stored()
        record.training_settings = training.to_stored()
        await self.db.flush()

    async def _remember(
        self,
        pull: OutsideDatabasePull,
        rows: Sequence[PulledRow],
        known: dict[str, _Known],
        import_id: str,
    ) -> None:
        again = [r for r in rows if r.source_id in known]
        for row in again:
            await self.db.execute(
                update(OutsideSourceRow)
                .where(
                    OutsideSourceRow.pull_id == pull.id,
                    OutsideSourceRow.organization_id == pull.organization_id,
                    OutsideSourceRow.source_id == row.source_id,
                )
                .values(historical_import_id=import_id, content_hash=row.content_hash)
            )
        first = [r for r in rows if r.source_id not in known]
        for start in range(0, len(first), _CHUNK):
            self.db.add_all(
                OutsideSourceRow(
                    id=generate_uuid(),
                    organization_id=pull.organization_id,
                    pull_id=pull.id,
                    source_id=row.source_id,
                    content_hash=row.content_hash,
                    historical_import_id=import_id,
                )
                for row in first[start : start + _CHUNK]
            )
            await self.db.flush()

    async def _rehash(
        self,
        pull: OutsideDatabasePull,
        rows: Sequence[PulledRow],
        known: dict[str, _Known],
        just_stored: set[str],
    ) -> None:
        """Under a new mapping every row reads differently; that is not a
        change in the other application."""
        for row in rows:
            before = known.get(row.source_id)
            if (
                before is None
                or row.source_id in just_stored
                or before.content_hash == row.content_hash
            ):
                continue
            await self.db.execute(
                update(OutsideSourceRow)
                .where(
                    OutsideSourceRow.pull_id == pull.id,
                    OutsideSourceRow.organization_id == pull.organization_id,
                    OutsideSourceRow.source_id == row.source_id,
                )
                .values(content_hash=row.content_hash)
            )

    # ------------------------------------------------------------------
    # Nightly
    # ------------------------------------------------------------------

    async def run_nightly(
        self, organization_id: str, conn: ConnectionSettings, timeout: int
    ) -> Optional[dict[str, int]]:
        """Tonight's pull, committed where a person has approved that kind
        before. None when nightly pulls are off.

        Safe to run twice: rows already pulled are left out, and the ledger's
        unique key refuses a row already written.
        """
        pull = await self.get(organization_id)
        if pull is None or not pull.nightly:
            return None
        mapping = HoursMapping.model_validate(pull.mapping)
        user_id = await self.writer(pull)
        tz = await self.timezone(organization_id)
        # The other server can be slow; hold no transaction open meanwhile.
        await self.db.rollback()
        async with open_outside_database(conn) as database:
            read = await read_hours(database, mapping, tz, timeout)
        counts, import_id = await self.store(
            organization_id, user_id, mapping, read, nightly=True
        )
        imported = 0
        if import_id is not None:
            await self._commit_approved(organization_id, import_id, user_id)
            record = await self.imports.get(organization_id, import_id)
            imported = await self._imported_from(record)
        pull = await self.get(organization_id, for_update=True)
        if pull is None:
            return None
        pull.last_result = {
            **(pull.last_result or {}),
            "imported": imported,
            "waiting": counts["new_rows"] - imported,
        }
        await self.db.commit()
        return {
            "rows_read": counts["rows_read"],
            "new_rows": counts["new_rows"],
            "written": imported,
            "waiting": counts["new_rows"] - imported,
            "changed_rows": counts["changed_rows"],
            "missing_rows": counts["missing_rows"],
        }

    async def _commit_approved(
        self, organization_id: str, import_id: str, user_id: str
    ) -> None:
        pull = await self.get(organization_id)
        approved = await self._approved_kinds(pull) if pull else set()
        record = await self.imports.get(organization_id, import_id)
        present = set(record.hour_columns.values())
        steps: list[tuple[str, set[str], Callable[..., Any]]] = [
            (
                HistoricalRecordType.SHIFT.value,
                {
                    HistoricalRecordType.SHIFT.value,
                    HistoricalRecordType.ON_CALL.value,
                },
                self._commit_shifts,
            ),
            (
                HistoricalRecordType.ADMIN.value,
                {HistoricalRecordType.ADMIN.value},
                self.imports.commit_admin,
            ),
            (
                HistoricalRecordType.TRAINING.value,
                {HistoricalRecordType.TRAINING.value},
                self.imports.commit_training,
            ),
        ]
        for approval, kinds, commit in steps:
            if approval not in approved or not kinds & present:
                continue
            try:
                await commit(organization_id, import_id, user_id)
            except ValueError as exc:
                # A decision only a person can make: a member not recognized, a
                # unit never seen. The rows stay on the import for review.
                await self.db.rollback()
                logger.info(
                    "Nightly outside hours for org {}: {} left for review ({})",
                    organization_id,
                    approval,
                    type(exc).__name__,
                )

    async def _commit_shifts(
        self, organization_id: str, import_id: str, user_id: str
    ) -> None:
        batches = await self.imports.create_shift_batches(
            organization_id, import_id, user_id
        )
        shifts = ShiftHistoryImportService(self.db)
        batch_ids = [batch.id for batch in batches]
        try:
            for batch_id in batch_ids:
                await shifts.commit(organization_id, batch_id, user_id)
        except ValueError:
            await self.db.rollback()
            # Left open, a batch would keep these rows out of tomorrow's pull.
            await self.imports.discard_open_batches(organization_id, import_id)
            raise
