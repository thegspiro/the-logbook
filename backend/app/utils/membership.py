"""Member class and status, and the legacy ``membership_type`` they replace.

A member's standing is two independent facts, and ``membership_type`` was one
column holding both:

* **class** — what kind of member they are. Operational members ride;
  administrative members hold corporate office; social/associate members
  support the company without responding.
* **status** — where they are in the membership ladder: prospective,
  probationary, regular, life, retired.

Flattening the two is why the platform could not record a *probationary
treasurer* (administrative has no status) or say whether a *life member* still
rides (life has no class). It is also why ``ElectionService`` had to define
"operational" as ``membership_type == "active"``, which silently excludes every
probationary and life member from a rule that plainly means to include them.

``membership_type`` is still stored and is still what 160-odd call sites read,
so it is derived here rather than dropped. The derivation is lossy in one
direction on purpose — the legacy vocabulary cannot express an administrative
probationer — and the two new columns are the authority whenever they disagree.
"""

from datetime import date
from typing import Any, Dict, FrozenSet, Iterable, List, Mapping, Optional, Tuple


class MemberClass:
    """What kind of member this is. Independent of how long they have been one."""

    OPERATIONAL = "operational"
    ADMINISTRATIVE = "administrative"
    SOCIAL = "social"

    ALL = (OPERATIONAL, ADMINISTRATIVE, SOCIAL)


class MemberStatus:
    """Where a member sits on the membership ladder. Independent of class."""

    PROSPECTIVE = "prospective"
    PROBATIONARY = "probationary"
    REGULAR = "regular"
    LIFE = "life"
    RETIRED = "retired"
    HONORARY = "honorary"
    JUNIOR = "junior"

    ALL = (
        PROSPECTIVE,
        PROBATIONARY,
        REGULAR,
        LIFE,
        RETIRED,
        HONORARY,
        JUNIOR,
    )


DEFAULT_CLASS = MemberClass.OPERATIONAL
DEFAULT_STATUS = MemberStatus.REGULAR

# Legacy ``membership_type`` -> (class, status).
#
# ``honorary`` maps to the social class rather than to operational, because
# that is what the system already did with it: honorary sits in
# ``DEFAULT_EXCLUDED_MEMBERSHIP_TYPES`` alongside administrative and retired,
# so an honorary member has never been able to self-sign up for a shift. Naming
# the class "social" records the behaviour that was already there instead of
# quietly widening it.
_SPLIT = {
    "prospective": (MemberClass.OPERATIONAL, MemberStatus.PROSPECTIVE),
    "probationary": (MemberClass.OPERATIONAL, MemberStatus.PROBATIONARY),
    "active": (MemberClass.OPERATIONAL, MemberStatus.REGULAR),
    "life": (MemberClass.OPERATIONAL, MemberStatus.LIFE),
    "retired": (MemberClass.OPERATIONAL, MemberStatus.RETIRED),
    "administrative": (MemberClass.ADMINISTRATIVE, MemberStatus.REGULAR),
    "honorary": (MemberClass.SOCIAL, MemberStatus.HONORARY),
}

# The vocabulary ``membership_type`` holds BESIDES org-configurable tier ids.
#
# Exported because a writer of the column has to accept both and there is no
# other way to ask: gating only on the configured tiers rejects "administrative"
# in every organization that has a ladder, which is every organization onboarded
# since one is seeded at creation. Derived from ``_SPLIT`` rather than retyped,
# so a value added there cannot be forgotten here.
LEGACY_MEMBERSHIP_TYPES = frozenset(_SPLIT)

# The operational statuses that have their own legacy spelling. Anything else
# on the operational class falls back to "active".
_OPERATIONAL_LEGACY = {
    MemberStatus.PROSPECTIVE: "prospective",
    MemberStatus.PROBATIONARY: "probationary",
    MemberStatus.REGULAR: "active",
    MemberStatus.LIFE: "life",
    MemberStatus.RETIRED: "retired",
    MemberStatus.HONORARY: "honorary",
    # A junior member is restricted in what they may do, and the legacy
    # vocabulary has no word for that. "probationary" is the closest existing
    # value that every gate already treats as limited.
    MemberStatus.JUNIOR: "probationary",
}


def is_builtin_status(value: Optional[str]) -> bool:
    """Whether ``value`` is one of the seven fixed ladder statuses."""
    return (value or "").strip().lower() in MemberStatus.ALL


def canonical_member_status(value: Optional[str]) -> Optional[str]:
    """A status or tier id, spelled the way ``member_status`` stores it.

    ``member_status`` holds either a built-in status or a department's own
    membership tier id (``senior``), and the shipped ladder spells two of its
    rungs in the legacy vocabulary: the ``active`` tier is the ``regular``
    status and the ``life`` tier is the ``life`` status. Storing a tier id
    verbatim would therefore give one standing two spellings, and every
    status-keyed rule would have to know both. So a tier id that is also a
    legacy ``membership_type`` word is stored as the status it splits to, and
    any other tier id is stored as itself. Blank is ``None``: nothing stated.
    """
    key = (value or "").strip().lower()
    if not key:
        return None
    if key in MemberStatus.ALL:
        return key
    split = _SPLIT.get(key)
    if split:
        return split[1]
    return key


def status_for_tier(
    member_status: Optional[str],
    ranks_as_by_tier: Optional[Mapping[str, str]] = None,
) -> Optional[str]:
    """The built-in status a stored ``member_status`` counts as, or ``None``.

    A built-in status is itself. A department tier id resolves through the
    tier's ``ranks_as`` setting ("Senior counts as Regular"); a tier with no
    such setting matches no built-in status at all, which is what a custom
    tier matched before the setting existed. Refusing to guess here is what
    keeps a tier a department made for members who do not vote out of a
    ballot restricted to regular members.
    """
    key = canonical_member_status(member_status)
    if key is None:
        return None
    if key in MemberStatus.ALL:
        return key
    ranked = ((ranks_as_by_tier or {}).get(key) or "").strip().lower()
    return ranked if ranked in MemberStatus.ALL else None


def accepted_member_statuses(tier_ids: Iterable[str]) -> FrozenSet[str]:
    """Every value ``member_status`` may hold in an organization.

    The seven built-in statuses plus the organization's configured tier ids,
    each in canonical spelling. ``MemberStatus.ALL`` alone is what the schema
    can check without the organization; this is the org-aware second half a
    writer applies before storing the value.
    """
    accepted = set(MemberStatus.ALL)
    for tier_id in tier_ids:
        canonical = canonical_member_status(tier_id)
        if canonical:
            accepted.add(canonical)
    return frozenset(accepted)


def split_membership_type(
    membership_type: Optional[str],
) -> Tuple[Optional[str], Optional[str]]:
    """Legacy ``membership_type`` -> ``(member_class, member_status)``.

    Returns ``(None, None)`` for a value this map does not know, and that is
    the important case rather than an edge one. ``membership_type`` also stores
    **membership tier ids**, which are org-configurable: ``POST
    /member-status/.../tier`` validates the id against
    ``organization.settings["membership_tiers"]`` and writes it straight into
    this column, and the shipped defaults already include ``senior``.

    Defaulting an unknown value to a regular operational member would promote
    every one of those tiers into categories they were never in. A Senior
    Member satisfied neither "operational" (which meant ``== "active"``) nor
    "regular" (``in (active, life)``) before; silently making them satisfy both
    would widen the electorate of any ballot restricted to either. ``None``
    means "this is not one of the seven, and we are not guessing" — it matches
    no class and no status, which is exactly what the value did before.

    An empty value is different and does resolve to the default: the column
    defaults to ``"active"``, so a member with nothing recorded is a regular
    operational one.
    """
    key = (membership_type or "").strip().lower()
    if not key:
        return (DEFAULT_CLASS, DEFAULT_STATUS)
    return _SPLIT.get(key, (None, None))


def derive_membership_type(
    member_class: Optional[str],
    member_status: Optional[str],
) -> str:
    """``(member_class, member_status)`` -> the legacy ``membership_type``.

    Lossy on purpose. The legacy vocabulary mixes class and status into one
    field, so it cannot express an administrative probationer or a social
    junior — both collapse onto the class. That loss is confined to the legacy
    column; the two real columns keep the full answer, and anything that needs
    it should read them instead.
    """
    cls = (member_class or DEFAULT_CLASS).strip().lower()
    status = (member_status or DEFAULT_STATUS).strip().lower()

    if cls == MemberClass.ADMINISTRATIVE:
        return "administrative"
    if cls == MemberClass.SOCIAL:
        # Every social status is non-riding, which is the one thing the legacy
        # gates use this value for.
        return "honorary"
    # A department tier id (``senior``) has no legacy word and round-trips
    # verbatim: that is exactly what the legacy column held for an operational
    # member on that tier before ``member_status`` learned to carry tier ids,
    # so the readers keyed on it -- the shift signup exclusion list, the tier
    # occupancy counts -- see the value they always saw.
    return _OPERATIONAL_LEGACY.get(status, status)


#: Refused in these words by every path that could pair an administrative
#: member with an operational rank -- the create, the profile update and the
#: prospect conversion. One constant rather than three literals, for the same
#: reason ``rank_not_configured_message`` is one: an operator who hits the rule
#: on two different screens must not be told two different things.
ADMINISTRATIVE_RANK_MESSAGE = (
    "Administrative members do not hold an operational rank. "
    "Move the member to an operational class first, or leave the rank blank."
)

# A deactivated (soft-deleted) member keeps their username and email, and the
# org-scoped unique indexes on both count deleted rows. Checks that skipped
# deleted rows let the insert fail instead, as a bare 500. Deactivated records
# cannot be restored or reached from the roster yet (see KNOWN_LIMITATIONS), so
# the message says what to do now rather than pointing at the record.
DEACTIVATED_EMAIL_MESSAGE = (
    "This email address belongs to a deactivated member record, so it cannot "
    "be used for a new account. Use a different email address."
)
DEACTIVATED_USERNAME_MESSAGE = (
    "This username belongs to a deactivated member record. Choose another."
)


def effective_member_class(
    member_class: Optional[str],
    membership_type: Optional[str] = None,
) -> Optional[str]:
    """The class to judge a member by, whichever column the caller wrote.

    ``_reconcile_membership`` fills ``member_class`` at **flush**, not on
    assignment, so a request that has only set ``membership_type`` still sees a
    stale (or ``None``) class on the in-memory object. Any rule evaluated
    mid-request has to derive the class itself, which is what
    ``ElectionService._user_has_role_type`` already does by hand.

    Returns ``None`` for an unset class over a membership *tier* id the split
    map does not know. Callers must treat that as "not established", never as a
    default class: guessing is the widening ``split_membership_type`` refuses
    to do. An entirely empty pair is different and resolves to the default
    operational class, matching the column default.
    """
    if member_class and member_class.strip():
        return member_class.strip().lower()
    return split_membership_type(membership_type)[0]


def is_administrative(
    member_class: Optional[str],
    membership_type: Optional[str] = None,
) -> bool:
    """Whether this member is administrative, and therefore holds no rank.

    Asks specifically about the administrative class rather than about the
    absence of the operational one. The difference is not stylistic: a custom
    membership tier resolves to ``None`` (see ``split_membership_type``), so
    ``not is_operational(...)`` is true for every department running a
    configured tier like ``senior`` -- and would strip their ranks.
    """
    return effective_member_class(member_class, membership_type) == (
        MemberClass.ADMINISTRATIVE
    )


def is_operational(member_class: Optional[str]) -> bool:
    """Whether this member is on the operational side of the house.

    True for every operational status — prospective through retired — because
    class and status are separate questions. A life member is operational; so
    is a probationary one. Reading ``membership_type == "active"`` for this,
    as the election service did, answers a narrower question than it looks.

    ``None`` is **not** operational. An unset class means the member's
    ``membership_type`` is a custom tier this map does not know, and claiming
    those for the operational body is the widening this function exists to
    avoid — defaulting here would reintroduce it one layer down.
    """
    if not member_class:
        return False
    return member_class.strip().lower() == MemberClass.OPERATIONAL


def is_retired(member: Any) -> bool:
    """Whether a Life member has stepped away from the department."""
    return isinstance(getattr(member, "retired_on", None), date)


def ladder_status(member: Any) -> Optional[str]:
    """The ladder status whose voting rules judge this member.

    A retired member keeps Life for everything else, but the department sets
    their vote on the Retired row (owner decision 2026-12-27).
    """
    if is_retired(member):
        return MemberStatus.RETIRED
    return getattr(member, "member_status", None)


def member_rides(member: Any) -> bool:
    """Whether a member still rides, for a rule that treats riders differently.

    Administrative and social members do not ride, and neither does an
    operational member whose record says "No longer rides". A class that is not
    established counts as riding: the callers excuse people who do not ride,
    and an unknown is no reason to excuse anyone.
    """
    if getattr(member, "no_longer_rides", False) is True:
        return False
    return effective_member_class(
        getattr(member, "member_class", None),
        getattr(member, "membership_type", None),
    ) not in (MemberClass.ADMINISTRATIVE, MemberClass.SOCIAL)


# Standings a chooser of membership types offers that ``membership_type``
# cannot always say: it has no word for a junior member, and an administrative
# or social member reads as their class whatever their standing.
_STANDINGS_BESIDE_TYPE = frozenset({MemberStatus.JUNIOR, MemberStatus.LIFE})


def membership_words(member: Any) -> FrozenSet[str]:
    """Every membership-type word that names this member.

    Rules pick members by the legacy vocabulary (a compliance profile's or a
    training requirement's member types). A life member is a life member
    whatever their class (owner decision 2026-12-26), so an administrative one
    answers to both "administrative" and "life", and a retired one to
    "retired" and "life".
    """
    words = {getattr(member, "membership_type", None) or "active"}
    status = canonical_member_status(getattr(member, "member_status", None))
    if status in _STANDINGS_BESIDE_TYPE:
        words.add(status)
    if is_retired(member):
        words.add(MemberStatus.RETIRED)
    return frozenset(words)


#: The member types a voting waiting period is set for, keyed by what
#: ``voter_type_key`` returns. Class first: an administrative or social member
#: is judged by class whatever their status; every operational member by
#: status. Prospective members are not members yet and have no key.
VOTER_TYPE_KEYS = (
    MemberClass.ADMINISTRATIVE,
    MemberClass.SOCIAL,
    MemberStatus.REGULAR,
    MemberStatus.LIFE,
    MemberStatus.PROBATIONARY,
    MemberStatus.RETIRED,
    MemberStatus.HONORARY,
    MemberStatus.JUNIOR,
)


#: How each voter type is named to a person, singular adjective form
#: ("Administrative members ...").
VOTER_TYPE_LABELS = {
    MemberClass.ADMINISTRATIVE: "Administrative",
    MemberClass.SOCIAL: "Social",
    MemberStatus.REGULAR: "Regular",
    MemberStatus.LIFE: "Life",
    MemberStatus.PROBATIONARY: "Probationary",
    MemberStatus.RETIRED: "Retired",
    MemberStatus.HONORARY: "Honorary",
    MemberStatus.JUNIOR: "Junior",
}


def voter_type_key(
    member_class: Optional[str],
    member_status: Optional[str],
    membership_type: Optional[str] = None,
    ranks_as_by_tier: Optional[Mapping[str, str]] = None,
) -> Optional[str]:
    """The member type a voting waiting period is looked up by, or None.

    Reads the columns the way ``_user_has_role_type`` does: a class or status
    not yet reconciled (only ``membership_type`` written this request) is
    derived from the legacy value, and a department tier id on the status
    column counts as the built-in status its "Counts as" names
    (``status_for_tier``). Keeping that resolution identical is what stops one
    member being a regular member for who may vote and typeless for the wait.
    None — a tier that counts as nothing, or a prospective member — means no
    waiting-period rule applies.
    """
    split_class, split_status = split_membership_type(membership_type)
    klass = (member_class or "").strip().lower() or split_class
    if klass in (MemberClass.ADMINISTRATIVE, MemberClass.SOCIAL):
        return klass
    status = status_for_tier(member_status or split_status, ranks_as_by_tier)
    if status in VOTER_TYPE_KEYS:
        return status
    return None


def voter_type_decided_by_class(type_key: str) -> bool:
    """Whether ``type_key`` is a class (so its wait counts from when the
    member's class changed) rather than a status."""
    return type_key in (MemberClass.ADMINISTRATIVE, MemberClass.SOCIAL)


# ---------------------------------------------------------------------------
# A member's membership tier, and what it grants
# ---------------------------------------------------------------------------
#
# The one place a member is matched to a rung of the department's ladder
# (``organization.settings["membership_tiers"]["tiers"]``). Every reader of a
# tier's benefits -- voting, office-holding, training exemption, the events a
# tier is required at -- goes through ``tier_for_member``. Keying the lookup on
# the legacy ``membership_type`` instead is the bug this replaced (owner
# decision 2026-11-01, "Move readers to status"): that word collapses an
# administrative or social member onto their class, so an administrative Life
# member never found the Life tier, and an administrative member on a
# department tier (``senior``) found no tier at all.


def configured_tiers(settings: Any) -> List[Dict[str, Any]]:
    """The tiers stored in an organization's ``settings``, in ladder order.

    Read defensively: ``settings`` is free-form JSON (Pitfall #19), so a
    missing or malformed section is an empty ladder rather than an error, and
    an entry that is not an object is skipped. Only the stored section counts:
    an organization that never saved a ladder has none in effect, whatever the
    editor proposes.
    """
    if not isinstance(settings, Mapping):
        return []
    section = settings.get("membership_tiers")
    if not isinstance(section, Mapping):
        return []
    tiers = section.get("tiers")
    if not isinstance(tiers, list):
        return []
    rungs = [t for t in tiers if isinstance(t, dict)]
    return sorted(rungs, key=lambda t: t.get("sort_order", 0) or 0)


def ranks_as_from_tiers(tiers: Iterable[Mapping[str, Any]]) -> Dict[str, str]:
    """tier id (canonical) -> the built-in status it counts as.

    Only tiers that declare ``ranks_as`` appear; a tier without one counts as
    nothing, which is what ``status_for_tier`` relies on.
    """
    mapping: Dict[str, str] = {}
    for tier in tiers:
        tier_id = canonical_member_status(tier.get("id"))
        ranks_as = (tier.get("ranks_as") or "").strip().lower()
        if tier_id and ranks_as:
            mapping[tier_id] = ranks_as
    return mapping


def standing_from(
    member_status: Optional[str], membership_type: Optional[str]
) -> Optional[str]:
    """The ladder standing two stored values describe.

    ``member_status`` is the authority; a row written before it existed still
    carries the standing fused into ``membership_type``, which is read only
    when the status is absent.
    """
    # Only a string is a recorded status; anything else (None, or an
    # attribute a caller's stand-in object never set) means "not recorded".
    if isinstance(member_status, str) and member_status.strip():
        return member_status
    _cls, status = split_membership_type(membership_type)
    if status:
        return status
    legacy = membership_type.strip().lower() if isinstance(membership_type, str) else ""
    return legacy or None


def member_standing(member: Any) -> Optional[str]:
    """``standing_from`` read off a member (or anything shaped like one)."""
    return standing_from(
        getattr(member, "member_status", None),
        getattr(member, "membership_type", None),
    )


def tier_for_status(
    tiers: Iterable[Dict[str, Any]], member_status: Optional[str]
) -> Optional[Dict[str, Any]]:
    """The rung a stored ``member_status`` stands on, if it is on this ladder.

    Matched in canonical spelling, because the shipped ladder names its second
    rung ``active`` and the column stores that standing as ``regular`` (see
    ``canonical_member_status``).
    """
    wanted = canonical_member_status(member_status)
    if wanted is None:
        return None
    for tier in tiers:
        if canonical_member_status(tier.get("id")) == wanted:
            return tier
    return None


def tier_for_member(
    tiers: Iterable[Dict[str, Any]], member: Any
) -> Optional[Dict[str, Any]]:
    """The rung a member stands on, judged by their membership status.

    A member with nothing recorded stands on the regular rung, as the legacy
    column's ``active`` default did. ``None`` when that standing is not a rung
    of this ladder (an empty ladder, or a status such as ``retired`` the
    department has no tier for).
    """
    return tier_for_status(tiers, member_standing(member) or MemberStatus.REGULAR)


def tier_benefits(tier: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    """A tier's ``benefits`` object; empty for no tier or a malformed one, so
    each caller's own default applies."""
    benefits = tier.get("benefits") if tier else None
    return dict(benefits) if isinstance(benefits, Mapping) else {}


def member_holds_tier(member: Any, tier_ids: Iterable[Any]) -> bool:
    """Whether a member stands on one of ``tier_ids`` (an event's
    "mandatory for" list, say).

    The same standing and the same canonical spelling ``tier_for_member``
    matches by, so the two can never disagree about which rung a member is on.
    """
    wanted = {canonical_member_status(str(t)) for t in tier_ids if t}
    wanted.discard(None)
    return canonical_member_status(member_standing(member) or MemberStatus.REGULAR) in (
        wanted
    )
