# Medical Supplies Module

EMS consumables — gauze, saline, epinephrine, glucometer strips — tracked as
**dated lots** rather than one flat count, on their own page rather than mixed
into the gear catalog.

Added 2026-08-16. **Off by default.**

> The deeper engineering reference lives in the source repository at
> [`docs/MEDICAL_SUPPLIES_MODULE.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/MEDICAL_SUPPLIES_MODULE.md).

## Why it is separate from the gear and uniform pages

The two supply lines answer different questions and are usually owned by
different people:

|                  | Gear and uniforms     | Medical Supplies             |
| ---------------- | --------------------- | ---------------------------- |
| Tracked by       | Individual unit       | Quantity and expiration date |
| Belongs to       | A named member        | The rig                      |
| Ends its life by | NFPA retirement clock | Being used, or expiring      |
| Typical owner    | Quartermaster         | EMS Supply Officer           |

Before the split the quartermaster's catalog filled with items they did not
order, the EMS officer had no page of their own, and — most importantly — there
was no permission that reached only their half.

## Enabling it

**Settings → Modules → Medical Supplies.** Off by default, so a department that
does not run EMS never sees the page.

With the module off, `/medical-supplies` reads **Medical Supplies is not
enabled** ("Your department has this module switched off. An administrator
can turn it on under Settings → Modules.") with no actions, and the Inventory
Administration overview drops the **EMS Supplies** card instead of naming it
as "EMS supplies" in its "Some inventory services did not respond" warning. Both treat the module gate's
403 `LB-ORG-002` as "switched off" through `isModuleDisabledError` in
`utils/errorHandling.ts`, so a page left open while the module is turned off
reads the same way _(2026-12-06)_.

> **If you are on a department created before 2026-08-16 and the toggle is
> missing**, you are on a build from that week. The setting existed in the
> schema and in onboarding but was not wired into the Settings page, so
> established departments got it defaulted off with no way to turn it on. Fixed
> the same week — update, and the toggle appears.

## Permissions

| Permission                 | Grants                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `inventory.view_medical`   | Read medical items, categories, lots, the expiring list and the summary                     |
| `inventory.manage_medical` | Create and edit medical items and categories; add, edit and delete lots; receive deliveries |

**Every medical route accepts either the domain permission or the broad
`inventory.view` / `inventory.manage`.** So:

- A department running **one** supply line is unaffected — the quartermaster
  reaches medical stock exactly as before, with no new grant needed.
- `inventory.*` still grants everything.
- A department that **splits** the job drops the two medical permissions from
  the quartermaster and appoints an EMS Supply Officer.

## The EMS Supply Officer role

A new system role (priority 55) holding the two medical permissions **plus the
whole `equipment_check.*` set** — both halves of the shelf-to-truck loop, since
stock is only useful if the same officer can put it on the apparatus checklist
and see what is expiring out there. Plus `apparatus.view`, `locations.view`,
and the baseline directory reads.

**It has no access to gear or uniforms.** That is the point of the role.

The **Apparatus Officer** role now states the medical permissions explicitly.
Nothing was widened — it already reached medical stock through the broad
`inventory.manage`; the role editor is simply honest about it now. It also
gained the `equipment_check.*` set its description had always promised.

> `equipment_check.*` was renamed `inventory.check_*` on 2026-08-31, with the
> stored grants migrated, so both roles now hold `inventory.check_view` /
> `.check_submit` / `.check_manage`.

## Pages

| Page                      | Route                          | Opens on                                                                                        |
| ------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------- |
| Medical Supplies          | `/medical-supplies`            | **What is expiring** — with an all-supplies tab, an add-supply form and a receive-delivery form |
| Medical Supply Categories | `/medical-supplies/categories` | Category management — add, edit, and delete (supplies in a deleted category are moved first)    |

The page opens on the expiring tab rather than the catalog because, for a
consumable with a shelf life, _"what am I about to lose"_ is the question that
brings someone to the page.

The headline tiles read **Expiring within 30 days** and **Low stock**
_(2026-09-29; the second was "Below reorder point", though it counts items at or
below it)_. A category's threshold reads "Low stock at _N_ or below, all supplies
together": it is compared with the whole category for the inventory officer's
work queue, while the tile and tab use each supply's own reorder point. A
search that matches nothing says **No matching supplies** rather than claiming
the catalog is empty.

### Receive delivery

Books a whole shipment as **one dated lot per item line** — item, lot number,
expiration, quantity — under a single received date. This is the usual way to
add stock to a lot-tracked item; the page's CSV import can also add lots.

**If one line fails validation, nothing is written.** Fix the line and resubmit
the whole delivery.

Each line is labelled **Line 1**, **Line 2**… for screen readers _(2026-09-30)_.

### Importing supplies from a CSV

Use **Import / export** on the Medical Supplies page (needs
`inventory.manage_medical` or `inventory.manage`). Its template requires **Name**
and **Category**; a category that does not exist yet is created as a medical
one, and a name a gear category already uses is refused. A row that fills
**Lot Number**, **Expiration Date** or **Received Date** records its Quantity as
a dated lot, added to the supply of that name when one is on file. **Kept on
Apparatus Only** marks a supply with no stock-room spare.

Inventory's own CSV import (`/inventory/import`, needs `inventory.manage`) also
takes supplies, and its sample includes common ones: airway, bleeding control
and trauma, dressings, diagnostics and infection control. Neither template
includes **medications**, which vary by protocol and include controlled
substances. The Inventory import works differently:

- **The Category cell is a name**, matched against categories you have already
  created. The sample uses generic names (_Airway & Breathing_, _Bleeding
  Control & Trauma_, _Dressings & Bandages_, _Diagnostics_, _Infection
  Control_); rename them in the file to match yours. A name that matches nothing
  still imports the row **with no category**, and an uncategorized item reads as
  gear rather than medical. Each such row is listed as a warning.
- **"Item Type" is checked and then ignored** — an item's type comes from its
  category.
- **"Also Called" carries alternate names.** Put them in one cell, separated by
  semicolons or commas (`BVM; Ambu bag`); they become the item's "Also called"
  names, which the checklist matcher looks through when linking a checklist
  item to inventory. Blank and repeated names, and the item's own name, are
  dropped. A row with more than 10 names, or a name over 100 characters, is
  refused and reported rather than trimmed.
- **It carries no lots.** Add lot numbers and expiration dates afterwards
  (for example through **Receive delivery**); nothing is flagged as expiring
  until a supply has dated lots.

## Where a supply is kept, and the trucks

A supply records its **room and storage area** (the **Where it is** dialog adds
every apparatus and compartment that carries it). The list sorts, filters by
location and retires several supplies at once (**Retire selected**).

Ready stock is **shelf plus trucks**, so Low stock, the alert email and automatic
reorder see the whole department's holding. **Kept on apparatus only** is for
equipment with no shelf spare, such as a cardiac monitor: its shelf counts as
zero and it is left out of Receive delivery. Next expiry and the Expiring tab
include truck stock and say where each unit is. Details: the module doc
[`MEDICAL_SUPPLIES_MODULE.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/MEDICAL_SUPPLIES_MODULE.md#stock-on-the-apparatus-2026-10-16).

## On-hand comes from the lots

<!-- video: 8ad-reorder-alert-vertical.mp4 -->

> **Short:** [Why Your Reorder Alert Never Fired](https://www.youtube.com/shorts/jjpDExMBOO0)

<!-- /video -->

For any item that has lots, on-hand is the sum of its **in-date** lots — not the
`quantity` field.

- **Expired lots count as zero.** The equipment-check swap refuses them, so
  counting them would hide exactly the shortage most in need of ordering.
- **"On hand" is not editable on a lot-stocked item.** The field is replaced by
  the lot figure and a pointer to **Receive delivery**. (Until 2026-08-17 it was
  an editable box that wrote a value nothing displayed — you could change it,
  get a success toast, and watch the number stay put.)
- **The item page's Stock Lots panel counts the same way** _(2026-09-30)_. It
  used to total expired lots as ready units, disagreeing with this page; it now
  counts in-date lots only and shows "· _N_ expired" beside them.
- **A retired item's lots drop out** of the expiring list, the summary counts
  and the supply-expiry email _(2026-09-30)_.
- **The main dashboard's Low stock widget** counts gear only, and reads in-date
  lots for an item that has them _(2026-10-11)_.

## Alerts

Low-stock and expiring-supply alerts reach both the gear officer and the EMS
officer. **NFPA retirement alerts stay with the gear officer** — that is
structural PPE and has no medical analogue.

_(2026-10-05)_ The weekly supply email is now titled **Supplies to Replace**: it
covers expiring items, items a crew reported used or pulled, and positions
counted below target, and its subject counts each kind separately. The deployed
tables' **Expires** column is **Status** ("Restock reported", "Short — 2 of 4
aboard", or the expiry date with days left). Low-stock says "at or below reorder
point" and the NFPA email "approaching or past". Medical-only managers can no
longer edit an item whose category was reclassified out of their domain mid-edit
(the domain is re-checked under the lock), and maintenance cannot be completed
as `RETIRED`: use the retire action.

**Each recipient group receives only the rows it is allowed to see.** Someone
holding both grants receives **one** complete email rather than two partial
ones. These alerts are **email only** — an earlier version of this page
mentioned a text-message version; SMS is reserved for the `SmsAlert` allowlist,
which names neither _(corrected 2026-10-04)_.

> Two defects here are worth knowing about if you are upgrading from before
> 2026-08-16. First, **these alerts had never been delivered at all** — the
> recipient lookup referenced a column that does not exist, so every send failed
> silently. Second, the fix that widened the audience initially sent EMS
> officers the full gear table; mailing the data is the same disclosure as
> serving it, so recipients are now grouped by what they may actually see.

## Recalls _(2026-10-23)_

A recall is recorded against a **supply and a lot number**
(`inventory_lot_recalls`, guarded migration `3d67883cd461`), so it reaches
shelf lots, units already on an apparatus and later deliveries of the same lot.
While it is active the units are not stock (on hand, Low stock, the low-stock
email, reorder, truck figures), cannot be swapped onto a truck, and are listed
first on the **Expiring** tab marked **Recalled**. Record one from **Find a
lot** on that tab; the **Recalled lots** panel shows what is still to pull and
lifts a recall with a required note. Both are audited, and a second active
recall of the same lot is refused under a row lock. Full detail in
[`docs/MEDICAL_SUPPLIES_MODULE.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/MEDICAL_SUPPLIES_MODULE.md#recalls-2026-10-23).

## Naming

The gear side is **Inventory**, administered from **Inventory Administration** and
**Quartermaster**. Their screens keep the vocabulary a quartermaster uses:

| Screen             | Label                        |
| ------------------ | ---------------------------- |
| Catalogue          | **Inventory**                |
| Administration hub | **Inventory Administration** |
| Handing gear out   | **Quartermaster**            |
| A member's own kit | **My Issued Gear**           |
| Member requests    | **Gear Requests**            |
| Multi-item issue   | **Gear Kits**                |

The module was briefly called "Gear & Uniforms" outright, when that was all it
held; it now covers EMS supplies on the same catalog, so the area carries the
category name and the gear language stays on the gear screens.

**Routes and table names are unchanged**, so no existing link, bookmark or
integration breaks.

## Edge cases

| Scenario                                                  | Behavior                                                                                                                                                                                                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EMS officer opens a **gear** item by its id               | **404, not 403.** To an officer scoped to medical stock that item does not exist, and a 403 would confirm the id is real                                                                                        |
| Gear listings                                             | Exclude medical-domain items and categories, and vice versa                                                                                                                                                     |
| Clearing an item's category                               | Refused. An explicit null used to clear the column and strand the item as uncategorized — invisible to this page's filter, visible in the gear page's uncategorized rows, with no way back _(fixed 2026-08-16)_ |
| Every lot for an item has expired                         | On hand reads **zero**, not the item's stale quantity                                                                                                                                                           |
| Module toggled off after data exists                      | The page becomes unreachable; **no data is deleted**. Items keep their type and reappear when it is turned back on                                                                                              |
| Department has an EMS officer but no apparatus checklists | Harmless — the role holds the permissions; nothing forces a checklist to exist                                                                                                                                  |

## Upgrading

Two migrations, both in the 2026-08-16 chain:

- `20260816_0004` adds the `medical` item type.
- `20260816_0005` backfills **existing** organizations — seeds only materialize
  at organization creation, so this creates the EMS Supply Officer position,
  adds the medical grants to the positions that seed with them, and gives the
  Apparatus Officer the `equipment_check.*` set. It is idempotent, skipping
  rows that already hold a grant.

## Related

- [Inventory (gear)](Module-Inventory)
- [Role System](Role-System)
- [Apparatus](Module-Apparatus)
- [Recent changes, Aug 16–17](Recent-Changes-2026-08#recent-changes-august-1617-2026)
