# Department Storefront Module

An optional store for department merchandise — job shirts, coins, patches,
Class B uniforms — with ordering windows, per-member limits, personalization,
and payment tracking.

The one thing to understand before anything else: **The Logbook never takes a
payment.** There is no checkout, no card form, and no money moves through this
application. The store records what members ordered and what they owe; the
money moves through whatever the department already uses — Venmo, PayPal, Cash
App, Zelle, cash, a check, or payroll deduction. The store's job is to make
that settlement fast to record and hard to lose track of.

This is a deliberate scope boundary, not a missing feature. Volunteer
departments generally cannot become card processors, and holding member card
data would drag the whole deployment into PCI scope for the sake of selling
forty job shirts a year.

---

## Contents

1. [Where it lives](#where-it-lives)
2. [Permissions](#permissions)
3. [Data model](#data-model)
4. [Order windows](#order-windows)
5. [Order lifecycle](#order-lifecycle)
6. [Payments](#payments)
7. [PayPal reconciliation](#paypal-reconciliation)
8. [Product photos](#product-photos)
9. [Personalization](#personalization)
10. [Notifications](#notifications)
11. [Exports](#exports)
12. [Design decisions worth knowing](#design-decisions-worth-knowing)

---

## Where it lives

<!-- video: 13-store-01-setup.mp4 -->
<!-- /video -->

| Path                     | Page                                                            | Permission          |
| ------------------------ | --------------------------------------------------------------- | ------------------- |
| `/store`                 | Member storefront — browse the open window, build a cart, order | `storefront.view`   |
| `/store/orders`          | My Orders — status, balance, payment buttons                    | `storefront.view`   |
| `/inventory/admin/store` | Quartermaster console (four areas; links use `?tab=`)           | `storefront.manage` |
| `/store/admin`           | Redirects to `/inventory/admin/store`, for bookmarks            | —                   |

**At a Glance** opens Overview, **Selling** contains Order Windows and
Catalog, **Orders & Payments** contains Orders and Payments, and
**Store Settings** opens Settings.

**Backend:** `app/api/v1/endpoints/storefront.py` (routes),
`app/services/storefront_service.py` (business logic),
`app/services/storefront_notification_service.py` (email),
`app/utils/storefront_payments.py` (payment links and option building),
`app/models/storefront.py`, `app/schemas/storefront.py`.

**Frontend:** `frontend/src/modules/storefront/`.

Like every module, availability is per-organization via `enabled_modules` in
organization settings. Separately, `StoreSettings.is_enabled` takes the
member-facing store offline without hiding the admin screens — so a
quartermaster can close the shop for a rebuild while still working the orders
already placed.

---

## Permissions

| Permission          | Grants                                                      |
| ------------------- | ----------------------------------------------------------- |
| `storefront.view`   | Browse the store, see your own orders                       |
| `storefront.order`  | Place orders                                                |
| `storefront.manage` | Catalog, windows, other members' orders, payments, settings |

`GET /api/v1/store/permissions` returns all three as booleans so the UI can
hide what the user cannot do rather than letting them discover it via a 403.

---

## Data model

Ten tables, all prefixed `store_`:

| Table                    | Holds                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `store_settings`         | One row per organization: identity, payment config, pricing, notification prefs        |
| `store_products`         | Catalog items                                                                          |
| `store_product_variants` | Sizes/colours (the UI calls them **options**), each with its own price delta and stock |
| `store_product_images`   | Uploaded photos (binary, `MEDIUMBLOB`)                                                 |
| `store_order_windows`    | Ordering periods                                                                       |
| `store_window_products`  | Which products a window offers, when not "all"                                         |
| `store_orders`           | Member orders                                                                          |
| `store_order_items`      | Line items, with pricing snapshotted at order time                                     |
| `store_order_events`     | Per-order timeline (status changes, payments, messages)                                |
| `store_payment_events`   | Payments a provider reported, and what we did about each                               |

Every table carries `organization_id` and every by-id query filters on it.

Line items **snapshot** product name, variant label, and unit price at order
time. Catalog rows get renamed and repriced between windows, and a receipt has
to keep saying what the member actually bought and paid.

Order numbers are `ORD-YYYY-NNNN`, allocated per organization. Allocation
retries on an `IntegrityError` inside a `SAVEPOINT`, so two members checking
out in the same second get distinct numbers rather than one of them getting a 500.

---

## Order windows

<!-- video: 13-store-03-windows.mp4 -->
<!-- /video -->

<!-- video: 13-store-09-open-banner.mp4 -->
<!-- /video -->

<!-- video: 13d-close-the-window-vertical.mp4 -->

> **Short:** [Close a Window, Get Your Vendor Order](https://www.youtube.com/shorts/_LgUjYDsIu8)

<!-- /video -->

A window is an ordering period. Statuses: `draft` → `scheduled` → `open` →
`closed` → `fulfilled`, plus `cancelled`.

**Opening and closing times.** A window with an opening time is `scheduled`;
one without is a `draft`. Setting or clearing the opening time on an edit
moves a window between those two, as creating it does. An open or closed
window keeps its status whatever is edited (W67b-16). With "open
automatically" and "close automatically" on (`auto_open`, `auto_close`), a
job checks every 15 minutes and moves the window at its times.

The closing time of a window set to close automatically is also checked
wherever ordering is offered, so the 15-minute job is not a grace period
(W67b-15):

- The member storefront stops offering the window at its closing time, and an
  order placed against it is refused.
- The admin dashboard keeps showing it until the job closes it.
- Such a window cannot be opened again while its closing time is in the past.
  Opened, it would be closed again within 15 minutes, and members would be
  told ordering opened and then closed. Move the closing time later first.
- The job does not open a scheduled window whose closing time has already
  passed; it stays scheduled for an officer to reschedule.

With "close automatically" off, an officer closes the window, and until then
its closing time is only what members were told: orders are still taken.

More than one window can be open at once. The member storefront opens on the
one closing soonest (undated windows sort last) and offers a switcher for the
rest, so a department can run "Fall Apparel" and "Class B Uniforms"
concurrently without either hiding the other.

A window either offers the whole active catalog (`include_all_products`) or an
explicit subset via `store_window_products` — which is how the "Class B
uniforms only" window works without archiving everything else.

Closing a window is what turns a pile of orders into a purchase order. The
window summary (`GET /store/windows/{id}/summary`) rolls up order count,
distinct members, gross sales, collected, and outstanding, plus **two**
separate breakdowns:

- `size_totals` — quantity per product and option, merged across members. This
  is the purchase order.
- `tallies` — the same lines split out by personalization text. This is the
  embroidery list.

They are separate because on a personalized product every line carries a
different name, so a single personalization-aware grouping degenerates into one
row per order and cannot answer "how many larges?" — the spreadsheet this
module exists to replace.

Those rollups are computed in SQL (`GROUP BY` with `func.sum` and `case`), not
by summing in Python over a page of results. An earlier version paged at 200
and silently under-reported any window larger than that.

---

## Order lifecycle

<!-- video: 13-store-05-orders.mp4 -->
<!-- /video -->

<!-- video: 13f-two-statuses-vertical.mp4 -->

> **Short:** [Paid But Not Ordered — Why Two Statuses](https://www.youtube.com/shorts/j10wDL0p8dk)

<!-- /video -->

<!-- video: 8fc-cancelling-an-order-vertical.mp4 -->

> **Short:** [Cancel an Order That Won't Be Filled](https://www.youtube.com/shorts/p_u-DrHMM1E)

<!-- /video -->

**Fulfillment status** (`store_orders.status`): `submitted`,
`awaiting_payment`, `paid`, `ordered`, `ready_for_pickup`, `fulfilled`,
`cancelled`.

A **shipped order** goes through the same statuses, with shipping wording
wherever one order is shown or emailed (W67b-18): `ready_for_pickup` reads
"Ready to ship" and `fulfilled` reads "Shipped". Lists that mix pickup and
shipped orders keep the general labels.

**Payment status** (`store_orders.payment_status`): `unpaid`,
`pending_verification`, `partial`, `paid`, `refunded`, `waived`.

These are deliberately separate axes. A member can pay for a shirt that has not
been ordered from the vendor yet, and a shirt can be sitting on the shelf ready
for pickup while the member still owes for it. Collapsing them into one status
would force a false ordering on two independent things.

**A checkout sent twice places one order** _(2026-12-24)_. `POST /store/orders`
takes an optional `clientRequestId` (8 to 64 letters, digits, `-` or `_`),
stored on the order and unique per member. A repeat returns the order already
placed: no second order, no second stock change, email or audit entry, even if
the window has closed or the last unit has gone since. The browser repeats the
id only while an earlier attempt has no answer. Cancelling an order clears its
id, so the same checkout sent after a cancel is a new order.

**Which status changes staff can make** (owner decision, W67b-4, 2026-11-14).
`POST /store/orders/{id}/status` and its bulk sibling apply these rules:

- **Forward moves** are allowed, subject to the payment policy's gate.
- **Backward moves** are corrections, allowed only among `ordered`,
  `ready_for_pickup` and `fulfilled`. Leaving `fulfilled` clears the
  fulfilled date, who fulfilled it and each item's fulfilled quantity.
- **`submitted`, `awaiting_payment` and `paid`** describe money, so an order
  never moves back into them. Nor can a settled order be set to `submitted`
  or `awaiting_payment`.
- **Setting the status an order already has** does nothing: no timeline entry
  and no email.
- **`cancelled`** is still accepted, but goes through the cancel path, so the
  order gets its cancel date, reason, cancellation notice and timeline entry.
  A cancelled order cannot change status.

A refused move answers 400 with the reason. The bulk endpoint skips the order
and reports why.

**The admin order dialog** (`OrderDetailModal`, W67b-3 and W67b-5,
2026-11-14) shows the delivery choice, the shipping address (only for a
shipped order), the member's notes, and the subtotal, tax, shipping and
discount lines (`OrderDeliveryDetails`); **My Orders** shows the same to the
member. Its **Change status** list offers Awaiting payment through Fulfilled
and the server refuses what the rules above forbid. A **Cancel order** section
calls `POST /store/orders/{id}/cancel` with an optional reason (shown to the
member) and emails the member; the confirmation names any money already
recorded, which cancelling does not refund. A cancelled order's dialog then
offers **Refund** and nothing the server would refuse.

A cancelled order keeps `balance_due = total - paid` on the record; every
screen reads it as owed by nobody. The dialog and **My Orders** always did,
and since 2026-12-20 the admin **Orders** list (`StoreOrdersTab.tsx`) leaves
the "$… due" off a cancelled row as well as its **Mark paid** button.

**A member's own cancel** (`POST /store/orders/mine/{id}/cancel`, W67b-2,
2026-12-22) is refused once money is in: a recorded payment, a reported one
awaiting verification, or a provider payment matched to the order but not yet
applied. Staff can still cancel such an order. Every member cancel tells the
store's managers in the app and by email. Cancelled orders with
`amount_paid > 0` are an attention item on the admin hub, which opens
`GET /store/orders?cancelled_with_money=true`.

**Cancelling and fulfilling a window** (W67b-12, 2026-11-21):

- **Cancelling a window** (`POST /store/windows/{id}/cancel`, `storefront.manage`;
  the Windows tab's **Cancel window** button since 2026-12-12, #5180) cancels
  every order still open in it, each with the
  reason "The order window was cancelled" and a notice to the member. It is
  refused while any of those orders has money recorded or a payment report
  waiting, naming them; refund or settle those first. A fulfilled window is
  refused ("A fulfilled window cannot be cancelled"); an already-cancelled one
  is returned unchanged. It takes checkout's locks (store settings, then the
  window, through `_lock_window`), locks the open orders, and cancels the
  window and all of them in one transaction; notices go out after the commit.
- **Deleting a window** (`DELETE /store/windows/{id}`, `storefront.manage`;
  the Windows tab's **Delete** button since #5180) is allowed only for a window
  that never took an order, counting cancelled orders. Otherwise it is refused
  with "This window already has orders — cancel it instead of deleting". The
  check is a locking read under the same window lock, so a checkout cannot slip
  an order in between.
- **Which button the tab shows** comes from the window list's `has_orders`
  (any order, cancelled ones included), not `order_count`, which leaves
  cancelled orders out: **Cancel window** for a window with orders that is not
  cancelled or fulfilled, **Delete** for one with none.
- **Checkout re-checks the window under its lock** (#5180). `_price_lines`
  reads the window's status again after locking it and refuses an order if the
  window stopped being open while the order waited. `report_payment` now locks
  its order, as `record_payment` already did.
- **A window is marked fulfilled** only when it is closed and every order in
  it is fulfilled or cancelled.
- **Payment reminders** never go out for an order in a cancelled window.
- **The "placed with the vendor" notice** goes, under pay-before-vendor-order,
  only to members whose orders were settled and so went into the order
  (W67b-11).

**Prices and payments that cannot go wrong** (W67b-6 and W67b-7, 2026-11-16):

- **No price below zero.** An option, such as a youth size, may lower a
  product's price, but not below zero. A product, option or window price
  override that would do so is refused when saved. Checkout refuses any line
  priced below zero, including one saved before this rule.
- **Typed payments cannot exceed the balance.** A payment staff type in is
  refused above the balance, and on an order already paid in full.
- **Applied PayPal captures record what arrived.** Applying a capture records
  its real amount. Anything beyond the total is reported as `overpaid_amount`
  and shown as owed back to the member, with a one-step refund of exactly
  that excess.
- **A refund that leaves the order paid in full keeps it Paid.**
- **A half cent rounds up** _(2026-12-14, #5265)_. `_money` quantizes with
  `ROUND_HALF_UP`; Decimal's default, half to even, charged $0.10 tax on a
  cart the preview (`computeCartTotals`) showed at $0.11 (7% of $1.50). The
  preview now works in whole cents and an integer rate, so a float product
  such as 6.00 × 0.0875 no longer lands under 0.525. Prices and line totals
  are whole cents already, so in practice only tax moves. See
  `docs/CALCULATIONS.md` → Store order totals.
- **The tax rate keeps five places** _(2026-12-16, #5266)_.
  `store_settings.tax_rate` is `NUMERIC(7, 5)` (migration `dc537c0b4489`;
  was `NUMERIC(6, 4)`, which stored 8.875% as 0.0888).
  `StoreSettingsUpdate.tax_rate` quantizes to five places, half up; the
  settings form shows the percentage to three decimals, sends it rounded to
  five, and refuses a fourth decimal. See `docs/CALCULATIONS.md` → Store
  sales-tax rate.

`pending_verification` exists because a member can _report_ having sent
payment. That is a claim, not a receipt — it moves the order into a queue for
somebody to confirm, and never marks it paid on its own.

---

## Payments

A member with a balance due sees a button for every method the department both
**accepts** and **has configured**.

| Method                           | What the member gets                                             | Carries the order number?       |
| -------------------------------- | ---------------------------------------------------------------- | ------------------------------- |
| Venmo                            | Deep link prefilled with amount and the order number in the note | Yes                             |
| PayPal                           | PayPal.Me link with the amount                                   | No — displayed to type          |
| Cash App                         | `cash.app/$tag/<amount>`                                         | No — Cash App has no note field |
| Zelle                            | The registered email or phone, tap to copy                       | No — displayed to type          |
| Check                            | Payee and mailing address                                        | No                              |
| Cash / payroll deduction / other | Free-text instructions                                           | No                              |

A method appears only when it is in `accepted_payment_methods` **and** has
whatever it needs to work. For Venmo, PayPal, Cash App and Zelle that means a
usable handle — either condition alone hides it, since a method with nothing
configured would be a dead button and a link that goes nowhere tells a member
the money moved when it did not. The offline methods (cash, payroll deduction,
other) need nothing, so ticking them is enough.

That asymmetry is why **a new store starts on cash alone**
(`_DEFAULT_PAYMENT_METHODS`). Seeding Venmo, PayPal and check ticked — as it
used to — showed the quartermaster three methods that were switched on and did
nothing, because members never saw them until a handle was entered. Cash is the
honest floor: it needs no setup and it works.

Un-ticking everything normalizes back to cash rather than storing an empty
list. A store has to accept something, and it removes the "no method at all"
state from every code path that would otherwise have to reason about it.

The same list is enforced at checkout (`create_order` raises for a method not
in `accepted_payment_methods`), so hiding the button is not the only thing
standing in the way of a crafted request.

**Zelle deliberately has no link.** It runs inside each bank's own app and
publishes no web or deep-link scheme, so the most that can honestly be offered
is the handle to type. Inventing a `zelle.com` URL would send members to a page
that cannot pay anybody.

Two behaviours that are easy to miss:

- A member is not locked into the method they chose at checkout. All configured
  methods stay available — the money only has to arrive.
- If the department later stops accepting a method, orders already placed on it
  keep their button. Somebody who still owes on a Venmo order needs to be able
  to pay it.

Where the link cannot carry the order number, the member is shown the reference
to type. That reference is what lets a treasurer match the payment, so it is
never hidden — including when no method is configured at all.

### Payment policy

<!-- video: 13g-unpaid-rule-vertical.mp4 -->

> **Short:** [Your Department's Rule on Unpaid Orders](https://www.youtube.com/shorts/rXHEyxXZI5Q)

<!-- /video -->

`StoreSettings.payment_policy` decides what an unpaid order is allowed to do.
Departments genuinely differ here and both directions are defensible, so the
default is `none` — the behaviour a store already had before the setting
existed.

| Value                 | In the vendor order | `ordered` / `ready_for_pickup` | `fulfilled`                        |
| --------------------- | ------------------- | ------------------------------ | ---------------------------------- |
| `none`                | Yes                 | Yes                            | Yes                                |
| `before_pickup`       | Yes                 | Yes                            | **Refused** while a balance is due |
| `before_vendor_order` | **Held back**       | **Refused**                    | **Refused**                        |

`before_vendor_order` blocks `ORDERED` and `READY_FOR_PICKUP` as well as
`FULFILLED`, because the item was deliberately left off the vendor sheet and so
does not exist. Neither claim can be made about goods nobody bought — and
"ready for pickup" is worse than merely inaccurate, since it emails the member
to come and collect something that was never ordered.

Under `before_vendor_order`, `size_totals` and `tallies` cover settled orders
only, and the excluded ones come back as `held_totals` / `held_order_count`
rather than disappearing — the quartermaster has to see who is being left out
before the order goes in.

Only those transitions are gated (`_PAYMENT_GATED_STATUSES`). Messaging the
member and cancelling still run under every rule. Moving an order back to
awaiting payment is no longer possible under any rule (W67b-4, above).
`bulk_update_status` delegates to the same check, so advancing a whole window
moves the settled orders and returns the rest by order number with the balance
in the message.

The policy governs future transitions only — changing it never rolls back a
step already taken, so a department can adjust it mid-window without
invalidating what it has already sent to the vendor.

"Settled" means `payment_status` is `paid` or `waived`, or the balance is zero
— so waiving a comp or a replacement releases the order exactly like a payment
does.

### The vendor order

<!-- video: 13i-tell-vendor-members-vertical.mp4 -->

> **Short:** [Tell the Vendor, Tell the Members, One Click](https://www.youtube.com/shorts/JLlYxYwpbNY)

<!-- /video -->

`POST /store/windows/{id}/vendor-order` records that the bulk order has gone
out, and is the step between "ordering closed" and "come pick it up" — the one
members chase. It does three things in one call so they cannot drift apart:

1. Stamps `vendor_name`, `vendor_reference`, `vendor_ordered_at` and
   `vendor_ordered_by` on the window, plus `expected_delivery_date` if given.
2. Advances every order still before `ORDERED` (submitted, awaiting payment,
   paid) to `ORDERED`. There is no page limit, and an order already ready or
   fulfilled is never moved back.
3. Emails the members whose orders it advanced, with the vendor and expected
   date. The first recording also emails everyone else who ordered, as
   `_window_customer_emails` names them (under pay-before-vendor-order, only
   members whose orders are settled).

The response carries `advanced`, `skipped`, `notified` and the `window`,
serialized like every other window response (product names, order counters,
and `vendor_name` / `vendor_reference` / `vendor_ordered_at`, which every
window response now includes). The Windows tab keys **Update vendor order** and
its "Already recorded …" note on `vendorOrderedAt`; before 2026-11-21 the
window payload omitted the vendor fields, so neither ever appeared.

Recording it again is safe. It corrects the vendor details and orders anyone
who paid since, and only those members are emailed. Nobody is told twice,
because an order already `ORDERED` is not selected again (W67b-13).

Orders the payment policy holds back are skipped, not advanced, and come back
in `skipped` with the balance in the message. They were not on the sheet the
vendor received, so recording them as ordered would be a lie the member
discovers at pickup.

A detail left out of the request is kept, and one sent as an explicit `null`
is cleared, so emptying a box in **Update vendor order** removes what was
recorded there.

### Recording money

<!-- video: 13c-sent-not-paid-vertical.mp4 -->

> **Short:** ["I've Sent Payment" Doesn't Mean Paid](https://www.youtube.com/shorts/VTCv4utVYEs)

<!-- /video -->

<!-- video: 13h-record-how-paid-vertical.mp4 -->

> **Short:** [They Said Venmo and Paid Cash — Record It Right](https://www.youtube.com/shorts/tjGOfFoI-Ew)

<!-- /video -->

<!-- video: 8dh-record-a-refund-vertical.mp4 -->

> **Short:** [Cancel a Paid Order, Then Record the Refund](https://www.youtube.com/shorts/MUeD047Dx10)

<!-- /video -->

| Action         | Endpoint                            | Effect                                                                                                                                                                         |
| -------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Mark paid      | `POST /store/orders/{id}/mark-paid` | Settles the whole remaining balance, reading the amount off the order                                                                                                          |
| Record payment | `POST /store/orders/{id}/payments`  | Records a specific amount (partial payments)                                                                                                                                   |
| Waive          | `POST /store/orders/{id}/waive`     | Clears the balance without money changing hands. Locks the order; refuses (400) one already paid or waived — a paid order is refunded instead. A part-paid order can be waived |
| Refund         | `POST /store/orders/{id}/refund`    | Records a refund                                                                                                                                                               |
| Bulk mark paid | `POST /store/orders/bulk-payment`   | Several orders at once                                                                                                                                                         |

**A reported payment that never arrived** is turned down with
`POST /store/orders/{id}/reject-payment-report` ("Not received" in the order
dialog). The order goes back to unpaid, or part paid if money was already
recorded, and the reported reference is cleared. The member is told the
payment could not be verified, reminders resume, and the member can change
the payment method. A report never moves `amount_paid`, so neither does
turning one down (W67b-14).

**A refunded, waived or cancelled order owes nothing.** The screens, the
export, the payment reminders and the server all read the balance through one
rule (`amount_owed`, `utils/orderStatus.ts`), so a full refund does not put
the order back on the list of people to chase.

Every one of these takes the **payment method actually used**, which need not
be the one the member chose at checkout — they picked Venmo and then handed
over cash at drill. Recording the real method is what keeps a treasurer's
Venmo reconciliation from coming up one short with no explanation.
`GET /store/orders?payment_method=zelle` narrows the list the same way, since
each app settles as its own payout.

Mark-paid reads the balance off the order rather than asking for it. Typing the
amount is the common case by far and adds a chance to fat-finger it.

Handles are validated on save, not silently dropped. A typo'd `$cashtag` would
otherwise just make the Cash App button vanish with nothing telling the
administrator why.

---

## PayPal reconciliation

Optional. A department that connects its own PayPal **Business** account gets
inbound capture notifications, and matching orders settle themselves.

Set it up under **Integrations → PayPal**. Full walkthrough:
[STOREFRONT_PAYPAL.md](./STOREFRONT_PAYPAL.md).

A payment applies automatically only when **both** hold:

1. The reference contains exactly one order number in `ORD-YYYY-NNNN` form —
   read from PayPal's `invoice_id`, `custom_id`, or note.
2. The amount equals that order's outstanding balance **exactly**.

Everything else lands in the **Payments** tab for a person. Fuzzy matching on
payer name or amount alone was considered and rejected: two members can easily
owe the same amount in the same window, and crediting the wrong member's order
is worse than a wait in a queue.

Every inbound payment is recorded whether or not it matched. The unmatched ones
are the point — the money has already left the member's account, so discarding
the notification would leave them chasing an order that still reads unpaid.

An officer applies one by typing the **order number** the member sees. A payment
in a currency other than the store's is refused there, because the bare number
would be credited as the store's currency; record what it was worth on the
order and dismiss the payment. The provider's payload is kept for support
without the payer's email, address or phone.

**Why only PayPal?** Venmo publishes no API for personal or peer-to-peer
transfers, Cash App has no equivalent merchant webhook for this use, and Zelle
is bank-side. PayPal is the only one of the four that can report back, so it is
the only one that can settle an order without a human.

---

## Product photos

Uploaded through `POST /store/products/{id}/image`, stored as binary in
`store_product_images.data` (`MEDIUMBLOB` — the default `BLOB` caps at 64 KB,
which is smaller than any usable photo).

Uploads are bounded at 5 MB and re-encoded before storage. The content type is
identified by **magic bytes**, not the client-supplied `Content-Type` header —
a header is not evidence, and sniffing is what stops a renamed executable from
being stored and served back to members.

---

## Personalization

<!-- video: 8aq-thread-colour-vertical.mp4 -->

> **Short:** [Thread Colour on a Brass Plate](https://www.youtube.com/shorts/erIgWVHAwuc)

<!-- /video -->

Per-product: enable it, optionally require it, set the label the member sees
("Name for embroidery"), a max length, and an optional surcharge.

Personalization text is part of a cart line's **identity**. Two shirts with
different names are two different goods and never merge into one line of
quantity 2 — they are physically different items and the vendor needs them
listed separately.

---

## Notifications

<!-- video: 13j-nine-emails-vertical.mp4 -->

> **Short:** [The Nine Emails Your Store Sends](https://www.youtube.com/shorts/ootaLVANT7g)

<!-- /video -->

Email via `storefront_notification_service.py`. Every notice the module sends
is switched by exactly one setting, except the member-cancellation notice to
staff, so the Notifications panel is a complete
list of the store's outbound mail:

| Notice                                                  | Goes to                              | Setting                        |
| ------------------------------------------------------- | ------------------------------------ | ------------------------------ |
| Order confirmation — receipt and how to pay             | The member, on submit                | `send_order_confirmation`      |
| Status change — ordered, ready, picked up, cancelled    | The member                           | `send_status_updates`          |
| Payment receipt — payment recorded, waived, or refunded | The member                           | `send_payment_receipts`        |
| Payment reminder                                        | Members with a balance, after N days | `send_payment_reminders`       |
| New-order alert                                         | Store managers + `notify_emails`     | `notify_admins_on_order`       |
| A member cancelled their order                          | Store managers + `notify_emails`     | None: always sent (2026-12-22) |
| Ordering is open                                        | Every active member                  | `send_window_opened`           |
| Last call — closing soon                                | Every active member, N hours before  | `send_window_closing_reminder` |
| Ordering has closed                                     | Everyone who ordered in that window  | `send_window_closed`           |
| Order placed with the vendor                            | Everyone who ordered in that window  | `send_vendor_order_updates`    |

All nine default to on, which is the behaviour the module had before the
switches existed.

**A member's own choices sit underneath these switches.** A switch decides
whether the store sends a notice at all; each member then decides, on their
notification settings, which optional groups they receive. The window notices
and the vendor-order update are **Store announcements**. Payment reminders are
**Your store balance** (`store_balance`), a separate group since 2026-11-22
(W67b-17), so a member who mutes the announcements still hears what they owe.
Both are on by default. Receipts and the order notices are **Store receipts**,
which nobody can turn off.

**Times in these emails are the department's** _(2026-09-25)_. The
window-opened and last-call notices printed `closes_at` with
`strftime("… %I:%M %p UTC")`; `storefront_notification_service` now renders it
through `format_in_org_timezone` (the organization's timezone,
`America/New_York` when unset). The orders CSV's submitted time followed on
2026-09-27: `to_local(...)` with the zone abbreviation (`%Z`) in place of a
literal `UTC`.

The switch is an upper bound, not a duplicate of the per-send checkbox. An
action that offers "email members" (open, close, record vendor order) can skip
an individual send, and a window can opt out of its own opening announcement
via `notify_on_open` — but neither can send a notice the department has
switched off. The one message not behind a switch is the note a quartermaster
types on an order and presses send on: that is a message, not a notice the
module raised on its own.

Administrator recipients resolve from position slugs (`ADMIN_NOTIFY_ROLE_SLUGS`)
plus any addresses in `notify_emails`. Order emails carry the same payment
buttons as the web page. Store-wide announcements go out BCC, so one member's
address is never disclosed to the rest of the department.

### Previewing a notice

<!-- video: 13k-preview-email-vertical.mp4 -->

> **Short:** [Preview Your Store Email Before You Send It](https://www.youtube.com/shorts/TNP8UocEf2Y)

<!-- /video -->

<!-- video: 13l-test-to-me-vertical.mp4 -->

> **Short:** [Mail Yourself a Test Before Anyone Else Gets It](https://www.youtube.com/shorts/e4Ajmy-__gs)

<!-- /video -->

`GET /store/settings/notifications/{notice}/preview` (permission
`storefront.manage`) renders any of the ten against a sample order or window
and returns the subject, HTML and plain-text bodies, who receives it, whether
it is currently switched on, and the other emails the same switch governs. The
settings screen puts a **Preview** button on each row and shows the result in a
sandboxed iframe. The tenth notice, `order_cancelled`, has no switch of its
own: **Status changes** governs it, so that row carries a second
**Cancellation** preview button (W67b-17; before, the email had a template but
could be neither previewed nor test-sent).

Two properties are load-bearing:

- **It runs the real `send_*` method.** `StorefrontNotificationService` takes a
  `capture` list that diverts the composed message instead of delivering it, so
  the preview is byte-for-byte what would be sent. A separately-built "roughly
  what it looks like" renderer drifts from the email, and the quartermaster who
  approved the preview would have approved something else.
- **The order and window are invented; the settings are real.** Payment
  handles, per-method instructions, the receipt footer, currency, store name
  and branding all come from the department's saved configuration — checking
  those is the point. Nothing is written to the database and no member address
  is resolved, so a store with no members and no orders still previews.

Previewing a switched-off notice is allowed, since otherwise you could not look
before deciding to turn it on. The preview reads **saved** settings, so reword
the instructions and save before looking.

`POST /store/settings/notifications/{notice}/test` mails the same composed
message to the **requesting user's own address** — an iframe is not an inbox,
and whether the Venmo button taps through on a phone can only be checked from a
delivered message. Three constraints:

- Delivery is only ever to `current_user.email`. There is no recipient
  parameter, so this cannot become a way to mail the department from the
  settings screen.
- The subject is prefixed `[TEST]` and the body carries a banner, because the
  sample announces "Order ORD-2026-0042 received" and an unmarked copy in an
  inbox is a message somebody acts on later.
- Email not being configured is **reported**, not raised: `delivered: false`
  with an explanation. It is a setup gap, not a failure of the notice.

Both the preview and the test send go through `storefront.manage`, so a
quartermaster reaches them without needing org-admin rights. The test send is
logged to `message_history` under the notice's own `storefront_*` type and
audited as `store_notification_test_sent`.

### Wording and templates

<!-- video: 13n-reworded-never-arrived-vertical.mp4 -->

> **Short:** [Why Your Reworded Email Never Arrived](https://www.youtube.com/shorts/DSoEgJ0RWts)

<!-- /video -->

Every notice is editable in **Communications → Email Templates**, as
`EmailTemplateType.STOREFRONT_*`. The defaults live in
`app/services/email_templates_storefront.py` and are registered into the
template service's `_DEFAULT_TEMPLATE_DEFS`, `TEMPLATE_VARIABLES`,
`SAMPLE_CONTEXT` and `_RAW_HTML_VARIABLES`.

Ten types, one more than the nine switches: the **cancellation notice has its
own** rather than sharing the order-update row, so rewording a status change
cannot silently change what a cancelled member reads. (It still rides the
status-updates switch — one switch, two templates.)

**How a notice is composed.** Each `send_*` builds two things: the message as
this module has always composed it, and a _context_ of variables. If the org
has an active template row for that type, the template is rendered against the
context and the coded message is unused; otherwise the coded message goes out.
So a department that never opens the editor receives exactly what it received
before templates existed — the fallback is not a stub, it is the original
email. An inactive template falls back the same way, which is how you undo an
edit without deleting it.

**Why the computed parts are variables.** The template system substitutes
`{{name}}` with no loops or conditionals, so a table of order lines cannot be
written in a template body. The service renders those parts and injects them
through `_RAW_HTML_VARIABLES` — the arrangement property return reminders use
for `items_list_html` and elections use for `ballot_items_html`:

| Variable                                                                     | What the service puts there                                                                                    |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `items_table_html`                                                           | The ordered items, with sizes, embroidery text and prices                                                      |
| `payment_block_html`                                                         | Balance due, a pay button per configured method, your payment instructions                                     |
| `receipt_footer_html`                                                        | The receipt footer from store settings                                                                         |
| `member_notes_html`                                                          | Anything the member typed in the notes box                                                                     |
| `payment_summary_html` / `balance_notice_html`                               | What was received; then either paid-in-full or the remaining balance with pay buttons                          |
| `cancellation_reason_html` / `refund_notice_html`                            | The reason given; a refund note only when money had been paid                                                  |
| `window_description_html` / `window_extra_html` / `pickup_instructions_html` | The window's description; whatever that notice adds (deadline, vendor, delivery date); its pickup instructions |

Removing one of these from a body does what it looks like: drop
`{{payment_block_html}}` from the confirmation and members stop being told how
to pay. **Reset to default** restores the shipped body.

Settings still carry the wording that is per-department rather than per-notice,
and reach every template through those variables:

| Text                                                                   | Where it appears                           |
| ---------------------------------------------------------------------- | ------------------------------------------ |
| `payment_instructions`                                                 | Below the pay buttons on every order email |
| Per-method instructions (`cash_instructions`, `zelle_instructions`, …) | Beside that method wherever it is offered  |
| `receipt_footer`                                                       | Foot of the order confirmation             |
| A window's `pickup_instructions`                                       | Every window announcement                  |
| The free-text message on open / close / vendor-order                   | That send only                             |

Header, logo and colours come from the organization's email branding, shared
with the rest of the platform. Every send is logged to `message_history` under
a `storefront_*` type, so Communications → Message History is the record of
what actually went out.

**Template lookups are cached per service instance**, keyed by
`(organization_id, template_type)`. A payment-reminder run walks up to 200
orders; without the cache each would re-read the same row. Every caller builds
one service per organization, so the notice key alone would be enough — the org
is in the key anyway, because a cache that is only correct because of how it
happens to be called is one refactor away from mailing one department's wording
to another's members.

### Edge cases

| Situation                                     | What happens                                                                                                                                       | Why                                                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| No template row for a notice                  | The coded body goes out                                                                                                                            | The fallback is the original email, not a stub                                                                           |
| Template set inactive                         | Falls back to the coded body                                                                                                                       | How you undo an edit without losing it                                                                                   |
| Template row deleted                          | Falls back — until someone opens Email Templates, where `ensure_default_templates` recreates it from the **shipped default**, not the deleted edit | Deleting means "back to default", not "restore my version"                                                               |
| Subject left blank                            | Coded subject is used                                                                                                                              | An email with no subject reads as spam                                                                                   |
| HTML edited, `text_body` left empty           | Coded plain-text alternate is used                                                                                                                 | Mismatched, but better than a blank email in a text-only client                                                          |
| A variable is misspelled                      | Renders as empty, not as `{{ordr_number}}`                                                                                                         | `_replace_variables` drops unknown names                                                                                 |
| `{{payment_block_html}}` removed              | Members are not told how to pay                                                                                                                    | Deliberate; the variable _is_ the payment instructions                                                                   |
| Template edited while its switch is off       | Nothing sends                                                                                                                                      | Editing a notice does not switch it on — the switch is still the gate                                                    |
| Storefront types in the Schedule Email picker | Excluded                                                                                                                                           | Each reads entirely from an order that does not exist when scheduled; it would send "Order received" over an empty table |
| A template edited mid-run                     | Applies from the next run                                                                                                                          | The per-instance cache is read once; a scheduled run holds one instance                                                  |
| Cancellations in Message History              | Rows before this change carry `storefront_order_update`; rows after carry `storefront_order_cancelled`                                             | The notice gained its own type when it became separately editable                                                        |
| A member with no first name                   | `{{first_name}}` renders empty ("Hi ,")                                                                                                            | Pre-existing in the coded body too; the store takes the name from the order                                              |

`storefront_order_update` is used by two things: an order's status change, and
a note a quartermaster types on an order and sends. Reword it with both in
mind — a template that opens "Status update:" reads oddly on a typed note.
`{{status_label_suffix}}` and `{{status_subject_suffix}}` are empty for the
typed note, so the default reads correctly either way.

---

## Exports

<!-- video: 13-store-07-vendor.mp4 -->
<!-- /video -->

`GET /store/orders/export` produces a line-level CSV — the file you hand a
vendor or a treasurer. It takes every filter the Orders tab offers (window,
status, payment status, payment method, search and the quick filters), so the
file holds the rows the list was showing.

Written with `SafeCsvWriter`, never bare `csv.writer`. Member names and
personalization text are free text that ends up in Excel, and a member named
`=cmd|…` would otherwise run a formula on whoever opens the export. Paged at
200 rows internally so a large window exports completely.

Every order is included, unpaid ones too, because the file doubles as the
treasurer's record. Under `before_vendor_order` the **Held From Vendor Order**
column marks the rows the on-screen tally excluded — without it the export
would read as a vendor sheet that quietly undoes the policy.

---

## Design decisions worth knowing

**Stock is locked, not checked.** Orders that touch tracked stock take
`SELECT … FOR UPDATE` on the product rows in a stable id order. Checking
availability and then writing is a race two members can both win on a Sunday
night when the window is about to close; ordering the locks by id avoids
deadlocking against each other.

**Stock is units on hand** (W67b-1, 2026-12-22). An order lowers
`stock_quantity` on the product, and on the option when the option keeps its own
count; cancelling the order or its window restores both. The count is shared by
every order window. Saving a product changes a count only when the request
carries it, so an edit opened before an order does not put the sold units back.
A window's own quantity limit still counts that window's orders.

**Payment status is separate from fulfillment status.** See
[Order lifecycle](#order-lifecycle).

**Reporting a payment is not paying.** A member's report moves the order to
`pending_verification` and nothing else.

**JSON column mutations use `copy.deepcopy()`.** `store_settings` holds JSON
columns; a shallow `dict()` copy shares nested references and SQLAlchemy skips
the UPDATE. See CLAUDE.md pitfall 12.

---

## Related documentation

- [STOREFRONT_PAYPAL.md](./STOREFRONT_PAYPAL.md) — PayPal setup and the
  reconciliation rules
- [Training guide 18](./training/18-storefront.md) — the user-facing walkthrough
- [Training guide 16](./training/16-integrations.md) — integrations generally

## August 12–14, 2026 connection update

The admin dashboard now consumes organization-scoped activity and status counts
from the storefront summary response and applies the same status vocabulary to
order-list filters. `show_open_order_banner` is persisted in store settings and
controls only the member store's order-window card: off, the card drops its
check mark and the words "is open". It closes no window and does not take the
store offline. Members may PATCH `/api/v1/store/orders/mine/{order_id}/payment-method`
on their own order; this records an external method and does not settle payment.
Canonical product locks prevent option/variant spellings from creating distinct
locks. Notification and test-send responses never include recipient addresses.
See [the three-day audit](./CHANGE_AUDIT_2026-08.md#release-map-7) and the
[storefront training guide](./training/18-storefront.md#working-the-orders).
