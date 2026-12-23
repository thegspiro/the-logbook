# Platoon Scheduling — Admin Setup Guide

A task-oriented walkthrough for turning on and running **platoon-based
scheduling**. For the design/reference detail (data model, migrations, offset
math), see [Scheduling Module → Platoon Rotations](../wiki/Module-Scheduling.md#platoon-rotations).

Platoon scheduling is **opt-in** and **off by default**. When it's off, the
Scheduling module works exactly as it always has — none of the steps below
affect departments that don't use platoons.

---

## When to use platoons

Use platoons if your department staffs by rotating crews (A/B/C, or
"shifts"/"groups"/"colors") that each work the same repeating cycle offset from
one another — e.g. a 24/48 where one of three platoons is on duty each day. If
you instead build each shift's roster ad hoc, you don't need platoons.

---

## Step 1 — Enable platoons for your department

1. Go to **Administration → Scheduling Administration → General**
   (`/scheduling/admin/settings/general`).
2. Turn on the platoon option. This sets
   `org.settings["scheduling"]["platoons_enabled"] = true`.

Once enabled, platoon badges, the per-shift hold-over roster, and platoon-aware
generation appear in the module.

> **While platoons are off**, the settings list does not offer a Platoons
> section, and a link straight to `/scheduling/admin/settings/platoons` shows
> **General** — marked current — under a breadcrumb that still reads
> "Platoons", with nothing saying why. That is the deliberate fallback
> (workflow review W36-4, left open as a copy choice): turn the toggle on in
> General and the section appears.

## Step 2 — Assign each member to a platoon

Platoon membership is a standing, person-level attribute (`users.platoon`) — a
member is "on A platoon" until you change it, and the schedule is built from
that.

You have three ways to assign it:

1. **Department Platoon Overview** (`/scheduling/admin/platoons`, a card on
   **Administration → Scheduling Administration**, and linked from
   **Scheduling Administration → Settings → Platoons**): see every
   platoon and its members at a glance, select any number of members, and
   **bulk-assign** them to a platoon (or clear it) in one step. Best for initial
   setup and shuffling crews. The target platoon is chosen in the **Platoon to
   assign** select beside the "N selected" count.
2. **Scheduling Administration → Settings → Platoons** (`/scheduling/admin/settings/platoons`):
   an inline list with a per-member dropdown — handy for quick one-off edits.
3. **One member at a time:** the **Platoon** field on **Add Member** and on the
   member's edit page.

Leave a member's platoon blank if they aren't part of the rotation (e.g. admin
staff) — they simply won't be generated into platoon shifts.

> Members can see their own platoon on their profile / assignments view, so they
> know which rotation they're on.

## Step 3 — Generate the rotation

When you generate shifts from a rotation, each platoon runs the same cycle
offset by `i × cycle_length / num_platoons` days, so exactly one platoon is on
duty per day. Validated offsets for the common presets:

| Rotation      | Cycle | Platoons | Offsets (days) |
| ------------- | ----- | -------- | -------------- |
| 24/48         | 3     | 3        | 0, 1, 2        |
| Kelly (9-day) | 9     | 3        | 0, 3, 6        |
| 48/96         | 6     | 3        | 0, 2, 4        |

The generated shifts reflect each platoon's **actual makeup**: a member on
approved leave during the window is omitted from the shifts they'd otherwise
staff. The responsible platoon is recorded on each shift (`shifts.platoon`).

**Read the result, not just the count** _(2026-09-29)_. Generation will leave a
**driver seat empty** rather than seat a platoon member who lacks the
apparatus's EVOC level. The message after **Generate** now says so — a red notice that
stays eight seconds: "One driver seat was left unfilled: …" (or "N driver seats
were …"), naming each. Until this date it showed only "Generated N
shifts", so the empty seat was discovered on the night. Fill it from the
shift's hold-over roster, or record a driver exception.

Re-running a range you already generated is safe: dates already on the
schedule are skipped. The result then reads "No new shifts. Dates already on
the schedule are skipped, as are dates outside the pattern's own start and
end." (it used to say "Generated 0 shifts").

## Step 4 — Day-to-day: filling gaps and holding over

A shift made by a platoon pattern has a **hold-over roster** on its detail view:
every active member of the shift's platoon, labelled **On shift**, **Available**,
**On leave** or **Time off**. Officers who can assign members, and the shift's
own officer, use it to cover a gap or hold somebody over.

**Probationary members count** _(2026-10-03)_. The platoon roster, like shift
eligibility, used to take only members whose status was exactly `active`, so a
probationary firefighter on A platoon never appeared on A's roster and was
refused on assignment as "no longer active". Probationary now counts as active
throughout scheduling.

- Click **Assign** next to an **Available** member to add them to the shift in one step.
- Approving a member's leave automatically **cancels** their conflicting
  generated shifts, so the roster stays accurate after the schedule is built.

---

## Turning platoons back off

Set the toggle off (or `platoons_enabled = false`). The platoon fields, badges,
and roster stop appearing and generation ignores platoons. Existing
`users.platoon` / `shifts.platoon` values are preserved (harmless while
disabled) so you can turn the feature back on later without re-assigning
everyone.

---

## Troubleshooting

If platoon fields don't appear or a generated rotation produces empty shifts,
see
[TROUBLESHOOTING.md → Platoon Rotations (Person-Level)](./TROUBLESHOOTING.md#platoon-rotations-person-level-no-platoon-fields-or-generated-shifts).
The usual causes are: the toggle is off, members have no platoon assigned, or
the intended crew is on approved leave for the window.
