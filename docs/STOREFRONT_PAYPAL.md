# Storefront — PayPal Payment Reconciliation

## What this is, and what it is not

The Logbook **never takes a payment**. There is no checkout, no card form, and
no money moves through this application. What the PayPal integration does is
the opposite direction: once a department connects its own PayPal **Business**
account, PayPal tells the Logbook what it received, and the Logbook matches
those payments to store orders so nobody has to tick "mark paid" by hand.

The manual controls stay exactly where they were. Marking an order paid,
recording a partial payment, and waiving a balance all still work, and they are
still the only option for Venmo, cash, and checks. This integration removes work
from the PayPal cases only.

> **Why PayPal and not Venmo?** Venmo publishes no API for personal or
> peer-to-peer transfers — there is nothing to connect to. PayPal exposes
> capture webhooks on Business accounts, which is what makes this possible.

Members can still _pay_ by Venmo, Cash App, or Zelle — the store shows a
prefilled button (or, for Zelle, the handle to type) for every method the
department has configured. See "Payment buttons" below. PayPal is simply the
only one that can report back, so it is the only one that settles an order
without a human.

## Setting it up

### 1. Create a REST app in PayPal

1. Sign in at <https://developer.paypal.com> with the department's PayPal
   Business account.
2. **Apps & Credentials** → choose **Sandbox** or **Live** → **Create App**.
3. Copy the **Client ID** and **Secret**. Sandbox and live credentials are not
   interchangeable.

### 2. Add the webhook

Still on the app's page, under **Webhooks**, add a webhook pointing at:

```
https://<your-logbook-host>/api/public/v1/webhooks/paypal/<integration-id>
```

The exact URL, with the integration id filled in, is shown in the connect form
once the integration exists — copy it from there rather than assembling it.

Subscribe it to **Payment capture completed**
(`PAYMENT.CAPTURE.COMPLETED`) and nothing else. Other event types are
acknowledged and discarded, so subscribing to more just adds noise.

Copy the **Webhook ID** PayPal assigns.

### 3. Connect it in the Logbook

**Integrations → PayPal → Connect**, then fill in:

| Field                       | Notes                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| Environment                 | Must match which credentials you copied. Defaults to sandbox.                            |
| Client ID / Secret          | Stored encrypted; never echoed back. Blank in **Settings** keeps what is stored.         |
| Webhook ID                  | **Required.** Without it, deliveries cannot be verified and are rejected.                |
| Settle orders automatically | On by default. See the matching rules below.                                             |
| PayPal.Me link / email      | Optional, public. What the store's PayPal button uses when set to the connected account. |

**Test Connection** confirms the credentials work. It deliberately reports a
warning rather than a plain success when the webhook ID is missing, because
credentials alone reconcile nothing.

### Changing the settings later

**Settings** on the connected PayPal card edits every field above without
disconnecting. It saves through `PATCH /integrations/{id}`, which stores only
the fields sent: a blank Client ID or Secret keeps the stored one, and the
webhook address does not change.

Switching **Environment** needs the Client ID **and** Secret of the other
environment's app in the same save. Without them the API answers 422 (the same
on a reconnect after a disconnect), because the stored sandbox pair would be
sent to live, or the reverse, and PayPal would reject every webhook
verification.

## How a payment is matched

<!-- video: 13-store-06-paypal.mp4 -->
<!-- /video -->

<!-- video: 13e-paypal-marks-paid-vertical.mp4 -->

> **Short:** [Let PayPal Mark Your Orders Paid](https://www.youtube.com/shorts/vIMWQ27iIcc)

<!-- /video -->

A payment is applied automatically only when **both** hold:

1. The payment reference contains exactly one order number in `ORD-YYYY-NNNN`
   form — read from PayPal's `invoice_id`, `custom_id`, or note, in that order.
2. The amount equals that order's outstanding balance **exactly**.

Anything else is recorded and left for a person, under
**Administration → Department Store → Payments**:

| Outcome               | Meaning                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Applied               | Matched and settled.                                                                      |
| Matched — not applied | Would have settled, but automatic settlement is off.                                      |
| No order found        | The reference carried no order number.                                                    |
| Needs a decision      | The order is cancelled, already has no balance, or the amount does not equal the balance. |
| Dismissed             | An administrator decided it was not a store payment.                                      |

Fuzzy matching on payer name or amount alone was considered and rejected. Two
members can easily owe the same amount in the same order window, and crediting
the wrong member's order is worse than leaving the payment in a queue for a
few hours.

The order-number pattern is matched as a whole token, so a payer who types
their phone number into the note does not accidentally name an order.

Every inbound payment is recorded whether or not it matched — including the
ones that matched nothing. That is the case that most needs a human: the money
has already left the member's account, so dropping the notification would leave
them chasing an order that still reads unpaid.

## Getting the order number onto the payment

The matcher reads what the payer or the department put in the reference. In
practice:

- **PayPal invoices** — put the order number in the invoice's reference field.
  This is the most reliable route, and the one to prefer.
- **Payment links / checkout** — set `custom_id` to the order number.
- **Plain "send money"** — ask the member to put the order number in the note.
  This works, but it depends on the member typing it, so expect some payments
  to land in the review queue.

## Working the review queue

**Administration → Department Store → Payments** lists everything that has not
resolved itself. Each entry offers:

- **Apply to order** — settles the order. For an unmatched payment, enter the
  order to credit first. Applying writes through the normal payment path, so
  the order timeline, the member's receipt email, and the window rollups all
  behave as if it had been marked paid by hand.
- **Dismiss** — for payments that are not store orders at all (a donation, a
  dues payment, a refund). An applied payment cannot be dismissed.

## Security notes

- Every delivery is verified through PayPal's own
  `/v1/notifications/verify-webhook-signature` endpoint. Local certificate-chain
  validation was avoided deliberately: a hand-rolled verifier can be fooled by a
  forged `PAYPAL-CERT-URL` header, and PayPal's endpoint keys the check on the
  webhook ID the department configured.
- An integration with no webhook ID rejects every delivery. This endpoint
  mutates payment state, so an unverifiable delivery is worth nothing.
- The PayPal capture ID is unique per organization, so a redelivered
  notification can never pay an order twice. A redelivery applies a payment
  that was recorded but not applied, when the order still owes that amount
  (2026-12-22, INT2-25; an earlier replay cache dropped such retries).
- The endpoint is rate limited per IP and every delivery is audit-logged.
- Matching, listing, applying, and dismissing are all scoped to the paying
  organization. A payment reported by one department's PayPal account cannot
  settle another department's order, even if the reference names it.

## Payment buttons (all methods)

<!-- video: 13a-pay-from-phone-vertical.mp4 -->

> **Short:** [Pay Your Store Order From Your Phone](https://www.youtube.com/shorts/Zlq4l7QYTGM)

<!-- /video -->

<!-- video: 13b-no-zelle-button-vertical.mp4 -->

> **Short:** [Why There's No Zelle Button](https://www.youtube.com/shorts/0Yqos2pLANM)

<!-- /video -->

Separately from reconciliation, a member with a balance due sees a button for
every payment method the department both **accepts** and **has configured**.
Configure these under **Payments** in **Administration → Department Store →
Store Settings**.

| Method                 | What the member gets                                           | Carries the order number?       |
| ---------------------- | -------------------------------------------------------------- | ------------------------------- |
| Venmo                  | Button, prefilled with amount and the order number in the note | Yes                             |
| PayPal                 | Button to your PayPal.Me link, prefilled with the amount       | No — shown to type              |
| Cash App               | Button to your `$cashtag`, prefilled with the amount           | No — Cash App has no note field |
| Zelle                  | The registered email or phone, tap to copy                     | No — shown to type              |
| Check / cash / payroll | Payee and your written instructions                            | No                              |

A method with nothing configured is **hidden**, not shown as a dead button —
a link that goes nowhere tells a member the money moved when it did not.

Two behaviours worth knowing:

- A member is not locked into the method they picked at checkout. All
  configured methods stay available, because the money only has to arrive.
- If the department later stops accepting a method, orders already placed on
  it keep their button. Someone who still owes on a Venmo order needs to be
  able to pay it.

Where the link cannot carry the order number, the member is shown the
reference to type. That reference is what lets a treasurer match the payment,
so it is never hidden.

### Which PayPal account the button uses

`store_settings.paypal_use_connected` (added 2026-11-14, default false) picks
where the PayPal button sends members:

- **false** — the store's own `paypal_me_url` and `paypal_email`, as before.
- **true** — the `paypal_me_url` and `account_email` in the connected PayPal
  integration's public config. If the integration is not connected and
  enabled, or has neither field, the store's own fields are the fallback
  (owner decision, 2026-11-14), so a disconnect does not take the button away
  from members who owe.

`StorefrontService.get_settings` loads the connected account once per
request; `store_paypal_account` in `app/utils/storefront_payments.py` applies
the rule, and every Pay button, the pre-order summary and the payment emails
go through it. `GET /store/settings` returns the account as `connectedPaypal`
(null when PayPal is not connected), so the settings screen states what the
button will do. Only the connected account's payments are reconciled: a store
sending members to a different PayPal account marks those orders paid by hand.
