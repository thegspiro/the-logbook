# Out-of-Service Rigs on Shifts, and Repairs From Failed Checks — Design

_2026-12-29. Item 1 + 2 of the second module-connections pass. Approach and
design approved by the owner on 2026-12-29 ("Offer the repair and
out-of-service buttons, sounds right")._

## Intent

A crew should not find out at roll call that their engine is in the shop, and
a broken item found on an equipment check should not sit behind a flag with
nobody fixing it. Two connections that do not exist today:

- **Apparatus → Scheduling.** A shift can name a rig (`Shift.apparatus_id`)
  and the schedule already reads that rig for seat counts, but nothing on a
  shift looks at the rig's status. (Apparatus events consult the rig's status
  and deliberately not shifts — the opposite direction, unchanged here.)
- **Equipment checks → Apparatus maintenance and status.** A failed check
  raises `Apparatus.has_deficiency` and sends the failure alert. An item can be
  marked `out_of_service` on the check, but the rig's status never changes and
  no maintenance record opens.

## Goals

1. While a shift's rig is in a status whose `is_available` is false ("cannot
   respond to calls" — the department's own status list, so Out of Service,
   In the Shop, or any custom one), the schedule, the shift's page and the
   sign-up screen show a warning naming the rig, the status, since when, and
   the reason, e.g. "Engine 1 is Out of Service since Dec 28: pump leak".
2. When a rig moves **into** such a status from an available one, members with
   `scheduling.manage` get one email listing that rig's shifts starting in the
   next 14 days, each linked.
3. A failed check's page, and the failure alert email, offer two actions to a
   reader allowed to take them, both prefilled from the check:
   - **Open a repair** — creates an `ApparatusMaintenance` record on that rig,
     its description listing the failed and out-of-service items, linked back
     to the check, with the department's chosen repair type.
   - **Take the rig out of service** — the existing status change, with the
     status preselected and the reason prefilled from the failed items.
4. A department picks its repair maintenance type once, in the apparatus
   settings.

## Non-goals

- Blocking sign-up or seating on a rig that cannot respond. The department may
  run a reserve rig in its place; this warns, it does not block.
- Moving shifts to another rig.
- Any email when a rig returns to service; the warnings simply stop showing.
- Opening a repair or changing status automatically. A person decides
  (owner, 2026-12-29).
- Changing when the deficiency flag clears: still only when a later check
  passes with no open finding (EC2-20), not when the repair is completed.

## Anti-goals

- A maintenance list filling with one record per short count of consumables.
- An engine pulled from service by a mis-tapped check.
- A warning that tells a member less than the rig board already shows them, or
  more (the status reason is shown on the rig board to `apparatus.view`
  holders today; a shift viewer without it must not get more than name,
  status and since — see "Left to the builder").

## Approaches

- **A. Offer both actions, one tap each (chosen).** A person decides; the cost
  is one tap.
- B. Always open a repair on a failed check. Rejected: failures include short
  consumable counts, which would bury real repairs.
- C. Open a repair and let an out-of-service item change the rig's status
  automatically. Rejected: riskiest, a mis-tapped check pulls an engine.

## Decided

- Warn on `ApparatusStatus.is_available == false`, not on a status name.
- Schedulers' email: recipients hold `scheduling.manage`; window 14 days from
  the change; sent only on the available → unavailable transition, so moving
  between two unavailable statuses sends nothing.
- Button permissions follow the existing endpoints: "Open a repair" needs
  `apparatus.maintenance`, `apparatus.edit` or `apparatus.manage`; "Take the
  rig out of service" needs `apparatus.edit` or `apparatus.manage`.
- A repair opened from a check carries a link to that check (new nullable
  column on `apparatus_maintenance`, migration).
- The repair type is a per-department setting; with none set, "Open a repair"
  asks for a type on the form rather than failing.

## Left to the builder

- Where the warning comes from: a field computed server-side on the shift
  responses (Pitfall #29 — the screen reports what the backend decided).
- Whether the reason is shown to every shift viewer or only to `apparatus.view`
  holders; default to the narrower one.
- Which check record the link points at (`ShiftEquipmentCheck` and the
  standalone check share the submission path) and the deep link in the email.
- The email's idempotency: the status-change commit is the single trigger; a
  retried request that does not change status sends nothing (Pitfall #36).
- Email is email-only (Pitfall #18); no SMS.
