"""
Scheduling Module Configuration Service

Get/update/reset of per-organization department-wide shift settings
(position names, apparatus-type crew defaults, equipment-check rules).
Mirrors TrainingModuleConfigService: one row per organization, all lookups
keyed by the caller's organization_id.
"""

import copy
from typing import Any, Dict, Iterable, List, Optional, Tuple

from pydantic.alias_generators import to_camel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import list_within_detail_limit
from app.models.scheduling_module_config import SchedulingModuleConfig
from app.models.user import Organization
from app.schemas.scheduling_module_config import ShiftSettingsSchema
from app.services.qualification_service import (
    QUALIFICATIONS,
    TRAINER_QUALIFICATIONS,
    department_codes_listed,
    department_qualification_labels,
    is_built_in_seat,
    is_department_code,
    known_qualification_codes,
)
from app.utils.positions import (
    canonical_position,
    custom_seat_labels,
    training_seat_base,
)

# Built-in defaults, kept in lockstep with the frontend's DEFAULT_SETTINGS in
# frontend/src/modules/scheduling/types/shiftSettings.ts. Top-level keys are
# the schema (snake_case) field names; nested keys are camelCase because that
# is the wire shape stored verbatim in the JSON columns.
DEFAULT_APPARATUS_TYPE_DEFAULTS: Dict[str, Any] = {
    "engine": {
        "positions": ["officer", "driver", "firefighter", "firefighter"],
        "minStaffing": 4,
    },
    "ladder": {
        "positions": ["officer", "driver", "firefighter", "firefighter"],
        "minStaffing": 4,
    },
    "ambulance": {"positions": ["driver", "ems", "ems"], "minStaffing": 2},
    "rescue": {
        "positions": ["officer", "driver", "firefighter", "firefighter"],
        "minStaffing": 4,
    },
    "tanker": {"positions": ["driver", "firefighter"], "minStaffing": 2},
    "brush": {"positions": ["driver", "firefighter"], "minStaffing": 2},
    "tower": {
        "positions": ["officer", "driver", "firefighter", "firefighter"],
        "minStaffing": 4,
    },
    "hazmat": {
        "positions": ["officer", "driver", "firefighter", "firefighter"],
        "minStaffing": 4,
    },
    "boat": {"positions": ["officer", "driver"], "minStaffing": 2},
    "chief": {"positions": ["officer"], "minStaffing": 1},
    "utility": {"positions": ["driver"], "minStaffing": 1},
}

DEFAULT_RESOURCE_TYPE_DEFAULTS: Dict[str, Any] = {
    "first_aid_station": {
        "positions": ["ems", "ems"],
        "label": "First Aid Station",
    },
    "bicycle_team": {"positions": ["ems", "ems"], "label": "Bicycle Team"},
    "command_post": {
        "positions": ["officer", "captain"],
        "label": "Command Post",
    },
    "rehab_station": {
        "positions": ["ems", "firefighter"],
        "label": "Rehab Station",
    },
}

DEFAULT_SHIFT_SETTINGS: Dict[str, Any] = {
    "default_duration_hours": 12,
    "default_min_staffing": 4,
    "require_assignment_confirmation": True,
    "overtime_threshold_hours_per_week": 48,
    "enabled_positions": [
        "officer",
        "driver",
        "firefighter",
        "ems",
        "captain",
        "lieutenant",
    ],
    "custom_positions": [],
    "apparatus_type_defaults": DEFAULT_APPARATUS_TYPE_DEFAULTS,
    "resource_type_defaults": DEFAULT_RESOURCE_TYPE_DEFAULTS,
    # The two trainer rules every department had before the setting existed.
    "trainer_qualifications": dict(TRAINER_QUALIFICATIONS),
    # No seat needs medical clearance until the department says so.
    "medical_clearance_positions": [],
    "medical_clearance_enforcement": "off",
}

# Columns that carry one settings field each; used to fold row values over the
# defaults and to write a full payload back.
#
# Derived from the full (fire) shape on purpose: every agency stores the same
# eight fields, only their *values* differ, so narrowing the defaults must never
# narrow this.
_SETTINGS_COLUMNS = tuple(DEFAULT_SHIFT_SETTINGS.keys())

# Apparatus an EMS-only service does not run, and never will.
#
# Withheld rather than replaced: what remains — ambulance, rescue, boat, chief,
# utility — is what the list already offered, so nothing here invents a rig or a
# staffing number for a discipline this file cannot speak for. A third-service
# EMS agency that does run a rescue keeps it.
#
# Only the *selection* changes. The crew slots inside each entry are
# ``ShiftPosition`` values — a seat on a rig, a different namespace from rank
# codes and position slugs — and are persisted verbatim into three untyped JSON
# columns and cross-referenced by every organization's
# ``operational_ranks.eligible_positions``. Renaming or filtering a seat would
# orphan those rows the way the ``EMT``/``ems`` divergence did (see
# ``app/utils/positions.py``), and it would buy nothing: an EMT is already
# eligible for a ``firefighter`` seat.
_FIRE_ONLY_APPARATUS_TYPES = frozenset(
    {"engine", "ladder", "tanker", "brush", "tower", "hazmat"}
)


def apparatus_type_defaults_for(organization_type: Optional[str]) -> Dict[str, Any]:
    """The apparatus staffing templates an agency of this type should see.

    Unknown or missing types get the full set, matching the fallback the rank
    and position seeds use: a department shown one rig too many can ignore it,
    while one shown too few has no indication anything is absent.
    """
    if organization_type != "ems_only":
        return DEFAULT_APPARATUS_TYPE_DEFAULTS
    return {
        code: entry
        for code, entry in DEFAULT_APPARATUS_TYPE_DEFAULTS.items()
        if code not in _FIRE_ONLY_APPARATUS_TYPES
    }


async def apparatus_type_defaults_for_org(
    db: AsyncSession, organization_id: str
) -> Dict[str, Any]:
    """The apparatus staffing templates this organization should be offered.

    The agency type is read here rather than passed in because both call sites
    hold a ``current_user``, not the organization row — the same shape as
    ``OperationalRankService._seed_set``. Shared with the unified vehicle
    picker's fallback in ``api/v1/endpoints/scheduling.py`` so the two cannot
    answer differently.
    """
    result = await db.execute(
        select(Organization.organization_type).where(Organization.id == organization_id)
    )
    org_type = result.scalar_one_or_none()
    # The column is an Enum; unwrap to the stored string value.
    return apparatus_type_defaults_for(getattr(org_type, "value", org_type))


def _settled_custom_positions(
    custom_positions: Any, department_codes: Iterable[str] = ()
) -> List[Dict[str, Any]]:
    """The stored Position Names entries, each in the shape the schema reads.

    A fresh list of fresh dicts, never the row's own JSON (Pitfall #12), with
    each entry's ``qualifications`` settled by ``known_qualification_codes``:
    an entry saved before the field existed gains ``[]``, and a code that has
    left the vocabulary is dropped instead of failing the settings screen's
    GET on response validation. ``department_codes`` are the department's own
    qualifications, kept alongside the built-in ones.
    """
    department = set(department_codes)
    settled: List[Dict[str, Any]] = []
    for entry in custom_positions if isinstance(custom_positions, list) else []:
        if not isinstance(entry, dict):
            continue
        copied = copy.deepcopy(entry)
        copied["qualifications"] = known_qualification_codes(
            entry.get("qualifications"), department
        )
        settled.append(copied)
    return settled


async def _settle_for_department(
    db: AsyncSession, organization_id: Any, custom_positions: Any
) -> List[Dict[str, Any]]:
    """``_settled_custom_positions`` against this department's definitions.

    Costs a query only when an entry lists a department-shaped code, so a
    department that has defined no qualification of its own reads its seats
    exactly as before.
    """
    defined = await department_qualification_labels(
        db, organization_id, department_codes_listed(custom_positions)
    )
    return _settled_custom_positions(custom_positions, defined)


def _settled_trainer_cards(
    stored: Any, custom_positions: Any, department_codes: Iterable[str] = ()
) -> Dict[str, str]:
    """Seat -> trainer card, for seats and cards that still exist.

    A fresh dict (Pitfall #12). An entry is dropped when its seat is neither
    built in nor one of the department's own, or when its card has left the
    vocabulary: a seat renamed or removed in Position Names must not go on
    asking for a trainer under a name nothing carries. Never saved reads as
    the two rules that used to be fixed in code.
    """
    if stored is None:
        stored = TRAINER_QUALIFICATIONS
    if not isinstance(stored, dict):
        return {}
    own = {
        str(entry.get("value") or "").strip().casefold()
        for entry in (custom_positions if isinstance(custom_positions, list) else [])
        if isinstance(entry, dict)
    }
    department = set(department_codes)
    settled: Dict[str, str] = {}
    for seat, code in stored.items():
        if not isinstance(seat, str) or not isinstance(code, str):
            continue
        name = canonical_position(seat)
        if not name or training_seat_base(name) is not None:
            continue
        if not is_built_in_seat(name) and name.casefold() not in own:
            continue
        if code in QUALIFICATIONS or code in department:
            settled[name] = code
    return settled


def _settled_clearance_seats(seats: Any, custom_positions: Any) -> List[str]:
    """The seats needing medical clearance that still exist, in order.

    A fresh list (Pitfall #12). As with trainer cards, a seat renamed or
    removed in Position Names is dropped rather than stored under a name no
    shift carries, where it would come back if the name were ever reused.
    """
    if not isinstance(seats, list):
        return []
    own = {
        str(entry.get("value") or "").strip().casefold()
        for entry in (custom_positions if isinstance(custom_positions, list) else [])
        if isinstance(entry, dict)
    }
    settled: List[str] = []
    for seat in seats:
        name = canonical_position(seat) if isinstance(seat, str) else ""
        if not name or training_seat_base(name) is not None:
            continue
        if not is_built_in_seat(name) and name.casefold() not in own:
            continue
        if name.casefold() not in {kept.casefold() for kept in settled}:
            settled.append(name)
    return settled


async def _settle_trainer_cards(
    db: AsyncSession, organization_id: Any, stored: Any, custom_positions: Any
) -> Dict[str, str]:
    """``_settled_trainer_cards`` against this department's definitions."""
    cards = TRAINER_QUALIFICATIONS if stored is None else stored
    listed = [
        code
        for code in (cards.values() if isinstance(cards, dict) else [])
        if is_department_code(code)
    ]
    defined = await department_qualification_labels(db, organization_id, listed)
    return _settled_trainer_cards(stored, custom_positions, defined)


async def load_trainer_cards(db: AsyncSession, organization_id: Any) -> Dict[str, str]:
    """Seat (casefolded) -> the qualification that makes a member its trainer.

    The one read behind who may take the real seat on a training shift and
    whether the roster says a trainer is needed. A seat that is absent has no
    trainer rule.
    """
    row = (
        await db.execute(
            select(
                SchedulingModuleConfig.trainer_qualifications,
                SchedulingModuleConfig.custom_positions,
            ).where(SchedulingModuleConfig.organization_id == str(organization_id))
        )
    ).first()
    stored, custom_positions = row if row is not None else (None, None)
    cards = await _settle_trainer_cards(db, organization_id, stored, custom_positions)
    return {seat.casefold(): code for seat, code in cards.items()}


#: How strictly a seat's medical clearance is enforced.
MEDICAL_CLEARANCE_ENFORCEMENTS = ("off", "warn", "block")


async def load_medical_clearance_rule(
    db: AsyncSession, organization_id: Any
) -> Tuple[str, frozenset[str]]:
    """(enforcement, seats casefolded) for the department's medical clearance.

    Read defensively (pitfall #19): the columns are plain JSON and string, and
    a value nothing wrote through the schema reads as the built-in default —
    enforcement off, no seat — never as an exception inside an assignment.
    """
    row = (
        await db.execute(
            select(
                SchedulingModuleConfig.medical_clearance_enforcement,
                SchedulingModuleConfig.medical_clearance_positions,
            ).where(SchedulingModuleConfig.organization_id == str(organization_id))
        )
    ).first()
    enforcement, seats = row if row is not None else (None, None)
    if enforcement not in MEDICAL_CLEARANCE_ENFORCEMENTS:
        enforcement = "off"
    if not isinstance(seats, list):
        seats = []
    return enforcement, frozenset(
        seat.strip().casefold() for seat in seats if isinstance(seat, str)
    )


async def load_custom_positions(
    db: AsyncSession, organization_id: Any
) -> List[Dict[str, Any]]:
    """The department's own seats (Position Names in the settings), settled.

    The one read behind both the label a notification prints for a custom
    seat and the certifications that confer one. Filtered to the department,
    so another department's seat never enters either answer.
    """
    stored = (
        await db.execute(
            select(SchedulingModuleConfig.custom_positions).where(
                SchedulingModuleConfig.organization_id == str(organization_id)
            )
        )
    ).scalar_one_or_none()
    return await _settle_for_department(db, organization_id, stored)


async def department_seat_labels(
    db: AsyncSession, organization_id: Any
) -> Dict[str, str]:
    """``custom_seat_labels`` for this department, for ``position_label``.

    Every server-rendered seat name — notification bodies, reminder emails,
    printed rosters — passes this to ``position_label`` so a custom seat reads
    as the department named it rather than as its stored value.
    """
    return custom_seat_labels(await load_custom_positions(db, organization_id))


class SchedulingModuleConfigService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _get_row(
        self, organization_id: str, for_update: bool = False
    ) -> Optional[SchedulingModuleConfig]:
        query = select(SchedulingModuleConfig).where(
            SchedulingModuleConfig.organization_id == str(organization_id)
        )
        if for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        scheduling_module_config: Optional[SchedulingModuleConfig] = (
            result.scalars().first()
        )
        return scheduling_module_config

    async def get_settings(
        self, organization_id: str
    ) -> Tuple[Dict[str, Any], Optional[SchedulingModuleConfig]]:
        """Return (effective settings, row-or-None) for the organization.

        The effective settings are the built-in defaults with every non-NULL
        stored column folded over them, so callers always get a complete
        object. Row is None when the org has never saved settings.

        Note what that means for the agency-aware apparatus defaults below:
        nothing ever seeds this table, so an organization that has never opened
        the settings panel is reading the built-ins live on every request. A
        change to them reaches every such organization at once — unlike the
        rank and position seeds, which only ever fire into an empty table. An
        organization that *has* saved keeps what it saved, because its stored
        column wins.
        """
        row = await self._get_row(organization_id)
        # deepcopy so callers can never mutate the module-level defaults —
        # the same aliasing trap as CLAUDE.md Pitfall #12, one level earlier.
        settings = copy.deepcopy(DEFAULT_SHIFT_SETTINGS)
        settings["apparatus_type_defaults"] = copy.deepcopy(
            await apparatus_type_defaults_for_org(self.db, organization_id)
        )
        if row is not None:
            for column in _SETTINGS_COLUMNS:
                value = getattr(row, column)
                if value is not None:
                    settings[column] = value
            settings["custom_positions"] = await _settle_for_department(
                self.db, organization_id, settings["custom_positions"]
            )
            settings["trainer_qualifications"] = await _settle_trainer_cards(
                self.db,
                organization_id,
                row.trainer_qualifications,
                settings["custom_positions"],
            )
        return settings, row

    async def update_settings(
        self,
        organization_id: str,
        payload: ShiftSettingsSchema,
        updated_by: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Replace the organization's settings with the full payload.

        The panel owns every field and sends them all on each save, so this
        is a wholesale write — no merge, no exclude_unset ambiguity.
        """
        # A seat may list one of the department's own qualifications. The
        # schema let any department-shaped code through, because whose it is
        # needs the database: here it is refused unless this department
        # defined it (Pitfall #19). The read locks those definitions until
        # the commit below, so none can be deleted under this save.
        listed = {
            code
            for position in payload.custom_positions
            for code in position.qualifications
            if is_department_code(code)
        }
        # A seat's trainer card may be one of them too, held to the same rule.
        listed.update(
            code
            for code in payload.trainer_qualifications.values()
            if is_department_code(code)
        )
        defined: Dict[str, str] = {}
        if listed:
            defined = await department_qualification_labels(
                self.db, organization_id, listed, lock=True
            )
            unknown = sorted(listed - set(defined))
            if unknown:
                raise ValueError(
                    list_within_detail_limit(
                        "Unknown qualification: ",
                        unknown,
                        ". A seat can list, and take as its trainer card, "
                        "the built-in qualifications and the ones this "
                        "department has defined.",
                    )
                )

        row = await self._get_row(organization_id)
        if row is None:
            row = await self._create_row(organization_id)

        # by_alias keeps nested keys camelCase in the JSON columns (the wire
        # shape the frontend reads back verbatim); scalar columns take the
        # plain value either way. model_dump builds fresh dicts, so each JSON
        # column is assigned a brand-new object — never a mutated shared
        # reference (Pitfall #12).
        data = payload.model_dump()
        data_camel = payload.model_dump(by_alias=True)
        # Only for seats this save leaves in place: an entry for a seat the
        # same save removes or renames is dropped, not stored to come back.
        data_camel[to_camel("trainer_qualifications")] = _settled_trainer_cards(
            payload.trainer_qualifications, data["custom_positions"], defined
        )
        data_camel[to_camel("medical_clearance_positions")] = _settled_clearance_seats(
            payload.medical_clearance_positions, data["custom_positions"]
        )
        for column in _SETTINGS_COLUMNS:
            if isinstance(DEFAULT_SHIFT_SETTINGS[column], (dict, list)):
                setattr(row, column, data_camel[to_camel(column)])
            else:
                setattr(row, column, data[column])

        if updated_by:
            row.updated_by = str(updated_by)

        await self.db.commit()
        await self.db.refresh(row)
        settings, _ = await self.get_settings(organization_id)
        return settings

    async def _create_row(self, organization_id: str) -> SchedulingModuleConfig:
        """Insert the organization's row, or adopt one a concurrent save inserted.

        The first save for an organization is a get-or-create, and the unique
        index on ``organization_id`` is what decides between two saves that
        both found no row — the settings screen issues two on its first load
        when it migrates a browser's local copy. The savepoint keeps the
        loser's session usable, and the loser then writes over the winner's
        row, which is what a wholesale replace means for two saves anyway.

        The re-read must lock: under InnoDB's REPEATABLE READ a plain SELECT
        answers from the snapshot taken at this transaction's first read,
        which is the one that found no row. A locking read sees the committed
        row and holds it for the write that follows.
        """
        row = SchedulingModuleConfig(organization_id=str(organization_id))
        try:
            async with self.db.begin_nested():
                self.db.add(row)
                await self.db.flush()
        except IntegrityError:
            existing = await self._get_row(organization_id, for_update=True)
            if existing is None:
                raise
            return existing
        return row

    async def reset_settings(self, organization_id: str) -> None:
        """Delete the organization's stored settings (back to defaults)."""
        row = await self._get_row(organization_id)
        if row is not None:
            await self.db.delete(row)
            await self.db.commit()
