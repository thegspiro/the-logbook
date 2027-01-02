"""
Apparatus Service

Business logic for apparatus/vehicle management.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import and_, desc, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import log_audit_event
from app.models.apparatus import (
    Apparatus,
    ApparatusComponent,
    ApparatusComponentNote,
    ApparatusDocument,
    ApparatusEquipment,
    ApparatusFuelLog,
    ApparatusLocationHistory,
    ApparatusMaintenance,
    ApparatusMaintenanceType,
    ApparatusNFPACompliance,
    ApparatusOperator,
    ApparatusPhoto,
    ApparatusServiceProvider,
    ApparatusStatus,
    ApparatusStatusHistory,
    ApparatusType,
    DefaultApparatusStatus,
    EvocLevel,
)
from app.models.inventory import InventoryItem
from app.models.location import Location
from app.models.user import User
from app.schemas.apparatus import (
    STATUS_REASON_MAX_LENGTH,
    ApparatusArchive,
    ApparatusCreate,
    ApparatusDocumentCreate,
    ApparatusEquipmentCreate,
    ApparatusEquipmentUpdate,
    ApparatusExpiration,
    ApparatusFuelLogCreate,
    ApparatusListFilters,
    ApparatusListItem,
    ApparatusMaintenanceCreate,
    ApparatusMaintenanceTypeCreate,
    ApparatusMaintenanceTypeUpdate,
    ApparatusMaintenanceUpdate,
    ApparatusOperatorCreate,
    ApparatusOperatorUpdate,
    ApparatusPhotoCreate,
    ApparatusStatusChange,
    ApparatusStatusCreate,
    ApparatusStatusUpdate,
    ApparatusTypeCreate,
    ApparatusTypeUpdate,
    ApparatusUpdate,
)
from app.services.apparatus_setup_switch import (
    SetupSwitch,
    switch_from_setup_records,
)
from app.services.apparatus_unavailable_notice import (
    notify_schedulers_rig_unavailable,
    went_unavailable,
)
from app.services.module_documents import rename_record_folder
from app.utils.apparatus_ref import apparatus_in_use
from app.utils.json_ids import json_array_contains
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import resolve_org_today
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

NFPA_DUE_SOON_DAYS = 30

# "Unavailable" is the dashboard's "Out of service" tile: the fleet summary's
# out-of-service and in-maintenance counts added together. One definition, so
# the tile's link lists the apparatus that tile counted.
UNAVAILABLE_STATUS_CODES = (
    DefaultApparatusStatus.OUT_OF_SERVICE.value,
    DefaultApparatusStatus.IN_MAINTENANCE.value,
)


def _nfpa_next_due(mtype, last, last_date, records) -> Optional[date]:
    """When the next NFPA test falls due for one maintenance type.

    The completed record's own ``next_due_date`` wins, because whoever
    recorded the test set it. Otherwise an open (scheduled) record's due date,
    then the type's calendar interval counted from the last test. A distance
    or engine-hours interval has no date, so it gives none.
    """
    from dateutil.relativedelta import relativedelta

    if last is not None and last.next_due_date:
        recorded: date = last.next_due_date
        return recorded
    open_due: list[date] = [
        r.due_date for r in records if not r.is_completed and r.due_date
    ]
    if open_due:
        return min(open_due)
    unit = getattr(mtype.default_interval_unit, "value", mtype.default_interval_unit)
    value = mtype.default_interval_value
    if (
        last_date is None
        or not value
        or unit not in ("days", "weeks", "months", "years")
    ):
        return None
    step = int(value)
    interval = {
        "days": relativedelta(days=step),
        "weeks": relativedelta(weeks=step),
        "months": relativedelta(months=step),
        "years": relativedelta(years=step),
    }[unit]
    due: date = last_date + interval
    return due


def _nfpa_status(last_date, next_due, today: date) -> str:
    """Standing of one required NFPA test.

    ``never_performed`` is reported, not alarmed on: the seeded tests apply to
    every apparatus type, and an engine with no aerial device will never have
    an aerial test. A test that was due and missed is ``overdue``.
    """
    if next_due is not None and next_due < today:
        return "overdue"
    if last_date is None:
        return "scheduled" if next_due is not None else "never_performed"
    if next_due is not None and next_due <= today + timedelta(days=NFPA_DUE_SOON_DAYS):
        return "due_soon"
    return "current"


class ApparatusStatusInUseError(ValueError):
    """An apparatus status is still on an apparatus or in its status history.

    ``apparatus.status_id`` and ``apparatus_status_history.status_id`` are both
    RESTRICT, so deleting it would fail at the constraint. A ValueError so a
    caller that does not tell it apart still answers 400; the route catches it
    first to answer 409.
    """


# One "expiring soon" window for the fleet summary's counts and the list
# screen's per-unit grading, so a unit the summary counts is the unit the list
# marks. Owner decision, 2026-12: 60 days, up from the summary's former 30.
APPARATUS_EXPIRING_SOON_DAYS = 60

# Listed in the order a tie on the same day is shown: inspection first,
# because an expired inspection is what takes a unit off the road.
_EXPIRATION_COLUMNS: Tuple[Tuple[str, str], ...] = (
    ("inspection", "inspection_expiration"),
    ("registration", "registration_expiration"),
    ("insurance", "insurance_expiration"),
    ("warranty", "warranty_expiration"),
)


def grade_apparatus_expirations(apparatus: Any, today: date) -> List[Dict[str, Any]]:
    """Grade an apparatus's recorded expiration dates as of ``today``.

    Returns one entry per recorded date, soonest first. A date is expired the
    day after it passes, so a registration expiring today still reads as
    expiring soon, matching the fleet summary's ``>= today`` count. An
    archived unit is off the road and gets no entries.
    """
    if apparatus.is_archived:
        return []
    graded = []
    for kind, column in _EXPIRATION_COLUMNS:
        expires_on = getattr(apparatus, column)
        if expires_on is None:
            continue
        days_remaining = (expires_on - today).days
        if days_remaining < 0:
            standing = "expired"
        elif days_remaining <= APPARATUS_EXPIRING_SOON_DAYS:
            standing = "expiring_soon"
        else:
            standing = "current"
        graded.append(
            {
                "kind": kind,
                "expires_on": expires_on,
                "standing": standing,
                "days_remaining": days_remaining,
            }
        )
    # sorted() is stable, so a same-day tie keeps _EXPIRATION_COLUMNS order.
    return sorted(graded, key=lambda entry: entry["expires_on"])


class ApparatusService:
    """Service for apparatus management"""

    def __init__(self, db: AsyncSession):
        self.db = db
        #: What the last create or update moved off the setup list, if anything.
        self.setup_switch: Optional[SetupSwitch] = None

    # =========================================================================
    # Apparatus Type Methods
    # =========================================================================

    async def create_apparatus_type(
        self,
        type_data: ApparatusTypeCreate,
        organization_id: str,
    ) -> ApparatusType:
        """Create a new apparatus type"""
        # Check if code already exists for this org
        result = await self.db.execute(
            select(ApparatusType)
            .where(
                or_(
                    ApparatusType.organization_id == organization_id,
                    ApparatusType.organization_id.is_(None),  # System types
                )
            )
            .where(ApparatusType.code == type_data.code)
        )
        existing = result.scalar_one_or_none()
        if existing:
            raise ValueError(
                f"Apparatus type with code '{type_data.code}' already exists"
            )

        apparatus_type = ApparatusType(
            organization_id=organization_id, is_system=False, **type_data.model_dump()
        )

        self.db.add(apparatus_type)
        await self.db.commit()
        await self.db.refresh(apparatus_type)

        return apparatus_type

    async def get_apparatus_type(
        self, type_id: str, organization_id: str
    ) -> Optional[ApparatusType]:
        """Get apparatus type by ID"""
        result = await self.db.execute(
            select(ApparatusType)
            .where(ApparatusType.id == str(type_id))
            .where(
                or_(
                    ApparatusType.organization_id == organization_id,
                    ApparatusType.organization_id.is_(None),  # System types
                )
            )
        )
        apparatus_type: Optional[ApparatusType] = result.scalar_one_or_none()
        return apparatus_type

    async def list_apparatus_types(
        self,
        organization_id: str,
        is_active: Optional[bool] = None,
        include_system: bool = True,
    ) -> List[ApparatusType]:
        """List all apparatus types for an organization"""
        conditions = []

        if include_system:
            conditions.append(
                or_(
                    ApparatusType.organization_id == organization_id,
                    ApparatusType.organization_id.is_(None),
                )
            )
        else:
            conditions.append(ApparatusType.organization_id == str(organization_id))

        if is_active is not None:
            conditions.append(ApparatusType.is_active == is_active)

        query = (
            select(ApparatusType)
            .where(and_(*conditions))
            .order_by(ApparatusType.sort_order, ApparatusType.name)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def update_apparatus_type(
        self,
        type_id: str,
        type_data: ApparatusTypeUpdate,
        organization_id: str,
    ) -> Optional[ApparatusType]:
        """Update apparatus type"""
        apparatus_type = await self.get_apparatus_type(type_id, organization_id)
        if not apparatus_type:
            return None

        # Cannot modify system types
        if apparatus_type.is_system:
            raise ValueError("Cannot modify system apparatus types")

        # Check code uniqueness if changing
        if type_data.code and type_data.code != apparatus_type.code:
            result = await self.db.execute(
                select(ApparatusType)
                .where(
                    or_(
                        ApparatusType.organization_id == organization_id,
                        ApparatusType.organization_id.is_(None),
                    )
                )
                .where(ApparatusType.code == type_data.code)
                .where(ApparatusType.id != type_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Apparatus type with code '{type_data.code}' already exists"
                )

        update_data = type_data.model_dump(exclude_unset=True)
        apply_updates(apparatus_type, update_data, skip={"id", "organization_id"})

        await self.db.commit()
        await self.db.refresh(apparatus_type)

        return apparatus_type

    async def delete_apparatus_type(self, type_id: str, organization_id: str) -> bool:
        """Delete apparatus type"""
        apparatus_type = await self.get_apparatus_type(type_id, organization_id)
        if not apparatus_type:
            return False

        if apparatus_type.is_system:
            raise ValueError("Cannot delete system apparatus types")

        # Check if any apparatus in this organization uses this type
        result = await self.db.execute(
            select(func.count(Apparatus.id))
            .where(Apparatus.apparatus_type_id == str(type_id))
            .where(Apparatus.organization_id == str(organization_id))
        )
        count = result.scalar() or 0
        if count > 0:
            raise ValueError(f"Cannot delete type. {count} apparatus use this type.")

        await self.db.delete(apparatus_type)
        await self.db.commit()

        return True

    # =========================================================================
    # Apparatus Status Methods
    # =========================================================================

    async def create_apparatus_status(
        self,
        status_data: ApparatusStatusCreate,
        organization_id: str,
    ) -> ApparatusStatus:
        """Create a new apparatus status"""
        result = await self.db.execute(
            select(ApparatusStatus)
            .where(
                or_(
                    ApparatusStatus.organization_id == organization_id,
                    ApparatusStatus.organization_id.is_(None),
                )
            )
            .where(ApparatusStatus.code == status_data.code)
        )
        existing = result.scalar_one_or_none()
        if existing:
            raise ValueError(
                f"Apparatus status with code '{status_data.code}' already exists"
            )

        apparatus_status = ApparatusStatus(
            organization_id=organization_id, is_system=False, **status_data.model_dump()
        )

        self.db.add(apparatus_status)
        await self.db.commit()
        await self.db.refresh(apparatus_status)

        return apparatus_status

    async def get_apparatus_status(
        self, status_id: str, organization_id: str
    ) -> Optional[ApparatusStatus]:
        """Get apparatus status by ID"""
        result = await self.db.execute(
            select(ApparatusStatus)
            .where(ApparatusStatus.id == str(status_id))
            .where(
                or_(
                    ApparatusStatus.organization_id == organization_id,
                    ApparatusStatus.organization_id.is_(None),
                )
            )
        )
        apparatus_status: Optional[ApparatusStatus] = result.scalar_one_or_none()
        return apparatus_status

    async def list_apparatus_statuses(
        self,
        organization_id: str,
        is_active: Optional[bool] = None,
        include_system: bool = True,
    ) -> List[ApparatusStatus]:
        """List all apparatus statuses for an organization"""
        conditions = []

        if include_system:
            conditions.append(
                or_(
                    ApparatusStatus.organization_id == organization_id,
                    ApparatusStatus.organization_id.is_(None),
                )
            )
        else:
            conditions.append(ApparatusStatus.organization_id == str(organization_id))

        if is_active is not None:
            conditions.append(ApparatusStatus.is_active == is_active)

        query = (
            select(ApparatusStatus)
            .where(and_(*conditions))
            .order_by(ApparatusStatus.sort_order, ApparatusStatus.name)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def update_apparatus_status(
        self,
        status_id: str,
        status_data: ApparatusStatusUpdate,
        organization_id: str,
    ) -> Optional[ApparatusStatus]:
        """Update apparatus status"""
        apparatus_status = await self.get_apparatus_status(status_id, organization_id)
        if not apparatus_status:
            return None

        if apparatus_status.is_system:
            raise ValueError("Cannot modify system apparatus statuses")

        if status_data.code and status_data.code != apparatus_status.code:
            result = await self.db.execute(
                select(ApparatusStatus)
                .where(
                    or_(
                        ApparatusStatus.organization_id == organization_id,
                        ApparatusStatus.organization_id.is_(None),
                    )
                )
                .where(ApparatusStatus.code == status_data.code)
                .where(ApparatusStatus.id != status_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Apparatus status with code '{status_data.code}' already exists"
                )

        update_data = status_data.model_dump(exclude_unset=True)
        apply_updates(apparatus_status, update_data, skip={"id", "organization_id"})

        await self.db.commit()
        await self.db.refresh(apparatus_status)

        return apparatus_status

    async def delete_apparatus_status(
        self, status_id: str, organization_id: str
    ) -> bool:
        """Delete apparatus status"""
        apparatus_status = await self.get_apparatus_status(status_id, organization_id)
        if not apparatus_status:
            return False

        if apparatus_status.is_system:
            raise ValueError("Cannot delete system apparatus statuses")

        result = await self.db.execute(
            select(func.count(Apparatus.id))
            .where(Apparatus.status_id == str(status_id))
            .where(Apparatus.organization_id == str(organization_id))
        )
        count = result.scalar() or 0
        if count > 0:
            raise ApparatusStatusInUseError(
                f"Cannot delete status. {count} apparatus use this status."
            )

        # Not org-filtered: the foreign key counts every referencing row, and
        # the status itself was resolved in the caller's org above.
        history_count = (
            await self.db.scalar(
                select(func.count(ApparatusStatusHistory.id)).where(
                    ApparatusStatusHistory.status_id == apparatus_status.id
                )
            )
            or 0
        )
        if history_count > 0:
            noun = "entry records" if history_count == 1 else "entries record"
            raise ApparatusStatusInUseError(
                f"Cannot delete status. {history_count} apparatus status history "
                f"{noun} it, and that history is kept. Mark the status inactive "
                "instead to take it out of use."
            )

        await self.db.delete(apparatus_status)
        await self.db.commit()

        return True

    # =========================================================================
    # Main Apparatus Methods
    # =========================================================================

    async def create_apparatus(
        self,
        apparatus_data: ApparatusCreate,
        organization_id: str,
        created_by: str,
    ) -> Apparatus:
        """Create a new apparatus"""
        # Check unit number uniqueness
        result = await self.db.execute(
            select(Apparatus)
            .where(Apparatus.organization_id == str(organization_id))
            .where(Apparatus.unit_number == apparatus_data.unit_number)
        )
        if result.scalar_one_or_none():
            raise ValueError(
                f"Apparatus with unit number '{apparatus_data.unit_number}' already exists"
            )

        # Verify type exists
        apparatus_type = await self.get_apparatus_type(
            apparatus_data.apparatus_type_id, organization_id
        )
        if not apparatus_type:
            raise ValueError("Invalid apparatus type")

        # Verify status exists
        status = await self.get_apparatus_status(
            apparatus_data.status_id, organization_id
        )
        if not status:
            raise ValueError("Invalid apparatus status")

        # The station is eager-loaded into the apparatus response (primary_station),
        # so a foreign primary_station_id would leak another org's location. Type
        # and status above are already validated; validate the station too (XC-1).
        await assert_in_org(
            self.db,
            Location,
            apparatus_data.primary_station_id,
            organization_id,
            allow_none=True,
            label="station",
        )
        # AP-18 (XC-1): current_location_id is the same FK (locations.id) as
        # primary_station_id above, just for where the unit sits today rather
        # than where it's assigned — validate it in-org for the same reason.
        await assert_in_org(
            self.db,
            Location,
            apparatus_data.current_location_id,
            organization_id,
            allow_none=True,
            label="location",
        )
        # AP2-2: required_evoc_level_id isn't projected into any response (integrity-
        # only), but validate it in-org on both paths so a foreign/garbage id can't
        # be stored as the driving-qualification requirement.
        await assert_in_org(
            self.db,
            EvocLevel,
            apparatus_data.required_evoc_level_id,
            organization_id,
            allow_none=True,
            label="EVOC level",
        )

        apparatus = Apparatus(
            organization_id=organization_id,
            created_by=created_by,
            status_changed_at=datetime.now(timezone.utc),
            status_changed_by=created_by,
            **apparatus_data.model_dump(),
        )

        self.db.add(apparatus)
        await self.db.flush()
        self.setup_switch = await switch_from_setup_records(
            self.db, apparatus, str(organization_id), created_by
        )
        await self.db.commit()
        await self.db.refresh(apparatus)

        # Create initial status history entry.
        status_history = ApparatusStatusHistory(
            organization_id=organization_id,
            apparatus_id=apparatus.id,
            status_id=apparatus_data.status_id,
            changed_at=datetime.now(timezone.utc),
            changed_by=created_by,
            reason="Initial status on creation",
        )
        self.db.add(status_history)

        # Create initial location history if station assigned
        if apparatus_data.primary_station_id:
            location_history = ApparatusLocationHistory(
                organization_id=organization_id,
                apparatus_id=apparatus.id,
                location_id=apparatus_data.primary_station_id,
                assigned_date=datetime.now(timezone.utc),
                assignment_reason="Initial station assignment",
                created_by=created_by,
            )
            self.db.add(location_history)

        await self.db.commit()

        # A new rig has shifts only when it took them over from setup.
        if self.setup_switch and self.setup_switch.shifts:
            apparatus_id = str(apparatus.id)
            await self._notify_if_gone_unavailable(
                apparatus, None, status, organization_id
            )
            # A failed notice rolls back, which expires the row.
            reread = await self.get_apparatus(apparatus_id, organization_id)
            if reread is not None:
                return reread

        return apparatus

    async def get_apparatus(
        self,
        apparatus_id: str,
        organization_id: str | UUID,
        include_relations: bool = True,
    ) -> Optional[Apparatus]:
        """Get apparatus by ID"""
        query = (
            select(Apparatus)
            .where(Apparatus.id == str(apparatus_id))
            .where(Apparatus.organization_id == str(organization_id))
        )

        if include_relations:
            query = query.options(
                selectinload(Apparatus.apparatus_type),
                selectinload(Apparatus.status_record),
                selectinload(Apparatus.primary_station),
                # ApparatusResponse projects required_evoc_level too. It was
                # missing here and went unnoticed because every apparatus had
                # a NULL required_evoc_level_id — SQLAlchemy returns None for
                # a null FK without touching the database. The moment one was
                # set, serializing the response lazy-loaded on an async
                # session and the detail endpoint returned 500.
                selectinload(Apparatus.required_evoc_level),
            )

        result = await self.db.execute(query)
        apparatus: Optional[Apparatus] = result.scalar_one_or_none()
        return apparatus

    async def to_graded_list_items(
        self, apparatus_rows: Sequence[Apparatus], organization_id: str
    ) -> List[ApparatusListItem]:
        """List items with each unit's expiration dates graded as of the
        department's today, which is not the server's near midnight UTC."""
        today = await resolve_org_today(self.db, organization_id)
        items = []
        for apparatus in apparatus_rows:
            item = ApparatusListItem.model_validate(apparatus)
            item.expirations = [
                ApparatusExpiration(**entry)
                for entry in grade_apparatus_expirations(apparatus, today)
            ]
            items.append(item)
        return items

    async def list_apparatus(
        self,
        organization_id: str,
        filters: Optional[ApparatusListFilters] = None,
        skip: int = 0,
        limit: int = 100,
        include_relations: bool = True,
    ) -> Tuple[List[Apparatus], int]:
        """List apparatus with filtering and pagination"""
        conditions = [Apparatus.organization_id == organization_id]

        if filters:
            if filters.apparatus_type_id:
                conditions.append(
                    Apparatus.apparatus_type_id == filters.apparatus_type_id
                )
            if filters.status_id:
                conditions.append(Apparatus.status_id == filters.status_id)
            if filters.primary_station_id:
                conditions.append(
                    Apparatus.primary_station_id == filters.primary_station_id
                )
            if filters.is_archived is not None:
                conditions.append(Apparatus.is_archived == filters.is_archived)
            if filters.year_min:
                conditions.append(Apparatus.year >= filters.year_min)
            if filters.year_max:
                conditions.append(Apparatus.year <= filters.year_max)
            if filters.make:
                conditions.append(
                    Apparatus.make.ilike(
                        like_pattern(filters.make), escape=LIKE_ESCAPE_CHAR
                    )
                )
            if filters.search:
                search_term = like_pattern(filters.search)
                conditions.append(
                    or_(
                        Apparatus.unit_number.ilike(
                            search_term, escape=LIKE_ESCAPE_CHAR
                        ),
                        Apparatus.name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                        Apparatus.vin.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    )
                )

            if filters.service_status == "unavailable":
                conditions.append(
                    Apparatus.status_id.in_(
                        select(ApparatusStatus.id).where(
                            ApparatusStatus.code.in_(UNAVAILABLE_STATUS_CODES)
                        )
                    )
                )
            if filters.has_deficiency is not None:
                conditions.append(Apparatus.has_deficiency.is_(filters.has_deficiency))
            if filters.inspection == "overdue":
                # The department's calendar day, as the dashboard's
                # "Overdue checks" tile counts it, not the server's UTC date.
                today = await resolve_org_today(self.db, organization_id)
                conditions.append(Apparatus.inspection_expiration < today)

        # Count query
        count_query = select(func.count(Apparatus.id)).where(and_(*conditions))
        count_result = await self.db.execute(count_query)
        total = count_result.scalar() or 0

        # Main query
        # The id breaks ties between apparatus sharing a unit number, so an
        # offset page never repeats or skips one.
        query = (
            select(Apparatus)
            .where(and_(*conditions))
            .order_by(Apparatus.unit_number, Apparatus.id)
            .offset(skip)
            .limit(limit)
        )

        if include_relations:
            query = query.options(
                selectinload(Apparatus.apparatus_type),
                selectinload(Apparatus.status_record),
                # ApparatusListItem projects required_evoc_level as well, and
                # one apparatus with a requirement set was enough to take the
                # whole fleet list down with a MissingGreenlet.
                selectinload(Apparatus.required_evoc_level),
            )

        result = await self.db.execute(query)
        items = list(result.scalars().all())

        return items, total

    async def update_apparatus(
        self,
        apparatus_id: str,
        apparatus_data: ApparatusUpdate,
        organization_id: str,
        updated_by: str,
    ) -> Optional[Apparatus]:
        """Update apparatus"""
        apparatus = await self.get_apparatus(
            apparatus_id, organization_id, include_relations=False
        )
        if not apparatus:
            return None
        # Read again under a lock held to the commit: a fuel log saved since
        # may have raised a meter, and a lower reading is judged against that
        # one (AP2-13). Taken first because the history rows below lock this
        # row through their foreign key.
        # status_id with them, so two saves of one new status cannot both see
        # the old one and notify twice.
        await self.db.refresh(
            apparatus,
            ["current_mileage", "current_hours", "status_id"],
            with_for_update=True,
        )

        # XC-1: validate every client-supplied FK is in-org before it is written
        # anywhere. create_apparatus / change_apparatus_status already do this;
        # update did not, so a foreign type/status/station could be stored on the
        # org-stamped row and then leaked back through the eager-loaded
        # apparatus_type / status_record / primary_station relationships (and a
        # foreign status_id would also be copied into ApparatusStatusHistory
        # below). Only validate ids that were actually supplied.
        if apparatus_data.apparatus_type_id and not await self.get_apparatus_type(
            apparatus_data.apparatus_type_id, organization_id
        ):
            raise ValueError("Invalid apparatus type")
        new_status: Optional[ApparatusStatus] = None
        if apparatus_data.status_id:
            new_status = await self.get_apparatus_status(
                apparatus_data.status_id, organization_id
            )
            if not new_status:
                raise ValueError("Invalid apparatus status")
        await assert_in_org(
            self.db,
            Location,
            apparatus_data.primary_station_id,
            organization_id,
            allow_none=True,
            label="station",
        )
        # AP-18 (XC-1): current_location_id is the same locations.id FK as
        # primary_station_id just above; update validated the latter but not
        # this sibling field, leaving it settable to another org's location.
        await assert_in_org(
            self.db,
            Location,
            apparatus_data.current_location_id,
            organization_id,
            allow_none=True,
            label="location",
        )
        # AP2-2: validate required_evoc_level_id in-org (integrity-only, same as
        # create_apparatus) so update can't store a foreign/garbage EVOC-level id.
        await assert_in_org(
            self.db,
            EvocLevel,
            apparatus_data.required_evoc_level_id,
            organization_id,
            allow_none=True,
            label="EVOC level",
        )

        # Check unit number uniqueness if changing
        if (
            apparatus_data.unit_number
            and apparatus_data.unit_number != apparatus.unit_number
        ):
            result = await self.db.execute(
                select(Apparatus)
                .where(Apparatus.organization_id == str(organization_id))
                .where(Apparatus.unit_number == apparatus_data.unit_number)
                .where(Apparatus.id != apparatus_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Apparatus with unit number '{apparatus_data.unit_number}' already exists"
                )

        # The edit form sends the stored reason back with every save, so one
        # written before the limit passes unchanged; only a new one is held to it.
        if (
            apparatus_data.status_reason is not None
            and len(apparatus_data.status_reason) > STATUS_REASON_MAX_LENGTH
            and apparatus_data.status_reason != apparatus.status_reason
        ):
            raise ValueError(
                f"Keep the status reason to {STATUS_REASON_MAX_LENGTH:,} characters"
            )

        # Track status change
        previous_status: Optional[ApparatusStatus] = None
        status_changed = False
        if new_status and str(new_status.id) != str(apparatus.status_id):
            previous_status = await self._current_status(apparatus, organization_id)
            status_changed = True
            self._refuse_archived_return(apparatus, new_status)
            # The rule change_apparatus_status holds: this path writes the same
            # history row, so it cannot be the way around it.
            if new_status.requires_reason and not apparatus_data.status_reason:
                raise ValueError(
                    f"Reason required when setting status to '{new_status.name}'"
                )
            # A reason belongs to the status it was given for. Left in place it
            # would explain a rig back in service with why it was taken out.
            apparatus.status_reason = apparatus_data.status_reason
            status_history = ApparatusStatusHistory(
                organization_id=organization_id,
                apparatus_id=apparatus_id,
                status_id=apparatus_data.status_id,
                changed_at=datetime.now(timezone.utc),
                changed_by=updated_by,
                reason=apparatus_data.status_reason,
                mileage_at_change=apparatus.current_mileage,
                hours_at_change=apparatus.current_hours,
            )
            self.db.add(status_history)
            apparatus.status_changed_at = datetime.now(timezone.utc)
            apparatus.status_changed_by = updated_by

        old_unit_number = apparatus.unit_number

        # Track station change, one cleared included: the unit has left it.
        if (
            "primary_station_id" in apparatus_data.model_fields_set
            and apparatus_data.primary_station_id != apparatus.primary_station_id
        ):
            # Close previous location history
            location_result = await self.db.execute(
                select(ApparatusLocationHistory)
                .where(ApparatusLocationHistory.apparatus_id == str(apparatus_id))
                .where(ApparatusLocationHistory.unassigned_date.is_(None))
            )
            open_location = location_result.scalar_one_or_none()
            if open_location:
                open_location.unassigned_date = datetime.now(timezone.utc)

            # Create new location history
            if apparatus_data.primary_station_id:
                location_history = ApparatusLocationHistory(
                    organization_id=organization_id,
                    apparatus_id=apparatus_id,
                    location_id=apparatus_data.primary_station_id,
                    assigned_date=datetime.now(timezone.utc),
                    created_by=updated_by,
                )
                self.db.add(location_history)

        await self._settle_readings(
            apparatus, apparatus_data, organization_id, updated_by
        )
        if apparatus_data.current_value is not None:
            apparatus.value_updated_at = datetime.now(timezone.utc)

        update_data = apparatus_data.model_dump(
            exclude_unset=True, exclude={"reading_correction_reason"}
        )
        apply_updates(apparatus, update_data, skip={"id", "organization_id"})
        await rename_record_folder(
            self.db,
            str(organization_id),
            old_unit_number,
            apparatus.unit_number,
            slug=f"apparatus-{apparatus.id}",
        )
        # A department may hold both records from before the switch existed,
        # or have just corrected the unit number to match.
        self.setup_switch = await switch_from_setup_records(
            self.db, apparatus, str(organization_id), updated_by
        )

        await self.db.commit()

        if self.setup_switch and self.setup_switch.shifts:
            # Shifts that were not on this rig until now: its schedulers have
            # not been told, whenever it went down.
            current = await self._current_status(apparatus, organization_id)
            if current:
                await self._notify_if_gone_unavailable(
                    apparatus, None, current, organization_id
                )
        elif new_status and status_changed:
            await self._notify_if_gone_unavailable(
                apparatus, previous_status, new_status, organization_id
            )

        # Re-read with relationships rather than refresh(), which repopulates
        # columns and leaves relationships unloaded — see get_apparatus above.
        return await self.get_apparatus(
            apparatus_id, organization_id, include_relations=True
        )

    async def _settle_readings(
        self,
        apparatus: Apparatus,
        data: ApparatusUpdate,
        organization_id: str,
        updated_by: str,
    ) -> None:
        """Stamp a changed odometer or engine-hour reading, and hold a lowered
        one to a stated reason (AP2-13).

        Every other path only raises a reading. This one can lower or clear
        it, for a replaced odometer or a mistyped figure, and the reason goes
        to the audit log because every mileage-based figure reads from here.
        """
        now = datetime.now(timezone.utc)
        lowered: Dict[str, Dict[str, Optional[str]]] = {}
        for field, stamp in (
            ("current_mileage", "mileage_updated_at"),
            ("current_hours", "hours_updated_at"),
        ):
            if field not in data.model_fields_set:
                continue
            stored, entered = getattr(apparatus, field), getattr(data, field)
            if entered == stored:
                continue
            if stored and (entered is None or entered < stored):
                lowered[field] = {
                    "from": str(stored),
                    "to": None if entered is None else str(entered),
                }
            setattr(apparatus, stamp, now)
        if not lowered:
            return
        if not data.reading_correction_reason:
            raise ValueError(
                "This lowers the stored mileage or engine hours, so it needs a "
                "reason"
            )
        await log_audit_event(
            db=self.db,
            event_type="apparatus_reading_lowered",
            event_category="apparatus",
            severity="warning",
            event_data={
                "apparatus_id": str(apparatus.id),
                "readings": lowered,
                "reason": data.reading_correction_reason,
            },
            user_id=str(updated_by),
            organization_id=str(organization_id),
        )

    async def change_apparatus_status(
        self,
        apparatus_id: str,
        status_change: ApparatusStatusChange,
        organization_id: str,
        changed_by: str,
    ) -> Optional[Apparatus]:
        """Change apparatus status with tracking"""
        apparatus = await self.get_apparatus(
            apparatus_id, organization_id, include_relations=False
        )
        if not apparatus:
            return None

        # Verify new status
        status = await self.get_apparatus_status(
            status_change.status_id, organization_id
        )
        if not status:
            raise ValueError("Invalid status")
        self._refuse_archived_return(apparatus, status)
        # Locked to the commit, so a double-submit reads the status the first
        # one wrote and does not notify again.
        await self.db.refresh(apparatus, ["status_id"], with_for_update=True)
        previous_status = await self._current_status(apparatus, organization_id)

        # Check if reason required
        if status.requires_reason and not status_change.reason:
            raise ValueError(f"Reason required when setting status to '{status.name}'")

        # Create status history
        status_history = ApparatusStatusHistory(
            organization_id=organization_id,
            apparatus_id=apparatus_id,
            status_id=status_change.status_id,
            changed_at=datetime.now(timezone.utc),
            changed_by=changed_by,
            reason=status_change.reason,
            mileage_at_change=(
                apparatus.current_mileage
                if status_change.current_mileage is None
                else status_change.current_mileage
            ),
            hours_at_change=(
                apparatus.current_hours
                if status_change.current_hours is None
                else status_change.current_hours
            ),
        )
        self.db.add(status_history)

        # Update apparatus
        apparatus.status_id = status_change.status_id
        apparatus.status_reason = status_change.reason
        apparatus.status_changed_at = datetime.now(timezone.utc)
        apparatus.status_changed_by = changed_by

        # Only ever raised here, as by a fuel log: a lower figure is kept on
        # the status history and leaves the vehicle's reading alone. Lowering
        # it is an apparatus edit, with a reason (AP2-13).
        mileage, hours = status_change.current_mileage, status_change.current_hours
        if mileage is not None and mileage > (apparatus.current_mileage or -1):
            apparatus.current_mileage = mileage
            apparatus.mileage_updated_at = datetime.now(timezone.utc)
        if hours is not None and hours > (apparatus.current_hours or -1):
            apparatus.current_hours = hours
            apparatus.hours_updated_at = datetime.now(timezone.utc)

        await self.db.commit()
        await self._notify_if_gone_unavailable(
            apparatus, previous_status, status, organization_id
        )
        await self.db.refresh(apparatus)

        return apparatus

    async def _current_status(
        self, apparatus: Apparatus, organization_id: str
    ) -> Optional[ApparatusStatus]:
        if not apparatus.status_id:
            return None
        return await self.get_apparatus_status(apparatus.status_id, organization_id)

    async def _notify_if_gone_unavailable(
        self,
        apparatus: Apparatus,
        previous: Optional[ApparatusStatus],
        new: ApparatusStatus,
        organization_id: str,
    ) -> None:
        """Email the schedulers when the committed change took the rig down.

        The status change is the record, so a notice that fails is logged and
        swallowed. The rollback that follows expires every object in the
        session: callers re-read what they use afterwards.
        """
        if not went_unavailable(previous, new):
            return
        apparatus_id = str(apparatus.id)
        try:
            await notify_schedulers_rig_unavailable(
                self.db, organization_id, apparatus, new
            )
        except Exception:
            logger.exception(
                "Out-of-service notice failed for apparatus {} in org {}",
                apparatus_id,
                organization_id,
            )
            await self.db.rollback()

    @staticmethod
    def _refuse_archived_return(apparatus: Apparatus, status: ApparatusStatus) -> None:
        """Keep a unit that has left the fleet from reading In Service.

        The status alone does not bring it back: it stays archived, out of the
        fleet list, the rosters and every count.
        """
        if apparatus.is_archived and not status.is_archived_status:
            raise ValueError(
                f"An archived apparatus cannot be set to '{status.name}'. It has "
                "left the fleet."
            )

    async def archive_apparatus(
        self,
        apparatus_id: str,
        archive_data: ApparatusArchive,
        organization_id: str,
        archived_by: str,
    ) -> Optional[Apparatus]:
        """Archive apparatus (sold/disposed)"""
        apparatus = await self.get_apparatus(
            apparatus_id, organization_id, include_relations=False
        )
        if not apparatus:
            return None

        if apparatus.is_archived:
            raise ValueError("Apparatus is already archived")

        # Find archived status (sold or disposed)
        result = await self.db.execute(
            select(ApparatusStatus)
            .where(
                or_(
                    ApparatusStatus.organization_id == organization_id,
                    ApparatusStatus.organization_id.is_(None),
                )
            )
            .where(ApparatusStatus.is_archived_status.is_(True))
            .where(ApparatusStatus.is_active.is_(True))
        )
        archived_statuses = list(result.scalars().all())
        # A sold unit reads Sold and any other Disposed. A department without
        # that one, or with its own, gets whichever archived status it has.
        wanted = (
            DefaultApparatusStatus.SOLD
            if archive_data.disposal_method == "sold"
            else DefaultApparatusStatus.DISPOSED
        ).value
        archived_status = next(
            (s for s in archived_statuses if s.code == wanted),
            archived_statuses[0] if archived_statuses else None,
        )

        if not archived_status:
            raise ValueError(
                "No archived status found. Please create an archived status first."
            )

        # Update apparatus
        apparatus.is_archived = True
        apparatus.archived_at = datetime.now(timezone.utc)
        apparatus.archived_by = archived_by
        apparatus.status_id = archived_status.id
        apparatus.status_changed_at = datetime.now(timezone.utc)
        apparatus.status_changed_by = archived_by

        apparatus.disposal_method = archive_data.disposal_method
        apparatus.disposal_reason = archive_data.disposal_reason
        apparatus.disposal_date = archive_data.disposal_date or await resolve_org_today(
            self.db, organization_id
        )
        apparatus.disposal_notes = archive_data.disposal_notes

        if archive_data.sold_date:
            apparatus.sold_date = archive_data.sold_date
        # A unit handed over for $0 was still sold for a stated price.
        if archive_data.sold_price is not None:
            apparatus.sold_price = archive_data.sold_price
        if archive_data.sold_to:
            apparatus.sold_to = archive_data.sold_to
        if archive_data.sold_to_contact:
            apparatus.sold_to_contact = archive_data.sold_to_contact

        # Create status history. No out-of-service notice: archiving retires
        # the unit from the fleet, which is not an outage.
        status_history = ApparatusStatusHistory(
            organization_id=organization_id,
            apparatus_id=apparatus_id,
            status_id=archived_status.id,
            changed_at=datetime.now(timezone.utc),
            changed_by=archived_by,
            reason=f"Archived: {archive_data.disposal_method} - {archive_data.disposal_reason or 'No reason provided'}",
            mileage_at_change=apparatus.current_mileage,
            hours_at_change=apparatus.current_hours,
        )
        self.db.add(status_history)

        # Close location history
        location_result = await self.db.execute(
            select(ApparatusLocationHistory)
            .where(ApparatusLocationHistory.apparatus_id == str(apparatus_id))
            .where(ApparatusLocationHistory.unassigned_date.is_(None))
        )
        open_location = location_result.scalar_one_or_none()
        if open_location:
            open_location.unassigned_date = datetime.now(timezone.utc)

        await self.db.commit()
        await self.db.refresh(apparatus)

        # The row was loaded without its relationships and the refresh leaves
        # them unloaded; the response nests type and status, and reading them
        # lazily on the async session raises MissingGreenlet.
        return await self.get_apparatus(apparatus_id, organization_id)

    async def delete_apparatus(self, apparatus_id: str, organization_id: str) -> bool:
        """Delete apparatus (hard delete - use archive for soft delete)"""
        apparatus = await self.get_apparatus(
            apparatus_id, organization_id, include_relations=False
        )
        if not apparatus:
            return False
        # The row before its photos: the delete cascades to the photos first
        # and reaches this row last, the reverse of create_photo's apparatus
        # then photos, so a delete racing a primary upload deadlocked.
        await self.db.execute(
            select(Apparatus.id)
            .where(Apparatus.id == str(apparatus.id))
            .where(Apparatus.organization_id == str(organization_id))
            .with_for_update()
        )

        # Archiving keeps the row, so the records that name it still resolve.
        if await apparatus_in_use(self.db, str(apparatus.id), organization_id):
            raise ValueError(
                "This apparatus is still named by a shift template, shift, "
                "equipment check or call response; archive it instead"
            )

        await self.db.delete(apparatus)
        await self.db.commit()

        return True

    # =========================================================================
    # Maintenance Type Methods
    # =========================================================================

    async def create_maintenance_type(
        self,
        type_data: ApparatusMaintenanceTypeCreate,
        organization_id: str,
    ) -> ApparatusMaintenanceType:
        """Create maintenance type"""
        result = await self.db.execute(
            select(ApparatusMaintenanceType)
            .where(
                or_(
                    ApparatusMaintenanceType.organization_id == organization_id,
                    ApparatusMaintenanceType.organization_id.is_(None),
                )
            )
            .where(ApparatusMaintenanceType.code == type_data.code)
        )
        if result.scalar_one_or_none():
            raise ValueError(
                f"Maintenance type with code '{type_data.code}' already exists"
            )

        maintenance_type = ApparatusMaintenanceType(
            organization_id=organization_id, is_system=False, **type_data.model_dump()
        )

        self.db.add(maintenance_type)
        await self.db.commit()
        await self.db.refresh(maintenance_type)

        return maintenance_type

    async def get_maintenance_type(
        self, type_id: str, organization_id: str
    ) -> Optional[ApparatusMaintenanceType]:
        """Get maintenance type by ID"""
        result = await self.db.execute(
            select(ApparatusMaintenanceType)
            .where(ApparatusMaintenanceType.id == str(type_id))
            .where(
                or_(
                    ApparatusMaintenanceType.organization_id == organization_id,
                    ApparatusMaintenanceType.organization_id.is_(None),
                )
            )
        )
        maintenance_type: Optional[ApparatusMaintenanceType] = (
            result.scalar_one_or_none()
        )
        return maintenance_type

    async def list_maintenance_types(
        self,
        organization_id: str,
        is_active: Optional[bool] = True,
        include_system: bool = True,
    ) -> List[ApparatusMaintenanceType]:
        """List maintenance types"""
        conditions = []

        if include_system:
            conditions.append(
                or_(
                    ApparatusMaintenanceType.organization_id == organization_id,
                    ApparatusMaintenanceType.organization_id.is_(None),
                )
            )
        else:
            conditions.append(
                ApparatusMaintenanceType.organization_id == str(organization_id)
            )

        if is_active is not None:
            conditions.append(ApparatusMaintenanceType.is_active == is_active)

        query = (
            select(ApparatusMaintenanceType)
            .where(and_(*conditions))
            .order_by(
                ApparatusMaintenanceType.sort_order, ApparatusMaintenanceType.name
            )
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def update_maintenance_type(
        self,
        type_id: str,
        type_data: ApparatusMaintenanceTypeUpdate,
        organization_id: str,
    ) -> Optional[ApparatusMaintenanceType]:
        """Update maintenance type"""
        maintenance_type = await self.get_maintenance_type(type_id, organization_id)
        if not maintenance_type:
            return None

        if maintenance_type.is_system:
            raise ValueError("Cannot modify system maintenance types")

        if type_data.code and type_data.code != maintenance_type.code:
            result = await self.db.execute(
                select(ApparatusMaintenanceType)
                .where(
                    or_(
                        ApparatusMaintenanceType.organization_id == organization_id,
                        ApparatusMaintenanceType.organization_id.is_(None),
                    )
                )
                .where(ApparatusMaintenanceType.code == type_data.code)
                .where(ApparatusMaintenanceType.id != type_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Maintenance type with code '{type_data.code}' already exists"
                )

        update_data = type_data.model_dump(exclude_unset=True)
        apply_updates(maintenance_type, update_data, skip={"id", "organization_id"})

        await self.db.commit()
        await self.db.refresh(maintenance_type)

        return maintenance_type

    async def delete_maintenance_type(self, type_id: str, organization_id: str) -> bool:
        """Delete maintenance type"""
        maintenance_type = await self.get_maintenance_type(type_id, organization_id)
        if not maintenance_type:
            return False

        if maintenance_type.is_system:
            raise ValueError("Cannot delete system maintenance types")

        result = await self.db.execute(
            select(func.count(ApparatusMaintenance.id))
            .where(ApparatusMaintenance.maintenance_type_id == str(type_id))
            .where(ApparatusMaintenance.organization_id == str(organization_id))
        )
        count = result.scalar() or 0
        if count > 0:
            raise ValueError(
                f"Cannot delete type. {count} maintenance records use this type."
            )

        await self.db.delete(maintenance_type)
        await self.db.commit()

        return True

    # =========================================================================
    # Maintenance Record Methods
    # =========================================================================

    async def create_maintenance_record(
        self,
        maintenance_data: ApparatusMaintenanceCreate,
        organization_id: str,
        created_by: str,
    ) -> ApparatusMaintenance:
        """Create maintenance record (current or historic)"""
        # Verify apparatus
        apparatus = await self.get_apparatus(
            maintenance_data.apparatus_id, organization_id, include_relations=False
        )
        if not apparatus:
            raise ValueError("Invalid apparatus")

        # Verify maintenance type
        maint_type = await self.get_maintenance_type(
            maintenance_data.maintenance_type_id, organization_id
        )
        if not maint_type:
            raise ValueError("Invalid maintenance type")

        # AP2-2: component_id / service_provider_id are integrity-only FKs (the
        # service report resolves provider names org-scoped, so no cross-tenant
        # read), but validate them in-org so a foreign/garbage id can't be stored.
        await assert_in_org(
            self.db,
            ApparatusComponent,
            maintenance_data.component_id,
            organization_id,
            allow_none=True,
            label="component",
        )
        await self._assert_component_on_apparatus(
            maintenance_data.component_id, apparatus.id, organization_id
        )
        await assert_in_org(
            self.db,
            ApparatusServiceProvider,
            maintenance_data.service_provider_id,
            organization_id,
            allow_none=True,
            label="service provider",
        )

        # Validate historic entries
        if maintenance_data.is_historic and not maintenance_data.occurred_date:
            raise ValueError("occurred_date is required for historic entries")

        # `model_dump()` has already converted the nested FileAttachment models
        # to dicts, which is what the JSON column needs.
        dump = maintenance_data.model_dump()

        maintenance = ApparatusMaintenance(
            organization_id=organization_id,
            created_by=created_by,
            **dump,
        )

        # Current work recorded as already done is stamped the way completing
        # it later would be. A historic entry is typed in after the fact, so
        # whoever records it is not taken to be whoever did it (AP2-36).
        if maintenance.is_completed and not maintenance.is_historic:
            maintenance.completed_by = created_by
            if not maintenance.completed_date:
                maintenance.completed_date = await resolve_org_today(
                    self.db, organization_id
                )

        # For historic records that are already completed, don't flag as overdue
        if maintenance.is_historic and maintenance.is_completed:
            maintenance.is_overdue = False
        elif (
            maintenance.due_date
            and not maintenance.is_completed
            and maintenance.due_date < await resolve_org_today(self.db, organization_id)
        ):
            maintenance.is_overdue = True

        self.db.add(maintenance)
        await self.db.commit()
        await self.db.refresh(maintenance)

        return maintenance

    async def get_maintenance_record(
        self, record_id: str, organization_id: str
    ) -> Optional[ApparatusMaintenance]:
        """Get maintenance record by ID"""
        result = await self.db.execute(
            select(ApparatusMaintenance)
            .where(ApparatusMaintenance.id == str(record_id))
            .where(ApparatusMaintenance.organization_id == str(organization_id))
            .options(selectinload(ApparatusMaintenance.maintenance_type))
        )
        record: Optional[ApparatusMaintenance] = result.scalar_one_or_none()
        return record

    async def list_maintenance_records(
        self,
        organization_id: str,
        apparatus_id: Optional[str] = None,
        maintenance_type_id: Optional[str] = None,
        is_completed: Optional[bool] = None,
        is_overdue: Optional[bool] = None,
        is_historic: Optional[bool] = None,
        occurred_after: Optional[date] = None,
        occurred_before: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusMaintenance]:
        """List maintenance records"""
        conditions = [ApparatusMaintenance.organization_id == organization_id]

        if apparatus_id:
            conditions.append(ApparatusMaintenance.apparatus_id == str(apparatus_id))
        if maintenance_type_id:
            conditions.append(
                ApparatusMaintenance.maintenance_type_id == maintenance_type_id
            )
        if is_completed is not None:
            conditions.append(ApparatusMaintenance.is_completed == is_completed)
        if is_overdue is not None:
            conditions.append(ApparatusMaintenance.is_overdue == is_overdue)
        if is_historic is not None:
            conditions.append(ApparatusMaintenance.is_historic == is_historic)
        if occurred_after:
            conditions.append(ApparatusMaintenance.occurred_date >= occurred_after)
        if occurred_before:
            conditions.append(ApparatusMaintenance.occurred_date <= occurred_before)

        query = (
            select(ApparatusMaintenance)
            .where(and_(*conditions))
            .options(selectinload(ApparatusMaintenance.maintenance_type))
            # The id breaks ties between records created in one tick, so an
            # offset page never repeats or skips one.
            .order_by(
                desc(ApparatusMaintenance.created_at), desc(ApparatusMaintenance.id)
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def update_maintenance_record(
        self,
        record_id: str,
        maintenance_data: ApparatusMaintenanceUpdate,
        organization_id: str,
        updated_by: str,
    ) -> Optional[ApparatusMaintenance]:
        """Update maintenance record"""
        maintenance = await self.get_maintenance_record(record_id, organization_id)
        if not maintenance:
            return None
        today = await resolve_org_today(self.db, organization_id)

        # XC-1: maintenance_type is eager-loaded into the maintenance response,
        # so a foreign maintenance_type_id would leak another org's type.
        # create_maintenance_record validates it; update must too.
        if (
            maintenance_data.maintenance_type_id
            and not await self.get_maintenance_type(
                maintenance_data.maintenance_type_id, organization_id
            )
        ):
            raise ValueError("Invalid maintenance type")

        # AP2-2: validate the integrity-only component / service-provider FKs in-org
        # on update too, matching create_maintenance_record.
        await assert_in_org(
            self.db,
            ApparatusComponent,
            maintenance_data.component_id,
            organization_id,
            allow_none=True,
            label="component",
        )
        await self._assert_component_on_apparatus(
            maintenance_data.component_id, maintenance.apparatus_id, organization_id
        )
        await assert_in_org(
            self.db,
            ApparatusServiceProvider,
            maintenance_data.service_provider_id,
            organization_id,
            allow_none=True,
            label="service provider",
        )

        update_data = maintenance_data.model_dump(exclude_unset=True)
        if (
            maintenance.is_historic
            and "occurred_date" in update_data
            and not update_data["occurred_date"]
        ):
            raise ValueError("occurred_date is required for historic entries")
        was_completed = bool(maintenance.is_completed)

        # Handle completion
        if (
            "is_completed" in update_data
            and update_data["is_completed"]
            and not maintenance.is_completed
        ):
            maintenance.completed_by = updated_by
            if not maintenance.completed_date:
                maintenance.completed_date = today
            maintenance.is_overdue = False

        # `maintenance_type_id` and `is_completed` are Optional in the request
        # schema but NOT NULL columns, so an explicit null has to be refused here
        # as a 400; a bare setattr let it reach the commit as an IntegrityError.
        apply_updates(maintenance, update_data)

        # A reopened record was not completed by anyone, whatever the edit
        # form sent back for the date it last showed (AP2-36).
        if was_completed and not maintenance.is_completed:
            maintenance.completed_by = None
            maintenance.completed_date = None

        # Recheck overdue status
        if (
            maintenance.due_date
            and maintenance.due_date < today
            and not maintenance.is_completed
        ):
            maintenance.is_overdue = True
        else:
            maintenance.is_overdue = False

        await self.db.commit()
        await self.db.refresh(maintenance)

        return maintenance

    async def delete_maintenance_record(
        self, record_id: str, organization_id: str
    ) -> bool:
        """Delete a maintenance record; the caller commits, with its audit entry."""
        maintenance = await self.get_maintenance_record(record_id, organization_id)
        if not maintenance:
            return False

        await self.db.delete(maintenance)
        await self.db.flush()

        return True

    async def get_maintenance_due(
        self,
        organization_id: str,
        days_ahead: int = 30,
        include_overdue: bool = True,
        today: Optional[date] = None,
    ) -> List[Dict[str, Any]]:
        """Get maintenance due within specified days.

        ``today`` is the department's date, resolved from the org if omitted.
        """
        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        due_date_threshold = today + timedelta(days=days_ahead)

        conditions = [
            ApparatusMaintenance.organization_id == organization_id,
            ApparatusMaintenance.is_completed.is_(False),
            # Nobody services a unit that has left the fleet, and every other
            # figure beside this one leaves archived units out.
            Apparatus.is_archived.is_(False),
        ]

        if include_overdue:
            conditions.append(
                or_(
                    ApparatusMaintenance.due_date <= due_date_threshold,
                    ApparatusMaintenance.is_overdue.is_(True),
                )
            )
        else:
            conditions.append(ApparatusMaintenance.due_date <= due_date_threshold)
            conditions.append(ApparatusMaintenance.due_date >= today)

        query = (
            select(ApparatusMaintenance)
            .join(Apparatus, ApparatusMaintenance.apparatus_id == Apparatus.id)
            .where(and_(*conditions))
            .options(
                selectinload(ApparatusMaintenance.maintenance_type),
                selectinload(ApparatusMaintenance.apparatus),
            )
            .order_by(ApparatusMaintenance.due_date, ApparatusMaintenance.id)
        )

        result = await self.db.execute(query)
        records = list(result.scalars().all())

        return [
            {
                "id": r.id,
                "apparatus_id": r.apparatus_id,
                "apparatus_unit_number": (
                    r.apparatus.unit_number if r.apparatus else None
                ),
                "maintenance_type_name": (
                    r.maintenance_type.name if r.maintenance_type else None
                ),
                "due_date": r.due_date,
                # By date: the stored flag is set by a daily job, so on the
                # morning after a due date it may not have caught up.
                "is_overdue": (
                    bool(r.is_overdue) if r.due_date is None else r.due_date < today
                ),
            }
            for r in records
        ]

    # =========================================================================
    # Fuel Log Methods
    # =========================================================================

    async def create_fuel_log(
        self,
        fuel_data: ApparatusFuelLogCreate,
        organization_id: str,
        recorded_by: str,
    ) -> ApparatusFuelLog:
        """Create fuel log entry"""
        apparatus = await self.get_apparatus(
            fuel_data.apparatus_id, organization_id, include_relations=False
        )
        if not apparatus:
            raise ValueError("Invalid apparatus")

        # A fill only ever advances the readings. Fills are often entered from
        # receipts after the fact, and one logged late carries a lower reading
        # than the apparatus already shows; taking it would roll the odometer
        # back under every mileage-due check. A wrong reading is corrected on
        # the apparatus itself.
        #
        # Each comparison is made by the UPDATE itself, against the row as it
        # stands when the statement runs, not against the copy loaded above:
        # a correction saved by another request in between would otherwise be
        # overwritten on one meter while the other skipped a real advance.
        now = datetime.now(timezone.utc)
        if fuel_data.mileage_at_fill:
            await self._advance_meter(
                apparatus.id,
                organization_id,
                Apparatus.current_mileage,
                fuel_data.mileage_at_fill,
                {"mileage_updated_at": now},
            )
        if fuel_data.hours_at_fill:
            await self._advance_meter(
                apparatus.id,
                organization_id,
                Apparatus.current_hours,
                fuel_data.hours_at_fill,
                {"hours_updated_at": now},
            )

        # Added only after the meters move. Inserting the log takes a shared
        # lock on the apparatus row through its foreign key; taken first, two
        # fills arriving together each held the lock the other's meter update
        # needed, and InnoDB rolled one back as a deadlock.
        fuel_log = ApparatusFuelLog(
            organization_id=organization_id,
            recorded_by=recorded_by,
            **fuel_data.model_dump(),
        )
        self.db.add(fuel_log)

        await self.db.commit()
        await self.db.refresh(fuel_log)

        return fuel_log

    async def _advance_meter(
        self,
        apparatus_id: str,
        organization_id: str,
        column: Any,
        reading: Any,
        stamps: Dict[str, Any],
    ) -> None:
        await self.db.execute(
            update(Apparatus)
            .where(
                Apparatus.id == apparatus_id,
                Apparatus.organization_id == organization_id,
                or_(column.is_(None), column < reading),
            )
            .values({column.key: reading, **stamps})
            .execution_options(synchronize_session=False)
        )

    async def list_fuel_logs(
        self,
        organization_id: str,
        apparatus_id: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusFuelLog]:
        """List fuel log entries"""
        conditions = [ApparatusFuelLog.organization_id == organization_id]

        if apparatus_id:
            conditions.append(ApparatusFuelLog.apparatus_id == str(apparatus_id))
        if start_date:
            conditions.append(ApparatusFuelLog.fuel_date >= start_date)
        if end_date:
            conditions.append(ApparatusFuelLog.fuel_date <= end_date)

        query = (
            select(ApparatusFuelLog)
            .where(and_(*conditions))
            .order_by(desc(ApparatusFuelLog.fuel_date), desc(ApparatusFuelLog.id))
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    # =========================================================================
    # Operator Methods
    # =========================================================================

    async def _is_current_member(self, user_id: Any, organization_id: str) -> bool:
        found = await self.db.execute(
            select(User.id).where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
                User.is_active,
            )
        )
        return found.scalar_one_or_none() is not None

    async def create_operator(
        self,
        operator_data: ApparatusOperatorCreate,
        organization_id: str,
        created_by: str,
    ) -> ApparatusOperator:
        """Create operator certification"""
        # Validate every client-supplied FK belongs to the caller's org before
        # storing it (XC-1). Without this, a foreign user_id/apparatus_id would
        # be stored on the org-stamped row and the foreign user's PII would be
        # returned by list_operators' eager-loaded `user` relationship.
        await assert_in_org(
            self.db,
            Apparatus,
            operator_data.apparatus_id,
            organization_id,
            label="apparatus",
        )
        await assert_in_org(
            self.db,
            User,
            operator_data.user_id,
            organization_id,
            label="member",
        )
        # Only a current member (active or probationary, not deleted) may be
        # certified to drive. The roster import brings in former members, and
        # the picker hiding them is not a guard. Existing operator rows for
        # members who have since left keep their notes and dates editable.
        if not await self._is_current_member(operator_data.user_id, organization_id):
            raise ValueError("Only current members can be added as operators")
        await assert_in_org(
            self.db,
            EvocLevel,
            getattr(operator_data, "evoc_level_id", None),
            organization_id,
            allow_none=True,
            label="EVOC level",
        )

        # Check if already exists within this organization
        result = await self.db.execute(
            select(ApparatusOperator)
            .where(ApparatusOperator.apparatus_id == operator_data.apparatus_id)
            .where(ApparatusOperator.user_id == operator_data.user_id)
            .where(ApparatusOperator.organization_id == str(organization_id))
        )
        if result.scalar_one_or_none():
            raise ValueError("Operator already assigned to this apparatus")

        operator = ApparatusOperator(
            organization_id=organization_id,
            created_by=created_by,
            **operator_data.model_dump(),
        )

        self.db.add(operator)
        await self.db.commit()

        return await self._reload_operator(operator.id)

    async def _reload_operator(self, operator_id: str) -> ApparatusOperator:
        """Re-read an operator with `evoc_level` loaded.

        ApparatusOperatorResponse projects the evoc_level relationship, and
        `db.refresh()` does not populate relationships — so serializing a
        freshly written operator triggered a lazy load on an async session and
        raised MissingGreenlet, turning every create or update that named an
        EVOC level into a 500. The row was written first, so the failure looked
        like "saving the operator failed" while the operator existed.
        """
        result = await self.db.execute(
            select(ApparatusOperator)
            .where(ApparatusOperator.id == str(operator_id))
            .options(selectinload(ApparatusOperator.evoc_level))
        )
        apparatus_operator: ApparatusOperator = result.scalar_one()
        return apparatus_operator

    async def list_operators(
        self,
        organization_id: str,
        apparatus_id: Optional[str] = None,
        user_id: Optional[str] = None,
        is_active: Optional[bool] = True,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusOperator]:
        """List operators"""
        conditions = [ApparatusOperator.organization_id == organization_id]

        if apparatus_id:
            conditions.append(ApparatusOperator.apparatus_id == str(apparatus_id))
        if user_id:
            conditions.append(ApparatusOperator.user_id == str(user_id))
        if is_active is not None:
            conditions.append(ApparatusOperator.is_active == is_active)

        # Active drivers first, by name; the id makes an offset page stable.
        query = (
            select(ApparatusOperator)
            .outerjoin(User, ApparatusOperator.user_id == User.id)
            .where(and_(*conditions))
            .options(
                selectinload(ApparatusOperator.user),
                selectinload(ApparatusOperator.evoc_level),
            )
            .order_by(
                desc(ApparatusOperator.is_active),
                User.last_name,
                User.first_name,
                ApparatusOperator.id,
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def update_operator(
        self,
        operator_id: str,
        operator_data: ApparatusOperatorUpdate,
        organization_id: str,
    ) -> Optional[ApparatusOperator]:
        """Update operator"""
        result = await self.db.execute(
            select(ApparatusOperator)
            .where(ApparatusOperator.id == str(operator_id))
            .where(ApparatusOperator.organization_id == str(organization_id))
        )
        operator = result.scalar_one_or_none()
        if not operator:
            return None

        # XC-1: evoc_level is eager-loaded into the operator response, so a
        # foreign evoc_level_id would leak another org's EVOC level. create_operator
        # validates it; update must too (user_id/apparatus_id are not updatable).
        await assert_in_org(
            self.db,
            EvocLevel,
            operator_data.evoc_level_id,
            organization_id,
            allow_none=True,
            label="EVOC level",
        )

        update_data = operator_data.model_dump(exclude_unset=True)
        # Turning either back on puts the member on the driver roster, so it
        # is held to the rule for adding one (AP2-14). A record already on can
        # still have its notes and dates corrected.
        if any(
            update_data.get(field) and not getattr(operator, field)
            for field in ("is_active", "is_certified")
        ) and not await self._is_current_member(operator.user_id, organization_id):
            raise ValueError(
                "Only current members can be set active or certified as operators"
            )
        apply_updates(
            operator,
            update_data,
            skip={"id", "organization_id", "apparatus_id", "user_id"},
        )

        await self.db.commit()

        return await self._reload_operator(operator.id)

    async def delete_operator(self, operator_id: str, organization_id: str) -> bool:
        """Delete operator"""
        result = await self.db.execute(
            select(ApparatusOperator)
            .where(ApparatusOperator.id == str(operator_id))
            .where(ApparatusOperator.organization_id == str(organization_id))
        )
        operator = result.scalar_one_or_none()
        if not operator:
            return False

        await self.db.delete(operator)
        await self.db.commit()

        return True

    # =========================================================================
    # Equipment Methods
    # =========================================================================

    async def create_equipment(
        self,
        equipment_data: ApparatusEquipmentCreate,
        organization_id: str,
        assigned_by: str,
    ) -> ApparatusEquipment:
        """Create equipment assignment"""
        # AP-17 (XC-1): apparatus_id is client-supplied and the FK carries
        # ondelete="CASCADE" — an unvalidated foreign id would let this org's
        # equipment row later be deleted out from under it the moment the
        # other org deletes that apparatus, matching create_photo /
        # create_document / create_component's existing pattern for the same
        # apparatus_id field.
        await assert_in_org(
            self.db,
            Apparatus,
            equipment_data.apparatus_id,
            organization_id,
            label="apparatus",
        )
        # XC-1: the optional catalog link is client-supplied too; a foreign
        # inventory item would tie this truck's equipment row to another
        # organization's stock record.
        await assert_in_org(
            self.db,
            InventoryItem,
            equipment_data.inventory_item_id,
            organization_id,
            allow_none=True,
            label="inventory item",
        )
        equipment = ApparatusEquipment(
            organization_id=organization_id,
            assigned_by=assigned_by,
            **equipment_data.model_dump(),
        )

        self.db.add(equipment)
        await self.db.commit()
        await self.db.refresh(equipment)

        return equipment

    async def list_equipment(
        self,
        organization_id: str,
        apparatus_id: Optional[str] = None,
        is_present: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusEquipment]:
        """List equipment"""
        conditions = [ApparatusEquipment.organization_id == organization_id]

        if apparatus_id:
            conditions.append(ApparatusEquipment.apparatus_id == str(apparatus_id))
        if is_present is not None:
            conditions.append(ApparatusEquipment.is_present == is_present)

        query = (
            select(ApparatusEquipment)
            .where(and_(*conditions))
            .order_by(ApparatusEquipment.name, ApparatusEquipment.id)
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def update_equipment(
        self,
        equipment_id: str,
        equipment_data: ApparatusEquipmentUpdate,
        organization_id: str,
    ) -> Optional[ApparatusEquipment]:
        """Update equipment"""
        result = await self.db.execute(
            select(ApparatusEquipment)
            .where(ApparatusEquipment.id == str(equipment_id))
            .where(ApparatusEquipment.organization_id == str(organization_id))
        )
        equipment: Optional[ApparatusEquipment] = result.scalar_one_or_none()
        if not equipment:
            return None

        update_data = equipment_data.model_dump(exclude_unset=True)
        # XC-1: same catalog link as create_equipment; a null unlinks it.
        if "inventory_item_id" in update_data:
            await assert_in_org(
                self.db,
                InventoryItem,
                update_data["inventory_item_id"],
                organization_id,
                allow_none=True,
                label="inventory item",
            )
        apply_updates(
            equipment, update_data, skip={"id", "organization_id", "apparatus_id"}
        )

        await self.db.commit()
        await self.db.refresh(equipment)

        return equipment

    async def delete_equipment(self, equipment_id: str, organization_id: str) -> bool:
        """Delete equipment"""
        result = await self.db.execute(
            select(ApparatusEquipment)
            .where(ApparatusEquipment.id == str(equipment_id))
            .where(ApparatusEquipment.organization_id == str(organization_id))
        )
        equipment = result.scalar_one_or_none()
        if not equipment:
            return False

        await self.db.delete(equipment)
        await self.db.commit()

        return True

    # =========================================================================
    # Photo/Document Methods
    # =========================================================================

    async def create_photo(
        self,
        photo_data: ApparatusPhotoCreate,
        organization_id: str,
        uploaded_by: str,
        document_id: Optional[str] = None,
        *,
        commit: bool = True,
    ) -> ApparatusPhoto:
        """Create photo.

        With ``commit=False`` the row is flushed, not committed or refreshed.
        An upload that stored a file for it commits itself, so that a failure
        before the commit, which must remove the file, is told apart from one
        after it, which must not: the committed row links that file.
        """
        # AP-1 (XC-1): the row is org-stamped from the caller, but apparatus_id
        # is client-supplied — validate it belongs to the caller's org so a
        # photo can't be filed against another org's apparatus.
        await assert_in_org(
            self.db,
            Apparatus,
            photo_data.apparatus_id,
            organization_id,
            label="apparatus",
        )
        # Pitfall #27, as FacilitiesService._clear_primary_photo: the
        # apparatus row is locked to serialize two uploads choosing a primary,
        # and the primary read is itself a locking read. The upload prepares
        # its file (a HEIC conversion can take 25 seconds) before this point,
        # and a plain SELECT would answer from the request's opening snapshot,
        # still finding a primary deleted since and failing the flush with
        # StaleDataError.
        if photo_data.is_primary:
            await self.db.execute(
                select(Apparatus.id)
                .where(Apparatus.id == str(photo_data.apparatus_id))
                .where(Apparatus.organization_id == str(organization_id))
                .with_for_update()
            )
            result = await self.db.execute(
                select(ApparatusPhoto)
                .where(ApparatusPhoto.apparatus_id == photo_data.apparatus_id)
                .where(ApparatusPhoto.organization_id == str(organization_id))
                .where(ApparatusPhoto.is_primary.is_(True))
                .with_for_update()
            )
            for photo in result.scalars().all():
                photo.is_primary = False

        photo = ApparatusPhoto(
            organization_id=organization_id,
            uploaded_by=uploaded_by,
            document_id=document_id,
            **photo_data.model_dump(),
        )

        self.db.add(photo)
        if not commit:
            await self.db.flush()
            return photo
        await self.db.commit()
        await self.db.refresh(photo)

        return photo

    async def list_photos(
        self, organization_id: str, apparatus_id: str
    ) -> List[ApparatusPhoto]:
        """List photos for apparatus"""
        query = (
            select(ApparatusPhoto)
            .where(ApparatusPhoto.apparatus_id == str(apparatus_id))
            .where(ApparatusPhoto.organization_id == str(organization_id))
            .order_by(desc(ApparatusPhoto.is_primary), desc(ApparatusPhoto.uploaded_at))
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def delete_photo(self, photo_id: str, organization_id: str) -> bool:
        """Delete photo"""
        result = await self.db.execute(
            select(ApparatusPhoto)
            .where(ApparatusPhoto.id == str(photo_id))
            .where(ApparatusPhoto.organization_id == str(organization_id))
        )
        photo = result.scalar_one_or_none()
        if not photo:
            return False

        await self.db.delete(photo)
        await self.db.commit()

        return True

    async def create_document(
        self,
        document_data: ApparatusDocumentCreate,
        organization_id: str,
        uploaded_by: str,
        document_id: Optional[str] = None,
        *,
        commit: bool = True,
    ) -> ApparatusDocument:
        """Create document.

        With ``commit=False`` the row is flushed, not committed or refreshed.
        An upload that stored a file for it commits itself, so that a failure
        before the commit, which must remove the file, is told apart from one
        after it, which must not: the committed row links that file.
        """
        # AP-1 (XC-1): validate the client-supplied apparatus_id is in-org
        # before filing a document against it.
        await assert_in_org(
            self.db,
            Apparatus,
            document_data.apparatus_id,
            organization_id,
            label="apparatus",
        )
        document = ApparatusDocument(
            organization_id=organization_id,
            uploaded_by=uploaded_by,
            document_id=document_id,
            **document_data.model_dump(),
        )

        self.db.add(document)
        if not commit:
            await self.db.flush()
            return document
        await self.db.commit()
        await self.db.refresh(document)

        return document

    async def list_documents(
        self, organization_id: str, apparatus_id: str
    ) -> List[ApparatusDocument]:
        """List documents for apparatus"""
        query = (
            select(ApparatusDocument)
            .where(ApparatusDocument.apparatus_id == str(apparatus_id))
            .where(ApparatusDocument.organization_id == str(organization_id))
            .order_by(
                ApparatusDocument.document_type, desc(ApparatusDocument.uploaded_at)
            )
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def delete_document(self, document_id: str, organization_id: str) -> bool:
        """Delete document"""
        result = await self.db.execute(
            select(ApparatusDocument)
            .where(ApparatusDocument.id == str(document_id))
            .where(ApparatusDocument.organization_id == str(organization_id))
        )
        document = result.scalar_one_or_none()
        if not document:
            return False

        await self.db.delete(document)
        await self.db.commit()

        return True

    # =========================================================================
    # Fleet Summary/Dashboard Methods
    # =========================================================================

    async def get_fleet_summary(self, organization_id: str) -> Dict[str, Any]:
        """Get fleet summary for dashboard"""
        # Total counts by status
        status_counts_query = (
            select(
                ApparatusStatus.name,
                ApparatusStatus.code,
                func.count(Apparatus.id).label("count"),
            )
            .join(Apparatus, Apparatus.status_id == ApparatusStatus.id)
            .where(Apparatus.organization_id == str(organization_id))
            .where(Apparatus.is_archived.is_(False))
            .group_by(ApparatusStatus.id)
        )
        status_result = await self.db.execute(status_counts_query)
        # Added up, not assigned: a department's own status may share a code with
        # a system one.
        status_counts: Dict[str, int] = {}
        for _name, code, count in status_result.all():
            status_counts[code] = status_counts.get(code, 0) + count

        # Total counts by type
        type_counts_query = (
            select(ApparatusType.name, func.count(Apparatus.id).label("count"))
            .join(Apparatus, Apparatus.apparatus_type_id == ApparatusType.id)
            .where(Apparatus.organization_id == str(organization_id))
            .where(Apparatus.is_archived.is_(False))
            .group_by(ApparatusType.id)
        )
        type_result = await self.db.execute(type_counts_query)
        type_counts = {row[0]: row[1] for row in type_result.all()}

        # The fleet is what the department still runs. Archived units are counted
        # on their own below, and the list this total heads leaves them out.
        total_query = select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == organization_id,
            Apparatus.is_archived.is_(False),
        )
        total_result = await self.db.execute(total_query)
        total = total_result.scalar()

        # Archived count
        archived_query = select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == organization_id,
            Apparatus.is_archived.is_(True),
        )
        archived_result = await self.db.execute(archived_query)
        archived = archived_result.scalar()

        # Maintenance due soon (30 days)
        today = await resolve_org_today(self.db, organization_id)
        maintenance_due = await self.get_maintenance_due(
            organization_id, days_ahead=30, today=today
        )
        maintenance_overdue = [m for m in maintenance_due if m["is_overdue"]]

        expiration_date = today + timedelta(days=APPARATUS_EXPIRING_SOON_DAYS)

        reg_expiring_query = select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == organization_id,
            Apparatus.is_archived.is_(False),
            Apparatus.registration_expiration <= expiration_date,
            Apparatus.registration_expiration >= today,
        )
        reg_result = await self.db.execute(reg_expiring_query)
        reg_expiring = reg_result.scalar()

        insp_expiring_query = select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == organization_id,
            Apparatus.is_archived.is_(False),
            Apparatus.inspection_expiration <= expiration_date,
            Apparatus.inspection_expiration >= today,
        )
        insp_result = await self.db.execute(insp_expiring_query)
        insp_expiring = insp_result.scalar()

        ins_expiring_query = select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == organization_id,
            Apparatus.is_archived.is_(False),
            Apparatus.insurance_expiration <= expiration_date,
            Apparatus.insurance_expiration >= today,
        )
        ins_result = await self.db.execute(ins_expiring_query)
        ins_expiring = ins_result.scalar()

        return {
            "total_apparatus": total,
            "in_service_count": status_counts.get("in_service", 0),
            # These two are summed by the dashboard's "Out of service" tile,
            # whose link lists UNAVAILABLE_STATUS_CODES via list_apparatus.
            "out_of_service_count": status_counts.get(
                DefaultApparatusStatus.OUT_OF_SERVICE.value, 0
            ),
            "in_maintenance_count": status_counts.get(
                DefaultApparatusStatus.IN_MAINTENANCE.value, 0
            ),
            "reserve_count": status_counts.get("reserve", 0),
            "archived_count": archived,
            "by_type": type_counts,
            "maintenance_due_soon": len(maintenance_due),
            "maintenance_overdue": len(maintenance_overdue),
            "registrations_expiring_soon": reg_expiring,
            "inspections_expiring_soon": insp_expiring,
            "insurance_expiring_soon": ins_expiring,
        }

    # ========================================================================
    # NFPA Compliance
    # ========================================================================

    async def list_nfpa_compliance(
        self,
        organization_id: str,
        apparatus_id: Optional[str] = None,
        compliance_status: Optional[str] = None,
    ) -> List[ApparatusNFPACompliance]:
        """List NFPA compliance records"""
        query = select(ApparatusNFPACompliance).where(
            ApparatusNFPACompliance.organization_id == organization_id
        )
        if apparatus_id:
            query = query.where(
                ApparatusNFPACompliance.apparatus_id == str(apparatus_id)
            )
        if compliance_status:
            query = query.where(
                ApparatusNFPACompliance.compliance_status == compliance_status
            )

        query = query.order_by(ApparatusNFPACompliance.next_due_date.asc())
        result = await self.db.execute(query)
        items = list(result.scalars().all())
        return items

    async def get_nfpa_compliance(
        self, compliance_id: str, organization_id: UUID | str
    ) -> Optional[ApparatusNFPACompliance]:
        """Get a specific NFPA compliance record"""
        result = await self.db.execute(
            select(ApparatusNFPACompliance)
            .where(ApparatusNFPACompliance.id == compliance_id)
            .where(ApparatusNFPACompliance.organization_id == str(organization_id))
        )
        compliance: Optional[ApparatusNFPACompliance] = result.scalar_one_or_none()
        return compliance

    async def create_nfpa_compliance(
        self,
        compliance_data,
        organization_id: UUID | str,
        checked_by: UUID | str | None = None,
    ) -> ApparatusNFPACompliance:
        """Create an NFPA compliance record"""
        # Verify apparatus exists and belongs to org
        apparatus = await self.get_apparatus(
            apparatus_id=compliance_data.apparatus_id,
            organization_id=organization_id,
        )
        if not apparatus:
            raise ValueError("Apparatus not found")

        record = ApparatusNFPACompliance(
            organization_id=organization_id,
            last_checked_by=checked_by,
            **compliance_data.model_dump(),
        )
        self.db.add(record)
        await self.db.commit()
        await self.db.refresh(record)
        return record

    async def update_nfpa_compliance(
        self,
        compliance_id: str,
        compliance_data,
        organization_id: UUID | str,
        checked_by: UUID | str | None = None,
    ) -> Optional[ApparatusNFPACompliance]:
        """Update an NFPA compliance record"""
        record = await self.get_nfpa_compliance(compliance_id, organization_id)
        if not record:
            return None

        # An explicit null clears a field; a null against a required one (the
        # standard, section or description) is a ValueError, so a 400, rather
        # than an integrity error at flush (CLAUDE.md pitfall 1).
        apply_updates(
            record,
            compliance_data.model_dump(exclude_unset=True),
            skip={"organization_id", "id", "apparatus_id"},
        )

        if checked_by:
            record.last_checked_by = str(checked_by)

        await self.db.commit()
        await self.db.refresh(record)
        return record

    async def delete_nfpa_compliance(
        self, compliance_id: str, organization_id: UUID | str
    ) -> bool:
        """Delete an NFPA compliance record"""
        record = await self.get_nfpa_compliance(compliance_id, organization_id)
        if not record:
            return False

        await self.db.delete(record)
        await self.db.commit()
        return True

    async def get_nfpa_summary(
        self, apparatus_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """NFPA standing for one apparatus, decided here rather than on screen.

        Two sources, because departments record NFPA work two ways:

        * **Required maintenance** — every active maintenance type marked
          ``is_nfpa_required`` that applies to this apparatus's type (the
          seeded pump, hose and ground-ladder tests and any the department
          adds), graded from this apparatus's maintenance records.
        * **Compliance items** — the per-standard records kept on the NFPA
          Compliance list, each with its own next due date.

        Dates are the department's, not UTC's. "Due soon" is within
        ``NFPA_DUE_SOON_DAYS``.
        """
        apparatus = await self.get_apparatus(
            apparatus_id, organization_id, include_relations=False
        )
        if apparatus is None:
            return None
        today = await resolve_org_today(self.db, str(organization_id))

        types = [
            t
            for t in await self.list_maintenance_types(str(organization_id))
            if t.is_nfpa_required
            and (
                not t.applies_to_types
                or str(apparatus.apparatus_type_id)
                in {str(x) for x in t.applies_to_types}
            )
        ]
        records: List[ApparatusMaintenance] = []
        if types:
            records = list(
                (
                    await self.db.execute(
                        select(ApparatusMaintenance).where(
                            ApparatusMaintenance.organization_id
                            == str(organization_id),
                            ApparatusMaintenance.apparatus_id == str(apparatus.id),
                            ApparatusMaintenance.maintenance_type_id.in_(
                                [str(t.id) for t in types]
                            ),
                        )
                    )
                )
                .scalars()
                .all()
            )

        required = []
        for mtype in types:
            mine = [r for r in records if str(r.maintenance_type_id) == str(mtype.id)]
            done = [
                r
                for r in mine
                if r.is_completed and (r.completed_date or r.occurred_date)
            ]
            last = max(
                done,
                key=lambda r: r.completed_date or r.occurred_date or date.min,
                default=None,
            )
            last_date = (last.completed_date or last.occurred_date) if last else None
            next_due = _nfpa_next_due(mtype, last, last_date, mine)
            required.append(
                {
                    "maintenance_type_id": str(mtype.id),
                    "name": mtype.name,
                    "nfpa_reference": mtype.nfpa_reference,
                    "last_completed_date": last_date,
                    "last_record_id": str(last.id) if last else None,
                    "next_due_date": next_due,
                    "status": _nfpa_status(last_date, next_due, today),
                }
            )

        items = []
        for record in await self.list_nfpa_compliance(
            organization_id, apparatus_id=apparatus.id
        ):
            status = record.compliance_status or "pending"
            if (
                status != "exempt"
                and record.next_due_date is not None
                and record.next_due_date < today
            ):
                status = "overdue"
            elif (
                status not in ("exempt", "non_compliant")
                and record.next_due_date is not None
                and record.next_due_date <= today + timedelta(days=NFPA_DUE_SOON_DAYS)
            ):
                status = "due_soon"
            items.append({"record": record, "status": status})

        statuses = [r["status"] for r in required] + [i["status"] for i in items]
        return {
            "apparatus_id": str(apparatus.id),
            "as_of": today,
            "required_maintenance": required,
            "compliance_items": items,
            "overdue_count": sum(
                1 for s in statuses if s in ("overdue", "non_compliant")
            ),
            "due_soon_count": sum(1 for s in statuses if s == "due_soon"),
            "never_performed_count": sum(1 for s in statuses if s == "never_performed"),
        }

    # ========================================================================
    # Service Providers
    # ========================================================================

    async def list_service_providers(
        self,
        organization_id: UUID | str,
        is_active: Optional[bool] = None,
        specialty: Optional[str] = None,
        is_preferred: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusServiceProvider]:
        """List service providers"""
        query = select(ApparatusServiceProvider).where(
            ApparatusServiceProvider.organization_id == organization_id
        )
        if is_active is not None:
            query = query.where(ApparatusServiceProvider.is_active == is_active)
        if is_preferred is not None:
            query = query.where(ApparatusServiceProvider.is_preferred == is_preferred)
        if specialty:
            query = query.where(
                json_array_contains(ApparatusServiceProvider.specialties, specialty)
            )

        query = (
            query.order_by(
                ApparatusServiceProvider.is_preferred.desc(),
                ApparatusServiceProvider.name,
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        items = list(result.scalars().all())
        return items

    async def get_service_provider(
        self, provider_id: str, organization_id: UUID | str
    ) -> Optional[ApparatusServiceProvider]:
        """Get a specific service provider"""
        result = await self.db.execute(
            select(ApparatusServiceProvider)
            .where(ApparatusServiceProvider.id == str(provider_id))
            .where(ApparatusServiceProvider.organization_id == str(organization_id))
        )
        provider: Optional[ApparatusServiceProvider] = result.scalar_one_or_none()
        return provider

    async def create_service_provider(
        self,
        provider_data,
        organization_id: UUID | str,
        created_by: UUID | str | None = None,
    ) -> ApparatusServiceProvider:
        """Create a service provider"""
        provider = ApparatusServiceProvider(
            organization_id=organization_id,
            created_by=created_by,
            **provider_data.model_dump(),
        )
        self.db.add(provider)
        await self.db.commit()
        await self.db.refresh(provider)
        return provider

    async def update_service_provider(
        self,
        provider_id: str,
        provider_data,
        organization_id: UUID | str,
    ) -> Optional[ApparatusServiceProvider]:
        """Update a service provider"""
        provider = await self.get_service_provider(provider_id, organization_id)
        if not provider:
            return None

        update_data = provider_data.model_dump(exclude_unset=True)
        apply_updates(provider, update_data, skip={"id", "organization_id"})

        await self.db.commit()
        await self.db.refresh(provider)
        return provider

    async def archive_service_provider(
        self, provider_id: str, organization_id: UUID | str, archived_by: str
    ) -> Optional[ApparatusServiceProvider]:
        """Archive a service provider (soft-delete for compliance).

        Providers are never hard-deleted so their records remain available
        for historical compliance checks and audit trails.
        """
        provider = await self.get_service_provider(provider_id, organization_id)
        if not provider:
            return None

        provider.is_active = False
        provider.archived_at = datetime.now(timezone.utc)
        provider.archived_by = archived_by
        await self.db.commit()
        await self.db.refresh(provider)
        return provider

    async def restore_service_provider(
        self, provider_id: str, organization_id: UUID | str
    ) -> Optional[ApparatusServiceProvider]:
        """Restore an archived service provider back to active status."""
        provider = await self.get_service_provider(provider_id, organization_id)
        if not provider:
            return None

        provider.is_active = True
        provider.archived_at = None
        provider.archived_by = None
        await self.db.commit()
        await self.db.refresh(provider)
        return provider

    # ========================================================================
    # Components
    # ========================================================================

    async def list_components(
        self,
        organization_id: UUID | str,
        apparatus_id: Optional[str] = None,
        component_type: Optional[str] = None,
        is_active: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusComponent]:
        """List apparatus components"""
        query = select(ApparatusComponent).where(
            ApparatusComponent.organization_id == organization_id
        )
        if apparatus_id:
            query = query.where(ApparatusComponent.apparatus_id == str(apparatus_id))
        if component_type:
            query = query.where(ApparatusComponent.component_type == component_type)
        if is_active is not None:
            query = query.where(ApparatusComponent.is_active == is_active)

        query = (
            query.order_by(
                ApparatusComponent.sort_order,
                ApparatusComponent.name,
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        items = list(result.scalars().all())
        return items

    async def _assert_component_on_apparatus(
        self,
        component_id: Optional[str],
        apparatus_id: str,
        organization_id: UUID | str,
    ) -> None:
        """Refuse a component that belongs to a different apparatus (AP2-34).

        The service report reads notes and maintenance by apparatus, so a row
        naming another vehicle's component is filed where nobody looks for it.
        """
        if not component_id:
            return
        component = await self.get_component(component_id, organization_id)
        if component is None:
            raise ValueError("Invalid component")
        if str(component.apparatus_id) != str(apparatus_id):
            raise ValueError("That component is not on this apparatus.")

    async def get_component(
        self, component_id: str, organization_id: UUID | str
    ) -> Optional[ApparatusComponent]:
        """Get a specific component"""
        result = await self.db.execute(
            select(ApparatusComponent)
            .where(ApparatusComponent.id == str(component_id))
            .where(ApparatusComponent.organization_id == str(organization_id))
        )
        apparatus_component: Optional[ApparatusComponent] = result.scalar_one_or_none()
        return apparatus_component

    async def create_component(
        self,
        component_data,
        organization_id: UUID | str,
        created_by: UUID | str | None = None,
    ) -> ApparatusComponent:
        """Create a component"""
        apparatus = await self.get_apparatus(
            apparatus_id=component_data.apparatus_id,
            organization_id=organization_id,
        )
        if not apparatus:
            raise ValueError("Apparatus not found")

        component = ApparatusComponent(
            organization_id=organization_id,
            created_by=created_by,
            **component_data.model_dump(),
        )
        self.db.add(component)
        await self.db.commit()
        await self.db.refresh(component)
        return component

    async def update_component(
        self,
        component_id: str,
        component_data,
        organization_id: UUID | str,
    ) -> Optional[ApparatusComponent]:
        """Update a component"""
        component = await self.get_component(component_id, organization_id)
        if not component:
            return None

        update_data = component_data.model_dump(exclude_unset=True)
        apply_updates(component, update_data, skip={"id", "organization_id"})

        await self.db.commit()
        await self.db.refresh(component)
        return component

    async def delete_component(
        self,
        component_id: str,
        organization_id: UUID | str,
        archived_by: UUID | str | None = None,
    ) -> bool:
        """Soft-delete (archive) a component"""
        component = await self.get_component(component_id, organization_id)
        if not component:
            return False

        component.is_active = False
        component.archived_at = datetime.now(tz=timezone.utc)
        component.archived_by = str(archived_by) if archived_by is not None else None
        await self.db.commit()
        return True

    async def restore_component(
        self, component_id: str, organization_id: UUID | str
    ) -> Optional[ApparatusComponent]:
        """Restore an archived component back to active status.

        The only way back once the component update stopped taking
        ``is_active`` (AP2-48), and gated like archiving it.
        """
        component = await self.get_component(component_id, organization_id)
        if not component:
            return None

        component.is_active = True
        component.archived_at = None
        component.archived_by = None
        await self.db.commit()
        await self.db.refresh(component)
        return component

    # ========================================================================
    # Component Notes
    # ========================================================================

    async def list_component_notes(
        self,
        organization_id: UUID | str,
        apparatus_id: Optional[str] = None,
        component_id: Optional[str] = None,
        note_status: Optional[str] = None,
        severity: Optional[str] = None,
        note_type: Optional[str] = None,
        service_provider_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[ApparatusComponentNote]:
        """List component notes with filtering"""
        query = select(ApparatusComponentNote).where(
            ApparatusComponentNote.organization_id == organization_id
        )
        if apparatus_id:
            query = query.where(
                ApparatusComponentNote.apparatus_id == str(apparatus_id)
            )
        if component_id:
            query = query.where(
                ApparatusComponentNote.component_id == str(component_id)
            )
        if note_status:
            query = query.where(ApparatusComponentNote.status == note_status)
        if severity:
            query = query.where(ApparatusComponentNote.severity == severity)
        if note_type:
            query = query.where(ApparatusComponentNote.note_type == note_type)
        if service_provider_id:
            query = query.where(
                ApparatusComponentNote.service_provider_id == service_provider_id
            )

        query = (
            query.order_by(
                ApparatusComponentNote.created_at.desc(),
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        items = list(result.scalars().all())
        return items

    async def get_component_note(
        self, note_id: str, organization_id: UUID | str
    ) -> Optional[ApparatusComponentNote]:
        """Get a specific component note"""
        result = await self.db.execute(
            select(ApparatusComponentNote)
            .where(ApparatusComponentNote.id == str(note_id))
            .where(ApparatusComponentNote.organization_id == str(organization_id))
        )
        note: Optional[ApparatusComponentNote] = result.scalar_one_or_none()
        return note

    async def create_component_note(
        self,
        note_data,
        organization_id: UUID | str,
        created_by: UUID | str | None = None,
        reported_by: UUID | str | None = None,
    ) -> ApparatusComponentNote:
        """Create a component note"""
        component = await self.get_component(note_data.component_id, organization_id)
        if not component:
            raise ValueError("Component not found")
        if str(component.apparatus_id) != str(note_data.apparatus_id):
            raise ValueError("That component is not on this apparatus.")

        # AP2-2: service_provider_id is an integrity-only FK; validate it in-org so
        # a note can't record a foreign/garbage service provider.
        await assert_in_org(
            self.db,
            ApparatusServiceProvider,
            note_data.service_provider_id,
            organization_id,
            allow_none=True,
            label="service provider",
        )

        # As in `create_maintenance_record`: `model_dump()` has already turned
        # the nested NoteAttachment models into the dicts the JSON column needs.
        dump = note_data.model_dump()

        note = ApparatusComponentNote(
            organization_id=organization_id,
            created_by=created_by,
            reported_by=reported_by or created_by,
            **dump,
        )
        self.db.add(note)
        await self.db.commit()
        await self.db.refresh(note)
        return note

    async def update_component_note(
        self,
        note_id: str,
        note_data,
        organization_id: UUID | str,
        resolved_by: UUID | str | None = None,
    ) -> Optional[ApparatusComponentNote]:
        """Update a component note"""
        note = await self.get_component_note(note_id, organization_id)
        if not note:
            return None

        # AP2-2: validate the integrity-only service_provider_id in-org on update
        # too. (ApparatusComponentNoteUpdate omits component_id, so the note can't
        # be re-pointed to a foreign component via update.)
        await assert_in_org(
            self.db,
            ApparatusServiceProvider,
            getattr(note_data, "service_provider_id", None),
            organization_id,
            allow_none=True,
            label="service provider",
        )

        update_data = note_data.model_dump(exclude_unset=True)

        # Track resolution
        if update_data.get("status") == "resolved" and note.status != "resolved":
            note.resolved_by = str(resolved_by) if resolved_by is not None else None
            note.resolved_at = datetime.now(timezone.utc)
        elif (
            "status" in update_data
            and update_data["status"] != "resolved"
            and note.status == "resolved"
        ):
            # Reopened: nobody has resolved it any more (AP2-36).
            note.resolved_by = None
            note.resolved_at = None

        apply_updates(note, update_data, skip={"id", "organization_id"})

        await self.db.commit()
        await self.db.refresh(note)
        return note

    async def delete_component_note(
        self, note_id: str, organization_id: UUID | str
    ) -> bool:
        """Delete a component note; the caller commits, with its audit entry."""
        note = await self.get_component_note(note_id, organization_id)
        if not note:
            return False

        await self.db.delete(note)
        await self.db.flush()
        return True

    # ========================================================================
    # Service Report Generation
    # ========================================================================

    async def generate_service_report(
        self,
        apparatus_id: str,
        organization_id: UUID | str,
        component_ids: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """
        Generate a compiled service report for an apparatus, optionally
        scoped to specific components. Includes all relevant data a
        service technician would need.
        """
        # Get the apparatus
        apparatus = await self.get_apparatus(apparatus_id, organization_id)
        if not apparatus:
            raise ValueError("Apparatus not found")

        # Get components (all or filtered)
        components_query = select(ApparatusComponent).where(
            ApparatusComponent.organization_id == organization_id,
            ApparatusComponent.apparatus_id == apparatus_id,
            ApparatusComponent.is_active.is_(True),
        )
        if component_ids:
            components_query = components_query.where(
                ApparatusComponent.id.in_(component_ids)
            )
        components_query = components_query.order_by(ApparatusComponent.sort_order)
        components_result = await self.db.execute(components_query)
        components = components_result.scalars().all()

        # None is "every component". An empty list is not: every id asked for
        # was retired, and the report is about those and nothing else.
        resolved_component_ids = [c.id for c in components] if component_ids else None

        # Get open issues for these components
        notes_query = select(ApparatusComponentNote).where(
            ApparatusComponentNote.organization_id == organization_id,
            ApparatusComponentNote.apparatus_id == apparatus_id,
            ApparatusComponentNote.status.in_(["open", "in_progress"]),
        )
        if resolved_component_ids is not None:
            notes_query = notes_query.where(
                ApparatusComponentNote.component_id.in_(resolved_component_ids)
            )
        notes_query = notes_query.order_by(
            ApparatusComponentNote.severity.desc(),
            ApparatusComponentNote.created_at.desc(),
        )
        notes_result = await self.db.execute(notes_query)
        open_issues = notes_result.scalars().all()

        # Get recent maintenance (last 12 months)
        cutoff = await resolve_org_today(self.db, organization_id) - timedelta(days=365)
        maint_query = (
            select(ApparatusMaintenance)
            .where(
                ApparatusMaintenance.organization_id == organization_id,
                ApparatusMaintenance.apparatus_id == apparatus_id,
            )
            .options(selectinload(ApparatusMaintenance.maintenance_type))
        )
        if resolved_component_ids is not None:
            maint_query = maint_query.where(
                or_(
                    ApparatusMaintenance.component_id.in_(resolved_component_ids),
                    ApparatusMaintenance.component_id.is_(None),
                )
            )
        # When the work was done, not when it was typed in: a paper record
        # entered today is not recent, and a job opened long ago and finished
        # last week is.
        done_on = func.coalesce(
            ApparatusMaintenance.completed_date,
            ApparatusMaintenance.occurred_date,
            func.date(ApparatusMaintenance.created_at),
        )
        maint_query = maint_query.where(
            or_(done_on >= cutoff, ApparatusMaintenance.is_completed.is_(False))
        ).order_by(done_on.desc(), ApparatusMaintenance.id)
        maint_result = await self.db.execute(maint_query)
        recent_maintenance = maint_result.scalars().all()

        # Collect unique service provider IDs from maintenance + notes
        provider_ids = set()
        for m in recent_maintenance:
            if m.service_provider_id:
                provider_ids.add(m.service_provider_id)
        for n in open_issues:
            if n.service_provider_id:
                provider_ids.add(n.service_provider_id)

        providers: Sequence[ApparatusServiceProvider] = []
        if provider_ids:
            providers_result = await self.db.execute(
                select(ApparatusServiceProvider).where(
                    ApparatusServiceProvider.id.in_(provider_ids),
                    ApparatusServiceProvider.organization_id == organization_id,
                )
            )
            providers = providers_result.scalars().all()

        return {
            "apparatus": apparatus,
            "components": components,
            "open_issues": open_issues,
            "recent_maintenance": recent_maintenance,
            "service_providers": providers,
            "generated_at": datetime.now(tz=timezone.utc),
        }
