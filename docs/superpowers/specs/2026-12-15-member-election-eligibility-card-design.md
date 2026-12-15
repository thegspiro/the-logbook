# Member election eligibility card — design

Date: 2026-12-15
Status: approved by owner 2026-12-15
Mockup: https://claude.ai/artifact/J9oZaKK4vfF1Eg1su9ZgBt

## Intent

A member should be able to open their own profile and see, without asking
anyone, whether they can typically vote at each kind of meeting and on which
positions, and why not when they cannot. Everything shown comes from the
voter eligibility defaults the secretary sets in Election Settings. It is
deliberately not tied to any one election, because a specific election can
carry its own rules, exceptions and overrides.

## Goals

- A read-only "Election eligibility" card on the member's own profile.
- One block per meeting kind: regular business meeting, annual meeting,
  bylaws amendment, special meeting.
- Each block gives a verdict (Eligible / Not eligible) as of today in the
  department's timezone, and the facts behind it: waiting period, and
  meeting attendance with numbers (attended, counted, required, or the
  percentage and the minimum) whether the member passes or fails.
- Each eligible block lists every position the secretary has given its own
  voter types in that kind's defaults, marked can / cannot vote, plus one
  "All other items" row judged by the default voter types.
- An ineligible block shows one line ("You cannot vote on any position at
  this meeting") instead of a list of crosses.
- A line when that kind's defaults require checking in at the meeting.
- A standing note: this is typical eligibility, a specific election may
  differ, reach out to the secretary with questions.

## Non-goals

- Eligibility for a particular election (the ballot and the secretary's
  eligibility roster already answer that).
- Officers viewing another member's card. The secretary keeps the existing
  "Voting eligibility" card, unchanged.
- Any change to how eligibility is set, stored or enforced.
- Collapsing the position lists (the owner approved the full-length card).

## Anti-goals

- The card disagreeing with what a real ballot does under the same rules.
- A member being able to read anyone else's eligibility.
- Showing a member the secretary's private override reason text.

## Constraints

- No schema change, no migration, no new setting, no new permission.
- Existing endpoints, response shapes and the secretary's card are not
  modified.
- No CHANGELOG.md entry (the file is closed to new entries).

## Approaches

1. New member-only read path plus a new card (chosen). A new lookup that
   always answers for the signed-in member, built on the same judging
   helpers the ballot check uses. Nothing existing changes.
2. Open the existing secretary lookup to the member. Less code, but it
   changes who may call an existing secretary-only endpoint, and its
   response carries override reasons. Rejected.
3. Compute in the browser from Election Settings. Members cannot read
   those settings, and a second copy of the rules would drift from the
   ballot. Rejected.

## Design

### Backend

- New endpoint `GET /elections/me/eligibility` in
  `backend/app/api/v1/endpoints/elections.py`. Any authenticated active
  member; takes no member id, so it can only ever answer for the caller.
  Organization-scoped through the caller.
- New response schemas in `backend/app/schemas/election.py`:
  member type label, date the member became that type, `as_of` date, and
  one entry per meeting kind with `eligible`, the binding waiting-period
  outcome (state, months, eligible-from date), a list of attendance
  checks (mode, attended / considered / required / waived for count rules;
  actual and minimum percent and period for percent rules; `met`),
  `requires_check_in`, and `positions` (name, `may_vote`) ending with the
  "all other items" row.
- The verdict per kind is `type_rules_reason(...) is None` under that
  kind's defaults from `election_defaults`, so it is the ballot's own
  answer. The attendance numbers are read with the same
  `MembershipTierService` tallies `attendance_reason` uses. A small
  helper is added in `backend/app/services/voter_rules.py` that returns
  those tallies as data for both pass and fail; `attendance_reason` is
  left as it is, and a test pins that the two agree.
- Position rows come from that kind's `position_voter_types` and
  `default_voter_types`, matched to the member with the same voter-type
  match the ballot uses.
- A secretary's waiting-period waiver or corrected start date is honoured
  in the verdict (it is part of the member's standing); the reason text is
  not returned.
- Reads only; no audit entry, no logging of personal data.

### Frontend

- New `frontend/src/components/member-profile/ElectionEligibilityCard.tsx`
  using the existing `card` styles and theme tokens, matching the mockup.
- Rendered in `frontend/src/pages/MemberProfilePage.tsx` only when the
  viewer is looking at their own profile and the Elections module is
  enabled. A secretary on their own profile sees both cards.
- New `electionService.getMyEligibility()` and types in
  `frontend/src/types/election.ts`.
- Loading and error states follow the existing voting eligibility card.
  Icons carry text equivalents; colour is never the only signal.

### Tests

- Backend (pytest, alongside `test_member_voting_wait.py`): eligible
  regular member; attendance short with the right numbers; attendance met
  with numbers; percent-mode rule; administrative member limited by
  position voter types; a type that may not vote; waiting period pending
  and waived; kind without its own defaults falls back to regular;
  endpoint cannot be pointed at another member; agreement between the new
  tallies helper and `attendance_reason`.
- Frontend (vitest): card renders each state from the mockup; shown on
  own profile only; hidden when Elections is disabled; error state.

## Left to the builder

- Exact schema and helper names, following the surrounding code.
- Whether the card sits in the profile's main column or sidebar, chosen
  for where its length reads best at phone and desktop widths.

## Deployment

Code-only. No migration and no configuration change; ships with a normal
update on both the Unraid and AWS instances. Rollback is reverting the
commit.
