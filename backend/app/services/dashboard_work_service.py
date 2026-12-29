"""Who gets which areas of the dashboard's "Your work" section, and in what order.

Nothing here counts anything. The items come from the administration pages'
attention queues and the dashboard's own operations and asset summaries, so the
dashboard cannot disagree with the page an item opens (pitfall #29).
"""

from collections.abc import Collection, Sequence
from itertools import zip_longest
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import user_has_permission
from app.core.permissions import (
    expand_legacy_permissions,
    member_rank_permissions,
    permission_matches,
)
from app.models.operational_rank import OperationalRank
from app.models.user import User
from app.schemas.dashboard_work import WORK_AREA_IDS, WorkAreaId, WorkItem

#: What puts an area on a member's dashboard: ``(module, permissions)`` rules,
#: any one of which is enough. A rule needs its module on and one permission
#: from every group. The second group is the permission the linked page asks
#: for, so an item never opens Access Denied.
AreaRule = tuple[Optional[str], tuple[tuple[str, ...], ...]]

APPARATUS_RULE: AreaRule = (
    "apparatus",
    (
        # `apparatus.maintenance` is the grant of the people who do the work
        # (Apparatus Officer, Engineer). They get these counts to read; it
        # opens nothing they could not already open.
        ("apparatus.manage", "apparatus.maintenance", "settings.manage"),
        ("apparatus.view", "apparatus.manage"),
    ),
)
MEDICAL_LOTS_RULE: AreaRule = (
    "medical_supplies",
    (
        ("inventory.manage_medical",),
        ("inventory.view_medical", "inventory.view"),
    ),
)
PIPELINE_RULE: AreaRule = (
    "prospective_members",
    (("prospective_members.manage",),),
)
#: The physicals coordinator's work. It is about members, so it sits in their
#: area, but it needs no grant to administer them.
SCREENING_RULE: AreaRule = (
    "medical_screening",
    (("medical_screening.manage",), ("medical_screening.view",)),
)
SCREENING_GAP_RULE: AreaRule = (
    "medical_screening",
    (("medical_screening.approve_gap",),),
)
GRANTS_RULE: AreaRule = (
    "grants",
    (("fundraising.manage",), ("fundraising.view",)),
)

#: Who may have a finance decision waiting without administering Finance.
#: `finance.request` is there for the owner of a budget line, who decides the
#: covers on it. Every member holds that grant, so it opens the area only while
#: something waits on them, and is not one of the area's rules.
FINANCE_DECISION_RULE: AreaRule = (
    "finance",
    (("finance.approve", "finance.budget_review", "finance.request"),),
)

AREA_RULES: dict[WorkAreaId, tuple[AreaRule, ...]] = {
    "scheduling": (("scheduling", (("scheduling.manage",),)),),
    "apparatus": (
        APPARATUS_RULE,
        ("inventory", (("inventory.check_manage",),)),
    ),
    "training": (("training", (("training.manage",),)),),
    "events": (
        ("events", (("events.manage",),)),
        ("minutes", (("meetings.manage", "minutes.manage"),)),
    ),
    "members": (
        PIPELINE_RULE,
        ("members", (("members.manage",),)),
        (None, (("admin_hours.manage",),)),
        SCREENING_RULE,
        SCREENING_GAP_RULE,
    ),
    "gear": (
        ("inventory", (("inventory.manage",),)),
        MEDICAL_LOTS_RULE,
        ("storefront", (("storefront.manage",),)),
    ),
    "facilities": (
        (
            "facilities",
            (
                ("facilities.manage", "settings.manage"),
                ("facilities.view", "facilities.manage"),
            ),
        ),
    ),
    "finance": (
        (
            "finance",
            (("finance.manage", "finance.approve", "finance.budget_review"),),
        ),
    ),
    "grants": (GRANTS_RULE,),
    "communications": (("notifications", (("notifications.manage",),)),),
}

#: The administration pages whose attention queues feed each area.
AREA_HUBS: dict[WorkAreaId, tuple[str, ...]] = {
    "scheduling": ("scheduling",),
    "training": ("training",),
    "events": ("events",),
    "members": ("members",),
    "gear": ("inventory", "storefront"),
    "finance": ("finance",),
}

#: The figures each area may show, as ``(admin page, metric)``. Owner rule,
#: 2026-12-26: a figure is something to follow up or a target. How many items,
#: members or programs there are is neither, so no total belongs here, and nor
#: does a rate with no target to hold it to (event attendance).
AREA_FIGURES: dict[WorkAreaId, tuple[tuple[str, str], ...]] = {
    "scheduling": (("scheduling", "shifts_needing_closeout"),),
    "training": (("training", "compliance_rate"),),
    "gear": (("storefront", "ready_for_pickup"),),
    "finance": (("finance", "total_remaining"), ("finance", "dues_collection")),
}
MAX_FIGURES = 4

#: What leads for a member who has not chosen. Keyed by position slug (which is
#: also the rank code); a position not listed uses the built-in order.
POSITION_AREAS: dict[str, tuple[WorkAreaId, ...]] = {
    "captain": ("scheduling", "training", "members"),
    "lieutenant": ("scheduling", "training"),
    "engineer": ("apparatus",),
    "vice_president": ("events", "members"),
    "treasurer": ("finance", "grants"),
    "secretary": ("events", "members"),
    "assistant_secretary": ("events", "members"),
    "chief_administrative_aide": ("events",),
    "president_administrative_aide": ("events",),
    "quartermaster": ("gear",),
    "ems_supply_officer": ("gear", "apparatus"),
    "apparatus_officer": ("apparatus", "gear"),
    "scheduling_officer": ("scheduling", "apparatus"),
    "training_officer": ("training", "events"),
    "safety_officer": ("training",),
    "compliance_officer": ("training",),
    "membership_coordinator": ("members",),
    "assistant_membership_coordinator": ("members",),
    "physicals_coordinator": ("members",),
    "facilities_manager": ("facilities", "gear"),
    "meeting_hall_coordinator": ("events",),
    "public_outreach": ("events",),
    "communications_officer": ("communications", "events"),
    "fundraising_chair": ("grants",),
    "it_manager": ("communications",),
}


def rule_met(user: User, enabled_modules: Collection[str], rule: AreaRule) -> bool:
    module, groups = rule
    if module is not None and module not in enabled_modules:
        return False
    return all(
        any(user_has_permission(user, permission) for permission in group)
        for group in groups
    )


def available_areas(user: User, enabled_modules: Collection[str]) -> set[WorkAreaId]:
    return {
        area
        for area, rules in AREA_RULES.items()
        if any(rule_met(user, enabled_modules, rule) for rule in rules)
    }


def _carries_duty(permissions: Sequence[str], enabled_modules: Collection[str]) -> bool:
    """Whether a position's own permissions put any area on the dashboard.

    Modules count: a Treasurer whose department keeps its books elsewhere has
    Finance off, and the section is then not theirs to be named after.
    """
    held = expand_legacy_permissions(set(permissions))
    return any(
        any(permission_matches(permission, held) for permission in groups[0])
        for rules in AREA_RULES.values()
        for module, groups in rules
        # The first group is the duty; the second only opens the page.
        if module is None or module in enabled_modules
    )


def default_area_order(slugs: Sequence[str]) -> list[WorkAreaId]:
    """The areas in the order a member's positions put them.

    Positions take turns, so a Lieutenant who is also the Apparatus Officer
    starts with shifts and then apparatus, not everything a Lieutenant does.
    """
    order: list[WorkAreaId] = []
    for turn in zip_longest(*(POSITION_AREAS.get(slug, ()) for slug in slugs)):
        for area in turn:
            if area is not None and area not in order:
                order.append(area)
    return order + [area for area in WORK_AREA_IDS if area not in order]


async def held_duties(
    db: AsyncSession, user: User, enabled_modules: Collection[str]
) -> list[tuple[str, str]]:
    """``(slug, name)`` of the rank and positions that carry department work.

    The baseline Member position is held by everybody and carries none, so it
    never names the section. A rank and its mirror position are one duty.
    """
    duties: list[tuple[str, str]] = []
    if user.rank and _carries_duty(member_rank_permissions(user), enabled_modules):
        name = await db.scalar(
            select(OperationalRank.display_name).where(
                OperationalRank.organization_id == str(user.organization_id),
                OperationalRank.rank_code == user.rank,
            )
        )
        duties.append((user.rank, name or user.rank.replace("_", " ").title()))
    for position in sorted(user.positions, key=lambda p: (-(p.priority or 0), p.name)):
        if position.slug not in {slug for slug, _ in duties} and _carries_duty(
            position.permissions or [], enabled_modules
        ):
            duties.append((position.slug, position.name))
    return duties


def rank_items(
    items: Sequence[WorkItem], area_order: Sequence[WorkAreaId]
) -> list[WorkItem]:
    """Urgent first; within that, areas take turns in the member's order.

    Taking turns is what puts each area's most pressing item near the top for
    a chief, whose first area could otherwise fill the list on its own.
    """
    place = {area: index for index, area in enumerate(area_order)}
    ranked: list[tuple[tuple[bool, int, int], WorkItem]] = []
    turns: dict[tuple[str, str], int] = {}
    for item in sorted(items, key=lambda i: -i.count):
        turn = turns.get((item.area, item.severity), 0)
        turns[(item.area, item.severity)] = turn + 1
        ranked.append(((item.severity != "critical", turn, place[item.area]), item))
    return [item for _, item in sorted(ranked, key=lambda pair: pair[0])]
