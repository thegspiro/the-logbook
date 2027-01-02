# Department Store

The Department Store lets your department sell merchandise to members: job
shirts, coins, patches and Class B uniforms. It handles ordering windows, size
and colour options, name embroidery or engraving, and payment tracking.

**Read this first:** The Logbook never takes a payment. There is no card form,
and no money passes through it. The store records what members ordered and what
they owe. The money moves the way it always has: Venmo, PayPal, Cash App,
Zelle, cash, a check or payroll deduction. The store makes settling up quick to
record and hard to lose track of.

## Lesson at a Glance

|                     |                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------- |
| **Who this is for** | Members, for ordering and paying. Quartermasters and treasurers, for running the store |
| **What you need**   | A Logbook account. Running the store needs a position that can manage the store        |
| **Essential path**  | Members: about 10 minutes. Quartermasters: about an hour                               |
| **Full guide**      | About 90 minutes                                                                       |
| **Last verified**   | 2026-10-14                                                                             |
| **Owner**           | Your department's quartermaster                                                        |

**Members:** read [Placing an Order](#placing-an-order-member-view) and
[Paying](#paying-member-view).

**Quartermasters and treasurers:** read the whole guide.

---

## Table of Contents

1. [Store Overview](#store-overview)
2. [Turning the Store On](#turning-the-store-on)
3. [Store Settings](#store-settings)
4. [Building the Catalog](#building-the-catalog)
5. [Options: Sizes and Colours](#options-sizes-and-colours)
6. [Personalization](#personalization)
7. [Product Photos](#product-photos)
8. [Order Windows](#order-windows)
9. [Placing an Order (Member View)](#placing-an-order-member-view)
10. [Paying (Member View)](#paying-member-view)
11. [Working the Orders](#working-the-orders)
12. [Recording Payment](#recording-payment)
13. [Automatic PayPal Reconciliation](#automatic-paypal-reconciliation)
14. [Telling the Vendor, and Telling the Members](#telling-the-vendor-and-telling-the-members)
15. [Closing a Window and Ordering from the Vendor](#closing-a-window-and-ordering-from-the-vendor)
16. [Realistic Example: A Fall Job-Shirt Window](#realistic-example-a-fall-job-shirt-window)
17. [Troubleshooting](#troubleshooting)
18. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Store Overview

<!-- video: 22-quartermaster-14-store.mp4 -->
<!-- /video -->

Members select **Department Store** in the sidebar. The entry appears only when
the store module is turned on for your department.

| Where                                         | What it is                                                    | Who can open it                   |
| --------------------------------------------- | ------------------------------------------------------------- | --------------------------------- |
| **Department Store**                          | Browse the open window and order                              | Members who can browse the store  |
| **My Orders**                                 | Your orders: status, balance and payment buttons              | Members who can browse the store  |
| **Department Store** under **Administration** | The quartermaster's console, also headed **Department Store** | Officers who can manage the store |

The console is also reached from **Inventory Administration**, which has a
**Department Store** section with four cards: **Store Overview**, **Store
Catalog**, **Store Orders** and **Store Payments**. Each opens the console on
that tab.

**How the console is laid out.** Like Training, Events and Members
Administration, the console has four area tabs, and under them a strip of the
chosen area's pages with a line naming the open one. Choosing an area tab
opens its first page.

| Area                  | Pages                          |
| --------------------- | ------------------------------ |
| **At a Glance**       | **Overview**                   |
| **Selling**           | **Order Windows**, **Catalog** |
| **Orders & Payments** | **Orders**, **Payments**       |
| **Store Settings**    | **Settings**                   |

An area tab and the page under it carry a red count when the **Needs
attention** list has items there.

Two sidebar entries are called **Department Store**. The one among the member
links opens the shop; the one under **Administration** opens the console.
Officers who can manage the store see both. Say which one you mean when you
train people.

### Permissions

On the Role Management screen, the store's three permissions read:

| Permission                                                        | Lets someone                                                                |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Browse the department store and track your own orders**         | Browse the store and see their own orders                                   |
| **Place store orders**                                            | Place orders                                                                |
| **Manage the store catalog, order windows, orders, and payments** | Run the console: catalog, windows, everyone's orders, payments and settings |

**Nobody settles their own order.** Someone who can manage the store still
cannot mark their own order paid, waive it or refund it. Another officer has to.

![Member storefront with the order window banner and product grid](./images/18-01-member-storefront.png)

---

## Turning the Store On

<!-- video: 13-store-01-setup.mp4 -->
<!-- /video -->

There are two separate switches, and it is worth knowing why.

1. **The module**: **Organization Settings → Modules → Department Store**.
   This decides whether the store appears in the menus at all.
2. **The store itself**: the console's **Settings** tab, **Store is live for
   members**.

The second switch lets you take the members' shop offline without hiding the
console. While it is off, the **Open ordering** dialog and the open window's card
on the overview say that members cannot order yet and link to **Settings**, and
the **Store is offline** badge is a button to the same place. Use it mid-season, between windows, or while you rebuild the catalog.
You can still work the orders already placed. When it is off, members see
nothing, and you keep everything.

![The Department Store console's Overview with the store switched off: the amber Store is offline · turn on in Settings button beside the header, and the Fall 2026 Order Window card saying members can't order yet, because the store is switched off they see The store is closed, with Turn it on in Settings](./images/18-05-store-offline-overview.png)

---

## Store Settings

Open the console and select **Store Settings**.

**Saving** _(2026-11-20)_. **Save settings** at the foot of the page saves
every section together, because the payment settings depend on each other. A
value it would refuse, such as a tax rate over 100 or a notification recipient
that is not an email address, is named under its own field, and a list at the
top (**Fix these before saving the settings**) links to each. Nothing is saved
until all of them are fixed. Leaving the page with unsaved changes asks first.

![Store Settings after Save settings with a sales tax of 150: the list Fix these before saving the settings at the top of the form, linking to Sales tax (%) with the range it accepts](./images/18-09-store-settings-fix-these.png)

![The Pricing and delivery section of Store Settings with Sales tax (%) at 150, flagged with the range it accepts: a percentage from 0 to 100, or empty for no tax](./images/18-10-store-settings-tax-flagged.png)

### Identity

<!-- video: 13-store-09-open-banner.mp4 -->
<!-- /video -->

The **Storefront** section holds:

| Field                                  | Notes                      |
| -------------------------------------- | -------------------------- |
| **Store is live for members**          | The switch described above |
| **Show the "Ordering is open" banner** | On at first. See below     |
| **Store name**                         | Shown as the page heading  |
| **Tagline**                            | One line under the name    |
| **Description**                        | Longer introduction        |

Turn the banner off for a store that is always open. The order-window card
then drops its check mark and the words "is open". It keeps the window name,
the countdown and the last day to order.

### Payment methods

A new store starts with **Cash** only. Cash is the one method that works with
nothing filled in, so a new store can take an order on day one. Tick the
others as you set them up.

Tick every method your department accepts, then fill in its details. Members
see a method only when it is **both ticked and filled in**. The exceptions are
cash, payroll deduction and other, which need nothing filled in. See
[Paying](#paying-member-view).

Untick everything and the store goes back to cash. A store has to accept
something.

| Method            | What to enter                                                     |
| ----------------- | ----------------------------------------------------------------- |
| Venmo             | Your handle, with or without the `@`                              |
| PayPal            | Your PayPal.Me link, the PayPal email, or both                    |
| Cash App          | Your `$cashtag`                                                   |
| Zelle             | The email or mobile number Zelle uses, plus optional instructions |
| Check             | Who checks are payable to, and the mailing address                |
| Cash              | Instructions, such as "Pay the quartermaster at drill"            |
| Payroll deduction | Instructions                                                      |
| Other             | Instructions                                                      |

**General payment note (shown with every order)** adds a line of your own to
every order.

#### Which PayPal account members pay into

With PayPal ticked, choose where its button sends members:

- **The account entered below**: the PayPal.Me link and email you type here.
  This is how every store worked before November 14, 2026, and stays the
  default.
- **The connected PayPal account**: the PayPal.Me link and email entered on
  the PayPal integration (**Integrations → PayPal → Settings**). Payments to it
  are matched to orders automatically; see
  [Automatic PayPal Reconciliation](#automatic-paypal-reconciliation).

With **the connected PayPal account** chosen, the boxes below become the
**fallback**: members are sent there if PayPal is disconnected, or if the
integration has no link or email yet. A note under the choice says which
applies today. With **the account entered below** chosen while PayPal is
connected, the note reminds you that payments to that other account are not
matched automatically, so you mark them paid by hand.

![PayPal account members pay into, with The connected PayPal account chosen and the note that members are sent to https://paypal.me/oakvillefd and treasurer@oakvillefd.org, and that payments to it are matched to orders automatically](./images/18-07-store-paypal-account.png)

![PayPal account members pay into, with The connected PayPal account chosen and the warning that PayPal is not connected on the Integrations page, so until it is, members are sent to the fallback link and email below](./images/18-08-store-paypal-fallback.png)

Cash App and Zelle details are **checked when you save**. A mistyped
`$cashtag` gives an error, rather than a button that quietly goes missing.

**Unticking a method** removes it from members' screens at once and blocks it
at checkout. One exception: a member who **already** ordered with that method
keeps their button, because they still owe you. If you have closed the account,
clear its details too and the button goes for everyone.

### Pricing

The **Pricing and delivery** section holds:

| Field                                 | Notes                                                                   |
| ------------------------------------- | ----------------------------------------------------------------------- |
| **Sales tax (%)**                     | A percentage, to at most three decimal places, such as 8.875            |
| **Flat shipping rate**                | Added to orders that are shipped                                        |
| **Allow pickup** / **Allow shipping** | Leave at least one on. The page refuses to save both off _(2026-12-23)_ |
| **Pickup location**                   | Where members collect, shown at checkout                                |

Tax is worked out once, on the order's taxable items together, and rounded to
the cent with a half cent rounding up, as sales tax does. The cart shows the
same tax the order is charged _(2026-12-14)_. Before, an order whose tax came
to exactly half a cent could be charged a cent less than the cart had shown:
7% of $1.50 is $0.105, which the cart showed as $0.11 and the order charged
as $0.10. Orders placed before keep the amounts they were charged.

A rate stated to a thousandth of a percent is kept as entered _(2026-12-16)_.
Before, the store kept only four decimal places of the fraction, so New York
City's 8.875% was saved as 8.88% and every order was taxed at that. A rate
saved as 7.25% also reads back as 7.25, not 7.249999999999999. A percentage
with four or more decimal places is refused on its field: _"Enter the
percentage with at most three decimal places, such as 8.875."_ If your rate
has three decimals and was saved before, open **Pricing and delivery**, enter
it again and save.

The **Order text** section holds **Terms shown at checkout** and **Receipt
footer**.

### Unpaid orders: your department's rule

<!-- video: 13g-unpaid-rule-vertical.mp4 -->

> **Short:** [Your Department's Rule on Unpaid Orders](https://www.youtube.com/shorts/rXHEyxXZI5Q)

<!-- /video -->

Departments really do differ on this, so pick the rule that matches yours.
Under **Payments**, **What happens to an unpaid order?** offers three:

| Setting                                      | What happens to a member who has not paid                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **No payment gate**                          | Their shirt is ordered and they can collect it. You chase the money separately. This is the starting setting                                                                         |
| **Payment required before pickup**           | Their shirt _is_ ordered, along with everyone else's. They cannot collect it until they pay                                                                                          |
| **Payment required before the vendor order** | Their shirt is **not ordered at all**. They are left out of the vendor order until they pay. Their order cannot be marked ordered either, because the vendor was never told about it |

Under the third rule, held-back orders are **shown** on the Tally, not quietly
dropped. You need to see who is left out, and chase them, before the order
goes in. Record their payment and they rejoin the totals at once.

The three rules are shown side by side, with what each does to the vendor
order and to pickup. You choose before there is a catalog to test against, so
the screen explains each one. **Change it whenever your practice changes.** It
governs what happens next and never undoes a step already taken. Switching
mid-window will not un-order anything you already sent.

Under either of the last two rules, marking an unpaid order **fulfilled** is
refused, and the message gives the balance. Moving a window's orders to
fulfilled in one go still works: the paid orders go through, and the unpaid
ones come back listed by order number. Recording the payment _or_ waiving the
balance releases an order. So a free replacement clears the rule without money
changing hands.

Under **No payment gate** and **Payment required before pickup**, every step
before the handover still happens. The shirt is ordered, received and marked
ready for pickup either way. Only putting it in the member's hands waits.

Under **Payment required before the vendor order**, an unpaid order stops
sooner. It cannot be marked **ordered** or **ready for pickup** until it is
paid or the balance is waived. The message gives the balance.

### Notifications

<!-- video: 13j-nine-emails-vertical.mp4 -->

> **Short:** [The Nine Emails Your Store Sends](https://www.youtube.com/shorts/ootaLVANT7g)

<!-- /video -->

The **Notifications** section lists every email the store can send, in two
groups, each with a line saying who receives it. Untick one and the department
stops sending it. All nine start switched on.

**Order notices**

| Switch             | Who gets it, and when                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| Order confirmation | The member, the moment they order: their receipt and how to pay                                                 |
| Status changes     | The member, when their order is ordered, ready for pickup, picked up or cancelled                               |
| Payment receipts   | The member, when you record a payment, waive one or record a refund                                             |
| Payment reminders  | Members who still owe, after the number of days in **Payment reminder after (days)**                            |
| New order alert    | You and the addresses in **Extra recipients for new order alerts (comma-separated)**, each time a member orders |

**Order window notices**

| Switch                       | Who gets it, and when                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| Ordering is open             | Every active member, when a window opens                                                           |
| Last call                    | Every active member, the hours set in **Last call reminder (hours before close)** before it closes |
| Ordering has closed          | Everyone who ordered in that window                                                                |
| Order placed with the vendor | Members whose orders went to the vendor, when you record the vendor order                          |

Two of these catch people out:

- **Status changes** also covers the cancellation email. Untick it and a member
  whose order is cancelled hears nothing.
- **Payment receipts** covers refunds and waivers as well as payments.

**Members choose too.** A switch here decides whether the store sends a notice
at all. Each member then chooses, under **My Account → Notifications**, which
optional groups they receive. The window notices and the vendor-order email are
**Store announcements**. Payment reminders are **Your store balance**
_(2026-11-22)_, a group of their own, so a member who mutes announcements is
still told what they owe. Both are on unless the member turns them off. The
confirmation, status, cancellation and receipt emails are **Store receipts**,
which nobody can turn off.

**Nobody learns who else got a notice.** The four window notices go as a
separate email to each member, never one email to everyone. Every order notice
goes only to the member whose order it is. The **New order alert** is the one
exception: it is a single staff email, so you and the extra recipients see each
other's addresses.

**A switch is a ceiling.** Actions with an "email" box (opening a window,
closing one, recording the vendor order) can still skip a single send. A
window can also choose not to announce itself. Neither can send a notice you
have switched off here.

Some of what the emails say is set here rather than in the email wording:

- the payment instructions and per-method notes, under the pay buttons
- the receipt footer, at the end of the confirmation
- a window's pickup instructions, in every notice about that window
- the one-off message you can type when you open, close or record the vendor
  order

The rest of the wording can be edited too; see
[Rewriting one properly](#rewriting-one-properly). The layout, logo and colours
come from your department's email branding.

### Seeing one before you send it

<!-- video: 13k-preview-email-vertical.mp4 -->

> **Short:** [Preview Your Store Email Before You Send It](https://www.youtube.com/shorts/TNP8UocEf2Y)

<!-- /video -->

Every switch has a **Preview** button. It opens the actual email: subject,
layout, your logo, and the pay buttons as a member's phone shows them. It uses
a sample job-shirt order and a sample window.

The sample order is made up. Everything your department controls is real: the
Venmo handle, the cash instructions, the receipt footer, the store name and
your branding all come from your saved settings. So the preview is the quickest
way to check: _is my cashtag right? does the Zelle handle read properly? did I
leave a method ticked that I never filled in?_ A method you do not accept is
not there.

Three things to know:

- The preview uses **saved** settings. Save your changes before you look.
- **Status changes** has a second button, **Cancellation**, under
  **Preview** _(2026-11-22)_. It shows the cancellation email that switch also
  governs, and **Send this to me** works on it too.
- You can preview a notice that is switched off. The preview says so at the
  top. That way you can see what you are deciding about.

![Store Settings with the Status changes email controls and the Order cancelled email preview](./images/18-11-preview-cancellation.png)

_(2026-12-13)_ The preview now shows the email. Before this fix every store
email preview opened blank; **Send this to me** was the only way to see one.

Previewing sends nothing and records nothing. It does not create an order,
touch a window or email anybody, including you.

### Sending it to yourself

<!-- video: 13l-test-to-me-vertical.mp4 -->

> **Short:** [Mail Yourself a Test Before Anyone Else Gets It](https://www.youtube.com/shorts/e4Ajmy-__gs)

<!-- /video -->

Inside the preview, **Send this to me** emails you the same notice with the
same sample order. A preview on screen is not an inbox. Gmail and Outlook
change how emails look, and only a real email shows whether the Venmo button
opens Venmo on a phone.

It goes to **your** address only; there is no box for anyone else's. The
subject starts with `[TEST]` and the email opens with a banner saying it is a
test. The sample mentions order ORD-2026-0042, and an unmarked copy could be
acted on weeks later.

If your department has not finished setting up email, it tells you so rather
than claiming it sent something. Every test is recorded in **Communications →
Message History** like any other email.

### Rewriting one properly

<!-- video: 13m-rewrite-store-email-vertical.mp4 -->

> **Short:** [Rewrite What Your Store Emails Say](https://www.youtube.com/shorts/1XtYeuFNrw8)

<!-- /video -->

The switches, previews and test sends are in the Notifications section. The
_words_ are in **Communications → Email Templates**, with your welcome message
and password reset. Look for the ten templates whose names begin **Store —**.

There are ten, not nine, because the cancellation notice has its own template
even though it shares the "status changes" switch. "Your order is ready" and
"your order is cancelled" should not read the same.

Edit the subject and body like any other template. Some parts cannot be typed
out, such as the table of items and the pay buttons. The store fills these in
from placeholders:

| Placeholder                                                                | What appears there                                                         |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `{{items_table_html}}`                                                     | The ordered items, with sizes, embroidery text and prices                  |
| `{{payment_block_html}}`                                                   | Balance due, a pay button per method you accept, your payment instructions |
| `{{receipt_footer_html}}`                                                  | Your receipt footer                                                        |
| `{{window_extra_html}}`                                                    | Whatever that notice adds: the closing time, the vendor, the delivery date |
| `{{order_number}}`, `{{first_name}}`, `{{balance_due}}`, `{{window_name}}` | Exactly what they say                                                      |

The editor lists every placeholder for the template you have open, and its
preview fills them with sample data.

Two things worth knowing:

- **Deleting a placeholder really deletes it.** Take `{{payment_block_html}}`
  out of the confirmation and members are no longer told how to pay.
- **Reset to default** puts the original wording back. Making a template
  inactive does the same, but keeps your edit.

Until you change them, members get the store's standard wording. Whichever
version is in force, **Preview** and **Send this to me** show you _that_ one.
So edit here, then go and look.

Times in store emails, such as a window's closing time, use your department's
time zone from **Organization Settings → General → Profile**.

### When it doesn't do what you expect

<!-- video: 13n-reworded-never-arrived-vertical.mp4 -->

> **Short:** [Why Your Reworded Email Never Arrived](https://www.youtube.com/shorts/DSoEgJ0RWts)

<!-- /video -->

| What you did                                     | What happens                                                                         | What to do                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Edited a template and nobody got it              | The **switch** for that notice is off. Editing the words does not turn it on         | Tick it under **Settings → Notifications**                                                                                  |
| Deleted a template to "start over"               | You get the standard wording back, not your earlier version                          | Use **Reset to default**; it does the same thing more simply                                                                |
| Made a template inactive                         | The store goes back to its standard wording, and your edit is kept                   | This is the safe way to undo: nothing is lost                                                                               |
| Left the subject blank                           | The standard subject is used                                                         | An email with no subject looks like spam, so the store never sends one                                                      |
| Rewrote the formatted version but not plain text | Nearly everyone sees your version; the few with plain-text email see the old wording | Edit the plain-text version too, or leave both alone                                                                        |
| Mistyped a placeholder, like `{{ordr_number}}`   | It shows as nothing. No braces reach the member, but no order number does either     | Copy placeholder names from the list in the editor                                                                          |
| Removed `{{payment_block_html}}`                 | Members are no longer told how to pay                                                | Put it back                                                                                                                 |
| Cannot find a store notice in **Schedule Email** | They are left out on purpose                                                         | Store notices belong to a real order. Sent by hand there is no order, so it would send "Order received" over an empty table |
| Email says "Hi ," with no name                   | The order has no first name on it                                                    | Check the member's profile has a first name                                                                                 |

One more: **Order Status Change covers two emails.** One is the automatic
"your order is now ready for pickup". The other is a note you type on an order
and send. They share a template, so word it to read for both. The standard
wording does.

Everything the store sends is logged in **Communications → Message History**,
with a type beginning `storefront_`. So "did she ever get the reminder?" has
an answer.

![The Department Store console on Store Settings: the activity counts, the four area cards with Store Settings chosen, and the Settings page with Store is live for members, the storefront details, the payment method checkboxes and the three choices under What happens to an unpaid order?](./images/18-02-store-admin.png)

---

## Building the Catalog

<!-- video: 13-store-02-catalog.mp4 -->
<!-- /video -->

Open the console's **Catalog** page (under **Selling**) and select **New item**.

The screens call catalog entries _items_ and their size or colour choices
_options_. This guide does too.

| Field                                         | Notes                                                               |
| --------------------------------------------- | ------------------------------------------------------------------- |
| **Name**, **SKU (optional)**, **Description** |                                                                     |
| **Category**                                  | Used for grouping                                                   |
| **Price**                                     | Required. The price before any option adds to it. Type 0 for free   |
| **Department cost (optional)**                | What you pay the vendor. Never shown to members                     |
| **Status**                                    | **Draft** (hidden), **Active (for sale)** or **Archived** (retired) |
| **Max per member**                            | How many one member can order                                       |
| **Stock on hand**                             | How many you have now. Orders lower it (see below)                  |
| **Limit sales to stock on hand**              | Stops orders once stock runs out                                    |
| **Taxable**                                   | Adds the store's sales tax to this item                             |
| **Requires an option (size/color)**           | The member must pick an option                                      |
| **Internal notes (not shown to members)**     | Notes for staff                                                     |

Use **Draft** while you build. Add the item, add the photo, set up options,
then switch it to **Active (for sale)**.

![The New item form: Name, SKU, Description, Category, Price and Department cost, Status on Draft with the note that draft items aren't shown to members and to choose Active to sell it, then the stock, tax, option and personalization settings](./images/18-06-catalog-item-form.png)

---

## Options: Sizes and Colours

Add **options** for anything a member has to choose between: S/M/L/XL, navy
or black, men's or women's cut. Use **Add option** on the item form.

Each option has:

- **Label**: what the member picks, such as "XL" or "Navy — Women's"
- **+/- price**: added to the item's price. `+3.00` on 2XL is the usual case;
  a negative amount works too, for a youth size for example, but not one that
  takes the price below zero. _(2026-11-18)_ An item, option or order-window
  price that would put any option below zero is refused when you save it, and
  checkout refuses a line priced below zero, including one saved before this
  rule. Before, a below-zero line could make an order total zero or less,
  which was created already paid.
- **Stock**: counted per option, not just per item. Leave it blank to count
  only the item's own stock

**Stock is what you have on hand** _(2026-12-22)_. With **Limit sales to stock on
hand** ticked, each order lowers the item's count and its option's count, and
cancelling the order puts them back. Cancelling an order that was already
fulfilled does not, because the member has the goods: if they come back, add
them to the count yourself. One count serves every order window, so a
unit sold in one window is not offered again in the next. When a delivery
arrives, or you hand something out outside the store, edit the item and enter the
new number on hand. Before, each window started again from the full count: check
each item's number once and set it to what is on your shelf.

Tick **Requires an option (size/color)** on the item if the member must pick
one.

**Sizes are listed in garment order** (XS, S, M, L, XL, 2XL…), not
alphabetically.

---

## Personalization

<!-- video: 8aq-thread-colour-vertical.mp4 -->

> **Short:** [Thread Colour on a Brass Plate](https://www.youtube.com/shorts/erIgWVHAwuc)

<!-- /video -->

For items with a name embroidered or engraved on them. On the item:

| Setting                                                   | Effect                                                                                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Members can personalize this item (name, callsign, …)** | Adds a text box to the member's order                                                                                                                                                        |
| **Prompt shown to the member**                            | What the box says, such as "Name to embroider". Left blank, it reads "Add name embroidery" or "Add name engraving", and the empty box shows that prompt for the method chosen _(2026-12-13)_ |
| **Upcharge per unit**                                     | Extra charge for each personalized item                                                                                                                                                      |
| **How is it applied?**                                    | **Embroidered** (stitched into cloth: shirts, polos, caps) or **Engraved** (cut into metal: coins, badges, plaques). This decides what the vendor sheet asks for                             |
| **Thread color**                                          | Embroidered items only. The colour the vendor stitches in, and the colour members see their name previewed in. Engraved items do not offer it                                                |
| **Maximum characters**                                    | The vendor's limit. Starts at 30                                                                                                                                                             |
| **Required — the member must enter text**                 | Members cannot order without filling it in                                                                                                                                                   |

Embroidery and engraving are separate jobs. An engraved item asks only what
engraving needs; it never asks for a thread colour.

Two shirts with different names are always **separate lines**, never one line
with quantity 2. They are different items, and your vendor needs them listed
separately.

---

## Product Photos

Save the item first, then open it again and select **Upload photo**. Photos can
be JPEG, PNG or WebP, up to 5 MB. Each photo is converted on upload, so the
saved file is smaller than the one you sent.

Members shop by picture. A catalog of text sells nothing.

---

## Order Windows

<!-- video: 13-store-03-windows.mp4 -->
<!-- /video -->

Open the console's **Order Windows** page (under **Selling**) and select **New order window**.

A window is an ordering period. You open it, members order, you close it, and
you place one bulk order with the vendor.

| Status    | Meaning                                              |
| --------- | ---------------------------------------------------- |
| Draft     | No opening time set; hidden from members             |
| Scheduled | Has an opening time but is not open yet              |
| Open      | Members can order                                    |
| Closed    | No new orders; existing ones carry on to fulfillment |
| Fulfilled | Everything handed out                                |
| Cancelled | Called off                                           |

**More than one window can be open at once.** Members land on the one that
closes soonest, because that is their nearest deadline. They get a switcher for
the others. So an apparel window and a Class B uniform window can run side by
side.

When you create a window, offer either **all active products** or a chosen
list. The chosen list is how you run a "Class B uniforms only" window without
archiving the rest of the catalog. The dates go in **Opens** and **Closes**.

**Opening and closing on its own** _(2026-11-22)_. A window with an **Opens**
time is **Scheduled**; one without is a **Draft**, which only **Open
ordering** opens. Adding an opening time to a draft later, or clearing it from
a scheduled window, moves it between the two. Before 2026-11-22 a draft given
its opening time afterwards stayed a draft and never opened. An open or closed
window keeps its status whatever you edit.

With **Open automatically at the scheduled time** and **Close automatically at
the scheduled time** ticked, The Logbook opens and closes the window at those
times, checking every 15 minutes. When it is set to close automatically, the
closing time is exact for members:

- The window drops out of the member store at its closing time, and an order
  placed against it after that is refused, even if the console still shows it
  open for a few minutes until it is closed.
- **Open ordering** is refused once that closing time has passed: "This
  window's closing time has passed. Move the closing time later, or turn off
  closing automatically, before opening it." Opened, it would close again
  within 15 minutes, and members would get "ordering is open" and then
  "ordering has closed".
- A scheduled window whose whole period passed without it opening stays
  **Scheduled**. Edit its dates, then open it.

With **Close automatically at the scheduled time** unticked, the closing time
is only what members are told. Orders keep coming in until you select **Close
ordering**.

![The order window form with opening and closing times and both automatic schedule switches on](./images/18-10-window-auto-open-close.png)

Each window row has **Open ordering** and **Close ordering**, and the
confirmation button repeats the same words.

- Opening a window can **Email the membership**. Nothing is sent while the store
  itself is switched off, because members could not order _(2026-12-23)_.
- Closing it can **Email everyone who ordered about what happens next**.
- Either can carry an **Extra message for the email (optional)**.

The last-call email goes out by itself, the number of hours in **Last call
reminder (hours before close)** before closing, if that notice is switched on.

Closing times in these emails use your department's time zone.

### Cancelling or deleting a window _(2026-12-12)_

<!-- video: 8cr-cancel-or-delete-window-vertical.mp4 -->

> **Short:** [Cancel a Store Window, or Delete It](https://www.youtube.com/shorts/uspArz5xZC4)

<!-- /video -->

A window you no longer want can be called off from its row. Which button you
get depends on whether the window ever took an order:

| Window                                                                  | Button            | What it does                                        |
| ----------------------------------------------------------------------- | ----------------- | --------------------------------------------------- |
| Has taken at least one order, and is not already Cancelled or Fulfilled | **Cancel window** | Cancels the window and every order still open in it |
| Has never taken an order                                                | **Delete**        | Removes the window entirely                         |

A window whose orders were all cancelled still counts as having taken
orders, so it gets **Cancel window**, not **Delete**.

**Cancel window** asks "Cancel _window name_?" first. Select **Cancel window**
to go ahead, or **Keep window** to back out. When you go ahead:

- Every order in the window that is not already fulfilled or cancelled is
  cancelled, with the reason "The order window was cancelled", and each
  member is emailed (the cancellation notice under **Status changes**).
- The window reads **Cancelled** and cannot be reopened.
- Orders already fulfilled are left as they are.

Nothing is cancelled if any open order in the window has a payment recorded,
or a payment report waiting for you to check. The message names those orders:
"These orders have money recorded or a payment report waiting: ORD-…. Refund
or settle them before cancelling the window." Record a refund, confirm or turn
down the payment report, then cancel the window again. Cancelling a window
never refunds money on its own.

**Delete** asks "Delete _window name_?" with **Delete window** and **Keep
window**. Use it for a window created by mistake or never opened. If an order
arrived in the meantime, the delete is refused with "This window already has
orders — cancel it instead of deleting".

![Order Windows shows Cancel window for Fall shirt orders and Delete for the draft Spring hats window](./images/18-12-window-cancel-delete.png)

![Cancel Fall shirt orders confirmation explaining the consequences and showing Keep window and Cancel window](./images/18-13-window-cancel-confirm.png)

![The Department Store console on Order Windows, under the Selling area card: New order window, and the open Fall 2026 Order Window with its dates, order totals and Record vendor order, Close ordering, Tally and Edit](./images/18-03-order-windows.png)

---

## Placing an Order (Member View)

<!-- video: 13-store-04-member.mp4 -->
<!-- /video -->

Select **Department Store** in the sidebar.

1. Browse the items in the open window.
2. Pick a size or colour if the item has options.
3. Type the name to embroider or engrave, if offered. It is sent to the vendor
   exactly as you type it, capitals included.
4. Set the quantity and tap **Add to cart · $(line total)**.
5. Tap **Review order** and check the cart: subtotal, tax, shipping and total.
   The cart is kept **in this browser**, per member and per order window, so a
   reload or a phone discarding the tab does not empty it. Prices come from the
   current catalog, and a line whose product or size is no longer offered is
   dropped. The saved cart is removed when you place the order, when the window
   closes, and at sign-out. _(2026-10-27)_
   _(2026-12-11)_ On a shared station computer, the cart on screen and
   **My Orders** are also cleared when one member signs out and the next signs
   in. Before, the next member could be shown the previous member's cart
   (personalization names included) and their orders, and the next item
   they added saved that cart under their own name.
6. On the checkout page, under **Pickup or shipping**, choose **Pick up** or
   **Ship to me**. Shipping asks for a **Shipping address**; leave it blank and
   the box is flagged before anything is sent. _(2026-11-18)_ An address is sent
   and kept only for a shipped order: if you type one and then switch to
   pickup, it is dropped. Reloading or bookmarking the checkout page now keeps
   you on it with your cart, rather than sending you back to the store.
7. Choose how you will pay.
8. Add **Notes for the quartermaster (optional)** if you need to, then tap
   **Submit order**.

_(2026-11-15)_ If you chose shipping and left the address empty, **Submit
order** says _"Enter the address to ship to, or choose pickup."_ under
**Shipping address**, and nothing is sent. If the store refuses the order for
another reason, the reason stays on the page beside **Submit order** and your
cart is kept.

_(2026-12-24)_ If the connection drops while your order is being sent, stay on
the page and tap **Submit order** again. If the first try did go through, you
get that same order, not a second one. If you reloaded the page or closed the
app, look under **My Orders** before you submit again.

You get an order number like `ORD-2026-0042` and a confirmation email. That
number links your payment to your order, so keep it.

If the store is closed, or no window is open, the page says so instead of
showing an empty catalog.

> **What if I am not cleared to staff?** _(2026-12-27)_ You can order, unless
> your department has chosen to stop orders for that reason. Then the store says
> _"Your department does not take store orders from members while they are not
> cleared to staff. Your profile says why you are not cleared."_ Orders you
> already placed are kept. See
> [What Each Reason Stops](./01-membership.md#what-each-reason-stops-2026-12-27).

> **What if several members order the last few at once?** For an item limited
> to stock on hand, only the orders the stock can cover are accepted. The rest
> are refused with a message such as _Only 1 of 'Station T-Shirt' remain
> available_.

> **What if I ordered by mistake?** On **My Orders**, **Cancel order** is
> offered while the order is still **Submitted** or **Awaiting payment** and no
> money is on it. _(2026-12-22)_ Once a payment is recorded, or you have reported
> one, the button is gone; ask the store's staff to cancel the order and return
> the money. Staff are told whenever a member cancels an order.

---

## Paying (Member View)

<!-- video: 13a-pay-from-phone-vertical.mp4 -->

> **Short:** [Pay Your Store Order From Your Phone](https://www.youtube.com/shorts/Zlq4l7QYTGM)

<!-- /video -->

<!-- video: 13b-no-zelle-button-vertical.mp4 -->

> **Short:** [Why There's No Zelle Button](https://www.youtube.com/shorts/0Yqos2pLANM)

<!-- /video -->

<!-- video: 13c-sent-not-paid-vertical.mp4 -->

> **Short:** ["I've Sent Payment" Doesn't Mean Paid](https://www.youtube.com/shorts/VTCv4utVYEs)

<!-- /video -->

**My Orders** shows each order with its balance and a button for every payment
method the department has set up.

| Method                 | What you get                                                                  |
| ---------------------- | ----------------------------------------------------------------------------- |
| Venmo                  | A button that opens Venmo with the amount **and your order number** filled in |
| PayPal                 | A button with the amount filled in. Type your order number in the note        |
| Cash App               | A button with the amount filled in. Type your order number in the note        |
| Zelle                  | The department's Zelle details, tap to copy. Use them in your own bank's app  |
| Check, cash or payroll | Who to pay and the instructions                                               |

Three things worth knowing:

- **You are not stuck with the method you picked at checkout.** Every method
  the department set up stays available. If you chose Venmo and only have Cash
  App, use the Cash App button.
- **Zelle has no button, on purpose.** Zelle lives inside your bank's app and
  has no web link. All anyone can give you is the details to type.
- **Where the button cannot carry your order number, type it.** The screen
  shows "Include **ORD-…** as the reference on your payment." It is how your
  treasurer matches your payment to your order. Without it, your payment waits
  in a queue for someone to chase.

After paying, tap **I've sent payment** and enter the reference: a Venmo
transaction, a check number, and so on. Your payment then reads **Reported —
needs verification**. That tells the quartermaster to look; it does not mark
you paid. Someone confirms the money really arrived.

To record a different plan, select **Change payment method** under the order
and pick from the methods the store accepts. It is offered only on your own
orders, while a balance is due, the order is not cancelled, and no payment
report is waiting to be checked.

![A member changing the payment method on their own order: a method picker over the department's payment handles and the "I've sent payment" report](./images/19-07-member-payment-method.png)

**Say this out loud in training: the department is not taking the money in the
app.** The method picker records _how_ a member means to pay. **I've sent
payment** records _that they say they have_. Both are claims the treasurer
checks against the real account. No card is charged and no money moves in The
Logbook.

![My Orders showing an unpaid order with its balance and payment options](./images/18-04-my-orders-unpaid.png)

---

## Working the Orders

<!-- video: 13-store-05-orders.mp4 -->
<!-- /video -->

<!-- video: 13-store-08-workflow-counts.mp4 -->
<!-- /video -->

The **Overview** tab is where a stint of order work starts.

- **New (24 hours)** counts recent orders.
- **Collected (open window)** totals what the current window has taken in.
- **Order workflow** counts the orders in each status, from Submitted to
  Cancelled. Select a count to open the **Orders** tab filtered to that status.
  A grid reading **Paid 2** opens a list of those same two orders.
- **Updates from the last 7 days** lists recent activity, newest first: orders
  placed, status changes, payments reported and recorded, refunds and messages.

![The store console's Overview: the activity counts across the top and the order-workflow breakdown counting each order status the Orders list can be filtered by](./images/19-08-store-admin-activity.png)

The **Orders** tab has a search box and four filters: window, order status,
payment status and **payment method**. The payment method filter is how you
reconcile. Each app pays out separately, so "show me everyone who paid by
Zelle" is the question you have in front of a bank statement.

Each row gives when the order came in, its number of items, its total and,
while money is still owed, how much is due ("2 items · $45.00 · $20.00 due").
**A cancelled order shows no amount due** _(2026-12-20)_: its unpaid balance
stays on the record, but nobody owes it, which is how the order's own dialog
and **My Orders** already read it, and the row has no **Mark paid** button.
Before, the list printed "$… due" beside the **Cancelled** badge.

**Cancelled orders still holding money** _(2026-12-22)_: when a cancelled order
has a payment that was not refunded, the Administration hub lists it under what
needs attention. Selecting it opens **Orders** showing only those orders. Record
the refund on each and it leaves the list. **Clear** shows every order again.

![The store console's Orders tab narrowed to paid orders, the list showing only the two the status filter matches](./images/19-06-store-admin-orders.png)

Open an order to work on it:

| Action                                | What it does                                                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Mark paid in full ($…)**            | Settles the whole remaining balance in one step                                                                                             |
| **Record payment**                    | Records a specific amount (part payments)                                                                                                   |
| **Record refund**                     | Records money going back: an amount and a reason, then a confirmation. See [Recording a refund](#recording-a-refund-2026-11-18)             |
| **Waive payment**                     | Settles the balance without collecting money. Needs a **Reason (shown to the member)**. The window's collected total does not change        |
| **Change status** → **Update status** | Moves the order on: Awaiting payment, Paid, Ordered from vendor, Ready for pickup, Fulfilled (Ready to ship and Shipped on a shipped order) |
| **Send an update** → **Send update**  | Sends the member a note, in the app, by email, or both                                                                                      |
| **Internal notes** → **Save notes**   | Notes only staff see                                                                                                                        |
| **Cancel order**                      | For an order that will not be filled. Takes an optional **Reason for cancelling (shown to the member)** and emails the member               |

The order also shows its **Timeline**: everything that has happened to it.

**When an action is refused** _(2026-11-15)_. Each section of the order is
saved on its own. A refusal is shown on the box it is about (an **Amount**, a
**Reference**, a **Reason**) or at the top of that section, and what you typed
stays, so you can correct it and try again. Other sections are not touched.
**Send update** is no longer greyed out until it is ready: pressing it says
what is missing, either the message or a choice of **In-app notification**,
**Email** or both.

**What the member asked for** _(2026-11-14)_. The order shows a **Delivery**
box: **Pick up** or **Ship to the member**, the **Ship to** address on a
shipped order, and the **Member's notes** from checkout. Below the total are
the lines behind it: **Subtotal**, then **Tax**, **Shipping** and **Discount**
when the order has them. A pickup order never shows an address, even if one
was typed at checkout. The member sees the same details on their order in
**My Orders**, labelled **Ship to me** and **Your notes**.

**A shipped order says shipped** _(2026-11-18)_. An order the member chose to
have shipped goes through the same statuses, but wherever that one order is
shown or emailed, **Ready for pickup** reads **Ready to ship** and
**Fulfilled** reads **Shipped**: the member's progress steps and badge, the
order dialog's badge and status picker, the Orders list row, recent orders on
the Overview, the timeline and the status email. Filters and counts that mix
pickup and shipped orders keep the general names.

**Which status moves are allowed** _(2026-11-14)_. **Change status** moves an
order forward as before. Moving it back is only for correcting fulfilment,
among **Ordered from vendor**, **Ready for pickup** and **Fulfilled**. Moving
an order back from **Fulfilled** clears when it was fulfilled and the
quantities handed over. An order never goes back to Submitted, Awaiting
payment or Paid. Choosing the status it already has does nothing and sends no
email. Anything else is refused with a message saying why, such as _"An order
cannot move back from ordered from vendor to paid. Its payment stages follow
the payments recorded against it."_ In a bulk change,
a refused order is skipped and listed, and the rest move.

### Cancelling an order _(2026-11-14)_

<!-- video: 8fc-cancelling-an-order-vertical.mp4 -->

> **Short:** [Cancel an Order That Won't Be Filled](https://www.youtube.com/shorts/p_u-DrHMM1E)

<!-- /video -->

Use the **Cancel order** section at the bottom of the order, for an order that
will not be filled:

1. Type a **Reason for cancelling (shown to the member)** if you want one.
2. Select **Cancel order**, then **Cancel order** again to confirm. **Keep
   order** backs out.
3. The member is emailed (the cancellation notice under **Status changes**,
   on by default). A cancelled order cannot be reopened.

Cancelling does not refund money. When a payment is already recorded, the
confirmation says so. After cancelling, use **Record refund** to record the
money going back. A cancelled order shows the date and reason in a notice
below the items and totals, above the remaining actions, and hides the Payment section (**Mark paid**, **Record payment**, **Waive
payment**), **Change status** and **Balance due**. The **Refund** section
stays whenever money has been paid.

To move many orders at once, select them on the **Orders** tab. Then use
**Mark selected paid** or **New status for selected orders**. "Everything's in,
mark them all ready for pickup" is one action, not forty. Changing a filter
unticks every order, so an action never reaches one you cannot see
_(2026-12-23)_. **Export CSV** downloads the orders your filters show, one row
for each item ordered.

### Two statuses, not one

<!-- video: 13f-two-statuses-vertical.mp4 -->

> **Short:** [Paid But Not Ordered — Why Two Statuses](https://www.youtube.com/shorts/j10wDL0p8dk)

<!-- /video -->

Every order has an **order status** and a **payment status**, and they move
separately:

- A member can pay for a shirt you have not ordered from the vendor yet.
- A shirt can be on the shelf, ready for pickup, while the member still owes
  for it.

That is why they are separate. Combining them would make one wait on the other.

Payment statuses are **Unpaid**, **Reported — needs verification**,
**Partially paid**, **Paid**, **Refunded** and **Waived**.

---

## Recording Payment

The common case is **Mark paid in full**. The money arrived for exactly what was
owed, and you just need to say so. It reads the balance from the order, so
there is no amount to mistype.

### Record how they _actually_ paid

<!-- video: 13h-record-how-paid-vertical.mp4 -->

> **Short:** [They Said Venmo and Paid Cash — Record It Right](https://www.youtube.com/shorts/tjGOfFoI-Ew)

<!-- /video -->

**Paid by** starts on the method the member chose at checkout. Change it if
they paid another way. Casey picked Venmo, then handed you cash at drill:
record it as **Cash**.

This matters more than it looks. Leave it as Venmo, and your treasurer checks
the Venmo payout, finds one payment missing, and has no way to find out why.
The **Reference** box beside it takes whatever identifies the payment: a Venmo
transaction, a check number, or just "handed over at drill".

Use **Record payment** when someone pays part of the balance, or when the
amount you record must differ from it.

Use **Waive payment** when the balance goes away without money: a replacement
for a faulty item, or something the department is giving free. It is recorded
as a waiver, not a payment, so your totals stay true.

You can waive a part-paid order's balance, but not a paid one. If someone
records the last payment while you have the order open, your waiver is refused
with "This order is already paid. Refund it instead of waiving it." Use
**Refund** if the money should go back.

Orders where the member tapped **I've sent payment** read **Reported — needs
verification**. That is your queue. Filter the **Orders** tab by that payment
status, confirm the money arrived, then mark it paid.

**A reported payment that never arrived** _(2026-11-21)_. The order dialog's
"The member reported paying" note has a **Not received** button. It asks
"Mark this payment as not received?" first; **Keep checking** backs out. Once
confirmed, the order goes back to unpaid (or part paid, if some money was
already recorded) and the reported reference is cleared. The member is emailed
that the payment they reported could not be verified and the balance is still
owed. Payment reminders start again, and the member can choose another way to
pay. Nothing is taken off what was already recorded, because a report never
added to it.

![An order with a member-reported payment reference and the Not received button](./images/18-09-payment-not-received.png)

![The Mark this payment as not received confirmation offers Keep checking and Not received](./images/18-09-payment-not-received-confirm.png)

**A typed payment cannot be more than the balance** _(2026-11-18)_. **Record
payment** refuses an amount above the balance due, and any payment on an order
already paid in full. If a member really did send too much, record what was
owed and refund the rest. A PayPal payment applied from
[Automatic PayPal Reconciliation](#automatic-paypal-reconciliation) is the
exception: it records what actually arrived, so an overpayment is not lost.

**Overpaid orders** _(2026-11-18)_. When more than the order total has been
recorded (an applied PayPal payment for too much), the order dialog says how
much more, that it is owed back to the member, and offers **Refund the $…
excess**. It asks first, then records exactly that amount going back and
leaves the order **Paid**. The member sees the amount as **Owed to you** on
**My Orders**.

### Recording a refund _(2026-11-18)_

<!-- video: 8dh-record-a-refund-vertical.mp4 -->

> **Short:** [Cancel a Paid Order, Then Record the Refund](https://www.youtube.com/shorts/MUeD047Dx10)

<!-- /video -->

**Refund** is its own section of the order, shown whenever money has been
paid, cancelled orders included.

1. **Amount to refund** starts at everything paid. Change it for a part
   refund; it cannot be zero or more than was paid.
2. Type a **Refund reason (shown to the member)**, for example "Hoodie
   returned unworn".
3. Select **Record refund**. The confirmation names the amount and the member;
   confirm with **Refund $…**, or **Not now** to back out.

The member is emailed when the store's **Payment receipts** notice is on, as
it is by default. A refund records money going back; send the money
itself the way it came in. A refund that leaves the order paid in full (for
example, refunding only an overpayment) keeps it **Paid**; otherwise it reads
**Partially paid** or **Refunded**. Before this change, **Refund** was a single
tap that refunded everything and emailed the member, with no amount and no
confirmation.

---

## Automatic PayPal Reconciliation

<!-- video: 13-store-06-paypal.mp4 -->
<!-- /video -->

<!-- video: 13e-paypal-marks-paid-vertical.mp4 -->

> **Short:** [Let PayPal Mark Your Orders Paid](https://www.youtube.com/shorts/vIMWQ27iIcc)

<!-- /video -->

This is optional. If your department has a PayPal **Business** account, an
administrator can connect it on the **Integrations** page, under **PayPal**.
PayPal then tells The Logbook what it received. Orders whose payment carries
the order number settle themselves, with nobody marking them paid.

Full setup:
[Integrations guide, PayPal section](./16-integrations.md#paypal-store-payment-reconciliation).

A payment settles by itself only when **both** are true:

1. The reference names exactly one order number, such as `ORD-2026-0042`.
2. The amount is exactly the order's balance.

Everything else goes to the console's **Payments** tab for you to decide:

| What you see          | What happened                                                        |
| --------------------- | -------------------------------------------------------------------- |
| Applied               | Matched and settled; nothing for you to do                           |
| Matched — not applied | Would have settled, but automatic settlement is off                  |
| No order found        | No order number in the reference                                     |
| Needs a decision      | The amount does not match, or the order is cancelled or already paid |
| Dismissed             | You decided it was not a store payment                               |

For each one you can **Apply to order** (typing the order number, such as
`ORD-2026-0042`, if none was found)
or **Dismiss** it. Dismiss is for a donation, dues, or a refund that is not
store business.

Payments that match nothing still appear here, because the money
has already left the member's account, so a person has to see it.

**Why only PayPal?** Venmo has no way to report personal transfers, and Zelle
runs inside each bank. PayPal is the only one that can report back.

The **Payments** tab only ever shows what PayPal reported. There is no way to
add a row by hand. A department without PayPal connected has an empty
Payments tab.

---

## Telling the Vendor, and Telling the Members

<!-- video: 13i-tell-vendor-members-vertical.mp4 -->

> **Short:** [Tell the Vendor, Tell the Members, One Click](https://www.youtube.com/shorts/JLlYxYwpbNY)

<!-- /video -->

Once you have the Tally, place the order with your vendor. Then come back and
select **Record vendor order** on the window. (It reads **Update vendor order**
once recorded.)

| Field             | Why                                               |
| ----------------- | ------------------------------------------------- |
| Vendor            | Who it went to                                    |
| PO / reference    | Their order number, for when you have to chase it |
| Expected delivery | Goes in the email to members                      |

Recording it does three things at once, so they cannot drift apart:

1. Records who ordered it, the reference and when. "Has this been ordered
   yet?" is then answered by the record, not by memory.
2. Marks every order not yet with the vendor **Ordered from vendor**: those
   submitted, awaiting payment or paid. An order already **Ready for pickup**
   or **Fulfilled** is never moved back.
3. Emails the members whose orders went to the vendor, with the vendor and
   expected date (if you leave **Email everyone who ordered** ticked). Under
   **Payment required before the vendor order**, a member whose unpaid order
   was held back is not told it was placed, because it was not.

That email is the one members actually want. There can be six quiet weeks
between "ordering closed" and "come and pick it up". Without it, you answer the
same question a dozen times.

Orders your payment rule holds back are **skipped**, not marked ordered. They
were not on the sheet the vendor got. The result tells you how many moved and
how many were held, so you know who to chase.

**Recording it again is safe** _(2026-11-21)_. Once recorded, the button reads
**Update vendor order**, and the form says when it was recorded: "Already
recorded … Saving again updates the details. The recorded date moves to today
only if more orders are marked ordered." Use it to correct the vendor or
reference, or to send in the members who paid since. A box you empty is cleared
_(2026-12-23)_. Only the orders it newly marks **Ordered from vendor** get an
email, so nobody is told twice.

---

## Closing a Window and Ordering from the Vendor

<!-- video: 13-store-07-vendor.mp4 -->
<!-- /video -->

<!-- video: 13d-close-the-window-vertical.mp4 -->

> **Short:** [Close a Window, Get Your Vendor Order](https://www.youtube.com/shorts/_LgUjYDsIu8)

<!-- /video -->

1. **Close ordering.** No new orders; existing ones keep moving.
2. Open the window's **Tally**. It shows the money (order count, members,
   gross, collected, outstanding), then two tables.
3. **Order this from the vendor** is your purchase order: the quantity of each
   size, added up across every member. _"10 job shirts: 3 M, 2 L, 3 XL, 1 2XL,
   1 3XL."_ Send this to the vendor. Under the _payment before the vendor
   order_ rule, unpaid members are left out here and listed under **Held back**
   instead.
4. **Line detail** below it lists the same shirts by name. That is what the
   vendor stitches. On a personalized item the two always differ: ten shirts,
   ten names, five sizes.
5. If the vendor wants a file, use **Export CSV** on the **Orders** tab,
   filtered to the window. It keeps **every** order, unpaid ones included,
   because it is also the treasurer's record. So under the _payment before the
   vendor order_ rule, check the **Held From Vendor Order** column and remove
   the `yes` rows before sending it. Otherwise you send the vendor a sheet
   that undoes your own rule.
6. When the goods arrive, set the window's orders to **Ready for pickup** in
   one go.
7. Hand them out and mark them **Fulfilled**. Then select **Mark fulfilled** on
   the window. It is refused while any order in the window is still not
   fulfilled or cancelled, with a message saying how many ("2 orders are not
   fulfilled or cancelled yet. Finish or cancel them before marking the window
   fulfilled.").

The outstanding figure is your chase list. Filter the **Orders** tab by
payment status to see who still owes.

---

## Realistic Example: A Fall Job-Shirt Window

**Setup (September)**

1. **Settings:** tick Venmo, Cash App, Zelle and Check. Enter the Venmo
   handle, the `$cashtag`, the treasurer's Zelle email, and who checks are
   payable to. Under **What happens to an unpaid order?**, the department picks
   **Payment required before the vendor order**. They will not pay for a shirt
   someone might never pay for.
2. **Catalog:** create "Department Job Shirt", $45, taxable, max 2 per member.
   Add options S to 3XL, with `+3.00` on 2XL and 3XL. Save it, then upload a
   photo.
3. **Personalization:** prompt "Name for embroidery", **Embroidered**, maximum
   20 characters, $8.00 upcharge.
4. Leave it as **Draft** while you check its details in the catalog. Members
   cannot see a draft item, and there is no member preview of one. Then switch
   it to **Active (for sale)**.

**Opening (October 1)**

5. Create the window "Fall Apparel 2026", closing October 21, all active
   products. Select **Open ordering** with **Email the membership** ticked.

**During**

6. Orders arrive. 14 members order 19 shirts, 11 of them personalized.
7. Members pay by Venmo and Cash App from **My Orders**. Venmo payments carry
   the order number. Cash App payments need it typed, and the screen tells them
   so.
8. You mark each paid as the money lands. With PayPal connected, PayPal
   payments settle themselves.

**Closing (October 21)**

9. Select **Close ordering**. The Tally reads: 14 orders, 19 shirts, $952.00
   gross, $843.00 collected, $109.00 outstanding. 12 members paid, 2 have not.
10. **Order this from the vendor**: 2 M, 6 L, 7 XL, 1 2XL, 1 3XL. That is **17
    shirts**, not 19. **Line detail** lists the 9 names to embroider. Send
    both.
11. **Held back — unpaid (2 orders)** is underneath: 1 M and 1 2XL, $109.00
    between them. Their shirts are deliberately _not_ in the 17, not on the
    embroidery list, and their orders cannot be marked ordered. Chase them. The
    moment they pay, they rejoin the totals. Add them to this order if the
    vendor has not started, or to the next one.
12. Filter **Orders** by payment status for the reminder list.

**Fulfillment (November)**

13. 17 shirts arrive. Set the window's orders to **Ready for pickup** in one
    go. The 2 held-back orders are skipped, because there is no shirt on the
    shelf for them.
14. Hand them out at drill and mark them **Fulfilled**. The 12 paid orders
    move. The 2 unpaid ones come back by order number with what they owe, so
    you know who to find before handing anything over.
15. Select **Mark fulfilled** on the window once the 2 held-back orders are
    settled: paid, ordered and handed out, or cancelled. Until then it is
    refused with "2 orders are not fulfilled or cancelled yet."

---

## Troubleshooting

**A member says the store is empty.**
Check that a window is **Open** (not Draft or Scheduled) and that the items are
**Active (for sale)**. If the window offers a chosen list of items, check the
items are on it. Also check **Store is live for members** is on.

**Members can't order, but the console still shows the window open.**
Its closing time has passed. A window set to **Close
automatically at the scheduled time** leaves the member store at its closing
time, and orders after that are refused with "That order window is not open"
or "There is no open order window". The console shows it open for up to 15
minutes more, until it is closed for good.

**Open ordering says the closing time has passed.**
Edit the window and move **Closes** later, or untick **Close automatically at
the scheduled time**, then open it.

**A scheduled window never opened.**
Check **Open automatically at the scheduled time** is ticked. A window whose
closing time passed before it opened stays **Scheduled**: edit its dates. A
window with no **Opens** time is a **Draft** and opens only when you select
**Open ordering**.

**A member who turned off store emails still gets payment reminders.**
Reminders are **Your store balance**, not **Store announcements**, since
2026-11-22. The member turns that group off separately.

**A member cannot find the store.**
The sidebar entry is **Department Store**. It appears only when the module is
on and the member's position lets them browse the store.

**A payment button is not showing.**
The method must be ticked in Settings _and_ have its details filled in. A
method with no details is hidden on purpose, so members never get a button that
goes nowhere. Check the details saved without an error.

**There is no Zelle button.**
There is never a Zelle button. Zelle runs inside each bank's app and has no web
link, so members get the details to copy instead.

**An unpaid member's shirt is not in the vendor order.**
That is the _payment required before the vendor order_ rule doing its job.
They are listed under **Held back** on the Tally. Record their payment and they
rejoin the totals. If you want them ordered anyway, switch the rule to
_payment required before pickup_.

**I cannot mark an order fulfilled.**
Under either payment rule, an order with a balance due cannot be handed over.
The message gives the amount owed. Record the payment, or waive the balance if
the department is giving it free.

**I cannot mark a held order ready for pickup either.**
Under _payment required before the vendor order_, their item was never bought,
so it cannot be on the shelf. Marking it ready would email them to collect
something that does not exist. Record their payment and it unblocks.

**I cannot mark my own order paid.**
Nobody settles their own order. Ask another officer who manages the store.

**The treasurer's Venmo total does not match the store.**
Check the **Paid by** method on each order. If someone paid cash or by check
and it was recorded as Venmo, the two differ by exactly that amount. Open the
order and correct the method.

**A member paid but their order still says unpaid.**
Paying happens outside The Logbook, so nothing changes until someone records
it. If they tapped **I've sent payment**, the order reads **Reported — needs
verification**: confirm and mark it paid. With PayPal connected, check the
**Payments** tab. It may be there because the amount did not match or the
reference had no order number.

**PayPal payments are not arriving at all.**
The integration needs a **Webhook ID**, not just credentials. Without it,
payments cannot be checked and are refused. **Test** on the PayPal card warns
you when it is missing. Also check the PayPal webhook is subscribed to _Payment
capture completed_.

**The vendor tally does not match what I counted.**
The tally counts every order in the window that is not cancelled. Cancelled
orders drop out. Unpaid ones stay in (except under _payment required before the
vendor order_), because someone who ordered still needs a shirt ordered.

**A member ordered the wrong size.**
While the order is still **Submitted** or **Awaiting payment** and nothing has
been paid or reported, the member can select **Cancel order** on **My Orders**
and order again, if the window is still open. After that, send them an update on the order so the change is on
record, and correct it with the vendor.

**You cannot find a store email in Message History.**
Search for store emails by type. Cancellation emails sent by older versions
are filed under **storefront_order_update**; newer ones under
**storefront_order_cancelled**. Search both.

---

## Related Guides

- [Integrations](./16-integrations.md): connecting PayPal
- [Inventory Management](./05-inventory.md): the Inventory Administration hub
- [Finance](./11-finance.md): how store income relates to budgets and dues

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
have moved, been renamed or work differently.

### Renamed or moved

- **The store console moved into Inventory Administration.** It is reached
  from the **Department Store** entry under **Administration** in the sidebar
  or the **Department Store** cards in Inventory Administration, and its page
  is headed **Department Store**. Old bookmarks to the console's previous
  address still open it.
- **The sidebar's "Store Admin" entry is now called Department Store**, under
  **Administration**. It opens the same console.
- **Members find the store under Department Store** in the sidebar, not
  "Store".
- **Window buttons read Open ordering and Close ordering**, not Open and Close.
- **A window can be cancelled or deleted from its row** _(2026-12-12)_. Older
  notes may say a window could only run through to fulfilled. **Cancel
  window** cancels it and its open orders; **Delete** removes a window that
  never took an order.
- **The cart buttons read Add to cart · $… and Review order**, not "Add $…" and
  "Review". Checkout is its own page, and its button reads **Submit order**.
- **Embroidery and engraving are separate.** Older notes describe one
  "customization" field, and engraved items that asked for a thread colour.
- **Mark paid is Mark paid in full ($…)** on an order.
- **Cancel an order from its own Cancel order section**, not by choosing
  Cancelled under Change status. The section records the reason and emails
  the member.

### Works differently now

- **A window's closing time is exact for members** _(2026-11-22)_ when it
  closes automatically. Older notes may say ordering ran on for up to 15
  minutes. A draft given an opening time now becomes **Scheduled**, and opens
  by itself if set to; before, it stayed a draft.
- **Payment reminders are their own email choice**, **Your store balance**
  _(2026-11-22)_. Older notes may say turning off **Store announcements** stops
  them.
- **Refund asks for an amount and a reason, then confirms** _(2026-11-18)_.
  Older notes describe a one-tap **Refund** that refunded everything. The
  button reads **Record refund**.
- **Record payment refuses more than the balance** _(2026-11-18)_. Older notes
  may describe recording an overpayment and refunding it later.
- **A shipped order reads Ready to ship and Shipped** _(2026-11-18)_, not Ready
  for pickup and Fulfilled.

- **Store emails show times in your department's time zone**, not UTC. The
  orders CSV does too, with the zone's short name.
- **A store manager cannot settle their own order.** Older notes may say
  otherwise.
- **If turning the store on failed in an older version**: the console showed
  an error, or the setup wizard's Enable button did nothing. Check
  **Organization Settings → Modules** and turn **Department Store** on.
- **An order cannot be moved backwards freely** _(2026-11-14)_. Older notes
  may describe setting a fulfilled order back to Awaiting payment. Only
  fulfilment corrections (Ordered, Ready for pickup, Fulfilled) move back now.
- **Check that positions still hold the store permissions.** An older position
  editor removed them on the first save after setup.
- **The vendor-order email no longer goes to everyone who ordered**
  _(2026-11-21)_. It goes to the members whose orders went to the vendor; a
  member whose unpaid order was held back is not told it was placed.
  **Mark fulfilled** on a window is refused while any order in it is still
  open, and a reported payment that never arrived can be turned down with
  **Not received**.
