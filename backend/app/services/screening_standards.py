"""Standards a department can adopt screening requirements from.

Owner decision, 2026-12-14: NFPA 1582 ships as the base library and each
department chooses which of its components to use. A department with a state
standard, which may be more extensive, adds those requirements itself and
labels them with ``standard_reference``; nothing here pretends to know any
state's rules.

The component list is a summary of what NFPA 1582's annual medical evaluation
covers, written from general knowledge of the standard rather than its text,
which is why every adopted requirement is labelled for the department to check
against the edition it follows. Each component becomes an ordinary
requirement: once adopted, the department may rename it, change its interval,
grace period or positions, mark it required for duty, or deactivate it.

Adopting is idempotent per component: ``standard_component_key`` is unique per
organization, so a component already adopted is skipped, and two officers
adopting at once collide on the key rather than creating it twice.
"""

from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid, list_within_detail_limit
from app.models.medical_screening import ScreeningRequirement, ScreeningType


@dataclass(frozen=True)
class StandardComponent:
    key: str
    name: str
    screening_type: ScreeningType
    description: str
    frequency_months: Optional[int] = 12


@dataclass(frozen=True)
class ScreeningStandard:
    key: str
    name: str
    reference: str
    note: str
    components: Tuple[StandardComponent, ...]


_ANNUAL = "Part of the NFPA 1582 annual medical evaluation."

NFPA_1582 = ScreeningStandard(
    key="nfpa_1582",
    name="NFPA 1582 annual medical evaluation",
    reference="NFPA 1582",
    note=(
        "A summary of the components NFPA 1582's annual medical evaluation "
        "covers. Check each against the edition your department follows and "
        "adjust intervals to match it."
    ),
    components=(
        StandardComponent(
            "nfpa1582.medical_history",
            "Medical history",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL} Medical and occupational history review.",
        ),
        StandardComponent(
            "nfpa1582.physical_exam",
            "Physical examination",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL} Examination by the department's physician.",
        ),
        StandardComponent(
            "nfpa1582.vital_signs",
            "Vital signs",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.body_composition",
            "Body composition",
            ScreeningType.FITNESS_ASSESSMENT,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.vision",
            "Vision testing",
            ScreeningType.VISION_HEARING,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.hearing",
            "Hearing (audiometry)",
            ScreeningType.VISION_HEARING,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.pulmonary",
            "Pulmonary function (spirometry)",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.ecg",
            "Electrocardiogram (ECG)",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.laboratory",
            "Laboratory blood work",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.chest_xray",
            "Chest X-ray",
            ScreeningType.PHYSICAL_EXAM,
            "Performed as clinically indicated rather than every year; set "
            "the interval your physician uses, or leave this component off.",
        ),
        StandardComponent(
            "nfpa1582.cancer_screening",
            "Cancer screening",
            ScreeningType.PHYSICAL_EXAM,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.immunizations",
            "Immunizations and infectious-disease screening",
            ScreeningType.MEDICAL_CLEARANCE,
            f"{_ANNUAL}",
        ),
        StandardComponent(
            "nfpa1582.fitness",
            "Fitness evaluation",
            ScreeningType.FITNESS_ASSESSMENT,
            f"{_ANNUAL}",
        ),
    ),
)

STANDARDS: Dict[str, ScreeningStandard] = {NFPA_1582.key: NFPA_1582}


class StandardAdoptionConflict(Exception):
    """Another adoption of the same component committed first."""


async def adopted_components(db: AsyncSession, organization_id: str) -> Dict[str, str]:
    """Component key -> requirement id, for components this org has adopted."""
    rows = await db.execute(
        select(
            ScreeningRequirement.standard_component_key, ScreeningRequirement.id
        ).where(
            ScreeningRequirement.organization_id == organization_id,
            ScreeningRequirement.standard_component_key.isnot(None),
        )
    )
    return {str(key): str(req_id) for key, req_id in rows.all()}


async def adopt_components(
    db: AsyncSession,
    organization_id: str,
    standard: ScreeningStandard,
    choices: Sequence[Tuple[str, bool]],
) -> Tuple[List[ScreeningRequirement], List[str]]:
    """Create a requirement for each chosen component not yet adopted.

    ``choices`` is ``(component_key, required_for_duty)`` pairs. Returns the
    requirements created and the keys skipped because they were already
    adopted. Raises ``ValueError`` for a key the standard does not have, and
    :class:`StandardAdoptionConflict` when a concurrent adoption wins the
    unique key; nothing is created in either case.
    """
    by_key = {c.key: c for c in standard.components}
    unknown = [key for key, _ in choices if key not in by_key]
    if unknown:
        raise ValueError(
            list_within_detail_limit(
                f"{standard.name} has no component ", sorted(set(unknown))
            )
        )

    existing = await adopted_components(db, organization_id)
    created: List[ScreeningRequirement] = []
    skipped: List[str] = []
    seen: set[str] = set()
    for key, required_for_duty in choices:
        if key in seen:
            continue
        seen.add(key)
        if key in existing:
            skipped.append(key)
            continue
        component = by_key[key]
        requirement = ScreeningRequirement(
            id=generate_uuid(),
            organization_id=organization_id,
            name=component.name,
            screening_type=component.screening_type,
            description=component.description,
            frequency_months=component.frequency_months,
            applies_to_roles=None,
            is_active=True,
            grace_period_days=0,
            required_for_duty=bool(required_for_duty),
            standard_reference=standard.reference,
            standard_component_key=component.key,
        )
        db.add(requirement)
        created.append(requirement)

    try:
        await db.flush()
    except IntegrityError as exc:
        raise StandardAdoptionConflict(standard.key) from exc
    for requirement in created:
        await db.refresh(requirement)
    return created, skipped
