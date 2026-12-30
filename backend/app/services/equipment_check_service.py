"""
Equipment Check Service

Business logic for equipment check template management, shift equipment
check submissions, checklist resolution by position, and item history.
"""

import hashlib
import json
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import ColumnElement, and_
from sqlalchemy import delete as sa_delete
from sqlalchemy import distinct, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.core.config import settings
from app.core.database import async_session_factory
from app.core.utils import generate_uuid, list_within_detail_limit
from app.models.apparatus import (
    Apparatus,
    ApparatusEquipment,
    ApparatusMaintenance,
    ApparatusMaintenanceType,
    CheckItemDeployedLot,
    CheckItemTruckStock,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckBulkDeleteRequest,
    EquipmentCheckBulkRequest,
    EquipmentCheckTemplate,
    EquipmentCheckTemplateRevision,
    TemplateChangeLog,
)
from app.models.inventory import (
    InventoryCategory,
    InventoryItem,
    lot_key,
)
from app.models.inventory_stock_movement import StockMovementReason, note_stock_change
from app.models.training import (
    AssignmentStatus,
    Shift,
    ShiftAssignment,
    ShiftEquipmentCheck,
    ShiftEquipmentCheckItem,
    ShiftEquipmentCheckSeal,
    ShiftTemplateEquipmentCheck,
)
from app.models.user import Organization, User
from app.schemas.equipment_check import (
    CheckTemplateItemResponse,
    DeployedLot,
    EquipmentCheckTemplateResponse,
)
from app.schemas.organization import EquipmentCheckAlertSettings
from app.services.auto_reorder_service import AutoReorderService
from app.services.equipment_occasion_service import (
    EDIT_LOOKBACK_DAYS,
    EquipmentOccasionService,
)
from app.services.equipment_readiness_service import EquipmentReadinessService
from app.services.inventory_service import InventoryService
from app.services.position_recipients import current_holder_ids
from app.services.published_checklists import (
    PublishedChecklists,
    in_supply_use,
    linked_to,
    only,
)
from app.services.truck_stock_service import (
    Position,
    PositionKey,
    TruckPosition,
    TruckStockService,
)
from app.utils.apparatus_ref import (
    ApparatusRef,
    resolve_apparatus_labels,
    resolve_apparatus_ref,
)
from app.utils.check_types import (
    COUNT,
    EXPIRY,
    LEVEL,
    PRESENCE,
    normalize_check_type,
)
from app.utils.counted import counted
from app.utils.model_updates import apply_updates
from app.utils.name_matching import EXACT, STRONG, best_matches, normalize_name
from app.utils.org_scoping import is_in_org
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_org_today,
    resolve_scheduling_timezone,
    scheduling_timezone,
    today_in,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

# Keys on a submitted item that only validation writes: a replacement date the
# crew entered on a line that takes one, already checked not to be past. The
# leading underscore keeps them out of reach of a request body, which arrives
# as a schema dump and cannot carry them.
_REPLACEMENT_DATE = "_replacement_date"
_REPLACEMENT_LOT = "_replacement_lot"

# Calendar days a missed check stays on the member's own list. Seven was chosen
# to sit with the fleet board's seven-date strip (DEFAULT_STRIP_DATES), though
# that one counts duty dates; past it the miss leaves the member's list, while
# the board and the compliance report go on counting it.
MY_CHECKLISTS_OVERDUE_DAYS = 7


class EquipmentCheckConflictError(ValueError):
    """A completed shift/template check already owns this submission slot."""


@dataclass
class _RevisionQuestion:
    """One question of an earlier version of a checklist.

    Carries what the submission rules read off a ``CheckTemplateItem``, so a
    check started before an edit is judged by the same code. What was asked
    comes from the version the crew answered; what is aboard (lots, dates, the
    inventory link) comes from ``live``, the line as it is now, because those
    are facts about the truck that no edit to the checklist changes. ``live``
    is None when the line has since been deleted.
    """

    id: str
    name: str
    check_type: str
    is_required: bool
    required_quantity: Optional[int]
    expected_quantity: Optional[int]
    critical_minimum_quantity: Optional[int]
    count_unit: Optional[str]
    unit_of_measure: Optional[str]
    min_level: Optional[float]
    level_unit: Optional[str]
    serial_number: Optional[str]
    lot_number: Optional[str]
    has_expiration: bool
    expiration_date: Optional[date]
    inventory_item_id: Optional[str]
    deployed_lots: List[CheckItemDeployedLot]
    _check_compartment_name: str
    live: Optional[Position]


@dataclass
class _StartedChecklist:
    """The version of a checklist a check was started on, when it is not the
    one now published."""

    revision: int
    checklist: EquipmentCheckTemplateResponse
    questions: Dict[str, Any]
    sealed_compartment_ids: Set[str]


class EquipmentCheckService:
    """Service for equipment check template and submission management."""

    PROTECTED_FIELDS = frozenset(
        {
            "id",
            "organization_id",
            "created_at",
            "updated_at",
            "created_by",
        }
    )

    async def _advance_content_revision(self, template_id: str) -> None:
        """Atomically move edited content to draft and invalidate stale answers.

        Shifts are recorded first, while the checklist still counts as
        published: the crews who owed it before this edit still do (EC2-22).
        Only a published one can change what a shift owes.
        """
        published = await self.db.scalar(
            select(EquipmentCheckTemplate.organization_id).where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.is_active.is_(True),
            )
        )
        if published:
            await self._record_occasions(published)
        await self.db.execute(
            update(EquipmentCheckTemplate)
            .where(EquipmentCheckTemplate.id == template_id)
            .values(
                content_revision=EquipmentCheckTemplate.content_revision + 1,
                is_active=False,
            )
        )

    async def _record_published_revision(
        self, template: EquipmentCheckTemplate
    ) -> None:
        """Keep the questions of a version that crews can now start.

        Built from the rows already loaded and before anything is flushed: a
        flush expires ``updated_at``, which cannot be reloaded here.
        """
        content = EquipmentCheckTemplateResponse.model_validate(template).model_dump(
            mode="json"
        )
        revision = template.content_revision
        # Locking, so it reads the committed row: an edit saved while this
        # version was being published would otherwise be published unseen.
        current = await self.db.scalar(
            select(EquipmentCheckTemplate.content_revision)
            .where(EquipmentCheckTemplate.id == template.id)
            .with_for_update()
        )
        if current != revision:
            raise ValueError(
                "This checklist was edited while it was being published. "
                "Reload it and publish again."
            )
        # An active checklist's name, timing or positions can be saved without
        # starting a new version, so the same version may be recorded twice.
        recorded = await self.db.scalar(
            select(EquipmentCheckTemplateRevision).where(
                EquipmentCheckTemplateRevision.template_id == template.id,
                EquipmentCheckTemplateRevision.content_revision == revision,
            )
        )
        if recorded is None:
            self.db.add(
                EquipmentCheckTemplateRevision(
                    id=generate_uuid(),
                    organization_id=template.organization_id,
                    template_id=template.id,
                    content_revision=revision,
                    content=content,
                )
            )
        else:
            recorded.content = content

    async def _load_revision(
        self, template_id: str, organization_id: str, content_revision: int
    ) -> Optional[Tuple[EquipmentCheckTemplateResponse, Dict[str, CheckTemplateItem]]]:
        """An earlier version of a checklist, and its lines that still exist.

        The version supplies the questions only. What is aboard comes from
        ``_show_aboard``, once the caller knows which truck is being checked.
        """
        content = await self.db.scalar(
            select(EquipmentCheckTemplateRevision.content).where(
                EquipmentCheckTemplateRevision.template_id == template_id,
                EquipmentCheckTemplateRevision.organization_id == organization_id,
                EquipmentCheckTemplateRevision.content_revision == content_revision,
            )
        )
        if content is None:
            return None
        checklist = EquipmentCheckTemplateResponse.model_validate(content)
        items = [i for c in checklist.compartments for i in c.items]
        # Scoped through the template as well as the ids: a line's id is only
        # ever reached through its own department's checklist.
        rows = await self.db.scalars(
            select(CheckTemplateItem)
            .join(
                CheckTemplateCompartment,
                CheckTemplateItem.compartment_id == CheckTemplateCompartment.id,
            )
            .join(
                EquipmentCheckTemplate,
                CheckTemplateCompartment.template_id == EquipmentCheckTemplate.id,
            )
            .where(
                EquipmentCheckTemplate.organization_id == organization_id,
                CheckTemplateItem.id.in_([i.id for i in items]),
            )
        )
        live = {str(row.id): row for row in rows.all()}
        await self._attach_unit_labels(organization_id, list(live.values()))
        return checklist, live

    async def _show_aboard(
        self,
        checklist: EquipmentCheckTemplateResponse,
        positions: Mapping[str, Position],
        organization_id: str,
    ) -> None:
        """Overlay what is aboard now on an earlier version's questions.

        A crew resuming on the version it began reads today's lots and dates,
        not those of the day it was published.
        """
        today = await resolve_org_today(self.db, organization_id)
        for compartment in checklist.compartments:
            for item in compartment.items:
                self._overlay_what_is_aboard(item, positions.get(item.id), today)

    def _overlay_what_is_aboard(
        self,
        item: CheckTemplateItemResponse,
        live: Optional[Position],
        today: date,
    ) -> None:
        if live is None:
            # Nothing is recorded against a deleted line, so there is nothing
            # to swap onto it either.
            item.lots_aboard = []
            item.inventory_item_id = None
            item.quantity_on_truck = None
            return
        item.lots_aboard = [
            DeployedLot.model_validate(lot)
            for lot in self._deployed_lot_payload(live, today)
        ]
        item.inventory_item_id = live.inventory_item_id
        item.quantity_on_truck = live.quantity_on_truck
        if live.inventory_item_id:
            item.unit_of_measure = live.unit_of_measure
        if isinstance(live, TruckPosition):
            # A shared checklist's flag may be unset where this truck has a
            # date of its own on the line.
            item.has_expiration = item.has_expiration or live.has_expiration
        if item.has_expiration and live.expiration_date is not None:
            item.expiration_date = live.expiration_date
            item.lot_number = live.lot_number

    async def _started_checklist(
        self,
        template_id: str,
        organization_id: str,
        content_revision: Optional[int],
        apparatus_id: Optional[str] = None,
    ) -> Optional[_StartedChecklist]:
        """The version a check was started on, if the checklist has moved on.

        None when the check answers the checklist as it stands, which the
        ordinary path handles. ``apparatus_id`` is the truck being checked:
        where trucks share the checklist, its own counts, lots and dates are
        what the answers are judged against and update (EC2-49).
        """
        if content_revision is None:
            return None
        standing = (
            await self.db.execute(
                select(
                    EquipmentCheckTemplate.content_revision,
                    EquipmentCheckTemplate.is_active,
                    EquipmentCheckTemplate.apparatus_id,
                ).where(
                    EquipmentCheckTemplate.id == template_id,
                    EquipmentCheckTemplate.organization_id == organization_id,
                )
            )
        ).first()
        if standing is None:
            return None
        unchanged = standing.content_revision == content_revision
        if unchanged and standing.is_active:
            return None
        loaded = await self._load_revision(
            template_id, organization_id, content_revision
        )
        if loaded is None:
            if unchanged:
                # A draft that was never published: nobody can have started it.
                return None
            raise ValueError(
                "This checklist has changed since the check was started, and "
                "the version it was started on is no longer on record. Open "
                "the checklist again and answer it as it is now."
            )
        checklist, lines = loaded
        live: Mapping[str, Position]
        if await self._now_for_another_truck(
            standing.apparatus_id, apparatus_id, organization_id
        ):
            live = TruckStockService(self.db).off_apparatus(
                organization_id, lines.values()
            )
        else:
            live = await self._positions_answered(
                template_id, organization_id, lines, apparatus_id
            )
        await self._show_aboard(checklist, live, organization_id)
        questions: Dict[str, Any] = {}
        for compartment in checklist.compartments:
            for item in compartment.items:
                if item.check_type in ("header", "text"):
                    continue
                row = live.get(item.id)
                questions[item.id] = _RevisionQuestion(
                    id=item.id,
                    name=item.name,
                    check_type=item.check_type,
                    is_required=item.is_required,
                    required_quantity=item.required_quantity,
                    expected_quantity=item.expected_quantity,
                    critical_minimum_quantity=item.critical_minimum_quantity,
                    count_unit=item.count_unit,
                    unit_of_measure=item.unit_of_measure,
                    min_level=item.min_level,
                    level_unit=item.level_unit,
                    serial_number=item.serial_number,
                    lot_number=item.lot_number,
                    has_expiration=item.has_expiration,
                    expiration_date=item.expiration_date,
                    inventory_item_id=item.inventory_item_id,
                    deployed_lots=list(row.deployed_lots) if row is not None else [],
                    _check_compartment_name=compartment.name,
                    live=row,
                )
        return _StartedChecklist(
            revision=content_revision,
            checklist=checklist,
            questions=questions,
            sealed_compartment_ids={
                c.id for c in checklist.compartments if c.is_sealed
            },
        )

    async def _now_for_another_truck(
        self,
        written_for: Optional[str],
        apparatus_id: Optional[str],
        organization_id: str,
    ) -> bool:
        """Whether a checklist now belongs to a truck other than the one checked.

        Its lines then hold that other truck's stock, so an answer begun
        before the move is kept on the check and changes none of it.
        """
        if not written_for or not apparatus_id:
            return False
        ref = await resolve_apparatus_ref(self.db, apparatus_id, organization_id)
        return str(written_for) not in {str(apparatus_id), ref.full_id}

    async def _started_checklist_applies(
        self,
        started: _StartedChecklist,
        shift: Shift,
        organization_id: str,
        user_position: Optional[str],
    ) -> bool:
        """Whether the version a check was started on was this shift's to fill.

        ``_resolve_templates`` answers from the published checklists, which is
        the wrong question here: this one was unpublished by the edit. Judged
        by where the version itself was aimed.
        """
        checklist = started.checklist
        positions = checklist.assigned_positions or []
        if user_position and positions and user_position not in positions:
            return False
        if getattr(shift, "template_id", None):
            linked = await self._linked_check_template_ids(
                str(shift.template_id), organization_id
            )
            # The officer's list is the whole answer, as it is for published
            # checklists: the apparatus is only asked when it names none.
            if linked:
                return checklist.id in linked
        if not shift.apparatus_id:
            return False
        ref = await resolve_apparatus_ref(self.db, shift.apparatus_id, organization_id)
        return self._is_for_rig(checklist, ref)

    @staticmethod
    def _is_for_rig(
        checklist: EquipmentCheckTemplateResponse, ref: ApparatusRef
    ) -> bool:
        if checklist.apparatus_id:
            return ref.full is not None and checklist.apparatus_id == ref.full_id
        return bool(
            checklist.apparatus_type and checklist.apparatus_type == ref.type_slug
        )

    async def _part_filed_on(
        self,
        started: _StartedChecklist,
        shift: Shift,
        organization_id: str,
        checked_by: Optional[str],
    ) -> bool:
        """Whether this shift holds an incomplete check on this version.

        Of the apparatus it runs now: answers given about one rig are not
        finished on a shift since moved to another. ``checked_by`` limits it to that member's own; None is a manager, who
        may finish anybody's.
        """
        checklist = started.checklist
        ref = await resolve_apparatus_ref(self.db, shift.apparatus_id, organization_id)
        # A check on a vehicle from the onboarding list stores no apparatus, so
        # there only the one the checklist was written for can tell them apart.
        written_for_a_rig = checklist.apparatus_id or checklist.apparatus_type
        if (
            ref.full_id is None
            and written_for_a_rig
            and not self._is_for_rig(checklist, ref)
        ):
            return False
        query = select(ShiftEquipmentCheck.id).where(
            ShiftEquipmentCheck.organization_id == organization_id,
            ShiftEquipmentCheck.shift_id == shift.id,
            ShiftEquipmentCheck.apparatus_id.is_not_distinct_from(ref.full_id),
            ShiftEquipmentCheck.template_id == started.checklist.id,
            ShiftEquipmentCheck.template_revision == started.revision,
            ShiftEquipmentCheck.overall_status == "incomplete",
        )
        if checked_by is not None:
            query = query.where(ShiftEquipmentCheck.checked_by == checked_by)
        return (await self.db.execute(query.limit(1))).scalars().first() is not None

    async def get_template_revision(
        self,
        template_id: str,
        organization_id: str,
        content_revision: int,
        visible_positions: Optional[set[str]] = None,
        submitter_user_id: Optional[str] = None,
        apparatus_id: Optional[str] = None,
    ) -> EquipmentCheckTemplate | EquipmentCheckTemplateResponse | None:
        """The checklist as it was at one version, for a check begun on it.

        ``apparatus_id`` is the truck being checked, as in ``get_template``.

        Falls back to the checklist as it stands when that version was not
        kept, and the form then matches the crew's answers up line by line.
        """
        template = await self.get_template(
            template_id,
            organization_id,
            visible_positions=visible_positions,
            submitter_user_id=submitter_user_id,
            apparatus_id=apparatus_id,
        )
        if template is not None and template.content_revision == content_revision:
            return template
        loaded = await self._load_revision(
            template_id, organization_id, content_revision
        )
        if loaded is None:
            return template
        checklist, lines = loaded
        # Seen by whoever could have started it, whatever the checklist is
        # open to now, and by the member whose own part-saved check is on it.
        # ``is_active`` in the kept content is always true, so only the
        # positions are left to check.
        positions = set(checklist.assigned_positions or [])
        if (
            visible_positions is not None
            and positions
            and not positions & visible_positions
            and not (
                submitter_user_id
                and await self._owns_incomplete_check(
                    submitter_user_id, template_id, organization_id, content_revision
                )
            )
        ):
            return template
        await self._show_aboard(
            checklist,
            await self._positions_shown(
                template_id, organization_id, lines, apparatus_id
            ),
            organization_id,
        )
        return checklist

    async def _positions_shown(
        self,
        template_id: str,
        organization_id: str,
        lines: Dict[str, CheckTemplateItem],
        apparatus_id: Optional[str],
    ) -> Mapping[str, Position]:
        """``_positions_answered`` for a read: nothing is locked or created."""
        written_for = await self.db.scalar(
            select(EquipmentCheckTemplate.apparatus_id).where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
        )
        stock = TruckStockService(self.db)
        if written_for:
            if await self._now_for_another_truck(
                written_for, apparatus_id, organization_id
            ):
                return stock.off_apparatus(organization_id, lines.values())
            return lines
        ref = await resolve_apparatus_ref(self.db, apparatus_id, organization_id)
        if not apparatus_id or not ref.exists:
            return stock.off_apparatus(organization_id, lines.values())
        found = await stock.for_trucks(
            organization_id, lines.values(), {apparatus_id: ref.unit_label}
        )
        return {item_id: position for (item_id, _), position in found.items()}

    def __init__(self, db: AsyncSession):
        self.db = db
        # Catalog items whose truck count a crew changed in this request. A
        # medical supply is judged low on shelf plus trucks, so a lower count
        # can make it low; these are checked for a reorder once the change
        # has committed (see _reorder_after_counts).
        self._counted_inventory_ids: Set[str] = set()

    async def _record_occasions(self, organization_id: str) -> None:
        """Record what recent shifts owe, on either side of a checklist change."""
        await EquipmentOccasionService(self.db).record(
            organization_id, lookback_days=EDIT_LOOKBACK_DAYS
        )

    @staticmethod
    def is_check_completed(check: Optional[ShiftEquipmentCheck]) -> bool:
        """Return the canonical completion state for an equipment check.

        A saved draft is still outstanding.  Keep this predicate in one place
        so shift lists, shift detail, and close-out enforcement cannot disagree
        merely because a ``ShiftEquipmentCheck`` row exists.
        """
        return check is not None and check.overall_status != "incomplete"

    @staticmethod
    def _trend_bucket_for_status(status: str) -> Optional[str]:
        """Map every stored item outcome to its reporting bucket."""
        if status == "pass":
            return "pass_count"
        if status in ("fail", "out_of_service"):
            return "fail_count"
        if status == "not_applicable":
            return "not_applicable_count"
        if status == "not_checked":
            return "not_checked_count"
        return None

    # ------------------------------------------------------------------
    # Template CRUD
    # ------------------------------------------------------------------

    async def create_template(
        self,
        organization_id: str,
        created_by: str,
        data: Dict[str, Any],
    ) -> EquipmentCheckTemplate:
        """Create a new equipment check template with nested compartments."""
        compartments_data = data.pop("compartments", None) or []
        if data.get("is_active"):
            self._validate_publishable_data(data, compartments_data)
            # Recorded on both sides of the change, as update_template does.
            await self._record_occasions(organization_id)

        # Same guard as update_template. Without it a foreign org's apparatus id
        # was stored (the FK accepts any apparatus row) and its name read back
        # in the checklist listings, and a basic_apparatus id — which the
        # builder offered — failed the FK and surfaced as a 500.
        if data.get("apparatus_id") and not await is_in_org(
            self.db, Apparatus, data["apparatus_id"], organization_id
        ):
            raise ValueError("Invalid apparatus")

        template = EquipmentCheckTemplate(
            id=generate_uuid(),
            organization_id=organization_id,
            created_by=created_by,
            **data,
        )
        self.db.add(template)
        await self.db.flush()

        for comp_data in compartments_data:
            await self._create_compartment(template.id, organization_id, comp_data)
        if template.is_active:
            await self.db.flush()
            template.published_items = await PublishedChecklists(self.db).record(
                str(template.id)
            )
            await self._record_occasions(organization_id)

        if template.is_active:
            published = await self.get_template(template.id, organization_id)
            if published is not None:
                await self._record_published_revision(published)

        await self.db.commit()
        reloaded = await self.get_template(template.id, organization_id)
        # The reload is for its eager-loaded compartments; the row was just
        # committed, so it is only ever missing where the session is stubbed.
        return reloaded if reloaded is not None else template

    @staticmethod
    def _validate_publishable_data(template: Any, compartments: List[Any]) -> None:
        """Enforce only rules that make a crew checklist unusable."""

        errors = EquipmentCheckService._publication_errors(template, compartments)
        if errors:
            display_errors = [
                (
                    f"{error} (cannot be empty)"
                    if "has no checkable items" in error
                    else error
                )
                for error in errors
            ]
            raise ValueError(
                list_within_detail_limit(
                    "Template cannot be activated: ", display_errors, separator="; "
                )
            )

    @staticmethod
    def _publication_errors(template: Any, compartments: List[Any]) -> List[str]:
        """Return every blocking issue so callers can fix activation in one pass."""

        def value(obj: Any, key: str, default: Any = None) -> Any:
            return (
                obj.get(key, default)
                if isinstance(obj, dict)
                else getattr(obj, key, default)
            )

        errors: List[str] = []
        if not str(value(template, "name", "")).strip():
            errors.append("template name is required")

        def checkable_items(compartment: Any) -> List[Any]:
            return [
                item
                for item in list(value(compartment, "items", []) or [])
                if value(item, "check_type", "pass_fail") not in ("header", "text")
            ]

        # An inline group with nothing in it is not a defect a crew would meet:
        # it renders as nothing, and the builder removes it on save. Flagging
        # it would block a publish over an invisible row.
        compartments = [
            c
            for c in compartments
            if not (value(c, "is_inline", False) and not checkable_items(c))
        ]

        operational = [c for c in compartments if not value(c, "is_header", False)]
        if not operational:
            errors.append("at least one operational compartment is required")

        for compartment in compartments:
            is_inline = bool(value(compartment, "is_inline", False))
            label = str(value(compartment, "name", "")).strip()
            # Headingless by design, so there is no name to require.
            if not label and not is_inline:
                errors.append("every operational compartment needs a name")
            if value(compartment, "is_header", False):
                continue
            items = list(value(compartment, "items", []) or [])
            checkable = checkable_items(compartment)
            if not checkable:
                errors.append(
                    f'operational compartment "{label or "Untitled"}" has no checkable items'
                )
            for item in items:
                item_label = str(value(item, "name", "")).strip()
                if not item_label:
                    errors.append("every checklist item needs a name")
                check_type = value(item, "check_type", "")
                if (
                    check_type in ("count", "quantity")
                    and value(item, "required_quantity") is None
                    and value(item, "expected_quantity") is None
                ):
                    errors.append(
                        f'count item "{item_label or "Untitled"}" needs an expected quantity '
                        "(required or expected quantity)"
                    )
                if (
                    check_type in ("level", "reading")
                    and value(item, "min_level") is None
                ):
                    errors.append(
                        f'level item "{item_label or "Untitled"}" needs a minimum level'
                    )
                # A Date line with no date has nothing for the crew to confirm.
                # A linked line is exempt: its dates come from the lots the
                # inventory swap puts aboard, not from this column. So is a
                # line with a dated lot aboard, because that is the date the
                # form reads first, and a shared checklist's line that a truck
                # has dated, because no one date is right for all of them.
                if (
                    check_type in ("expiry", "date_lot")
                    and value(item, "expiration_date") is None
                    and not value(item, "inventory_item_id")
                    and not value(item, "dated_per_truck", False)
                    and not any(
                        value(lot, "expiration_date")
                        for lot in (value(item, "deployed_lots", []) or [])
                    )
                ):
                    errors.append(
                        f'date item "{item_label or "Untitled"}" needs an '
                        "expiration date"
                    )
        return list(dict.fromkeys(errors))

    async def get_template(
        self,
        template_id: str,
        organization_id: str,
        visible_positions: Optional[set[str]] = None,
        submitter_user_id: Optional[str] = None,
        apparatus_id: Optional[str] = None,
    ) -> Optional[EquipmentCheckTemplate]:
        """Get a template with all compartments and items.

        ``apparatus_id`` is the truck about to be checked. On a checklist
        trucks share, the counts, lots and dates returned are that truck's;
        without it none are, since there is no figure that is right for all
        of them (EC2-49).

        ``visible_positions`` restricts submit-only users to active templates
        that are either general or assigned to one of their shift positions.
        ``None`` preserves unrestricted access for template administrators.

        ``submitter_user_id`` lets a restricted caller through anyway when they
        own an incomplete check against this template: deactivating a template
        (or reassigning its positions) after a member saved a part-finished
        check would otherwise 404 the form they need to finish it, stranding
        the check as incomplete forever. Completion stays possible; *starting*
        a new check on an inactive template is still refused elsewhere.
        """
        result = await self.db.execute(
            select(EquipmentCheckTemplate)
            .where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
            .options(
                selectinload(EquipmentCheckTemplate.compartments).selectinload(
                    CheckTemplateCompartment.items
                )
            )
        )
        template: Optional[EquipmentCheckTemplate] = result.scalars().first()
        if template is not None and not self._template_visible_to_submitter(
            template, visible_positions
        ):
            if not (
                submitter_user_id
                and await self._owns_incomplete_check(
                    submitter_user_id, template_id, organization_id
                )
            ):
                return None
        if template is not None:
            items = [i for c in template.compartments for i in c.items]
            await self._attach_unit_labels(organization_id, items)
            today = await resolve_org_today(self.db, organization_id)
            # Sorted and stripped of spent rows here rather than letting the
            # response read the raw relationship: the crew needs them in the
            # order they should be drawn from, and a schema field bound to the
            # ORM collection could not carry the expired flag.
            dated: Set[str] = set()
            if not template.apparatus_id and items:
                dated = await TruckStockService(self.db).dated_items(
                    organization_id, [str(item.id) for item in items]
                )
            for item in items:
                item.lots_aboard = self._deployed_lot_payload(item, today)
                item.dated_per_truck = str(item.id) in dated
            if not template.apparatus_id:
                await self._show_one_truck(items, organization_id, apparatus_id, today)
        return template

    async def _show_one_truck(
        self,
        items: List[CheckTemplateItem],
        organization_id: str,
        apparatus_id: Optional[str],
        today: date,
    ) -> None:
        """Put one truck's figures on a shared checklist's items, to be read.

        Set as committed values, so the response shows them and nothing is
        written back to the checklist.
        """
        ref = await resolve_apparatus_ref(self.db, apparatus_id, organization_id)
        positions: Dict[Tuple[str, str], TruckPosition] = {}
        if apparatus_id and ref.exists:
            positions = await TruckStockService(self.db).for_trucks(
                organization_id, items, {apparatus_id: ref.unit_label}
            )
        for item in items:
            position = positions.get((str(item.id), str(apparatus_id)))
            if position is None:
                set_committed_value(item, "quantity_on_truck", None)
                item.lots_aboard = []
                continue
            shown = {
                "quantity_on_truck": position.quantity_on_truck,
                "lot_number": position.lot_number,
                "expiration_date": position.expiration_date,
                "has_expiration": position.has_expiration,
            }
            item.lots_aboard = self._deployed_lot_payload(position, today)
            for field, value in shown.items():
                set_committed_value(item, field, value)

    async def _attach_unit_labels(
        self,
        organization_id: str,
        items: List[CheckTemplateItem],
    ) -> None:
        """Hang each item's unit of measure on it for the response schema.

        "2/4" does not tell a crew whether it is looking for two boxes or two
        gloves, and the catalog already knows which. Read from the linked
        inventory item rather than stored again on the checklist, so a
        department that relabels a unit does not have to re-enter it on every
        truck that carries it. A position with no catalog link shows its own
        ``count_unit`` instead.
        """
        inv_ids = [i.inventory_item_id for i in items if i.inventory_item_id]
        if not inv_ids:
            for item in items:
                item.unit_of_measure = item.count_unit
            return
        # Org-scoped: inventory_item_id is a client-supplied FK, and an
        # unfiltered read here would render a foreign org's label (EC2-4).
        result = await self.db.execute(
            select(InventoryItem.id, InventoryItem.unit_of_measure).where(
                InventoryItem.id.in_(inv_ids),
                InventoryItem.organization_id == organization_id,
            )
        )
        units = {iid: unit for iid, unit in result.all()}
        for item in items:
            # A linked position counts in the catalog's unit, because that is
            # the unit a stock swap moves; its own count_unit is ignored.
            item.unit_of_measure = (
                units.get(item.inventory_item_id)
                if item.inventory_item_id
                else item.count_unit
            )

    async def list_templates(
        self,
        organization_id: str,
        apparatus_id: Optional[str] = None,
        apparatus_type: Optional[str] = None,
        check_timing: Optional[str] = None,
        visible_positions: Optional[set[str]] = None,
        template_ids: Optional[Sequence[str]] = None,
    ) -> List[EquipmentCheckTemplate]:
        """List templates with optional filters and submitter visibility.

        ``template_ids`` narrows to an explicit set — the checklists a shift
        template names. The org filter below still applies, so an id belonging
        to another department resolves to nothing rather than leaking a row.
        """
        query = (
            select(EquipmentCheckTemplate)
            .where(EquipmentCheckTemplate.organization_id == organization_id)
            .options(
                selectinload(EquipmentCheckTemplate.compartments).selectinload(
                    CheckTemplateCompartment.items
                )
            )
            .order_by(EquipmentCheckTemplate.sort_order)
        )

        if apparatus_id is not None:
            query = query.where(EquipmentCheckTemplate.apparatus_id == apparatus_id)
        if apparatus_type is not None:
            query = query.where(EquipmentCheckTemplate.apparatus_type == apparatus_type)
        if check_timing is not None:
            query = query.where(EquipmentCheckTemplate.check_timing == check_timing)
        if template_ids is not None:
            # An empty sequence means "no templates", not "no filter" — the
            # caller already decided the set, and in_(()) is the honest
            # translation of an empty one.
            query = query.where(EquipmentCheckTemplate.id.in_(list(template_ids)))

        result = await self.db.execute(query)
        return [
            template
            for template in result.scalars().all()
            if self._template_visible_to_submitter(template, visible_positions)
        ]

    @staticmethod
    def _template_visible_to_submitter(
        template: EquipmentCheckTemplate,
        visible_positions: Optional[set[str]],
    ) -> bool:
        """Apply the narrow template scope used for submit-only access."""
        if visible_positions is None:
            return True
        assigned_positions = set(template.assigned_positions or [])
        return bool(template.is_active) and (
            not assigned_positions or bool(assigned_positions & visible_positions)
        )

    async def _owns_incomplete_check(
        self,
        user_id: str,
        template_id: str,
        organization_id: str,
        content_revision: Optional[int] = None,
    ) -> bool:
        """Whether this user has a part-finished check against this template,
        or against one version of it when ``content_revision`` is given.

        Incomplete checks reference the template via
        ``ShiftEquipmentCheck.template_id``; ownership is ``checked_by``. Used
        to keep the check form loadable for a resume even after the template
        fell out of the caller's normal visibility (see ``get_template``).
        """
        query = select(ShiftEquipmentCheck.id).where(
            ShiftEquipmentCheck.template_id == template_id,
            ShiftEquipmentCheck.organization_id == organization_id,
            ShiftEquipmentCheck.checked_by == user_id,
            ShiftEquipmentCheck.overall_status == "incomplete",
        )
        if content_revision is not None:
            query = query.where(
                ShiftEquipmentCheck.template_revision == content_revision
            )
        result = await self.db.execute(query.limit(1))
        return result.scalars().first() is not None

    async def get_user_check_positions(
        self, user_id: str, organization_id: str
    ) -> set[str]:
        """Return shift positions the user may perform equipment checks as.

        Mirrors the submit guard in ``submit_check``: only ASSIGNED/CONFIRMED
        assignments can submit, so only they grant template visibility — a
        declined or cancelled seat must not keep a member's view of that
        position's checklists open indefinitely. Deliberately no shift-date
        filter, again matching the submit guard: an end-of-shift check is
        legitimately submitted after the shift's date has passed, and narrowing
        visibility below submittability would 404 the template mid-flow.
        """
        result = await self.db.execute(
            select(ShiftAssignment.position)
            .join(Shift, Shift.id == ShiftAssignment.shift_id)
            .where(
                ShiftAssignment.user_id == user_id,
                Shift.organization_id == organization_id,
                ShiftAssignment.position.is_not(None),
                ShiftAssignment.assignment_status.in_(
                    [AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED]
                ),
            )
            .distinct()
        )
        return {position for position in result.scalars().all() if position}

    async def update_template(
        self,
        template_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> Optional[EquipmentCheckTemplate]:
        """Update template metadata (not compartments).

        Taking a checklist out of use takes its stock off the supply views.
        ``draft_edit`` says the change is only the start of an edit, which
        leaves them on the version last published (EC2-41).
        """
        draft_edit = bool(data.pop("draft_edit", False))
        template = await self.get_template(template_id, organization_id)
        if not template:
            return None

        if data.get("is_active", template.is_active):
            projected = {"name": data.get("name", template.name)}
            self._validate_publishable_data(projected, template.compartments)

        # XC-1: create_template/clone_template validate the apparatus is in-org,
        # but this generic setattr loop did not — and the template's apparatus_id
        # is resolved to an apparatus *name* in the checklist/supply listings, so
        # a foreign apparatus_id set here would leak another org's apparatus name.
        # Validate a reassigned apparatus_id (None clears it — a generic template).
        if data.get("apparatus_id") and not await is_in_org(
            self.db, Apparatus, data["apparatus_id"], organization_id
        ):
            raise ValueError("Invalid apparatus")

        # apply_updates, not a setattr loop: the schema types every field
        # Optional, so an explicit null for a NOT NULL column (name,
        # check_timing, is_active ...) has to surface as the ValueError the
        # handler turns into a 400, not a flush-time IntegrityError (500).
        # Before the change, so a finished shift keeps what it owed.
        await self._record_occasions(organization_id)
        before = template.apparatus_id
        after = data.get("apparatus_id", before) or None
        # From one truck to another is both moves: the stock on the checklist
        # is what the first truck carries, and it stays with that truck.
        stock = TruckStockService(self.db)
        if before and before != after:
            await stock.move_with_checklist(
                organization_id,
                str(template.id),
                shared=True,
                apparatus_id=str(before),
            )
        if after and before != after:
            await stock.move_with_checklist(
                organization_id,
                str(template.id),
                shared=False,
                apparatus_id=str(after),
            )
        apply_updates(template, data, skip=self.PROTECTED_FIELDS)
        if data.get("is_active"):
            template.published_items = await PublishedChecklists(self.db).record(
                str(template.id)
            )
        elif data.get("is_active") is False and not draft_edit:
            template.published_items = None
        await self.db.flush()
        if template.is_active:
            # And after it, for a shift under way: it can end before the next
            # scheduled run, which leaves a finished shift as it was recorded.
            await self._record_occasions(organization_id)
            # Read again: the flush expired ``updated_at``, and a change of
            # truck expired the lines.
            published = await self.get_template(template_id, organization_id)
            if published is not None:
                await self._record_published_revision(published)

        await self.db.commit()
        return await self.get_template(template_id, organization_id)

    async def delete_template(self, template_id: str, organization_id: str) -> bool:
        """Delete a template and all its compartments/items."""
        template = await self.get_template(template_id, organization_id)
        if not template:
            return False

        occasions = EquipmentOccasionService(self.db)
        if template.is_active:
            await self._record_occasions(organization_id)
        await occasions.detach_template(str(template.id), organization_id)
        await self.db.delete(template)
        await self.db.commit()
        return True

    async def clone_template(
        self,
        template_id: str,
        organization_id: str,
        target_apparatus_id: str,
        created_by: str,
    ) -> Optional[EquipmentCheckTemplate]:
        """Clone a template to a specific apparatus."""
        source = await self.get_template(template_id, organization_id)
        if not source:
            return None

        # Look up apparatus (org-scoped) to get the name and to reject cloning
        # onto another org's apparatus id.
        result = await self.db.execute(
            select(Apparatus).where(
                Apparatus.id == target_apparatus_id,
                Apparatus.organization_id == organization_id,
            )
        )
        apparatus = result.scalars().first()
        if apparatus is None:
            raise ValueError("Target apparatus not found")
        apparatus_name = apparatus.name or ""

        clone_name = (
            f"{apparatus_name} - {source.name}" if apparatus_name else source.name
        )
        new_template = EquipmentCheckTemplate(
            id=generate_uuid(),
            organization_id=organization_id,
            apparatus_id=target_apparatus_id,
            apparatus_type=source.apparatus_type,
            name=clone_name,
            description=source.description,
            check_timing=source.check_timing,
            template_type=source.template_type,
            assigned_positions=source.assigned_positions,
            # A clone is a new work-in-progress and must be reviewed before use.
            is_active=False,
            sort_order=source.sort_order,
            created_by=created_by,
        )
        self.db.add(new_template)
        await self.db.flush()

        # ``source.compartments`` is already loaded flat (get_template only
        # selectin-loads ``.items``, not the self-referential ``.children``
        # hierarchy). Walking ``.children`` here -- as this used to -- lazy-
        # loads outside this awaited context and raises MissingGreenlet under
        # AsyncSession the moment ``children`` is real (AP-13 finding 1; it
        # became real when AP-8 fixed the relationship's inverted
        # ``remote_side``). Group the already-loaded flat collection by
        # parent instead, and clone root-down from that -- this also avoids
        # double-cloning each nested compartment, which the old
        # every-compartment-as-a-root loop combined with
        # ``_clone_compartment``'s own children walk would otherwise do.
        children_by_parent: Dict[Optional[str], List[CheckTemplateCompartment]] = {}
        for compartment in source.compartments:
            children_by_parent.setdefault(compartment.parent_compartment_id, []).append(
                compartment
            )

        visited_ids: Set[str] = set()

        async def _clone_subtree(
            source_parent_id: Optional[str], new_parent_id: Optional[str]
        ) -> None:
            for compartment in children_by_parent.get(source_parent_id, []):
                visited_ids.add(str(compartment.id))
                new_compartment = await self._clone_compartment(
                    new_template.id, compartment, parent_id=new_parent_id
                )
                await _clone_subtree(str(compartment.id), str(new_compartment.id))

        await _clone_subtree(None, None)

        # AP-16 (Codex, on top of AP-14): a compartment whose
        # parent_compartment_id points outside this template -- a dangling
        # cross-template reference from before AP-10's create-time
        # validation shipped, the same legacy-data shape AP-14 guards the
        # delete path against -- is grouped under a children_by_parent key
        # the walk above never reaches, since that key names a compartment
        # that isn't part of this template at all. Left unchecked, it is
        # silently omitted from the clone: no error, no indication the
        # resulting checklist is missing a compartment (and whatever items
        # it held). Fail closed instead of committing an incomplete clone --
        # the same choice AP-14 made for delete, applied here to create.
        if len(visited_ids) != len(source.compartments):
            raise ValueError(
                "Template contains a disconnected compartment (a parent "
                "reference outside this template) and cannot be cloned"
            )

        await self.db.commit()
        return await self.get_template(new_template.id, organization_id)

    # ------------------------------------------------------------------
    # Compartment CRUD
    # ------------------------------------------------------------------

    async def add_compartment(
        self,
        template_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> Optional[CheckTemplateCompartment]:
        """Add a compartment to a template."""
        template = await self.get_template(template_id, organization_id)
        if not template:
            return None

        parent_id = data.get("parent_compartment_id")
        if parent_id:
            parent = await self._get_compartment(parent_id, organization_id)
            if not parent or parent.template_id != template_id:
                raise ValueError("Parent compartment must belong to the same template")
            self._refuse_inline_parent(parent)

        items_data = data.pop("items", None) or []
        # EC2-4: nested items carry the same client-supplied inventory_item_id /
        # equipment_id as add_item; validate each in-org before creating them.
        for item_data in items_data:
            await self._validate_item_fks(item_data, organization_id)
        compartment = CheckTemplateCompartment(
            id=generate_uuid(),
            template_id=template_id,
            **data,
        )
        self.db.add(compartment)
        await self.db.flush()

        for item_data in items_data:
            self._create_item(compartment.id, item_data)

        await self._advance_content_revision(template_id)
        await self.db.commit()

        # Re-fetch with eager-loaded relationships to avoid MissingGreenlet
        # errors when FastAPI serializes the response outside the async context.
        result = await self.db.execute(
            select(CheckTemplateCompartment)
            .options(selectinload(CheckTemplateCompartment.items))
            .where(CheckTemplateCompartment.id == compartment.id)
        )
        reloaded: Optional[CheckTemplateCompartment] = result.scalars().first()
        return reloaded

    async def update_compartment(
        self,
        compartment_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> Optional[CheckTemplateCompartment]:
        """Update a compartment."""
        compartment = await self._get_compartment(compartment_id, organization_id)
        if not compartment:
            return None

        parent_id = data.get("parent_compartment_id")
        if parent_id:
            await self._validate_compartment_parent(
                compartment, parent_id, organization_id
            )
        await self._validate_inline_update(compartment, data)

        apply_updates(compartment, data, skip=self.PROTECTED_FIELDS)

        await self._advance_content_revision(str(compartment.template_id))
        await self.db.commit()

        # Re-fetch with eager-loaded relationships to avoid MissingGreenlet
        result = await self.db.execute(
            select(CheckTemplateCompartment)
            .options(selectinload(CheckTemplateCompartment.items))
            .where(CheckTemplateCompartment.id == compartment.id)
        )
        reloaded: Optional[CheckTemplateCompartment] = result.scalars().first()
        return reloaded

    async def delete_compartment(
        self, compartment_id: str, organization_id: str
    ) -> bool:
        """Delete a compartment, its descendant compartments, and their items.

        AP-12 (Codex, on top of AP-8): this used to be a plain
        ``await self.db.delete(compartment)``, trusting the ORM's own
        ``cascade="all, delete-orphan"`` on ``children`` to remove every
        descendant. That cascade lazy-loads ``compartment.children`` via a
        *plain* SELECT, which -- under this app's MySQL/InnoDB REPEATABLE
        READ isolation -- answers from this transaction's snapshot,
        established at ``_get_compartment`` above (this method's first
        read), not the latest committed state. This is structurally
        identical to FAC-40 (docs/security-review/FAC-12-facilities.md),
        fixed on ``DocumentFolder``/``delete_folder`` -- and worse here,
        because ``parent_compartment_id`` is ``ondelete="SET NULL"``
        (``DocumentFolder.parent_id`` is ``ondelete="CASCADE"``), so nothing
        at the database level catches what a stale ORM walk misses: a
        descendant reparented OUT of this subtree between the snapshot and
        the delete is still in the stale ``children`` collection and gets
        destroyed even though it now belongs elsewhere; a descendant
        reparented IN is absent from the stale collection, survives the
        cascade, and is left behind, orphaned, by the SET NULL.

        Fixed the same way FAC-40 fixed it: ``_lock_compartment_subtree``
        below re-derives the subtree with a locking (``FOR UPDATE``) walk,
        which always sees latest committed state and locks every row it
        finds -- so a concurrent reparent targeting an already-locked row
        blocks until this transaction commits or rolls back, rather than
        racing it. The subtree is then deleted explicitly, as a single bulk
        statement against that authoritative id set, rather than through the
        ORM's own (possibly stale) ``children`` cascade -- see
        ``CheckTemplateCompartment.children``'s ``passive_deletes=True``
        (models/apparatus.py) for the other half: without it, the ORM's own
        cascade could still independently re-derive (and disagree with) this
        set. Items fall out of the subtree's compartment rows automatically,
        via ``CheckTemplateItem.compartment_id``'s ``ondelete="CASCADE"`` at
        the database level -- unlike compartments-under-compartments, that FK
        action fires against the database's own current row state, not any
        session's snapshot, so it is correct regardless of a concurrent item
        reparent (see ``CheckTemplateItem.compartment_id`` and
        ``CheckTemplateCompartment.items``'s ``passive_deletes=True``).

        Verified live with two real, independently-committing database
        sessions, in both directions (reparent-out-then-delete,
        reparent-in-then-delete) -- see
        ``tests/test_apparatus_check_template_compartment_race.py``.

        Raises ``ValueError`` if the locked subtree turns out to contain a
        compartment belonging to a different template -- see AP-14 on
        ``_lock_compartment_subtree`` below.
        """
        compartment = await self._get_compartment(compartment_id, organization_id)
        if not compartment:
            return False

        template_id = str(compartment.template_id)
        subtree_ids = await self._lock_compartment_subtree(compartment_id, template_id)
        await self.db.execute(
            sa_delete(CheckTemplateCompartment).where(
                CheckTemplateCompartment.id.in_(subtree_ids)
            )
        )
        await self._advance_content_revision(template_id)
        await self.db.commit()
        return True

    async def _lock_compartment_subtree(
        self, compartment_id: str, template_id: str
    ) -> Set[str]:
        """AP-12: lock a compartment and every descendant, ``FOR UPDATE``,
        scoped to ``template_id``.

        Walks level by level. Each level's read both filters *and* locks on
        ``parent_compartment_id`` in one atomic statement, so a row is only
        ever included after being locked against the database's latest
        committed state -- there is no separate "discover, then lock" step
        for a concurrent reparent to land inside. A locking read ignores this
        transaction's REPEATABLE READ snapshot (unlike a plain SELECT, which
        would still answer from ``_get_compartment``'s snapshot), so this
        converges on the subtree as it actually is *now*, not as it was when
        ``delete_compartment`` started.

        AP-14 (Codex, on top of AP-12): this walk must stay inside
        ``template_id``, or it inherits the exact cross-tenant amplification
        AP-10 already fixed on the *create* path. ``add_compartment``/
        ``update_compartment``/``create_template`` all validate a new or
        changed ``parent_compartment_id`` is same-template and same-org
        (AP-10) -- but that only prevents a cross-template link from being
        written *from now on*; it does nothing for a row that was already
        persisted before that validation shipped (or by any future writer
        that misses it). Left unscoped, a dangling cross-template
        ``parent_compartment_id`` would let deleting a compartment in
        template A reach into -- and permanently destroy, via the bulk
        delete below -- a compartment (and its items) belonging to template
        B, in this org or another org entirely. Mirrors ``delete_folder``'s
        cross-org fail-closed check (``documents_service.py``): any row
        found outside the owning template aborts the whole delete (raising
        ``ValueError``, which the endpoint turns into a 400) rather than
        being silently swept in, or silently excluded and left as an
        unexplained dangling reference.

        A standalone method (mirroring ``documents_service._lock_subtree_folders``)
        so tests can assert on its locking behaviour directly.
        """
        subtree_ids: Set[str] = {compartment_id}
        await self.db.execute(
            select(CheckTemplateCompartment.id)
            .where(
                CheckTemplateCompartment.id == compartment_id,
                CheckTemplateCompartment.template_id == template_id,
            )
            .with_for_update()
        )
        frontier = {compartment_id}
        while frontier:
            result = await self.db.execute(
                select(
                    CheckTemplateCompartment.id, CheckTemplateCompartment.template_id
                )
                .where(CheckTemplateCompartment.parent_compartment_id.in_(frontier))
                .with_for_update()
            )
            rows = result.all()
            for row_id, row_template_id in rows:
                if row_template_id != template_id:
                    raise ValueError(
                        "Compartment subtree contains a cross-template "
                        "reference and cannot be deleted"
                    )
            found = {row_id for row_id, _row_template_id in rows}
            new_ids = found - subtree_ids
            subtree_ids |= new_ids
            frontier = new_ids
        return subtree_ids

    async def replace_compartments(
        self,
        template_id: str,
        organization_id: str,
        compartments: List[Dict[str, Any]],
    ) -> Optional[Tuple[List[Tuple[str, str]], List[CheckTemplateCompartment]]]:
        """Swap a template's whole compartment tree in one transaction.

        The builder's three bulk-replacement paths — vehicle preset, JSON
        import, CSV import — each promise to discard everything currently on
        the template and put the new contents in its place. Both halves are
        one request because they are one decision: discarding on its own
        commits an empty template, with the replacement existing nowhere but
        the browser until the next Save. A closed tab or a failure in between
        leaves the department with a checklist that has no contents at all,
        and the screen showing contents that were never persisted.

        Everything the new contents reference is validated before anything is
        deleted, so a rejected item leaves the old tree exactly as it was.

        An empty list is a valid request: it clears the template.

        Replacement compartments cannot name a parent. Every compartment on
        the template is being replaced, so a parent id could only point at a
        row this call is deleting; the three callers send flat lists.

        Returns None when the template is not the caller's, otherwise the
        (id, name) pairs it discarded and the compartments it created — the
        endpoint's audit trail names the discarded rows, and after the swap
        there is nothing left to read a name from.
        """
        template = await self.get_template(template_id, organization_id)
        if not template:
            return None

        for entry in compartments:
            if entry.get("parent_compartment_id"):
                raise ValueError(
                    "A replacement compartment cannot name a parent compartment"
                )
            # EC2-4: nested items carry client-supplied inventory_item_id /
            # equipment_id, exactly as add_compartment's do.
            for item_data in entry.get("items") or []:
                await self._validate_item_fks(item_data, organization_id)

        existing = await self.db.execute(
            select(CheckTemplateCompartment)
            .where(CheckTemplateCompartment.template_id == template_id)
            .with_for_update()
        )
        doomed = list(existing.scalars().all())
        discarded = [(str(comp.id), comp.name) for comp in doomed]
        for comp in doomed:
            await self.db.delete(comp)
        await self.db.flush()

        created_ids: List[str] = []
        for index, entry in enumerate(compartments):
            data = dict(entry)
            items_data = data.pop("items", None) or []
            data.pop("parent_compartment_id", None)
            # Position comes from the list order the caller sent. A preset or
            # an import describes a sequence, and trusting a sort_order that
            # every entry may have left at its default would collapse it.
            data["sort_order"] = index
            compartment = CheckTemplateCompartment(
                id=generate_uuid(),
                template_id=template_id,
                **data,
            )
            self.db.add(compartment)
            await self.db.flush()

            for item_data in items_data:
                self._create_item(compartment.id, item_data)
            created_ids.append(str(compartment.id))

        await self._advance_content_revision(template_id)
        await self.db.commit()

        if not created_ids:
            return discarded, []

        # Re-fetch with eager-loaded relationships to avoid MissingGreenlet
        # errors when FastAPI serializes the response outside the async context.
        result = await self.db.execute(
            select(CheckTemplateCompartment)
            .options(selectinload(CheckTemplateCompartment.items))
            .where(CheckTemplateCompartment.id.in_(created_ids))
            .order_by(CheckTemplateCompartment.sort_order)
        )
        return discarded, list(result.scalars().all())

    async def clone_compartment(
        self, compartment_id: str, organization_id: str, sort_order: int
    ) -> Tuple[Optional[CheckTemplateCompartment], List[CheckTemplateCompartment]]:
        """Clone a saved compartment, its items and the locations inside it, in
        one transaction. Returns the clone, then the copies of those locations."""
        source = await self._get_compartment(compartment_id, organization_id)
        if not source:
            return None, []

        # Make room in the same transaction as the clone. Committing the clone
        # and repairing sibling positions in a second request can leave two
        # rows at the same position when that second request fails.
        await self.db.execute(
            update(CheckTemplateCompartment)
            .where(
                CheckTemplateCompartment.template_id == source.template_id,
                CheckTemplateCompartment.parent_compartment_id
                == source.parent_compartment_id,
                CheckTemplateCompartment.sort_order >= sort_order,
            )
            .values(sort_order=CheckTemplateCompartment.sort_order + 1)
        )

        clone = CheckTemplateCompartment(
            id=generate_uuid(),
            template_id=source.template_id,
            # An inline group has no heading to suffix.
            name="" if getattr(source, "is_inline", False) else f"{source.name} (copy)",
            description=source.description,
            sort_order=sort_order,
            image_url=source.image_url,
            is_header=source.is_header,
            container_type=source.container_type,
            is_sealed=source.is_sealed,
            is_inline=getattr(source, "is_inline", False),
            parent_compartment_id=source.parent_compartment_id,
        )
        self.db.add(clone)
        await self.db.flush()
        for item in source.items:
            self.db.add(
                CheckTemplateItem(
                    id=generate_uuid(),
                    compartment_id=clone.id,
                    equipment_id=item.equipment_id,
                    inventory_item_id=item.inventory_item_id,
                    name=item.name,
                    description=item.description,
                    sort_order=item.sort_order,
                    check_type=item.check_type,
                    is_required=item.is_required,
                    required_quantity=item.required_quantity,
                    expected_quantity=item.expected_quantity,
                    critical_minimum_quantity=item.critical_minimum_quantity,
                    count_unit=item.count_unit,
                    min_level=item.min_level,
                    level_unit=item.level_unit,
                    # Which unit is in the bracket is the source's, not
                    # configuration: a copied serial, lot or date reports
                    # another truck's equipment (EC2-37).
                    image_url=item.image_url,
                    has_expiration=item.has_expiration,
                    expiration_warning_days=item.expiration_warning_days,
                )
            )
        nested_ids = await self._clone_nested_compartments(source, str(clone.id))
        try:
            await self._advance_content_revision(str(source.template_id))
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise

        result = await self.db.execute(
            select(CheckTemplateCompartment)
            .options(selectinload(CheckTemplateCompartment.items))
            .where(CheckTemplateCompartment.id.in_([clone.id, *nested_ids]))
        )
        by_id = {str(c.id): c for c in result.scalars().all()}
        reloaded: Optional[CheckTemplateCompartment] = by_id.get(str(clone.id))
        return reloaded, [by_id[nested_id] for nested_id in nested_ids]

    async def _clone_nested_compartments(
        self, source: CheckTemplateCompartment, clone_id: str
    ) -> List[str]:
        """Copy every location inside ``source`` under its clone.

        Returns the new ids, each parent before its children. Without this, a
        cabinet holding three bags was duplicated as an empty cabinet.
        """
        result = await self.db.execute(
            select(CheckTemplateCompartment)
            .options(selectinload(CheckTemplateCompartment.items))
            .where(
                CheckTemplateCompartment.template_id == source.template_id,
                CheckTemplateCompartment.parent_compartment_id.isnot(None),
                CheckTemplateCompartment.id != clone_id,
            )
            .order_by(CheckTemplateCompartment.sort_order)
        )
        children: Dict[str, List[CheckTemplateCompartment]] = {}
        for compartment in result.scalars().all():
            children.setdefault(str(compartment.parent_compartment_id), []).append(
                compartment
            )

        new_ids: List[str] = []
        pending = [(str(source.id), clone_id)]
        # Taken off the map as they are copied, so a legacy row that is its own
        # ancestor is copied once rather than forever.
        while pending:
            source_id, parent_id = pending.pop(0)
            for child in children.pop(source_id, []):
                copy = await self._clone_compartment(
                    str(source.template_id), child, parent_id
                )
                new_ids.append(str(copy.id))
                pending.append((str(child.id), str(copy.id)))
        return new_ids

    async def reorder_compartments(
        self,
        template_id: str,
        organization_id: str,
        ordered_ids: List[str],
    ) -> bool:
        """Reorder compartments within a template."""
        template = await self.get_template(template_id, organization_id)
        if not template:
            return False

        for idx, cid in enumerate(ordered_ids):
            for comp in template.compartments:
                if comp.id == cid:
                    comp.sort_order = idx
                    break

        await self._advance_content_revision(template_id)
        await self.db.commit()
        return True

    # ------------------------------------------------------------------
    # Item CRUD
    # ------------------------------------------------------------------

    async def _validate_item_fks(
        self, data: Dict[str, Any], organization_id: str
    ) -> None:
        """Reject a client-supplied inventory_item_id / equipment_id that isn't
        in the caller's org (EC2-3 / EC2-4).

        inventory_item_id is projected as ``inventory_item_name`` in
        ``get_my_checklists`` (the org-scoped name lookup is the definitive guard;
        this validates the write side too). equipment_id is integrity-only, but
        validated here for defense-in-depth. Only checked when supplied.
        """
        if data.get("inventory_item_id") and not await is_in_org(
            self.db, InventoryItem, data["inventory_item_id"], organization_id
        ):
            raise ValueError("Invalid inventory item")
        if data.get("equipment_id") and not await is_in_org(
            self.db, ApparatusEquipment, data["equipment_id"], organization_id
        ):
            raise ValueError("Invalid equipment")

    async def add_item(
        self,
        compartment_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> Optional[CheckTemplateItem]:
        """Add an item to a compartment."""
        compartment = await self._get_compartment(compartment_id, organization_id)
        if not compartment:
            return None

        await self._validate_item_fks(data, organization_id)

        item = CheckTemplateItem(
            id=generate_uuid(),
            compartment_id=compartment_id,
            **data,
        )
        self.db.add(item)
        await self._advance_content_revision(str(compartment.template_id))
        await self.db.commit()
        await self.db.refresh(item)
        return item

    async def add_items_bulk(
        self,
        compartment_id: str,
        organization_id: str,
        items_data: List[Dict[str, Any]],
        idempotency_key: str,
        user_id: str,
        user_name: str,
    ) -> Optional[tuple[List[CheckTemplateItem], bool]]:
        """Validate and insert a batch atomically, returning it in input order.

        A durable request fingerprint and stable item IDs make retries safe. A
        repeated key must describe the identical request; it then returns the
        original rows.
        """
        compartment = await self._get_compartment(compartment_id, organization_id)
        if not compartment:
            return None

        try:
            # Normalize and validate the complete batch before adding a pending row.
            for data in items_data:
                data["name"] = str(data.get("name", "")).strip()
                if not data["name"]:
                    raise ValueError("Item name cannot be blank")
                await self._validate_item_fks(data, organization_id)

            payload_hash = hashlib.sha256(
                json.dumps(
                    items_data, sort_keys=True, separators=(",", ":"), default=str
                ).encode()
            ).hexdigest()
            ledger_result = await self.db.execute(
                select(EquipmentCheckBulkRequest).where(
                    EquipmentCheckBulkRequest.organization_id == organization_id,
                    EquipmentCheckBulkRequest.compartment_id == compartment_id,
                    EquipmentCheckBulkRequest.idempotency_key == idempotency_key,
                )
            )
            ledger = ledger_result.scalars().first()
            if ledger:
                return await self._replay_bulk_request(ledger, payload_hash)

            # Serialize append-position allocation for distinct batches.
            await self.db.execute(
                select(CheckTemplateCompartment)
                .where(CheckTemplateCompartment.id == compartment_id)
                .with_for_update()
            )
            ids = [
                str(
                    uuid5(
                        NAMESPACE_URL,
                        f"equipment-check:{organization_id}:{compartment_id}:{idempotency_key}:{i}",
                    )
                )
                for i in range(len(items_data))
            ]
            self.db.add(
                EquipmentCheckBulkRequest(
                    id=generate_uuid(),
                    organization_id=organization_id,
                    compartment_id=compartment_id,
                    idempotency_key=idempotency_key,
                    payload_hash=payload_hash,
                    item_ids=ids,
                )
            )
            await self.db.flush()

            # This must also be a locking/current read. Under MySQL REPEATABLE
            # READ, a plain aggregate would keep the snapshot established before
            # we waited for the compartment lock and could miss a batch that just
            # committed while we were waiting.
            max_order = await self.db.scalar(
                select(CheckTemplateItem.sort_order)
                .where(CheckTemplateItem.compartment_id == compartment_id)
                .order_by(CheckTemplateItem.sort_order.desc())
                .limit(1)
                .with_for_update()
            )
            first_order = (max_order if max_order is not None else -1) + 1
            created = []
            for index, data in enumerate(items_data):
                values = dict(data)
                values["sort_order"] = first_order + index
                item = CheckTemplateItem(
                    id=ids[index], compartment_id=compartment_id, **values
                )
                self.db.add(item)
                created.append(item)
            await self.db.flush()
            for item in created:
                await self.log_template_change(
                    organization_id=organization_id,
                    template_id=str(compartment.template_id),
                    user_id=user_id,
                    user_name=user_name,
                    action="add",
                    entity_type="item",
                    entity_id=str(item.id),
                    entity_name=item.name,
                    changes={"bulk_idempotency_key": idempotency_key},
                )
            await self._advance_content_revision(str(compartment.template_id))
            await self.db.commit()
            # created_at/updated_at are server defaults. MySQL has no INSERT ...
            # RETURNING, so they stay unloaded after the flush and reading them
            # while building the response raises MissingGreenlet. Only the
            # replay path re-selected the rows, which is why a retry worked.
            for item in created:
                await self.db.refresh(item)
            return created, False
        except IntegrityError:
            # A concurrent request with this key may have won the unique ledger
            # insert. Reload it after rollback and return the winning batch.
            await self.db.rollback()
            result = await self.db.execute(
                select(EquipmentCheckBulkRequest).where(
                    EquipmentCheckBulkRequest.organization_id == organization_id,
                    EquipmentCheckBulkRequest.compartment_id == compartment_id,
                    EquipmentCheckBulkRequest.idempotency_key == idempotency_key,
                )
            )
            ledger = result.scalars().first()
            if ledger:
                return await self._replay_bulk_request(ledger, payload_hash)
            raise
        except Exception:
            await self.db.rollback()
            raise

    async def _replay_bulk_request(
        self, ledger: EquipmentCheckBulkRequest, payload_hash: str
    ) -> tuple[List[CheckTemplateItem], bool]:
        if ledger.payload_hash != payload_hash:
            raise ValueError("Idempotency key was already used with different items")
        result = await self.db.execute(
            select(CheckTemplateItem).where(CheckTemplateItem.id.in_(ledger.item_ids))
        )
        by_id = {str(item.id): item for item in result.scalars().all()}
        if len(by_id) != len(ledger.item_ids):
            raise ValueError("Idempotency record refers to an incomplete batch")
        return [by_id[item_id] for item_id in ledger.item_ids], True

    async def update_item(
        self,
        item_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> Optional[CheckTemplateItem]:
        """Update a check template item."""
        item = await self._get_item(item_id, organization_id)
        if not item:
            return None

        original_template_id = str(item.compartment.template_id)
        # XC-1 (cross-org write): compartment_id is client-supplied and the
        # generic setattr loop would move the item under it. A foreign
        # compartment_id would transfer this item — with the caller's content —
        # into another org's checklist (the item is org-scoped only via
        # compartment -> template, so it leaves this org entirely). Validate the
        # target compartment is in-org before re-parenting.
        target_compartment = None
        if data.get("compartment_id"):
            target_compartment = await self._get_compartment(
                data["compartment_id"], organization_id
            )
            if not target_compartment:
                raise ValueError("Invalid compartment")

        # EC2-3/EC2-4: a reassigned inventory_item_id/equipment_id must be in-org
        # (inventory_item_id is name-projected in get_my_checklists).
        await self._validate_item_fks(data, organization_id)

        # apply_updates rather than a setattr loop: the builder clears an
        # expiration or unlinks an inventory item by sending an explicit null,
        # and a null aimed at a NOT NULL column has to surface as a 400 instead
        # of a flush-time IntegrityError.
        if "inventory_item_id" in data and data["inventory_item_id"] != (
            item.inventory_item_id
        ):
            await self._keep_lots_on_old_link(item, organization_id)
        apply_updates(item, data, skip=self.PROTECTED_FIELDS)
        # A Date line always carries a date; an update that only clears the
        # checkbox cannot turn one into a line with nothing to confirm.
        if normalize_check_type(getattr(item, "check_type", None)) == EXPIRY:
            item.has_expiration = True

        await self._advance_content_revision(original_template_id)
        if target_compartment:
            target_template_id = str(target_compartment.template_id)
            if target_template_id != original_template_id:
                await self._advance_content_revision(target_template_id)
        await self.db.commit()
        await self.db.refresh(item)
        return item

    async def _keep_lots_on_old_link(
        self, item: CheckTemplateItem, organization_id: str
    ) -> None:
        """Record units aboard as lots before their line is linked elsewhere.

        A recall is matched on the catalog item the units are (EC2-39). A lot
        carries its own; a lot number kept on the position does not, and would
        be read as the new item's from here on.
        """
        if not item.inventory_item_id:
            return
        stocks = await self.db.scalars(
            select(CheckItemTruckStock)
            .where(
                CheckItemTruckStock.organization_id == organization_id,
                CheckItemTruckStock.template_item_id == item.id,
            )
            .order_by(CheckItemTruckStock.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        # On a shared checklist the line's own lot stands for no one truck.
        shared = await self._is_shared(
            str(item.compartment.template_id), organization_id
        )
        held: List[Position] = [] if shared else [item]
        held += [TruckPosition(item, s, str(s.apparatus_id)) for s in stocks.all()]
        for position in held:
            if position.lot_number:
                self._materialize_untracked_units(position, organization_id)

    async def delete_item(self, item_id: str, organization_id: str) -> bool:
        """Delete a check template item."""
        item = await self._get_item(item_id, organization_id)
        if not item:
            return False

        template_id = str(item.compartment.template_id)
        await self.db.delete(item)
        await self._advance_content_revision(template_id)
        await self.db.commit()
        return True

    async def delete_items_bulk(
        self,
        compartment_id: str,
        organization_id: str,
        item_ids: List[str],
        idempotency_key: str,
        user_id: str,
        user_name: str,
    ) -> Optional[tuple[List[str], bool]]:
        """Validate and delete an entire item batch in one transaction."""
        if len(set(item_ids)) != len(item_ids):
            raise ValueError("Item IDs must be unique")
        payload_hash = hashlib.sha256(
            json.dumps(item_ids, separators=(",", ":")).encode()
        ).hexdigest()
        try:
            compartment = await self._get_compartment(compartment_id, organization_id)
            if not compartment:
                return None
            # Serialize retries on the parent before reading the ledger. The
            # ledger read is also locking/current so a request that waited for
            # an overlapping delete sees the winner under MySQL REPEATABLE READ.
            await self.db.execute(
                select(CheckTemplateCompartment)
                .where(CheckTemplateCompartment.id == compartment_id)
                .with_for_update()
            )
            ledger_result = await self.db.execute(
                select(EquipmentCheckBulkDeleteRequest)
                .where(
                    EquipmentCheckBulkDeleteRequest.organization_id == organization_id,
                    EquipmentCheckBulkDeleteRequest.compartment_id == compartment_id,
                    EquipmentCheckBulkDeleteRequest.idempotency_key == idempotency_key,
                )
                .with_for_update()
            )
            ledger = ledger_result.scalars().first()
            if ledger:
                if ledger.payload_hash != payload_hash:
                    raise ValueError(
                        "Idempotency key was already used with different items"
                    )
                return list(ledger.item_ids), True

            items_result = await self.db.execute(
                select(CheckTemplateItem)
                .where(
                    CheckTemplateItem.compartment_id == compartment_id,
                    CheckTemplateItem.id.in_(item_ids),
                )
                .with_for_update()
            )
            items = items_result.scalars().all()
            by_id = {str(item.id): item for item in items}
            if set(by_id) != set(item_ids):
                raise ValueError("Every item must belong to the specified compartment")

            self.db.add(
                EquipmentCheckBulkDeleteRequest(
                    id=generate_uuid(),
                    organization_id=organization_id,
                    compartment_id=compartment_id,
                    idempotency_key=idempotency_key,
                    payload_hash=payload_hash,
                    item_ids=item_ids,
                )
            )
            for item_id in item_ids:
                item = by_id[item_id]
                await self.log_template_change(
                    organization_id=organization_id,
                    template_id=str(compartment.template_id),
                    user_id=user_id,
                    user_name=user_name,
                    action="delete",
                    entity_type="item",
                    entity_id=item_id,
                    entity_name=item.name,
                    changes={"bulk_idempotency_key": idempotency_key},
                )
                await self.db.delete(item)
            await self._advance_content_revision(str(compartment.template_id))
            await self.db.commit()
            return item_ids, False
        except Exception:
            await self.db.rollback()
            raise

    async def reorder_items(
        self,
        compartment_id: str,
        organization_id: str,
        ordered_ids: List[str],
    ) -> bool:
        """Reorder items within a compartment."""
        compartment = await self._get_compartment(compartment_id, organization_id)
        if not compartment:
            return False

        for idx, iid in enumerate(ordered_ids):
            for item in compartment.items:
                if item.id == iid:
                    item.sort_order = idx
                    break

        await self._advance_content_revision(str(compartment.template_id))
        await self.db.commit()
        return True

    # ------------------------------------------------------------------
    # Checklist Resolution for Shifts
    # ------------------------------------------------------------------

    async def _checklists_for_shift(
        self,
        shift: Shift,
        organization_id: str,
        user_position: Optional[str],
        existing_checks: Optional[Dict[str, ShiftEquipmentCheck]] = None,
    ) -> List[Dict[str, Any]]:
        """Build checklist entries for an already-loaded shift.

        Used by ``get_my_checklists`` (many shifts) so it does not re-fetch the
        shift/assignment it already holds. Pass ``existing_checks`` (keyed by
        template_id) to reuse a batch-loaded check map instead of querying the
        checks per shift.
        """
        templates = await self._resolve_templates(shift, organization_id, user_position)

        if existing_checks is None:
            result = await self.db.execute(
                select(ShiftEquipmentCheck).where(
                    ShiftEquipmentCheck.shift_id == shift.id,
                    ShiftEquipmentCheck.organization_id == organization_id,
                )
            )
            existing_checks = {
                c.template_id: c
                for c in result.scalars().all()
                if c.template_id is not None
            }

        checklists = []
        for tmpl in templates:
            check = existing_checks.get(tmpl.id)
            is_completed = self.is_check_completed(check)
            checklists.append(
                {
                    "template": tmpl,
                    "is_completed": is_completed,
                    "check": check,
                }
            )

        return checklists

    async def get_shift_check_status(
        self, shift_id: str, organization_id: str
    ) -> List[Dict[str, Any]]:
        """Get summary of all checks for a shift (for shift detail view)."""
        # Get shift
        shift_result = await self.db.execute(
            select(Shift).where(
                Shift.id == shift_id,
                Shift.organization_id == organization_id,
            )
        )
        shift = shift_result.scalars().first()
        if not shift:
            return []

        # Get all templates for this apparatus
        templates = await self._resolve_templates(
            shift, organization_id, user_position=None
        )

        # Get existing checks
        result = await self.db.execute(
            select(ShiftEquipmentCheck).where(
                ShiftEquipmentCheck.shift_id == shift_id,
                ShiftEquipmentCheck.organization_id == organization_id,
            )
        )
        checks = {
            c.template_id: c
            for c in result.scalars().all()
            if c.template_id is not None
        }

        # A check already filed stays on the shift whatever has happened to its
        # checklist since. Editing one takes it back to a draft, and reading
        # only the published ones dropped the crew's own check from the shift.
        listed = {str(tmpl.id) for tmpl in templates}
        filed_elsewhere = [tid for tid in checks if str(tid) not in listed]
        if filed_elsewhere:
            filed_result = await self.db.execute(
                select(EquipmentCheckTemplate)
                .where(
                    EquipmentCheckTemplate.id.in_(filed_elsewhere),
                    EquipmentCheckTemplate.organization_id == organization_id,
                )
                .options(
                    selectinload(EquipmentCheckTemplate.compartments).selectinload(
                        CheckTemplateCompartment.items
                    )
                )
                .order_by(
                    EquipmentCheckTemplate.sort_order, EquipmentCheckTemplate.name
                )
            )
            templates = [*templates, *filed_result.scalars().all()]

        # Build user name map
        user_ids = [c.checked_by for c in checks.values() if c.checked_by]
        user_map = await self._get_user_name_map(user_ids)

        summaries = []
        for tmpl in templates:
            check = checks.get(tmpl.id)
            # Headers and free-text rows are captions, not questions: the check
            # form excludes them from what it asks for, and a submitted check's
            # total_items excludes them too. Counting them here made an
            # unstarted checklist advertise more items than it turned out to
            # have — 0/13 on the card, 12 once you opened it.
            item_count = sum(
                1
                for comp in tmpl.compartments
                for item in comp.items
                if item.check_type not in ("header", "text")
            )
            summaries.append(
                {
                    "template_id": tmpl.id,
                    "template_name": tmpl.name,
                    "check_timing": tmpl.check_timing,
                    "assigned_positions": tmpl.assigned_positions,
                    "is_completed": self.is_check_completed(check),
                    "overall_status": check.overall_status if check else None,
                    "checked_by_name": (
                        user_map.get(check.checked_by, "")
                        if check and check.checked_by
                        else None
                    ),
                    "checked_at": check.checked_at if check else None,
                    "total_items": check.total_items if check else item_count,
                    "completed_items": check.completed_items if check else 0,
                    "failed_items": check.failed_items if check else 0,
                }
            )

        return summaries

    # ------------------------------------------------------------------
    # Check Submission — shared helpers
    # ------------------------------------------------------------------

    @classmethod
    def _resolve_expiration(
        cls,
        item_data: Dict[str, Any],
        tmpl_item: Optional[Position],
    ) -> Optional[date]:
        """Resolve the authoritative expiration for this item result.

        Inventory-backed template data is authoritative. Shift checks only
        report those values; lot numbers and expiration dates are changed by
        inventory receiving, correction, and swap workflows.
        """
        if tmpl_item is not None:
            # The earliest date aboard, not the item's own column: a top-up
            # swap writes the fresh lot's date there and leaves the expired
            # lot on the truck, which the form and the failure-note rule both
            # read (EC2-15).
            resolved = (
                cls._soonest_expiration(tmpl_item) if tmpl_item.has_expiration else None
            )
            # A replacement the crew dated on this check is the unit now
            # aboard. Read from the key only validation writes
            # (_validate_and_normalize_observation), never from the submitted
            # expiration_found, so an unvalidated or ineligible date cannot
            # clear an expiry fail.
            replaced = item_data.get(_REPLACEMENT_DATE)
            if replaced is not None:
                resolved = replaced
        else:
            resolved = item_data.get("expiration_date")

        return resolved

    @classmethod
    def _template_floor(cls, template_item: Position) -> Optional[int]:
        """The count below which this line fails (``_pass_floor``).

        A required count with no minimum still fails at zero: a required item
        that is missing is a failure (EC2-23), and zero is how a crew says a
        counted item is missing. A line set up to hold none is left alone.
        """
        floor = cls._pass_floor(
            template_item.required_quantity, template_item.critical_minimum_quantity
        )
        if (
            floor is None
            and template_item.is_required
            and template_item.expected_quantity != 0
            and normalize_check_type(template_item.check_type) == COUNT
        ):
            return 1
        return floor

    @classmethod
    def _compute_check_status(
        cls,
        items_data: List[Dict[str, Any]],
        template_items_map: Optional[Mapping[str, Position]] = None,
        *,
        today: date,
    ) -> tuple:
        """Auto-fail expired/under-quantity items and compute aggregate counts.

        Expiry is recomputed here rather than taken from the submitted
        ``is_expired`` flag: it decides whether a safety-critical item is
        force-failed, so it must come from the department's own record, not
        from whatever the client asserted. ``item["is_expired"]`` and
        ``item["expiration_date"]`` are
        normalized in place so the stored result agrees with the verdict.

        ``today`` is the department's date: a UTC date is already tomorrow for
        a US department every evening, which would fail an item on the last
        day it is in date.

        Returns (total, completed, failed, overall_status).
        """
        template_items_map = template_items_map or {}
        for item in items_data:
            tmpl_item = template_items_map.get(item.get("template_item_id") or "")
            expiration = cls._resolve_expiration(item, tmpl_item)
            item["expiration_date"] = expiration
            item["is_expired"] = bool(expiration and expiration < today)
            if item.get("is_expired"):
                item["status"] = "fail"
            # "not_applicable" is the crew answering that the item is not on
            # this apparatus, so there is no count to be short of. Expiry above
            # still wins — that verdict comes from the department's own record —
            # but a shortfall cannot be read off an item nobody is carrying.
            if item.get("status") == "not_applicable":
                continue
            floor = cls._pass_floor(
                item.get("required_quantity"), item.get("critical_minimum_quantity")
            )
            if floor is None and tmpl_item is not None:
                floor = cls._template_floor(tmpl_item)
            found_qty = item.get("quantity_found")
            if floor is not None and found_qty is not None and found_qty < floor:
                item["status"] = "fail"

        total = len(items_data)
        completed = sum(1 for i in items_data if i.get("status") != "not_checked")
        failed = sum(
            1 for i in items_data if i.get("status") in ("fail", "out_of_service")
        )

        if completed < total:
            overall_status = "incomplete"
        elif failed > 0:
            overall_status = "fail"
        else:
            overall_status = "pass"

        return total, completed, failed, overall_status

    async def _create_check_items(
        self,
        check_id: str,
        items_data: List[Dict[str, Any]],
        template_items_map: Mapping[str, Position],
        organization_id: str,
        checked_by: Optional[str] = None,
    ) -> List[ShiftEquipmentCheckItem]:
        """Create check item snapshots from authoritative inventory data."""
        created: List[ShiftEquipmentCheckItem] = []
        for item_data in items_data:
            tmpl_item_id = item_data.get("template_item_id")
            tmpl_item = template_items_map.get(tmpl_item_id) if tmpl_item_id else None
            live_item = self._line_to_update(tmpl_item)
            if live_item is not None:
                await self._apply_replacement_date(
                    live_item, item_data, organization_id, checked_by, check_id
                )
            # A check is a recount. quantity_found is a crew standing at the
            # compartment counting, so it outranks whatever the running total
            # had drifted to, and it settles a shortfall report if the truck is
            # back to full.
            found_qty = item_data.get("quantity_found")
            if live_item is not None and found_qty is not None:
                self._reconcile_count_observation(
                    live_item, found_qty, organization_id, checked_by
                )

            check_item = ShiftEquipmentCheckItem(
                id=generate_uuid(),
                check_id=check_id,
                template_item_id=tmpl_item_id,
                compartment_name=item_data.get("compartment_name", ""),
                item_name=item_data.get("item_name", ""),
                check_type=item_data.get("check_type"),
                status=item_data.get("status", "not_checked"),
                quantity_found=item_data.get("quantity_found"),
                required_quantity=item_data.get("required_quantity"),
                expected_quantity=item_data.get("expected_quantity"),
                count_unit=item_data.get("count_unit"),
                critical_minimum_quantity=item_data.get("critical_minimum_quantity"),
                level_reading=item_data.get("level_reading"),
                level_unit=item_data.get("level_unit"),
                serial_number=item_data.get("serial_number"),
                lot_number=item_data.get("lot_number"),
                serial_found=None,
                # Only what validation accepted: a crew-dated replacement on a
                # line that takes one (_validate_and_normalize_observation).
                lot_found=item_data.get(_REPLACEMENT_LOT),
                expiration_found=item_data.get(_REPLACEMENT_DATE),
                updated_serial=False,
                # Never the submission's own list: photos arrive only through
                # the photo endpoint, which scans them and re-encodes them
                # without EXIF or GPS (owner decision of 2026-12-02). A list
                # sent here was stored as sent, unscanned, location included.
                # The form never sends one; a row created here starts empty.
                photo_urls=None,
                is_expired=item_data.get("is_expired", False),
                expiration_date=item_data.get("expiration_date"),
                notes=item_data.get("notes"),
            )
            self.db.add(check_item)
            created.append(check_item)
        return created

    @staticmethod
    def _line_to_update(question: Any) -> Optional[Position]:
        """The checklist line whose truck count and date an answer updates.

        None when the line has been deleted since the check was started, or
        now counts in a different unit: "4" boxes is not 4 of whatever the line
        counts today. The answer is still kept on the check.
        """
        if not isinstance(question, _RevisionQuestion):
            line: Optional[Position] = question
            return line
        live = question.live
        if live is not None and live.count_unit != question.count_unit:
            return None
        return live

    async def _apply_replacement_date(
        self,
        template_item: Position,
        item_data: Dict[str, Any],
        organization_id: str,
        checked_by: Optional[str],
        check_id: str,
    ) -> None:
        """Make a crew-dated replacement the line's date, and log who did it.

        Without this the line kept its old date and failed every check after
        the unit had been swapped, until an admin edited the checklist. The
        change goes in the template's change log naming the member and the
        check, because it alters what every later crew is told is aboard.

        Deliberately does not advance the content revision: that unpublishes
        the template, and a crew answering it is not an edit to its contents.
        """
        found = item_data.get(_REPLACEMENT_DATE)
        if found is None or not self._takes_crew_replacement_date(template_item):
            return
        lot = item_data.get(_REPLACEMENT_LOT)
        changes: Dict[str, Any] = {
            "expiration_date": {
                "old": (
                    template_item.expiration_date.isoformat()
                    if template_item.expiration_date
                    else None
                ),
                "new": found.isoformat(),
            },
            "check_id": check_id,
        }
        if lot is not None and lot != template_item.lot_number:
            changes["lot_number"] = {"old": template_item.lot_number, "new": lot}
            template_item.lot_number = lot
        template_item.expiration_date = found
        template_item.has_expiration = True
        # The snapshot was taken before the swap; it should record the unit
        # this check left aboard.
        item_data["expiration_date"] = found
        if lot is not None:
            item_data["lot_number"] = lot

        template_id = await self.db.scalar(
            select(CheckTemplateCompartment.template_id).where(
                CheckTemplateCompartment.id == template_item.compartment_id
            )
        )
        user = await self.db.get(User, checked_by) if checked_by is not None else None
        await self._log_item_action(
            template_id,
            organization_id,
            template_item,
            user,
            action="replacement_dated",
            changes=changes,
        )

    def _reconcile_count_observation(
        self,
        template_item: Position,
        counted: int,
        organization_id: str,
        checked_by: Optional[str] = None,
    ) -> None:
        """Write the already-validated count to every inventory representation.

        A count that leaves the position short raises a restock report, the
        same one "report used" raises, so the supply officer's worklist hears
        about it at the check rather than waiting for someone to tap a button.
        A report already standing is left alone: it names who first raised it
        and why, and a later recount of the same gap adds nothing to that.
        """
        if normalize_check_type(template_item.check_type) != COUNT:
            return
        linked = getattr(template_item, "inventory_item_id", None)
        if linked:
            self._counted_inventory_ids.add(str(linked))
        # Where lots are aboard the total has to be reconciled against them;
        # writing the scalar alone would be discarded, since their sum is what
        # every reader uses.
        if self._deployed_lots(template_item):
            self._reconcile_to_total(template_item, counted, organization_id)
            template_item.quantity_on_truck = self._lot_total(template_item)
        else:
            template_item.quantity_on_truck = counted
        self._sync_restock_after_restocking(template_item)
        if self._is_short(template_item) and not template_item.restock_needed:
            template_item.restock_needed = True
            template_item.restock_reported_at = datetime.now(timezone.utc)
            template_item.restock_reported_by = checked_by
            template_item.restock_note = (
                f"Counted {self._on_truck(template_item)} of "
                f"{self._target_quantity(template_item)} on an equipment check"
            )

    async def _create_check_seals(
        self,
        check_id: str,
        seals_data: List[Dict[str, Any]],
        sealed_compartment_ids: Set[str],
    ) -> List[ShiftEquipmentCheckSeal]:
        """Record the tamper seals a crew read during one check.

        Only compartments the template actually marks as sealed are recorded.
        A seal submitted for an ordinary compartment is a client that has
        drifted from the template, and storing it would put a claim on the
        record that nobody was ever asked to make.

        Replacing rather than appending: completing an incomplete check
        re-reads the same bags, and two rows for one compartment would leave
        the record unable to say which seal the crew actually saw.
        """
        seen: Dict[str, ShiftEquipmentCheckSeal] = {}
        for seal_data in seals_data:
            compartment_id = str(seal_data.get("template_compartment_id") or "")
            if compartment_id not in sealed_compartment_ids:
                continue
            seal = ShiftEquipmentCheckSeal(
                id=generate_uuid(),
                check_id=check_id,
                template_compartment_id=compartment_id,
                compartment_name=seal_data.get("compartment_name", ""),
                seal_number=(seal_data.get("seal_number") or None),
                intact=bool(seal_data.get("intact", True)),
                cleared_item_count=int(seal_data.get("cleared_item_count") or 0),
                notes=seal_data.get("notes") or None,
            )
            seen[compartment_id] = seal

        if not seen:
            return []

        existing = (
            (
                await self.db.execute(
                    select(ShiftEquipmentCheckSeal).where(
                        ShiftEquipmentCheckSeal.check_id == check_id,
                        ShiftEquipmentCheckSeal.template_compartment_id.in_(
                            list(seen.keys())
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        for row in existing:
            await self.db.delete(row)

        for seal in seen.values():
            self.db.add(seal)
        return list(seen.values())

    async def _sealed_compartment_ids(self, template_id: str) -> Set[str]:
        """Ids of the template's compartments that carry a tamper seal."""
        rows = (
            (
                await self.db.execute(
                    select(CheckTemplateCompartment.id).where(
                        CheckTemplateCompartment.template_id == template_id,
                        CheckTemplateCompartment.is_sealed.is_(True),
                    )
                )
            )
            .scalars()
            .all()
        )
        return {str(row) for row in rows}

    @classmethod
    def _failure_alert_items(
        cls, items_data: List[Dict[str, Any]]
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """The failed lines of a check, split into critical and warning, for
        the failure alert. Shared by the first submit and by finishing a check
        saved part-way, so the two alert alike (EC2-16)."""
        # Collect failed item details for notifications. Out-of-service items
        # count toward failed_items/overall_status (see _compute_check_status),
        # so they must appear in the alert too — a check failed entirely by
        # out-of-service gear otherwise notified with an empty item list.
        critical_items: List[Dict[str, Any]] = []
        warning_items: List[Dict[str, Any]] = []
        for item_data in items_data:
            if item_data.get("status") not in ("fail", "out_of_service"):
                continue
            detail = {
                "name": item_data.get("item_name", "Unknown"),
                "compartment": item_data.get("compartment_name", ""),
                "check_type": item_data.get("check_type"),
                "out_of_service": item_data.get("status") == "out_of_service",
            }
            found = item_data.get("quantity_found")
            # Par, not the pass floor: "found 5, expected 10" is what the
            # officer restocks to. Pre-snapshot rows have only the old target.
            expected = item_data.get("expected_quantity")
            if expected is None:
                expected = item_data.get("required_quantity")
            crit = item_data.get("critical_minimum_quantity")
            if found is not None and expected is not None:
                detail["expected"] = expected
                detail["found"] = found
                if item_data.get("count_unit"):
                    detail["unit"] = item_data["count_unit"]
            if cls._is_below_critical_minimum(found, crit, expected):
                detail["critical_minimum"] = crit
                critical_items.append(detail)
            else:
                warning_items.append(detail)

        return critical_items, warning_items

    async def _update_apparatus_deficiency(
        self,
        apparatus_id: Optional[str],
        organization_id: str,
        overall_status: str,
    ) -> None:
        """Update the deficiency flag on an apparatus after a check.

        A failed check raises it. A pass clears it only when no checklist's
        latest check on the truck has an open finding, the fleet board's rule
        (EC2-20): the EMS check passing says nothing about the driver's.
        """
        if not apparatus_id:
            return
        # Scope to the caller's org: apparatus_id can be client-supplied
        # (standalone checks), and this mutates safety state (has_deficiency),
        # so a foreign id must never match.
        apparatus_result = await self.db.execute(
            select(Apparatus).where(
                Apparatus.id == apparatus_id,
                Apparatus.organization_id == organization_id,
            )
        )
        apparatus = apparatus_result.scalars().first()
        if not apparatus:
            return
        if overall_status == "fail":
            if not apparatus.has_deficiency:
                apparatus.has_deficiency = True
                apparatus.deficiency_since = datetime.now(timezone.utc)
        elif overall_status == "pass" and apparatus.has_deficiency:
            # The check just filed is one of those latest checks.
            await self.db.flush()
            if not await EquipmentReadinessService(self.db).has_open_findings(
                organization_id, str(apparatus_id)
            ):
                apparatus.has_deficiency = False
                apparatus.deficiency_since = None

    async def _load_checkable_template_items(
        self, organization_id: str, template_id: str
    ) -> Dict[str, CheckTemplateItem]:
        """Load every question row belonging to a template, with its location.

        Submission validation must be based on the template, rather than on the
        ids the client happened to send.  ``header`` and ``text`` are display
        rows and therefore deliberately never become check-result rows.
        """
        result = await self.db.execute(
            select(CheckTemplateItem, CheckTemplateCompartment.name)
            .join(
                CheckTemplateCompartment,
                CheckTemplateItem.compartment_id == CheckTemplateCompartment.id,
            )
            .join(
                EquipmentCheckTemplate,
                CheckTemplateCompartment.template_id == EquipmentCheckTemplate.id,
            )
            .where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
                CheckTemplateItem.check_type.notin_(("header", "text")),
            )
        )
        items: Dict[str, CheckTemplateItem] = {}
        for template_item, compartment_name in result.all():
            # A response item snapshots the compartment label as it existed at
            # check time.  Keep the joined label transiently alongside the ORM
            # row so canonicalisation cannot accidentally use a client label.
            template_item._check_compartment_name = compartment_name
            items[str(template_item.id)] = template_item
        # The unit a count was taken in is snapshotted onto each result.
        await self._attach_unit_labels(organization_id, list(items.values()))
        return items

    @staticmethod
    def _validate_and_snapshot_submission(
        items_data: List[Dict[str, Any]],
        template_items_map: Mapping[str, Position],
        require_all: bool = True,
        *,
        today: date,
    ) -> None:
        """Validate answers and snapshot their authoritative question rows."""
        submitted_ids: List[str] = []
        for item in items_data:
            template_item_id = item.get("template_item_id")
            if not template_item_id:
                raise ValueError("template_item_id is required for every item")
            submitted_ids.append(str(template_item_id))

        if len(submitted_ids) != len(set(submitted_ids)):
            raise ValueError("Duplicate template_item_id values are not allowed")

        expected_ids = set(template_items_map)
        supplied_ids = set(submitted_ids)
        unknown = supplied_ids - expected_ids
        if unknown:
            raise ValueError(
                list_within_detail_limit(
                    "Items do not belong to template: ", sorted(unknown)
                )
            )
        omitted = expected_ids - supplied_ids
        if require_all and omitted:
            raise ValueError(
                list_within_detail_limit(
                    "Submission is missing template items: ", sorted(omitted)
                )
            )

        for item, template_item_id in zip(items_data, submitted_ids):
            item["template_item_id"] = template_item_id
            EquipmentCheckService._validate_and_normalize_observation(
                item, template_items_map[template_item_id], today
            )
            EquipmentCheckService._snapshot_from_template(
                item, template_items_map[template_item_id]
            )

    @staticmethod
    def _validate_and_normalize_observation(
        item: Dict[str, Any], template_item: Position, today: date
    ) -> None:
        """Validate the answer shape selected by the authoritative template."""
        check_type = normalize_check_type(template_item.check_type)
        status = item.get("status", "not_checked")

        if check_type != COUNT:
            item["quantity_found"] = None
        if check_type != LEVEL:
            item["level_reading"] = None
        # A replacement date is an answer only a crew-dated line takes. Anywhere
        # else it was always discarded, and still is — an older client may send
        # one for a linked line, whose dates change only through a lot swap.
        if not EquipmentCheckService._takes_crew_replacement_date(template_item):
            item["expiration_found"] = None
            item["lot_found"] = None
        elif item.get("expiration_found") is None:
            item["lot_found"] = None
        elif item["expiration_found"] < today:
            raise ValueError(
                f'The replacement date entered for "{template_item.name}" has '
                "already passed. Enter the date printed on the unit you put in."
            )
        else:
            item[_REPLACEMENT_DATE] = item["expiration_found"]
            item[_REPLACEMENT_LOT] = (item.get("lot_found") or "").strip() or None

        observation_passes: Optional[bool] = None
        if check_type == COUNT and item.get("quantity_found") is not None:
            quantity = item["quantity_found"]
            if isinstance(quantity, bool) or not isinstance(quantity, int):
                raise ValueError("Count observations must be integers")
            if quantity < 0:
                raise ValueError("Count observations must be non-negative")
            # Keep the value used by reconciliation explicitly tied to the
            # validated snapshot value. This assignment is intentionally
            # before either destination consumes the submission.
            item["quantity_found"] = quantity
            floor = EquipmentCheckService._template_floor(template_item)
            if floor is not None:
                observation_passes = quantity >= floor
        elif check_type == LEVEL and item.get("level_reading") is not None:
            reading = item["level_reading"]
            if isinstance(reading, bool) or not isinstance(reading, (int, float)):
                raise ValueError("Level observations must be numbers")
            reading = float(reading)
            if not math.isfinite(reading):
                raise ValueError("Level observations must be finite")
            item["level_reading"] = reading
            minimum = template_item.min_level
            if minimum is not None and reading < minimum:
                observation_passes = False
            elif minimum is not None:
                observation_passes = True
        elif check_type == EXPIRY:
            # The soonest date aboard, which is the one the line is judged by
            # (_resolve_expiration): the item's own column can still hold an
            # older unit's date, and refused a pass on a truck in date.
            expiration = item.get(_REPLACEMENT_DATE) or (
                EquipmentCheckService._soonest_expiration(template_item)
                if template_item.has_expiration
                else None
            )
            if expiration is not None:
                observation_passes = expiration >= today
            elif (
                status == "pass"
                and EquipmentCheckService._takes_crew_replacement_date(template_item)
            ):
                raise ValueError(
                    f'"{template_item.name}" has no expiration date on record for '
                    "this apparatus. Enter the date printed on the unit."
                )

        # One direction only. A measurement can refute a "pass" — a cylinder
        # reading below the minimum is not a serviceable cylinder, whatever
        # the crew tapped — but it cannot refute a "fail". An AED pad packet
        # can be torn open a year before the pads expire, a regulator can be
        # cracked on a full cylinder, and a full drawer can hold the wrong
        # size. Rejecting those answers 400s the *entire* checklist, with a
        # message that gives the crew nothing to do, and offline the same
        # payload is retried to the queue ceiling and then discarded — the
        # finding is lost rather than filed.
        if status == "pass" and observation_passes is False:
            reason = {
                COUNT: "the number found is below the minimum",
                LEVEL: "the reading is below the minimum",
            }.get(check_type, "its expiration date has passed")
            raise ValueError(
                f'"{template_item.name}" is marked as passing, which contradicts '
                f"the record: {reason}."
            )

    @staticmethod
    def _takes_crew_replacement_date(template_item: Position) -> bool:
        """Whether a crew may date the unit they put in on this line.

        Only a Date line the inventory does not track. A linked line, or one
        with lots recorded aboard, has its dates owned by the lot swap, which
        also moves stock; a date typed on a check would bypass that and leave
        the record of what is aboard disagreeing with the line.

        Mirrors ``canRecordReplacementDate`` in the check form.
        """
        return (
            normalize_check_type(getattr(template_item, "check_type", None)) == EXPIRY
            and not getattr(template_item, "inventory_item_id", None)
            and not EquipmentCheckService._deployed_lots(template_item)
        )

    @classmethod
    def _failure_needs_note(
        cls,
        status: Optional[str],
        quantity_found: Optional[int],
        level_reading: Optional[float],
        template_item: Optional[Position],
        submitted_expiration: Optional[date],
        today: date,
    ) -> bool:
        """Whether this answer is a failure only a note can explain (W46-13).

        Mirrors ``failureNeedsNote`` in the check form exactly, so a payload
        the form would send is never refused here. A count or a reading carries
        its own number, and an expired unit carries its date; what does not
        explain itself is a crew member's own Fail or Out of service, which
        without a note tells the officer only that something failed — or takes
        the rig off the fleet board with no reason recorded.

        Expiry is exempt if *either* date the system holds says expired: the
        form reads the soonest lot aboard (``_soonest_expiration``), while the
        force-fail in ``_compute_check_status`` reads the item's own column.
        Taking either keeps the exemption at least as wide as the form's.
        """
        if status not in ("fail", "out_of_service"):
            return False
        if quantity_found is not None or level_reading is not None:
            return False
        # Absent says what is wrong — it is not on the truck. Out of service on
        # a presence line still needs one: it is there, so why can't it be used?
        if (
            status == "fail"
            and template_item is not None
            and normalize_check_type(getattr(template_item, "check_type", None))
            == PRESENCE
        ):
            return False
        if template_item is not None:
            dates = [
                cls._soonest_expiration(template_item),
                cls._resolve_expiration({}, template_item),
            ]
        else:
            dates = [submitted_expiration]
        return not any(d is not None and d < today for d in dates)

    @classmethod
    def _require_failure_notes(
        cls,
        items_data: List[Dict[str, Any]],
        template_items_map: Mapping[str, Position],
        *,
        today: date,
        existing_map: Optional[Dict[str, ShiftEquipmentCheckItem]] = None,
    ) -> None:
        """Refuse a submission whose chosen failures carry no note.

        Runs before anything is written. ``existing_map`` is the resumed
        check's stored rows: ``complete_incomplete_check`` keeps a stored
        value for any key the request omits, so the verdict has to be made on
        the merged answer, not the request alone. A whitespace-only note is
        no note — the form trims before it decides.
        """
        missing: List[str] = []
        for item in items_data:
            tmpl_id = str(item.get("template_item_id") or "")
            existing = (existing_map or {}).get(tmpl_id)
            status = item.get("status", "not_checked")
            if existing is not None:
                # Same merge complete_incomplete_check applies to the status.
                if existing.status != "not_checked" and status == "not_checked":
                    status = existing.status
                notes = item["notes"] if "notes" in item else existing.notes
                quantity = item.get("quantity_found", existing.quantity_found)
                reading = item.get("level_reading", existing.level_reading)
            else:
                notes = item.get("notes")
                quantity = item.get("quantity_found")
                reading = item.get("level_reading")
            if not cls._failure_needs_note(
                status,
                quantity,
                reading,
                template_items_map.get(tmpl_id),
                item.get("expiration_date"),
                today,
            ):
                continue
            if notes and notes.strip():
                continue
            name = str(item.get("item_name") or "Unnamed item")
            missing.append(name if len(name) <= 40 else name[:39] + "…")

        if not missing:
            return
        # Bounded so the message stays under safe_error_detail's length cap,
        # which would otherwise replace it with a generic error.
        shown = ", ".join(missing[:3])
        if len(missing) > 3:
            shown += f" and {len(missing) - 3} more"
        raise ValueError(
            "Add a note saying what's wrong to each item marked Fail or "
            f"Out of service: {shown}"
        )

    @classmethod
    def _require_answers(
        cls,
        items_data: List[Dict[str, Any]],
        template_items_map: Mapping[str, Position],
        *,
        today: date,
        existing_map: Optional[Dict[str, ShiftEquipmentCheckItem]] = None,
    ) -> None:
        """Refuse a check with a required item unanswered (EC2-23).

        "Not on truck" is not an answer to a required item: a required item
        that is missing is a failure, with a note saying so. Items the request
        leaves out count as unanswered, which only a standalone check can do.

        Runs before anything is written, so it reads the verdict the server is
        about to reach: an expired unit, or a count under its floor, is a
        failure whatever was tapped, and so is answered. ``existing_map`` as in
        ``_require_failure_notes``.
        """
        submitted = {str(i.get("template_item_id") or ""): i for i in items_data}
        unanswered: List[str] = []
        for tmpl_id, template_item in template_items_map.items():
            if not template_item.is_required:
                continue
            item = submitted.get(tmpl_id, {})
            existing = (existing_map or {}).get(tmpl_id)
            status = item.get("status", "not_checked")
            quantity = item.get("quantity_found")
            if existing is not None:
                if status == "not_checked":
                    status = existing.status
                quantity = item.get("quantity_found", existing.quantity_found)
            if status not in ("not_checked", "not_applicable"):
                continue
            name = str(template_item.name or "Unnamed item")
            shown_name = name if len(name) <= 40 else name[:39] + "…"
            if tmpl_id not in submitted:
                # Nothing below applies: only a submitted line is scored, so an
                # expired unit left out would be recorded nowhere.
                unanswered.append(shown_name)
                continue
            expiration = cls._resolve_expiration(item, template_item)
            if expiration is not None and expiration < today:
                continue
            floor = cls._template_floor(template_item)
            if (
                status == "not_checked"
                and floor is not None
                and quantity is not None
                and quantity < floor
            ):
                continue
            unanswered.append(shown_name)

        if not unanswered:
            return
        # Bounded for the same reason as _require_failure_notes.
        shown = ", ".join(unanswered[:3])
        if len(unanswered) > 3:
            shown += f" and {len(unanswered) - 3} more"
        raise ValueError(
            "Answer every required item before filing the check. If one is not "
            f"on the truck, mark it Fail: {shown}"
        )

    @staticmethod
    def _snapshot_from_template(
        item: Dict[str, Any],
        template_item: Position,
    ) -> None:
        """Overwrite an item's descriptive fields with the template's own.

        None of these is an observation the crew makes — they identify *which*
        unit was checked. Taking them from the request lets a client file a
        result whose serial or lot disagrees with the authoritative row it
        claims to answer, and every report downstream reads the snapshot.

        Two quantities are snapshotted because a count now answers two
        questions. ``required_quantity`` is Min to Pass, taken raw off the
        column: with ``critical_minimum_quantity`` it is the pass floor
        ``_compute_check_status`` and the recompute on completion judge by.
        ``expected_quantity`` is par as ``_target_quantity`` resolves it — the
        same resolution ``_is_short`` and the swap limits use — so the filed
        record and the crew-facing screens measure a shortfall the same way.
        ``count_unit`` keeps what was counted, the way ``level_unit`` does.
        """
        item["item_name"] = template_item.name
        item["compartment_name"] = template_item._check_compartment_name
        item["check_type"] = template_item.check_type
        item["required_quantity"] = template_item.required_quantity
        item["expected_quantity"] = EquipmentCheckService._target_quantity(
            template_item
        )
        item["count_unit"] = (
            getattr(template_item, "unit_of_measure", None)
            if normalize_check_type(template_item.check_type) == COUNT
            else None
        )
        item["critical_minimum_quantity"] = template_item.critical_minimum_quantity
        item["level_unit"] = template_item.level_unit
        item["serial_number"] = template_item.serial_number
        # From the same lot, the soonest aboard, or the line's own when no lot
        # is recorded.
        item["lot_number"] = EquipmentCheckService._soonest_lot_number(template_item)
        dated = EquipmentCheckService._soonest_dated_lot(template_item)
        item["expiration_date"] = (
            dated.expiration_date if dated else template_item.expiration_date
        )

    # ------------------------------------------------------------------
    # Check Submission
    # ------------------------------------------------------------------

    async def submit_check(
        self,
        shift_id: str,
        organization_id: str,
        checked_by: str,
        data: Dict[str, Any],
        allow_manage: bool = False,
    ) -> Optional[ShiftEquipmentCheck]:
        """Submit an equipment check for a shift.

        The database unique constraint is the concurrency authority.  The
        early lookup provides a friendly fast path, while the flush below
        claims the shift/template slot before item, inventory, deficiency, or
        notification effects are produced.
        """
        result = await self.db.execute(
            select(Shift).where(
                Shift.id == shift_id,
                Shift.organization_id == organization_id,
            )
        )
        shift = result.scalars().first()
        if not shift:
            raise ValueError("Shift not found")
        today = await resolve_org_today(self.db, organization_id)

        # A submit grant permits members to perform checks, but does not grant
        # org-wide authority over every shift.  Limit ordinary submitters to
        # shifts they actively crew; the named shift officer and equipment
        # check managers have an explicit per-shift/org-wide override.
        assignment = None
        is_shift_officer = str(shift.shift_officer_id or "") == str(checked_by)
        if not allow_manage and not is_shift_officer:
            assignment_result = await self.db.execute(
                select(ShiftAssignment).where(
                    ShiftAssignment.shift_id == shift_id,
                    ShiftAssignment.organization_id == organization_id,
                    ShiftAssignment.user_id == checked_by,
                    ShiftAssignment.assignment_status.in_(
                        [AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED]
                    ),
                )
            )
            assignment = assignment_result.scalars().first()
            if not assignment:
                raise PermissionError("Not authorized to submit a check for this shift")

        items_data = data.pop("items", [])
        seals_data = data.pop("seals", []) or []
        template_id = data.get("template_id")
        client_submission_id = data.get("client_submission_id")
        content_revision = data.get("content_revision")
        selected_template = None
        started: Optional[_StartedChecklist] = None
        check_timing = "start_of_shift"

        if not items_data:
            raise ValueError("At least one checklist item is required")

        # Resolve an acknowledged retry before consulting mutable template
        # state. The template may have been disabled, reassigned, deleted, or
        # edited after this transaction committed but before its response was
        # lost; none of those changes should turn a successful retry into 400.
        if client_submission_id:
            retry_result = await self.db.execute(
                select(ShiftEquipmentCheck).where(
                    ShiftEquipmentCheck.organization_id == organization_id,
                    ShiftEquipmentCheck.client_submission_id == client_submission_id,
                )
            )
            retry = retry_result.scalars().first()
            if retry is not None:
                if retry.shift_id != shift_id or retry.template_id != template_id:
                    raise EquipmentCheckConflictError(
                        "This client submission ID was already used for another check"
                    )
                # Returned whatever its aggregate status. A key is minted fresh
                # per submission attempt, so a repeat is always a replay of the
                # same payload rather than new intent; an accepted-but-incomplete
                # draft that fell through to revalidation here answered a
                # successful retry with a 400 whenever the template had since
                # been edited, reassigned or disabled — and the offline queue
                # counts that 400 toward the ceiling that discards the entry.
                return await self.get_check(retry.id, organization_id)

        if template_id:
            position = getattr(assignment, "position", None)
            position = getattr(position, "value", position)
            position = None if allow_manage or is_shift_officer else position
            started = await self._started_checklist(
                str(template_id), organization_id, content_revision, shift.apparatus_id
            )
            if started is not None:
                # Where the version is aimed now decides a check not yet filed.
                # One already filed part-way was this shift's when it was, and
                # stays so if the officer has since listed other checklists.
                if not await self._part_filed_on(
                    started,
                    shift,
                    organization_id,
                    None if allow_manage else checked_by,
                ) and not await self._started_checklist_applies(
                    started, shift, organization_id, position
                ):
                    raise ValueError("Template is not applicable to this shift")
                check_timing = started.checklist.check_timing
                template_items_map: Mapping[str, Position] = started.questions
            else:
                applicable_templates = await self._resolve_templates(
                    shift, organization_id, position
                )
                selected_template = next(
                    (t for t in applicable_templates if str(t.id) == str(template_id)),
                    None,
                )
                if selected_template is None:
                    raise ValueError("Template is not applicable to this shift")
                check_timing = selected_template.check_timing
                template_items_map = await self._positions_answered(
                    str(template_id),
                    organization_id,
                    await self._load_checkable_template_items(
                        organization_id, str(template_id)
                    ),
                    shift.apparatus_id,
                )
            self._validate_and_snapshot_submission(
                items_data, template_items_map, today=today
            )
        else:
            # Shift checks without a template have no authoritative item set.
            template_items_map = {}
        self._require_failure_notes(items_data, template_items_map, today=today)

        # Prevent duplicate submission for same shift+template
        if template_id:
            existing_result = await self.db.execute(
                select(ShiftEquipmentCheck).where(
                    ShiftEquipmentCheck.shift_id == shift_id,
                    ShiftEquipmentCheck.template_id == template_id,
                )
            )
            existing_check = existing_result.scalars().first()
            if existing_check:
                if existing_check.overall_status == "incomplete":
                    # Forward the manage override: a manager finishing another
                    # member's incomplete check enters through this path too,
                    # and without allow_any the ownership guard below reports
                    # "Check not found" for a check the manager is explicitly
                    # allowed to complete.
                    return await self.complete_incomplete_check(
                        check_id=existing_check.id,
                        organization_id=organization_id,
                        checked_by=checked_by,
                        data={
                            "items": items_data,
                            # The form always resubmits through submit_check, so
                            # resuming a saved check lands here rather than in
                            # the post-flush branch below. Dropping the seals
                            # would file the passes an intact seal cleared while
                            # discarding the record that justified them.
                            "seals": seals_data,
                            "notes": data.get("notes"),
                            "signature_data": data.get("signature_data"),
                            "client_submission_id": client_submission_id,
                            "content_revision": content_revision,
                        },
                        allow_any=allow_manage,
                    )
                if (
                    client_submission_id
                    and existing_check.client_submission_id == client_submission_id
                ):
                    return await self.get_check(existing_check.id, organization_id)
                raise EquipmentCheckConflictError(
                    "A check for this template has already "
                    "been submitted for this shift"
                )

        # Not before the resume above: a saved check keeps the answers it already
        # holds, and is judged on those and these together.
        self._require_answers(items_data, template_items_map, today=today)

        # Loaded before the status computation, not after: expiry is decided
        # from the template item (see _compute_check_status), so the map has to
        # exist before any item can be force-failed.
        total, completed, failed, overall_status = self._compute_check_status(
            items_data, template_items_map, today=today
        )

        # shifts.apparatus_id is polymorphic — it holds an apparatus.id for a
        # department on the full Apparatus module and a basic_apparatus.id for
        # one that only completed onboarding (see utils/apparatus_ref). This
        # column is a real FK to apparatus.id, so the raw shift value cannot be
        # copied across: for a BasicApparatus department it named no apparatus
        # row and every submission failed the constraint with a 500. Resolve it,
        # and store NULL when the department has no full apparatus record for
        # the vehicle — the column is nullable with SET NULL precisely because
        # a check need not be attributable to one.
        apparatus_ref = await resolve_apparatus_ref(
            self.db, shift.apparatus_id, organization_id
        )

        check = ShiftEquipmentCheck(
            id=generate_uuid(),
            organization_id=organization_id,
            shift_id=shift_id,
            template_id=template_id,
            template_revision=(
                started.revision
                if started is not None
                else getattr(selected_template, "content_revision", None)
            ),
            apparatus_id=apparatus_ref.full_id,
            checked_by=checked_by,
            checked_at=datetime.now(timezone.utc),
            check_timing=check_timing,
            overall_status=overall_status,
            total_items=total,
            completed_items=completed,
            failed_items=failed,
            notes=data.get("notes"),
            signature_data=data.get("signature_data"),
            client_submission_id=client_submission_id,
        )
        self.db.add(check)

        # Claim the unique slot before any operational side effects. Concurrent
        # transactions both can miss the advisory lookup above; precisely one
        # flush succeeds and the loser deterministically resumes/returns the
        # winner or receives a conflict.
        try:
            await self.db.flush()
        except IntegrityError:
            await self.db.rollback()
            ownership_predicates = [
                and_(
                    ShiftEquipmentCheck.shift_id == shift_id,
                    ShiftEquipmentCheck.template_id == template_id,
                )
            ]
            if client_submission_id:
                ownership_predicates.append(
                    and_(
                        ShiftEquipmentCheck.organization_id == organization_id,
                        ShiftEquipmentCheck.client_submission_id
                        == client_submission_id,
                    )
                )
            winner_result = await self.db.execute(
                select(ShiftEquipmentCheck).where(or_(*ownership_predicates))
            )
            winner = winner_result.scalars().first()
            if winner is None:
                # The integrity failure was unrelated to idempotency.
                raise
            if winner.shift_id != shift_id or winner.template_id != template_id:
                raise EquipmentCheckConflictError(
                    "This client submission ID was already used for another check"
                )
            if winner.overall_status == "incomplete":
                return await self.complete_incomplete_check(
                    check_id=winner.id,
                    organization_id=organization_id,
                    checked_by=checked_by,
                    data={
                        "items": items_data,
                        "seals": seals_data,
                        "notes": data.get("notes"),
                        "signature_data": data.get("signature_data"),
                        "client_submission_id": client_submission_id,
                        "content_revision": content_revision,
                    },
                    allow_any=allow_manage,
                )
            if (
                client_submission_id
                and winner.client_submission_id == client_submission_id
            ):
                return await self.get_check(winner.id, organization_id)
            raise EquipmentCheckConflictError(
                "A check for this template has already been submitted for this shift"
            )

        await self._create_check_items(
            check.id, items_data, template_items_map, organization_id, checked_by
        )
        if seals_data and template_id:
            await self._create_check_seals(
                check.id,
                seals_data,
                (
                    started.sealed_compartment_ids
                    if started is not None
                    else await self._sealed_compartment_ids(template_id)
                ),
            )

        # A failed line alerts and flags the truck whatever else was left
        # unanswered (EC2-19): a check with one optional item blank is filed as
        # incomplete, and that hid an out-of-service SCBA from everyone.
        await self._update_apparatus_deficiency(
            shift.apparatus_id,
            organization_id,
            "fail" if failed else overall_status,
        )
        if failed:
            critical_items, warning_items = self._failure_alert_items(items_data)
            await self._send_check_failure_notification(
                organization_id=organization_id,
                shift=shift,
                checked_by=checked_by,
                template_id=template_id,
                failed_count=failed,
                total_count=total,
                critical_items=critical_items,
                warning_items=warning_items,
                unfinished=overall_status == "incomplete",
            )

        try:
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise
        await self._reorder_after_counts(organization_id, checked_by)
        return await self.get_check(check.id, organization_id)

    async def submit_standalone_check(
        self,
        organization_id: str,
        checked_by: str,
        data: Dict[str, Any],
    ) -> Optional[ShiftEquipmentCheck]:
        """Submit a standalone equipment check not tied to a shift."""
        template_id = data.get("template_id")
        if not template_id:
            raise ValueError("template_id is required")

        # A retry after a lost response replays to the check already filed,
        # before any template state is consulted — as submit_check does for a
        # shift check (EC2-17, pitfall #36).
        client_submission_id = data.get("client_submission_id")
        if client_submission_id:
            filed = await self._standalone_replay(
                organization_id, client_submission_id, template_id
            )
            if filed is not None:
                return filed

        result = await self.db.execute(
            select(EquipmentCheckTemplate).where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
        )
        template = result.scalars().first()
        if not template:
            raise ValueError("Template not found")

        apparatus_id = data.get("apparatus_id") or template.apparatus_id
        # A client-supplied apparatus_id must belong to the caller's org — the
        # template's own apparatus_id is already org-scoped.
        if data.get("apparatus_id"):
            appt_result = await self.db.execute(
                select(Apparatus.id).where(
                    Apparatus.id == apparatus_id,
                    Apparatus.organization_id == organization_id,
                )
            )
            if appt_result.scalar_one_or_none() is None:
                raise ValueError("Apparatus not found")

        started = await self._started_checklist(
            str(template_id),
            organization_id,
            data.get("content_revision"),
            apparatus_id,
        )
        # Disabled templates remain available to managers for historical and
        # editing views, but must not create new operational check records.
        if started is None and not template.is_active:
            raise ValueError("Template not found")

        items_data = data.pop("items", [])
        seals_data = data.pop("seals", []) or []

        if not items_data:
            raise ValueError("At least one checklist item is required")

        # See submit_check: the template map decides expiry, so it is loaded
        # before the status computation rather than just before the write.
        # Loaded with the compartment label (rather than by submitted id) so the
        # snapshot below can take every identifying field from the template.
        template_items_map = (
            started.questions
            if started is not None
            else await self._positions_answered(
                str(template_id),
                organization_id,
                await self._load_checkable_template_items(
                    organization_id, str(template_id)
                ),
                apparatus_id,
            )
        )
        # A standalone check may deliberately cover part of a template, so
        # completeness is not required here as it is for a shift check — but
        # every row still takes the shared observation-validation and snapshot
        # path. Without this, serial and lot numbers reached the stored result
        # (and every report reading it) straight from the request.
        today = await resolve_org_today(self.db, organization_id)
        self._validate_and_snapshot_submission(
            items_data, template_items_map, require_all=False, today=today
        )
        self._require_failure_notes(items_data, template_items_map, today=today)
        self._require_answers(items_data, template_items_map, today=today)
        total, completed, failed, overall_status = self._compute_check_status(
            items_data, template_items_map, today=today
        )

        check = ShiftEquipmentCheck(
            id=generate_uuid(),
            organization_id=organization_id,
            shift_id=None,
            template_id=template_id,
            template_revision=(
                started.revision
                if started is not None
                else getattr(template, "content_revision", None)
            ),
            apparatus_id=apparatus_id,
            checked_by=checked_by,
            checked_at=datetime.now(timezone.utc),
            check_timing=(
                started.checklist.check_timing
                if started is not None
                else template.check_timing
            ),
            check_context="standalone",
            overall_status=overall_status,
            total_items=total,
            completed_items=completed,
            failed_items=failed,
            notes=data.get("notes"),
            signature_data=data.get("signature_data"),
            client_submission_id=client_submission_id,
        )
        self.db.add(check)
        try:
            await self.db.flush()
        except IntegrityError:
            # Two deliveries of one attempt raced past the lookup above; the
            # unique key let one through, and this one replays to it.
            await self.db.rollback()
            if client_submission_id:
                filed = await self._standalone_replay(
                    organization_id, client_submission_id, template_id
                )
                if filed is not None:
                    return filed
            raise

        await self._create_check_items(
            check.id, items_data, template_items_map, organization_id, checked_by
        )
        if seals_data:
            await self._create_check_seals(
                check.id,
                seals_data,
                (
                    started.sealed_compartment_ids
                    if started is not None
                    else await self._sealed_compartment_ids(template_id)
                ),
            )

        await self._update_apparatus_deficiency(
            apparatus_id, organization_id, "fail" if failed else overall_status
        )
        if failed:
            critical_items, warning_items = self._failure_alert_items(items_data)
            await self._send_check_failure_notification(
                organization_id=organization_id,
                shift=self._alert_context(None, apparatus_id, today),
                checked_by=checked_by,
                template_id=template_id,
                failed_count=failed,
                total_count=total,
                critical_items=critical_items,
                warning_items=warning_items,
                unfinished=overall_status == "incomplete",
            )

        try:
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise
        await self._reorder_after_counts(organization_id, checked_by)
        return await self.get_check(check.id, organization_id)

    async def _standalone_replay(
        self, organization_id: str, client_submission_id: str, template_id: str
    ) -> Optional[ShiftEquipmentCheck]:
        """The standalone check this submission key already filed, if any.

        A key is minted per attempt, so a match is a replay of the same
        submission. One that filed a different check is refused rather than
        answered with someone else's record.
        """
        result = await self.db.execute(
            select(ShiftEquipmentCheck).where(
                ShiftEquipmentCheck.organization_id == organization_id,
                ShiftEquipmentCheck.client_submission_id == client_submission_id,
            )
        )
        filed = result.scalars().first()
        if filed is None:
            return None
        if filed.shift_id is not None or filed.template_id != template_id:
            raise EquipmentCheckConflictError(
                "This client submission ID was already used for another check"
            )
        return await self.get_check(filed.id, organization_id)

    async def _lock_check_with_items(
        self, check_id: str, organization_id: str
    ) -> Optional[ShiftEquipmentCheck]:
        """The check and its item rows, locked and read as last committed."""
        result = await self.db.execute(
            select(ShiftEquipmentCheck)
            .where(
                ShiftEquipmentCheck.id == check_id,
                ShiftEquipmentCheck.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        check: Optional[ShiftEquipmentCheck] = result.scalars().first()
        if check is not None:
            # Read by hand: a relationship loader does not take the lock, so
            # it would answer from the older snapshot.
            item_rows = await self.db.execute(
                select(ShiftEquipmentCheckItem)
                .where(ShiftEquipmentCheckItem.check_id == check.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            set_committed_value(check, "items", list(item_rows.scalars().all()))
        return check

    async def complete_incomplete_check(
        self,
        check_id: str,
        organization_id: str,
        checked_by: str,
        data: Dict[str, Any],
        allow_any: bool = False,
    ) -> Optional[ShiftEquipmentCheck]:
        """Complete remaining items on an incomplete check.

        Only the member who originally performed the check may complete it,
        unless ``allow_any`` is set (caller holds inventory.check_manage). This
        prevents an IDOR where any member could overwrite another member's
        safety-critical equipment check by supplying its id.

        Two completions arriving together (the crew and an officer, or a
        retried request) are taken one at a time (EC2-21): the check row is
        locked, and its items are a locking read, so the second one sees what
        the first filed rather than its own earlier snapshot (pitfall #27).
        """
        check = await self._lock_check_with_items(check_id, organization_id)
        # Treat "not yours" the same as "not found" so check ids can't be
        # enumerated by an unauthorized caller.
        if not check or (not allow_any and str(check.checked_by) != str(checked_by)):
            raise ValueError("Check not found")
        submission_id = data.get("client_submission_id")
        if (
            submission_id
            and check.overall_status != "incomplete"
            and check.client_submission_id == submission_id
        ):
            # This very completion was already filed and its answer lost.
            return await self.get_check(check.id, organization_id)
        if check.overall_status != "incomplete":
            raise ValueError("Only incomplete checks can be updated")

        # Repair the timing from the template while completing legacy checks
        # that may have trusted a client-provided value. This is particularly
        # important for end-of-shift close-out, which filters on this column.
        started: Optional[_StartedChecklist] = None
        if check.template_id:
            template_result = await self.db.execute(
                select(EquipmentCheckTemplate).where(
                    EquipmentCheckTemplate.id == check.template_id,
                    EquipmentCheckTemplate.organization_id == organization_id,
                )
            )
            template = template_result.scalars().first()
            if template is not None:
                started = await self._started_checklist(
                    str(check.template_id),
                    organization_id,
                    data.get("content_revision"),
                    await self._apparatus_checked(check, organization_id),
                )
                check.check_timing = (
                    started.checklist.check_timing
                    if started is not None
                    else template.check_timing
                )
                # The answers below are judged against this version, so it is
                # the one the check reopens on if it is saved part-way again.
                check.template_revision = (
                    started.revision
                    if started is not None
                    else getattr(template, "content_revision", None)
                )

        items_data = data.get("items", [])
        seals_data = data.get("seals", []) or []
        if not items_data:
            raise ValueError("At least one item is required")

        existing_map: Dict[str, ShiftEquipmentCheckItem] = {
            item.template_item_id: item for item in check.items if item.template_item_id
        }

        # A replacement logged while finishing an incomplete check has to reach
        # the template too — otherwise which write path the crew happened to
        # take decides whether the truck's record gets updated.
        template_items_map = (
            started.questions
            if started is not None
            else await self._positions_answered(
                str(check.template_id),
                organization_id,
                await self._load_checkable_template_items(
                    organization_id, str(check.template_id)
                ),
                await self._apparatus_checked(check, organization_id),
            )
        )
        today = await resolve_org_today(self.db, organization_id)
        self._validate_and_snapshot_submission(
            items_data, template_items_map, today=today
        )
        self._require_failure_notes(
            items_data, template_items_map, today=today, existing_map=existing_map
        )
        self._require_answers(
            items_data, template_items_map, today=today, existing_map=existing_map
        )
        # Officers were told about these when the check was first filed.
        already_reported = {
            str(item.template_item_id or "")
            for item in check.items
            if item.status in ("fail", "out_of_service")
        }

        for item_data in items_data:
            tmpl_id = item_data.get("template_item_id")
            existing = existing_map.get(tmpl_id) if tmpl_id else None
            if existing:
                # Refresh snapshot metadata from the current authoritative row;
                # none of these fields is an observation supplied by the crew.
                existing.item_name = item_data["item_name"]
                existing.compartment_name = item_data["compartment_name"]
                existing.check_type = item_data["check_type"]
                existing.required_quantity = item_data["required_quantity"]
                existing.expected_quantity = item_data["expected_quantity"]
                existing.count_unit = item_data["count_unit"]
                existing.critical_minimum_quantity = item_data[
                    "critical_minimum_quantity"
                ]
                existing.level_unit = item_data["level_unit"]
                existing.serial_number = item_data["serial_number"]
                existing.lot_number = item_data["lot_number"]
                new_status = item_data.get("status", "not_checked")
                if existing.status == "not_checked" or new_status != "not_checked":
                    existing.status = new_status
                existing.quantity_found = item_data.get(
                    "quantity_found", existing.quantity_found
                )
                existing.level_reading = item_data.get(
                    "level_reading", existing.level_reading
                )
                existing.notes = item_data.get("notes", existing.notes)
                tmpl_item = template_items_map.get(tmpl_id or "")
                live_item = self._line_to_update(tmpl_item)
                if (
                    live_item is not None
                    and item_data.get("quantity_found") is not None
                ):
                    # The member's id, as on a first submit: a restock report
                    # this count raises names who counted short.
                    self._reconcile_count_observation(
                        live_item,
                        item_data["quantity_found"],
                        organization_id,
                        checked_by,
                    )
                if live_item is not None:
                    await self._apply_replacement_date(
                        live_item,
                        item_data,
                        organization_id,
                        checked_by,
                        str(check.id),
                    )
                # Serials are inventory-owned. A replacement date survives only
                # where validation kept it: a crew-dated line.
                existing.serial_found = None
                if item_data.get(_REPLACEMENT_DATE) is not None:
                    existing.lot_found = item_data.get(_REPLACEMENT_LOT)
                    existing.expiration_found = item_data[_REPLACEMENT_DATE]
                    if item_data.get(_REPLACEMENT_LOT):
                        existing.lot_number = item_data["lot_number"]
                existing.updated_serial = False
                expiration = self._resolve_expiration({}, tmpl_item)
                existing.expiration_date = expiration
                existing.is_expired = bool(expiration and expiration < today)

        missing_rows = [
            item for item in items_data if item["template_item_id"] not in existing_map
        ]
        if missing_rows:
            created = await self._create_check_items(
                check.id,
                missing_rows,
                template_items_map,
                organization_id,
                checked_by,
            )
            check.items.extend(created)

        if seals_data and check.template_id:
            # Replaces rather than appends: finishing an incomplete check
            # re-reads the same bags, and the record has to say which seal the
            # crew actually saw.
            await self._create_check_seals(
                check.id,
                seals_data,
                (
                    started.sealed_compartment_ids
                    if started is not None
                    else await self._sealed_compartment_ids(str(check.template_id))
                ),
            )

        # Ignore any historic/client-created rows that are not questions on the
        # selected template.  They must not inflate totals or satisfy completion.
        all_items = [
            item
            for item in check.items
            if str(item.template_item_id or "") in template_items_map
        ]
        # Re-apply the same auto-fail rule the initial submit uses
        # (_compute_check_status): an expired item, or one found below its
        # required quantity, is forced to "fail" so completing an incomplete
        # check can't leave a safety-critical shortfall marked as passing and
        # under-count failed_items/overall_status (EC-10). Keeps the two write
        # paths consistent.
        for item in all_items:
            if item.is_expired:
                item.status = "fail"
            # An item answered "not on truck" has no count to be short of; see
            # _compute_check_status, which this mirrors.
            if item.status == "not_applicable":
                continue
            floor = self._pass_floor(
                item.required_quantity, item.critical_minimum_quantity
            )
            if floor is None:
                floor = self._template_floor(
                    template_items_map[str(item.template_item_id)]
                )
            found_qty = item.quantity_found
            if floor is not None and found_qty is not None and found_qty < floor:
                item.status = "fail"

        total = len(all_items)
        completed = sum(1 for i in all_items if i.status != "not_checked")
        failed = sum(1 for i in all_items if i.status in ("fail", "out_of_service"))

        if completed < total:
            check.overall_status = "incomplete"
        elif failed > 0:
            check.overall_status = "fail"
        else:
            check.overall_status = "pass"

        check.completed_items = completed
        check.failed_items = failed
        check.total_items = total

        if data.get("notes"):
            check.notes = data["notes"]
        if data.get("signature_data"):
            check.signature_data = data["signature_data"]
        if data.get("client_submission_id"):
            # Completing a draft is a distinct client operation. Persist its
            # key so a lost completion response can replay to this now-complete
            # record instead of conflicting with the draft's original key.
            check.client_submission_id = data["client_submission_id"]

        # Finishing a check is where most failures are found, so it alerts and
        # flags the apparatus exactly as a first submit does (EC2-16; keeps
        # the two write paths consistent, per EC-10 above). The alert goes out
        # for a failure this save found, not again for one already reported.
        await self._update_apparatus_deficiency(
            check.apparatus_id,
            organization_id,
            "fail" if failed else check.overall_status,
        )
        if any(
            i.status in ("fail", "out_of_service")
            and str(i.template_item_id or "") not in already_reported
            for i in all_items
        ):
            critical_items, warning_items = self._failure_alert_items(
                [
                    {
                        "item_name": i.item_name,
                        "compartment_name": i.compartment_name,
                        "check_type": i.check_type,
                        "status": i.status,
                        "quantity_found": i.quantity_found,
                        "expected_quantity": i.expected_quantity,
                        "required_quantity": i.required_quantity,
                        "critical_minimum_quantity": i.critical_minimum_quantity,
                        "count_unit": i.count_unit,
                    }
                    for i in all_items
                ]
            )
            shift = None
            if check.shift_id:
                shift = await self.db.scalar(
                    select(Shift).where(
                        Shift.id == check.shift_id,
                        Shift.organization_id == organization_id,
                    )
                )
            await self._send_check_failure_notification(
                organization_id=organization_id,
                shift=self._alert_context(shift, check.apparatus_id, today),
                checked_by=checked_by,
                template_id=check.template_id,
                failed_count=failed,
                total_count=total,
                critical_items=critical_items,
                warning_items=warning_items,
                unfinished=check.overall_status == "incomplete",
            )

        await self.db.commit()
        await self._reorder_after_counts(organization_id, checked_by)
        return await self.get_check(check.id, organization_id)

    async def _apparatus_checked(
        self, check: ShiftEquipmentCheck, organization_id: str
    ) -> Optional[str]:
        """The truck a stored check is about, as its shift names it."""
        if check.apparatus_id:
            return str(check.apparatus_id)
        if not check.shift_id:
            return None
        apparatus_id: Optional[str] = await self.db.scalar(
            select(Shift.apparatus_id).where(
                Shift.id == check.shift_id, Shift.organization_id == organization_id
            )
        )
        return apparatus_id

    async def get_checks_for_shift(
        self,
        shift_id: str,
        organization_id: str,
        check_timing: Optional[str] = None,
    ) -> List[ShiftEquipmentCheck]:
        """Get all completed checks for a shift."""
        query = (
            select(ShiftEquipmentCheck)
            .where(
                ShiftEquipmentCheck.shift_id == shift_id,
                ShiftEquipmentCheck.organization_id == organization_id,
            )
            .options(selectinload(ShiftEquipmentCheck.items))
            .order_by(ShiftEquipmentCheck.checked_at.desc())
        )

        if check_timing:
            query = query.where(ShiftEquipmentCheck.check_timing == check_timing)

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_check(
        self, check_id: str, organization_id: str
    ) -> Optional[ShiftEquipmentCheck]:
        """Get a single completed check with items, in checklist order.

        Two things the plain relationship load does not give, both of which a
        completed check is read for:

        - **Who signed it.** ``checked_by_name`` is not a column, so without
          resolving it here the response carries a null and the member-facing
          detail screen prints "Unknown" over a record whose whole purpose is
          to say who inspected the truck. Every other endpoint that returns a
          check already resolves it; this one was the outlier.
        - **The order it was filled in.** The relationship has no ``order_by``,
          so the items come back in whatever order the rows are yielded — a
          different order on different reads, and never the checklist's own.
          A crew reading a record back is walking the same truck in the same
          sequence, so the response follows the template's compartment and item
          sort order, falling back to the snapshot labels for rows whose
          template item has since been deleted.
        """
        result = await self.db.execute(
            select(ShiftEquipmentCheck)
            .where(
                ShiftEquipmentCheck.id == check_id,
                ShiftEquipmentCheck.organization_id == organization_id,
            )
            .options(selectinload(ShiftEquipmentCheck.items))
        )
        check: Optional[ShiftEquipmentCheck] = result.scalars().first()
        if check is None:
            return check

        if check.checked_by:
            names = await self._get_user_name_map([check.checked_by])
            check.checked_by_name = names.get(str(check.checked_by))

        order_result = await self.db.execute(
            select(
                CheckTemplateItem.id,
                CheckTemplateCompartment.sort_order,
                CheckTemplateItem.sort_order,
            )
            .join(
                CheckTemplateCompartment,
                CheckTemplateItem.compartment_id == CheckTemplateCompartment.id,
            )
            .where(
                CheckTemplateItem.id.in_(
                    [i.template_item_id for i in check.items if i.template_item_id]
                )
            )
        )
        positions = {
            str(item_id): (compartment_order or 0, item_order or 0)
            for item_id, compartment_order, item_order in order_result.all()
        }
        # Rows with no surviving template item sort last, among themselves by
        # the labels the check snapshotted -- still deterministic, just not
        # recoverable to the original sequence.
        check.items.sort(
            key=lambda i: (
                0 if str(i.template_item_id or "") in positions else 1,
                positions.get(str(i.template_item_id or ""), (0, 0)),
                i.compartment_name or "",
                i.item_name or "",
            )
        )
        return check

    # ------------------------------------------------------------------
    # My Checklists (Member Page)
    # ------------------------------------------------------------------

    async def get_my_checklists(
        self,
        user_id: str,
        organization_id: str,
    ) -> List[Dict[str, Any]]:
        """Get a user's checklists: today and later, plus missed recent ones.

        A shift dated within the last ``MY_CHECKLISTS_OVERDUE_DAYS`` stays on
        the list only while one of its checks is unfiled. That is what lets My
        Checklists mark a passed day overdue and the fleet board rank it first,
        and it keeps an overnight shift's end-of-shift check reachable after
        midnight. Older misses drop off the member's list; the fleet board and
        the compliance report still count them.
        """
        today = await resolve_org_today(self.db, organization_id)
        now = datetime.now(timezone.utc)
        earliest = today - timedelta(days=MY_CHECKLISTS_OVERDUE_DAYS)
        # Get user's active shift assignments with shift data. Same status
        # filter as the submit guard in submit_check: a declined/cancelled
        # assignment can't submit a check, so listing its checklists here
        # advertises work whose "Start Check" is guaranteed a 403.
        result = await self.db.execute(
            select(ShiftAssignment, Shift)
            .join(Shift, Shift.id == ShiftAssignment.shift_id)
            .where(
                ShiftAssignment.user_id == user_id,
                Shift.organization_id == organization_id,
                Shift.shift_date >= earliest,
                ShiftAssignment.assignment_status.in_(
                    [AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED]
                ),
            )
            .order_by(Shift.shift_date)
        )
        rows = list(result.all())

        # Collect apparatus IDs for name lookup. Resolved across both apparatus
        # tables and org-scoped: shifts carry whichever id the shift form was
        # served, so a single-table lookup left every BasicApparatus department
        # with blank apparatus names here.
        apparatus_map = await resolve_apparatus_labels(
            self.db,
            {row[1].apparatus_id for row in rows if row[1].apparatus_id},
            organization_id,
        )

        # Batch-load existing checks for all of the user's shifts at once, then
        # resolve each shift from the already-loaded shift/assignment objects —
        # avoids re-fetching the shift, assignment, and checks per shift.
        shift_ids = [assignment.shift_id for assignment, _ in rows]
        checks_by_shift: Dict[str, Dict[str, ShiftEquipmentCheck]] = {}
        if shift_ids:
            checks_result = await self.db.execute(
                select(ShiftEquipmentCheck).where(
                    ShiftEquipmentCheck.shift_id.in_(shift_ids),
                    ShiftEquipmentCheck.organization_id == organization_id,
                )
            )
            for c in checks_result.scalars().all():
                if c.template_id is not None:
                    checks_by_shift.setdefault(str(c.shift_id), {})[c.template_id] = c

        checklists = []
        for assignment, shift in rows:
            shift_checklists = await self._checklists_for_shift(
                shift,
                organization_id,
                assignment.position,
                existing_checks=checks_by_shift.get(str(assignment.shift_id), {}),
            )
            apparatus_name = apparatus_map.get(shift.apparatus_id or "", "")
            is_past = shift.shift_date < today
            ended = self._shift_has_ended(shift, today, now)
            for cl in shift_checklists:
                if is_past and cl["is_completed"]:
                    continue
                cl["is_overdue"] = ended and not cl["is_completed"]
                cl["shift_id"] = assignment.shift_id
                cl["shift_date"] = shift.shift_date
                cl["apparatus_id"] = shift.apparatus_id
                cl["apparatus_name"] = apparatus_name
                checklists.append(cl)

        return checklists

    @staticmethod
    def _shift_has_ended(shift: Shift, today: date, now: datetime) -> bool:
        """Whether a shift is over, for marking its unfiled checks overdue.

        Overdue is judged by the shift's end, not its date: an overnight shift
        dated yesterday is still running at 2am, and its end-of-shift check is
        not late yet. A shift with no recorded end falls back to its date, so it
        turns overdue once its day has passed, as it did before.
        """
        end = getattr(shift, "end_time", None)
        if end is None:
            return shift.shift_date < today
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        return bool(end <= now)

    async def get_my_checklist_history(
        self,
        user_id: str,
        organization_id: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> List[ShiftEquipmentCheck]:
        """Get completed check history for a user."""
        query = (
            select(ShiftEquipmentCheck)
            .where(
                ShiftEquipmentCheck.checked_by == user_id,
                ShiftEquipmentCheck.organization_id == organization_id,
            )
            .options(selectinload(ShiftEquipmentCheck.items))
            .order_by(ShiftEquipmentCheck.checked_at.desc())
            .limit(limit)
            .offset(offset)
        )

        # The dates are days on the department's calendar, as in the reports: a
        # UTC day files a check made in the evening under the next one.
        if start_date or end_date:
            org_tz = await resolve_scheduling_timezone(self.db, organization_id)
            if start_date:
                query = query.where(
                    ShiftEquipmentCheck.checked_at
                    >= local_day_start_utc(start_date, org_tz)
                )
            if end_date:
                query = query.where(
                    ShiftEquipmentCheck.checked_at
                    < local_day_start_utc(end_date + timedelta(days=1), org_tz)
                )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    # ------------------------------------------------------------------
    # Last Check Results (for pre-populating new checks)
    # ------------------------------------------------------------------

    async def _latest_finished_check(
        self,
        template_id: str,
        organization_id: str,
        apparatus_id: Optional[str] = None,
    ) -> Optional[ShiftEquipmentCheck]:
        """The check the next crew is shown as "the last count".

        On a checklist trucks share, only the same truck's checks count, and
        with no truck named there is none to show: another truck's numbers and
        seals say nothing about this one (EC2-49).

        Shared by the results and seal prefills so the two never describe
        different checks.

        * **Finished, not started.** ``checked_at`` is stamped when a check is
          first saved and is not moved when a draft is completed, so ordering
          on it let a check started later outrank a draft finished later.
          ``updated_at`` is the completion time for a finished check: a check
          that passes on first submit is inserted once, and
          ``complete_incomplete_check`` refuses any check that is no longer
          incomplete, so the completing write is the row's last. A future
          path that edits a finished check must keep that true, or record a
          completion time of its own.
        * **The whole template.** A standalone check may deliberately cover
          part of a template (``submit_standalone_check``). It answers nothing
          about the items it skipped, so as "the last check" it blanked their
          prefill; one that recorded every checkable item counts. A shift
          check had to cover the template to be submitted at all.
        """
        if not apparatus_id and await self._is_shared(template_id, organization_id):
            return None
        # The rows _load_checkable_template_items treats as questions.
        checkable_ids = list(
            (
                await self.db.execute(
                    select(CheckTemplateItem.id)
                    .join(
                        CheckTemplateCompartment,
                        CheckTemplateItem.compartment_id == CheckTemplateCompartment.id,
                    )
                    .join(
                        EquipmentCheckTemplate,
                        CheckTemplateCompartment.template_id
                        == EquipmentCheckTemplate.id,
                    )
                    .where(
                        EquipmentCheckTemplate.id == template_id,
                        EquipmentCheckTemplate.organization_id == organization_id,
                        CheckTemplateItem.check_type.notin_(("header", "text")),
                    )
                )
            )
            .scalars()
            .all()
        )
        covered = (
            select(func.count(distinct(ShiftEquipmentCheckItem.template_item_id)))
            .where(
                ShiftEquipmentCheckItem.check_id == ShiftEquipmentCheck.id,
                ShiftEquipmentCheckItem.template_item_id.in_(checkable_ids),
            )
            .correlate(ShiftEquipmentCheck)
            .scalar_subquery()
        )
        filters = [
            ShiftEquipmentCheck.template_id == template_id,
            ShiftEquipmentCheck.organization_id == organization_id,
            ShiftEquipmentCheck.overall_status.in_(["pass", "fail"]),
            or_(
                ShiftEquipmentCheck.check_context != "standalone",
                covered >= len(checkable_ids),
            ),
        ]
        if apparatus_id:
            # A check on an onboarding apparatus names it only through its
            # shift. One that names its truck is that truck's, wherever the
            # shift was moved afterwards.
            filters.append(
                or_(
                    ShiftEquipmentCheck.apparatus_id == apparatus_id,
                    and_(
                        ShiftEquipmentCheck.apparatus_id.is_(None),
                        ShiftEquipmentCheck.shift_id.in_(
                            select(Shift.id).where(
                                Shift.organization_id == organization_id,
                                Shift.apparatus_id == apparatus_id,
                            )
                        ),
                    ),
                )
            )

        return (
            await self.db.execute(
                select(ShiftEquipmentCheck)
                .where(*filters)
                .order_by(
                    func.coalesce(
                        ShiftEquipmentCheck.updated_at, ShiftEquipmentCheck.checked_at
                    ).desc(),
                    ShiftEquipmentCheck.checked_at.desc(),
                    ShiftEquipmentCheck.id.desc(),
                )
                .limit(1)
            )
        ).scalar_one_or_none()

    async def get_last_check_results(
        self,
        template_id: str,
        organization_id: str,
        apparatus_id: Optional[str] = None,
    ) -> Dict[str, Dict[str, Any]]:
        """Return item results from the most recent completed check for a
        given template and (optionally) apparatus.  The response is keyed by
        ``template_item_id`` so the frontend can map values back onto the
        current template items."""

        latest_check = await self._latest_finished_check(
            template_id, organization_id, apparatus_id
        )

        if not latest_check:
            return {}

        items_result = await self.db.execute(
            select(ShiftEquipmentCheckItem).where(
                ShiftEquipmentCheckItem.check_id == latest_check.id,
            )
        )

        results: Dict[str, Dict[str, Any]] = {}
        for item in items_result.scalars().all():
            if not item.template_item_id:
                continue
            results[item.template_item_id] = {
                "status": item.status,
                "quantity_found": item.quantity_found,
                "level_reading": item.level_reading,
                "serial_number": item.serial_number,
                "lot_number": item.lot_number,
                # Prefilled so a crew reading a date off the unit sees what the
                # last crew recorded and only has to correct a mismatch.
                "expiration_date": item.expiration_date,
                "notes": item.notes,
            }

        return results

    async def get_last_check_seals(
        self,
        template_id: str,
        organization_id: str,
        apparatus_id: Optional[str] = None,
    ) -> Dict[str, Dict[str, Any]]:
        """Return the seal each sealed container carried at the last count.

        Keyed by ``template_compartment_id``, so the form can put the number
        the previous crew read next to the one in front of this crew. Equal
        numbers are the whole basis of the shortcut: the bag has not been
        opened since it was counted.
        """
        latest_check = await self._latest_finished_check(
            template_id, organization_id, apparatus_id
        )

        if not latest_check:
            return {}

        rows = (
            (
                await self.db.execute(
                    select(ShiftEquipmentCheckSeal).where(
                        ShiftEquipmentCheckSeal.check_id == latest_check.id
                    )
                )
            )
            .scalars()
            .all()
        )

        results: Dict[str, Dict[str, Any]] = {}
        for row in rows:
            if not row.template_compartment_id:
                continue
            results[row.template_compartment_id] = {
                "seal_number": row.seal_number,
                "intact": bool(row.intact),
                "checked_at": latest_check.checked_at,
            }
        return results

    # ------------------------------------------------------------------
    # Item History
    # ------------------------------------------------------------------

    async def get_item_check_history(
        self,
        template_item_id: str,
        organization_id: str,
        limit: int = 20,
    ) -> List[Dict[str, Any]]:
        """Get check history for a specific template item."""
        result = await self.db.execute(
            select(ShiftEquipmentCheckItem)
            .join(
                ShiftEquipmentCheck,
                ShiftEquipmentCheck.id == ShiftEquipmentCheckItem.check_id,
            )
            .where(
                ShiftEquipmentCheckItem.template_item_id == template_item_id,
                ShiftEquipmentCheck.organization_id == organization_id,
            )
            .order_by(ShiftEquipmentCheckItem.created_at.desc())
            .limit(limit)
        )
        items = list(result.scalars().all())

        # Enrich with checker names and shift dates
        check_ids = [i.check_id for i in items]
        if not check_ids:
            return []

        check_result = await self.db.execute(
            select(ShiftEquipmentCheck).where(ShiftEquipmentCheck.id.in_(check_ids))
        )
        checks = {c.id: c for c in check_result.scalars().all()}

        user_ids = [c.checked_by for c in checks.values() if c.checked_by]
        user_map = await self._get_user_name_map(user_ids)

        # Get shift dates
        shift_ids = [c.shift_id for c in checks.values()]
        shift_result = await self.db.execute(
            select(Shift).where(Shift.id.in_(shift_ids))
        )
        shift_map = {s.id: s for s in shift_result.scalars().all()}

        history = []
        for item in items:
            check = checks.get(item.check_id)
            shift = shift_map.get(check.shift_id) if check and check.shift_id else None
            history.append(
                {
                    "check_id": item.check_id,
                    "shift_id": (check.shift_id if check else None),
                    "shift_date": (shift.shift_date if shift else None),
                    "status": item.status,
                    "check_type": item.check_type,
                    "quantity_found": item.quantity_found,
                    "level_reading": item.level_reading,
                    "serial_number": item.serial_number,
                    "lot_number": item.lot_number,
                    "is_expired": item.is_expired,
                    "notes": item.notes,
                    "checked_by_name": (
                        user_map.get(check.checked_by, "")
                        if check and check.checked_by
                        else None
                    ),
                    "checked_at": (check.checked_at if check else None),
                }
            )

        return history

    # ------------------------------------------------------------------
    # Expiration Handling
    # ------------------------------------------------------------------

    async def get_supply_overview(
        self,
        organization_id: str,
        days_ahead: int = 30,
        today: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Supply-officer view: checklist items expiring soon on apparatus,
        joined with the ready replacement stock available to swap in.

        ``today`` is the department's date, resolved from the org if omitted.
        """
        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        cutoff = today + timedelta(days=days_ahead)

        result = await self.db.execute(
            select(
                CheckTemplateItem,
                CheckTemplateCompartment,
                EquipmentCheckTemplate,
            )
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                EquipmentCheckTemplate.organization_id == organization_id,
                in_supply_use(),
                # Two ways onto this worklist, asked here of a checklist
                # written for one apparatus. A shared one holds a set of
                # figures per truck, so _needs_supply asks it of each below. A date the officer can see
                # coming, and a crew's report that something was used or pulled
                # — the second has no expiration to sort by and would otherwise
                # sit unseen until someone ran a check.
                or_(
                    EquipmentCheckTemplate.apparatus_id.is_(None),
                    # Being edited: asked below of the line as published.
                    EquipmentCheckTemplate.is_active.is_(False),
                    and_(
                        CheckTemplateItem.has_expiration.is_(True),
                        CheckTemplateItem.expiration_date.isnot(None),
                        CheckTemplateItem.expiration_date <= cutoff,
                        ~CheckTemplateItem.deployed_lots.any(
                            CheckItemDeployedLot.quantity > 0
                        ),
                    ),
                    # The rows display the soonest date *aboard*, so the filter
                    # has to see it too. An item whose column reads next year
                    # while it carries a lot expiring this week belongs on this
                    # list, and matching only the column would hide exactly the
                    # case the deployed-lot table was added for.
                    CheckTemplateItem.id.in_(
                        select(CheckItemDeployedLot.template_item_id).where(
                            CheckItemDeployedLot.organization_id == organization_id,
                            CheckItemDeployedLot.quantity > 0,
                            CheckItemDeployedLot.expiration_date.isnot(None),
                            CheckItemDeployedLot.expiration_date <= cutoff,
                        )
                    ),
                    CheckTemplateItem.restock_needed.is_(True),
                    # A counted position below its target belongs here whether
                    # or not anyone filed a report — a check that recorded two
                    # of four is the same shortfall as a crew reporting it.
                    and_(
                        CheckTemplateItem.quantity_on_truck.isnot(None),
                        # Par as _target_quantity resolves it: the larger
                        # of the two columns.
                        CheckTemplateItem.quantity_on_truck
                        < func.greatest(
                            func.coalesce(CheckTemplateItem.required_quantity, 0),
                            func.coalesce(CheckTemplateItem.expected_quantity, 0),
                        ),
                    ),
                ),
            )
            .order_by(CheckTemplateItem.expiration_date.asc())
        )
        found = result.all()
        found = only(
            await PublishedChecklists(self.db).as_published(
                [(i, str(t.id)) for (i, _, t) in found]
            ),
            found,
        )
        aboard = await TruckStockService(self.db).expand(
            organization_id, [(i, str(t.id), t.apparatus_id) for (i, _, t) in found]
        )
        rows: List[Tuple[Position, CheckTemplateCompartment, Any]] = [
            (position, comp, tmpl)
            for item, comp, tmpl in found
            for position in aboard[str(item.id)]
            if (tmpl.apparatus_id and tmpl.is_active)
            or self._needs_supply(position, cutoff)
        ]
        # The query's own order, which the trucks' dates have replaced.
        rows.sort(key=lambda r: (r[0].expiration_date or date.min))

        apparatus_ids = {t.apparatus_id for (_, _, t) in rows if t.apparatus_id}
        apparatus_names: Dict[str, str] = {}
        if apparatus_ids:
            ares = await self.db.execute(
                select(Apparatus.id, Apparatus.name).where(
                    Apparatus.id.in_(apparatus_ids),
                    Apparatus.organization_id == organization_id,
                )
            )
            apparatus_names = {
                aid: name for aid, name in ares.all() if name is not None
            }

        inv_ids = [i.inventory_item_id for (i, _, _) in rows if i.inventory_item_id]
        inventory_service = InventoryService(self.db)
        lots_by_item = await inventory_service.get_lots_for_items(
            organization_id, inv_ids
        )
        item_names: Dict[str, str] = {}
        if inv_ids:
            # EC2-4: org-scope this name lookup (the adjacent apparatus_names query
            # already does). inventory_item_id is a client-supplied FK stored raw by
            # add_item/update_item; without this filter a checklist item pointing at
            # a foreign org's inventory item would render that item's NAME into the
            # checklist response (a cross-tenant read leak). A foreign id now resolves
            # to no name.
            nres = await self.db.execute(
                select(InventoryItem.id, InventoryItem.name).where(
                    InventoryItem.id.in_(inv_ids),
                    InventoryItem.organization_id == organization_id,
                )
            )
            item_names = {iid: name for iid, name in nres.all()}
        paths = await self._compartment_paths({str(t.id) for (_, _, t) in rows})

        items: List[Dict[str, Any]] = []
        for item, comp, tmpl in rows:
            exp = self._soonest_expiration(item)
            lots = lots_by_item.get(item.inventory_item_id or "", [])
            items.append(
                {
                    "template_item_id": item.id,
                    "item_name": item.name,
                    "compartment_name": comp.name,
                    # Outermost compartment first, as the checklist nests them
                    # ("Main Compartment", "Jump Bag"); readers that show one
                    # name keep using compartment_name.
                    "compartment_path": paths.get(str(comp.id), [comp.name]),
                    "template_id": tmpl.id,
                    "template_name": tmpl.name,
                    "apparatus_id": self._carried_by(item, tmpl.apparatus_id),
                    "apparatus_name": (
                        item.apparatus_name
                        if isinstance(item, TruckPosition)
                        else apparatus_names.get(tmpl.apparatus_id or "")
                    ),
                    "lot_number": self._soonest_lot_number(item),
                    "expiration_date": exp,
                    "days_until_expiration": (exp - today).days if exp else None,
                    "is_expired": bool(exp and exp < today),
                    "restock_needed": bool(item.restock_needed),
                    "restock_note": item.restock_note,
                    "restock_reported_at": item.restock_reported_at,
                    "quantity_on_truck": self._on_truck(item),
                    "target_quantity": self._target_quantity(item),
                    "is_short": self._is_short(item),
                    "inventory_item_id": item.inventory_item_id,
                    "inventory_item_name": (
                        item_names.get(item.inventory_item_id)
                        if item.inventory_item_id
                        else None
                    ),
                    # Stock that has itself expired on the shelf is not ready
                    # stock: swapping it in would fail the item on the next
                    # check. It stays in ready_lots (so the officer can see and
                    # pull it) but must not mask a restock need.
                    "ready_stock": sum(
                        lot.quantity
                        for lot in lots
                        if not (lot.expiration_date and lot.expiration_date < today)
                    ),
                    "ready_lots": [
                        {
                            "id": lot.id,
                            "lot_number": lot.lot_number,
                            "expiration_date": lot.expiration_date,
                            "quantity": lot.quantity,
                            "is_expired": bool(
                                lot.expiration_date and lot.expiration_date < today
                            ),
                        }
                        for lot in lots
                    ],
                }
            )

        return {"days_ahead": days_ahead, "total": len(items), "items": items}

    @staticmethod
    def _carried_by(position: Position, apparatus_id: Optional[str]) -> Optional[str]:
        """The truck a position is on, or None if no one truck is named."""
        if isinstance(position, TruckPosition):
            return str(position.apparatus_id)
        return apparatus_id

    @classmethod
    def _needs_supply(cls, position: Position, cutoff: date) -> bool:
        """Whether a position belongs on the supply worklist.

        The rule get_supply_overview's query applies to a checklist written
        for one apparatus; keep the two in step.
        """
        soonest = cls._soonest_expiration(position)
        if soonest is not None and soonest <= cutoff:
            return True
        if position.restock_needed:
            return True
        return position.quantity_on_truck is not None and cls._is_short(position)

    async def get_apparatus_inventory(
        self, apparatus_id: str, organization_id: str
    ) -> Dict[str, Any]:
        """What a given apparatus is carrying right now, compartment by
        compartment, with the ready stock behind each tracked item.

        Deliberately not a check. A check is a scheduled, signed, whole-truck
        pass that produces a report; this is the standing view a member opens
        at any hour to say "we used the last of these" or to put a fresh unit
        in a bracket. Forcing that through a check submission is what left
        mid-shift consumption unrecorded until the next morning.
        """
        today = await resolve_org_today(self.db, organization_id)

        apparatus = await self.db.scalar(
            select(Apparatus).where(
                Apparatus.id == apparatus_id,
                Apparatus.organization_id == organization_id,
            )
        )
        if apparatus is None:
            return {}

        stock = TruckStockService(self.db)
        shared = [
            template_id
            for template_id, trucks in (
                await stock.trucks_by_checklist(organization_id)
            ).items()
            if apparatus_id in trucks
        ]
        result = await self.db.execute(
            select(
                CheckTemplateItem,
                CheckTemplateCompartment,
                EquipmentCheckTemplate,
            )
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                EquipmentCheckTemplate.organization_id == organization_id,
                or_(
                    EquipmentCheckTemplate.apparatus_id == apparatus_id,
                    EquipmentCheckTemplate.id.in_(shared),
                ),
                in_supply_use(),
            )
            .order_by(
                CheckTemplateCompartment.sort_order.asc(),
                CheckTemplateItem.sort_order.asc(),
            )
        )
        loaded = result.all()
        await self._attach_unit_labels(organization_id, [i for (i, _, _) in loaded])
        found = only(
            await PublishedChecklists(self.db).as_published(
                [(i, str(t.id)) for (i, _, t) in loaded]
            ),
            loaded,
        )
        carried = await stock.for_trucks(
            organization_id,
            [i for (i, _, tmpl) in found if not tmpl.apparatus_id],
            {apparatus_id: apparatus.name},
        )
        rows: List[Tuple[Position, CheckTemplateCompartment, Any]] = [
            (carried.get((str(item.id), apparatus_id), item), comp, tmpl)
            for item, comp, tmpl in found
        ]

        inv_ids = [i.inventory_item_id for (i, _, _) in rows if i.inventory_item_id]
        inventory_service = InventoryService(self.db)
        lots_by_item = await inventory_service.get_lots_for_items(
            organization_id, inv_ids
        )
        reporter_names = await self._get_user_name_map(
            [i.restock_reported_by for (i, _, _) in rows if i.restock_reported_by]
        )

        compartments: List[Dict[str, Any]] = []
        by_compartment: Dict[str, Dict[str, Any]] = {}
        for item, compartment, _tmpl in rows:
            # Headers and free-text lines are checklist scaffolding, not things
            # anyone stocks; they would be dead rows in a supply view.
            if item.check_type in ("header", "text"):
                continue
            entry = by_compartment.get(compartment.id)
            if entry is None:
                entry = {
                    "compartment_id": compartment.id,
                    "compartment_name": compartment.name,
                    "items": [],
                }
                by_compartment[compartment.id] = entry
                compartments.append(entry)

            exp = self._soonest_expiration(item)
            lots = lots_by_item.get(item.inventory_item_id or "", [])
            in_date = [
                lot
                for lot in lots
                if not (lot.expiration_date and lot.expiration_date < today)
            ]
            entry["items"].append(
                {
                    "template_item_id": item.id,
                    "item_name": item.name,
                    "check_type": item.check_type,
                    "target_quantity": self._target_quantity(item),
                    "quantity_on_truck": self._on_truck(item),
                    "is_short": self._is_short(item),
                    "unit_of_measure": getattr(item, "unit_of_measure", None),
                    "deployed_lots": self._deployed_lot_payload(item, today),
                    "serial_number": item.serial_number,
                    "lot_number": self._soonest_lot_number(item),
                    "expiration_date": exp,
                    "days_until_expiration": (exp - today).days if exp else None,
                    "is_expired": bool(exp and exp < today),
                    "restock_needed": bool(item.restock_needed),
                    "restock_note": item.restock_note,
                    "restock_reported_at": item.restock_reported_at,
                    "restock_reported_by_name": (
                        reporter_names.get(str(item.restock_reported_by))
                        if item.restock_reported_by
                        else None
                    ),
                    "inventory_item_id": item.inventory_item_id,
                    "ready_stock": sum(lot.quantity for lot in in_date),
                    "ready_lots": [
                        {
                            "id": lot.id,
                            "lot_number": lot.lot_number,
                            "expiration_date": lot.expiration_date,
                            "quantity": lot.quantity,
                            "is_expired": False,
                        }
                        for lot in in_date
                    ],
                }
            )

        return {
            "apparatus_id": apparatus.id,
            "apparatus_name": apparatus.name,
            "compartments": compartments,
        }

    @staticmethod
    def _target_quantity(item: Position) -> Optional[int]:
        """Par: how many this position should hold, or None if not counted.

        Par is what a shortfall, a restock and a swap are measured against; it
        is not what fails the line (``_pass_floor`` decides that). Where both
        columns are set the larger wins, because restocking only up to a par
        below Min to Pass would leave the position failing after the restock.
        A template with only Min to Pass therefore has a par equal to it.

        When neither is positive this keeps the old ``required or expected``
        answer, so a position configured at 0 still reads as counted.
        """
        positive = [v for v in (item.expected_quantity, item.required_quantity) if v]
        if positive:
            return max(positive)
        count: Optional[int] = item.required_quantity or item.expected_quantity
        return count

    @staticmethod
    def _pass_floor(
        required_quantity: Optional[int], critical_minimum: Optional[int]
    ) -> Optional[int]:
        """The count below which a position fails, or None if nothing fails it.

        Min to Pass fails the line, and so does Critical Min even when Min to
        Pass is blank — the department chose that a count low enough to alert
        leadership is never a pass. Par is deliberately absent: short of par
        is a restock line, not a failure.

        Results filed before par was snapshotted carry the old single target
        (min, else par) in ``required_quantity``, so passing their snapshot
        here re-judges them by the rule they were filed under.

        The check form applies the same rule (``passFloor`` in
        ``types/equipmentCheck.ts``); keep the two in step.
        """
        floors = [v for v in (required_quantity, critical_minimum) if v is not None]
        return max(floors) if floors else None

    @staticmethod
    def _is_below_critical_minimum(
        found: Optional[int], critical_minimum: Optional[int], target: Optional[int]
    ) -> bool:
        """Whether a counted position is short enough to be critical.

        Strictly below the critical minimum: the minimum is the lowest
        acceptable count, so holding exactly that many is at it, not below it.
        And never once the count meets the target, so a full position is never
        reported as critical whatever the template's minimum says.

        The check form applies the same rule on screen
        (``isBelowCriticalMinimum`` in ``types/equipmentCheck.ts``); keep the
        two in step.
        """
        if critical_minimum is None or found is None:
            return False
        if target is not None and found >= target:
            return False
        return found < critical_minimum

    @staticmethod
    def _deployed_lots(item: Position) -> List[CheckItemDeployedLot]:
        """Lots aboard for this position, soonest to expire first.

        Sorting is first-expiring-first-out, which is both the order a crew
        should draw from and the order consumption is applied in. Lots with no
        date sort last: an undated unit is never the one that needs using up.
        """
        lots = getattr(item, "deployed_lots", None) or []
        return sorted(
            [lot for lot in lots if lot.quantity > 0],
            key=lambda lot: (lot.expiration_date is None, lot.expiration_date),
        )

    @classmethod
    def _soonest_dated_lot(cls, item: Position):
        """The first lot aboard that carries a date, or None."""
        for lot in cls._deployed_lots(item):
            if lot.expiration_date:
                return lot
        return None

    @classmethod
    def _soonest_expiration(cls, item: Position):
        """The earliest date aboard — the one that actually puts a truck out.

        Falls back to the item's own column for a position with no deployed
        lots recorded, which is every position a department has not yet
        restocked through the lot flow.
        """
        lot = cls._soonest_dated_lot(item)
        if lot is not None:
            return lot.expiration_date
        return item.expiration_date if item.has_expiration else None

    @classmethod
    def _soonest_lot_number(cls, item: Position) -> Optional[str]:
        """The lot number belonging to the date this position reports.

        ``item.lot_number`` is the scalar left over from the last swap, and on
        a position carrying more than one lot it names a *different* lot from
        the one ``_soonest_expiration`` reports. Rendered side by side that
        reads as a single fact — "lot NLX-2411 expires 9/4" — about a lot that
        expires six months later. The number has to come from the same row as
        the date or it should not be shown at all.
        """
        lot = cls._soonest_dated_lot(item)
        if lot is not None:
            lot_number: Optional[str] = lot.lot_number
            return lot_number
        item_lot_number: Optional[str] = item.lot_number
        return item_lot_number

    @classmethod
    def _on_truck(cls, item: Position) -> Optional[int]:
        """The live count, falling back to what the item was stocked with.

        Deployed lots outrank the scalar where they exist: they are a count of
        actual units with actual dates, and keeping the scalar as the authority
        would let the two disagree.

        A NULL ``quantity_on_truck`` with no lots means nobody has counted since
        the item was defined, not that the bracket is empty; the template's
        target is the best available answer until a crew contradicts it.
        """
        lots = cls._deployed_lots(item)
        if lots:
            lot_total: int = sum(lot.quantity for lot in lots)
            return lot_total
        if item.quantity_on_truck is not None:
            on_truck: Optional[int] = item.quantity_on_truck
            return on_truck
        return cls._target_quantity(item)

    @classmethod
    def _lot_total(cls, item: Position) -> int:
        """Units aboard by the lots alone, for a position tracked by lot.

        What the stored count is set to after its lots change. _on_truck would
        not do: once the last lot is gone it answers from that stored count,
        so a truck whose last unit was used still read as holding it.
        """
        return sum(lot.quantity for lot in cls._deployed_lots(item))

    @classmethod
    def _is_short(cls, item: Position) -> bool:
        """True when a counted position holds less than it should."""
        target = cls._target_quantity(item)
        on_truck = cls._on_truck(item)
        if target is None or on_truck is None:
            return False
        return on_truck < target

    @classmethod
    def _materialize_untracked_units(cls, item: Position, organization_id: str) -> None:
        """Give the units already aboard a row before the first lot joins them.

        A position counted as 3 with no lot rows, restocked with 1 fresh unit,
        would otherwise read as 1 aboard — the lot sum becomes the authority
        the moment any lot exists, and the three units nobody had recorded a lot
        for would vanish. They are recorded with the item's existing lot number
        and date, which is all that was ever known about them.
        """
        # The raw collection, not the in-stock view: the question is whether
        # this position has ever had a lot recorded, and a row sitting at zero
        # still means yes. Asking the filtered view would add a second row
        # describing the same units.
        if item.deployed_lots:
            return
        existing_count = cls._on_truck(item)
        if not existing_count or existing_count < 1:
            return
        item.deployed_lots.append(
            CheckItemDeployedLot(
                id=generate_uuid(),
                organization_id=organization_id,
                template_item_id=item.id,
                inventory_item_id=item.inventory_item_id,
                lot_number=item.lot_number,
                expiration_date=(item.expiration_date if item.has_expiration else None),
                quantity=existing_count,
            )
        )

    @classmethod
    def _reconcile_to_total(
        cls, item: Position, total: int, organization_id: str
    ) -> None:
        """Make the lots aboard add up to a counted total.

        A recount gives one number for a position that may hold several lots,
        so the difference has to be placed somewhere. Writing it to
        ``quantity_on_truck`` alone would be silently discarded: once lots
        exist their sum is what every reader uses.

        Fewer than recorded means units left, and they come off soonest-first
        like any other consumption. More than recorded means the record was
        incomplete; the surplus goes to an undated row, because the honest
        answer to "when do these expire" is that nobody knows — and an undated
        row neither flatters the position's soonest-date reading nor gets
        drawn from before the dated stock.
        """
        current = cls._on_truck(item) or 0
        if total == current:
            return
        if total < current:
            cls._consume_deployed(item, current - total)
            return
        item.deployed_lots.append(
            CheckItemDeployedLot(
                id=generate_uuid(),
                organization_id=organization_id,
                template_item_id=item.id,
                inventory_item_id=item.inventory_item_id,
                lot_number=None,
                expiration_date=None,
                quantity=total - current,
            )
        )

    @classmethod
    def _consume_deployed(cls, item: Position, quantity: int) -> int:
        """Draw units off the deployed lots, soonest to expire first.

        First-expiring-first-out is the order a crew should be pulling from
        anyway, and it is the only order that keeps a truck's remaining stock
        as fresh as possible. Returns how many were actually drawn, which is
        less than asked when the record held fewer than the crew used — that
        is a correction to the record, not a negative quantity.
        """
        remaining = quantity
        emptied = []
        # _deployed_lots returns a fresh sorted list, so removing from the
        # collection below does not disturb this iteration.
        for lot in cls._deployed_lots(item):
            if remaining <= 0:
                break
            take = min(lot.quantity, remaining)
            lot.quantity -= take
            remaining -= take
            if lot.quantity == 0:
                emptied.append(lot)
        # A lot drawn down to nothing is no longer aboard. Leaving the row
        # would accumulate dead records against every position a truck ever
        # restocked, and keep a spent lot's foreign key alive for no reader.
        for lot in emptied:
            item.deployed_lots.remove(lot)
        return quantity - remaining

    @classmethod
    def _sync_restock_after_restocking(cls, item: Position) -> None:
        """Settle the restock report if the shortfall it described is gone.

        A partial restock leaves the report standing: two of the four back on
        the truck is still a truck that is short two, and clearing the flag
        there would drop it off the worklist with the gap still open.
        """
        if not cls._is_short(item):
            cls._clear_restock(item)

    async def report_item_used(
        self,
        template_item_id: str,
        organization_id: str,
        user: User,
        note: Optional[str] = None,
        quantity_used: Optional[int] = None,
        apparatus_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Record consumption against a checklist item, from whoever used it.

        Raised at the moment of use rather than discovered at the next check.
        For a counted position the on-truck figure comes down by the number
        used, so the worklist can say how short the truck is rather than only
        that something is needed. The count floors at zero: a crew reporting
        more than the record thought was there is telling you the record was
        wrong, and a negative count is not a fact about any truck.
        """
        item, template_id = await self._get_position(
            template_item_id, organization_id, apparatus_id, for_update=True
        )
        if item is None:
            return None

        # Same lock-order as swap_item_lot (position first, always in that
        # order): a read-modify-write on this item's deployed-lot quantities
        # follows, so two crews reporting use of the same item at once must
        # be serialized here too, or both read the same starting quantity and
        # both decrement it independently -- the count ends up one use short
        # instead of two.
        await self.db.execute(
            select(CheckItemDeployedLot.id)
            .where(
                CheckItemDeployedLot.template_item_id == item.id,
                CheckItemDeployedLot.organization_id == organization_id,
            )
            .with_for_update()
        )

        before = self._on_truck(item)
        if quantity_used:
            if self._deployed_lots(item):
                self._consume_deployed(item, quantity_used)
                # Where lots exist their sum is the authority; the scalar is a
                # cached mirror of it.
                if self._target_quantity(item) is not None:
                    item.quantity_on_truck = self._lot_total(item)
            elif self._target_quantity(item) is not None:
                item.quantity_on_truck = max(0, (before or 0) - quantity_used)

        item.restock_needed = True
        item.restock_reported_at = datetime.now(timezone.utc)
        item.restock_reported_by = str(user.id)
        item.restock_note = (note or "").strip() or None

        await self._log_item_action(
            template_id,
            organization_id,
            item,
            user,
            action="restock_needed",
            changes={
                "note": item.restock_note,
                "quantity_used": quantity_used,
                "quantity_on_truck": item.quantity_on_truck,
            },
        )
        state = self._restock_state(item)
        if quantity_used and item.inventory_item_id:
            self._counted_inventory_ids.add(str(item.inventory_item_id))
        await self.db.commit()
        await self._reorder_after_counts(organization_id, str(user.id))
        return state

    @staticmethod
    def _retire_replaced_units(
        item: Position,
        lots: List[CheckItemDeployedLot],
        quantity: int,
    ) -> None:
        """Take ``quantity`` units off the truck, oldest row first.

        Units, not rows. A bracket holding four boxes of one lot is one row
        with a quantity of four, and a crew swapping a single box exchanges one
        of them — dropping the row would delete the three still in the bag,
        count them all as disposed of, and leave the position reading three
        short of a par it actually meets. A row is removed only once it is
        emptied, which is what the single-unit case does on its first pass.
        """
        remaining = quantity
        for lot in lots:
            if remaining < 1:
                break
            taken = min(lot.quantity, remaining)
            lot.quantity -= taken
            remaining -= taken
            if lot.quantity < 1:
                item.deployed_lots.remove(lot)

    def _deployed_lot_payload(
        self, item: Position, today: date
    ) -> List[Dict[str, Any]]:
        """Each lot aboard, in the order a crew should draw from it."""
        return [
            {
                "id": lot.id,
                "lot_number": lot.lot_number,
                "expiration_date": lot.expiration_date,
                "quantity": lot.quantity,
                "is_expired": bool(lot.expiration_date and lot.expiration_date < today),
            }
            for lot in self._deployed_lots(item)
        ]

    async def get_item_deployed_lots(
        self,
        template_item_id: str,
        organization_id: str,
        apparatus_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """The lots aboard for one position, with the position's totals."""
        item, _ = await self._get_position(
            template_item_id, organization_id, apparatus_id
        )
        if item is None:
            return None
        today = await resolve_org_today(self.db, organization_id)
        return {
            "template_item_id": item.id,
            "item_name": item.name,
            "target_quantity": self._target_quantity(item),
            "quantity_on_truck": self._on_truck(item),
            "is_short": self._is_short(item),
            "unit_of_measure": getattr(item, "unit_of_measure", None),
            "lots": self._deployed_lot_payload(item, today),
        }

    async def update_deployed_lot(
        self,
        template_item_id: str,
        deployed_lot_id: str,
        organization_id: str,
        user: User,
        updates: Dict[str, Any],
        allow_metadata_change: bool = True,
        apparatus_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Correct one lot aboard so the record matches what is in the bag.

        Quantity, lot number and date together, because they are one act: a
        crew changing a drug out is reading a new box and telling the
        application what it says. Recording the count without the date would
        leave the application asserting an expiration for a unit that is no
        longer there.

        Zero quantity removes the lot. A lot counted down to nothing is not a
        lot the truck carries, and an empty row would keep contributing its
        date to the position's soonest-expiry reading forever.

        ``allow_metadata_change=False`` (a submit-only caller) still permits a
        quantity *decrease* or lot removal — the ordinary "we used one" or
        "we found fewer than the record said" corrections. A quantity
        *increase* requires the elevated permission too: this figure is what
        ``swap_item_lot``'s submitter cap trusts as the ceiling on how much
        real stock a submit-only caller may draw when replacing this lot, so
        letting a submitter inflate it here would let them set their own
        cap. It also refuses a ``lot_number`` / ``expiration_date`` value
        that actually *differs* from what the row holds. Keying the metadata
        refusal off the payload merely containing those keys broke every
        quantity-only save from the check form, which round-trips the
        metadata it was shown.
        """
        quantity = updates.get("quantity")
        if quantity is None or quantity < 0:
            raise ValueError("Quantity cannot be negative")

        item, template_id = await self._get_position(
            template_item_id, organization_id, apparatus_id, for_update=True
        )
        if item is None:
            return None

        target = next(
            (lot for lot in (item.deployed_lots or []) if lot.id == deployed_lot_id),
            None,
        )
        if target is None:
            return None

        if not allow_metadata_change and quantity > target.quantity:
            raise PermissionError(
                "Increasing a deployed lot's quantity requires a manage " "permission"
            )

        # Metadata is only applied on the quantity > 0 path below, so removal
        # (quantity == 0) never needs the elevated permission.
        if not allow_metadata_change and quantity > 0:
            if "lot_number" in updates:
                submitted_lot = (updates["lot_number"] or "").strip() or None
                if submitted_lot != target.lot_number:
                    raise PermissionError(
                        "Changing a lot number requires a manage permission"
                    )
            if "expiration_date" in updates:
                if updates["expiration_date"] != target.expiration_date:
                    raise PermissionError(
                        "Changing a lot expiration requires a manage permission"
                    )

        before = {
            "quantity": target.quantity,
            "lot_number": target.lot_number,
            "expiration_date": (
                target.expiration_date.isoformat() if target.expiration_date else None
            ),
        }

        if quantity == 0:
            item.deployed_lots.remove(target)
        else:
            target.quantity = quantity
            # Partial: an absent key leaves the field alone, an explicit null
            # clears it. Sending a blank date as "unchanged" is how a corrected
            # box silently keeps the old expiration.
            if "lot_number" in updates:
                lot_number = updates["lot_number"]
                target.lot_number = (lot_number or "").strip() or None
            if "expiration_date" in updates:
                target.expiration_date = updates["expiration_date"]

        if self._target_quantity(item) is not None:
            item.quantity_on_truck = self._lot_total(item)
        self._sync_restock_after_restocking(item)

        await self._log_item_action(
            template_id,
            organization_id,
            item,
            user,
            action="counted",
            changes={
                "from": before,
                "to": (
                    None
                    if quantity == 0
                    else {
                        "quantity": target.quantity,
                        "lot_number": target.lot_number,
                        "expiration_date": (
                            target.expiration_date.isoformat()
                            if target.expiration_date
                            else None
                        ),
                    }
                ),
            },
        )
        if item.inventory_item_id:
            self._counted_inventory_ids.add(str(item.inventory_item_id))
        await self.db.commit()
        await self._reorder_after_counts(organization_id, str(user.id))
        return await self.get_item_deployed_lots(
            template_item_id, organization_id, apparatus_id
        )

    async def set_item_quantity(
        self,
        template_item_id: str,
        organization_id: str,
        user: User,
        quantity: int,
        apparatus_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Set the on-truck count outright — a recount, or a hand restock.

        Distinct from reporting use: this is the crew saying what is actually
        in the compartment, which is also how a count that drifted gets put
        right without inventing a consumption that never happened.
        """
        if quantity < 0:
            raise ValueError("Quantity cannot be negative")

        item, template_id = await self._get_position(
            template_item_id, organization_id, apparatus_id, for_update=True
        )
        if item is None:
            return None
        if self._target_quantity(item) is None:
            raise ValueError("This item does not carry a quantity")

        previous = self._on_truck(item)
        if self._deployed_lots(item):
            self._reconcile_to_total(item, quantity, organization_id)
            item.quantity_on_truck = self._lot_total(item)
        else:
            item.quantity_on_truck = quantity
        self._sync_restock_after_restocking(item)

        await self._log_item_action(
            template_id,
            organization_id,
            item,
            user,
            action="counted",
            changes={"from": previous, "to": quantity},
        )
        if item.inventory_item_id:
            self._counted_inventory_ids.add(str(item.inventory_item_id))
        await self.db.commit()
        await self._reorder_after_counts(organization_id, str(user.id))
        return self._restock_state(item)

    async def clear_item_restock(
        self,
        template_item_id: str,
        organization_id: str,
        user: User,
        apparatus_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Withdraw a restock report — restocked by hand, or raised in error."""
        item, template_id = await self._get_position(
            template_item_id, organization_id, apparatus_id, for_update=True
        )
        if item is None:
            return None

        self._clear_restock(item)
        await self._log_item_action(
            template_id,
            organization_id,
            item,
            user,
            action="restocked",
            changes=None,
        )
        await self.db.commit()
        return self._restock_state(item)

    @staticmethod
    def _clear_restock(item: Position) -> None:
        """Drop a restock report and everything that described it.

        Leaving the reporter and note behind would attribute a stale report to
        whoever raised the last one the next time the flag is set.
        """
        item.restock_needed = False
        item.restock_reported_at = None
        item.restock_reported_by = None
        item.restock_note = None

    @classmethod
    def _restock_state(cls, item: Position) -> Dict[str, Any]:
        return {
            "template_item_id": item.id,
            "restock_needed": bool(item.restock_needed),
            "restock_note": item.restock_note,
            "restock_reported_at": item.restock_reported_at,
            "quantity_on_truck": cls._on_truck(item),
            "target_quantity": cls._target_quantity(item),
            "is_short": cls._is_short(item),
        }

    async def _get_item_with_template(
        self,
        template_item_id: str,
        organization_id: str,
        *,
        for_update: bool = False,
    ) -> tuple:
        """Org-scoped item fetch that also yields its template id for the log."""
        statement = (
            select(CheckTemplateItem, EquipmentCheckTemplate.id)
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                CheckTemplateItem.id == template_item_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
        )
        if for_update:
            statement = statement.with_for_update(of=CheckTemplateItem)
        result = await self.db.execute(statement)
        row = result.first()
        return (None, None) if not row else (row[0], row[1])

    async def _is_shared(self, template_id: str, organization_id: str) -> bool:
        """Whether several trucks answer this checklist, not one named truck."""
        found = await self.db.scalar(
            select(EquipmentCheckTemplate.id).where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
                EquipmentCheckTemplate.apparatus_id.is_(None),
            )
        )
        return found is not None

    async def _get_position(
        self,
        template_item_id: str,
        organization_id: str,
        apparatus_id: Optional[str],
        *,
        for_update: bool = False,
    ) -> tuple:
        """One position to act on, with its template id for the log.

        On a shared checklist the position is one truck's, so the caller has
        to say which. ``for_update`` locks what the caller will change.
        """
        item, template_id = await self._get_item_with_template(
            template_item_id, organization_id, for_update=for_update
        )
        if item is None or not await self._is_shared(str(template_id), organization_id):
            return item, template_id
        if not apparatus_id:
            raise ValueError(
                "Several apparatus share this checklist, so choose which one this is on"
            )
        ref = await resolve_apparatus_ref(self.db, apparatus_id, organization_id)
        if not ref.exists:
            raise ValueError("Apparatus not found")
        stock = TruckStockService(self.db)
        if for_update:
            positions = await stock.for_update(
                organization_id, [item], apparatus_id, ref.unit_label
            )
            return positions[str(item.id)], template_id
        read = await stock.for_trucks(
            organization_id, [item], {apparatus_id: ref.unit_label}
        )
        return read[(str(item.id), apparatus_id)], template_id

    async def _positions_answered(
        self,
        template_id: str,
        organization_id: str,
        items: Mapping[str, CheckTemplateItem],
        apparatus_id: Optional[str],
    ) -> Mapping[str, Position]:
        """The positions a check is about: on a shared checklist, one truck's.

        A check with no apparatus says nothing about any truck. Where trucks
        carry the checklist it is judged and nothing about them is changed;
        where none does, a supply closet's say, its own items are the record.
        """
        if not items or not await self._is_shared(template_id, organization_id):
            return items
        stock = TruckStockService(self.db)
        if not apparatus_id:
            carried = await stock.trucks_by_checklist(organization_id)
            if not carried.get(template_id):
                return items
            return stock.off_apparatus(organization_id, items.values())
        return await stock.for_update(
            organization_id, items.values(), str(apparatus_id)
        )

    async def _log_item_action(
        self,
        template_id: Optional[str],
        organization_id: str,
        item: Position,
        user: Optional[User],
        *,
        action: str,
        changes: Optional[Dict[str, Any]],
    ) -> None:
        """Record a mid-shift change to a checklist item in the template log."""
        if user is None or template_id is None:
            return
        if isinstance(item, TruckPosition):
            changes = {
                **(changes or {}),
                # Read by people in the checklist's change log.
                "apparatus": item.apparatus_name or item.apparatus_id,
            }
        first = getattr(user, "first_name", "") or ""
        last = getattr(user, "last_name", "") or ""
        await self.log_template_change(
            organization_id=organization_id,
            template_id=str(template_id),
            user_id=str(user.id),
            user_name=f"{first} {last}".strip() or "Unknown",
            action=action,
            entity_type="item",
            entity_id=str(item.id),
            entity_name=item.name,
            changes=changes,
        )

    async def get_item_deployments(
        self, inventory_item_id: str, organization_id: str
    ) -> List[Dict[str, Any]]:
        """Every apparatus checklist position this inventory item fills.

        The supply view reads apparatus -> item; this is the same link read the
        other way, which is the direction a recall or an expiring lot is worked
        from: the officer is holding the item and needs to know which trucks
        carry it and what is on each of them right now. That includes a
        position since linked to something else that still holds lots of it.
        """
        today = await resolve_org_today(self.db, organization_id)
        result = await self.db.execute(
            select(
                CheckTemplateItem,
                CheckTemplateCompartment.name,
                EquipmentCheckTemplate,
            )
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                or_(
                    linked_to([inventory_item_id]),
                    self._lots_of([inventory_item_id], organization_id),
                ),
                EquipmentCheckTemplate.organization_id == organization_id,
                in_supply_use(),
            )
            .order_by(CheckTemplateItem.expiration_date.asc())
        )
        found = result.all()
        found = only(
            await PublishedChecklists(self.db).as_published(
                [(i, str(t.id)) for (i, _, t) in found]
            ),
            found,
        )
        if not found:
            return []
        aboard = await TruckStockService(self.db).expand(
            organization_id, [(i, str(t.id), t.apparatus_id) for (i, _, t) in found]
        )
        rows = [
            (position, name, tmpl)
            for item, name, tmpl in found
            for position in aboard[str(item.id)]
            if str(position.inventory_item_id or "") == inventory_item_id
            or self._lots_held(position, inventory_item_id)
        ]
        if not rows:
            return []
        # The query's own order, which the trucks' dates have replaced.
        rows.sort(key=lambda r: r[0].expiration_date or date.min)

        paths = await self._compartment_paths({str(t.id) for (_, _, t) in rows})
        apparatus_ids = {t.apparatus_id for (_, _, t) in rows if t.apparatus_id}
        apparatus_names: Dict[str, str] = {}
        if apparatus_ids:
            ares = await self.db.execute(
                select(Apparatus.id, Apparatus.name).where(
                    Apparatus.id.in_(apparatus_ids),
                    Apparatus.organization_id == organization_id,
                )
            )
            apparatus_names = {
                aid: name for aid, name in ares.all() if name is not None
            }

        deployments: List[Dict[str, Any]] = []
        for item, compartment_name, tmpl in rows:
            linked = str(item.inventory_item_id or "") == inventory_item_id
            # Linked elsewhere since: only the lots of this item speak for it.
            lots = [] if linked else self._lots_held(item, inventory_item_id)
            exp = lots[0].expiration_date if lots else self._soonest_expiration(item)
            deployments.append(
                {
                    "template_item_id": item.id,
                    "item_name": item.name,
                    "compartment_name": compartment_name,
                    # Outermost first, as the checklist nests them: "Main
                    # Compartment › Jump Bag" rather than just the bag.
                    "compartment_path": paths.get(
                        str(item.compartment_id),
                        [compartment_name] if compartment_name else [],
                    ),
                    "template_id": tmpl.id,
                    "template_name": tmpl.name,
                    "apparatus_id": self._carried_by(item, tmpl.apparatus_id),
                    "apparatus_name": (
                        item.apparatus_name
                        if isinstance(item, TruckPosition)
                        else apparatus_names.get(tmpl.apparatus_id or "")
                    ),
                    # A template defined for an apparatus *type* rather than one
                    # vehicle has no apparatus_id to name; say which type so the
                    # row is still actionable.
                    "apparatus_type": tmpl.apparatus_type,
                    "lot_number": (
                        lots[0].lot_number if lots else self._soonest_lot_number(item)
                    ),
                    "serial_number": item.serial_number,
                    # What the position should hold and what was last counted
                    # aboard. A null count means nobody has counted since the
                    # position was defined; the reader shows the target then.
                    "target_quantity": None if lots else self._target_quantity(item),
                    "quantity_on_truck": (
                        sum(lot.quantity for lot in lots)
                        if lots
                        else item.quantity_on_truck
                    ),
                    "expiration_date": exp,
                    "days_until_expiration": (exp - today).days if exp else None,
                    "is_expired": bool(exp and exp < today),
                }
            )
        return deployments

    @staticmethod
    def _lots_of(
        inventory_item_ids: Iterable[str], organization_id: str
    ) -> ColumnElement[bool]:
        """Checklist items holding a lot of one of these catalog items."""
        return CheckTemplateItem.id.in_(
            select(CheckItemDeployedLot.template_item_id).where(
                CheckItemDeployedLot.organization_id == organization_id,
                CheckItemDeployedLot.inventory_item_id.in_(list(inventory_item_ids)),
                CheckItemDeployedLot.quantity > 0,
            )
        )

    @classmethod
    def _lots_held(
        cls, position: Position, inventory_item_id: str
    ) -> List[CheckItemDeployedLot]:
        """A position's lots of one catalog item, soonest to expire first."""
        return [
            lot
            for lot in cls._deployed_lots(position)
            if str(lot.inventory_item_id or "") == inventory_item_id
        ]

    async def _compartment_paths(self, template_ids: set) -> Dict[str, List[str]]:
        """``{compartment_id: [outermost name, ..., its own name]}`` for these
        templates, read from the checklist's own nesting.

        One query for every compartment of the templates involved, then a walk
        up ``parent_compartment_id`` in memory. A repeated id ends the walk, so
        a parent cycle a bad edit left behind cannot loop.
        """
        if not template_ids:
            return {}
        rows = await self.db.execute(
            select(
                CheckTemplateCompartment.id,
                CheckTemplateCompartment.name,
                CheckTemplateCompartment.parent_compartment_id,
            ).where(CheckTemplateCompartment.template_id.in_(list(template_ids)))
        )
        nodes = {
            str(cid): (name, str(pid) if pid else None) for cid, name, pid in rows.all()
        }
        paths: Dict[str, List[str]] = {}
        for cid in nodes:
            chain: List[str] = []
            seen: set = set()
            current: Optional[str] = cid
            while current and current in nodes and current not in seen:
                seen.add(current)
                name, parent = nodes[current]
                if name:
                    chain.append(name)
                current = parent
            paths[cid] = list(reversed(chain))
        return paths

    async def apparatus_expiring_stock(
        self,
        organization_id: str,
        item_types: Sequence[Any],
        *,
        days_ahead: Optional[int],
        today: date,
        item_ids: Optional[Iterable[str]] = None,
        lot_number: Optional[str] = None,
        include_undated: bool = False,
        include_recalled: bool = False,
    ) -> List[Dict[str, Any]]:
        """Stock on the trucks that expires within ``days_ahead``, or has.

        A position a crew has counted empty is left out.

        ``days_ahead=None`` drops the window, so every dated unit aboard is
        returned; with ``item_ids`` that is how the supply list finds each
        supply's soonest truck date.

        ``lot_number`` turns this into the recall lookup: every unit aboard
        whose lot number contains it (case-insensitive), dated or not and
        whatever ``days_ahead`` says, since a recalled lot has to be found
        wherever it is. Positions holding nothing are left out.

        ``include_undated`` (with ``days_ahead=None``) also returns undated
        units that carry a lot number, and leaves out positions holding
        nothing, as the recall lookup does: every lot aboard, for the lot
        export. A position with neither a lot number nor a date is still left
        out, since it records no lot to list.

        ``include_recalled`` also returns every unit under an active recall,
        whatever its date, so the Expiring list shows what has to be pulled.
        Every row carries ``recalled``.

        One row per dated lot aboard a position (a position carrying three
        boxes from two lots expires twice), and one per position with no lot
        recorded whose own date falls in the window, carrying the position's
        count. Only published checklists, or the published version of one being
        edited, and only stock of ``item_types``: the Medical Supplies page
        asks for its own domain. A lot is the catalog item it was recorded as,
        even on a position since linked to another or to none (EC2-39).

        Each row names where the units are, as the checklist does: the
        apparatus (or "Any <type>", or the template) and the compartment path.
        """
        horizon = None if days_ahead is None else today + timedelta(days=days_ahead)
        wanted_ids = None if item_ids is None else {str(i) for i in item_ids}
        if wanted_ids is not None and not wanted_ids:
            return []
        position_filters = [
            EquipmentCheckTemplate.organization_id == organization_id,
            in_supply_use(),
        ]
        in_domain = (
            select(InventoryItem.id, InventoryItem.name, InventoryItem.size)
            .join(InventoryCategory, InventoryCategory.id == InventoryItem.category_id)
            .where(
                InventoryItem.organization_id == organization_id,
                InventoryCategory.item_type.in_(list(item_types)),
            )
        )
        if wanted_ids is not None:
            in_domain = in_domain.where(InventoryItem.id.in_(wanted_ids))
        catalog = {
            str(iid): (name, size)
            for iid, name, size in (await self.db.execute(in_domain)).all()
        }
        if not catalog:
            return []
        position_filters.append(
            or_(linked_to(catalog), self._lots_of(catalog, organization_id))
        )
        needle = (lot_number or "").strip().casefold() or None
        if needle is not None:
            pattern = like_pattern(needle)
            position_filters.append(
                or_(
                    CheckTemplateItem.lot_number.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    CheckTemplateItem.id.in_(
                        select(CheckItemDeployedLot.template_item_id).where(
                            CheckItemDeployedLot.organization_id == organization_id,
                            CheckItemDeployedLot.lot_number.ilike(
                                pattern, escape=LIKE_ESCAPE_CHAR
                            ),
                        )
                    ),
                    CheckTemplateItem.id.in_(
                        select(CheckItemTruckStock.template_item_id).where(
                            CheckItemTruckStock.organization_id == organization_id,
                            CheckItemTruckStock.lot_number.ilike(
                                pattern, escape=LIKE_ESCAPE_CHAR
                            ),
                        )
                    ),
                )
            )

        def _wanted(
            when: Optional[date], number: Optional[str], is_recalled: bool
        ) -> bool:
            if include_recalled and is_recalled:
                return True
            if needle is not None:
                return bool(number) and needle in str(number).casefold()
            if include_undated and when is None:
                return bool(number)
            return when is not None and (horizon is None or when <= horizon)

        found = (
            await self.db.execute(
                select(
                    CheckTemplateItem,
                    EquipmentCheckTemplate.id,
                    EquipmentCheckTemplate.name,
                    EquipmentCheckTemplate.apparatus_id,
                    EquipmentCheckTemplate.apparatus_type,
                )
                .join(
                    CheckTemplateCompartment,
                    CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
                )
                .join(
                    EquipmentCheckTemplate,
                    EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
                )
                .where(*position_filters)
            )
        ).all()
        positions = only(
            await PublishedChecklists(self.db).as_published(
                [(r[0], str(r[1])) for r in found]
            ),
            found,
        )
        if not positions:
            return []
        recalled = await InventoryService(self.db).recalled_lot_keys(
            organization_id, set(catalog)
        )
        paths = await self._compartment_paths({str(r[1]) for r in positions})
        apparatus_ids = {r[3] for r in positions if r[3]}
        names: Dict[str, str] = {}
        if apparatus_ids:
            named = await self.db.execute(
                select(Apparatus.id, Apparatus.name).where(
                    Apparatus.id.in_(apparatus_ids),
                    Apparatus.organization_id == organization_id,
                )
            )
            names = {str(aid): n for aid, n in named.all() if n}

        aboard = await TruckStockService(self.db).expand(
            organization_id, [(r[0], str(r[1]), r[3]) for r in positions]
        )
        rows: List[Dict[str, Any]] = []
        for item, tmpl_name, template_apparatus_id, app_type in [
            (held, r[2], r[3], r[4]) for r in positions for held in aboard[str(r[0].id)]
        ]:
            app_id = self._carried_by(item, template_apparatus_id)
            if isinstance(item, TruckPosition):
                carrier = item.apparatus_name or tmpl_name
            elif app_id:
                carrier = names.get(str(app_id)) or tmpl_name
            elif app_type:
                carrier = f"Any {app_type}"
            else:
                carrier = tmpl_name
            where = " › ".join(
                [carrier or "Checklist", *paths.get(str(item.compartment_id), [])]
            )
            base = {
                "location": "apparatus",
                # The vehicle, when the template names one, so a reader can
                # open that truck's inventory; a template for an apparatus
                # *type* has none.
                "apparatus_id": str(app_id) if app_id else None,
                "template_item_id": str(item.id),
                "where": where,
            }
            linked = str(item.inventory_item_id or "")
            lots = self._deployed_lots(item)
            if lots:
                for lot in lots:
                    lot_item = str(lot.inventory_item_id or "") or linked
                    if lot_item not in catalog:
                        continue
                    when = lot.expiration_date
                    is_recalled = (lot_item, lot_key(lot.lot_number)) in recalled
                    if not _wanted(when, lot.lot_number, is_recalled):
                        continue
                    rows.append(
                        {
                            **base,
                            "inventory_item_id": lot_item,
                            "item_name": catalog[lot_item][0],
                            "item_size": catalog[lot_item][1],
                            "key": f"deployed:{lot.id}",
                            "recalled": is_recalled,
                            "lot_number": lot.lot_number,
                            "expiration_date": when,
                            "quantity": lot.quantity,
                            "days_until_expiration": (
                                (when - today).days if when else None
                            ),
                        }
                    )
                continue
            if linked not in catalog:
                continue
            when = item.expiration_date if item.has_expiration else None
            is_recalled = (linked, lot_key(item.lot_number)) in recalled
            if not _wanted(when, item.lot_number, is_recalled):
                continue
            # Counting a position empty leaves its date behind. One nobody has
            # counted is not known to be empty, so it stays listed.
            if item.quantity_on_truck == 0:
                continue
            held = self._on_truck(item) or 0
            if (needle is not None or include_undated or is_recalled) and held <= 0:
                continue
            rows.append(
                {
                    **base,
                    "inventory_item_id": linked,
                    "item_name": catalog[linked][0],
                    "item_size": catalog[linked][1],
                    "key": (
                        f"position:{item.id}:{app_id}"
                        if isinstance(item, TruckPosition)
                        else f"position:{item.id}"
                    ),
                    "recalled": is_recalled,
                    "lot_number": item.lot_number,
                    "expiration_date": when,
                    "quantity": held,
                    "days_until_expiration": (when - today).days if when else None,
                }
            )
        # Undated units (only the recall lookup returns any) sort last.
        rows.sort(
            key=lambda r: (
                r["expiration_date"] is None,
                r["expiration_date"] or date.max,
                r["item_name"] or "",
                r["where"],
            )
        )
        return rows

    async def apparatus_places_for_items(
        self, organization_id: str, inventory_item_ids: List[str]
    ) -> Dict[str, Dict[str, Any]]:
        """For each inventory item: how many apparatus carry it, and where.

        ``{item_id: {"count": int, "places": ["Medic 1 › Main › Jump Bag", ...]}}``
        — the apparatus (or the type a template was written for) followed by
        the checklist's compartment path, one entry per position, in apparatus
        then compartment order. Counted over active templates, as
        ``get_item_deployments`` lists them, so the row and the dialog it
        opens agree. A checklist several trucks share counts once for each of
        them, or once for its type while the department has no such truck.
        """
        ids = list({str(i) for i in inventory_item_ids})
        if not ids:
            return {}
        placed = (
            await self.db.execute(
                select(
                    CheckTemplateItem,
                    CheckTemplateItem.compartment_id,
                    EquipmentCheckTemplate.id,
                    EquipmentCheckTemplate.name,
                    EquipmentCheckTemplate.apparatus_id,
                    EquipmentCheckTemplate.apparatus_type,
                )
                .join(
                    CheckTemplateCompartment,
                    CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
                )
                .join(
                    EquipmentCheckTemplate,
                    EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
                )
                .where(
                    or_(linked_to(ids), self._lots_of(ids, organization_id)),
                    EquipmentCheckTemplate.organization_id == organization_id,
                    in_supply_use(),
                )
            )
        ).all()
        # Lots of these items by checklist line, and the trucks holding them,
        # for a line since linked to something else (EC2-39).
        holding: Dict[Tuple[str, str], Set[str]] = {}
        for line_id, lot_item, truck_id in (
            await self.db.execute(
                select(
                    CheckItemDeployedLot.template_item_id,
                    CheckItemDeployedLot.inventory_item_id,
                    CheckItemTruckStock.apparatus_id,
                )
                .outerjoin(
                    CheckItemTruckStock,
                    CheckItemTruckStock.id == CheckItemDeployedLot.truck_stock_id,
                )
                .where(
                    CheckItemDeployedLot.organization_id == organization_id,
                    CheckItemDeployedLot.inventory_item_id.in_(ids),
                    CheckItemDeployedLot.quantity > 0,
                )
            )
        ).all():
            holding.setdefault((str(line_id), str(lot_item)), set()).add(
                str(truck_id or "")
            )
        rows: List[
            Tuple[str, str, str, str, Optional[str], Optional[str], Optional[Set[str]]]
        ] = []
        for line, comp_id, tmpl_id, tmpl_name, app_id, app_type in only(
            await PublishedChecklists(self.db).as_published(
                [(r[0], str(r[2])) for r in placed]
            ),
            placed,
        ):
            linked = str(line.inventory_item_id or "")
            for item_id in ids:
                trucks_holding = holding.get((str(line.id), item_id))
                if item_id != linked and not trucks_holding:
                    continue
                rows.append(
                    (
                        item_id,
                        comp_id,
                        tmpl_id,
                        tmpl_name,
                        app_id,
                        app_type,
                        None if item_id == linked else trucks_holding,
                    )
                )
        if not rows:
            return {}
        paths = await self._compartment_paths({str(r[2]) for r in rows})
        apparatus_ids = {r[4] for r in rows if r[4]}
        names: Dict[str, str] = {}
        if apparatus_ids:
            named = await self.db.execute(
                select(Apparatus.id, Apparatus.name).where(
                    Apparatus.id.in_(apparatus_ids),
                    Apparatus.organization_id == organization_id,
                )
            )
            names = {str(aid): n for aid, n in named.all() if n}

        shared: Dict[str, Dict[str, Optional[str]]] = {}
        if any(not r[4] for r in rows):
            shared = await TruckStockService(self.db).trucks_by_checklist(
                organization_id
            )
        found: Dict[str, Dict[str, Any]] = {}
        for (
            item_id,
            compartment_id,
            tmpl_id,
            tmpl_name,
            app_id,
            app_type,
            only_on,
        ) in rows:
            trucks = {} if app_id else shared.get(str(tmpl_id), {})
            if only_on is not None:
                trucks = {key: n for key, n in trucks.items() if key in only_on}
            carriers: List[Tuple[str, Optional[str]]]
            if app_id:
                carriers = [
                    (f"apparatus:{app_id}", names.get(str(app_id)) or tmpl_name)
                ]
            elif trucks:
                carriers = [
                    (f"apparatus:{key}", name or tmpl_name)
                    for key, name in trucks.items()
                ]
            elif app_type:
                carriers = [(f"type:{app_type}", f"Any {app_type}")]
            else:
                carriers = [(f"tmpl:{tmpl_id}", tmpl_name)]
            entry = found.setdefault(str(item_id), {"carriers": set(), "places": []})
            for key, carrier in carriers:
                entry["carriers"].add(key)
                entry["places"].append(
                    " › ".join(
                        [carrier or "Checklist", *paths.get(str(compartment_id), [])]
                    )
                )
        return {
            item_id: {
                "count": len(entry["carriers"]),
                "places": sorted(set(entry["places"]), key=str.lower),
            }
            for item_id, entry in found.items()
        }

    async def position_places(
        self, organization_id: str, positions: Iterable[PositionKey]
    ) -> Dict[PositionKey, Dict[str, Optional[str]]]:
        """``{position: {"apparatus_id", "where"}}`` for checklist positions.

        A position is (item id, apparatus id), the apparatus given only on a
        checklist several share (``InventoryService._ready_positions``).

        ``where`` names the position as the checklist does ("Medic 1 › Main
        Compartment › Jump Bag"), and ``apparatus_id`` is the vehicle when the
        position names one, so a screen can link to that truck's inventory.
        Org-scoped through the
        template; a position on an inactive template is left out, as it is
        from every truck figure.
        """
        wanted: Dict[str, Set[Optional[str]]] = {}
        for item_id, truck in positions:
            wanted.setdefault(str(item_id), set()).add(truck)
        ids = list(wanted)
        if not ids:
            return {}
        rows = (
            await self.db.execute(
                select(
                    CheckTemplateItem.id,
                    CheckTemplateItem.compartment_id,
                    EquipmentCheckTemplate.id,
                    EquipmentCheckTemplate.name,
                    EquipmentCheckTemplate.apparatus_id,
                    EquipmentCheckTemplate.apparatus_type,
                )
                .join(
                    CheckTemplateCompartment,
                    CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
                )
                .join(
                    EquipmentCheckTemplate,
                    EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
                )
                .where(
                    CheckTemplateItem.id.in_(ids),
                    EquipmentCheckTemplate.organization_id == organization_id,
                    in_supply_use(),
                )
            )
        ).all()
        if not rows:
            return {}
        paths = await self._compartment_paths({str(r[2]) for r in rows})
        apparatus_ids = {r[4] for r in rows if r[4]}
        names: Dict[str, str] = {}
        if apparatus_ids:
            named = await self.db.execute(
                select(Apparatus.id, Apparatus.name).where(
                    Apparatus.id.in_(apparatus_ids),
                    Apparatus.organization_id == organization_id,
                )
            )
            names = {str(aid): n for aid, n in named.all() if n}

        shared: Dict[str, Dict[str, Optional[str]]] = {}
        if any(truck for trucks in wanted.values() for truck in trucks):
            shared = await TruckStockService(self.db).trucks_by_checklist(
                organization_id
            )
        found: Dict[PositionKey, Dict[str, Optional[str]]] = {}
        for position_id, compartment_id, tmpl_id, tmpl_name, app_id, app_type in rows:
            for truck in wanted[str(position_id)]:
                if truck:
                    carrier = shared.get(str(tmpl_id), {}).get(truck) or tmpl_name
                elif app_id:
                    carrier = names.get(str(app_id)) or tmpl_name
                elif app_type:
                    carrier = f"Any {app_type}"
                else:
                    carrier = tmpl_name
                on = truck or app_id
                found[(str(position_id), truck)] = {
                    "apparatus_id": str(on) if on else None,
                    "where": " › ".join(
                        [carrier or "Checklist", *paths.get(str(compartment_id), [])]
                    ),
                }
        return found

    async def uncounted_supply_positions(
        self, organization_id: str, item_types: Sequence[Any]
    ) -> List[Dict[str, Any]]:
        """Every position no crew has counted, for supplies of ``item_types``.

        ``[{"item_name", "item_size", "apparatus_id", "where"}]``, by place
        then supply. "Uncounted" is ``InventoryService._ready_positions``'s
        rule — the positions the Medical Supplies page lists under Not yet
        counted — so the email and the page name the same positions.
        """
        inventory = InventoryService(self.db)
        item_ids = await inventory.item_ids_with_uncounted_positions(
            organization_id, item_types
        )
        if not item_ids:
            return []
        unseen = await inventory.uncounted_positions(organization_id, item_ids)
        places = await self.position_places(
            organization_id, [p for ids in unseen.values() for p in ids]
        )
        labels = {
            str(item_id): (name, size)
            for item_id, name, size in (
                await self.db.execute(
                    select(
                        InventoryItem.id, InventoryItem.name, InventoryItem.size
                    ).where(
                        InventoryItem.id.in_(list(unseen)),
                        InventoryItem.organization_id == organization_id,
                    )
                )
            ).all()
        }
        rows: List[Dict[str, Any]] = []
        for item_id, positions in unseen.items():
            name, size = labels.get(item_id, (None, None))
            for position in positions:
                place = places.get(position)
                if place is None:
                    continue
                rows.append(
                    {
                        "item_name": name,
                        "item_size": size,
                        "apparatus_id": place["apparatus_id"],
                        "where": place["where"],
                    }
                )
        rows.sort(
            key=lambda r: (str(r["where"]).lower(), str(r["item_name"] or "").lower())
        )
        return rows

    async def swap_item_lot(
        self,
        template_item_id: str,
        inventory_lot_id: str,
        organization_id: str,
        user: Optional[User] = None,
        quantity: int = 1,
        replaced_deployed_lot_id: Optional[str] = None,
        disposition: Optional[str] = None,
        allow_first_link: bool = True,
        enforce_submitter_limits: bool = False,
        apparatus_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Move units from a ready-stock lot onto the apparatus.

        Draws ``quantity`` off the lot and updates the deployed checklist item's
        lot number and expiration to the new stock, so the truck reflects what
        is now in the bracket. For a counted position the on-truck figure goes
        up by the same number, which is what makes a two-of-four restock
        expressible; ``quantity`` defaults to 1 for the single-unit case that
        covers everything else. Raises ValueError on a mismatched, empty or
        expired lot.

        ``replaced_deployed_lot_id`` names a lot this swap takes *off* the
        truck, which is what separates replacing expired stock from topping a
        position up. Without it the incoming units were merely appended, so an
        expired lot stayed aboard and kept setting the position's exposure —
        the item read EXPIRED and stayed force-failed immediately after the
        crew was told fresh stock had been swapped in. Omitted, the top-up
        behaviour is unchanged: a swap never retires stock by inference.

        ``disposition`` records what became of the removed unit, because
        departments differ — destroyed here, handed back to the pharmacy there,
        pulled for somebody to exchange later somewhere else — and only the
        crew at the truck knows which happened.

        ``allow_first_link=False`` (a submit-only caller) refuses a position
        that is not yet tied to the catalog. Binding one is the first swap's
        side effect below, and it is permanent: left open it would let a
        submitter attach any catalog item to any checklist row and draw its
        stock, going around the manage-only inventory-link screen where that
        decision is supposed to be reviewed.
        """
        if quantity < 1:
            raise ValueError("Restock quantity must be at least 1")
        if replaced_deployed_lot_id and not disposition:
            raise ValueError("A replaced lot must record what became of it")
        item, template_id = await self._get_position(
            template_item_id, organization_id, apparatus_id, for_update=True
        )
        if item is None:
            return None
        today = await resolve_org_today(self.db, organization_id)

        # Lock this position's rows aboard before the shelf lot, and always in
        # that order. Both this swap's increment of the incoming row and the
        # decrement that retires a replaced one are read-modify-writes on
        # check_item_deployed_lots, which the shelf lock below does not cover:
        # two crews replacing from a four-unit row would both read four and
        # both write three, so one unit is retired while two ready-stock draws
        # and two deployments commit. Taking the position first also keeps the
        # lock order the same for every caller, so two swaps drawing on each
        # other's lots cannot deadlock.
        await self.db.execute(
            select(CheckItemDeployedLot.id)
            .where(
                CheckItemDeployedLot.template_item_id == item.id,
                CheckItemDeployedLot.organization_id == organization_id,
            )
            .with_for_update()
        )

        if enforce_submitter_limits:
            if disposition:
                if replaced_deployed_lot_id:
                    replaced = next(
                        (
                            deployed
                            for deployed in (item.deployed_lots or [])
                            if str(deployed.id) == str(replaced_deployed_lot_id)
                        ),
                        None,
                    )
                    if replaced is None:
                        raise ValueError(
                            "The lot being replaced is not aboard this item"
                        )
                    replaceable = replaced.quantity
                else:
                    replaceable = sum(
                        deployed.quantity
                        for deployed in (item.deployed_lots or [])
                        if deployed.expiration_date and deployed.expiration_date < today
                    )
                    if not item.deployed_lots and (
                        item.expiration_date and item.expiration_date < today
                    ):
                        replaceable = self._on_truck(item)
                if quantity > replaceable:
                    raise PermissionError(
                        "Check submitters may deploy only enough stock to replace "
                        "the expired units aboard"
                    )
            else:
                target = self._target_quantity(item)
                on_truck = self._on_truck(item)
                # _on_truck falls back to the target when nothing is counted,
                # so with a target set it is never None; the fallback says so.
                shortfall = (
                    max(target - (target if on_truck is None else on_truck), 0)
                    if target
                    else 0
                )
                if quantity > shortfall:
                    raise PermissionError(
                        "Check submitters may deploy only enough stock to fill "
                        "this position's shortfall"
                    )

        # Lock the lot row for the read-check-decrement so two concurrent
        # swaps of the same unit can't both pass the stock guard and
        # over-consume (matches the with_for_update pattern used across the
        # inventory service's stock mutations).
        lot = await InventoryService(self.db).get_lot_locked(
            inventory_lot_id, organization_id
        )
        if lot is None:
            raise ValueError("Stock lot not found")
        if item.inventory_item_id and lot.inventory_item_id != item.inventory_item_id:
            raise ValueError("This stock lot is for a different inventory item")
        if lot.quantity < quantity:
            raise ValueError(
                f"This lot has only {lot.quantity} on hand"
                if lot.quantity
                else "No stock available in this lot"
            )
        if lot.expiration_date and lot.expiration_date < today:
            # Deploying expired stock would fail the item on the next check and
            # put expired supplies in service; refuse rather than record it.
            raise ValueError("This stock lot has expired and cannot be deployed")
        if (
            str(lot.inventory_item_id),
            lot_key(lot.lot_number),
        ) in await InventoryService(self.db).recalled_lot_keys(
            organization_id, [str(lot.inventory_item_id)]
        ):
            # A recalled lot is pulled, not deployed: putting it on a truck is
            # exactly what recording the recall exists to stop.
            raise ValueError("This stock lot is recalled and cannot be deployed")

        lot_id_value = str(lot.id)
        previous = {
            "lot_number": item.lot_number,
            "expiration_date": (
                item.expiration_date.isoformat() if item.expiration_date else None
            ),
        }

        note_stock_change(
            lot,
            StockMovementReason.DEPLOYED,
            actor_id=user.id if user else None,
            detail=item.name,
        )
        lot.quantity -= quantity
        was_restock = bool(item.restock_needed)

        # Before anything overwrites the item's own lot/date: whatever is
        # already aboard gets a row carrying the values it was actually
        # recorded with. Doing this after the write below would stamp the
        # incoming lot's date onto the older units — the very substitution
        # this table exists to prevent.
        self._materialize_untracked_units(item, organization_id)

        # Establish the catalog link if this was the item's first swap.
        if not item.inventory_item_id:
            if not allow_first_link:
                raise PermissionError(
                    "This position is not linked to the supply catalog yet; "
                    "an officer has to link it before stock can be swapped in"
                )
            item.inventory_item_id = lot.inventory_item_id
        if lot.expiration_date is not None:
            item.has_expiration = True

        # Record the units as their own presence on the truck. The position's
        # single lot and date are cleared by it (_retire_own_lot_and_date).
        existing = next(
            (
                deployed
                for deployed in (item.deployed_lots or [])
                if deployed.inventory_lot_id == lot_id_value
            ),
            None,
        )
        if existing is not None:
            existing.quantity += quantity
        else:
            item.deployed_lots.append(
                CheckItemDeployedLot(
                    id=generate_uuid(),
                    organization_id=organization_id,
                    template_item_id=item.id,
                    inventory_lot_id=lot_id_value,
                    inventory_item_id=lot.inventory_item_id,
                    lot_number=lot.lot_number,
                    expiration_date=lot.expiration_date,
                    quantity=quantity,
                    deployed_by=str(user.id) if user is not None else None,
                )
            )
        # Retired after the incoming lot is recorded, never before: a position
        # that momentarily holds neither would report itself empty to anything
        # reading mid-transaction.
        #
        # The incoming row, excluded by identity below. A top-up of a lot
        # already aboard increments that row rather than adding one, so the two
        # cases do not share a shape. The exclusion is belt-and-braces against
        # the expiry sweep — deploying expired stock is refused a few lines
        # above, so the incoming units cannot be expired today — but it is what
        # stops a lot being named as its own replacement.
        incoming = existing if existing is not None else item.deployed_lots[-1]
        replaced_lot_number: Optional[str] = None
        if replaced_deployed_lot_id:
            replaced = next(
                (
                    deployed
                    for deployed in (item.deployed_lots or [])
                    if str(deployed.id) == str(replaced_deployed_lot_id)
                ),
                None,
            )
            if replaced is None:
                raise ValueError("The lot being replaced is not aboard this item")
            if str(replaced.id) == str(incoming.id):
                raise ValueError("A lot cannot replace itself")
            # Checked here rather than trusted from the caller. The form only
            # offers a replacement on a position reading expired, but that is a
            # property of the screen, not of the API — and the disposition this
            # records is specifically an expired-stock one, so retiring an
            # in-date box under it would file a false account of the unit.
            if not (replaced.expiration_date and replaced.expiration_date < today):
                raise ValueError("That lot has not expired, so it cannot be replaced")
            replaced_lot_number = replaced.lot_number
            self._retire_replaced_units(item, [replaced], quantity)
        elif disposition:
            # No id to name: the position's units were never lot-tracked, so
            # _materialize_untracked_units has just given the blob aboard one
            # row carrying the position's own date. Retiring what is expired is
            # the only reading available, and the crew asked for a replacement
            # by reporting a disposition at all.
            # Sorted, not left in relationship order: the database returns
            # these rows in no defined order, so a one-unit replacement could
            # retire a box expiring next year and leave last month's aboard —
            # the reverse of the first-expiring-first-out rule the rest of this
            # service reads the position by.
            expired = sorted(
                (
                    deployed
                    for deployed in list(item.deployed_lots or [])
                    if deployed.id != incoming.id
                    and deployed.expiration_date
                    and deployed.expiration_date < today
                ),
                key=lambda deployed: deployed.expiration_date,
            )
            if not expired:
                raise ValueError("This position carries no expired stock to replace")
            replaced_lot_number = expired[0].lot_number
            self._retire_replaced_units(item, expired, quantity)

        if self._target_quantity(item) is not None:
            item.quantity_on_truck = self._lot_total(item)
        self._sync_restock_after_restocking(item)

        # A swap rewrites the same safety-critical template row that every
        # manual edit logs, and it is the one change nobody typed — without an
        # entry the changelog shows a lot number appearing on an apparatus with
        # no author and no source lot.
        if user is not None:
            first = getattr(user, "first_name", "") or ""
            last = getattr(user, "last_name", "") or ""
            await self.log_template_change(
                organization_id=organization_id,
                template_id=str(template_id),
                user_id=str(user.id),
                user_name=f"{first} {last}".strip() or "Unknown",
                action="swap",
                entity_type="item",
                entity_id=str(item.id),
                entity_name=item.name,
                changes={
                    "inventory_lot_id": inventory_lot_id,
                    "quantity": quantity,
                    "quantity_on_truck": item.quantity_on_truck,
                    "cleared_restock": was_restock and not item.restock_needed,
                    # The audit trail for a unit that left the apparatus. A
                    # department exchanging at a pharmacy has no other record
                    # that a unit is off the truck and owed back.
                    "replaced_deployed_lot_id": replaced_deployed_lot_id,
                    "replaced_lot_number": replaced_lot_number,
                    "disposition": disposition,
                    "from": previous,
                    "to": {
                        "lot_number": lot.lot_number,
                        "expiration_date": (
                            lot.expiration_date.isoformat()
                            if lot.expiration_date
                            else None
                        ),
                    },
                },
            )

        await self.db.commit()
        result = {
            "template_item_id": item.id,
            "lot_number": lot.lot_number,
            "expiration_date": lot.expiration_date,
            "remaining_quantity": lot.quantity,
            "restock_needed": bool(item.restock_needed),
            "quantity_on_truck": self._on_truck(item),
            # Returned so a caller can settle the position's expiry verdict
            # from the lots themselves. The lot_number/expiration_date above
            # describe the incoming unit only, and a position holding
            # several lots is exposed by the earliest of them — a reader that
            # trusted the scalars would call an item in date while an older
            # box was still aboard.
            "lots_aboard": self._deployed_lot_payload(item, today),
            "replaced_lot_number": replaced_lot_number,
            "disposition": disposition,
        }
        # After the commit, never before: see AutoReorderService for the lock
        # ordering this protects.
        await self._raise_low_stock_reorder(
            organization_id,
            str(lot.inventory_item_id),
            str(user.id) if user is not None else None,
        )
        return result

    async def _reorder_after_counts(
        self, organization_id: str, requested_by: Optional[str]
    ) -> None:
        """File reorders for medical supplies a committed recount left low.

        A medical supply is low on its department-wide total — shelf plus
        trucks (InventoryService.stock_breakdown) — so stock used off a truck
        lowers it as surely as a swap lowers the shelf, and usage only shows up
        when a crew records a lower count. Gear is still judged on the shelf
        alone, which a truck count cannot move, so it is left out and its
        reorders keep coming from swaps only.

        One open request per item (AutoReorderService), so checking an item
        that was already low, or already ordered, files nothing.
        """
        ids = sorted(self._counted_inventory_ids)
        self._counted_inventory_ids = set()
        if not ids:
            return
        try:
            medical = await InventoryService(self.db)._medical_item_ids(
                organization_id, ids
            )
        except Exception as exc:
            logger.error(
                "Auto reorder lookup after a count in org {} failed: {}",
                organization_id,
                exc,
            )
            return
        for inventory_item_id in sorted(medical):
            await self._raise_low_stock_reorder(
                organization_id, inventory_item_id, requested_by
            )

    async def _raise_low_stock_reorder(
        self, organization_id: str, inventory_item_id: str, requested_by: Optional[str]
    ) -> None:
        """File a reorder if the item's ready stock is at its reorder point.

        Ready stock is the shelf, plus the trucks for a medical supply (see
        InventoryService.stock_breakdown).

        Runs in a session of its own. ``rollback()`` expires every object a
        session holds regardless of ``expire_on_commit``, so rolling back the
        request's session here — on a failure, or to release the item lock
        when nothing is filed — would expire the endpoint's ``current_user``
        and fail its next attribute read under asyncio.

        The swap has already committed, and the units are on the truck
        whether or not purchasing hears about it. A failure here is logged
        rather than raised so it cannot report a completed swap as failed;
        the daily low-stock alert still covers the item.
        """
        try:
            async with async_session_factory() as session:
                await AutoReorderService(session).raise_if_low(
                    organization_id, inventory_item_id, requested_by
                )
        except Exception as exc:
            logger.error(
                "Auto reorder for item {} in org {} failed: {}",
                inventory_item_id,
                organization_id,
                exc,
            )

    # ------------------------------------------------------------------
    # Catalog Linking (template setup)
    # ------------------------------------------------------------------

    # A header or statement is words, not a thing on the truck, and a position
    # with no name cannot be matched against anything.
    _UNLINKABLE_CHECK_TYPES = frozenset({"header", "text"})

    async def _get_template_row(
        self, template_id: str, organization_id: str
    ) -> Optional[EquipmentCheckTemplate]:
        """Org-scoped template fetch without the compartment/item graph.

        ``get_template`` eager-loads every compartment, item and deployed lot
        and resolves unit labels; the linking paths only need to know the
        template is the caller's before they touch it.
        """
        result = await self.db.execute(
            select(EquipmentCheckTemplate).where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
        )
        template: Optional[EquipmentCheckTemplate] = result.scalars().first()
        return template

    async def _linkable_items(
        self, template_id: str, organization_id: str
    ) -> List[CheckTemplateItem]:
        """Every item on a template that could carry a catalog link."""
        result = await self.db.execute(
            select(CheckTemplateItem)
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                EquipmentCheckTemplate.id == template_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
            .order_by(
                CheckTemplateCompartment.sort_order.asc(),
                CheckTemplateItem.sort_order.asc(),
            )
        )
        return [
            item
            for item in result.scalars().all()
            if (item.check_type or "") not in self._UNLINKABLE_CHECK_TYPES
            and (item.name or "").strip()
        ]

    async def get_link_coverage(
        self, template_id: str, organization_id: str
    ) -> Optional[Dict[str, int]]:
        """How much of this template is wired to the catalog.

        Expiration, lot and restock tracking all hang off the catalog link, so
        an unlinked position is one the supply side cannot see. Without a count
        the holes are invisible — a template can look complete and still track
        nothing.
        """
        template = await self._get_template_row(template_id, organization_id)
        if not template:
            return None

        items = await self._linkable_items(template_id, organization_id)
        linked = sum(1 for i in items if i.inventory_item_id)
        return {
            "linkable": len(items),
            "linked": linked,
            "unlinked": len(items) - linked,
        }

    async def suggest_inventory_matches(
        self,
        template_id: str,
        organization_id: str,
        limit_per_item: int = 3,
    ) -> Optional[Dict[str, Any]]:
        """Propose a catalog item for each unlinked position on a template.

        This is the rescue path for the checklists that already exist: they
        were typed as free text long before the catalog link existed, and
        linking them one item at a time through the picker is work nobody will
        do on a 200-line rig checklist.

        Suggests only — nothing is written. Scores come back with the proposal
        so the review screen can pre-select the exact matches and leave every
        judgement call to the person reading it.
        """
        template = await self._get_template_row(template_id, organization_id)
        if not template:
            return None

        items = await self._linkable_items(template_id, organization_id)
        unlinked = [i for i in items if not i.inventory_item_id]
        linked_count = len(items) - len(unlinked)

        coverage = {
            "linkable": len(items),
            "linked": linked_count,
            "unlinked": len(unlinked),
        }
        if not unlinked:
            return {"coverage": coverage, "matches": []}

        catalog = await self.db.execute(
            select(
                InventoryItem.id, InventoryItem.name, InventoryItem.also_called
            ).where(
                InventoryItem.organization_id == organization_id,
                InventoryItem.active.is_(True),
            )
        )
        candidates = [
            (cid, cname, aliases) for cid, cname, aliases in catalog.all() if cname
        ]

        matches: List[Dict[str, Any]] = []
        for item in unlinked:
            suggestions = best_matches(item.name, candidates, limit=limit_per_item)
            matches.append(
                {
                    "template_item_id": item.id,
                    "item_name": item.name,
                    "check_type": item.check_type,
                    "suggestions": suggestions,
                }
            )

        return {"coverage": coverage, "matches": matches}

    async def link_inventory_items(
        self,
        template_id: str,
        organization_id: str,
        links: Dict[str, Optional[str]],
        *,
        user_id: Optional[str] = None,
        user_name: Optional[str] = None,
    ) -> Optional[int]:
        """Apply a reviewed set of catalog links in one transaction.

        All or nothing. A half-applied link pass leaves the reviewer with no
        way to tell which rows landed, and re-running it would re-propose the
        ones that already succeeded alongside the ones that did not.

        A ``None`` value unlinks — the review screen has to be able to undo a
        wrong match as cheaply as it made one.
        """
        if not links:
            return 0

        template = await self._get_template_row(template_id, organization_id)
        if not template:
            return None

        # XC-1: both sides are client-supplied ids. Resolving the template
        # items through the org-scoped template (rather than by id alone) is
        # what stops a caller pointing this at another department's checklist.
        items_by_id = {
            item.id: item
            for item in await self._linkable_items(template_id, organization_id)
        }
        unknown_items = set(links) - set(items_by_id)
        if unknown_items:
            raise ValueError(
                f"{counted(len(unknown_items), 'item is', 'items are')} not on this template "
                "and not linked"
            )

        wanted = {str(v) for v in links.values() if v}
        if wanted:
            found = await self.db.execute(
                select(InventoryItem.id).where(
                    InventoryItem.id.in_(wanted),
                    InventoryItem.organization_id == organization_id,
                )
            )
            known = set(found.scalars().all())
            missing = wanted - known
            if missing:
                raise ValueError(
                    f"{counted(len(missing), 'inventory item is', 'inventory items are')} not in your "
                    "inventory and not linked"
                )

        changed = 0
        for item_id, inventory_item_id in links.items():
            item = items_by_id[item_id]
            new_value = str(inventory_item_id) if inventory_item_id else None
            if item.inventory_item_id == new_value:
                continue
            old_value = item.inventory_item_id
            item.inventory_item_id = new_value
            if user_id and user_name:
                await self.log_template_change(
                    organization_id=organization_id,
                    template_id=template_id,
                    user_id=user_id,
                    user_name=user_name,
                    action="update",
                    entity_type="item",
                    entity_id=item_id,
                    entity_name=item.name,
                    changes={
                        "inventory_item_id": {
                            "old": old_value,
                            "new": new_value,
                        }
                    },
                )
            changed += 1

        await self.db.commit()
        return changed

    async def get_link_report(
        self, organization_id: str, limit_per_group: int = 3
    ) -> Dict[str, Any]:
        """Every unlinked checklist position in the department, grouped by name.

        The per-template match tool asks the same question once per rig: a
        department with six ambulances answers "which catalog item is 4x4
        gauze" six times. Grouping by normalized name across every template —
        active and draft — turns that into one decision applied everywhere the
        name appears.

        Groups with a plausible catalog match come first, strongest match and
        most positions first. Names nothing in the catalog resembles go last:
        they are usually tasks ("Check tire pressure") rather than stock, and
        ``function`` — the type a task carries — is also the default for a
        free-typed supply line, so the type alone cannot tell the two apart.

        Suggests only; nothing is written.
        """
        rows = await self.db.execute(
            select(
                CheckTemplateItem.id,
                CheckTemplateItem.name,
                CheckTemplateItem.check_type,
                CheckTemplateItem.inventory_item_id,
                EquipmentCheckTemplate.id,
                EquipmentCheckTemplate.name,
                EquipmentCheckTemplate.is_active,
                CheckTemplateCompartment.name,
            )
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(EquipmentCheckTemplate.organization_id == organization_id)
            .order_by(
                EquipmentCheckTemplate.name.asc(),
                CheckTemplateCompartment.sort_order.asc(),
                CheckTemplateItem.sort_order.asc(),
            )
        )

        linkable = 0
        linked = 0
        groups: Dict[str, Dict[str, Any]] = {}
        spellings: Dict[str, Dict[str, int]] = {}
        for (
            item_id,
            name,
            check_type,
            inventory_item_id,
            template_id,
            template_name,
            template_active,
            compartment_name,
        ) in rows.all():
            # Same rule as _linkable_items, so the totals here agree with the
            # coverage line each template shows in the builder.
            if (check_type or "") in self._UNLINKABLE_CHECK_TYPES:
                continue
            display = (name or "").strip()
            key = normalize_name(display)
            if not key:
                continue
            linkable += 1
            if inventory_item_id:
                linked += 1
                continue
            group = groups.setdefault(
                key, {"key": key, "positions": [], "template_ids": set()}
            )
            group["positions"].append(
                {
                    "template_item_id": item_id,
                    "template_id": template_id,
                    "template_name": template_name,
                    "template_active": bool(template_active),
                    "compartment_name": compartment_name,
                    "check_type": check_type,
                }
            )
            group["template_ids"].add(template_id)
            counts = spellings.setdefault(key, {})
            counts[display] = counts.get(display, 0) + 1

        catalog = await self.db.execute(
            select(
                InventoryItem.id, InventoryItem.name, InventoryItem.also_called
            ).where(
                InventoryItem.organization_id == organization_id,
                InventoryItem.active.is_(True),
            )
        )
        candidates = [
            (cid, cname, aliases) for cid, cname, aliases in catalog.all() if cname
        ]

        result: List[Dict[str, Any]] = []
        for key, group in groups.items():
            # The spelling most templates use, ties broken alphabetically so
            # the label is stable between loads.
            name = sorted(spellings[key].items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
            result.append(
                {
                    "key": key,
                    "name": name,
                    "position_count": len(group["positions"]),
                    "template_count": len(group["template_ids"]),
                    "positions": group["positions"],
                    "suggestions": best_matches(
                        name, candidates, limit=limit_per_group
                    ),
                }
            )

        result.sort(
            key=lambda g: (
                not g["suggestions"],
                -(g["suggestions"][0]["score"] if g["suggestions"] else 0),
                -g["position_count"],
                g["name"].lower(),
            )
        )
        template_ids = {
            p["template_id"] for g in groups.values() for p in g["positions"]
        }
        return {
            "coverage": {
                "linkable": linkable,
                "linked": linked,
                "unlinked": linkable - linked,
            },
            "template_count": len(template_ids),
            "groups": result,
        }

    async def link_inventory_items_across_templates(
        self,
        organization_id: str,
        links: Dict[str, str],
        *,
        user_id: str,
        user_name: str,
        source: str = "catalog_link_report",
    ) -> Dict[str, Any]:
        """Apply a reviewed set of links that may span many templates.

        All or nothing, for the same reason as ``link_inventory_items``.

        Only positions that are still unlinked are written. The report the
        officer reviewed was a snapshot; if somebody linked one of those
        positions in the builder since, their choice stands and the position
        comes back in ``skipped`` rather than being silently overwritten.
        ``skipped_positions`` names each one, with what it is linked to now and
        what the officer chose, so the screen can say where to look instead of
        reporting a bare count.
        Unlinking is not offered here — this screen only ever showed unlinked
        positions, so there is nothing on it to undo.
        """
        if not links:
            return {"linked": 0, "skipped": 0, "skipped_positions": []}

        # XC-1: every template item id is resolved through an org-scoped
        # template, never by id alone.
        result = await self.db.execute(
            select(
                CheckTemplateItem,
                EquipmentCheckTemplate.id,
                EquipmentCheckTemplate.name,
                CheckTemplateCompartment.name,
            )
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                CheckTemplateItem.id.in_(list(links)),
                EquipmentCheckTemplate.organization_id == organization_id,
            )
            .with_for_update()
        )
        found = {
            item.id: (item, template_id, template_name, compartment_name)
            for item, template_id, template_name, compartment_name in result.all()
        }
        unknown = set(links) - set(found)
        if unknown:
            raise ValueError(
                f"{counted(len(unknown), 'checklist item was', 'checklist items were')} not found and nothing "
                f"was linked"
            )

        wanted = {str(v) for v in links.values()}
        known = await self.db.execute(
            select(InventoryItem.id).where(
                InventoryItem.id.in_(wanted),
                InventoryItem.organization_id == organization_id,
            )
        )
        missing = wanted - set(known.scalars().all())
        if missing:
            raise ValueError(
                f"{counted(len(missing), 'inventory item is', 'inventory items are')} not in your inventory "
                f"and nothing was linked"
            )

        linked = 0
        skipped: List[Dict[str, Any]] = []
        for item_id, inventory_item_id in links.items():
            item, template_id, template_name, compartment_name = found[item_id]
            if item.inventory_item_id:
                skipped.append(
                    {
                        "template_item_id": item.id,
                        "item_name": item.name,
                        "template_id": template_id,
                        "template_name": template_name,
                        "compartment_name": compartment_name,
                        "current_inventory_item_id": str(item.inventory_item_id),
                        "chosen_inventory_item_id": str(inventory_item_id),
                    }
                )
                continue
            item.inventory_item_id = str(inventory_item_id)
            await self.log_template_change(
                organization_id=organization_id,
                template_id=template_id,
                user_id=user_id,
                user_name=user_name,
                action="update",
                entity_type="item",
                entity_id=item_id,
                entity_name=item.name,
                changes={
                    "inventory_item_id": {"old": None, "new": item.inventory_item_id},
                    "source": source,
                },
            )
            linked += 1

        # Names for both sides of each conflict, org-scoped like every other
        # read here: a stored link is not proof the item is in this org.
        if skipped:
            ids = {s["current_inventory_item_id"] for s in skipped} | {
                s["chosen_inventory_item_id"] for s in skipped
            }
            named = await self.db.execute(
                select(InventoryItem.id, InventoryItem.name).where(
                    InventoryItem.id.in_(ids),
                    InventoryItem.organization_id == organization_id,
                )
            )
            names = {str(row_id): name for row_id, name in named.all()}
            for entry in skipped:
                entry["current_inventory_item_name"] = names.get(
                    entry["current_inventory_item_id"]
                )
                entry["chosen_inventory_item_name"] = names.get(
                    entry["chosen_inventory_item_id"]
                )

        await self.db.commit()
        return {
            "linked": linked,
            "skipped": len(skipped),
            "skipped_positions": skipped,
        }

    async def auto_link_report(
        self,
        organization_id: str,
        *,
        user_id: str,
        user_name: str,
    ) -> Dict[str, Any]:
        """Link every unlinked position whose catalog match is clear enough.

        Built on the department-wide report, so it links exactly what a person
        would have seen suggested there. A name group is linked when its best
        suggestion is ``exact`` or ``strong`` *and* beats the runner-up. Exact
        and strong was the department's call: strong takes in "also called"
        names and subset matches, which are usually right and occasionally
        need fixing by hand.

        The runner-up rule is what keeps "occasionally" from becoming a coin
        toss. "Oxygen Mask" is a subset of both "Oxygen Mask Adult" and
        "Oxygen Mask Pediatric" and scores the same against each; linking
        either would be a guess, so a tied group is left on the report for a
        person, together with everything weak or unmatched.

        Writes through ``link_inventory_items_across_templates``, so it is all
        or nothing and a position linked by hand in the meantime keeps its
        link.
        """
        report = await self.get_link_report(organization_id, limit_per_group=2)

        links: Dict[str, str] = {}
        applied: List[Dict[str, Any]] = []
        left_for_review = 0
        for group in report["groups"]:
            suggestions = group["suggestions"]
            best = suggestions[0] if suggestions else None
            runner_up = suggestions[1] if len(suggestions) > 1 else None
            clear = (
                best is not None
                and best["confidence"] in (EXACT, STRONG)
                and (runner_up is None or runner_up["score"] < best["score"])
            )
            if not clear or best is None:
                left_for_review += group["position_count"]
                continue
            for position in group["positions"]:
                links[str(position["template_item_id"])] = str(best["id"])
            applied.append(
                {
                    "name": group["name"],
                    "inventory_item_id": str(best["id"]),
                    "inventory_item_name": best["name"],
                    "confidence": best["confidence"],
                    "matched_alias": best.get("matched_alias"),
                    "position_count": group["position_count"],
                    "positions": group["positions"],
                }
            )

        if not links:
            return {
                "linked": 0,
                "skipped": 0,
                "skipped_positions": [],
                "left_for_review": left_for_review,
                "groups": [],
            }

        result = await self.link_inventory_items_across_templates(
            organization_id,
            links,
            user_id=user_id,
            user_name=user_name,
            source="catalog_auto_link",
        )
        # A position somebody linked by hand in the meantime was not written,
        # so it is neither reported as linked nor offered for undo: undoing it
        # would clear a choice this pass never made.
        skipped_ids = {str(p["template_item_id"]) for p in result["skipped_positions"]}
        for entry in applied:
            entry["positions"] = [
                p
                for p in entry["positions"]
                if str(p["template_item_id"]) not in skipped_ids
            ]
            entry["position_count"] = len(entry["positions"])
        return {
            **result,
            "left_for_review": left_for_review,
            "groups": [entry for entry in applied if entry["positions"]],
        }

    async def unlink_inventory_items_across_templates(
        self,
        organization_id: str,
        links: Dict[str, str],
        *,
        user_id: str,
        user_name: str,
        source: str = "catalog_auto_link_undo",
    ) -> Dict[str, int]:
        """Undo links the automatic pass made, position by position.

        ``links`` maps template item id -> the inventory item it was linked
        to. A position is cleared only while it still points at that item:
        if someone has since re-linked it in the builder, that newer choice
        is theirs and stays, counted in ``skipped``. This is the mirror of
        the rule ``link_inventory_items_across_templates`` follows, and for
        the same reason — the screen asking is showing a snapshot.

        All or nothing, and every id is resolved through an org-scoped
        template (XC-1), as on the link side.
        """
        if not links:
            return {"unlinked": 0, "skipped": 0}

        result = await self.db.execute(
            select(CheckTemplateItem, EquipmentCheckTemplate.id)
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                CheckTemplateItem.id.in_(list(links)),
                EquipmentCheckTemplate.organization_id == organization_id,
            )
            .with_for_update()
        )
        found = {item.id: (item, template_id) for item, template_id in result.all()}
        unknown = set(links) - set(found)
        if unknown:
            raise ValueError(
                f"{counted(len(unknown), 'checklist item was', 'checklist items were')} not found and nothing "
                f"was unlinked"
            )

        unlinked = 0
        skipped = 0
        for item_id, expected in links.items():
            item, template_id = found[item_id]
            if str(item.inventory_item_id or "") != str(expected):
                skipped += 1
                continue
            old = item.inventory_item_id
            item.inventory_item_id = None
            await self.log_template_change(
                organization_id=organization_id,
                template_id=template_id,
                user_id=user_id,
                user_name=user_name,
                action="update",
                entity_type="item",
                entity_id=item_id,
                entity_name=item.name,
                changes={
                    "inventory_item_id": {"old": old, "new": None},
                    "source": source,
                },
            )
            unlinked += 1

        await self.db.commit()
        return {"unlinked": unlinked, "skipped": skipped}

    # ------------------------------------------------------------------
    # Private Helpers
    # ------------------------------------------------------------------

    async def _active_templates(self, organization_id: str, **filters):
        """``list_templates`` with drafts removed.

        ``list_templates`` only filters ``is_active`` when a position filter
        is supplied, so every caller that cares has to do it itself.
        """
        return [
            t
            for t in await self.list_templates(organization_id, **filters)
            if t.is_active
        ]

    async def _linked_check_template_ids(
        self, shift_template_id: str, organization_id: str
    ) -> List[str]:
        """The checklist ids a shift template names, in the officer's order.

        Org-scoped on the link row itself rather than trusted from the shift:
        a by-id read of a client-reachable id gets the org filter (pitfall
        #14a), even though the shift it came from was already resolved in-org.
        """
        result = await self.db.execute(
            select(ShiftTemplateEquipmentCheck.equipment_check_template_id)
            .where(
                ShiftTemplateEquipmentCheck.shift_template_id == shift_template_id,
                ShiftTemplateEquipmentCheck.organization_id == organization_id,
            )
            .order_by(ShiftTemplateEquipmentCheck.sort_order)
        )
        return [str(row) for row in result.scalars().all()]

    async def _resolve_templates(
        self,
        shift: Shift,
        organization_id: str,
        user_position: Optional[str],
    ) -> List[EquipmentCheckTemplate]:
        """Resolve applicable templates for a shift.

        Two routes, and the first one wins outright.

        **The shift's template names them.** If the shift came from a
        ``ShiftTemplate`` carrying ``shift_template_equipment_checks`` rows,
        those are the checklists — the officer who wrote the template said so,
        and the apparatus-type default is not a second opinion to be merged in.

        **Otherwise, the apparatus.** Templates are defined either for one
        specific apparatus (``EquipmentCheckTemplate.apparatus_id``, an FK to
        ``apparatus.id``) or for an apparatus *type* (``apparatus_type``, a
        plain string). A department on ``BasicApparatus`` has no full apparatus
        records, so only the type-level route can ever match for it — which is
        why the shift's id has to be classified rather than assumed.

        The fallback is gated on whether the template named *any* checklists,
        not on whether the lookup returned any rows. A template whose links all
        point at deactivated checklists resolves to nothing, which is right:
        the officer said which checklists this shift carries, and "none of them
        are active any more" is not an invitation to substitute the apparatus's.
        """
        templates = []

        explicit = False
        if getattr(shift, "template_id", None):
            linked_ids = await self._linked_check_template_ids(
                str(shift.template_id), organization_id
            )
            if linked_ids:
                explicit = True
                # Drafts are dropped here too, and `explicit` is already
                # True: it is set from the link rows, not from what they
                # resolve to. A template whose links all point at deactivated
                # checklists therefore resolves to nothing rather than
                # falling through to the apparatus's — see the docstring.
                fetched = await self._active_templates(
                    organization_id, template_ids=linked_ids
                )
                # Back into the officer's order. list_templates sorts by the
                # checklist's own sort_order, which is the right answer when
                # it is listing a catalogue and the wrong one here: the link
                # rows carry the order an officer arranged, and the reminder
                # resolver already honours it. Disagreeing would show the crew
                # a different running order than the reminder named.
                by_id = {str(t.id): t for t in fetched}
                templates = [
                    by_id[linked_id] for linked_id in linked_ids if linked_id in by_id
                ]

        if not explicit and shift.apparatus_id:
            ref = await resolve_apparatus_ref(
                self.db, shift.apparatus_id, organization_id
            )

            # Apparatus-specific templates, only meaningful when the shift's
            # apparatus is a full Apparatus record — the template FK targets
            # that table, so a BasicApparatus id could never match one.
            # Drafts are filtered out *before* the precedence decision below.
            # A draft is not a checklist the crew can be shown, so it must not
            # be what suppresses the type-level fallback: an officer starting
            # an Engine-1-specific template — or merely editing an item on an
            # existing one, which sets is_active=False — otherwise took the
            # published "Engine — start of shift" checklist off every Engine 1
            # shift and left the crew with nothing. This is also the order
            # equipment_readiness_service._load_templates and
            # scheduled_tasks._resolve_check_templates already use, and the
            # three disagreeing is what let readiness report a MISSING check
            # for a checklist nobody was ever offered.
            if ref.full is not None:
                templates = await self._active_templates(
                    organization_id, apparatus_id=ref.full_id
                )

            # Fall back to type-level templates. ApparatusRef.type_slug reads
            # the type from whichever table the id came from: the normalized
            # apparatus_types row for a full record, the inline string for a
            # BasicApparatus one.
            if not templates:
                type_slug = ref.type_slug
                if type_slug:
                    templates = await self._active_templates(
                        organization_id, apparatus_type=type_slug
                    )

        # Filter by user position if specified
        if user_position:
            filtered = []
            for tmpl in templates:
                positions = tmpl.assigned_positions or []
                if not positions or user_position in positions:
                    filtered.append(tmpl)
            templates = filtered

        return templates

    async def _create_compartment(
        self, template_id: str, organization_id: str, data: Dict[str, Any]
    ) -> CheckTemplateCompartment:
        """Create a compartment with its items."""
        items_data = data.pop("items", None) or []

        # AP-13 finding 2: a client-supplied ``parent_compartment_id`` was
        # forwarded to the model with no validation, unlike add_compartment /
        # update_compartment. With CheckTemplateCompartment.children's cascade
        # now genuinely effective (AP-8), an unvalidated cross-template (or
        # cross-org) parent link is not just a dangling reference -- deleting
        # the parent cascade-deletes the other template's/org's compartment
        # and all its items. A brand-new template never has existing
        # compartments of its own yet, so any non-null parent here can only
        # ever point outside this template; the frontend's builder agrees --
        # it never sends parent_compartment_id on initial create, only via
        # add_compartment once the template (and a real parent id) exist.
        parent_id = data.get("parent_compartment_id")
        if parent_id:
            parent = await self._get_compartment(parent_id, organization_id)
            if not parent or parent.template_id != template_id:
                raise ValueError("Parent compartment must belong to the same template")
            self._refuse_inline_parent(parent)

        compartment = CheckTemplateCompartment(
            id=generate_uuid(),
            template_id=template_id,
            **data,
        )
        self.db.add(compartment)
        await self.db.flush()

        for item_data in items_data:
            self._create_item(compartment.id, item_data)

        return compartment

    def _create_item(
        self, compartment_id: str, data: Dict[str, Any]
    ) -> CheckTemplateItem:
        """Create a single check template item."""
        item = CheckTemplateItem(
            id=generate_uuid(),
            compartment_id=compartment_id,
            **data,
        )
        self.db.add(item)
        return item

    async def _clone_compartment(
        self,
        template_id: str,
        source: CheckTemplateCompartment,
        parent_id: Optional[str],
    ) -> CheckTemplateCompartment:
        """Clone a compartment and its items."""
        compartment = CheckTemplateCompartment(
            id=generate_uuid(),
            template_id=template_id,
            name=source.name,
            description=source.description,
            sort_order=source.sort_order,
            image_url=source.image_url,
            is_header=source.is_header,
            container_type=source.container_type,
            is_sealed=source.is_sealed,
            is_inline=getattr(source, "is_inline", False),
            # An inline group never sits inside a location; a legacy row that
            # somehow does is not copied into one.
            parent_compartment_id=(
                None if getattr(source, "is_inline", False) else parent_id
            ),
        )
        self.db.add(compartment)
        await self.db.flush()

        for item in source.items:
            new_item = CheckTemplateItem(
                id=generate_uuid(),
                compartment_id=compartment.id,
                equipment_id=item.equipment_id,
                # Without this the clone loses its catalog link, and with it
                # the ready-stock view and the ability to swap a fresh lot in —
                # cloning is how a department stands up the second engine.
                inventory_item_id=item.inventory_item_id,
                name=item.name,
                description=item.description,
                sort_order=item.sort_order,
                check_type=item.check_type,
                is_required=item.is_required,
                required_quantity=item.required_quantity,
                expected_quantity=item.expected_quantity,
                critical_minimum_quantity=item.critical_minimum_quantity,
                count_unit=item.count_unit,
                min_level=item.min_level,
                level_unit=item.level_unit,
                # Which unit is in the bracket is the source's, not
                # configuration: a copied serial, lot or date reports
                # another truck's equipment (EC2-37).
                image_url=item.image_url,
                has_expiration=item.has_expiration,
                expiration_warning_days=(item.expiration_warning_days),
            )
            self.db.add(new_item)

        # Children are cloned by the caller (``clone_template``'s
        # ``_clone_subtree``), which walks the already flat-loaded
        # ``source.compartments`` grouped by parent -- not this compartment's
        # own ``.children``, which is not eager-loaded by ``get_template``
        # and would lazy-load outside the awaited context (AP-13 finding 1).
        return compartment

    async def _validate_compartment_parent(
        self,
        compartment: CheckTemplateCompartment,
        parent_id: str,
        organization_id: str,
    ) -> None:
        """Validate that a proposed parent is in-template and cannot form a cycle."""
        current_id: Optional[str] = parent_id
        visited: set[str] = set()
        while current_id:
            if current_id == compartment.id or current_id in visited:
                raise ValueError(
                    "A compartment cannot be stored inside itself or one of its children"
                )
            visited.add(current_id)
            parent = await self._get_compartment(current_id, organization_id)
            if not parent or parent.template_id != compartment.template_id:
                raise ValueError("Parent compartment must belong to the same template")
            if current_id == parent_id:
                self._refuse_inline_parent(parent)
            current_id = parent.parent_compartment_id

    @staticmethod
    def _refuse_inline_parent(parent: CheckTemplateCompartment) -> None:
        """An inline group is items on the checklist itself, not a place."""
        if getattr(parent, "is_inline", False):
            raise ValueError(
                "A location cannot be stored inside items placed directly on "
                "the checklist"
            )

    async def _validate_inline_update(
        self, compartment: CheckTemplateCompartment, data: Dict[str, Any]
    ) -> None:
        """Hold an update to the inline shape the create schema enforces.

        The update schema cannot check this on its own: whether a compartment
        may become inline depends on what is already stored — a sealed bag, a
        nested one, or one with locations inside it.
        """

        def merged(key: str) -> Any:
            return data[key] if key in data else getattr(compartment, key, None)

        if not merged("is_inline"):
            return
        if merged("is_header"):
            raise ValueError("Items placed directly on a checklist cannot be a section")
        if merged("is_sealed"):
            raise ValueError("Items placed directly on a checklist cannot be sealed")
        if merged("parent_compartment_id"):
            raise ValueError(
                "Items placed directly on a checklist cannot sit inside a location"
            )
        child = await self.db.scalar(
            select(CheckTemplateCompartment.id)
            .where(CheckTemplateCompartment.parent_compartment_id == compartment.id)
            .limit(1)
        )
        if child is not None:
            raise ValueError(
                "A location with locations inside it cannot become items placed "
                "directly on the checklist"
            )
        # Headingless by definition; see CheckTemplateCompartmentCreate.
        data["name"] = ""

    async def _get_compartment(
        self, compartment_id: str, organization_id: str
    ) -> Optional[CheckTemplateCompartment]:
        """Get a compartment by id, verifying org ownership."""
        result = await self.db.execute(
            select(CheckTemplateCompartment)
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                CheckTemplateCompartment.id == compartment_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
            .options(selectinload(CheckTemplateCompartment.items))
        )
        compartment: Optional[CheckTemplateCompartment] = result.scalars().first()
        return compartment

    async def _get_item(
        self, item_id: str, organization_id: str
    ) -> Optional[CheckTemplateItem]:
        """Get an item by id, verifying org ownership."""
        result = await self.db.execute(
            select(CheckTemplateItem)
            .join(
                CheckTemplateCompartment,
                CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
            )
            .where(
                CheckTemplateItem.id == item_id,
                EquipmentCheckTemplate.organization_id == organization_id,
            )
            .options(selectinload(CheckTemplateItem.compartment))
        )
        check_template_item: Optional[CheckTemplateItem] = result.scalars().first()
        return check_template_item

    async def _get_user_name_map(
        self, user_ids: List[str], legal: bool = False
    ) -> Dict[str, str]:
        """Build a user_id → name map.

        Everyday screens get the name the member goes by (preferred name).
        ``legal=True`` gives first + last instead, for the compliance report and
        exports, which are records of note and must match the legal name.
        """
        if not user_ids:
            return {}

        result = await self.db.execute(select(User).where(User.id.in_(user_ids)))
        users = result.scalars().all()
        if legal:
            return {str(u.id): f"{u.first_name} {u.last_name}".strip() for u in users}
        return {str(u.id): u.display_name for u in users}

    # ============================================
    # Repair From a Failed Check
    # ============================================

    async def open_repair_from_check(
        self,
        check_id: str,
        organization_id: str,
        created_by: str,
        maintenance_type_id: Optional[str],
    ) -> Tuple[ApparatusMaintenance, bool]:
        """Open a maintenance record on the check's rig listing what failed.

        Returns the record and whether this call made it. A check with an open
        (not completed) repair already gets that one back, so two taps on
        "Open a repair" make one record; a completed repair does not count,
        since a later tap means the fault is back.

        Nothing is committed; the caller commits, which also releases the lock
        on the check. Raises ``LookupError`` for a check outside the organization and
        ``ValueError`` for a request that cannot be filed.
        """
        # Lock the check first: it is the parent both taps contend on, and
        # holding it serializes the look-for-an-open-repair-then-insert below
        # (pitfall #27, #36).
        locked = await self.db.scalar(
            select(ShiftEquipmentCheck.id)
            .where(
                ShiftEquipmentCheck.id == str(check_id),
                ShiftEquipmentCheck.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        if locked is None:
            raise LookupError("Check not found")
        check = await self.get_check(str(check_id), str(organization_id))
        if check is None:
            raise LookupError("Check not found")

        failed = [i for i in check.items if i.status in ("fail", "out_of_service")]
        if not failed:
            raise ValueError("This check found nothing to repair.")

        ref = await resolve_apparatus_ref(self.db, check.apparatus_id, organization_id)
        if ref.full is None:
            # Only the Apparatus module keeps maintenance records; a
            # BasicApparatus (or no rig at all) has nowhere to file one.
            raise ValueError(
                "Repairs are recorded on apparatus in the Apparatus module."
            )

        # A locking read as well: under REPEATABLE READ a plain SELECT answers
        # from the snapshot taken before the lock was granted, and would miss
        # the record the other tap just committed.
        existing = await self.db.scalar(
            select(ApparatusMaintenance)
            .where(
                ApparatusMaintenance.organization_id == str(organization_id),
                ApparatusMaintenance.equipment_check_id == str(check.id),
                ApparatusMaintenance.is_completed.is_(False),
            )
            .order_by(ApparatusMaintenance.created_at)
            .limit(1)
            .with_for_update()
        )
        if existing is not None:
            return existing, False

        async def usable_type(candidate: Optional[str]) -> Optional[str]:
            if not candidate:
                return None
            return await self.db.scalar(
                select(ApparatusMaintenanceType.id).where(
                    ApparatusMaintenanceType.id == str(candidate),
                    or_(
                        ApparatusMaintenanceType.organization_id
                        == str(organization_id),
                        ApparatusMaintenanceType.organization_id.is_(None),
                    ),
                )
            )

        org = await self.db.get(Organization, str(organization_id))
        if maintenance_type_id:
            type_id = await usable_type(maintenance_type_id)
            if type_id is None:
                raise ValueError("That maintenance type is not available.")
        else:
            # A default whose type has since been deleted asks, like no default:
            # refusing it as unavailable answered every tap the same way and
            # the picker the "Choose" answer opens never appeared.
            type_id = await usable_type(
                EquipmentCheckAlertSettings.from_stored(
                    ((org.settings if org else None) or {}).get(
                        "equipment_check_alerts"
                    )
                ).repair_maintenance_type_id
            )
            if type_id is None:
                raise ValueError("Choose a repair type.")

        template_name = "equipment"
        if check.template_id:
            template_name = (
                await self.db.scalar(
                    select(EquipmentCheckTemplate.name).where(
                        EquipmentCheckTemplate.id == check.template_id,
                        EquipmentCheckTemplate.organization_id == str(organization_id),
                    )
                )
            ) or template_name
        checked_at = check.checked_at or check.created_at or datetime.now(timezone.utc)
        # Day without zero padding ("Dec 5"), as the shift notice writes it.
        # MySQL can hand the timestamp back naive; it is stored as UTC.
        if checked_at.tzinfo is None:
            checked_at = checked_at.replace(tzinfo=timezone.utc)
        local_day = checked_at.astimezone(scheduling_timezone(org))
        lines = [
            f"Found on the {template_name} check, "
            f"{local_day:%b} {local_day.day}, {local_day.year}:"
        ]
        for item in failed:
            suffix = " (out of service)" if item.status == "out_of_service" else ""
            lines.append(f"- {item.item_name}{suffix}")

        record = ApparatusMaintenance(
            organization_id=str(organization_id),
            apparatus_id=str(ref.full.id),
            maintenance_type_id=str(type_id),
            equipment_check_id=str(check.id),
            description="\n".join(lines),
            created_by=str(created_by),
        )
        # Flushed, not committed: the caller writes the audit row and commits
        # both together, so when the audit write succeeds the record and its
        # audit row land in one commit. AuditLogger.create_log_entry swallows
        # its own errors, so a failed audit write does not hold the record back.
        self.db.add(record)
        await self.db.flush()
        return record, True

    # ============================================
    # Failure Notifications
    # ============================================

    @staticmethod
    def _alert_context(
        shift: Optional[Shift], apparatus_id: Optional[str], today: date
    ) -> Any:
        """What the failure alert reads off a shift, for a check without one.

        Every field is stated. A stand-in that carried only the apparatus made
        the alert raise on the shift officer, and since the alert swallows its
        errors, finishing a saved check told nobody.
        """
        if shift is not None:
            return shift
        return SimpleNamespace(
            apparatus_id=apparatus_id, shift_officer_id=None, shift_date=today
        )

    async def _send_check_failure_notification(
        self,
        organization_id: str,
        shift: Any,
        checked_by: str,
        template_id: Optional[str],
        failed_count: int,
        total_count: int,
        critical_items: Optional[List[Dict[str, Any]]] = None,
        warning_items: Optional[List[Dict[str, Any]]] = None,
        unfinished: bool = False,
    ) -> None:
        """Send in-app (and optionally email) notifications when an
        equipment check finds a failure.

        ``unfinished`` says some items were left unanswered, so more may be
        wrong than the lines listed.

        Reads ``org.settings["equipment_check_alerts"]`` to decide
        who to notify and whether to send email.  When critical_items
        (below critical minimum threshold) are present, the notification
        is flagged as urgent.  Failures are logged but never propagated.
        """
        from loguru import logger

        try:
            org_result = await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
            org = org_result.scalar_one_or_none()
            if not org:
                return

            # The model the settings screen reads, so an unsaved panel alerts
            # whom it shows (CLAUDE.md #19).
            cfg = EquipmentCheckAlertSettings.from_stored(
                (org.settings or {}).get("equipment_check_alerts")
            )
            if not cfg.notify_on_failure:
                return

            # Resolve names
            checker_name = "Unknown"
            checker_result = await self.db.execute(
                select(User).where(User.id == str(checked_by))
            )
            checker = checker_result.scalar_one_or_none()
            if checker:
                checker_name = checker.display_name or "Unknown"

            template_name = "Unknown Template"
            if template_id:
                tmpl_result = await self.db.execute(
                    select(EquipmentCheckTemplate.name).where(
                        EquipmentCheckTemplate.id == template_id
                    )
                )
                tmpl_row = tmpl_result.scalar_one_or_none()
                if tmpl_row:
                    template_name = tmpl_row

            # Resolve from whichever apparatus table the shift's id belongs to,
            # so a BasicApparatus department gets its unit number in the alert
            # instead of a blank. Also org-scopes a lookup that previously did
            # not (XC-1).
            apparatus_ref = await resolve_apparatus_ref(
                self.db, shift.apparatus_id, organization_id
            )
            apparatus_name = apparatus_ref.unit_label

            # Collect recipients
            recipient_ids: set[str] = set()

            # Shift officer
            if cfg.notify_shift_officer:
                if shift.shift_officer_id:
                    recipient_ids.add(str(shift.shift_officer_id))

            # Current members holding a configured position
            recipient_ids |= await current_holder_ids(
                self.db, organization_id, cfg.notify_roles
            )

            # Don't notify the person who did the check
            recipient_ids.discard(str(checked_by))
            if not recipient_ids:
                return

            from app.models.notification import NotificationLog

            shift_date_str = (
                shift.shift_date.isoformat() if shift.shift_date else "unknown date"
            )
            apparatus_label = f" on {apparatus_name}" if apparatus_name else ""
            has_critical = bool(critical_items)
            urgency = "CRITICAL: " if has_critical else ""
            message = (
                f'{urgency}Equipment check "{template_name}"'
                f"{apparatus_label} failed with "
                f"{failed_count} of {total_count} items. "
                f"Checked by {checker_name} "
                f"on {shift_date_str}."
            )
            if unfinished:
                message += " Some items were not checked."

            # Build per-item detail lines for the message. An out-of-service
            # item is labeled as such: it is aboard but unusable, which is a
            # different corrective action from a failed or missing one.
            item_lines: list[str] = []
            for ci in critical_items or []:
                line = f"[CRITICAL] {ci['name']}"
                if ci.get("out_of_service"):
                    line += " (out of service)"
                if "expected" in ci and "found" in ci:
                    line += f" — expected {ci['expected']}, found {ci['found']}"
                    if ci.get("unit"):
                        line += f" {ci['unit']}"
                if "critical_minimum" in ci:
                    line += f" (critical min: {ci['critical_minimum']})"
                item_lines.append(line)
            for wi in warning_items or []:
                line = wi["name"]
                if wi.get("out_of_service"):
                    line += " (out of service)"
                elif normalize_check_type(wi.get("check_type")) == PRESENCE:
                    # Missing from the truck, which is what the officer acts on.
                    line += " (absent)"
                if "expected" in wi and "found" in wi:
                    line += f" — expected {wi['expected']}, found {wi['found']}"
                    if wi.get("unit"):
                        line += f" {wi['unit']}"
                item_lines.append(line)
            if item_lines:
                message += "\n\nFailed items:\n" + "\n".join(
                    f"• {ln}" for ln in item_lines
                )

            # The rig's Findings tab is where a reader opens a repair or takes
            # the rig out of service; a check on no rig has only the log.
            action_url = "/inventory/checklists/log"
            # The tab offers both buttons only for an Apparatus-module rig, and
            # only from a shift's check: a BasicApparatus has no maintenance
            # records or status, and the tab's check log is built from shifts,
            # so a check run on demand is not there to open a repair from.
            offers_actions = apparatus_ref.full is not None and isinstance(shift, Shift)
            if shift.apparatus_id:
                action_url = (
                    f"/inventory/checklists/apparatus/{shift.apparatus_id}"
                    "?tab=findings"
                )
                if offers_actions:
                    message += (
                        "\n\nOpen a repair or take the rig out of service from "
                        "its Findings tab."
                    )

            notif_subject = (
                "CRITICAL: Equipment Check Failed"
                if has_critical
                else "Equipment Check Failed"
            )
            for rid in recipient_ids:
                notif = NotificationLog(
                    id=generate_uuid(),
                    organization_id=str(organization_id),
                    recipient_id=rid,
                    channel="in_app",
                    category="equipment_check",
                    subject=notif_subject,
                    message=message,
                    action_url=action_url,
                    delivered=True,
                )
                self.db.add(notif)
            await self.db.flush()

            # Optional email
            if cfg.send_email:
                try:
                    from html import escape as _esc

                    from app.services.email_policy import (
                        EmailKind,
                        department_required_kinds,
                        member_receives_email,
                    )
                    from app.services.email_service import EmailService, wrap_email_body
                    from app.services.email_theme import ACCENT_AMBER, ACCENT_RED

                    recip_result = await self.db.execute(
                        select(User.email, User.notification_preferences).where(
                            User.id.in_(list(recipient_ids)),
                            User.organization_id == str(organization_id),
                            User.email.isnot(None),
                        )
                    )
                    to_emails = [
                        email
                        for email, prefs in recip_result.all()
                        if email
                        and member_receives_email(
                            prefs,
                            EmailKind.INVENTORY_DUTIES,
                            department_required_kinds(org),
                        )
                    ]
                    cc_emails = list(cfg.cc_emails)
                    if to_emails:
                        email_svc = EmailService(organization=org)
                        subject = (
                            f"{urgency}Equipment Check Failed"
                            f" \u2014 {template_name}"
                            f"{apparatus_label}"
                        )

                        # Build HTML item table for email
                        item_rows_html = ""
                        for ci in critical_items or []:
                            qty_info = ""
                            if "expected" in ci and "found" in ci:
                                qty_info = (
                                    f"Expected: {ci['expected']}, "
                                    f"Found: {ci['found']}"
                                )
                                # Admin-typed free text: escaped for HTML.
                                if ci.get("unit"):
                                    qty_info += " " + _esc(str(ci["unit"]))
                                if "critical_minimum" in ci:
                                    qty_info += (
                                        f" (Critical min: " f"{ci['critical_minimum']})"
                                    )
                            ci_name = _esc(str(ci["name"])) + (
                                " (out of service)" if ci.get("out_of_service") else ""
                            )
                            item_rows_html += (
                                "<tr style='background:#fef2f2'>"
                                f"<td style='padding:4px 8px'>"
                                f"<strong>{ci_name}</strong>"
                                "</td>"
                                f"<td style='padding:4px 8px;"
                                f"color:#dc2626'>CRITICAL</td>"
                                f"<td style='padding:4px 8px'>"
                                f"{qty_info}</td></tr>"
                            )
                        for wi in warning_items or []:
                            qty_info = ""
                            if "expected" in wi and "found" in wi:
                                qty_info = (
                                    f"Expected: {wi['expected']}, "
                                    f"Found: {wi['found']}"
                                )
                                # Admin-typed free text: escaped for HTML.
                                if wi.get("unit"):
                                    qty_info += " " + _esc(str(wi["unit"]))
                            status_label = (
                                "Out of service"
                                if wi.get("out_of_service")
                                else "Failed"
                            )
                            item_rows_html += (
                                "<tr>"
                                f"<td style='padding:4px 8px'>"
                                f"{_esc(str(wi['name']))}</td>"
                                f"<td style='padding:4px 8px;"
                                f"color:#d97706'>{status_label}</td>"
                                f"<td style='padding:4px 8px'>"
                                f"{qty_info}</td></tr>"
                            )

                        items_table = ""
                        if item_rows_html:
                            items_table = (
                                "<table style='border-collapse:"
                                "collapse;width:100%;margin:12px 0'>"
                                "<tr style='background:#f3f4f6'>"
                                "<th style='padding:4px 8px;"
                                "text-align:left'>Item</th>"
                                "<th style='padding:4px 8px;"
                                "text-align:left'>Status</th>"
                                "<th style='padding:4px 8px;"
                                "text-align:left'>Details</th>"
                                f"</tr>{item_rows_html}</table>"
                            )

                        # Names are typed by whoever built the template or
                        # holds the account, so they are escaped here.
                        summary_line = (
                            f'Equipment check "{_esc(str(template_name))}"'
                            f"{_esc(str(apparatus_label))} failed with "
                            f"{failed_count} of {total_count} "
                            f"items. Checked by {_esc(str(checker_name))} "
                            f"on {_esc(str(shift_date_str))}."
                            f"{' Some items were not checked.' if unfinished else ''}"
                        )
                        next_step_html = (
                            "<p>Please log in to review "
                            "the failed items and take "
                            "corrective action.</p>"
                        )
                        if shift.apparatus_id:
                            findings_url = _esc(settings.FRONTEND_URL + action_url)
                            next_step_html = (
                                (
                                    "<p>Open a repair or take the rig out of "
                                    "service from its Findings tab.</p>"
                                    if offers_actions
                                    else "<p>Please log in to review the failed "
                                    "items and take corrective action.</p>"
                                )
                                + f'<p><a href="{findings_url}">'
                                "Open the Findings tab</a></p>"
                            )
                        html_body = wrap_email_body(
                            org,
                            "Equipment Check Failed",
                            f"<p>{summary_line}</p>"
                            f"{items_table}"
                            f"{next_step_html}",
                            header_color=(ACCENT_RED if has_critical else ACCENT_AMBER),
                            chip="Critical" if has_critical else "Check failed",
                            subtitle=f"{template_name}{apparatus_label}",
                        )
                        await email_svc.send_email(
                            to_emails=to_emails,
                            subject=subject,
                            html_body=html_body,
                            cc_emails=cc_emails or None,
                            db=self.db,
                            template_type=("equipment_check_failure"),
                        )
                except Exception as email_err:
                    logger.warning(
                        "Equipment check failure email " f"failed: {email_err}"
                    )

        except Exception as e:
            logger.warning("Equipment check failure notification " f"failed: {e}")

    # ============================================
    # Report Queries
    # ============================================

    async def _report_window(
        self,
        organization_id: str,
        date_from: Optional[date],
        date_to: Optional[date],
        default_days: int,
    ) -> Tuple[ZoneInfo, datetime, datetime]:
        """The UTC instants bounding a report's date range, and the org's zone.

        The dates a user picks — and the default "last N days" — are days on
        the department's calendar, so each bound is the department's midnight.
        Bounding at UTC midnight filed every evening check under the next day
        and dropped the last evening of the range.
        """
        from datetime import timedelta

        org_tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = today_in(org_tz)
        date_from = date_from or today - timedelta(days=default_days)
        date_to = date_to or today
        start = local_day_start_utc(date_from, org_tz)
        # Inclusive upper bound, matching the <= comparisons in the callers.
        end = local_day_start_utc(date_to + timedelta(days=1), org_tz) - timedelta(
            microseconds=1
        )
        return org_tz, start, end

    async def _check_unit_keys(
        self, organization_id: str, checks: Sequence[ShiftEquipmentCheck]
    ) -> Dict[str, Optional[str]]:
        """The apparatus each check was on, read through its shift (W46-11).

        ``shift_equipment_checks.apparatus_id`` holds only a full Apparatus id
        and is NULL for a department on basic apparatus, so a report keyed on
        it shows nothing by truck for that department. A shift-based check is
        attributed through ``shifts.apparatus_id`` — the polymorphic id the
        fleet board keys on — and the check's own column is the fallback for a
        standalone check. Read-time only: no stored row changes.
        """
        shift_ids = {str(c.shift_id) for c in checks if c.shift_id}
        shift_units: Dict[str, Optional[str]] = {}
        if shift_ids:
            result = await self.db.execute(
                select(Shift.id, Shift.apparatus_id).where(
                    Shift.organization_id == organization_id,
                    Shift.id.in_(list(shift_ids)),
                )
            )
            shift_units = {
                str(sid): (str(aid) if aid else None) for sid, aid in result.all()
            }
        keys: Dict[str, Optional[str]] = {}
        for c in checks:
            key = shift_units.get(str(c.shift_id)) if c.shift_id else None
            if key is None and c.apparatus_id:
                key = str(c.apparatus_id)
            keys[str(c.id)] = key
        return keys

    async def get_compliance_report(
        self,
        organization_id: str,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Aggregated compliance stats by apparatus + date range.

        ``checks_expected`` / ``checks_missed`` per apparatus and the report's
        ``overdue_count`` come from the fleet board's own rule — one expected
        check per shift per applicable checklist, dated by the shift — so the
        report and the board agree (EC-11). ``checks_expected_completed`` is
        counted over that same shift-dated set, so "n of m expected"
        reconciles. ``checks_completed`` and the pass/fail counts are the
        checks submitted in the range, dated by when they were filed.
        """
        org_tz, date_from_start, date_to_end = await self._report_window(
            organization_id, date_from, date_to, default_days=30
        )
        today = today_in(org_tz)
        range_from = date_from or today - timedelta(days=30)
        range_to = date_to or today

        # All checks in the date range
        checks_q = await self.db.execute(
            select(ShiftEquipmentCheck).where(
                ShiftEquipmentCheck.organization_id == organization_id,
                ShiftEquipmentCheck.checked_at >= date_from_start,
                ShiftEquipmentCheck.checked_at <= date_to_end,
            )
        )
        checks = checks_q.scalars().all()

        # All org apparatus drive the per-apparatus deficiency stats below;
        # this set already covers every apparatus referenced by the checks.
        all_app_q = await self.db.execute(
            select(Apparatus)
            .options(selectinload(Apparatus.apparatus_type))
            .where(
                Apparatus.organization_id == organization_id,
            )
        )
        all_apparatus = all_app_q.scalars().all()

        # An apparatus no checklist reaches has nothing to be missing, and
        # without this its zero checks read the same as a truck nobody
        # checked. Same resolution the readiness board uses.
        from app.services.equipment_readiness_service import (
            EquipmentReadinessService,
        )

        readiness = EquipmentReadinessService(self.db)
        with_checklists = await readiness.apparatus_with_checklists(
            organization_id, all_apparatus
        )

        def _row(aid: str, name: str, has_checklist: bool) -> Dict[str, Any]:
            return {
                "apparatus_id": aid,
                "apparatus_name": name,
                "last_check_date": None,
                "last_checked_by": None,
                "last_status": None,
                "checks_completed": 0,
                "checks_expected": 0,
                "checks_expected_completed": 0,
                "checks_missed": 0,
                "pass_count": 0,
                "fail_count": 0,
                "has_deficiency": False,
                "deficiency_since": None,
                "has_checklist": has_checklist,
            }

        # Per-apparatus stats
        app_stats: Dict[str, Dict[str, Any]] = {}
        # A retired rig is listed only for a range it was still working in.
        archived = {str(a.id) for a in all_apparatus if a.is_archived}
        for a in all_apparatus:
            aid = str(a.id)
            app_stats[aid] = _row(aid, a.unit_number, aid in with_checklists)
            app_stats[aid]["has_deficiency"] = bool(a.has_deficiency)
            app_stats[aid]["deficiency_since"] = a.deficiency_since
        if not all_apparatus:
            # A department on onboarding's basic apparatus list (W46-11): the
            # same fallback the fleet board and the shift form use.
            basic_fleet = await readiness._load_fleet(organization_id)
            configured = await readiness._configured_units(organization_id, basic_fleet)
            for key, unit in basic_fleet.items():
                app_stats[key] = _row(key, unit.label, key in configured)

        expected = await readiness.expected_checks_between(
            organization_id, range_from, range_to, today=today
        )
        overdue_count = 0
        for key, counts in expected.items():
            overdue_count += counts["missed"]
            if key in app_stats:
                app_stats[key]["checks_expected"] = counts["expected"]
                app_stats[key]["checks_expected_completed"] = counts["completed"]
                app_stats[key]["checks_missed"] = counts["missed"]

        unit_keys = await self._check_unit_keys(organization_id, checks)
        total_items_sum = 0
        user_ids: set[str] = set()
        for c in checks:
            check_aid = unit_keys.get(str(c.id))
            if check_aid and check_aid in app_stats:
                stats = app_stats[check_aid]
                stats["checks_completed"] += 1
                if c.overall_status == "pass":
                    stats["pass_count"] += 1
                elif c.overall_status == "fail":
                    stats["fail_count"] += 1
                if stats["last_check_date"] is None or (
                    c.checked_at and c.checked_at > stats["last_check_date"]
                ):
                    stats["last_check_date"] = c.checked_at
                    stats["last_checked_by"] = c.checked_by
                    stats["last_status"] = c.overall_status
            total_items_sum += c.total_items or 0
            if c.checked_by:
                user_ids.add(str(c.checked_by))

        # Resolve user names for last_checked_by
        user_name_map = await self._get_user_name_map(list(user_ids), legal=True)
        for stats in app_stats.values():
            uid = stats.get("last_checked_by")
            if uid and uid in user_name_map:
                stats["last_checked_by"] = user_name_map[uid]

        # Per-member stats
        member_stats: Dict[str, Dict[str, Any]] = {}
        for c in checks:
            uid = str(c.checked_by) if c.checked_by else None
            if not uid:
                continue
            if uid not in member_stats:
                member_stats[uid] = {
                    "user_id": uid,
                    "user_name": user_name_map.get(uid, "Unknown"),
                    "checks_completed": 0,
                    "pass_count": 0,
                    "fail_count": 0,
                }
            member_stats[uid]["checks_completed"] += 1
            if c.overall_status == "pass":
                member_stats[uid]["pass_count"] += 1
            elif c.overall_status == "fail":
                member_stats[uid]["fail_count"] += 1

        total_checks = len(checks)
        # An unfinished check is neither a pass nor a failure (EC2-12), so the
        # rate is taken over the finished ones. None when there are none: a
        # range with nothing to judge has no rate, not a rate of zero.
        pass_count = sum(1 for c in checks if c.overall_status == "pass")
        finished = sum(1 for c in checks if c.overall_status in ("pass", "fail"))
        pass_rate = round(pass_count / finished * 100, 1) if finished > 0 else None
        avg_items = (
            round(total_items_sum / total_checks, 1) if total_checks > 0 else 0.0
        )

        return {
            "total_checks": total_checks,
            "pass_rate": pass_rate,
            "overdue_count": overdue_count,
            "avg_items_per_check": avg_items,
            "apparatus": [
                stats
                for key, stats in app_stats.items()
                if key not in archived
                or stats["checks_completed"]
                or stats["checks_expected"]
            ],
            "members": list(member_stats.values()),
        }

    async def get_failure_log(
        self,
        organization_id: str,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        apparatus_id: Optional[str] = None,
        item_name: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
        legal_names: bool = False,
    ) -> Dict[str, Any]:
        """Paginated failure log with filters.

        ``legal_names=True`` names checkers by legal name, for the CSV/PDF
        export; the on-screen log uses the name each member goes by.
        """
        _, date_from_start, date_to_end = await self._report_window(
            organization_id, date_from, date_to, default_days=30
        )

        base_q = (
            select(ShiftEquipmentCheckItem)
            .join(
                ShiftEquipmentCheck,
                ShiftEquipmentCheck.id == ShiftEquipmentCheckItem.check_id,
            )
            .where(
                ShiftEquipmentCheck.organization_id == organization_id,
                ShiftEquipmentCheckItem.status.in_(["fail", "out_of_service"]),
                ShiftEquipmentCheck.checked_at >= date_from_start,
                ShiftEquipmentCheck.checked_at <= date_to_end,
            )
        )
        if apparatus_id:
            # Through the shift, as the compliance report reads it (W46-11):
            # a basic-apparatus check carries no apparatus of its own.
            base_q = base_q.outerjoin(
                Shift,
                and_(
                    Shift.id == ShiftEquipmentCheck.shift_id,
                    Shift.organization_id == organization_id,
                ),
            ).where(
                func.coalesce(Shift.apparatus_id, ShiftEquipmentCheck.apparatus_id)
                == apparatus_id
            )
        if item_name:
            # Escape LIKE wildcards so a literal % or _ in the filter doesn't
            # act as a wildcard (declare the escape char so it's honored).
            base_q = base_q.where(
                ShiftEquipmentCheckItem.item_name.ilike(
                    like_pattern(item_name), escape=LIKE_ESCAPE_CHAR
                )
            )

        # Count rows of the subquery itself. Naming a table column here, as in
        # count(ShiftEquipmentCheckItem.id), adds that table to the FROM list
        # beside the subquery and cross-joins every item row on the server —
        # every organization's — against the matching failures.
        from sqlalchemy import func as sa_func

        count_q = select(sa_func.count()).select_from(base_q.subquery())
        total_result = await self.db.execute(count_q)
        total = total_result.scalar() or 0

        # Fetch page, selecting the parent check alongside each item so the
        # check rows touched by the join are reused instead of re-queried.
        items_q = (
            base_q.add_columns(ShiftEquipmentCheck)
            .order_by(ShiftEquipmentCheck.checked_at.desc())
            .limit(limit)
            .offset(offset)
        )
        items_result = await self.db.execute(items_q)
        rows = items_result.all()
        failed_items = [row[0] for row in rows]

        checks_map: Dict[str, ShiftEquipmentCheck] = {}
        for _item, loaded_check in rows:
            checks_map[str(loaded_check.id)] = loaded_check

        user_ids_set: set[str] = set()
        for c in checks_map.values():
            if c.checked_by:
                user_ids_set.add(str(c.checked_by))

        user_map = await self._get_user_name_map(list(user_ids_set), legal=legal_names)
        unit_keys = await self._check_unit_keys(
            organization_id, list(checks_map.values())
        )
        # Either inventory: a basic-apparatus unit is named from its own table.
        app_name_map = await resolve_apparatus_labels(
            self.db,
            {key for key in unit_keys.values() if key},
            organization_id,
        )

        records = []
        for fi in failed_items:
            check = checks_map.get(str(fi.check_id))
            unit_key = unit_keys.get(str(check.id)) if check else None
            records.append(
                {
                    "id": str(fi.id),
                    "check_id": str(fi.check_id),
                    "checked_at": (check.checked_at if check else None),
                    "apparatus_id": unit_key,
                    "apparatus_name": (
                        app_name_map.get(unit_key, "") if unit_key else None
                    ),
                    "compartment_name": fi.compartment_name,
                    "item_name": fi.item_name,
                    "check_type": fi.check_type,
                    "status": fi.status,
                    "notes": fi.notes,
                    "quantity_found": fi.quantity_found,
                    # Par as filed; a result from before par was snapshotted
                    # has only the single target it was judged by.
                    "target_quantity": (
                        fi.expected_quantity
                        if fi.expected_quantity is not None
                        else fi.required_quantity
                    ),
                    "count_unit": fi.count_unit,
                    "checked_by_name": (
                        user_map.get(str(check.checked_by), "Unknown")
                        if check and check.checked_by
                        else None
                    ),
                }
            )

        return {"items": records, "total": total}

    async def get_item_trends(
        self,
        organization_id: str,
        template_item_id: str,
        date_from: Optional[date] = None,
        date_to: Optional[date] = None,
        interval: str = "weekly",
        legal_names: bool = False,
    ) -> Dict[str, Any]:
        """Per-item pass/fail trend over time.

        ``legal_names=True`` names checkers by legal name, for the CSV export;
        the on-screen trend uses the name each member goes by.
        """
        org_tz, date_from_start, date_to_end = await self._report_window(
            organization_id, date_from, date_to, default_days=90
        )

        # Get all check items for this template item, selecting the parent
        # check alongside each so we don't re-query the joined checks.
        q = await self.db.execute(
            select(ShiftEquipmentCheckItem, ShiftEquipmentCheck)
            .join(
                ShiftEquipmentCheck,
                ShiftEquipmentCheck.id == ShiftEquipmentCheckItem.check_id,
            )
            .where(
                ShiftEquipmentCheck.organization_id == organization_id,
                ShiftEquipmentCheckItem.template_item_id == template_item_id,
                ShiftEquipmentCheck.checked_at >= date_from_start,
                ShiftEquipmentCheck.checked_at <= date_to_end,
            )
            .order_by(ShiftEquipmentCheck.checked_at.asc())
        )
        rows = q.all()
        items = [row[0] for row in rows]
        checks_map: Dict[str, ShiftEquipmentCheck] = {}
        for _item, loaded_check in rows:
            checks_map[str(loaded_check.id)] = loaded_check

        # Resolve each check's shift date in one query (avoids a per-item
        # Shift lookup when building the history records below).
        shift_ids = {str(c.shift_id) for c in checks_map.values() if c.shift_id}
        shift_date_map: Dict[str, date] = {}
        if shift_ids:
            sdq = await self.db.execute(
                select(Shift.id, Shift.shift_date).where(Shift.id.in_(list(shift_ids)))
            )
            for sid, sdate in sdq.all():
                shift_date_map[str(sid)] = sdate

        user_ids_set: set[str] = set()
        for c in checks_map.values():
            if c.checked_by:
                user_ids_set.add(str(c.checked_by))
        user_map = await self._get_user_name_map(list(user_ids_set), legal=legal_names)

        # Build trend buckets
        from collections import defaultdict

        if interval == "daily":
            fmt = "%Y-%m-%d"
        elif interval == "monthly":
            fmt = "%Y-%m"
        else:
            fmt = "%Y-W%W"

        buckets: Dict[str, Dict[str, int]] = defaultdict(
            lambda: {
                "pass_count": 0,
                "fail_count": 0,
                "not_applicable_count": 0,
                "not_checked_count": 0,
            }
        )

        for item in items:
            check = checks_map.get(str(item.check_id))
            if not check or not check.checked_at:
                continue
            checked_at = check.checked_at
            if checked_at.tzinfo is None:
                checked_at = checked_at.replace(tzinfo=timezone.utc)
            # Bucket by the department's calendar, the same one the range
            # bounds use, so an evening check counts toward its own day.
            period_key = checked_at.astimezone(org_tz).strftime(fmt)
            bucket = self._trend_bucket_for_status(item.status)
            if bucket:
                buckets[period_key][bucket] += 1

        trends = [
            {
                "period": k,
                "pass_count": v["pass_count"],
                "fail_count": v["fail_count"],
                "not_applicable_count": v["not_applicable_count"],
                "not_checked_count": v["not_checked_count"],
            }
            for k, v in sorted(buckets.items())
        ]

        # Build history records
        history = []
        for item in items:
            check = checks_map.get(str(item.check_id))
            shift_date_val = None
            if check and check.shift_id:
                shift_date_val = shift_date_map.get(str(check.shift_id))
            history.append(
                {
                    "check_id": str(item.check_id),
                    "shift_id": (
                        str(check.shift_id) if check and check.shift_id else None
                    ),
                    "shift_date": shift_date_val,
                    "status": item.status,
                    "check_type": item.check_type,
                    "quantity_found": item.quantity_found,
                    "level_reading": item.level_reading,
                    "serial_number": item.serial_number,
                    "lot_number": item.lot_number,
                    "is_expired": item.is_expired,
                    "notes": item.notes,
                    "checked_by_name": (
                        user_map.get(
                            str(check.checked_by),
                            "Unknown",
                        )
                        if check and check.checked_by
                        else None
                    ),
                    "checked_at": (check.checked_at if check else None),
                }
            )

        item_name = "Unknown"
        if items:
            item_name = items[0].item_name or "Unknown"

        return {
            "item_name": item_name,
            "trends": trends,
            "history": history,
        }

    # ============================================
    # Template Change Log
    # ============================================

    async def log_template_change(
        self,
        organization_id: str,
        template_id: str,
        user_id: str,
        user_name: str,
        action: str,
        entity_type: str,
        entity_id: Optional[str] = None,
        entity_name: Optional[str] = None,
        changes: Optional[Dict[str, Any]] = None,
    ) -> TemplateChangeLog:
        """Record a granular change to a template, compartment, or item."""
        entry = TemplateChangeLog(
            id=generate_uuid(),
            organization_id=organization_id,
            template_id=template_id,
            user_id=user_id,
            user_name=user_name,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            entity_name=entity_name,
            changes=changes,
        )
        self.db.add(entry)
        await self.db.flush()
        return entry

    async def get_template_changelog(
        self,
        template_id: str,
        organization_id: str,
        limit: int = 50,
        offset: int = 0,
    ) -> Dict[str, Any]:
        """Get paginated changelog entries for a template."""
        base_filter = [
            TemplateChangeLog.template_id == template_id,
            TemplateChangeLog.organization_id == organization_id,
        ]

        count_result = await self.db.execute(
            select(func.count(TemplateChangeLog.id)).where(*base_filter)
        )
        total = count_result.scalar() or 0

        result = await self.db.execute(
            select(TemplateChangeLog)
            .where(*base_filter)
            .order_by(TemplateChangeLog.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        items = list(result.scalars().all())

        return {"items": items, "total": total}

    @staticmethod
    def generate_csv_sample() -> str:
        """Return a sample CSV string for template import."""
        lines = [
            "Compartment,Item Name,Check Type,Expected Quantity,"
            "Critical Minimum,Min Level,Level Unit",
            "Cab & Exterior,Lights & emergency warning system,function,,,,",
            "Cab & Exterior,Tire condition & pressure,function,,,,",
            "Engine Compartment,Oil level,level,,,5,quarts",
            "Medical Supplies,Tourniquets,count,4,2,,",
            "Medical Supplies,Gauze / bandages,count,10,6,,",
            "Medical Supplies,Nasal cannulas,count,8,4,,",
        ]
        return "\n".join(lines)
