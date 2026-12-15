# Member Election Eligibility Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A read-only card on a member's own profile showing their typical voting eligibility per meeting kind and per position, read from the secretary's Election Settings defaults.

**Architecture:** One new authenticated endpoint, `GET /elections/me/eligibility`, that always answers for the caller and is built from the helpers the ballot check already uses (`type_rules_reason`, `row_waits`, `ElectionService._user_has_role_type`, `MembershipTierService` tallies). One new React card, rendered by the profile page only on the viewer's own profile when Elections is enabled. Nothing existing changes shape.

**Tech Stack:** FastAPI + Pydantic + SQLAlchemy async (Python 3.13), pytest; React 19 + TypeScript strict + Tailwind theme utilities, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-member-election-eligibility-card-design.md`

## Global Constraints

- No schema change, no migration, no new setting, no new permission.
- Existing endpoints, response shapes and `VotingEligibilitySection` are not modified.
- The endpoint takes no member id; it answers only for `current_user`.
- The secretary's `voting_wait_override_reason` text is never returned.
- Election schemas are snake_case on the wire (no `alias_generator`); frontend types match.
- No `CHANGELOG.md` entry. No `??` on form values (none here). No bare `toHaveBeenCalledWith()`.
- DB-backed tests are marked `integration`; pure ones `unit`. No clock read at import in a test.
- Comments explain why, not what. flake8, Black (88), isort, `npm run lint`, `npm run typecheck` all clean.
- Meeting kinds, in order: `regular`, `annual`, `bylaws`, `special`.
- Standing note copy, exact: "This shows your typical eligibility under the rules the secretary has set. A specific election may have different rules or exceptions." and "Questions? Reach out to the secretary."
- Ineligible copy, exact: "You cannot vote on any position at this meeting."
- Check-in copy, exact: "You must check in at the meeting to vote."

## Review Focus

- A member whose rules pass but whose member type is in no position's voter types and not in the default voter types: the block must read Not eligible, not Eligible with every row crossed. (Task 2)
- A department that has saved no eligibility defaults at all: all four blocks render from the built-in defaults, no error. (Task 2)
- A member with no meetings yet in the look-back (new joiner): attendance shows "0 of 0", required 0, met, and the block is not marked ineligible for attendance. (Task 1)
- Stored defaults that are malformed JSON (`organizations.settings` is free-form): the endpoint returns the built-in defaults' answer rather than a 500. (Task 2)
- A position name containing markup characters (`<b>Chief</b>`): rendered as text. (Task 3)

---

### Task 1: Attendance tallies as data

**Files:**

- Modify: `backend/app/services/voter_rules.py`
- Test: `backend/tests/test_voter_attendance_checks.py` (create)

**Interfaces:**

- Consumes: `MembershipTierService.get_recent_meeting_attendance(user_id, organization_id, last_meetings, meeting_types) -> RecentAttendance`; `MembershipTierService.get_meeting_attendance_pct(user_id=, organization_id=, period_months=, meeting_types=) -> float`; existing `attendance_reason`, `member_row_keys`, `_positive_int`.
- Produces:

```python
@dataclass(frozen=True)
class AttendanceCheck:
    mode: str  # "count" or "percent"
    met: bool
    attended: Optional[int] = None
    considered: Optional[int] = None
    required: Optional[int] = None
    waived: Optional[int] = None
    actual_pct: Optional[float] = None
    min_pct: Optional[float] = None
    period_months: Optional[int] = None

async def attendance_check(
    tier_svc: "MembershipTierService", user_id: str, organization_id: str, attendance: Any
) -> Optional[AttendanceCheck]

async def type_attendance_checks(
    tier_svc: "MembershipTierService", member: Any, organization_id: str,
    rules: Mapping[str, Any], ranks_as: Mapping[str, str],
) -> List[AttendanceCheck]
```

`attendance_check` returns `None` exactly where `attendance_reason` skips a rule (not a mapping, mode `none`/unknown, malformed numbers). `type_attendance_checks` walks `member_row_keys` and each row's `attendance` list in the order `type_rules_reason` does. `attendance_reason` is not edited.

- [ ] **Step 1: Write the failing tests** (`pytestmark = pytest.mark.unit`; `tier_svc` is a `SimpleNamespace` of `AsyncMock`s)

```python
COUNT = {"mode": "count", "min_meetings": 6, "of_last_meetings": 12}
PCT = {"mode": "percent", "min_pct": 50, "period_months": 12}

def _svc(recent=None, pct=100.0):
    return SimpleNamespace(
        get_recent_meeting_attendance=AsyncMock(return_value=recent),
        get_meeting_attendance_pct=AsyncMock(return_value=pct),
    )

async def test_count_rule_short_reports_the_numbers():
    svc = _svc(RecentAttendance(attended=4, considered=12, looked_back=12, waived=0))
    check = await attendance_check(svc, "u", "o", COUNT)
    assert (check.mode, check.met, check.attended, check.considered, check.required) == ("count", False, 4, 12, 6)

async def test_count_rule_met_still_reports_the_numbers():
    svc = _svc(RecentAttendance(attended=7, considered=12, looked_back=12, waived=0))
    check = await attendance_check(svc, "u", "o", COUNT)
    assert (check.met, check.attended, check.required) == (True, 7, 6)

async def test_a_waived_meeting_shortens_what_is_counted():
    svc = _svc(RecentAttendance(attended=5, considered=11, looked_back=12, waived=1))
    check = await attendance_check(svc, "u", "o", COUNT)
    assert (check.considered, check.required, check.waived, check.met) == (11, 6, 1, False)

async def test_no_meetings_yet_is_met_with_zeroes():
    svc = _svc(RecentAttendance(attended=0, considered=0, looked_back=0, waived=0))
    check = await attendance_check(svc, "u", "o", COUNT)
    assert (check.attended, check.considered, check.required, check.met) == (0, 0, 0, True)

async def test_percent_rule_reports_actual_and_minimum():
    check = await attendance_check(_svc(pct=41.7), "u", "o", PCT)
    assert (check.mode, check.met, check.actual_pct, check.min_pct, check.period_months) == ("percent", False, 41.7, 50, 12)

@pytest.mark.parametrize("rule", [None, "x", {"mode": "none"}, {"mode": "count", "min_meetings": 0, "of_last_meetings": 12}, {"mode": "percent", "min_pct": True, "period_months": 12}])
async def test_a_rule_attendance_reason_skips_is_skipped(rule):
    svc = _svc(RecentAttendance(0, 0, 0, 0))
    assert await attendance_check(svc, "u", "o", rule) is None
    assert await attendance_reason(svc, "u", "o", rule) is None

@pytest.mark.parametrize(("attended", "pct"), [(0, 0.0), (5, 49.9), (6, 50.0), (12, 100.0)])
@pytest.mark.parametrize("rule", [COUNT, PCT])
async def test_met_agrees_with_attendance_reason(rule, attended, pct):
    svc = _svc(RecentAttendance(attended, 12, 12, 0), pct)
    check = await attendance_check(svc, "u", "o", rule)
    assert check.met is ((await attendance_reason(svc, "u", "o", rule)) is None)

async def test_type_checks_follow_the_members_rows():
    member = SimpleNamespace(id="u", member_class="operational", member_status="regular", membership_type="regular")
    rules = {"version": 2, "types": {"regular": {"may_vote": True, "attendance": [COUNT, PCT]}}}
    svc = _svc(RecentAttendance(7, 12, 12, 0), 80.0)
    checks = await type_attendance_checks(svc, member, "o", rules, {})
    assert [c.mode for c in checks] == ["count", "percent"]
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd backend && python -m pytest tests/test_voter_attendance_checks.py -q`
Expected: collection error, `cannot import name 'attendance_check'`.

- [ ] **Step 3: Implement `AttendanceCheck`, `attendance_check`, `type_attendance_checks` in `voter_rules.py`**, directly below `attendance_reason`, reading the rule with the same guards and the same `min(min_meetings, of_last)` cap. A comment on `attendance_check` names `attendance_reason` as the other reader of these rules and the agreement test that pins them (Pitfall #29).

- [ ] **Step 4: Run to verify they pass**

Run: `cd backend && python -m pytest tests/test_voter_attendance_checks.py tests/test_voter_type_rules.py -q`
Expected: all pass.

- [ ] **Step 5: Lint and commit**

Run: `cd backend && black app/services/voter_rules.py tests/test_voter_attendance_checks.py && isort app/services/voter_rules.py tests/test_voter_attendance_checks.py && flake8 app/services/voter_rules.py tests/test_voter_attendance_checks.py`
Then: `git add backend/app/services/voter_rules.py backend/tests/test_voter_attendance_checks.py && git commit -m "Report voting attendance tallies as data, pass or fail"`

---

### Task 2: `GET /elections/me/eligibility`

**Files:**

- Modify: `backend/app/schemas/election.py` (append after `MemberVotingEligibilityUpdate`)
- Modify: `backend/app/api/v1/endpoints/elections.py` (new handler directly below `update_member_voting_eligibility`, which keeps it above every `/{election_id}` route)
- Test: `backend/tests/test_my_election_eligibility.py` (create)

**Interfaces:**

- Consumes: Task 1's `type_attendance_checks`, `AttendanceCheck`; existing `_defaults_for_kind(org_settings, kind) -> EligibilityDefaults`, `_OWN_DEFAULT_KINDS`, `row_waits`, `_binding_wait`, `row_wait_reason`, `type_rules_reason`, `voter_type_key`, `voter_type_decided_by_class`, `VOTER_TYPE_LABELS`, `row_labels`, `configured_tiers`, `MembershipTierService.ranks_as_by_tier`, `resolve_scheduling_timezone`, `today_in`, `local_date`, `ElectionService(db)._user_has_role_type(user, voter_types) -> bool`, `get_current_user`.
- Produces:

```python
class MyAttendanceCheck(BaseModel):
    mode: str
    met: bool
    attended: Optional[int] = None
    considered: Optional[int] = None
    required: Optional[int] = None
    waived: Optional[int] = None
    actual_pct: Optional[float] = None
    min_pct: Optional[float] = None
    period_months: Optional[int] = None

class MyPositionEligibility(BaseModel):
    name: str
    may_vote: bool

class MyMeetingKindEligibility(BaseModel):
    meeting_kind: str
    eligible: bool
    reason: Optional[str] = None          # why not, when eligible is False
    wait: MemberWaitOutcome               # reason field left None
    attendance: List[MyAttendanceCheck] = Field(default_factory=list)
    requires_check_in: bool
    positions: List[MyPositionEligibility] = Field(default_factory=list)
    other_items_may_vote: bool

class MyElectionEligibilityResponse(BaseModel):
    member_type_label: Optional[str] = None
    type_since: Optional[date] = None
    as_of: date
    kinds: List[MyMeetingKindEligibility]
```

```python
@router.get("/me/eligibility", response_model=MyElectionEligibilityResponse)
async def get_my_election_eligibility(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MyElectionEligibilityResponse
```

Docstring ends with `**Authentication required**`, the form the file's other permissionless endpoints use.

Rules the handler implements, per kind, with `defaults = _defaults_for_kind(org_settings, kind)` and `rules = defaults.rules.model_dump()`:

- `rules_reason = await type_rules_reason(tier_svc, member, org_id, rules, ranks_as, labels, today)`.
- `positions`: one row per key of `defaults.position_voter_types`, in stored order; `may_vote = rules_reason is None and await election_svc._user_has_role_type(member, types)`.
- `other_items_may_vote = rules_reason is None and await election_svc._user_has_role_type(member, defaults.default_voter_types)`.
- `eligible = rules_reason is None and (other_items_may_vote or any(p.may_vote for p in positions))`.
- `reason = rules_reason`, or when the rules pass but nothing may be voted on: `"Your member type cannot vote on any item at this meeting."`
- `wait`: the `MemberWaitOutcome` the existing `_member_voting_eligibility` builds for that kind, with `reason=None`. Extract that per-kind block into a private helper both callers use, so the two cards cannot disagree; `_member_voting_eligibility`'s output is unchanged.
- `attendance`: `type_attendance_checks(...)` mapped field-for-field.
- `requires_check_in = defaults.default_require_attendance`.
- `as_of = today_in(tz)`; `type_since` and `member_type_label` computed as `_member_voting_eligibility` does.

- [ ] **Step 1: Write the failing tests** (reuse the `_org` / `_member` helper shapes from `tests/test_member_voting_wait.py`, copied locally; classes marked `integration` except the route-order one, marked `unit`). `_meetings(db, org, member, attended=, of=)` is a local helper creating `of` past business meetings and attendance for the first `attended`, built the way `tests/test_election_eligibility_rules.py` builds them.

```python
V2 = lambda types, **extra: {"rules": {"version": 2, "types": types}, **extra}
COUNT_6_OF_12 = [{"mode": "count", "min_meetings": 6, "of_last_meetings": 12}]

@pytest.mark.unit
def test_route_is_declared_before_any_election_id_route():
    paths = [r.path for r in elections.router.routes]
    first_id = next(i for i, p in enumerate(paths) if p.startswith("/{election_id}"))
    assert paths.index("/me/eligibility") < first_id

@pytest.mark.unit
def test_the_handler_takes_no_member_id():
    assert set(inspect.signature(get_my_election_eligibility).parameters) == {"db", "current_user"}

@pytest.mark.unit
def test_the_response_has_no_override_reason_field():
    assert "voting_wait_override_reason" not in json.dumps(MyElectionEligibilityResponse.model_json_schema())

@pytest.mark.integration
class TestMyElectionEligibility:
    async def test_no_saved_defaults_gives_four_kinds_from_the_built_ins(self, db_session):
        org = await _org(db_session)
        me = await _member(db_session, org, "reg", member_class="operational", member_status="regular")
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert [k.meeting_kind for k in r.kinds] == ["regular", "annual", "bylaws", "special"]
        assert all(k.eligible and k.other_items_may_vote for k in r.kinds)
        assert r.as_of == org_today(org)

    async def test_annual_short_on_attendance_reports_the_numbers(self, db_session):
        org = await _org(db_session, {
            "election_eligibility": V2({"regular": {"may_vote": True}}),
            "election_eligibility_annual": V2({"regular": {"may_vote": True, "attendance": COUNT_6_OF_12}}),
        })
        me = await _member(db_session, org, "reg", member_class="operational", member_status="regular")
        await _meetings(db_session, org, me, attended=4, of=12)
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        regular, annual = r.kinds[0], r.kinds[1]
        assert regular.eligible and regular.attendance == []
        assert not annual.eligible
        a = annual.attendance[0]
        assert (a.mode, a.met, a.attended, a.considered, a.required) == ("count", False, 4, 12, 6)
        assert annual.reason.startswith("Attended 4 of the last 12")

    async def test_attendance_met_still_reports_the_numbers(self, db_session):
        # same settings, attended=7 -> annual.eligible, a.met, (a.attended, a.required) == (7, 6)

    async def test_administrative_member_votes_on_administrative_positions_only(self, db_session):
        org = await _org(db_session, {"election_eligibility": V2(
            {"regular": {"may_vote": True}, "administrative": {"may_vote": True}},
            position_voter_types={"President": ["all"], "Chief": ["operational"]},
            default_voter_types=["all"],
        )})
        me = await _member(db_session, org, "adm", member_class="administrative", member_status="regular")
        k = (await get_my_election_eligibility(db=db_session, current_user=me)).kinds[0]
        assert k.eligible and k.other_items_may_vote
        assert [(p.name, p.may_vote) for p in k.positions] == [("President", True), ("Chief", False)]

    async def test_a_type_that_may_not_vote_is_ineligible_everywhere(self, db_session):
        # types {"regular": {"may_vote": True}, "social": {"may_vote": False}}; social member
        # -> every kind: not eligible, wait.state == "never", all positions False, other_items False

    async def test_rules_pass_but_no_item_allows_the_type(self, db_session):
        # position_voter_types {"Chief": ["operational"]}, default_voter_types ["operational"]; administrative member
        # -> not eligible; reason == "Your member type cannot vote on any item at this meeting."

    async def test_a_pending_wait_and_a_waiver(self, db_session):
        # administrative row with wait 12 months, member_class_since 3 months ago
        # -> not eligible, wait.state == "waiting", wait.eligible_from set, wait.reason is None
        # then me.voting_wait_waived = True -> eligible, wait.state == "waived"

    async def test_check_in_requirement_is_reported_per_kind(self, db_session):
        # regular default_require_attendance False, annual True -> [False, True, False, False]

    async def test_malformed_stored_defaults_fall_back(self, db_session):
        org = await _org(db_session, {"election_eligibility": {"rules": "nonsense"}})
        me = await _member(db_session, org, "reg", member_class="operational", member_status="regular")
        r = await get_my_election_eligibility(db=db_session, current_user=me)
        assert len(r.kinds) == 4 and r.kinds[0].eligible

    async def test_it_agrees_with_the_secretarys_card_on_the_wait(self, db_session):
        # secretary = member with elections.manage stub as in test_member_voting_wait
        # theirs = await get_member_voting_eligibility(user_id=me.id, db=db_session, current_user=secretary)
        # mine = await get_my_election_eligibility(db=db_session, current_user=me)
        # assert [(o.meeting_kind, o.state, o.eligible_from) for o in theirs.outcomes] == [(k.meeting_kind, k.wait.state, k.wait.eligible_from) for k in mine.kinds]
```

Each commented test is written out with the assertions its comment names.

- [ ] **Step 2: Run to verify they fail**

Run: `cd backend && python -m pytest tests/test_my_election_eligibility.py -q`
Expected: collection error, `cannot import name 'get_my_election_eligibility'`.

- [ ] **Step 3: Add the four schemas to `schemas/election.py`.**

- [ ] **Step 4: Extract the per-kind wait block of `_member_voting_eligibility` into `async def _kind_wait_outcome(tier_svc, member, organization_id, rules, ranks_as, labels, today, kind) -> MemberWaitOutcome`, call it from `_member_voting_eligibility`, then add `get_my_election_eligibility` using the rules above.** No audit entry (a member reading their own standing); no logging of member data.

- [ ] **Step 5: Run to verify they pass, and that nothing existing moved**

Run: `cd backend && python -m pytest tests/test_my_election_eligibility.py tests/test_member_voting_wait.py tests/test_election_eligibility_rules.py tests/test_voter_type_rules.py -q`
Expected: all pass.
Run: `cd backend && python -m pytest tests/test_my_election_eligibility.py -m "not integration and not slow and not docker" --collect-only -q`
Expected: exactly the three `unit` tests collected.

- [ ] **Step 6: Static checks**

Run from repo root: `python3 scripts/check_endpoint_permissions.py --strict && python3 scripts/check_route_permissions.py --strict`
Run: `cd backend && black app/schemas/election.py app/api/v1/endpoints/elections.py tests/test_my_election_eligibility.py && isort app/schemas/election.py app/api/v1/endpoints/elections.py tests/test_my_election_eligibility.py && flake8 app/schemas/election.py app/api/v1/endpoints/elections.py tests/test_my_election_eligibility.py && mypy app/api/v1/endpoints/elections.py app/schemas/election.py`
Expected: clean. If a generated API reference or contract snapshot test lists endpoints (`pytest tests -k "contract or openapi" -q`), regenerate it the way that test's failure message says.

- [ ] **Step 7: Commit**

`git add backend/app/schemas/election.py backend/app/api/v1/endpoints/elections.py backend/tests/test_my_election_eligibility.py && git commit -m "Add a member's own typical election eligibility lookup"`

---

### Task 3: The card

**Files:**

- Modify: `frontend/src/types/election.ts` (add types beside `MemberVotingEligibility`)
- Modify: `frontend/src/services/electionService.ts` (add method below `updateMemberVotingEligibility`)
- Create: `frontend/src/components/member-profile/ElectionEligibilityCard.tsx`
- Test: `frontend/src/components/member-profile/ElectionEligibilityCard.test.tsx` (create)

**Interfaces:**

- Consumes: Task 2's response, snake_case; `MEETING_KIND_LABELS` and `MeetingKind` from `modules/elections/eligibilityRules`; `formatCalendarDate`; `getErrorMessage`.
- Produces:

```ts
export interface MyAttendanceCheck { mode: 'count' | 'percent'; met: boolean; attended?: number | null; considered?: number | null; required?: number | null; waived?: number | null; actual_pct?: number | null; min_pct?: number | null; period_months?: number | null }
export interface MyPositionEligibility { name: string; may_vote: boolean }
export interface MyMeetingKindEligibility { meeting_kind: MeetingKind; eligible: boolean; reason?: string | null; wait: MemberWaitOutcome; attendance: MyAttendanceCheck[]; requires_check_in: boolean; positions: MyPositionEligibility[]; other_items_may_vote: boolean }
export interface MyElectionEligibility { member_type_label?: string | null; type_since?: string | null; as_of: string; kinds: MyMeetingKindEligibility[] }

// electionService
async getMyEligibility(): Promise<MyElectionEligibility>   // GET /elections/me/eligibility

// component, no props
export const ElectionEligibilityCard: React.FC
```

(`MemberWaitOutcome` is the existing element type of `MemberVotingEligibility['outcomes']`; export it under that name if it is not already.)

Copy the card renders, exact:

- Heading `Election eligibility`; under it `As of {formatCalendarDate(as_of)}`.
- `Member type` / `Since` definition pair; `Not a voting member type` and `Not recorded` when absent.
- Per kind: `<h3>` with `MEETING_KIND_LABELS[kind]`, a badge reading `Eligible` or `Not eligible`.
- Wait line by `wait.state`: `waiting` → `Waiting period: you may vote from {date}`; `eligible` with a date or `waived` → `Waiting period: complete`; `never` → `Your member type does not vote at this meeting`; `no_rule` or `eligible` without a date → no line.
- Attendance line per check: count → `Attendance: {attended} of the last {considered} meetings. {required} are required.` (append ` {waived} waived.` when `waived > 0`); percent → `Attendance: {actual_pct.toFixed(1)}% over the last {period_months} months. {min_pct}% is required.`; none → `Attendance: none required`.
- `requires_check_in` and eligible → the check-in copy.
- Eligible → `Positions you can vote on`, a `<ul>` of every position then a final `All other items` row from `other_items_may_vote`; each row an icon (`Check` / `X` from lucide-react, `aria-hidden`) plus a visually hidden `can vote` / `cannot vote`.
- Not eligible → `reason` when present, then the ineligible copy; no list.
- Footer: the standing note in an `alert-info` box.
- Loading and error states mirror `VotingEligibilitySection` (spinner with `aria-busy`; `role="alert"` with `Failed to load election eligibility` fallback).
- Styling: `card`, `text-theme-*`, `badge` utilities; position list `grid grid-cols-2`; no new colours; status never by colour alone.

- [ ] **Step 1: Write the failing tests** (mock `../../services/api` as `VotingEligibilitySection.test.tsx` does; `beforeEach` does `getMyEligibility.mockReset()` then installs the default)

```ts
const kind = (
  over: Partial<MyMeetingKindEligibility>,
): MyMeetingKindEligibility => ({
  meeting_kind: "regular",
  eligible: true,
  reason: null,
  wait: { meeting_kind: "regular", state: "no_rule" },
  attendance: [],
  requires_check_in: false,
  positions: [],
  other_items_may_vote: true,
  ...over,
});
const regularMember: MyElectionEligibility = {
  member_type_label: "Regular",
  type_since: "2021-03-03",
  as_of: "2026-12-15",
  kinds: [
    kind({
      requires_check_in: true,
      positions: [
        { name: "President", may_vote: true },
        { name: "Chief", may_vote: true },
      ],
    }),
    kind({
      meeting_kind: "annual",
      eligible: false,
      reason: "Attended 4 of the last 12 meetings; 6 required to vote",
      attendance: [
        {
          mode: "count",
          met: false,
          attended: 4,
          considered: 12,
          required: 6,
          waived: 0,
        },
      ],
      other_items_may_vote: false,
    }),
    kind({
      meeting_kind: "bylaws",
      attendance: [
        {
          mode: "percent",
          met: true,
          actual_pct: 58.3,
          min_pct: 50,
          period_months: 12,
        },
      ],
    }),
    kind({ meeting_kind: "special" }),
  ],
};

it("shows a verdict for each of the four meeting kinds"); // headings: Regular business meeting, Annual meeting, Bylaws amendment, Special meeting; 3 "Eligible", 1 "Not eligible"
it("shows the attendance numbers when short"); // "Attendance: 4 of the last 12 meetings. 6 are required." and "You cannot vote on any position at this meeting."; no list inside the annual section
it("shows a percentage rule with its minimum"); // "Attendance: 58.3% over the last 12 months. 50% is required."
it("lists every position and the all-other-items row"); // within regular section: listitems President, Chief, All other items; each contains "can vote"
it("marks a position the member cannot vote on"); // Chief may_vote false -> within its listitem "cannot vote"
it("shows the check-in line only where required"); // text appears once
it("shows a pending waiting period with its date"); // wait {state:'waiting', eligible_from:'2027-06-10'} -> "Waiting period: you may vote from" + formatted date
it("always shows the standing note and the secretary line"); // both exact strings
it("renders a position name as text"); // name '<b>Chief</b>' -> getByText('<b>Chief</b>'), container.querySelector('li b') is null
it("reports a load failure"); // mockRejectedValue -> role alert
it("asks only for the signed-in member"); // expect(getMyEligibility).toHaveBeenCalledTimes(1); expect(getMyEligibility.mock.calls[0]).toEqual([])
```

Each is written out with the assertions its comment names.

- [ ] **Step 2: Run to verify they fail**

Run: `cd frontend && npx vitest run src/components/member-profile/ElectionEligibilityCard.test.tsx`
Expected: fails to resolve `./ElectionEligibilityCard`.

- [ ] **Step 3: Add the types and `getMyEligibility`.**

- [ ] **Step 4: Implement `ElectionEligibilityCard.tsx`** to the copy above; one `<section aria-labelledby>` per kind; dates through `formatCalendarDate`.

- [ ] **Step 5: Run to verify they pass**

Run: `cd frontend && npx vitest run src/components/member-profile/ElectionEligibilityCard.test.tsx`, then each test once alone with `-t` (Pitfall #28).
Expected: all pass both ways.

- [ ] **Step 6: Commit**

`git add frontend/src/types/election.ts frontend/src/services/electionService.ts frontend/src/components/member-profile/ElectionEligibilityCard.tsx frontend/src/components/member-profile/ElectionEligibilityCard.test.tsx && git commit -m "Add the member election eligibility card"`

---

### Task 4: Show it on the member's own profile

**Files:**

- Modify: `frontend/src/pages/MemberProfilePage.tsx`
- Test: `frontend/src/pages/MemberProfilePage.test.tsx`

**Interfaces:**

- Consumes: `ElectionEligibilityCard`; the page's existing `isSelf`; `useEnabledModules()` from `hooks/useEnabledModules` (a `null` set means every module is on).
- Produces: nothing new.

Placement: in the profile's main column, as the last card before the sidebar begins, so its length does not push the sidebar's short cards apart; rendered when `isSelf && electionsEnabled`. The existing `VotingEligibilitySection` line and its `canManageElections` gate are untouched.

- [ ] **Step 1: Write the failing tests** in `MemberProfilePage.test.tsx`, mocking the card module to a marker (`vi.mock('../components/member-profile/ElectionEligibilityCard', () => ({ ElectionEligibilityCard: () => <div data-testid="election-eligibility-card" /> }))`) and following the file's existing self / other-member and enabled-modules setups:

```ts
it("shows the election eligibility card on your own profile"); // viewer id === route id -> findByTestId present
it("does not show it on another member's profile, even to a secretary"); // elections.manage, different id -> queryByTestId null
it("does not show it when the Elections module is off"); // enabled modules configured without 'elections' -> null
it("shows a secretary both cards on their own profile"); // both present
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd frontend && npx vitest run src/pages/MemberProfilePage.test.tsx -t "election eligibility"`
Expected: the two "shows" tests fail on a missing test id.

- [ ] **Step 3: Render the card in `MemberProfilePage.tsx`** under the gate above, with a comment saying why it is self-only (the endpoint answers only for the caller).

- [ ] **Step 4: Run to verify they pass, then the frontend gates**

Run: `cd frontend && npx vitest run src/pages/MemberProfilePage.test.tsx src/components/member-profile`
Run from repo root: `npm run lint && npm run typecheck --workspace frontend`
Expected: all pass, zero errors.

- [ ] **Step 5: Phone-width check.** The profile page has an existing mobile e2e inventory entry; no new route is added, so no registry change. Run `cd frontend && npx playwright test src/e2e/mobile-accessibility.spec.ts --project=chromium -g "profile"` if that spec covers the profile route, and fix any new AA contrast or overflow finding.

- [ ] **Step 6: Commit**

`git add frontend/src/pages/MemberProfilePage.tsx frontend/src/pages/MemberProfilePage.test.tsx && git commit -m "Show members their election eligibility on their own profile"`

---

### Task 5: Document and open the pull request

**Files:**

- Modify: the Elections member-facing wiki page under `wiki/` that describes the member profile or voting (found with `grep -ril "voting eligibility" wiki docs | head`); add a short "Election eligibility on your profile" section: what it shows, that it reflects Election Settings defaults, that a specific election may differ.
- Add: `docs/superpowers/specs/2026-12-15-member-election-eligibility-card-design.md` and this plan.

- [ ] **Step 1:** Write the wiki section (prose only; no suite needed).
- [ ] **Step 2:** `git add wiki docs/superpowers && git commit -m "Document the member election eligibility card"`
- [ ] **Step 3:** Push the branch `feature/member-election-eligibility-card` and open a pull request whose Summary states: new member-only endpoint, new card, no migration, no permission change, no new dependency; and whose test plan lists the commands from Tasks 1 to 4.
