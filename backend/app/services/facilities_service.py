"""
Facilities Service

Business logic for facility/building management.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from loguru import logger
from sqlalchemy import and_, desc, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.models.facilities import (
    Facility,
    FacilityAccessKey,
    FacilityCapitalProject,
    FacilityComplianceChecklist,
    FacilityComplianceItem,
    FacilityDocument,
    FacilityEmergencyContact,
    FacilityInspection,
    FacilityInsurancePolicy,
    FacilityMaintenance,
    FacilityMaintenanceType,
    FacilityOccupant,
    FacilityPhoto,
    FacilityRoom,
    FacilityShutoffLocation,
    FacilityStatus,
    FacilitySystem,
    FacilityType,
    FacilityUtilityAccount,
    FacilityUtilityReading,
)
from app.models.location import Location
from app.models.user import User
from app.schemas.facilities import (
    FacilityAccessKeyCreate,
    FacilityAccessKeyUpdate,
    FacilityCapitalProjectCreate,
    FacilityCapitalProjectUpdate,
    FacilityComplianceChecklistCreate,
    FacilityComplianceChecklistUpdate,
    FacilityComplianceItemCreate,
    FacilityComplianceItemUpdate,
    FacilityCreate,
    FacilityDocumentCreate,
    FacilityDocumentUpdate,
    FacilityEmergencyContactCreate,
    FacilityEmergencyContactUpdate,
    FacilityInspectionCreate,
    FacilityInspectionUpdate,
    FacilityInsurancePolicyCreate,
    FacilityInsurancePolicyUpdate,
    FacilityMaintenanceCreate,
    FacilityMaintenanceTypeCreate,
    FacilityMaintenanceTypeUpdate,
    FacilityMaintenanceUpdate,
    FacilityOccupantCreate,
    FacilityOccupantUpdate,
    FacilityPhotoCreate,
    FacilityPhotoUpdate,
    FacilityRoomCreate,
    FacilityRoomUpdate,
    FacilityShutoffLocationCreate,
    FacilityShutoffLocationUpdate,
    FacilityStatusCreate,
    FacilityStatusUpdate,
    FacilitySystemCreate,
    FacilitySystemUpdate,
    FacilityTypeCreate,
    FacilityTypeUpdate,
    FacilityUpdate,
    FacilityUtilityAccountCreate,
    FacilityUtilityAccountUpdate,
    FacilityUtilityReadingCreate,
    FacilityUtilityReadingUpdate,
)
from app.services.location_service import (
    LocationInUseError,
    LocationService,
    save_system_named_location,
)
from app.services.module_documents import rename_record_folder
from app.utils.model_updates import apply_updates
from app.utils.org_locks import FIRST_USE_DEFAULTS, lock_organization_scope
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import resolve_org_today
from app.utils.sql_ordering import nulls_last_asc
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

# The dashboard's "Maintenance due" window. The maintenance list's ``due``
# filter sends the same number as ``due_within_days``
# (MAINTENANCE_DUE_WINDOW_DAYS in frontend/src/modules/facilities/constants.ts).
FACILITY_MAINTENANCE_DUE_DAYS = 30

# The dashboard's "Inspections due" window, and the list it opens
# (``dueWithin=30``).
FACILITY_INSPECTION_DUE_DAYS = 30

# The dashboard's "Compliance deadlines" window. The list it opens asks for the
# same number (COMPLIANCE_DUE_WINDOW_DAYS in FacilitiesDashboard.tsx).
FACILITY_COMPLIANCE_DUE_DAYS = 30

# The date pairs that must run forwards, by model: (earlier, later, message).
# Equal dates are allowed (owner decision 2026-12-16, FAC2-26).
_DATE_ORDER: dict[type, tuple[tuple[str, str, str], ...]] = {
    FacilityMaintenance: (
        (
            "scheduled_date",
            "due_date",
            "The due date can't be before the scheduled date",
        ),
        (
            "completed_date",
            "next_due_date",
            "The next due date can't be before the completed date",
        ),
    ),
    FacilitySystem: (
        (
            "install_date",
            "warranty_expiration",
            "The warranty can't expire before the install date",
        ),
        (
            "last_tested_date",
            "next_test_due",
            "The next test can't be due before the last test",
        ),
    ),
    FacilityInspection: (
        (
            "inspection_date",
            "next_inspection_date",
            "The next inspection can't be before this inspection",
        ),
        (
            "inspection_date",
            "corrective_action_deadline",
            "The corrective action deadline can't be before the inspection",
        ),
    ),
    FacilityUtilityReading: (
        (
            "period_start",
            "period_end",
            "The billing period can't end before it starts",
        ),
    ),
    FacilityAccessKey: (
        (
            "issued_date",
            "returned_date",
            "The return date can't be before the issue date",
        ),
    ),
    FacilityCapitalProject: (
        (
            "start_date",
            "estimated_completion",
            "The estimated completion can't be before the start date",
        ),
        (
            "start_date",
            "actual_completion",
            "The actual completion can't be before the start date",
        ),
    ),
    FacilityInsurancePolicy: (
        (
            "effective_date",
            "expiration_date",
            "The policy can't expire before it takes effect",
        ),
    ),
    FacilityOccupant: (
        (
            "effective_date",
            "end_date",
            "The end date can't be before the start date",
        ),
    ),
    FacilityDocument: (
        (
            "document_date",
            "expiration_date",
            "The document can't expire before its own date",
        ),
    ),
}


def _check_date_order(record: Any, sent: Optional[Iterable[str]] = None) -> None:
    """Refuse a record whose dates run backwards.

    ``sent`` names the fields an update carried; a pair neither side of which
    was sent is left alone, so an edit elsewhere on the record is not refused
    for dates it did not touch.
    """
    for earlier, later, message in _DATE_ORDER.get(type(record), ()):
        if sent is not None and earlier not in sent and later not in sent:
            continue
        start, end = getattr(record, earlier), getattr(record, later)
        if start and end and end < start:
            raise ValueError(message)


# What a room's linked Location copies from its facility
# (``_sync_room_location``).
_FACILITY_FIELDS_ON_LOCATIONS = ("name", "address_line1", "city", "state", "zip_code")

# How many levels of room nesting are allowed (a top-level room is level 1).
# Rooms within rooms are for real spatial containment — a storage cage inside
# the volunteer office inside the apparatus bay — not an org chart, and the
# room list becomes unreadable past a handful of levels. The cap also bounds
# every ancestor/descendant walk below.
MAX_ROOM_NESTING_DEPTH = 5


class FacilitiesService:
    """Service for facility management

    The ``delete_*`` methods flush and leave the commit to the caller, which
    writes the audit entry first: the row is gone for good, so a delete must
    not be saved without the record of who made it.
    """

    # System-level defaults seeded for all organizations.
    _SYSTEM_TYPES = [
        (
            "Fire Station",
            "Active fire station housing apparatus and personnel",
            "station",
        ),
        ("EMS Station", "Emergency medical services station", "station"),
        ("Training Center", "Dedicated training facility or academy", "training"),
        (
            "Administrative Office",
            "Administrative and headquarters building",
            "administration",
        ),
        ("Meeting Hall", "Meeting hall or social hall", "meeting_hall"),
        ("Storage Building", "Equipment or supply storage facility", "storage"),
        ("Maintenance Shop", "Vehicle and equipment maintenance facility", "storage"),
        (
            "Communications Center",
            "Dispatch or communications center",
            "administration",
        ),
        (
            "Community Center",
            "Community outreach or public education facility",
            "community",
        ),
        ("Other", "Other facility type", "other"),
    ]
    _SYSTEM_STATUSES = [
        ("Operational", "Facility is fully operational and in use", "#22C55E", True),
        (
            "Under Renovation",
            "Facility is undergoing renovation or major repairs",
            "#F59E0B",
            False,
        ),
        ("Under Construction", "New facility under construction", "#3B82F6", False),
        (
            "Temporarily Closed",
            "Facility is temporarily closed or out of service",
            "#EF4444",
            False,
        ),
        (
            "Decommissioned",
            "Facility has been decommissioned and is no longer in use",
            "#6B7280",
            False,
        ),
        ("Other", "Other status", "#9CA3AF", True),
    ]

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _apply_updates(self, instance, update_schema) -> None:
        update_data = update_schema.model_dump(exclude_unset=True)
        apply_updates(instance, update_data)
        _check_date_order(instance, update_data)
        await self.db.commit()
        await self.db.refresh(instance)

    async def _assert_facility_in_org(
        self, facility_id: Optional[str], organization_id: str
    ) -> None:
        """Validate a client-supplied facility_id belongs to the caller's org.

        FAC2-1: the sub-entity create paths validate their parent facility via
        get_facility, but the update paths reassign facility_id through
        _apply_updates' blind setattr with no check — letting a row be
        re-parented onto another org's facility (and update_room even silently
        drops its linked-Location sync when the new parent resolves to None).
        Mirror the create validation on update. Only checked when the field is
        actually supplied; None means the parent is left unchanged.
        """
        if facility_id and not await self.get_facility(
            facility_id, organization_id, include_relations=False
        ):
            raise ValueError("Invalid facility")

    @staticmethod
    def _refuse_retired(
        lookup: FacilityType | FacilityStatus | FacilityMaintenanceType, label: str
    ) -> None:
        """Refuse a type or status nobody may newly choose (FAC2-27).

        Called on create, and on update only when the id changes, so a record
        that already holds a retired one stays editable.
        """
        if not lookup.is_active:
            raise ValueError(
                f'The {label} "{lookup.name}" is no longer in use; choose another'
            )

    async def _assert_system_on_facility(
        self, system_id: Optional[str], facility_id: str, organization_id: str
    ) -> None:
        """Refuse a system that belongs to another facility than the record's.

        ``assert_in_org`` proves the system is the department's; this proves
        it is this facility's, so a work order for one station cannot be
        filed against another station's equipment (FAC2-9). Call it after
        ``assert_in_org``.
        """
        if not system_id:
            return
        system_facility = await self.db.scalar(
            select(FacilitySystem.facility_id).where(
                FacilitySystem.id == str(system_id),
                FacilitySystem.organization_id == str(organization_id),
            )
        )
        if system_facility is not None and str(system_facility) != str(facility_id):
            raise ValueError("That system belongs to a different facility")

    async def _resolve_facility_move(
        self,
        update_data: Dict[str, Any],
        current_facility_id: str,
        organization_id: str,
    ) -> bool:
        """Check the facility an update moves a record to; True if it moves.

        The edit forms resend the facility on every save, so the id the
        record already has is not a move and is not checked again.
        """
        if "facility_id" not in update_data:
            return False
        target = update_data["facility_id"]
        if target and str(target) == str(current_facility_id):
            return False
        if not target or not await self.get_facility(
            target, organization_id, include_relations=False
        ):
            raise ValueError("Invalid facility")
        return True

    async def _ensure_system_defaults(self, organization_id: str) -> None:
        """Create system-level facility types and statuses if missing.

        The Alembic seed migration (20260214_2000 / 20260306_0200) inserts
        these records, but if migrations were partially applied or the
        database was recreated without re-running seeds, the module would
        be unusable.  This method acts as a safety net.

        The unique key on (organization_id, name) does not cover these rows,
        because their organization is NULL, so two facilities created at once
        would each add a full set. The department's lock and the locking
        counts below stop the second one (pitfall #27).
        """
        from app.core.utils import generate_uuid

        await lock_organization_scope(self.db, organization_id, FIRST_USE_DEFAULTS)

        # Check for any system types
        result = await self.db.execute(
            select(func.count(FacilityType.id))
            .where(
                FacilityType.organization_id.is_(None),
                FacilityType.is_system.is_(True),
            )
            .with_for_update()
        )
        if not result.scalar():
            logger.warning("No system facility types found — inserting defaults")
            for name, descr, cat in self._SYSTEM_TYPES:
                self.db.add(
                    FacilityType(
                        id=generate_uuid(),
                        organization_id=None,
                        name=name,
                        description=descr,
                        category=cat,
                        is_system=True,
                        is_active=True,
                    )
                )
            await self.db.flush()

        # Check for any system statuses
        result = await self.db.execute(
            select(func.count(FacilityStatus.id))
            .where(
                FacilityStatus.organization_id.is_(None),
                FacilityStatus.is_system.is_(True),
            )
            .with_for_update()
        )
        if not result.scalar():
            logger.warning("No system facility statuses found — inserting defaults")
            for name, descr, color, is_op in self._SYSTEM_STATUSES:
                self.db.add(
                    FacilityStatus(
                        id=generate_uuid(),
                        organization_id=None,
                        name=name,
                        description=descr,
                        color=color,
                        is_operational=is_op,
                        is_system=True,
                        is_active=True,
                    )
                )
            await self.db.flush()

    async def _find_default_lookup(
        self,
        model_class,
        preferred_name: str,
        organization_id: str,
        lock: bool = False,
    ):
        """Find a default lookup record by preferred name, falling back to any active record.

        ``lock`` reads the latest committed rows, for a look after
        ``_ensure_system_defaults`` waited for another request to add them.
        """
        active = select(model_class).where(
            or_(
                model_class.organization_id == organization_id,
                model_class.organization_id.is_(None),
            ),
            model_class.is_active.is_(True),
        )
        if lock:
            active = active.with_for_update()
        result = await self.db.execute(active.where(model_class.name == preferred_name))
        default = result.scalar_one_or_none()
        if not default:
            result = await self.db.execute(active.limit(1))
            default = result.scalar_one_or_none()
        return default

    async def _find_default_type(self, organization_id: str, lock: bool = False):
        """Find the default facility type (Fire Station or any active type)."""
        return await self._find_default_lookup(
            FacilityType, "Fire Station", organization_id, lock
        )

    async def _find_default_status(self, organization_id: str, lock: bool = False):
        """Find the default facility status (Operational or any active status)."""
        return await self._find_default_lookup(
            FacilityStatus, "Operational", organization_id, lock
        )

    # =========================================================================
    # Facility Type Methods
    # =========================================================================

    async def list_facility_types(
        self,
        organization_id: str,
        is_active: Optional[bool] = None,
        include_system: bool = True,
    ) -> List[FacilityType]:
        """List all facility types for an organization"""
        conditions = []

        if include_system:
            conditions.append(
                or_(
                    FacilityType.organization_id == organization_id,
                    FacilityType.organization_id.is_(None),
                )
            )
        else:
            conditions.append(FacilityType.organization_id == str(organization_id))

        if is_active is not None:
            conditions.append(FacilityType.is_active == is_active)

        query = (
            select(FacilityType).where(and_(*conditions)).order_by(FacilityType.name)
        )

        result = await self.db.execute(query)
        return await self._attach_usage_counts(
            list(result.scalars().all()),
            Facility.facility_type_id,
            Facility.organization_id,
            organization_id,
        )

    async def _attach_usage_counts(
        self, rows: list, fk_column, org_column, organization_id: str
    ) -> list:
        """Stamp ``usage_count`` on each lookup row, in one grouped query.

        The settings screen shows this figure and disables Delete on a non-zero
        count. No endpoint returned it, so every row read 0 and the button was
        offered for lookups the server then refused with a 400 — the guard the
        column exists to drive never fired.

        Scoped to the caller's organization, matching the delete check. The
        lookup tables hold system rows shared by every department (org_id
        NULL), so an unscoped count would report — and leak — how many other
        departments' facilities use one.
        """
        if not rows:
            return rows
        ids = [str(getattr(row, "id")) for row in rows]
        result = await self.db.execute(
            select(fk_column, func.count())
            .where(fk_column.in_(ids), org_column == str(organization_id))
            .group_by(fk_column)
        )
        counts = {str(key): int(total) for key, total in result.all()}
        for row in rows:
            row.usage_count = counts.get(str(row.id), 0)
        return rows

    async def get_facility_type(
        self, type_id: str, organization_id: str
    ) -> Optional[FacilityType]:
        """Get facility type by ID"""
        result = await self.db.execute(
            select(FacilityType)
            .where(FacilityType.id == type_id)
            .where(
                or_(
                    FacilityType.organization_id == organization_id,
                    FacilityType.organization_id.is_(None),
                )
            )
        )
        facility_type: Optional[FacilityType] = result.scalar_one_or_none()
        return facility_type

    async def create_facility_type(
        self,
        type_data: FacilityTypeCreate,
        organization_id: str,
    ) -> FacilityType:
        """Create a new facility type"""
        # Check if name already exists for this org
        result = await self.db.execute(
            select(FacilityType)
            .where(
                or_(
                    FacilityType.organization_id == organization_id,
                    FacilityType.organization_id.is_(None),
                )
            )
            .where(FacilityType.name == type_data.name)
        )
        existing = result.scalar_one_or_none()
        if existing:
            raise ValueError(
                f"Facility type with name '{type_data.name}' already exists"
            )

        facility_type = FacilityType(
            organization_id=organization_id,
            is_system=False,
            **type_data.model_dump(),
        )

        self.db.add(facility_type)
        await self.db.commit()
        await self.db.refresh(facility_type)

        return facility_type

    async def update_facility_type(
        self,
        type_id: str,
        type_data: FacilityTypeUpdate,
        organization_id: str,
    ) -> Optional[FacilityType]:
        """Update facility type"""
        facility_type = await self.get_facility_type(type_id, organization_id)
        if not facility_type:
            return None

        # Cannot modify system types
        if facility_type.is_system:
            raise ValueError("Cannot modify system facility types")

        # Check name uniqueness if changing
        if type_data.name and type_data.name != facility_type.name:
            result = await self.db.execute(
                select(FacilityType)
                .where(
                    or_(
                        FacilityType.organization_id == organization_id,
                        FacilityType.organization_id.is_(None),
                    )
                )
                .where(FacilityType.name == type_data.name)
                .where(FacilityType.id != type_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Facility type with name '{type_data.name}' already exists"
                )

        await self._apply_updates(facility_type, type_data)

        return facility_type

    async def delete_facility_type(self, type_id: str, organization_id: str) -> bool:
        """Delete facility type"""
        facility_type = await self.get_facility_type(type_id, organization_id)
        if not facility_type:
            return False

        if facility_type.is_system:
            raise ValueError("Cannot delete system facility types")

        # Check if any facilities in this organization use this type
        result = await self.db.execute(
            select(func.count(Facility.id))
            .where(Facility.facility_type_id == type_id)
            .where(Facility.organization_id == str(organization_id))
        )
        count = result.scalar() or 0
        if count > 0:
            raise ValueError(f"Cannot delete type. {count} facilities use this type.")

        await self.db.delete(facility_type)
        await self.db.flush()

        return True

    # =========================================================================
    # Facility Status Methods
    # =========================================================================

    async def list_facility_statuses(
        self,
        organization_id: str,
        is_active: Optional[bool] = None,
        include_system: bool = True,
    ) -> List[FacilityStatus]:
        """List all facility statuses for an organization"""
        conditions = []

        if include_system:
            conditions.append(
                or_(
                    FacilityStatus.organization_id == organization_id,
                    FacilityStatus.organization_id.is_(None),
                )
            )
        else:
            conditions.append(FacilityStatus.organization_id == str(organization_id))

        if is_active is not None:
            conditions.append(FacilityStatus.is_active == is_active)

        query = (
            select(FacilityStatus)
            .where(and_(*conditions))
            .order_by(FacilityStatus.name)
        )

        result = await self.db.execute(query)
        return await self._attach_usage_counts(
            list(result.scalars().all()),
            Facility.status_id,
            Facility.organization_id,
            organization_id,
        )

    async def get_facility_status(
        self, status_id: str, organization_id: str
    ) -> Optional[FacilityStatus]:
        """Get facility status by ID"""
        result = await self.db.execute(
            select(FacilityStatus)
            .where(FacilityStatus.id == status_id)
            .where(
                or_(
                    FacilityStatus.organization_id == organization_id,
                    FacilityStatus.organization_id.is_(None),
                )
            )
        )
        facility_status: Optional[FacilityStatus] = result.scalar_one_or_none()
        return facility_status

    async def create_facility_status(
        self,
        status_data: FacilityStatusCreate,
        organization_id: str,
    ) -> FacilityStatus:
        """Create a new facility status"""
        result = await self.db.execute(
            select(FacilityStatus)
            .where(
                or_(
                    FacilityStatus.organization_id == organization_id,
                    FacilityStatus.organization_id.is_(None),
                )
            )
            .where(FacilityStatus.name == status_data.name)
        )
        existing = result.scalar_one_or_none()
        if existing:
            raise ValueError(
                f"Facility status with name '{status_data.name}' already exists"
            )

        facility_status = FacilityStatus(
            organization_id=organization_id,
            is_system=False,
            **status_data.model_dump(),
        )

        self.db.add(facility_status)
        await self.db.commit()
        await self.db.refresh(facility_status)

        return facility_status

    async def update_facility_status(
        self,
        status_id: str,
        status_data: FacilityStatusUpdate,
        organization_id: str,
    ) -> Optional[FacilityStatus]:
        """Update facility status"""
        facility_status = await self.get_facility_status(status_id, organization_id)
        if not facility_status:
            return None

        if facility_status.is_system:
            raise ValueError("Cannot modify system facility statuses")

        if status_data.name and status_data.name != facility_status.name:
            result = await self.db.execute(
                select(FacilityStatus)
                .where(
                    or_(
                        FacilityStatus.organization_id == organization_id,
                        FacilityStatus.organization_id.is_(None),
                    )
                )
                .where(FacilityStatus.name == status_data.name)
                .where(FacilityStatus.id != status_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Facility status with name '{status_data.name}' already exists"
                )

        await self._apply_updates(facility_status, status_data)

        return facility_status

    async def delete_facility_status(
        self, status_id: str, organization_id: str
    ) -> bool:
        """Delete facility status"""
        facility_status = await self.get_facility_status(status_id, organization_id)
        if not facility_status:
            return False

        if facility_status.is_system:
            raise ValueError("Cannot delete system facility statuses")

        # Check if any facilities in this organization use this status
        result = await self.db.execute(
            select(func.count(Facility.id))
            .where(Facility.status_id == status_id)
            .where(Facility.organization_id == str(organization_id))
        )
        count = result.scalar() or 0
        if count > 0:
            raise ValueError(
                f"Cannot delete status. {count} facilities use this status."
            )

        await self.db.delete(facility_status)
        await self.db.flush()

        return True

    # =========================================================================
    # Main Facility Methods
    # =========================================================================

    async def list_facilities(
        self,
        organization_id: str,
        facility_type_id: Optional[str] = None,
        status_id: Optional[str] = None,
        is_archived: Optional[bool] = None,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
        include_relations: bool = True,
    ) -> Tuple[List[Facility], int]:
        """List facilities with filtering and pagination"""
        conditions = [Facility.organization_id == organization_id]

        if facility_type_id:
            conditions.append(Facility.facility_type_id == facility_type_id)
        if status_id:
            conditions.append(Facility.status_id == status_id)
        if is_archived is not None:
            conditions.append(Facility.is_archived == is_archived)
        if search:
            search_term = like_pattern(search)
            conditions.append(
                or_(
                    Facility.name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    Facility.facility_number.ilike(
                        search_term, escape=LIKE_ESCAPE_CHAR
                    ),
                    Facility.city.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                )
            )

        # Count query
        count_query = select(func.count(Facility.id)).where(and_(*conditions))
        count_result = await self.db.execute(count_query)
        total = count_result.scalar() or 0

        # Main query
        # The id breaks ties between facilities sharing a name, so an
        # offset page never repeats or skips one.
        query = (
            select(Facility)
            .where(and_(*conditions))
            .order_by(Facility.name, Facility.id)
            .offset(skip)
            .limit(limit)
        )

        if include_relations:
            query = query.options(
                selectinload(Facility.facility_type),
                selectinload(Facility.status_record),
            )

        result = await self.db.execute(query)
        items = list(result.scalars().all())

        return items, total

    async def get_dashboard_counts(
        self, organization_id: str, today: Optional[date] = None
    ) -> dict[str, int]:
        """Return true organization-wide counts, independent of list pagination.

        ``today`` is the department's date, resolved from the org if omitted.
        """
        org_id = str(organization_id)
        if today is None:
            today = await resolve_org_today(self.db, org_id)

        total = await self.db.scalar(
            select(func.count(Facility.id)).where(
                Facility.organization_id == org_id,
                Facility.is_archived.is_(False),
            )
        )
        operational = await self.db.scalar(
            select(func.count(Facility.id))
            .join(FacilityStatus, Facility.status_id == FacilityStatus.id)
            .where(
                Facility.organization_id == org_id,
                Facility.is_archived.is_(False),
                FacilityStatus.is_operational.is_(True),
            )
        )
        overdue = await self.db.scalar(
            select(func.count(FacilityMaintenance.id)).where(
                *self.maintenance_overdue_conditions(org_id)
            )
        )
        # The same population as the main dashboard's tile and the
        # dueWithin=30 list this card opens.
        upcoming = await self.db.scalar(
            select(func.count(FacilityInspection.id)).where(
                *self.inspection_due_conditions(
                    org_id, today, FACILITY_INSPECTION_DUE_DAYS
                )
            )
        )
        missed = await self.db.scalar(
            select(func.count(FacilityInspection.id)).where(
                *self.inspection_due_conditions(org_id, today, -1)
            )
        )

        return {
            "total_facilities": int(total or 0),
            "operational_facilities": int(operational or 0),
            "overdue_maintenance": int(overdue or 0),
            "upcoming_inspections": int(upcoming or 0),
            "overdue_inspections": int(missed or 0),
        }

    async def get_dashboard_summary(
        self, organization_id: str, preview_limit: int = 5
    ) -> dict:
        """Return authoritative counts and globally ordered preview records.

        Dashboard previews must not be derived from the first page of ordinary
        list endpoints: doing so made the cards and their supporting rows
        disagree once an organization had more than 100 records.
        """
        org_id = str(organization_id)
        today = await resolve_org_today(self.db, org_id)
        counts = await self.get_dashboard_counts(org_id, today=today)

        overdue_result = await self.db.execute(
            select(FacilityMaintenance, Facility.name)
            .join(Facility, Facility.id == FacilityMaintenance.facility_id)
            .where(
                Facility.organization_id == org_id,
                *self.maintenance_overdue_conditions(org_id),
            )
            .order_by(
                # MySQL/MariaDB do not support the SQL ``NULLS LAST``
                # modifier emitted by SQLAlchemy's ``nullslast()``.  Sort on
                # the null predicate first instead, which preserves the
                # intended ordering across all supported database engines.
                FacilityMaintenance.due_date.is_(None),
                FacilityMaintenance.due_date.asc(),
                FacilityMaintenance.updated_at.desc(),
            )
            .limit(preview_limit)
        )
        upcoming_result = await self.db.execute(
            select(FacilityInspection, Facility.name)
            .join(Facility, Facility.id == FacilityInspection.facility_id)
            .where(
                Facility.organization_id == org_id,
                *self.inspection_due_conditions(
                    org_id, today, FACILITY_INSPECTION_DUE_DAYS
                ),
            )
            .order_by(
                FacilityInspection.next_inspection_date.asc(),
                FacilityInspection.updated_at.desc(),
            )
            .limit(preview_limit)
        )
        recent_result = await self.db.execute(
            select(FacilityMaintenance, Facility.name)
            .join(Facility, Facility.id == FacilityMaintenance.facility_id)
            .where(
                FacilityMaintenance.organization_id == org_id,
                Facility.organization_id == org_id,
                FacilityMaintenance.is_completed.is_(True),
            )
            .order_by(
                FacilityMaintenance.completed_date.is_(None),
                FacilityMaintenance.completed_date.desc(),
                FacilityMaintenance.updated_at.desc(),
            )
            .limit(preview_limit)
        )

        def maintenance_preview(row) -> dict:
            record, facility_name = row
            return {
                "id": record.id,
                "facility_id": record.facility_id,
                "facility_name": facility_name,
                "description": record.description,
                "due_date": record.due_date,
                "completed_date": record.completed_date,
                "updated_at": record.updated_at,
            }

        return {
            **counts,
            "overdue_maintenance_records": [
                maintenance_preview(row) for row in overdue_result.all()
            ],
            "upcoming_inspection_records": [
                {
                    "id": inspection.id,
                    "facility_id": inspection.facility_id,
                    "facility_name": facility_name,
                    "title": inspection.title,
                    "next_inspection_date": inspection.next_inspection_date,
                    "is_overdue": (inspection.next_inspection_date or today) < today,
                }
                for inspection, facility_name in upcoming_result.all()
            ],
            "recent_maintenance_completions": [
                maintenance_preview(row) for row in recent_result.all()
            ],
        }

    async def get_facility(
        self,
        facility_id: str,
        organization_id: str,
        include_relations: bool = True,
    ) -> Optional[Facility]:
        """Get facility by ID"""
        query = (
            select(Facility)
            .where(Facility.id == str(facility_id))
            .where(Facility.organization_id == str(organization_id))
        )

        if include_relations:
            query = query.options(
                selectinload(Facility.facility_type),
                selectinload(Facility.status_record),
            )

        result = await self.db.execute(query)
        facility: Optional[Facility] = result.scalar_one_or_none()
        return facility

    async def create_facility(
        self,
        facility_data: FacilityCreate,
        organization_id: str,
        created_by: str,
    ) -> Facility:
        """Create a new facility"""
        # Check facility_number uniqueness if provided
        if facility_data.facility_number:
            result = await self.db.execute(
                select(Facility)
                .where(Facility.organization_id == str(organization_id))
                .where(Facility.facility_number == facility_data.facility_number)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Facility with number '{facility_data.facility_number}' already exists"
                )

        # Verify type exists (if provided)
        if facility_data.facility_type_id:
            facility_type = await self.get_facility_type(
                facility_data.facility_type_id, organization_id
            )
            if not facility_type:
                raise ValueError("Invalid facility type")
            self._refuse_retired(facility_type, "facility type")

        # Verify status exists (if provided)
        if facility_data.status_id:
            status = await self.get_facility_status(
                facility_data.status_id, organization_id
            )
            if not status:
                raise ValueError("Invalid facility status")
            self._refuse_retired(status, "facility status")

        facility_dict = facility_data.model_dump()
        extra: dict[str, datetime | str] = {}

        # Auto-assign "Fire Station" type if none provided
        if not facility_dict.get("facility_type_id"):
            default_type = await self._find_default_type(organization_id)
            if not default_type:
                # Seed data may be missing — create system defaults and retry
                await self._ensure_system_defaults(organization_id)
                default_type = await self._find_default_type(organization_id, lock=True)
            if default_type:
                facility_dict["facility_type_id"] = default_type.id
            else:
                raise ValueError(
                    "No facility types available. Please create a facility type first."
                )

        # Auto-assign "Operational" status if none provided
        if not facility_dict.get("status_id"):
            operational = await self._find_default_status(organization_id)
            if not operational:
                # _ensure_system_defaults was already called above for types;
                # statuses should exist now, but retry just in case.
                await self._ensure_system_defaults(organization_id)
                operational = await self._find_default_status(
                    organization_id, lock=True
                )
            if operational:
                facility_dict["status_id"] = operational.id
            else:
                raise ValueError(
                    "No facility statuses available. Please create a facility status first."
                )

        if facility_dict.get("status_id"):
            extra["status_changed_at"] = datetime.now(tz=timezone.utc)
            extra["status_changed_by"] = created_by

        facility = Facility(
            organization_id=organization_id,
            created_by=created_by,
            **extra,
            **facility_dict,
        )

        self.db.add(facility)
        await self._commit_facility_number(facility_data.facility_number)
        await self.db.refresh(facility)

        return facility

    async def _commit_facility_number(self, facility_number: Optional[str]) -> None:
        """Commit a facility write, reporting a number taken in the meantime.

        FAC2-34: the uniqueness pre-check is a plain read, so two requests for
        the same number can both pass it; the unique index is what decides,
        and its rejection used to escape as a 500. Only that index's error is
        translated -- any other integrity failure is not a duplicate number.
        """
        try:
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            if "idx_facilities_org_number" in str(exc.orig):
                raise ValueError(
                    f"Facility with number '{facility_number}' already exists"
                ) from exc
            raise

    async def update_facility(
        self,
        facility_id: str,
        facility_data: FacilityUpdate,
        organization_id: str,
        updated_by: str,
    ) -> Optional[Facility]:
        """Update facility"""
        facility = await self.get_facility(
            facility_id, organization_id, include_relations=False
        )
        if not facility:
            return None

        # Check facility_number uniqueness if changing
        if (
            facility_data.facility_number
            and facility_data.facility_number != facility.facility_number
        ):
            result = await self.db.execute(
                select(Facility)
                .where(Facility.organization_id == str(organization_id))
                .where(Facility.facility_number == facility_data.facility_number)
                .where(Facility.id != facility_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Facility with number '{facility_data.facility_number}' already exists"
                )

        # Track status change
        status_changed = bool(
            facility_data.status_id and facility_data.status_id != facility.status_id
        )
        if status_changed:
            facility.status_changed_at = datetime.now(tz=timezone.utc)
            facility.status_changed_by = updated_by

        # FAC-3 (XC-1): re-validate the lookup FKs on update, mirroring
        # create_facility — these are org-or-system lookup rows, so use the
        # getters (which allow NULL-org system rows) rather than assert_in_org.
        if facility_data.facility_type_id:
            facility_type = await self.get_facility_type(
                facility_data.facility_type_id, organization_id
            )
            if not facility_type:
                raise ValueError("Invalid facility type")
            if facility_type.id != facility.facility_type_id:
                self._refuse_retired(facility_type, "facility type")
        if facility_data.status_id:
            new_status = await self.get_facility_status(
                facility_data.status_id, organization_id
            )
            if not new_status:
                raise ValueError("Invalid facility status")
            if status_changed:
                self._refuse_retired(new_status, "facility status")

        old_name = facility.display_name
        update_data = facility_data.model_dump(exclude_unset=True)
        carried = any(
            field in update_data and update_data[field] != getattr(facility, field)
            for field in _FACILITY_FIELDS_ON_LOCATIONS
        )
        apply_updates(facility, update_data)
        if carried:
            await self._resync_facility_locations(facility, organization_id)
        await rename_record_folder(
            self.db,
            str(organization_id),
            old_name,
            facility.display_name,
            slug=f"facility-{facility.id}",
        )

        await self._commit_facility_number(facility_data.facility_number)
        await self.db.refresh(facility)

        return facility

    async def archive_facility(
        self,
        facility_id: str,
        organization_id: str,
        archived_by: str,
    ) -> Optional[Facility]:
        """Archive a facility (soft-delete)"""
        facility = await self.get_facility(
            facility_id, organization_id, include_relations=False
        )
        if not facility:
            return None

        if facility.is_archived:
            raise ValueError("Facility is already archived")

        facility.is_archived = True
        facility.archived_at = datetime.now(tz=timezone.utc)
        facility.archived_by = archived_by
        await self._resync_facility_locations(facility, organization_id)

        await self.db.commit()
        await self.db.refresh(facility)

        # Loaded without relationships, and the refresh leaves them unloaded;
        # the response nests type and status, which must not lazy-load here.
        return await self.get_facility(facility_id, organization_id)

    async def restore_facility(
        self,
        facility_id: str,
        organization_id: str,
    ) -> Optional[Facility]:
        """Restore an archived facility"""
        facility = await self.get_facility(
            facility_id, organization_id, include_relations=False
        )
        if not facility:
            return None

        if not facility.is_archived:
            raise ValueError("Facility is not archived")

        facility.is_archived = False
        facility.archived_at = None
        facility.archived_by = None
        await self._resync_facility_locations(facility, organization_id)

        await self.db.commit()
        await self.db.refresh(facility)

        # Loaded without relationships, and the refresh leaves them unloaded;
        # the response nests type and status, which must not lazy-load here.
        return await self.get_facility(facility_id, organization_id)

    # =========================================================================
    # Photo Methods
    # =========================================================================

    async def list_photos(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityPhoto]:
        """List photos for a facility"""
        conditions = [FacilityPhoto.organization_id == str(organization_id)]

        if facility_id:
            conditions.append(FacilityPhoto.facility_id == str(facility_id))

        query = (
            select(FacilityPhoto)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityPhoto.is_primary),
                desc(FacilityPhoto.uploaded_at),
                desc(FacilityPhoto.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _clear_primary_photo(
        self,
        facility_id: str,
        organization_id: str,
        keep_photo_id: Optional[str] = None,
    ) -> None:
        """Unset the facility's current primary photo before another becomes it.

        FAC2-29 (pitfall #27): two requests choosing different primaries each
        read "no other primary" before either committed, leaving two. The
        facility row is locked to serialize the choice — the photo rows that
        would conflict may not exist yet — and the primary read is itself a
        locking read, since a plain SELECT answers from the snapshot taken
        before the lock was granted.
        """
        await self.db.execute(
            select(Facility.id)
            .where(Facility.id == str(facility_id))
            .where(Facility.organization_id == str(organization_id))
            .with_for_update()
        )
        query = (
            select(FacilityPhoto)
            .where(FacilityPhoto.facility_id == str(facility_id))
            .where(FacilityPhoto.organization_id == str(organization_id))
            .where(FacilityPhoto.is_primary.is_(True))
        )
        if keep_photo_id is not None:
            query = query.where(FacilityPhoto.id != keep_photo_id)
        result = await self.db.execute(query.with_for_update())
        for other_photo in result.scalars().all():
            other_photo.is_primary = False
        await self.db.flush()

    async def create_photo(
        self,
        photo_data: FacilityPhotoCreate,
        organization_id: str,
        uploaded_by: str,
        *,
        commit: bool = True,
    ) -> FacilityPhoto:
        """Create a facility photo.

        With ``commit=False`` the row is flushed, not committed or refreshed.
        An upload that stored a file for it commits itself, so that a failure
        before the commit, which must remove the file, is told apart from one
        after it, which must not: the committed row links that file.
        """
        # FAC-3 (XC-1): validate the client-supplied facility_id is in-org, like
        # every other facility child-create — a photo must not be filed against
        # another org's facility.
        await assert_in_org(
            self.db,
            Facility,
            photo_data.facility_id,
            organization_id,
            label="facility",
        )
        if photo_data.is_primary:
            await self._clear_primary_photo(photo_data.facility_id, organization_id)

        photo = FacilityPhoto(
            organization_id=organization_id,
            uploaded_by=uploaded_by,
            **photo_data.model_dump(),
        )

        self.db.add(photo)
        if not commit:
            await self.db.flush()
            return photo
        await self.db.commit()
        await self.db.refresh(photo)

        return photo

    async def update_photo(
        self,
        photo_id: str,
        photo_data: FacilityPhotoUpdate,
        organization_id: str,
    ) -> Optional[FacilityPhoto]:
        """Update a facility photo"""
        result = await self.db.execute(
            select(FacilityPhoto)
            .where(FacilityPhoto.id == photo_id)
            .where(FacilityPhoto.organization_id == str(organization_id))
        )
        photo: Optional[FacilityPhoto] = result.scalar_one_or_none()
        if not photo:
            return None

        update_data = photo_data.model_dump(exclude_unset=True)

        if update_data.get("is_primary"):
            await self._clear_primary_photo(
                photo.facility_id, organization_id, keep_photo_id=photo_id
            )

        apply_updates(photo, update_data)

        await self.db.commit()
        await self.db.refresh(photo)

        return photo

    async def delete_photo(self, photo_id: str, organization_id: str) -> bool:
        """Delete a facility photo"""
        result = await self.db.execute(
            select(FacilityPhoto)
            .where(FacilityPhoto.id == photo_id)
            .where(FacilityPhoto.organization_id == str(organization_id))
        )
        photo = result.scalar_one_or_none()
        if not photo:
            return False

        await self.db.delete(photo)
        await self.db.flush()

        return True

    # =========================================================================
    # Document Methods
    # =========================================================================

    async def list_documents(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityDocument]:
        """List documents for a facility"""
        conditions = [FacilityDocument.organization_id == str(organization_id)]

        if facility_id:
            conditions.append(FacilityDocument.facility_id == str(facility_id))

        query = (
            select(FacilityDocument)
            .where(and_(*conditions))
            .order_by(
                FacilityDocument.document_type,
                desc(FacilityDocument.uploaded_at),
                desc(FacilityDocument.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def create_document(
        self,
        document_data: FacilityDocumentCreate,
        organization_id: str,
        uploaded_by: str,
        *,
        commit: bool = True,
    ) -> FacilityDocument:
        """Create a facility document.

        With ``commit=False`` the row is flushed, not committed or refreshed.
        An upload that stored a file for it commits itself, so that a failure
        before the commit, which must remove the file, is told apart from one
        after it, which must not: the committed row links that file.
        """
        # FAC-3 (XC-1): validate facility_id is in-org before filing a document.
        await assert_in_org(
            self.db,
            Facility,
            document_data.facility_id,
            organization_id,
            label="facility",
        )
        document = FacilityDocument(
            organization_id=organization_id,
            uploaded_by=uploaded_by,
            **document_data.model_dump(),
        )

        _check_date_order(document)
        self.db.add(document)
        if not commit:
            await self.db.flush()
            return document
        await self.db.commit()
        await self.db.refresh(document)

        return document

    async def update_document(
        self,
        document_id: str,
        document_data: FacilityDocumentUpdate,
        organization_id: str,
    ) -> Optional[FacilityDocument]:
        """Update a facility document"""
        result = await self.db.execute(
            select(FacilityDocument)
            .where(FacilityDocument.id == document_id)
            .where(FacilityDocument.organization_id == str(organization_id))
        )
        document: Optional[FacilityDocument] = result.scalar_one_or_none()
        if not document:
            return None

        await self._apply_updates(document, document_data)

        return document

    async def delete_document(self, document_id: str, organization_id: str) -> bool:
        """Delete a facility document"""
        result = await self.db.execute(
            select(FacilityDocument)
            .where(FacilityDocument.id == document_id)
            .where(FacilityDocument.organization_id == str(organization_id))
        )
        document = result.scalar_one_or_none()
        if not document:
            return False

        await self.db.delete(document)
        await self.db.flush()

        return True

    # =========================================================================
    # Maintenance Type Methods
    # =========================================================================

    async def list_maintenance_types(
        self,
        organization_id: str,
        is_active: Optional[bool] = True,
        include_system: bool = True,
    ) -> List[FacilityMaintenanceType]:
        """List maintenance types"""
        conditions = []

        if include_system:
            conditions.append(
                or_(
                    FacilityMaintenanceType.organization_id == organization_id,
                    FacilityMaintenanceType.organization_id.is_(None),
                )
            )
        else:
            conditions.append(
                FacilityMaintenanceType.organization_id == organization_id
            )

        if is_active is not None:
            conditions.append(FacilityMaintenanceType.is_active == is_active)

        query = (
            select(FacilityMaintenanceType)
            .where(and_(*conditions))
            .order_by(FacilityMaintenanceType.name)
        )

        result = await self.db.execute(query)
        return await self._attach_usage_counts(
            list(result.scalars().all()),
            FacilityMaintenance.maintenance_type_id,
            FacilityMaintenance.organization_id,
            organization_id,
        )

    async def get_maintenance_type(
        self, type_id: str, organization_id: str
    ) -> Optional[FacilityMaintenanceType]:
        """Get maintenance type by ID"""
        result = await self.db.execute(
            select(FacilityMaintenanceType)
            .where(FacilityMaintenanceType.id == type_id)
            .where(
                or_(
                    FacilityMaintenanceType.organization_id == organization_id,
                    FacilityMaintenanceType.organization_id.is_(None),
                )
            )
        )
        facility_maintenance_type: Optional[FacilityMaintenanceType] = (
            result.scalar_one_or_none()
        )
        return facility_maintenance_type

    async def create_maintenance_type(
        self,
        type_data: FacilityMaintenanceTypeCreate,
        organization_id: str,
    ) -> FacilityMaintenanceType:
        """Create maintenance type"""
        result = await self.db.execute(
            select(FacilityMaintenanceType)
            .where(
                or_(
                    FacilityMaintenanceType.organization_id == organization_id,
                    FacilityMaintenanceType.organization_id.is_(None),
                )
            )
            .where(FacilityMaintenanceType.name == type_data.name)
        )
        if result.scalar_one_or_none():
            raise ValueError(
                f"Maintenance type with name '{type_data.name}' already exists"
            )

        maintenance_type = FacilityMaintenanceType(
            organization_id=organization_id,
            is_system=False,
            **type_data.model_dump(),
        )

        self.db.add(maintenance_type)
        await self.db.commit()
        await self.db.refresh(maintenance_type)

        return maintenance_type

    async def update_maintenance_type(
        self,
        type_id: str,
        type_data: FacilityMaintenanceTypeUpdate,
        organization_id: str,
    ) -> Optional[FacilityMaintenanceType]:
        """Update maintenance type"""
        maintenance_type = await self.get_maintenance_type(type_id, organization_id)
        if not maintenance_type:
            return None

        if maintenance_type.is_system:
            raise ValueError("Cannot modify system maintenance types")

        if type_data.name and type_data.name != maintenance_type.name:
            result = await self.db.execute(
                select(FacilityMaintenanceType)
                .where(
                    or_(
                        FacilityMaintenanceType.organization_id == organization_id,
                        FacilityMaintenanceType.organization_id.is_(None),
                    )
                )
                .where(FacilityMaintenanceType.name == type_data.name)
                .where(FacilityMaintenanceType.id != type_id)
            )
            if result.scalar_one_or_none():
                raise ValueError(
                    f"Maintenance type with name '{type_data.name}' already exists"
                )

        await self._apply_updates(maintenance_type, type_data)

        return maintenance_type

    async def delete_maintenance_type(self, type_id: str, organization_id: str) -> bool:
        """Delete maintenance type"""
        maintenance_type = await self.get_maintenance_type(type_id, organization_id)
        if not maintenance_type:
            return False

        if maintenance_type.is_system:
            raise ValueError("Cannot delete system maintenance types")

        result = await self.db.execute(
            select(func.count(FacilityMaintenance.id))
            .where(FacilityMaintenance.maintenance_type_id == type_id)
            .where(FacilityMaintenance.organization_id == str(organization_id))
        )
        count = result.scalar() or 0
        if count > 0:
            raise ValueError(
                f"Cannot delete type. {count} maintenance records use this type."
            )

        await self.db.delete(maintenance_type)
        await self.db.flush()

        return True

    # =========================================================================
    # Maintenance Record Methods
    # =========================================================================

    async def list_maintenance_records(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        maintenance_type_id: Optional[str] = None,
        system_id: Optional[str] = None,
        is_completed: Optional[bool] = None,
        is_overdue: Optional[bool] = None,
        is_historic: Optional[bool] = None,
        occurred_after: Optional[date] = None,
        occurred_before: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityMaintenance]:
        """List maintenance records"""
        conditions = self._maintenance_conditions(
            organization_id,
            facility_id=facility_id,
            maintenance_type_id=maintenance_type_id,
            system_id=system_id,
            is_completed=is_completed,
            is_overdue=is_overdue,
            is_historic=is_historic,
            occurred_after=occurred_after,
            occurred_before=occurred_before,
        )

        query = (
            select(FacilityMaintenance)
            .where(and_(*conditions))
            .options(selectinload(FacilityMaintenance.maintenance_type))
            .order_by(
                desc(FacilityMaintenance.created_at), desc(FacilityMaintenance.id)
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def page_maintenance_records(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        maintenance_type_id: Optional[str] = None,
        is_completed: Optional[bool] = None,
        is_overdue: Optional[bool] = None,
        is_historic: Optional[bool] = None,
        occurred_after: Optional[date] = None,
        occurred_before: Optional[date] = None,
        search: Optional[str] = None,
        due_within_days: Optional[int] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> Tuple[List[FacilityMaintenance], int]:
        """One page of maintenance records and the organization-wide match count.

        FAC2-5: the cross-facility screen used to load the first 100 rows and
        filter and search them in the browser, so a search or a long overdue
        list was silently partial. Filters and search here run in SQL.

        ``due_within_days`` selects what the dashboard's "Maintenance due" tile
        counts (DASH-39), through the same ``maintenance_due_soon_conditions``.
        ``is_overdue=True`` across all facilities selects what "Urgent work
        orders" counts, through ``maintenance_overdue_conditions``. On one
        facility's own page it stays the plain flag, so an archived facility
        still lists its own overdue work.
        """
        cross_facility_overdue = is_overdue is True and not facility_id
        conditions = self._maintenance_conditions(
            organization_id,
            facility_id=facility_id,
            maintenance_type_id=maintenance_type_id,
            is_completed=is_completed,
            is_overdue=None if cross_facility_overdue else is_overdue,
            is_historic=is_historic,
            occurred_after=occurred_after,
            occurred_before=occurred_before,
        )
        if cross_facility_overdue:
            conditions.extend(self.maintenance_overdue_conditions(organization_id))
        if due_within_days is not None:
            today = await resolve_org_today(self.db, organization_id)
            conditions.extend(
                self.maintenance_due_soon_conditions(
                    organization_id, today, due_within_days
                )
            )
        if search:
            pattern = like_pattern(search)
            conditions.append(
                or_(
                    FacilityMaintenance.description.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    FacilityMaintenance.vendor.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    FacilityMaintenance.work_order_number.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    FacilityMaintenance.performed_by.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                )
            )
        total = (
            await self.db.scalar(
                select(func.count(FacilityMaintenance.id)).where(and_(*conditions))
            )
            or 0
        )
        # The id breaks created_at ties, so an offset page never repeats or
        # skips a record.
        result = await self.db.execute(
            select(FacilityMaintenance)
            .where(and_(*conditions))
            .options(selectinload(FacilityMaintenance.maintenance_type))
            .order_by(
                desc(FacilityMaintenance.created_at), desc(FacilityMaintenance.id)
            )
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all()), total

    @classmethod
    def maintenance_overdue_conditions(cls, organization_id: str) -> list:
        """Open overdue work at facilities that are not archived.

        The one definition behind the dashboard's "Urgent work orders" tile,
        the facilities dashboard's "Overdue Maintenance" card and preview, and
        the cross-facility list's overdue filter, which both link to. Overdue
        is the stored ``is_overdue`` verdict: set on create and update when the
        due date is before the department's today, and flipped daily by
        ``run_mark_overdue_maintenance`` after that. It is also what every
        row's badge shows, so a record in the overdue list always reads
        overdue. The main dashboard tile used to count ``due_date <= today``
        instead, which put work due today on the tile and not in the list.
        """
        return [
            FacilityMaintenance.organization_id == organization_id,
            FacilityMaintenance.is_completed.is_(False),
            FacilityMaintenance.is_overdue.is_(True),
            FacilityMaintenance.facility_id.in_(
                cls._active_facility_ids(organization_id)
            ),
        ]

    @classmethod
    def maintenance_due_soon_conditions(
        cls, organization_id: str, today: date, days: int
    ) -> list:
        """Open work due by ``today + days`` and not yet overdue (DASH-39).

        The one definition behind both the dashboard's "Maintenance due" tile
        and the maintenance list's ``due`` filter, so the tile's number and the
        list it opens cannot drift apart. ``today`` is the department's date.
        "Not yet overdue" negates ``maintenance_overdue_conditions``' flag, so
        the two tiles split the open work between them: work due today is
        here, and so is past-due work the daily task has not flagged yet,
        rather than in neither tile.
        """
        return [
            FacilityMaintenance.organization_id == organization_id,
            FacilityMaintenance.is_completed.is_(False),
            FacilityMaintenance.is_overdue.is_(False),
            FacilityMaintenance.due_date.isnot(None),
            FacilityMaintenance.due_date <= today + timedelta(days=days),
            FacilityMaintenance.facility_id.in_(
                cls._active_facility_ids(organization_id)
            ),
        ]

    @staticmethod
    def _maintenance_conditions(
        organization_id: str,
        facility_id: Optional[str] = None,
        maintenance_type_id: Optional[str] = None,
        system_id: Optional[str] = None,
        is_completed: Optional[bool] = None,
        is_overdue: Optional[bool] = None,
        is_historic: Optional[bool] = None,
        occurred_after: Optional[date] = None,
        occurred_before: Optional[date] = None,
    ) -> list:
        conditions = [FacilityMaintenance.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityMaintenance.facility_id == str(facility_id))
        if maintenance_type_id:
            conditions.append(
                FacilityMaintenance.maintenance_type_id == maintenance_type_id
            )
        if system_id:
            conditions.append(FacilityMaintenance.system_id == system_id)
        if is_completed is not None:
            conditions.append(FacilityMaintenance.is_completed == is_completed)
        if is_overdue is not None:
            conditions.append(FacilityMaintenance.is_overdue == is_overdue)
        if is_historic is not None:
            conditions.append(FacilityMaintenance.is_historic == is_historic)
        if occurred_after:
            conditions.append(FacilityMaintenance.occurred_date >= occurred_after)
        if occurred_before:
            conditions.append(FacilityMaintenance.occurred_date <= occurred_before)
        return conditions

    async def get_maintenance_record(
        self, record_id: str, organization_id: str
    ) -> Optional[FacilityMaintenance]:
        """Get maintenance record by ID"""
        result = await self.db.execute(
            select(FacilityMaintenance)
            .where(FacilityMaintenance.id == record_id)
            .where(FacilityMaintenance.organization_id == str(organization_id))
            .options(selectinload(FacilityMaintenance.maintenance_type))
        )
        facility_maintenance: Optional[FacilityMaintenance] = (
            result.scalar_one_or_none()
        )
        return facility_maintenance

    async def create_maintenance_record(
        self,
        maintenance_data: FacilityMaintenanceCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityMaintenance:
        """Create maintenance record (current or historic)"""
        # Verify facility
        facility = await self.get_facility(
            maintenance_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        # maintenance_type_id is NOT NULL on the model, but the Create schema
        # declares it optional — guard here so a missing value returns a clean
        # 400 instead of a DB IntegrityError (500) at insert time.
        if not maintenance_data.maintenance_type_id:
            raise ValueError("maintenance_type_id is required")
        maint_type = await self.get_maintenance_type(
            maintenance_data.maintenance_type_id, organization_id
        )
        if not maint_type:
            raise ValueError("Invalid maintenance type")
        self._refuse_retired(maint_type, "maintenance type")

        # FAC-3 (XC-1): system_id is client-supplied and optional — validate it
        # is in-org when present (facility and type are already verified above).
        await assert_in_org(
            self.db,
            FacilitySystem,
            getattr(maintenance_data, "system_id", None),
            organization_id,
            allow_none=True,
            label="facility system",
        )
        await self._assert_system_on_facility(
            getattr(maintenance_data, "system_id", None),
            maintenance_data.facility_id,
            organization_id,
        )

        # Validate historic entries
        if maintenance_data.is_historic and not maintenance_data.occurred_date:
            raise ValueError("occurred_date is required for historic entries")

        dump = maintenance_data.model_dump()

        # Who did the work, not who typed it in: the entrant names them, and
        # is assumed to be them otherwise (owner decision 2026-12-16, FAC2-28).
        if maintenance_data.is_completed:
            await assert_in_org(
                self.db,
                User,
                maintenance_data.completed_by,
                organization_id,
                allow_none=True,
                label="member",
            )
            dump["completed_by"] = maintenance_data.completed_by or created_by
            dump["completed_date"] = (
                maintenance_data.completed_date
                or await resolve_org_today(self.db, organization_id)
            )
        elif maintenance_data.completed_by:
            raise ValueError("Only a completed record can name who completed it")

        maintenance = FacilityMaintenance(
            organization_id=organization_id,
            created_by=created_by,
            **dump,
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

        _check_date_order(maintenance)
        self.db.add(maintenance)
        await self.db.commit()
        await self.db.refresh(maintenance)

        return maintenance

    async def update_maintenance_record(
        self,
        record_id: str,
        maintenance_data: FacilityMaintenanceUpdate,
        organization_id: str,
        updated_by: str,
    ) -> Optional[FacilityMaintenance]:
        """Update maintenance record"""
        maintenance = await self.get_maintenance_record(record_id, organization_id)
        if not maintenance:
            return None
        today = await resolve_org_today(self.db, organization_id)

        update_data = maintenance_data.model_dump(exclude_unset=True)

        # FAC-3 (XC-1): re-validate FKs the update may change. maintenance_type
        # is an org-or-system lookup (use the getter); system_id is an org-owned
        # entity (assert_in_org). Only checked when the field is actually set.
        if update_data.get("maintenance_type_id"):
            maint_type = await self.get_maintenance_type(
                update_data["maintenance_type_id"], organization_id
            )
            if not maint_type:
                raise ValueError("Invalid maintenance type")
            if maint_type.id != maintenance.maintenance_type_id:
                self._refuse_retired(maint_type, "maintenance type")
        moved = await self._resolve_facility_move(
            update_data, maintenance.facility_id, organization_id
        )
        facility_id = update_data.get("facility_id", maintenance.facility_id)
        if "system_id" in update_data:
            await assert_in_org(
                self.db,
                FacilitySystem,
                update_data["system_id"],
                organization_id,
                allow_none=True,
                label="facility system",
            )
            await self._assert_system_on_facility(
                update_data["system_id"], facility_id, organization_id
            )
        elif moved:
            await self._assert_system_on_facility(
                maintenance.system_id, facility_id, organization_id
            )

        # A historic entry is dated by when the work happened; create refuses
        # one without it, so an update may not take it away.
        historic = update_data.get("is_historic", maintenance.is_historic)
        occurred = (
            update_data["occurred_date"]
            if "occurred_date" in update_data
            else maintenance.occurred_date
        )
        if historic and not occurred:
            raise ValueError("occurred_date is required for historic entries")

        # Reopening clears the date itself; a record still complete keeps one.
        if (
            update_data.get("is_completed", maintenance.is_completed)
            and maintenance.is_completed
            and "completed_date" in update_data
            and not update_data["completed_date"]
        ):
            raise ValueError("A completed record needs the date it was completed")

        # Completion is stamped on each transition, not kept from an earlier
        # one: a reopened record that kept its old date and completer read as
        # done, and completing it again recorded the first day, not this one.
        # A completion date sent with the change is the caller's and wins.
        if "is_completed" in update_data:
            completing = bool(update_data["is_completed"])
            if completing and not maintenance.is_completed:
                maintenance.completed_by = updated_by
                if not update_data.get("completed_date"):
                    maintenance.completed_date = today
                    # FAC2-36: an explicit null would otherwise reach
                    # apply_updates below and erase the date just stamped,
                    # leaving a completed record with no completion date.
                    update_data.pop("completed_date", None)
                maintenance.is_overdue = False
            elif not completing and maintenance.is_completed:
                maintenance.completed_by = None
                if "completed_date" not in update_data:
                    maintenance.completed_date = None

        apply_updates(maintenance, update_data)
        _check_date_order(maintenance, update_data)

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
        """Delete maintenance record"""
        maintenance = await self.get_maintenance_record(record_id, organization_id)
        if not maintenance:
            return False

        await self.db.delete(maintenance)
        await self.db.flush()

        return True

    # =========================================================================
    # System Methods
    # =========================================================================

    async def list_systems(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        system_type: Optional[str] = None,
        condition: Optional[str] = None,
        is_active: Optional[bool] = True,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilitySystem]:
        """List facility systems"""
        conditions = [FacilitySystem.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilitySystem.facility_id == str(facility_id))
        if system_type:
            conditions.append(FacilitySystem.system_type == system_type)
        if condition:
            conditions.append(FacilitySystem.condition == condition)
        if is_active is not None:
            conditions.append(FacilitySystem.is_active == is_active)

        query = (
            select(FacilitySystem)
            .where(and_(*conditions))
            .order_by(FacilitySystem.sort_order, FacilitySystem.name)
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_system(
        self, system_id: str, organization_id: str
    ) -> Optional[FacilitySystem]:
        """Get facility system by ID"""
        result = await self.db.execute(
            select(FacilitySystem)
            .where(FacilitySystem.id == system_id)
            .where(FacilitySystem.organization_id == str(organization_id))
        )
        facility_system: Optional[FacilitySystem] = result.scalar_one_or_none()
        return facility_system

    async def create_system(
        self,
        system_data: FacilitySystemCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilitySystem:
        """Create a facility system"""
        # Verify facility exists
        facility = await self.get_facility(
            system_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        system = FacilitySystem(
            organization_id=organization_id,
            created_by=created_by,
            **system_data.model_dump(),
        )

        _check_date_order(system)
        self.db.add(system)
        await self.db.commit()
        await self.db.refresh(system)

        return system

    async def update_system(
        self,
        system_id: str,
        system_data: FacilitySystemUpdate,
        organization_id: str,
    ) -> Optional[FacilitySystem]:
        """Update facility system"""
        system = await self.get_system(system_id, organization_id)
        if not system:
            return None

        # delete_system archives by stamping these; a restore through an
        # update must take them off, or an active system keeps an archive date.
        if system_data.is_active and not system.is_active:
            system.archived_at = None
            system.archived_by = None

        await self._apply_updates(system, system_data)

        return system

    async def delete_system(
        self,
        system_id: str,
        organization_id: str,
        archived_by: str,
    ) -> bool:
        """Soft-delete (archive) a facility system"""
        system = await self.get_system(system_id, organization_id)
        if not system:
            return False

        system.is_active = False
        system.archived_at = datetime.now(tz=timezone.utc)
        system.archived_by = archived_by

        await self.db.flush()

        return True

    # =========================================================================
    # Inspection Methods
    # =========================================================================

    async def list_inspections(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        inspection_type: Optional[str] = None,
        passed: Optional[bool] = None,
        after_date: Optional[date] = None,
        before_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityInspection]:
        """List facility inspections"""
        conditions = self._inspection_conditions(
            organization_id,
            facility_id=facility_id,
            inspection_type=inspection_type,
            passed=passed,
            after_date=after_date,
            before_date=before_date,
        )

        query = (
            select(FacilityInspection)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityInspection.inspection_date), desc(FacilityInspection.id)
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        items = list(result.scalars().all())
        await self._attach_next_inspection_state(items, organization_id)
        return items

    async def page_inspections(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        inspection_type: Optional[str] = None,
        result: Optional[str] = None,
        search: Optional[str] = None,
        due_within_days: Optional[int] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> Tuple[List[FacilityInspection], int]:
        """One page of inspections and the organization-wide match count.

        ``result`` is ``passed``, ``failed`` or ``pending`` (no result recorded
        yet). The list endpoint's ``passed`` filter cannot say "pending",
        because its ``None`` already means "no filter" (FAC2-5).

        ``due_within_days`` is the dashboard's "Inspections due" tile, through
        the same ``inspection_due_conditions``: its link carries
        ``dueWithin=30``.
        """
        conditions = self._inspection_conditions(
            organization_id, facility_id=facility_id, inspection_type=inspection_type
        )
        if due_within_days is not None:
            today = await resolve_org_today(self.db, organization_id)
            conditions.extend(
                self.inspection_due_conditions(organization_id, today, due_within_days)
            )
        if result == "passed":
            conditions.append(FacilityInspection.passed.is_(True))
        elif result == "failed":
            conditions.append(FacilityInspection.passed.is_(False))
        elif result == "pending":
            conditions.append(FacilityInspection.passed.is_(None))
        if search:
            pattern = like_pattern(search)
            conditions.append(
                or_(
                    FacilityInspection.title.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    FacilityInspection.inspector_name.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    FacilityInspection.inspector_organization.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                )
            )
        total = (
            await self.db.scalar(
                select(func.count(FacilityInspection.id)).where(and_(*conditions))
            )
            or 0
        )
        rows = await self.db.execute(
            select(FacilityInspection)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityInspection.inspection_date), desc(FacilityInspection.id)
            )
            .offset(skip)
            .limit(limit)
        )
        items = list(rows.scalars().all())
        await self._attach_next_inspection_state(items, organization_id)
        return items, total

    @staticmethod
    def _inspection_superseded(today: date):
        """Whether a later inspection of the same type was held there.

        The newest inspection of a type decides when the next is due, so an
        inspection done early retires the date it was done ahead of (owner
        decision 2026-12-16, FAC2-11). One entered ahead of its own date has
        not been held yet and retires nothing.
        """
        later = aliased(FacilityInspection)
        return (
            select(later.id)
            .where(
                later.organization_id == FacilityInspection.organization_id,
                later.facility_id == FacilityInspection.facility_id,
                later.inspection_type == FacilityInspection.inspection_type,
                later.inspection_date <= today,
                or_(
                    later.inspection_date > FacilityInspection.inspection_date,
                    and_(
                        later.inspection_date == FacilityInspection.inspection_date,
                        or_(
                            later.created_at > FacilityInspection.created_at,
                            and_(
                                later.created_at == FacilityInspection.created_at,
                                later.id > FacilityInspection.id,
                            ),
                        ),
                    ),
                ),
            )
            .correlate(FacilityInspection)
            .exists()
        )

    @classmethod
    def inspection_due_conditions(
        cls, organization_id: str, today: date, days: int
    ) -> list:
        """Next inspections due by ``today + days``, missed ones included.

        The one definition behind the main dashboard's "Inspections due" tile,
        the facilities dashboard's card and preview, and the inspections
        list's ``due_within_days`` filter that both open. ``days=-1`` selects
        only the missed ones. An archived facility's next inspection is not
        work anybody owes (FAC2-7).
        """
        return [
            FacilityInspection.organization_id == organization_id,
            FacilityInspection.next_inspection_date <= today + timedelta(days=days),
            FacilityInspection.facility_id.in_(
                cls._active_facility_ids(organization_id)
            ),
            ~cls._inspection_superseded(today),
        ]

    async def _attach_next_inspection_state(
        self, inspections: List[FacilityInspection], organization_id: str
    ) -> None:
        """Set what the response reports about each row's next inspection."""
        dated = [i.id for i in inspections if i.next_inspection_date]
        superseded: set[str] = set()
        today = date.min
        if dated:
            today = await resolve_org_today(self.db, organization_id)
            rows = await self.db.execute(
                select(FacilityInspection.id).where(
                    FacilityInspection.id.in_(dated),
                    FacilityInspection.organization_id == organization_id,
                    self._inspection_superseded(today),
                )
            )
            superseded = set(rows.scalars().all())
        for inspection in inspections:
            setattr(
                inspection,
                "next_inspection_superseded",
                inspection.id in superseded,
            )
            setattr(
                inspection,
                "next_inspection_overdue",
                inspection.next_inspection_date is not None
                and inspection.next_inspection_date < today
                and inspection.id not in superseded,
            )

    @staticmethod
    def _active_facility_ids(organization_id: str):
        return select(Facility.id).where(
            Facility.organization_id == organization_id,
            Facility.is_archived.is_(False),
        )

    @staticmethod
    def _inspection_conditions(
        organization_id: str,
        facility_id: Optional[str] = None,
        inspection_type: Optional[str] = None,
        passed: Optional[bool] = None,
        after_date: Optional[date] = None,
        before_date: Optional[date] = None,
    ) -> list:
        conditions = [FacilityInspection.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityInspection.facility_id == str(facility_id))
        if inspection_type:
            conditions.append(FacilityInspection.inspection_type == inspection_type)
        if passed is not None:
            conditions.append(FacilityInspection.passed == passed)
        if after_date:
            conditions.append(FacilityInspection.inspection_date >= after_date)
        if before_date:
            conditions.append(FacilityInspection.inspection_date <= before_date)
        return conditions

    async def get_inspection(
        self, inspection_id: str, organization_id: str
    ) -> Optional[FacilityInspection]:
        """Get facility inspection by ID"""
        result = await self.db.execute(
            select(FacilityInspection)
            .where(FacilityInspection.id == inspection_id)
            .where(FacilityInspection.organization_id == str(organization_id))
        )
        facility_inspection: Optional[FacilityInspection] = result.scalar_one_or_none()
        if facility_inspection:
            await self._attach_next_inspection_state(
                [facility_inspection], organization_id
            )
        return facility_inspection

    async def create_inspection(
        self,
        inspection_data: FacilityInspectionCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityInspection:
        """Create a facility inspection"""
        # Verify facility exists
        facility = await self.get_facility(
            inspection_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        dump = inspection_data.model_dump()

        inspection = FacilityInspection(
            organization_id=organization_id,
            created_by=created_by,
            **dump,
        )

        _check_date_order(inspection)
        self.db.add(inspection)
        await self.db.commit()
        await self.db.refresh(inspection)
        await self._attach_next_inspection_state([inspection], organization_id)

        return inspection

    async def update_inspection(
        self,
        inspection_id: str,
        inspection_data: FacilityInspectionUpdate,
        organization_id: str,
    ) -> Optional[FacilityInspection]:
        """Update facility inspection"""
        inspection = await self.get_inspection(inspection_id, organization_id)
        if not inspection:
            return None

        update_data = inspection_data.model_dump(exclude_unset=True)
        await self._resolve_facility_move(
            update_data, inspection.facility_id, organization_id
        )

        apply_updates(inspection, update_data)
        _check_date_order(inspection, update_data)

        await self.db.commit()
        await self.db.refresh(inspection)
        await self._attach_next_inspection_state([inspection], organization_id)

        return inspection

    async def delete_inspection(self, inspection_id: str, organization_id: str) -> bool:
        """Delete facility inspection"""
        inspection = await self.get_inspection(inspection_id, organization_id)
        if not inspection:
            return False

        await self.db.delete(inspection)
        await self.db.flush()

        return True

    # =========================================================================
    # Utility Account Methods
    # =========================================================================

    async def list_utility_accounts(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        utility_type: Optional[str] = None,
        is_active: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityUtilityAccount]:
        """List utility accounts"""
        conditions = [FacilityUtilityAccount.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityUtilityAccount.facility_id == facility_id)
        if utility_type:
            conditions.append(FacilityUtilityAccount.utility_type == utility_type)
        if is_active is not None:
            conditions.append(FacilityUtilityAccount.is_active == is_active)

        query = (
            select(FacilityUtilityAccount)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityUtilityAccount.created_at), desc(FacilityUtilityAccount.id)
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_utility_account(
        self, account_id: str, organization_id: str
    ) -> Optional[FacilityUtilityAccount]:
        """Get utility account by ID"""
        result = await self.db.execute(
            select(FacilityUtilityAccount)
            .where(FacilityUtilityAccount.id == account_id)
            .where(FacilityUtilityAccount.organization_id == organization_id)
        )
        facility_utility_account: Optional[FacilityUtilityAccount] = (
            result.scalar_one_or_none()
        )
        return facility_utility_account

    async def create_utility_account(
        self,
        account_data: FacilityUtilityAccountCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityUtilityAccount:
        """Create a utility account"""
        # Verify facility exists
        facility = await self.get_facility(
            account_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        account = FacilityUtilityAccount(
            organization_id=organization_id,
            created_by=created_by,
            **account_data.model_dump(),
        )

        self.db.add(account)
        await self.db.commit()
        await self.db.refresh(account)

        return account

    async def update_utility_account(
        self,
        account_id: str,
        account_data: FacilityUtilityAccountUpdate,
        organization_id: str,
    ) -> Optional[FacilityUtilityAccount]:
        """Update utility account"""
        account = await self.get_utility_account(account_id, organization_id)
        if not account:
            return None

        await self._assert_facility_in_org(account_data.facility_id, organization_id)
        await self._apply_updates(account, account_data)

        return account

    async def delete_utility_account(
        self, account_id: str, organization_id: str
    ) -> bool:
        """Delete utility account"""
        account = await self.get_utility_account(account_id, organization_id)
        if not account:
            return False

        await self.db.delete(account)
        await self.db.flush()

        return True

    # =========================================================================
    # Utility Reading Methods
    # =========================================================================

    async def list_utility_readings(
        self,
        organization_id: str,
        utility_account_id: Optional[str] = None,
        after_date: Optional[date] = None,
        before_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityUtilityReading]:
        """List utility readings"""
        conditions = [FacilityUtilityReading.organization_id == organization_id]

        if utility_account_id:
            conditions.append(
                FacilityUtilityReading.utility_account_id == utility_account_id
            )
        if after_date:
            conditions.append(FacilityUtilityReading.reading_date >= after_date)
        if before_date:
            conditions.append(FacilityUtilityReading.reading_date <= before_date)

        query = (
            select(FacilityUtilityReading)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityUtilityReading.reading_date),
                desc(FacilityUtilityReading.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_utility_reading(
        self, reading_id: str, organization_id: str
    ) -> Optional[FacilityUtilityReading]:
        """Get utility reading by ID"""
        result = await self.db.execute(
            select(FacilityUtilityReading)
            .where(FacilityUtilityReading.id == reading_id)
            .where(FacilityUtilityReading.organization_id == organization_id)
        )
        facility_utility_reading: Optional[FacilityUtilityReading] = (
            result.scalar_one_or_none()
        )
        return facility_utility_reading

    async def create_utility_reading(
        self,
        reading_data: FacilityUtilityReadingCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityUtilityReading:
        """Create a utility reading"""
        # Verify utility account exists and belongs to org
        account = await self.get_utility_account(
            reading_data.utility_account_id, organization_id
        )
        if not account:
            raise ValueError("Invalid utility account")

        reading = FacilityUtilityReading(
            organization_id=organization_id,
            created_by=created_by,
            **reading_data.model_dump(),
        )

        _check_date_order(reading)
        self.db.add(reading)
        await self.db.commit()
        await self.db.refresh(reading)

        return reading

    async def update_utility_reading(
        self,
        reading_id: str,
        reading_data: FacilityUtilityReadingUpdate,
        organization_id: str,
    ) -> Optional[FacilityUtilityReading]:
        """Update a utility reading"""
        reading = await self.get_utility_reading(reading_id, organization_id)
        if not reading:
            return None

        # (FacilityUtilityReadingUpdate exposes no utility_account_id, so a
        # reading cannot be re-parented — no FK to re-validate here.)
        await self._apply_updates(reading, reading_data)

        return reading

    async def delete_utility_reading(
        self, reading_id: str, organization_id: str
    ) -> bool:
        """Delete utility reading"""
        reading = await self.get_utility_reading(reading_id, organization_id)
        if not reading:
            return False

        await self.db.delete(reading)
        await self.db.flush()

        return True

    # =========================================================================
    # Access Key Methods
    # =========================================================================

    async def list_access_keys(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        key_type: Optional[str] = None,
        is_active: Optional[bool] = None,
        assigned_to_user_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityAccessKey]:
        """List facility access keys"""
        conditions = [FacilityAccessKey.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityAccessKey.facility_id == facility_id)
        if key_type:
            conditions.append(FacilityAccessKey.key_type == key_type)
        if is_active is not None:
            conditions.append(FacilityAccessKey.is_active == is_active)
        if assigned_to_user_id:
            conditions.append(
                FacilityAccessKey.assigned_to_user_id == assigned_to_user_id
            )

        query = (
            select(FacilityAccessKey)
            .where(and_(*conditions))
            .order_by(desc(FacilityAccessKey.created_at), desc(FacilityAccessKey.id))
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_access_key(
        self, key_id: str, organization_id: str
    ) -> Optional[FacilityAccessKey]:
        """Get access key by ID"""
        result = await self.db.execute(
            select(FacilityAccessKey)
            .where(FacilityAccessKey.id == key_id)
            .where(FacilityAccessKey.organization_id == organization_id)
        )
        facility_access_key: Optional[FacilityAccessKey] = result.scalar_one_or_none()
        return facility_access_key

    async def create_access_key(
        self,
        key_data: FacilityAccessKeyCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityAccessKey:
        """Create an access key"""
        # Verify facility exists
        facility = await self.get_facility(
            key_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        # FAC-3 (XC-1): assigned_to_user_id is client-supplied and optional —
        # validate it is in-org so a key isn't assigned to a foreign member.
        await assert_in_org(
            self.db,
            User,
            getattr(key_data, "assigned_to_user_id", None),
            organization_id,
            allow_none=True,
            label="member",
        )

        key = FacilityAccessKey(
            organization_id=organization_id,
            created_by=created_by,
            **key_data.model_dump(),
        )

        _check_date_order(key)
        self.db.add(key)
        await self.db.commit()
        await self.db.refresh(key)

        return key

    async def update_access_key(
        self,
        key_id: str,
        key_data: FacilityAccessKeyUpdate,
        organization_id: str,
    ) -> Optional[FacilityAccessKey]:
        """Update access key"""
        key = await self.get_access_key(key_id, organization_id)
        if not key:
            return None

        # FAC-3 (XC-1): validate a reassigned member id is in-org before it is
        # applied via _apply_updates.
        if "assigned_to_user_id" in key_data.model_dump(exclude_unset=True):
            await assert_in_org(
                self.db,
                User,
                key_data.assigned_to_user_id,
                organization_id,
                allow_none=True,
                label="member",
            )

        await self._assert_facility_in_org(key_data.facility_id, organization_id)
        await self._apply_updates(key, key_data)

        return key

    async def delete_access_key(self, key_id: str, organization_id: str) -> bool:
        """Delete access key"""
        key = await self.get_access_key(key_id, organization_id)
        if not key:
            return False

        await self.db.delete(key)
        await self.db.flush()

        return True

    # =========================================================================
    # Room Methods
    # =========================================================================

    async def list_rooms(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        room_type: Optional[str] = None,
        floor: Optional[int] = None,
        is_active: Optional[bool] = None,
        parent_room_id: Optional[str] = None,
        top_level_only: bool = False,
        skip: int = 0,
        limit: int = 100,
        include_display_codes: bool = True,
    ) -> List[FacilityRoom]:
        """List facility rooms.

        Returns the flat set by default — including nested rooms — so callers
        can assemble the tree themselves. ``parent_room_id`` narrows to one
        room's direct children; ``top_level_only`` to rooms that sit directly
        on the facility.

        ``include_display_codes=False`` skips attaching kiosk display codes —
        they are bearer credentials for the public kiosk endpoints, so read
        endpoints must withhold them from callers the shared
        ``can_view_kiosk_display_codes`` check rejects.
        """
        conditions = [FacilityRoom.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityRoom.facility_id == facility_id)
        if room_type:
            conditions.append(FacilityRoom.room_type == room_type)
        if floor is not None:
            conditions.append(FacilityRoom.floor == floor)
        if is_active is not None:
            conditions.append(FacilityRoom.is_active == is_active)
        if parent_room_id:
            conditions.append(FacilityRoom.parent_room_id == parent_room_id)
        elif top_level_only:
            conditions.append(FacilityRoom.parent_room_id.is_(None))

        query = (
            select(FacilityRoom)
            .where(and_(*conditions))
            .order_by(desc(FacilityRoom.created_at), desc(FacilityRoom.id))
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        rooms = list(result.scalars().all())
        if include_display_codes:
            await self._attach_display_codes(rooms, organization_id)
        return rooms

    async def get_room(
        self,
        room_id: str,
        organization_id: str,
        include_display_codes: bool = True,
    ) -> Optional[FacilityRoom]:
        """Get room by ID"""
        result = await self.db.execute(
            select(FacilityRoom)
            .where(FacilityRoom.id == room_id)
            .where(FacilityRoom.organization_id == organization_id)
        )
        room: Optional[FacilityRoom] = result.scalar_one_or_none()
        if room and include_display_codes:
            await self._attach_display_codes([room], organization_id)
        return room

    async def _attach_display_codes(
        self, rooms: List[FacilityRoom], organization_id: str
    ) -> None:
        """Attach each room's linked Location kiosk display code.

        Rooms sync to Location records (see _sync_room_location) which own
        the public display code. FacilityRoomResponse serializes the
        transient ``display_code`` attribute set here.
        """
        if not rooms:
            return
        result = await self.db.execute(
            select(Location.facility_room_id, Location.display_code).where(
                Location.facility_room_id.in_([room.id for room in rooms]),
                Location.organization_id == organization_id,
            )
        )
        codes = {row.facility_room_id: row.display_code for row in result}
        for room in rooms:
            room.display_code = codes.get(room.id)

    async def _room_descendants(
        self, room_id: str, organization_id: str
    ) -> Tuple[set, int]:
        """Walk down from a room.

        Returns ``(descendant_ids, height)`` where height counts the room
        itself as 1, so a room with one level of sub-rooms has height 2. Used
        to reject a move that would put a room inside its own subtree, and to
        keep the resulting tree within MAX_ROOM_NESTING_DEPTH.
        """
        descendants: set = set()
        frontier = [room_id]
        height = 1

        # Bounded by the nesting cap plus slack, so data that predates the cap
        # (or a cycle written by an older code path) can't spin here forever.
        while frontier and height <= MAX_ROOM_NESTING_DEPTH * 2:
            result = await self.db.execute(
                select(FacilityRoom.id).where(
                    FacilityRoom.parent_room_id.in_(frontier),
                    FacilityRoom.organization_id == organization_id,
                )
            )
            children = [
                child_id
                for child_id in result.scalars().all()
                if child_id != room_id and child_id not in descendants
            ]
            if not children:
                break
            descendants.update(children)
            frontier = children
            height += 1

        return descendants, height

    async def _room_depth(self, room_id: str, organization_id: str) -> int:
        """Count levels from the facility's top level down to this room.

        A room sitting directly on the facility is at depth 1.
        """
        depth = 1
        current_id = room_id
        seen = {room_id}

        while depth <= MAX_ROOM_NESTING_DEPTH * 2:
            result = await self.db.execute(
                select(FacilityRoom.parent_room_id).where(
                    FacilityRoom.id == current_id,
                    FacilityRoom.organization_id == organization_id,
                )
            )
            parent_id = result.scalar_one_or_none()
            if not parent_id or parent_id in seen:
                break
            seen.add(parent_id)
            current_id = parent_id
            depth += 1

        return depth

    async def _lock_facility_rooms(
        self, facility_id: str, organization_id: str
    ) -> None:
        """Lock the facility row so room moves inside it are decided one at a
        time (FAC2-35)."""
        await self.db.execute(
            select(Facility.id)
            .where(Facility.id == str(facility_id))
            .where(Facility.organization_id == str(organization_id))
            .with_for_update()
        )

    async def _locked_ancestor_ids(self, room_id: str, organization_id: str) -> set:
        """The room and every room above it, read with locking reads.

        Walks up by primary key, so each read locks one existing row and no
        range. Bounded like the other walks, for a cycle an older code path
        may have written.
        """
        ancestors = {room_id}
        current_id = room_id
        for _ in range(MAX_ROOM_NESTING_DEPTH * 2):
            result = await self.db.execute(
                select(FacilityRoom.parent_room_id)
                .where(
                    FacilityRoom.id == current_id,
                    FacilityRoom.organization_id == organization_id,
                )
                .with_for_update()
            )
            parent_id = result.scalar_one_or_none()
            if not parent_id or parent_id in ancestors:
                break
            ancestors.add(parent_id)
            current_id = parent_id
        return ancestors

    async def _assert_parent_room_valid(
        self,
        parent_room_id: Optional[str],
        organization_id: str,
        facility_id: str,
        room_id: Optional[str] = None,
    ) -> None:
        """Validate a client-supplied parent room before nesting under it.

        Guards the four ways nesting goes wrong: a parent in another org
        (XC-1), a parent in another facility (which would put a room in two
        buildings at once), a cycle, and a tree deeper than the cap.
        ``room_id`` is None on create, where there is no subtree yet.
        """
        if not parent_room_id:
            return

        if room_id and parent_room_id == room_id:
            raise ValueError("A room cannot be placed inside itself")

        parent = await self.get_room(parent_room_id, organization_id)
        if not parent:
            raise ValueError("Invalid parent room")

        if parent.facility_id != facility_id:
            raise ValueError(
                "A room can only be nested inside another room in the same facility"
            )

        subtree_height = 1
        if room_id:
            descendant_ids, subtree_height = await self._room_descendants(
                room_id, organization_id
            )
            if parent_room_id in descendant_ids:
                raise ValueError(
                    "A room cannot be placed inside one of its own sub-rooms"
                )
            # FAC2-35 (pitfall #27): the walk above answers from this
            # transaction's snapshot, so a move another request committed a
            # moment ago -- the parent put under this room -- is invisible to
            # it, and both moves pass. The facility row serializes moves in
            # one building (a parent must be in the same facility), and the
            # walk up from the parent is a locking read of primary keys, which
            # sees the latest commit without taking range locks.
            await self._lock_facility_rooms(facility_id, organization_id)
            if room_id in await self._locked_ancestor_ids(
                parent_room_id, organization_id
            ):
                raise ValueError(
                    "A room cannot be placed inside one of its own sub-rooms"
                )

        parent_depth = await self._room_depth(parent_room_id, organization_id)
        if parent_depth + subtree_height > MAX_ROOM_NESTING_DEPTH:
            raise ValueError(
                f"Rooms can only be nested {MAX_ROOM_NESTING_DEPTH} levels deep"
            )

    async def create_room(
        self,
        room_data: FacilityRoomCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityRoom:
        """Create a facility room and a linked Location for cross-module use."""
        # Verify facility exists
        facility = await self.get_facility(
            room_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        await self._assert_parent_room_valid(
            room_data.parent_room_id, organization_id, room_data.facility_id
        )

        room = FacilityRoom(
            organization_id=organization_id,
            created_by=created_by,
            **room_data.model_dump(),
        )

        self.db.add(room)
        await self.db.flush()

        # Create a Location so this room appears in Events, Storage, etc.
        await self._sync_room_location(room, facility, organization_id, created_by)

        await self.db.commit()
        await self.db.refresh(room)

        return room

    async def update_room(
        self,
        room_id: str,
        room_data: FacilityRoomUpdate,
        organization_id: str,
        updated_by: Optional[str] = None,
    ) -> Optional[FacilityRoom]:
        """Update room and its linked Location."""
        room = await self.get_room(room_id, organization_id)
        if not room:
            return None

        await self._assert_facility_in_org(room_data.facility_id, organization_id)

        update_data = room_data.model_dump(exclude_unset=True)

        target_facility_id = update_data.get("facility_id") or room.facility_id
        facility_changed = target_facility_id != room.facility_id
        # Re-validate nesting when either side of the relationship moves. A
        # facility change alone can invalidate an untouched parent, which now
        # sits in a different building.
        if "parent_room_id" in update_data or facility_changed:
            await self._assert_parent_room_valid(
                update_data.get("parent_room_id", room.parent_room_id),
                organization_id,
                target_facility_id,
                room_id=room.id,
            )

        # A rename, a building change, or a reparent rewrites the linked
        # Location name of every room underneath this one, since those names
        # carry the containment path (see _room_location_name) — moving a room
        # under a different parent changes every descendant's path even though
        # nothing else about them moved.
        name_changed = "name" in update_data and update_data["name"] != room.name
        parent_changed = (
            "parent_room_id" in update_data
            and update_data["parent_room_id"] != room.parent_room_id
        )
        descendant_ids: set = set()
        if facility_changed or name_changed or parent_changed:
            descendant_ids, _ = await self._room_descendants(room.id, organization_id)

        # apply_updates rather than a bare setattr loop: a null against a NOT
        # NULL column (name, facility_id) becomes a 400 instead of a
        # flush-time IntegrityError, and tenancy columns stay off-limits.
        apply_updates(room, update_data, skip={"id", "organization_id"})

        if updated_by:
            room.updated_by = updated_by

        # Sync the linked Location (name, capacity, active state, etc.)
        facility = await self.get_facility(
            room.facility_id, organization_id, include_relations=False
        )
        if facility:
            await self._sync_room_location(room, facility, organization_id)
            if descendant_ids:
                await self._resync_descendant_locations(
                    descendant_ids,
                    facility,
                    organization_id,
                    move_to_facility=facility_changed,
                )

        await self.db.commit()
        await self.db.refresh(room)

        return room

    async def _resync_descendant_locations(
        self,
        descendant_ids: set,
        facility: Facility,
        organization_id: str,
        move_to_facility: bool = False,
    ) -> None:
        """Refresh the linked Locations of a moved or renamed room's subtree.

        When the room itself changes buildings the whole subtree goes with it:
        a storage closet cannot stay behind in the old station because its
        parent moved.
        """
        result = await self.db.execute(
            select(FacilityRoom).where(
                FacilityRoom.id.in_(descendant_ids),
                FacilityRoom.organization_id == organization_id,
            )
        )
        for descendant in result.scalars().all():
            if move_to_facility:
                descendant.facility_id = facility.id
            await self._sync_room_location(descendant, facility, organization_id)

    async def _resync_facility_locations(
        self, facility: Facility, organization_id: str
    ) -> None:
        """Carry a facility's own change through to its rooms' Locations.

        Renames, address changes, archiving and restoring (owner decision
        2026-12-16, FAC2-13). Only rooms that have a Location: one without is
        given it when the room is next saved, as before.
        """
        result = await self.db.execute(
            select(FacilityRoom)
            .join(Location, Location.facility_room_id == FacilityRoom.id)
            .where(
                FacilityRoom.facility_id == facility.id,
                FacilityRoom.organization_id == organization_id,
                Location.organization_id == organization_id,
            )
            .order_by(FacilityRoom.id)
        )
        for room in result.scalars().unique().all():
            await self._sync_room_location(room, facility, organization_id)

    async def delete_room(self, room_id: str, organization_id: str) -> bool:
        """Delete room, and delete or deactivate its linked Location.

        Sub-rooms are kept and re-parented onto the deleted room's own parent
        (or to the facility's top level). Deleting the volunteer office must
        not take the quartermaster's storage — and whatever is stored in it —
        down with it.

        The linked Location follows ``LocationService.remove_location``: when
        events, event templates or apparatus still reference it, it is
        deactivated and kept, so they do not lose where they happened. Raises
        ``LocationInUseError`` if a reference appeared mid-delete.
        """
        room = await self.get_room(room_id, organization_id)
        if not room:
            return False

        # Read off the instance before the delete expires it.
        facility_id = room.facility_id
        grandparent_id = room.parent_room_id

        # Same lock a room move takes before it re-parents, so re-parenting
        # the children here and a concurrent move are serialized in one order
        # rather than each holding a room row the other waits on.
        await self._lock_facility_rooms(facility_id, organization_id)

        descendant_ids, _ = await self._room_descendants(room_id, organization_id)

        await self.db.execute(
            update(FacilityRoom)
            .where(
                FacilityRoom.parent_room_id == room_id,
                FacilityRoom.organization_id == organization_id,
            )
            .values(parent_room_id=grandparent_id)
            .execution_options(synchronize_session=False)
        )

        # The room's FK on the Location is SET NULL, so nothing removes the
        # Location for us; the shared rule decides between delete and keep.
        result = await self.db.execute(
            select(Location).where(
                Location.facility_room_id == room_id,
                Location.organization_id == organization_id,
            )
        )
        linked_location = result.scalar_one_or_none()
        if linked_location:
            await LocationService(self.db).remove_location(linked_location)

        await self.db.delete(room)
        try:
            await self.db.flush()
        except IntegrityError:
            await self.db.rollback()
            raise LocationInUseError()

        # The subtree's Location names embed the path that just lost a level.
        if descendant_ids:
            facility = await self.get_facility(
                facility_id, organization_id, include_relations=False
            )
            if facility:
                await self._resync_descendant_locations(
                    descendant_ids, facility, organization_id
                )

        await self.db.flush()

        return True

    async def _room_location_name(
        self,
        room: FacilityRoom,
        facility: Facility,
        organization_id: str,
    ) -> str:
        """Name for a room's linked Location, innermost space first.

        Top-level rooms keep the original "Room — Facility" shape; a nested
        room names the space that contains it, so an events location picker
        can tell the volunteer office's storage from the apparatus bay's.
        """
        parts = [room.name]
        parent_id = room.parent_room_id
        seen = {room.id}

        while (
            parent_id and parent_id not in seen and len(parts) < MAX_ROOM_NESTING_DEPTH
        ):
            result = await self.db.execute(
                select(FacilityRoom.name, FacilityRoom.parent_room_id).where(
                    FacilityRoom.id == parent_id,
                    FacilityRoom.organization_id == organization_id,
                )
            )
            ancestor = result.first()
            if not ancestor:
                break
            seen.add(parent_id)
            parts.append(ancestor.name)
            parent_id = ancestor.parent_room_id

        parts.append(facility.name)
        # locations.name is String(200); a deep path plus a long facility name
        # can outrun it, and MySQL would reject the insert outright.
        return " — ".join(parts)[:200]

    async def _sync_room_location(
        self,
        room: FacilityRoom,
        facility: Facility,
        organization_id: str,
        created_by: Optional[str] = None,
    ) -> None:
        """Create or update a Location record linked to a FacilityRoom.

        This makes rooms available to Events (location picker), Storage,
        and any other module that uses the Location model.
        """
        result = await self.db.execute(
            select(Location).where(
                Location.facility_room_id == room.id,
                Location.organization_id == organization_id,
            )
        )
        location = result.scalar_one_or_none()

        # The room can change buildings (on its own, or carried along when the
        # room containing it moves); the Location has to follow, or it keeps
        # pointing at the facility the room just left.
        # locations.building is shorter than a facility's name.
        building = facility.name[: Location.building.type.length]
        values: dict[str, Any] = {
            "facility_id": facility.id,
            "building": building,
            "floor": str(room.floor) if room.floor is not None else None,
            "room_number": room.room_number,
            "capacity": room.capacity,
            "address": facility.address_line1,
            "city": facility.city,
            "state": facility.state,
            "zip": facility.zip_code,
            # An archived building's rooms are not offered for new events or
            # storage; restoring it brings back those that were active.
            "is_active": room.is_active and not facility.is_archived,
        }
        if location is None:
            from app.core.utils import generate_display_code, generate_uuid

            values.update(
                id=generate_uuid(),
                facility_room_id=room.id,
                description=room.description,
                display_code=generate_display_code(length=8),
                created_by=created_by,
            )

        # Two rooms of one name in one building are ordinary, but their
        # locations may not share a name there (LOC-41's unique key), so the
        # later one is numbered rather than the save refused — including when
        # two saves race for the name.
        await save_system_named_location(
            self.db,
            organization_id,
            await self._room_location_name(room, facility, organization_id),
            building,
            location,
            values,
        )

    # =========================================================================
    # Emergency Contact Methods
    # =========================================================================

    async def list_emergency_contacts(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        contact_type: Optional[str] = None,
        is_active: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityEmergencyContact]:
        """List facility emergency contacts"""
        conditions = [FacilityEmergencyContact.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityEmergencyContact.facility_id == facility_id)
        if contact_type:
            conditions.append(FacilityEmergencyContact.contact_type == contact_type)
        if is_active is not None:
            conditions.append(FacilityEmergencyContact.is_active == is_active)

        query = (
            select(FacilityEmergencyContact)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityEmergencyContact.created_at),
                desc(FacilityEmergencyContact.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_emergency_contact(
        self,
        contact_id: str,
        organization_id: str,
        for_update: bool = False,
    ) -> Optional[FacilityEmergencyContact]:
        """Get emergency contact by ID.

        ``for_update``: a locking read, for `update_emergency_contact`'s
        merge-then-validate name check (FAC-51). Two concurrent PATCHes each
        clearing a *different* name (company_name on one, contact_name on
        the other) can each load the row before either commits, so each
        sees the other field still set and passes the invariant check --
        then both commits land, leaving both fields NULL (Pitfall #27: a
        plain SELECT can still answer from a stale snapshot even under
        REPEATABLE READ). Locking the row here serializes the two requests
        so the second sees the first's committed write before it re-checks.
        The read path (the GET endpoint) and `delete_emergency_contact`
        never need this.
        """
        query = (
            select(FacilityEmergencyContact)
            .where(FacilityEmergencyContact.id == contact_id)
            .where(FacilityEmergencyContact.organization_id == organization_id)
        )
        if for_update:
            query = query.with_for_update(of=FacilityEmergencyContact)
        result = await self.db.execute(query)
        facility_emergency_contact: Optional[FacilityEmergencyContact] = (
            result.scalar_one_or_none()
        )
        return facility_emergency_contact

    async def create_emergency_contact(
        self,
        contact_data: FacilityEmergencyContactCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityEmergencyContact:
        """Create an emergency contact.

        ``created_by`` is accepted to match the endpoint's call and every
        sibling create method's signature, but is not stored:
        FacilityEmergencyContact has no created_by column.
        """
        # Verify facility exists
        facility = await self.get_facility(
            contact_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        contact = FacilityEmergencyContact(
            organization_id=organization_id,
            **contact_data.model_dump(),
        )

        self.db.add(contact)
        await self.db.commit()
        await self.db.refresh(contact)

        return contact

    async def update_emergency_contact(
        self,
        contact_id: str,
        contact_data: FacilityEmergencyContactUpdate,
        organization_id: str,
    ) -> Optional[FacilityEmergencyContact]:
        """Update emergency contact"""
        # for_update=True (FAC-57): this method's own name-invariant check
        # below is a merge-then-validate read of the row, and without the
        # lock two concurrent PATCHes each clearing a *different* name can
        # each pass it against a pre-commit snapshot of the other field
        # (Pitfall #27). Locking here serializes them.
        contact = await self.get_emergency_contact(
            contact_id, organization_id, for_update=True
        )
        if not contact:
            return None

        await self._assert_facility_in_org(contact_data.facility_id, organization_id)

        update_data = contact_data.model_dump(exclude_unset=True)
        apply_updates(contact, update_data)

        # FAC-51: apply_updates sets attributes directly on the ORM object,
        # bypassing FacilityEmergencyContactBase's "at least one name"
        # validator entirely (that validator only runs when a
        # FacilityEmergencyContact*schema* is constructed). Without this
        # check, clearing the only remaining name (e.g. company_name: null
        # on a company-only contact) would commit a row neither the create
        # schema nor the shipped form allows, and then 500 on every
        # subsequent read via FacilityEmergencyContactResponse's own
        # inherited validator rejecting that same row.
        if not (contact.company_name or contact.contact_name):
            raise ValueError("company_name or contact_name is required")

        await self.db.commit()
        await self.db.refresh(contact)

        return contact

    async def delete_emergency_contact(
        self, contact_id: str, organization_id: str
    ) -> bool:
        """Delete emergency contact"""
        contact = await self.get_emergency_contact(contact_id, organization_id)
        if not contact:
            return False

        await self.db.delete(contact)
        await self.db.flush()

        return True

    # =========================================================================
    # Shutoff Location Methods
    # =========================================================================

    async def list_shutoff_locations(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        shutoff_type: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityShutoffLocation]:
        """List facility shutoff locations"""
        conditions = [FacilityShutoffLocation.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityShutoffLocation.facility_id == facility_id)
        if shutoff_type:
            conditions.append(FacilityShutoffLocation.shutoff_type == shutoff_type)

        query = (
            select(FacilityShutoffLocation)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityShutoffLocation.created_at),
                desc(FacilityShutoffLocation.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_shutoff_location(
        self, location_id: str, organization_id: str
    ) -> Optional[FacilityShutoffLocation]:
        """Get shutoff location by ID"""
        result = await self.db.execute(
            select(FacilityShutoffLocation)
            .where(FacilityShutoffLocation.id == location_id)
            .where(FacilityShutoffLocation.organization_id == organization_id)
        )
        facility_shutoff_location: Optional[FacilityShutoffLocation] = (
            result.scalar_one_or_none()
        )
        return facility_shutoff_location

    async def create_shutoff_location(
        self,
        location_data: FacilityShutoffLocationCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityShutoffLocation:
        """Create a shutoff location"""
        # Verify facility exists
        facility = await self.get_facility(
            location_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        location = FacilityShutoffLocation(
            organization_id=organization_id,
            created_by=created_by,
            **location_data.model_dump(),
        )

        self.db.add(location)
        await self.db.commit()
        await self.db.refresh(location)

        return location

    async def update_shutoff_location(
        self,
        location_id: str,
        location_data: FacilityShutoffLocationUpdate,
        organization_id: str,
    ) -> Optional[FacilityShutoffLocation]:
        """Update shutoff location"""
        location = await self.get_shutoff_location(location_id, organization_id)
        if not location:
            return None

        await self._assert_facility_in_org(location_data.facility_id, organization_id)
        await self._apply_updates(location, location_data)

        return location

    async def delete_shutoff_location(
        self, location_id: str, organization_id: str
    ) -> bool:
        """Delete shutoff location"""
        location = await self.get_shutoff_location(location_id, organization_id)
        if not location:
            return False

        await self.db.delete(location)
        await self.db.flush()

        return True

    # =========================================================================
    # Capital Project Methods
    # =========================================================================

    async def list_capital_projects(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        project_type: Optional[str] = None,
        project_status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityCapitalProject]:
        """List capital projects"""
        conditions = [FacilityCapitalProject.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityCapitalProject.facility_id == facility_id)
        if project_type:
            conditions.append(FacilityCapitalProject.project_type == project_type)
        if project_status:
            conditions.append(FacilityCapitalProject.project_status == project_status)

        query = (
            select(FacilityCapitalProject)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityCapitalProject.created_at), desc(FacilityCapitalProject.id)
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_capital_project(
        self, project_id: str, organization_id: str
    ) -> Optional[FacilityCapitalProject]:
        """Get capital project by ID"""
        result = await self.db.execute(
            select(FacilityCapitalProject)
            .where(FacilityCapitalProject.id == project_id)
            .where(FacilityCapitalProject.organization_id == organization_id)
        )
        facility_capital_project: Optional[FacilityCapitalProject] = (
            result.scalar_one_or_none()
        )
        return facility_capital_project

    async def create_capital_project(
        self,
        project_data: FacilityCapitalProjectCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityCapitalProject:
        """Create a capital project"""
        # Verify facility exists
        facility = await self.get_facility(
            project_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        dump = project_data.model_dump()

        project = FacilityCapitalProject(
            organization_id=organization_id,
            created_by=created_by,
            **dump,
        )

        _check_date_order(project)
        self.db.add(project)
        await self.db.commit()
        await self.db.refresh(project)

        return project

    async def update_capital_project(
        self,
        project_id: str,
        project_data: FacilityCapitalProjectUpdate,
        organization_id: str,
    ) -> Optional[FacilityCapitalProject]:
        """Update capital project"""
        project = await self.get_capital_project(project_id, organization_id)
        if not project:
            return None

        await self._assert_facility_in_org(project_data.facility_id, organization_id)

        update_data = project_data.model_dump(exclude_unset=True)

        apply_updates(project, update_data)
        _check_date_order(project, update_data)

        await self.db.commit()
        await self.db.refresh(project)

        return project

    async def delete_capital_project(
        self, project_id: str, organization_id: str
    ) -> bool:
        """Delete capital project"""
        project = await self.get_capital_project(project_id, organization_id)
        if not project:
            return False

        await self.db.delete(project)
        await self.db.flush()

        return True

    # =========================================================================
    # Insurance Policy Methods
    # =========================================================================

    async def list_insurance_policies(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        policy_type: Optional[str] = None,
        is_active: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityInsurancePolicy]:
        """List insurance policies"""
        conditions = [FacilityInsurancePolicy.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityInsurancePolicy.facility_id == facility_id)
        if policy_type:
            conditions.append(FacilityInsurancePolicy.policy_type == policy_type)
        if is_active is not None:
            conditions.append(FacilityInsurancePolicy.is_active == is_active)

        query = (
            select(FacilityInsurancePolicy)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityInsurancePolicy.created_at),
                desc(FacilityInsurancePolicy.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_insurance_policy(
        self, policy_id: str, organization_id: str
    ) -> Optional[FacilityInsurancePolicy]:
        """Get insurance policy by ID"""
        result = await self.db.execute(
            select(FacilityInsurancePolicy)
            .where(FacilityInsurancePolicy.id == policy_id)
            .where(FacilityInsurancePolicy.organization_id == organization_id)
        )
        facility_insurance_policy: Optional[FacilityInsurancePolicy] = (
            result.scalar_one_or_none()
        )
        return facility_insurance_policy

    async def create_insurance_policy(
        self,
        policy_data: FacilityInsurancePolicyCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityInsurancePolicy:
        """Create an insurance policy"""
        # Verify facility exists
        facility = await self.get_facility(
            policy_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        dump = policy_data.model_dump()

        policy = FacilityInsurancePolicy(
            organization_id=organization_id,
            created_by=created_by,
            **dump,
        )

        _check_date_order(policy)
        self.db.add(policy)
        await self.db.commit()
        await self.db.refresh(policy)

        return policy

    async def update_insurance_policy(
        self,
        policy_id: str,
        policy_data: FacilityInsurancePolicyUpdate,
        organization_id: str,
    ) -> Optional[FacilityInsurancePolicy]:
        """Update insurance policy"""
        policy = await self.get_insurance_policy(policy_id, organization_id)
        if not policy:
            return None

        await self._assert_facility_in_org(policy_data.facility_id, organization_id)

        update_data = policy_data.model_dump(exclude_unset=True)

        apply_updates(policy, update_data)
        _check_date_order(policy, update_data)

        await self.db.commit()
        await self.db.refresh(policy)

        return policy

    async def delete_insurance_policy(
        self, policy_id: str, organization_id: str
    ) -> bool:
        """Delete insurance policy"""
        policy = await self.get_insurance_policy(policy_id, organization_id)
        if not policy:
            return False

        await self.db.delete(policy)
        await self.db.flush()

        return True

    # =========================================================================
    # Occupant Methods
    # =========================================================================

    async def list_occupants(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        is_active: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityOccupant]:
        """List facility occupants"""
        conditions = [FacilityOccupant.organization_id == organization_id]

        if facility_id:
            conditions.append(FacilityOccupant.facility_id == facility_id)
        if is_active is not None:
            conditions.append(FacilityOccupant.is_active == is_active)

        query = (
            select(FacilityOccupant)
            .where(and_(*conditions))
            .order_by(desc(FacilityOccupant.created_at), desc(FacilityOccupant.id))
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_occupant(
        self, occupant_id: str, organization_id: str
    ) -> Optional[FacilityOccupant]:
        """Get occupant by ID"""
        result = await self.db.execute(
            select(FacilityOccupant)
            .where(FacilityOccupant.id == occupant_id)
            .where(FacilityOccupant.organization_id == organization_id)
        )
        facility_occupant: Optional[FacilityOccupant] = result.scalar_one_or_none()
        return facility_occupant

    async def create_occupant(
        self,
        occupant_data: FacilityOccupantCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityOccupant:
        """Create an occupant"""
        # Verify facility exists
        facility = await self.get_facility(
            occupant_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        occupant = FacilityOccupant(
            organization_id=organization_id,
            created_by=created_by,
            **occupant_data.model_dump(),
        )

        _check_date_order(occupant)
        self.db.add(occupant)
        await self.db.commit()
        await self.db.refresh(occupant)

        return occupant

    async def update_occupant(
        self,
        occupant_id: str,
        occupant_data: FacilityOccupantUpdate,
        organization_id: str,
    ) -> Optional[FacilityOccupant]:
        """Update occupant"""
        occupant = await self.get_occupant(occupant_id, organization_id)
        if not occupant:
            return None

        await self._assert_facility_in_org(occupant_data.facility_id, organization_id)
        await self._apply_updates(occupant, occupant_data)

        return occupant

    async def delete_occupant(self, occupant_id: str, organization_id: str) -> bool:
        """Delete occupant"""
        occupant = await self.get_occupant(occupant_id, organization_id)
        if not occupant:
            return False

        await self.db.delete(occupant)
        await self.db.flush()

        return True

    # =========================================================================
    # Compliance Checklist Methods
    # =========================================================================

    @classmethod
    def compliance_due_conditions(
        cls, organization_id: str, today: date, days: int
    ) -> list:
        """Open checklists due by ``today + days``, missed ones included.

        The one definition behind the dashboard's "Compliance deadlines" tile
        and the list it opens. A deadline that passed with the checklist still
        open stays on both until it is completed (FAC2-11).
        """
        return [
            FacilityComplianceChecklist.organization_id == organization_id,
            FacilityComplianceChecklist.is_completed.is_(False),
            FacilityComplianceChecklist.due_date <= today + timedelta(days=days),
            FacilityComplianceChecklist.facility_id.in_(
                cls._active_facility_ids(organization_id)
            ),
        ]

    async def list_compliance_checklists(
        self,
        organization_id: str,
        facility_id: Optional[str] = None,
        compliance_type: Optional[str] = None,
        is_completed: Optional[bool] = None,
        due_within_days: Optional[int] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityComplianceChecklist]:
        """List compliance checklists

        ``due_within_days`` is the dashboard's "Compliance deadlines" tile,
        through the same ``compliance_due_conditions``.
        """
        conditions = [FacilityComplianceChecklist.organization_id == organization_id]
        if due_within_days is not None:
            today = await resolve_org_today(self.db, organization_id)
            conditions.extend(
                self.compliance_due_conditions(organization_id, today, due_within_days)
            )

        if facility_id:
            conditions.append(FacilityComplianceChecklist.facility_id == facility_id)
        if compliance_type:
            conditions.append(
                FacilityComplianceChecklist.compliance_type == compliance_type
            )
        if is_completed is not None:
            conditions.append(FacilityComplianceChecklist.is_completed == is_completed)

        query = (
            select(FacilityComplianceChecklist)
            .where(and_(*conditions))
            .order_by(
                desc(FacilityComplianceChecklist.created_at),
                desc(FacilityComplianceChecklist.id),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_compliance_checklist(
        self, checklist_id: str, organization_id: str
    ) -> Optional[FacilityComplianceChecklist]:
        """Get compliance checklist by ID with items"""
        result = await self.db.execute(
            select(FacilityComplianceChecklist)
            .where(FacilityComplianceChecklist.id == checklist_id)
            .where(FacilityComplianceChecklist.organization_id == organization_id)
            .options(selectinload(FacilityComplianceChecklist.items))
        )
        facility_compliance_checklist: Optional[FacilityComplianceChecklist] = (
            result.scalar_one_or_none()
        )
        return facility_compliance_checklist

    async def create_compliance_checklist(
        self,
        checklist_data: FacilityComplianceChecklistCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityComplianceChecklist:
        """Create a compliance checklist"""
        # Verify facility exists
        facility = await self.get_facility(
            checklist_data.facility_id, organization_id, include_relations=False
        )
        if not facility:
            raise ValueError("Invalid facility")

        checklist = FacilityComplianceChecklist(
            organization_id=organization_id,
            created_by=created_by,
            **checklist_data.model_dump(),
        )

        self.db.add(checklist)
        await self.db.commit()
        await self.db.refresh(checklist)

        return checklist

    async def update_compliance_checklist(
        self,
        checklist_id: str,
        checklist_data: FacilityComplianceChecklistUpdate,
        organization_id: str,
        updated_by: str,
    ) -> Optional[FacilityComplianceChecklist]:
        """Update compliance checklist"""
        checklist = await self.get_compliance_checklist(checklist_id, organization_id)
        if not checklist:
            return None

        await self._assert_facility_in_org(checklist_data.facility_id, organization_id)

        # Stamped on each change of state, as a maintenance record is: a
        # reopened checklist must not keep saying who finished it and when.
        update_data = checklist_data.model_dump(exclude_unset=True)
        completing = update_data.get("is_completed")
        if completing and not checklist.is_completed:
            checklist.completed_by = updated_by
            if not update_data.get("completed_date"):
                update_data["completed_date"] = await resolve_org_today(
                    self.db, organization_id
                )
        elif completing is False:
            checklist.completed_by = None
            update_data["completed_date"] = None
        apply_updates(checklist, update_data)
        await self.db.commit()
        await self.db.refresh(checklist)

        return checklist

    async def delete_compliance_checklist(
        self, checklist_id: str, organization_id: str
    ) -> bool:
        """Delete compliance checklist"""
        checklist = await self.get_compliance_checklist(checklist_id, organization_id)
        if not checklist:
            return False

        await self.db.delete(checklist)
        await self.db.flush()

        return True

    # =========================================================================
    # Compliance Item Methods
    # =========================================================================

    async def list_compliance_items(
        self,
        organization_id: str,
        checklist_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[FacilityComplianceItem]:
        """List compliance items"""
        conditions = [FacilityComplianceItem.organization_id == organization_id]

        if checklist_id:
            conditions.append(FacilityComplianceItem.checklist_id == checklist_id)

        query = (
            select(FacilityComplianceItem)
            .where(and_(*conditions))
            # FAC-55: order by the caller's requested sort_order (stored as
            # item_number) rather than solely by created_at, now that
            # create/update actually store it (FAC-47/48). Items with no
            # sort_order sort last; created_at (descending, matching the
            # previous default) breaks ties among equal or missing values.
            .order_by(
                *nulls_last_asc(FacilityComplianceItem.item_number),
                desc(FacilityComplianceItem.created_at),
            )
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_compliance_item(
        self, item_id: str, organization_id: str
    ) -> Optional[FacilityComplianceItem]:
        """Get compliance item by ID"""
        result = await self.db.execute(
            select(FacilityComplianceItem)
            .where(FacilityComplianceItem.id == item_id)
            .where(FacilityComplianceItem.organization_id == organization_id)
        )
        facility_compliance_item: Optional[FacilityComplianceItem] = (
            result.scalar_one_or_none()
        )
        return facility_compliance_item

    async def create_compliance_item(
        self,
        checklist_id: str,
        item_data: FacilityComplianceItemCreate,
        organization_id: str,
        created_by: str,
    ) -> FacilityComplianceItem:
        """Create a compliance item under ``checklist_id`` (from the URL path).

        The path segment is authoritative, matching list_compliance_items'
        own explicit checklist_id parameter — any (now-unused) value on
        item_data.checklist_id is discarded rather than trusted, so a caller
        cannot attach an item to a different checklist than the one named in
        the URL by mismatching the two.

        ``created_by`` is accepted (and required) to match every sibling
        create method's signature and the endpoint's existing call, but is
        not stored: unlike its parent FacilityComplianceChecklist,
        FacilityComplianceItem has no created_by column — only the checklist
        as a whole tracks an author; individual checklist items don't.
        """
        # Verify checklist exists and belongs to org
        checklist = await self.get_compliance_checklist(checklist_id, organization_id)
        if not checklist:
            raise ValueError("Invalid compliance checklist")

        # sort_order is the schema's wire-level name (matching the frontend
        # contract); the model's column is still item_number.
        item_payload = item_data.model_dump(exclude={"checklist_id", "sort_order"})
        item = FacilityComplianceItem(
            organization_id=organization_id,
            checklist_id=checklist_id,
            item_number=item_data.sort_order,
            **item_payload,
        )

        self.db.add(item)
        await self.db.commit()
        await self.db.refresh(item)

        return item

    async def update_compliance_item(
        self,
        item_id: str,
        item_data: FacilityComplianceItemUpdate,
        organization_id: str,
    ) -> Optional[FacilityComplianceItem]:
        """Update compliance item"""
        item = await self.get_compliance_item(item_id, organization_id)
        if not item:
            return None

        # Mirror create_compliance_item: a reassigned checklist_id must be in-org.
        if item_data.checklist_id and not await self.get_compliance_checklist(
            item_data.checklist_id, organization_id
        ):
            raise ValueError("Invalid compliance checklist")

        # sort_order is the schema's wire-level name for the model's
        # item_number column (see create_compliance_item) -- apply_updates
        # would otherwise reject it as an unknown field.
        update_data = item_data.model_dump(exclude_unset=True)
        if "sort_order" in update_data:
            update_data["item_number"] = update_data.pop("sort_order")
        apply_updates(item, update_data)

        await self.db.commit()
        await self.db.refresh(item)

        return item

    async def delete_compliance_item(self, item_id: str, organization_id: str) -> bool:
        """Delete compliance item"""
        item = await self.get_compliance_item(item_id, organization_id)
        if not item:
            return False

        await self.db.delete(item)
        await self.db.flush()

        return True
