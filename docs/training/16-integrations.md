# Integrations

Integrations connect The Logbook to services outside it: chat apps, Salesforce,
PayPal, Zeffy, e-signature and booking tools, training providers and Claude. Each one
is switched on and managed from one page.

## Lesson at a Glance

|                     |                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| **Who this is for** | Administrators and IT officers who set up integrations. Training officers, for training providers |
| **What you need**   | A position that can manage third-party integrations                                               |
| **Essential path**  | About 30 minutes: the overview, connecting, and the integrations your department uses             |
| **Full guide**      | About 2 hours                                                                                     |
| **Last verified**   | 2026-10-14                                                                                        |
| **Owner**           | Your department's IT officer                                                                      |

Most members never open this page. The parts a member may meet are the
[calendar feeds](#icalendar-ics-feed),
[ID cards](#nfc-id-cards-tap-in-attendance) and
[connecting Claude to their own account](#walkthrough-connecting-the-claudeai-connector).

---

## Table of Contents

1. [Integrations Overview](#integrations-overview)
2. [Integration Catalog](#integration-catalog)
3. [Connecting an Integration](#connecting-an-integration)
4. [Salesforce CRM](#salesforce-crm)
5. [Documenso: Document E-Signatures](#documenso-document-e-signatures)
6. [Cal.com: Interview Scheduling](#calcom-interview-scheduling)
7. [PayPal: Store Payment Reconciliation](#paypal-store-payment-reconciliation)
8. [Zeffy: Fundraising Payments](#zeffy-fundraising-payments)
9. [Google Workspace: Member Accounts](#google-workspace-member-accounts)
   - [Microsoft 365: Member Accounts](#microsoft-365-member-accounts)
10. [Calendar Integrations](#calendar-integrations)
11. [Messaging Integrations](#messaging-integrations)
12. [Historical Data Import](#historical-data-import)
13. [MySQL Database: Another Application's Records](#mysql-database-another-applications-records)
14. [Weather Alerts](#weather-alerts)
15. [EMS & Fire Reporting](#ems--fire-reporting)
16. [Generic Webhooks](#generic-webhooks)
17. [NFC ID Cards](#nfc-id-cards-tap-in-attendance)
18. [Training Provider Integrations](#training-provider-integrations)
19. [Claude (MCP)](#claude-mcp-asking-questions-of-your-logbook)
20. [Monitoring Integration Health](#monitoring-integration-health)
21. [Troubleshooting](#troubleshooting)
22. [Realistic Example](#realistic-example-connecting-slack-and-the-shift-feed)
23. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Integrations Overview

<!-- video: 03-admin-06-integrations.mp4 -->
<!-- /video -->

Open **Administration → Organization Settings → Integrations**. The menu entry appears
only when the Integrations module is turned on for your department.

Who can do what:

| To                                                                          | You need a position with                                                                   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Open the Integrations page and connect, change, test or disconnect services | **Manage third-party integrations**                                                        |
| Open an integration's detail page (health, run history, **Retry Sync**)     | **Manage third-party integrations**                                                        |
| Issue Claude service keys and clients                                       | **Issue and revoke Claude MCP service keys** (this alone also opens the Integrations page) |

These are the names the Role Management screen shows. **Full settings and
admin management** no longer opens the Integrations page by itself. Someone
who holds only **Issue and revoke Claude MCP service keys** sees the Claude
service key panel on the page, and not the list of integrations or their
settings.

![Integrations as a member who holds only Issue and revoke Claude MCP service keys: one Claude (MCP) card and the Claude (MCP) service key panel open beneath it, with no other integration cards](./images/16-39-integrations-key-manager-only.png)

The page shows:

- **Available Integrations**: how many entries the catalog has, leaving out
  those marked **Coming Soon** _(2026-12-13; before, they were counted too)_
- **Active**: how many are connected or turned on
- **Ready to Set Up**: how many you could connect today
- A card for each integration. A connected one carries a green **Connected**
  badge (**Active** for a feature such as NFC ID Cards). A planned one carries
  **Coming Soon**. One that can carry patient information carries **PHI**.

_(2026-12-01)_ **A connected card that is failing says so.** When its recent
syncs or sends have failed, the card shows a red **Failing** or an amber
**Recent failure** badge in place of the green **Connected**, the same words
as its **Details** page. Before, a card read **Connected** however often it
failed. Open **Details** to see what went wrong.

If the page cannot load the list, it says _"The integrations could not be
loaded."_ with **Try again**. Before, it read "No integrations match your
search", as if none existed.

![Integrations catalog grid with connection status on each card](./images/16-01-integrations-catalog.png)

![The Integrations catalog shows Slack as Failing beside connected integrations](./images/16-36-integration-card-failing.png)

---

## Integration Catalog

### Currently Available

| Category           | Integration        | What it does today                                                                               |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------------------ |
| **Calendar**       | iCalendar (ICS)    | A subscribe link to the department's published events; see [below](#icalendar-ics-feed)          |
| **Messaging**      | Slack              | Posts new events and shifts to a channel                                                         |
| **Messaging**      | Discord            | The same, to a Discord channel                                                                   |
| **Messaging**      | Microsoft Teams    | The same, to a Teams channel                                                                     |
| **CRM**            | Salesforce         | Sends members, events and training to Salesforce; brings contacts edited there back to members   |
| **Documents**      | Documenso          | Sends documents for e-signature (an open-source DocuSign alternative)                            |
| **Scheduling**     | Cal.com            | Shows bookings and moves applicants on after a meeting                                           |
| **Payments**       | PayPal             | Matches incoming store payments to Department Store orders                                       |
| **Payments**       | Zeffy              | Reads donations, event tickets and memberships sold through Zeffy into fundraising and dues      |
| **Data**           | MySQL Database     | Looks inside another application's database while the department runs both; reads only           |
| **Automation**     | Generic Webhooks   | Sends a signed message to a web address when an event or shift is created                        |
| **Safety**         | NWS Weather Alerts | Shows severe weather alerts for your zone on the dashboard, in the bell or by email              |
| **Access Control** | NFC ID Cards       | ID cards with a tap-in chip, and a check-in station that reads them                              |
| **Access Control** | Google Workspace   | Creates a Google account for each applicant converted to a member; suspends it when they leave   |
| **Access Control** | Microsoft 365      | Creates and licenses a Microsoft 365 account for each new member; blocks sign-in when they leave |
| **AI Assistants**  | Claude (MCP)       | Lets Claude answer questions about your department                                               |

### Coming Soon

These cards carry a **Coming Soon** badge and have no **Connect** button.
Nothing can be set up for them yet. **Google Calendar** and **Microsoft
Outlook** also read Coming Soon until whoever runs your server turns calendar
publishing on; see [Calendar Integrations](#calendar-integrations).

| Integration                   | Planned for                                                            |
| ----------------------------- | ---------------------------------------------------------------------- |
| Active911                     | Dispatch alerts and mapping                                            |
| CSV Import/Export             | Member import, training export                                         |
| ESO Solutions                 | ePCR data exchange                                                     |
| FirstWatch                    | Dispatch analytics                                                     |
| Generic ePCR Import           | CSV or NEMSIS XML from any vendor                                      |
| Google Calendar               | One-way event publishing (see [Google Calendar](#google-calendar))     |
| Google Maps                   | Hydrant mapping and pre-plans                                          |
| ImageTrend                    | ePCR sync and run reports                                              |
| Microsoft Outlook             | One-way event publishing (see [Microsoft Outlook](#microsoft-outlook)) |
| NEMSIS Response Module Export | NEMSIS 3.5 for state EMS                                               |
| NFIRS Export                  | NFIRS 5.0 for state fire marshal                                       |
| NREMT Verification            | Certification status verification                                      |
| PulsePoint                    | CPR alerts and AED locations                                           |
| WhatsApp Business             | Notifications and group messages                                       |
| Zapier                        | Connect to 5,000+ apps                                                 |

Several modules already have their own CSV exports on their own pages, such as
members, admin hours, finance and compliance reports.

---

## Connecting an Integration

1. Find the integration's card.
2. Select **Connect**.
3. Fill in the fields, if the integration has any. Integrations without fields
   show a list of what they include instead.
4. Select **Connect** at the bottom of the window.
5. On the card, select **Test** to check it works. The result appears as a
   message at the top of the screen.

![Slack connect dialog with its webhook URL field](./images/16-02-slack-connect.png)

A connected card has these buttons, depending on the integration: **Details**,
**Settings**, **Sync**, **Bookings**, **Service key**, **Test** and
**Disconnect**.

**Saved passwords and keys stay hidden.** When you edit an integration, a blank
password, secret or key box means "keep what is stored". You never see a stored
secret again.

**Addresses must be public.** The Logbook refuses to connect to a web address
that leads to a private network, such as a station computer or a home router.
This applies to every address you give an integration: Slack, Discord, Teams,
webhooks, Cal.com and Documenso. Use the service's public web address.

**Keys are needed before it connects** _(2026-10-28)_. PayPal, Documenso,
Cal.com and Salesforce refuse to connect until their keys are filled in, with a
message naming what is missing by the box's label on the form, such as
"PayPal needs: Client ID, Client Secret" _(2026-12-13; before, it named
internal keys such as `client_id`)_. Before 2026-10-28, they connected with
blank keys and showed as connected until a test failed. Slack, Discord, Microsoft Teams and the generic webhook
likewise refuse to connect without the address to post to, with "Enter the
webhook URL for {name}" _(2026-10-16)_.

> **What if a test fails with a general message?** When something unexpected
> goes wrong, the message reads "An unexpected error occurred. Please try
> again." The details are written to the system log for your IT
> administrator. Messages
> that name the problem, such as "Salesforce rejected these credentials", are
> shown as they are.

_(2026-12-06)_ **Test** is busy only on the card you tested, and the list
refreshes when it finishes, so the card shows the result. Closing a settings
dialog while it saves, and opening another integration's, no longer closes the
second one.
_(2026-12-10)_ A save still running for a dialog you closed no longer shows
**Saving...** or **Connecting...** on the next integration's dialog.

_(2026-12-10)_ **Test** and **Retry** on a Google or Microsoft calendar keep
any new sign-in the provider issues while they check the connection. Before,
the test could throw it away, and since the provider retires the old one the
connection could then fail with **Reconnect required** later.

---

## Salesforce CRM

Salesforce can receive your members, training records and events. It can also
send contact details back to members you already have.

### Configuration

| Field                       | What to enter                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------- |
| **Salesforce Instance URL** | Your Salesforce address, such as `https://yourorg.my.salesforce.com`                    |
| **Environment**             | **Production**, or **Sandbox** for a Salesforce test org                                |
| **Contact Matching**        | How to recognise members who are already Salesforce contacts (see below)                |
| **Connected App Client ID** | From the Connected App you create in Salesforce Setup                                   |
| **Client Secret**           | From the same Connected App                                                             |
| **Refresh Token**           | Only for a manual connection. Leave it empty otherwise                                  |
| **Sync Direction**          | **Push** (Logbook to Salesforce), **Pull** (Salesforce to Logbook) or **Bidirectional** |

**Contact Matching** has three choices:

- **Match by email (recommended)**
- **Match by email + last name (stricter)**
- **Never match — always create new**

Matching stops The Logbook creating a second contact for someone Salesforce
already has.

Two tick boxes finish the form:

- **Skip custom fields my Salesforce org hasn't created yet**: recommended
  while you are still building your Salesforce setup.
- **Sync automatically every 30 minutes** in the direction you chose. The
  manual sync buttons still work.

**To change these later**, use **Settings** on the connected card. Contact
matching, sync direction and the two tick boxes take effect from the next sync.
A Client ID, Client Secret or Refresh Token box left blank keeps what is saved.
**Re-authorize with Salesforce** signs in again and replaces the stored token,
for when it was revoked or has expired; sign in to the same org.

The **Instance URL** and **Environment** are shown but cannot be changed in
Settings. The saved sign-in belongs to one Salesforce org, so moving to another
org would keep syncing to the old one. To change org, disconnect and connect
again.

![Salesforce settings on a connected card: the Instance URL and Environment shown read-only with the note to disconnect and connect again to change org, Contact Matching, the Re-authorize with Salesforce button, the Client ID, Client Secret and Refresh Token boxes with notes that blank keeps what is saved, Sync Direction, the two tick boxes, and the notice that saved settings apply from the next sync](./images/16-29-salesforce-settings.png)

### Choose an Authentication Method

<!-- video: 03-admin-17-salesforce.mp4 -->
<!-- /video -->

**Interactive (best when an administrator manages Salesforce):** select
**Connect with Salesforce**. You are sent to Salesforce to allow access, then
back. There is nothing to copy, and The Logbook keeps the connection renewed.

_(2026-12-06)_ If the connection does not finish, you come back to the
Integrations page with a message such as _"Salesforce sign-in was cancelled or
refused. Connect again to retry."_ or _"Salesforce did not complete the
connection. Connect again, and check the Connected App's settings if it fails
again."_ If someone changes the Salesforce settings while you are signing in,
nothing is connected, and the message asks you to connect again. Before, a
refusal before you left for Salesforce (no Connected App set
up, for example) left you on a page of raw text.

**Service account (best for unattended automatic syncs):**

1. In Salesforce, create a Connected App with **OAuth 2.0 Client Credentials
   Flow** turned on.
2. Pick a dedicated **Run As** user with as few rights as possible. It needs
   **API Enabled** and access to the records you sync, and nothing more.
3. In The Logbook, enter the Salesforce address, the client ID and the client
   secret. Leave **Refresh Token** empty.

Never enter or store the Run As user's password.

**Moving an existing connection to the service account:** emptying the
**Refresh Token** box does not do it, because a blank secret box always means
"keep what is stored". Instead:

1. Set up the Connected App and the Run As user in Salesforce first. Otherwise
   syncs fail until you do.
2. On the connected Salesforce card, open **Sync**.
3. Under **Sign-in method**, select **Switch to Client Credentials**, then
   confirm with **Switch to client credentials**.

The saved interactive sign-in is thrown away and nothing else changes. The next
sync signs in with the Connected App's own client ID and secret.

**Refresh-token rotation** can be on or off in your Connected App.
_(2026-12-22)_ When Salesforce hands back a new refresh token, The Logbook keeps
it for the next sync. Before, a connection with rotation on stopped working
after its first renewal; if yours did, use **Re-authorize with Salesforce**
once.

**Before the first push**, run the readiness check and preview (below). Also
create the recommended Logbook ID fields in Salesforce. Contacts can be matched
by email without them, but tasks and events may be duplicated.

### Sync Types

| Button                         | What it does                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Members → Contacts**         | Sends every member on file to Salesforce as contacts, with their status                                                                                                                    |
| **Training Records → Tasks**   | Sends training records and certifications                                                                                                                                                  |
| **Events → Salesforce Events** | Sends published events. Leaves out drafts, cancelled events and restricted meetings                                                                                                        |
| **Contacts → Members**         | Updates members you already have from their Salesforce contact: names, phones, station and address only. Never creates or removes a member, and never changes rank, email, status or dates |

### How to Sync

1. On the connected Salesforce card, select **Sync**. The **Salesforce Sync**
   panel opens below the catalog, in two columns:
   - **Push to Salesforce**: **Members → Contacts**, **Training Records →
     Tasks** and **Events → Salesforce Events**
   - **Pull from Salesforce**: **Contacts → Members**. This needs the sync
     direction set to **Pull** or **Bidirectional**
2. Select the button you want. A message reports how many records succeeded
   and how many failed. The integration's **Details** page keeps the last 50
   runs, each with its counts or its error.
3. Below the columns, **Check readiness** and **Preview member sync** show
   what a push would do before you run one.

#### Readiness and preview

The **Salesforce Sync** panel, with both buttons, appears only while
Salesforce is connected.

**Check readiness** tells you:

- whether The Logbook can reach Salesforce
- for each kind of Salesforce record, whether it can be read, and the names of
  any custom fields that are missing
- whether the Logbook ID fields are ready
- whether everything is ready

If the connection itself fails, it shows Salesforce's own short message, such
as "Salesforce authentication failed — the access token may be expired or
revoked".

**Preview member sync** shows counts only: how many members would be created,
updated or matched to an existing contact, and how many skipped.

Neither result ever shows a password, key or secret.

### Field Mappings

The Logbook decides which of its fields go into which Salesforce field. There
is no screen to view or change this.

### Updates sent from Salesforce

Salesforce can also send contact changes to The Logbook as they happen. Enter a
**Webhook Secret** on the Salesforce card (when connecting, or later under
**Settings**), then give your Salesforce administrator that secret and the
address shown below the box. Without a secret, every message is refused. Each message received is recorded in the audit log,
without the contact's details.

_(2026-12-16)_ Each message must also carry the time it was sent, signed
together with the message. A message sent more than 5 minutes before or after
The Logbook's own clock is refused, so an old message cannot be sent again to
put back a member's old name, phone number or address. A message signed the
earlier way, over its contents only, is refused too: give your Salesforce
administrator the "Signing a delivery" steps on the wiki's Salesforce page.
Until the sender is updated, either set **Sync Direction** to **Push**, which
ignores these messages, or bring changes in with **Contacts → Members**, which
does not use them.

### Edge Cases

| What happens                                       | What The Logbook does                                                                                                                                           |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A contact's **Title** (rank) changes in Salesforce | Ignored. Rank decides what a member can do in The Logbook, so it never comes from Salesforce. The Logbook still sends rank out. Fix a wrong rank in The Logbook |
| Salesforce says "too many requests"                | Tries again, up to three times, waiting a little longer each time                                                                                               |
| Salesforce fails briefly while being read          | Tries again, up to three times. A failed write is not tried again, so a record cannot be created twice                                                          |
| The Connected App details are wrong                | Fails at once with "Failed to refresh Salesforce access token — verify your Connected App credentials"                                                          |
| Salesforce fails partway through sending a pull    | The whole pull fails. Half a list of contacts is never applied                                                                                                  |
| One contact in a pull cannot be applied            | That contact is skipped and counted as failed. The other contacts are still applied                                                                             |
| A field does not match                             | Skipped, with a note in the log                                                                                                                                 |
| Sandbox and production are mixed up                | A warning is shown; sandbox data does not go to production                                                                                                      |
| The sign-in expires                                | Renewed automatically                                                                                                                                           |
| Both sides changed the same record                 | A **Bidirectional** sync brings Salesforce's change in first, then sends The Logbook's record out. The very first sync keeps The Logbook's values               |

---

## Documenso: Document E-Signatures

**Documenso** is an open-source DocuSign alternative for electronic
signatures. Use it to collect signed waivers, membership agreements or policy
acknowledgments. It works with Documenso Cloud or your own Documenso server.

### Configuration

| Field                           | What to enter                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| **API Token**                   | Create one under **Settings > API** in Documenso. Stored securely                      |
| **API Base URL**                | Leave blank for Documenso Cloud. For your own server, `https://your-host/api/v1`       |
| **Webhook Secret** _(optional)_ | A shared secret. It lets a signed document move the applicant on by itself (see below) |

After saving, select **Test** on the card to check the token.

To change any of these later, use **Settings** on the connected card. Documenso
stays connected and the webhook address does not change. Leave the **API
Token** or **Webhook Secret** box blank to keep the saved one. The **API Base
URL** box shows the address in use. **Moving to a different Documenso server
needs that server's API token in the same save**: a token works only on the
server it was created on, so The Logbook will not send the saved token to a new
address. To return to Documenso Cloud, enter `https://app.documenso.com/api/v1`
with a Cloud token.

![Documenso settings on a connected card: the API Token box reading Leave blank to keep the current token, the API Base URL box showing the department's own Documenso server with the note that changing it needs that server's token in the same save, the Webhook Secret box with its note that a blank box keeps the saved secret, the webhook address, and the notice that a new token or base URL is used from the next request to Documenso](./images/16-28-documenso-settings.png)

### Auto-Advancing a Signing Stage (Webhooks)

When you set a **Webhook Secret**, the connect window shows a **callback URL**
like this:

```
https://your-logbook-host/api/public/v1/webhooks/documenso/{integration_id}
```

In Documenso, add that address as a webhook and give it the same secret.

When everyone has signed a document, The Logbook looks for a prospective member
with the signer's email. If that applicant's current stage is a **Document
Upload** stage set to use Documenso, they move on to the next stage
automatically. No coordinator needs to act.

> **Important.** Messages that fail the secret check are refused. With no
> secret set, every message is refused. The address also accepts only a limited
> number of messages a minute.

### Using Documenso in the Membership Pipeline

Once Documenso is connected, a **Document Upload** stage gains a **Collection
Method** choice. Switch it from _Upload_ to _Documenso e-signature_. Applicants
then see "Documents sent for signature" on their status page. See
[Prospective Members Pipeline → Using Cal.com and Documenso in Stages](./15-prospective-members.md#using-calcom-and-documenso-in-stages).

![Documenso connect dialog with its API token and webhook fields](./images/16-04-documenso-connect.png)

---

## Cal.com: Interview Scheduling

**Cal.com** is an open-source Calendly alternative. Applicants use it to book
their own interviews, ride-alongs or station tours. It works with Cal.com Cloud
or your own Cal.com server.

### Configuration

| Field                           | What to enter                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------- |
| **API Key**                     | Create one under **Settings > Developer > API keys** in Cal.com. Stored securely |
| **API Base URL**                | Leave blank for Cal.com Cloud. For your own server, `https://your-host/api/v1`   |
| **Webhook Secret** _(optional)_ | A shared secret. It lets a finished meeting move the applicant on by itself      |

After saving, select **Test** on the card to check the key.

To change any of these later, use **Settings** on the connected card. Cal.com
stays connected and the webhook address does not change. Leave the **API Key**
or **Webhook Secret** box blank to keep the saved one. The **API Base URL** box
shows the address in use. **Moving to a different Cal.com server needs that
server's API key in the same save**: a key works only on the server it was
created on, so The Logbook will not send the saved key to a new address. To
return to Cal.com Cloud, enter `https://api.cal.com/v1` with a Cloud key.

![Cal.com settings on a connected card: the API Key box reading Leave blank to keep the current key, the API Base URL box showing the department's own Cal.com server with the note that changing it needs that server's key in the same save, the Webhook Secret box with its note that a blank box keeps the saved secret, the webhook address, and the notice that a new key or base URL is used from the next booking lookup](./images/16-27-calcom-settings.png)

### Viewing Bookings

On the connected Cal.com card, select **Bookings**. It lists upcoming bookings
from your Cal.com account: title, attendee, time and status. The list comes
straight from Cal.com each time you open it.

_(2026-12-01)_ If Cal.com cannot be reached, the panel says _"The bookings
could not be loaded. Close this panel and open it again to retry."_ Closing and
reopening asks Cal.com again. Before, a failure read "No upcoming bookings" and
stayed that way until the page was reloaded.

### Auto-Advancing a Meeting Stage (Webhooks)

When you set a **Webhook Secret**, the connect window shows a **callback URL**
like this:

```
https://your-logbook-host/api/public/v1/webhooks/calcom/{integration_id}
```

In Cal.com, add that address as a webhook for the **MEETING_ENDED** event, with
the same secret.

When a booked meeting ends, The Logbook looks for a prospective member with the
attendee's email. If that applicant's current stage is a **Meeting** stage set
to use Cal.com, they move on automatically. This includes Meeting stages from
older pipelines.

> **Subscribe to MEETING_ENDED, not BOOKING_CREATED.** A booking only shows
> someone meant to come. An attendee Cal.com marked as a **no-show** is
> ignored, so a meeting nobody joined moves nobody on. Cal.com cannot prove
> someone was there, though. If your department needs attendance recorded by a
> person, leave the stage on manual advancement.

### Using Cal.com in the Membership Pipeline

Once Cal.com is connected, a **Meeting** stage gains a **Scheduling** choice.
Switch it from _Manual_ to _Cal.com_ and paste your booking link. Applicants
then see a **Schedule** button on their status page. See
[Prospective Members Pipeline → Using Cal.com and Documenso in Stages](./15-prospective-members.md#using-calcom-and-documenso-in-stages).

---

## PayPal: Store Payment Reconciliation

**PayPal** links your department's own PayPal **Business** account. Incoming
payments are then matched to [Department Store](./18-storefront.md) orders
automatically, so nobody has to mark each one paid.

**The Logbook never takes a payment.** PayPal tells The Logbook what the
account _received_. There is no checkout, and no money passes through The
Logbook. Marking orders paid by hand still works. It is the only way for
Venmo, Cash App, Zelle, cash and checks.

> **Why only PayPal?** Venmo offers no way to report personal transfers, and
> Zelle runs inside each bank's own app. PayPal is the only common payment app
> that can report back.

### Configuration

| Field                                             | What to enter                                                                                                                                                                                |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Environment**                                   | **Sandbox (testing)** or **Live**. Starts on sandbox. Sandbox and live credentials do not mix                                                                                                |
| **Client ID** / **Client Secret**                 | From a REST app at [developer.paypal.com](https://developer.paypal.com) → **Apps & Credentials**. Stored securely and never shown again                                                      |
| **Webhook ID**                                    | **Required.** PayPal gives you this when you add the webhook (below). Without it, payments cannot be checked and are refused                                                                 |
| **Settle orders automatically**                   | On at first. See the matching rules below                                                                                                                                                    |
| **PayPal.Me link** / **Account email** (optional) | Where members send money when the store uses the connected account (**Store Settings → Payments**). PayPal cannot report these, so you enter them. The link must be a paypal.me link or name |

**To change any of these later**, select **Settings** on the connected PayPal
card. The environment, Webhook ID and automatic settlement show their saved
values. Leave **Client ID** and **Client Secret** blank to keep the saved ones.
Fill them in only to replace them. PayPal stays connected, the webhook address
does not change, and the new settings apply to the next payment PayPal reports.

> **Switching between sandbox and live** needs the **Client ID** and **Client
> Secret** of that environment's app, entered in the same save. The Logbook
> refuses the change without them, because the old pair would not work in the
> other environment and every payment would then be rejected.

![PayPal settings on a connected card: Environment Live with the note that changing it needs that environment's Client ID and Client Secret, the Client ID and Client Secret boxes reading Leave blank to keep the current ID and secret, the Webhook ID filled in, the PayPal.Me link and account email the store's PayPal button can use, Settle orders automatically ticked, and the notice that saved settings apply to the next payment PayPal reports](./images/16-26-paypal-settings.png)

**Test** checks the credentials. It gives a _warning_, not a plain success, if
the Webhook ID is missing, because credentials alone match nothing.

### Adding the Webhook

The connect window shows the address to paste into PayPal:

```
https://your-logbook-host/api/public/v1/webhooks/paypal/{integration_id}
```

1. In your PayPal REST app, add a webhook at that address.
2. Subscribe it to **Payment capture completed** only. Other kinds of message
   are thrown away, so adding more only adds noise.
3. Copy the Webhook ID PayPal gives you into the connect window.

> **Important.** Every message is checked with PayPal before it counts. The
> same PayPal payment can never pay an order twice. A payment to one
> department's PayPal account can never settle another department's order.

### How Payments Are Matched

A payment settles an order by itself only when **both** are true:

1. The payment's reference holds exactly one order number, such as
   `ORD-2026-0042`. The Logbook reads the invoice number, the custom field and
   the note.
2. The amount is **exactly** what the order still owes.

Everything else is recorded and waits for a person under **Department Store >
Payments**:

| Outcome               | Meaning                                                              |
| --------------------- | -------------------------------------------------------------------- |
| Applied               | Matched and settled                                                  |
| Matched — not applied | Would have settled, but automatic settlement is off                  |
| No order found        | The reference had no order number                                    |
| Needs a decision      | The amount does not match, or the order is cancelled or already paid |
| Dismissed             | An administrator decided it was not a store payment                  |

There is no guessing by payer name or amount. Two members can easily owe the
same amount in the same window. Crediting the wrong member is worse than a
short wait in the queue.

Every payment is recorded, matched or not. The unmatched ones most need a
person: the money has already left the member's account.

### Payments the Webhook Missed

Sometimes a payment message never arrives, for example while The Logbook is
unreachable. Once a day, The Logbook asks PayPal for the last seven days of
payments. It records any it does not already have, using the same rules. A
payment is never recorded twice.

This needs one more setting in PayPal: turn on **Transaction Search** for your
REST app. Without it the daily check cannot see your payments, and your error
monitoring reports it. PayPal's search runs a few hours behind, so a missed
payment appears the next day.

_(2026-12-22)_ If The Logbook hit an error while recording a PayPal payment,
PayPal sends it again, and the resend finishes the job: a payment not yet
recorded is recorded, and one recorded but not applied to its order is applied.
If the order was settled another way in the meantime, the payment waits on the
store console's **Payments** tab under **Needs a decision**. Before, a resend
within 10 minutes was dropped as a duplicate.

### Getting the Order Number onto the Payment

The matcher reads whatever reference the payer or the department added:

- **PayPal invoices**: put the order number in the invoice reference. This is
  the most reliable.
- **Payment links or checkout**: set the custom field to the order number.
- **Plain "send money"**: ask the member to put the order number in the note.
  This depends on them typing it, so expect some in the review queue.

### Working the Review Queue

<!-- video: 8hi-paypal-review-queue-vertical.mp4 -->
<!-- /video -->

Open the store console's **Payments** tab. It lists everything unresolved. For
each entry:

- **Apply to order**: settles the order. For an unmatched payment, type the
  order number first, such as `ORD-2026-0042` _(2026-12-21)_. The order's
  history, the member's receipt email and the window totals all update as if
  it had been marked paid by hand. A payment in a currency other than the
  store's is refused _(2026-12-21)_: record the converted amount on the order
  yourself, then dismiss the payment.
- **Dismiss**: for money that is not a store order, such as a donation, dues
  or a refund. An applied payment cannot be dismissed.

![PayPal connect dialog with environment and credential fields, the Webhook ID and its address, and the optional PayPal.Me link and account email for the store's PayPal button](./images/16-06-paypal-connect.png)

For the whole store walkthrough, see [Department Store](./18-storefront.md).

---

## Zeffy: Fundraising Payments

**Zeffy** is a zero-fee fundraising platform for nonprofits: donation forms,
event ticketing and membership sales. Connecting it lets The Logbook read what
the department's Zeffy account received and record each payment where the
department keeps its own books: a donation on a fundraising campaign, revenue
and attendance on a fundraising event, or a payment on a member's dues.

**The connection only reads.** Nothing is ever changed in Zeffy, no card details
reach The Logbook, and Zeffy keeps issuing the tax receipts.

> **Can your department use Zeffy?** Zeffy decides that, not The Logbook. It
> serves registered nonprofits in the US and Canada. A volunteer fire company
> organised as a nonprofit usually qualifies; a municipal department may not.

This section covers connecting. Deciding where each Zeffy campaign's payments
go, and reading what happened to each payment, is done by fundraising officers
under **Grants & Fundraising → Zeffy**; see
[Zeffy in the Grants & Fundraising guide](./12-grants-fundraising.md#zeffy-online-donations-tickets-and-memberships).

### Configuration

| Field                                 | What to enter                                                                                                                                            |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **API Key**                           | **Required.** The owner of the department's Zeffy account generates it in Zeffy under **Settings → Integrations**. Stored securely and never shown again |
| **Webhook Signing Secret** (optional) | The secret Zeffy shows when you add the webhook (below). It starts with `whsec_`. Without it, payments still arrive, but only on the hourly sync         |

![Zeffy connect dialog: the read-only note linking to Grants & Fundraising, the API Key and Webhook Signing Secret (optional) fields, and the webhook address to add in Zeffy](./images/16-24-zeffy-connect.png)

**To change the key or the signing secret later**, select **Settings** on the
connected Zeffy card. Fill in only what changed: a box left blank keeps what is
saved. The new key or secret is used from the next sync or webhook message, and
the linked campaigns and the webhook address do not change. Zeffy stays
connected throughout, so nothing is missed.

![Zeffy settings on a connected card: the API Key box reading Leave blank to keep the current key, the Webhook Signing Secret box with its note that a blank box keeps the saved secret, the webhook address, and the notice that a new key or signing secret is used from the next sync or webhook message while linked campaigns and the webhook address do not change](./images/16-25-zeffy-settings.png)

**Test** reads one campaign from Zeffy to prove the key works. It adds a note if
no signing secret is set, because payments will then arrive only once an hour.

### Adding the Zeffy Webhook

The webhook is optional but recommended. With it, payments arrive within
seconds, and so does a refund made weeks after the sale.

1. Copy the address shown in the Zeffy connect window. It looks like:

   ```
   https://your-logbook-host/api/public/v1/webhooks/zeffy/{integration_id}
   ```

2. In Zeffy, open **Settings → Integrations → Webhook**, add that address, and
   subscribe it to the payment events: `payment.created`, `payment.completed`,
   `payment.updated` and `payment.deleted`. Contact events are accepted and
   ignored, so ticking them only adds noise.
3. Copy the signing secret Zeffy shows into **Webhook Signing Secret** and save.

> **Important.** Every message must carry Zeffy's signature, made with that
> secret within the last five minutes; anything else is refused. The Logbook
> then reads the payment again from Zeffy with your API key rather than trusting
> the message itself. If you regenerate the secret in Zeffy, enter the new one
> straight away under **Settings** on the Zeffy card. Zeffy's old secret stops
> working immediately, and messages are refused until The Logbook has the new
> one.

### The Hourly Sync

Every hour, The Logbook reads the payments of each **linked** Zeffy campaign
from where it last got to. This is what records payments when there is no
webhook, or while The Logbook was unreachable. A payment is never recorded
twice, however it arrives. **Sync now** on the Zeffy page runs it at once.

The sync reads payments by the day they were made and looks back seven days
each time. A refund made more than seven days after the sale is therefore seen
only through the webhook.

---

## Google Workspace: Member Accounts

**Google Workspace** gives each applicant the department converts to a member a Google account at their department email address. Only an organization administrator (`admin.access`) can connect, change or disconnect it.

### Configuration

| Field                                             | Description                                                                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Service account key**                           | The JSON key of a Google Cloud service account with domain-wide delegation. Stored encrypted, never shown.            |
| **Admin to act as**                               | A Workspace admin allowed to create users and manage groups.                                                          |
| **Domain**                                        | Must match **Organization Settings → Department Email**, which must be on. Accounts are created at those addresses.   |
| **Organizational unit**                           | Where new accounts go, for example `/Members`.                                                                        |
| **Groups** _(optional)_                           | Up to 20 group addresses each new member is added to.                                                                 |
| **Reports folder for Google Sheets** _(optional)_ | A folder in a Shared Drive. When set, the Reports page offers a **Google Sheets** button that saves the report there. |

Authorize the service account's client ID in the Google Admin console (**Security → API controls → Domain-wide delegation**) for `admin.directory.user` and `admin.directory.group.member`, plus the read-only `admin.directory.orgunit.readonly` that lets **Test** confirm the organizational unit exists. Each account uses a Workspace license.

**Reports folder.** Add the service account's email (from its key file) to the Shared Drive as a **Contributor**, then paste the folder's ID or address. This needs no extra domain-wide delegation scope: the account reaches the folder as itself. Anyone with access to that Shared Drive can read the reports sent there. **Test** checks the folder as well as the account settings. See [Reports to Google Sheets](../../wiki/Integration-Google-Workspace.md#reports-to-google-sheets-2026-12-12).

What the folder field and **Test** tell you _(2026-12-13)_:

- **A value that is not a folder ID** shows "Not a Drive folder ID. Paste the folder's ID or its drive.google.com/drive/folders/… address." under the field. The other settings still save, the previously saved folder is kept, and the form stays open with "… settings saved, but not the reports folder: it is not a Drive folder ID. Fix it and save again."
- **Emptying the field** and saving removes the folder, and the **Google Sheets** button disappears from the Reports page.
- **Test** fails when the folder does not work, and says account creation is still connected. The reason names the fix: the folder was not found, is in a personal My Drive rather than a Shared Drive, or the service account "can see the reports folder but cannot add to it" (give it **Contributor**).
- How officers use the button is in [Admin & Reports → Sending a report to Google Sheets](./08-admin-reports.md#sending-a-report-to-google-sheets-2026-12-13).

![Google Workspace settings show the Reports folder for Google Sheets and the Shared Drive access hint](./images/16-37-google-workspace-reports-folder.png)

![Google Workspace remains connected for account creation, but Test reports that the Sheets reports folder is in a personal My Drive](./images/16-38-google-workspace-test-folder-failed.png)

**To change these later**, an organization administrator selects **Settings** on the connected Google Workspace card. The form opens with the saved admin, domain, organizational unit, groups and retirement setting. The key is never shown: choose a key file only to replace it, and the saved key is kept otherwise. A save applies to the next member converted. Accounts already created are not moved or changed. The domain must still match **Organization Settings → Department Email**, or the save is refused.

![Google Workspace settings on a connected card: the service account key note saying a key is stored and a file is chosen only to replace it, the saved admin, domain, organizational unit and groups, the Suspend the account when a member retires box, and the notice that saved settings apply to the next member converted](./images/16-30-google-workspace-settings.png)

### What Happens at Conversion

The account is created **after** the conversion is saved, so a Google failure never undoes it. The temporary Google password goes to the member's **personal** email (in the welcome email when one is sent, otherwise on its own), and Google asks for a new one at first sign-in. The conversion result says what happened, and the member's profile shows the account with a **Retry** for anything unfinished. If the address already belongs to a Google account, The Logbook links to it and changes nothing.

### Members Added Another Way

**Add Member** has a **Create a Google Workspace account** box (unticked by default). Ticked, the member's department address is generated from their name and becomes their sign-in email, the email you typed is kept as their personal address, and the temporary passwords go there. Every member added without it (including each row of a roster import) is linked automatically when their email is already a Google account's primary address. An import never creates accounts.

### When a Member Leaves

Dropping a member (voluntary or involuntary) or deleting them **suspends** their Google account; undoing the drop, a rejoin or reactivating an archived member lifts it again. Recording a member as **Deceased** suspends it too, and undoing that lifts it _(2026-12-29)_. Members on a leave, not cleared to staff or suspended in The Logbook keep their account, and so do Life members marked **Retired** unless the setting below is on. The Logbook only lifts a suspension it applied itself; an account someone had already suspended in Google stays suspended. If Google cannot be reached, the departure still goes through and the member's profile offers a **Retry**.

**Retirement and name changes.** Marking a Life member **Retired** does not suspend
their account unless the integration's **Suspend the account when a member retires** setting is
on (off by default). It affects members who retire after it is turned on; it does
not suspend those already retired or restore anyone when turned off. A member
brought back from Retired gets the account back. When a member's first or last name
changes, an account The Logbook created is renamed to match; the address is never
changed, and linked accounts are never renamed.

**Groups.** Suspending a departed member's account also takes it out of the groups
set under **Add new members to these groups**, so it stops receiving department
mail; a return puts it back. A group that would not let go is retried and, after a
day, listed under **N need attention** as "Left, but still in a group".

### Accounts Needing Attention

When an account is waiting on something The Logbook could not finish (a departed member's suspension, an account never created, a password that never arrived), the Google Workspace card shows **N need attention**. It lists each member with the reason and a link to their profile. Anything waiting over a day is also emailed each morning to administrators (`admin.access`).

![Microsoft 365 accounts needing attention: three members, one who left but whose account is not suspended (Over a day), one whose account was not created, and one suspended over 90 days and still in the directory, each with their department address and since when](./images/16-21-directory-attention-list.png)

### Members Who Joined Earlier

Only accounts The Logbook created or linked are suspended. To cover members who were on the roster before the integration, an administrator clicks **Link existing members** on the Google Workspace card. It shows how many members have an account at exactly their Logbook email and why the others are skipped, then links them once confirmed. Members who have already left are not linked. Nothing changes in Google.

See [Google Workspace Integration](../../wiki/Integration-Google-Workspace.md) for setup steps and account states.

### Microsoft 365: Member Accounts

**Microsoft 365** does the same for departments on Microsoft: an account at the department email address for each new member, licensed and added to your groups, with sign-in blocked when they leave. A department connects **either** Google Workspace **or** Microsoft 365, not both. Only an organization administrator (`admin.access`) can connect, change or disconnect it.

| Field                       | Description                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Directory (tenant) ID**   | From the Entra ID app registration's Overview page.                                                                                                                 |
| **Application (client) ID** | From the same page.                                                                                                                                                 |
| **Client secret value**     | The secret's value, not its ID. Stored encrypted, never shown. Replace it before it expires.                                                                        |
| **Domain**                  | Must match **Organization Settings → Department Email** and be verified in Microsoft 365.                                                                           |
| **Usage location**          | The two-letter country every new account gets (`US` by default). Microsoft will not license an account without one.                                                 |
| **License SKU ID**          | _(optional)_ The license each new account is given. Leave empty when a group below licenses its members.                                                            |
| **Groups**                  | _(optional)_ Up to 20 security groups (by object ID) or Microsoft 365 groups. **Test** rejects distribution lists, mail-enabled security groups and dynamic groups. |

The app registration needs the Microsoft Graph application permissions `User.ReadWrite.All`, `User-PasswordProfile.ReadWrite.All`, `User.RevokeSessions.All`, `GroupMember.ReadWrite.All` and, with a license, `LicenseAssignment.ReadWrite.All`, with admin consent, and the **User Administrator** role.

![The Microsoft 365 connect form with demo values: Directory (tenant) ID, Application (client) ID, the client secret, Client secret expires on, Domain, Usage location US, a License SKU ID, two groups, and Block sign-in when a member retires ticked, above the Graph permissions it needs](./images/16-19-microsoft-365-connect.png)

Enter the secret's **Expires** date as **Client secret expires on**. From 30 days before it, the card shows the days left and administrators get a morning email at 30 days, 7 days and on the day. A new secret needs its new date entered with it. The Microsoft setting is **Block sign-in when a member retires**, and a group that assigns licenses is never edited, because removing the member would remove the license. Accounts still in the directory 90 days after suspension are listed under **N need attention** for information only; The Logbook never deletes an account.

![The Microsoft 365 card connected, with Client secret expires in 12 days, 3 need attention, Link existing members, Settings and Details](./images/16-20-microsoft-365-card.png)

**To change these later**, or to replace the client secret before it expires, an organization administrator selects **Settings** on that card. The form opens with the saved values except two: the secret, and the **Application (client) ID**, which is stored encrypted and is not shown again. _(2026-12-01)_ Its box reads **Leave blank to keep the saved ID**: leave it blank to keep the saved one, or enter a new ID to replace it. Before, a save with that box blank was refused, so the settings could not be saved at all. Leave **Client secret value** blank to keep the saved one. To replace it, enter the new secret and its new **Client secret expires on** date in the same save; clearing the date stops the expiry warnings. Clearing **License SKU ID** leaves licensing to your groups for accounts created after the save. As with Google Workspace, a save applies to the next member converted, existing accounts are not changed, and the domain must still match **Department Email**.

![Microsoft 365 settings on a connected card: the saved tenant ID, the Application (client) ID box empty and reading Leave blank to keep the saved ID, because it is never shown again, the Client secret value box with its note that a secret is stored and is entered only to replace it, Client secret expires on, Domain, Usage location, License SKU ID, groups, Block sign-in when a member retires, and the notice that saved settings apply to the next member converted](./images/16-31-microsoft-365-settings.png)

_(2026-11-26)_ Two faults in this integration were fixed. A directory connected through this screen failed **Test** and every account creation with a message that it was "missing its tenant ID, client ID or client secret"; it now works without reconnecting. And **Settings** could not be saved at all, because the **Client secret expires on** date came back hidden as dots; the date now shows as you entered it.

Conversion, the member's profile, **N need attention** and **Link existing members** work as for Google Workspace. Two differences: an account whose license could not be assigned is kept and its profile offers **Retry**; and an account synced from on-premises Active Directory is never blocked from here, and the profile says to disable it in Active Directory.

See [Microsoft 365 Integration](../../wiki/Integration-Microsoft-365.md) for setup steps and account states.

---

## Calendar Integrations

### Google Calendar

The Logbook creates one calendar for the department, named after it (for
example _Oakville Fire Events_), in a Google account an administrator
signs in with, and publishes the department's events to it, **one way**.
Members subscribe to that calendar in Google. Nothing is read back from
Google, and no contacts or emails are exchanged.

**Before you start (server operator).** The card reads **Coming Soon** until
the server's `CALENDAR_SYNC_ENABLED` setting is turned on; it is off by
default. The sign-in uses the server's Google OAuth client (the same
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as "Sign in with Google"), and
that client needs the **Google Calendar API** enabled and the callback address
`https://<your site>/api/v1/integrations/google-calendar/oauth/callback` added
as an authorized redirect URI (or set `GOOGLE_CALENDAR_REDIRECT_URI` to the
exact address). A department can use its own OAuth client instead by saving
its client ID and secret on the integration.

**Connecting** (needs the integrations management permission):

1. On the Google Calendar card, select **Connect with Google**.
2. Sign in with the Google account that should own the department calendar,
   and allow access. The Logbook asks only to manage calendars **it creates**;
   it cannot see or change any other calendar in the account.
3. You come back to the Integrations page. The card shows the account, the
   new calendar's name and **Last published**.

![The Google Calendar card connected: the Google account, the calendar Oakville Fire Department Events, Last published a few minutes ago, Sync event descriptions switched off, and Disconnect](./images/16-22-google-calendar-connected.png)

The sign-in must be finished within ten minutes, in the same browser, by the
person who started it.

**What is published.** Each published event from 30 days ago to 180 days
ahead: its title, start and end, location, event type and a link back to the
event in The Logbook. Drafts are never sent, and a cancelled or deleted event
is removed from the calendar. Who is going, RSVP answers, custom fields and
attachments are never sent. Publishing runs every five minutes.

To change that, use **What is published** on the connected card: **Days
ahead** takes a whole number from 1 to 730, and ticking **Event types** limits
the calendar to those types (leave them all unticked for every type). Select
**Save publishing settings**. The next run adds what now falls inside and
removes what no longer does; events that have aged past 30 days ago stay in
the calendar either way.

**Sync event descriptions** is off by default, because a description can hold
notes meant only for members. Turn it on from the card to publish
descriptions too.

**When something goes wrong.** The card shows the last error and how many runs
in a row have failed. **Reconnect required** means Google no longer accepts
the sign-in: the password changed, access was removed in the Google account,
or the grant expired. Select **Reconnect with Google**; publishing continues
into the same calendar if it still exists.

> **After an outage** _(#5573)_. If Google or Microsoft cannot be reached,
> each event that could not be published is tried again, first after a few
> minutes and then less often, but never more than six hours apart. It is
> published once the service is back. To publish the waiting events straight
> away, select **Retry**, or reconnect to the same calendar. The card reads as
> failed while any event is still waiting. This applies to Microsoft Outlook
> too.
>
> _(2026-12-06)_ The health page now shows such a sync as failed, naming how
> many events could not be published. Before, it could read **Healthy** with
> no errors while they were missing. An event that could not be removed from
> the calendar does not mark the card as failing _(2026-12-22)_: the card shows
> **N removals pending** instead. Reconnect the calendar to clear any that stay.
>
> _(2026-12-06)_ Disconnecting, or saving the calendar's settings, while a
> sync is running now sticks. Before, the sync could write its older copy
> back when it finished.

**Disconnecting** stops publishing and hands the access back to Google. The
calendar stays in the Google account with the events already on it; delete it
there if the department no longer wants it. Connecting again creates a new
calendar, which members must subscribe to again.

### Microsoft Outlook

Outlook works the same way as Google Calendar. The Logbook creates one
calendar for the department, named after it, in a Microsoft 365 (work or
school) account an administrator signs in with, and publishes the
department's events to it, **one way**. Share that calendar with members from
Outlook so they can add it. Nothing is read back from Outlook, and no contacts
or emails are exchanged.

**Before you start (server operator).** The card reads **Coming Soon** until
the server's `CALENDAR_SYNC_ENABLED` setting is turned on; it is off by
default. The sign-in uses the server's Microsoft (Azure AD) app, the same
`AZURE_AD_CLIENT_ID` and `AZURE_AD_CLIENT_SECRET` as "Sign in with
Microsoft", though that sign-in does not have to be turned on. The app needs
the delegated Microsoft Graph permission **Calendars.ReadWrite** and the
callback address
`https://<your site>/api/v1/integrations/outlook/oauth/callback` added as a
**Web** redirect URI (or set `MICROSOFT_CALENDAR_REDIRECT_URI` to the exact
address). The sign-in goes to the server's `AZURE_AD_TENANT_ID` tenant, or to
any work or school account when that is not set; personal Outlook.com
accounts are not offered. A department can use its own app instead by saving
its client ID, client secret and tenant ID on the integration.

**Connecting** (needs the integrations management permission):

1. On the Microsoft Outlook card, select **Connect with Microsoft**.
2. Choose the Microsoft 365 account that should own the department calendar
   (it needs an Exchange Online mailbox), and accept the permissions.
3. You come back to the Integrations page. The card shows the account, the
   new calendar's name and **Last published**.

![The Microsoft Outlook card connected: the Microsoft 365 account, the calendar Oakville Fire Department Events, Last published a few minutes ago, Sync event descriptions switched off, and Disconnect](./images/16-23-outlook-connected.png)

The sign-in must be finished within ten minutes, in the same browser, by the
person who started it. **What is published**, **Sync event descriptions** and
**Reconnect required** work exactly as for
[Google Calendar](#google-calendar); select **Reconnect with Microsoft** to
sign in again.

**Disconnecting** stops publishing and removes the sign-in from The Logbook.
Microsoft has no way for an app to hand back a single sign-in, so the access
ends when it expires; to end it at once, remove The Logbook under **My Apps**
in the Microsoft account (or in Entra ID). The calendar stays in the account
with the events already on it; delete it in Outlook if the department no
longer wants it. Connecting again creates a new calendar, which must be shared
with members again.

### iCalendar (ICS) Feed

There are two kinds of calendar feed. Both are read-only links that any
calendar app (Google, Apple or Outlook) can subscribe to.

**The department events feed** is set up here, on the **iCalendar (ICS)**
card:

1. Select **Connect** on the card. Connecting creates the feed's link.
2. The card shows the link. Select the copy button, or select the box and copy
   it by hand.
3. Share it with members, for example in a members-only message.
4. **Reset link** makes a new link and stops the old one at once. Use it if
   the link was posted somewhere public. Every calendar subscribed to the old
   link stops updating until it is given the new one.

_(2026-12-06)_ If the link cannot be loaded, the card says so with **Try
again**. Before, it showed the sharing warning with no link under it.

The feed carries the department's **published** events from 30 days ago to a
year ahead: each event's title, start and end, location, event type and a link
back to the event in The Logbook. It leaves out drafts and cancelled events,
and never carries an event's description, who is going, RSVP answers or custom
fields. **Disconnect** stops the link; connecting again makes a new one.

**Outreach events** _(2026-12-22)_. An event made from a public outreach request
is in the feed as **Community outreach event** with no location, as on your
public website and public calendar. To show its own title (which names the
requester) and the address they gave, tick **Show who asked for an outreach
event, and where it is** under **Settings** on this card. Tick it only if the
link stays inside the department: anyone who has the link reads what the feed
shows.

Only people who can manage integrations see the link or can reset it. Each
reset is recorded in the audit log.

![The connected iCalendar (ICS) card: the note that anyone with the link can see the department's published events, the feed link with its copy button, and Reset link](./images/16-16-ical-department-feed.png)

**Choosing what the feed publishes** _(2026-11-01)_. On the connected
iCalendar card, select **Settings**.

- Tick the event types to publish, or leave them all unticked to publish every
  type. Drafts and cancelled events are never published.
- Tick **Include duty shifts** to add each scheduled shift's date, times and
  platoon. Who is assigned and shift notes are never published.
- Tick **Show who asked for an outreach event, and where it is** to publish
  those events in full. Unticked, they read **Community outreach event**.

Saved settings apply the next time a subscribed calendar refreshes; the feed
link does not change. The feed covers 30 days back to a year ahead, on the
department's calendar. Members' own shifts are still in their personal feed
whether or not this integration is connected.

**A member's shift feed** is private to each member, and it is not set up on
the Integrations page. Each member opens **Subscribe to my shifts** at the top
of **Scheduling > My Shifts**:

1. Opening the card creates the member's own link the first time.
2. Copy the link, or select the box and copy it by hand.
3. Subscribe to it in any calendar app: Google, Apple or Outlook.
4. The calendar updates as shifts change. Calendar apps check every so often,
   which can take up to an hour.
5. **Reset link** makes a new link and stops the old one at once. Use it if a
   link was shared or leaked.

There is one shift feed per member, and it carries that member's shifts. No
one, including an officer, can see another member's link.

> **Important.** Anyone with either link can see what is in it, without
> signing in. Treat it like a password. **Reset link** is there for when it
> gets out.

![The Subscribe to my shifts card expanded: the member's private feed URL, its copy button and the reset control](./images/16-07-calendar-subscribe.png)

---

## Messaging Integrations

### Slack

1. In your Slack workspace settings, create an incoming webhook for a channel.
2. Paste its address into **Webhook URL** and select **Connect**.
3. Select **Test** on the card. The channel receives "The Logbook — Integration
   test successful!"

### Discord

1. In your Discord channel settings, create a webhook.
2. Paste its address and select **Connect**.
3. Select **Test** on the card.

### Microsoft Teams

1. In your Teams channel, create an incoming webhook, or a Workflows (Power
   Automate) flow that posts webhook requests to the channel. Microsoft is
   retiring the old connector webhooks in favour of Workflows.
2. Paste its address and select **Connect**.
3. Select **Test** on the card. Messages arrive as cards in the channel.

To move Slack, Discord or Teams to another channel, use **Settings** on the
connected card and paste the new address. The box is blank because the saved
address is never shown; left blank, the saved one is kept.

_(2026-12-01)_ **Test** and every send now count any "accepted" answer as
delivered. Before, a Workflows address (which answers "accepted, 202") and a
Discord address ending `?wait=true` (which answers 200) were reported failed
even though the message posted, and each send counted against the card's
health.

_(2026-12-22)_ A Slack, Discord, Teams or generic webhook address carries its
secret in the address itself, so the system log records only the receiving
server's name. Logs written before this update hold full addresses: if anyone
outside your IT team could read them, replace the webhook in Slack, Discord or
Teams.

### What gets posted

A connected chat integration posts when someone:

- creates an event, or publishes one saved as a draft. A draft is not posted
  until it is published _(2026-11-26; before, the draft was posted when it was
  created and nothing was posted when it was published)_
- creates a shift (making shifts from a pattern posts one summary)
  _(2026-12-10)_ **Event and shift times read in your department's time zone**,
  written the way emailed times are, for example "January 15, 2026 at 07:00 PM
  CST". Before, a post's **When** showed the stored UTC time as raw text, such
  as `2026-01-16T01:00:00+00:00`, hours off for most departments. The generic
  webhook is unchanged: it still sends `start_time` and `end_time` in ISO 8601,
  for a program to read.

**Training is not posted** _(2026-12-22; before, a completed record was)_. The
post named a member and a course in a service outside The Logbook.

**You cannot choose which of these post.** A chat integration has one setting,
the webhook address. Nothing else is posted: not new members, not equipment
checks, not other notifications.

Posting is a best effort. If Slack, Discord or Teams refuses a message, The
Logbook does not try it again. The integration's **Details** page shows each
delivery and whether it worked.

---

## Historical Data Import

<!-- video: 03-admin-16-historical-import.mp4 -->
<!-- /video -->

**Integrations → Historical Data Import** brings in the hours members logged in
the system the department used before The Logbook: shifts on a unit, on-call
(recall) time, training and administrative hours, from one CSV export (up to
200,000 rows or 40 MB). Only the **IT Manager** can open it by default
(`integrations.historical_import`). Its card sits with the other integrations,
under **Data**; select **Open** _(2027-01-02; it was a panel above them)_.

1. **Upload** the export and name the source system. Use the same name every
   time; rows already brought in are then recognised and skipped. Times in
   the file are read in the department's time zone, and the form names it
   under **Times in the file**. Export the file in that zone _(2026-12-20;
   before, the form offered any time zone for the file)_. If the department's
   zone was changed after you opened the page, the upload is refused with
   _"Files are read in the department's time zone, …. Export the file in that
   time zone and upload it again."_ Reload the page so it names the new zone.
2. **1. How to read the file**: confirm the detected columns, then mark each
   hours column as shift, on-call, training or administrative.
3. **2. How the rows sorted.** Recorded hours win over the clock; times such
   as `2445` roll to the next day. The **Imported by** column says which step
   below takes each kind of row.
4. **3. Shifts and on-call time.** **Send to shift review** turns shift and
   on-call rows into review batches in the shift history import, whole
   months, packed to about 5,000 rows a batch, where you match members,
   units and crews and commit. The line "_N_ rows imported so far" counts
   only shift and on-call rows committed from those batches _(2026-12-20;
   before, it also counted the training records, drill sessions,
   administrative hours and roster seats the other steps wrote)_.
5. **4. Administrative hours.** **Set up administrative hours**, choose each
   row's category, and import. Entries arrive approved and marked _Imported_.
6. **5. Training** _(2026-11-04)_. See [Importing training](#importing-training)
   below.
7. **Download log**: one line per row saying what became of it.

An opened import is titled with its file name, with the source system, row
count, time zone and upload time beneath. Its settings form shows the zone as
text, not a picker: "Times are read in _zone_, the department's time zone."
An import uploaded before the department's zone was changed keeps the zone it
was read in, and the line then reads only "Times are read in _zone_." with no
way to change it; to read the file in the new zone, upload it again. The
trail above leads back to **Integrations** and **Historical Data Import**
_(2026-12-14; the **All integrations** and **All historical imports** links
are gone)_.

![The Historical Data Import upload form with a CSV chosen and Hours database typed as the source system; under Times in the file it says times are read in the department's time zone, America/New York, and to export the file in that time zone](./images/16-40-historical-import-upload-zone.png)

_(2026-12-06)_ If the list of imports cannot be loaded, the page says _"The
imports could not be loaded."_ with **Try again**, instead of "No imports
yet". The bin button that discards an import is greyed out while the discard
runs, so it cannot be sent twice.

**Training rows** _(2026-11-04)_ become completed training records in one commit.
Set up the subject, instructor and "taught the class" columns; map each subject
to a library course (or let it import as continuing education); and choose, for
rows naming Target Solutions or Vector Solutions, whether to import ones no
synced record matches. Rows a synced record already covers are left out.

**Company drills** _(2026-11-05)_. A `CompanyDrill` date counts as a held drill
when enough members logged it (three by default, 1 to 50). Each held drill
becomes one past, finalized training session linked to the session attendance
requirements you choose, with each member's imported record attached, so
[session attendance](./02-training.md#session-attendance-attend-a-share-of-the-linked-drills-2026-11-04) grades
correctly. A date fewer members logged stays an ordinary record. The step runs
after the training commit and is safe to run again. Its confirmation is a plain
confirmation, not a red delete warning, because it only creates sessions.

_Added 2026-11-10._ On the administrative-hours, training and staffing steps,
the members list shows a person to be created by the name they will get (for
example "James Fortner"), not "Former member 1005". Members already set to be
created as archived former members sit in a collapsed section, so the few still
to decide stay in view; open it to change any of them.

**The staffing roster is paired with the hours** _(2026-11-21)_. The roster
and the hours file share no ID, so each seat goes with the same member's hours
entry that overlaps it by at least 30 minutes, and a shift seat is written onto
that shift. A member's Shift & Call History then shows the seat they sat
(Driver, Officer…) beside the hours. Before you write the roster, **Paired with
the hours already imported** shows how many seats pair, how many have no hours
entry (written as scheduled seats), and how many hours entries have no seat
(they keep their hours and calls). Open **Seats with no hours** or **Hours with
no seat** to see the first few of each.

_(2026-11-26)_ **Review every unpaired seat and hours entry** lists all of
them, filtered by **Member** and date. On a seat, **Pair with their hours…**
offers the same member's unpaired hours within a day of it and pairs them by
hand. **Mark reviewed** accepts a seat or an hours entry as unpaired. **Show
paired and reviewed** brings those back, with **Unpair** or **Mark open
again**. Each choice is saved as you make it; nothing is written to the
roster until you write it.

_(2026-12-12)_ **Mark all N reviewed**, beside the count, marks every open
entry the side and filters show reviewed, on every page, after asking. It is
offered while **Show paired and reviewed** is off, when the count is the
number it marks; seats you paired by hand are left as they are. Any of them
can be marked open again one at a time.

_(2026-12-02)_ An hours cell reading `inf` or `nan` is a row error,
"<column> '<cell>' is not a number of hours.", listed with the other row
errors. Before, an `inf` cell failed the whole upload and a `nan` row was
dropped without a word.

**Business meetings** _(2026-12-15)_. Voting eligibility can require members
to have attended a share of business meetings, and it reads only the meetings
on record. With none on record it passes every member, so until now it waved
everyone through for the first year. Step **8. Business meetings** turns the
old export's meeting attendance into past meetings. Select **Set up
meetings**, settle how meetings are found, check the count, then select
**Create meetings** and confirm **Create the business meetings?** (**Add new
meetings** once some exist). Each change to the settings is saved as you make
it. If the section stays on _"Reading the file…"_, reload the page: it does
not retry on its own.

- **Finding them.** Under **How meetings are found**, choose **A column marks
  meetings** and pick the yes/no
  column (a header ending in "meeting", such as `FCVFDCoMeeting`, is chosen for
  you), or **Meetings follow a schedule** and set the week of the month, the
  day and the time window. The schedule starts at the second Monday, 8 to
  9 PM. On a schedule, a row counts when its times overlap the window; a row
  with no times counts only if it is administrative hours.
- **Which dates.** The last 24 months, unless you pick more under **How far
  back**: the last 3, 5 or 10 years, or **Everything in the file**
  _(2026-12-31)_. Each meeting waits for your secretary to confirm it, so go
  back only as far as somebody has minutes to check. To add older meetings
  later, change it and select **Add new meetings**; the ones already made are
  not made again. Only dates at least three members logged count (1 to 50).
  Dates with too few are listed so you can see what was left out. Dates are the
  department's calendar dates, and the time counts back from today on that
  calendar _(2026-12-20)_.
- **One evening, one meeting** _(2026-12-20)_. Each row is placed on the
  department date its meeting began, by the row's own start, or by the
  schedule's window when the row has none. One evening makes one meeting,
  with its members counted together against the minimum, and two evenings
  are never merged into one. A row whose end is written past 24:00 (such as
  `3200`) is read as ending the next morning, so a long shift that ran
  through the meeting window counts. Members are listed absent only if they
  had joined by the meeting's department date.
- **What it makes.** For each date, a past Business Meeting event on the
  calendar and its draft meeting record. Members on that date's rows are
  present; every other current member who had joined by then is listed
  absent. The hours still import as administrative hours.
- **One calendar event** _(2026-12-31)_. A meeting that is also on the staffing
  roster, on the calendar already or in an events CSV is not added to the
  calendar twice, whichever you import first. The same goes for company drills.
- **Voting: confirm the meetings before the next election.** _(2026-12-28)_
  The import guesses who was at a meeting from hours members entered
  themselves, so **no imported meeting counts toward voting until someone
  compares it with the minutes and confirms it**. Tell your secretary as soon
  as this step is done. The steps are in
  [Confirming past meetings](./14-elections.md#confirming-past-meetings-before-an-election-2026-12-28).
  Meetings imported before this date wait to be confirmed too.
- **A date with a meeting already on record** (one held in The Logbook, for
  example) is left alone and listed, so no member is counted twice.
- **Running it again** creates nothing twice, and a meeting you deleted is not
  made again, even after switching between **A column marks meetings** and
  **Meetings follow a schedule**, or editing the schedule's times
  _(2026-12-20)_. **Undo this step** removes only meetings nobody has
  touched: a changed or confirmed attendance, a waiver, an edit, minutes or
  action items keep a meeting, and the undo lists it. So does marking it
  **Not a meeting**.
- **Changing the department's time zone after creating meetings** can make
  part of a meeting near midnight a second time, because its rows can fall on
  another date under the new zone. The owner accepted this on 2026-12-20. If
  you change the zone, check the imported meetings near midnight and delete
  any duplicate.

![Historical Data Import business meetings preview, with qualifying dates, dates left out, and Create meetings](./images/16-36-import-business-meetings.png)

Running the same file twice is safe. Full detail is in the wiki page
[Historical Data Import](../../wiki/Integration-Historical-Data-Import.md).

### Sign-ups with no recorded time

_(2026-12-28)_ Signing up for a shift or an event does not show that somebody was
there. When you write the staffing roster, each past sign-up is compared with the
member's recorded time: shifts, shifts with other departments, administrative
hours and training. A sign-up that matches counts as attended. One that does not
keeps its seat, does not count, and goes on a list called **Imported Sign-ups**
for an officer to answer. Nobody is emailed about the list, so tell those
officers once the roster is written.

| Sign-ups for | Where the list is                                                       | Who can answer                    |
| ------------ | ----------------------------------------------------------------------- | --------------------------------- |
| Shifts       | **Scheduling Administration → Close-Out & History → Imported Sign-ups** | Officers who can manage schedules |
| Events       | **Events Administration → Check-ins → Imported Sign-ups**               | Officers who can manage events    |

**Before you write the roster.** If your events sheet already lists who came, not
who signed up, tick **The events sheet lists who attended, not who signed up**.
Everyone on it is checked in and event managers are not asked. The step shows how
many past sign-ups would go on the list.

**To answer a sign-up:**

1. Open the list and select **Settle** beside the member.
2. Under **What happened**, choose one:
   - **They were there.** Enter when they started and finished. The time counts
     toward their hours. Another officer has to record your own.
   - **They did not attend.** The seat is marked as a no-show.
   - **Somebody else covered it.** Choose who. The seat moves to that member. If
     they have no matching time, they go on the list in turn.
   - **Dismiss.** You are not asked again, and it still does not count as
     attended.
3. Add a note if it helps, and save.

- **Several at once.** Tick them, then mark them **Did not attend** or dismiss
  them together.
- **Older sign-ups.** The list shows the last 18 months. Tick **Include older
  than 18 months** for the rest.
- **Changed your mind?** Under **Settled**, select **Take back**. Time that has
  been corrected since is changed on the shift or event instead.
- **Time added later counts too.** Hours or training recorded after the roster
  answer the sign-ups they match, which move to **Matched to other time**. Time a
  member entered for themselves counts only once somebody else approves it.
- **A roster written before 2026-12-28** is compared only when you write it again.

Business meetings are not on this list. They have their own check; see
[Confirming past meetings](./14-elections.md#confirming-past-meetings-before-an-election-2026-12-28).

### Undoing a step

_(2026-11-19)_ Each committed step of a historical import can be taken back,
so a wrong decision (a subject mapped to the wrong course, a member matched to
the wrong person, the wrong drill threshold) can be corrected and the step
committed again. Before, there was no undo: every wrong record had to be fixed
or deleted by hand.

**Where:** on the import's page, under each committed step: administrative
hours, training, company drills, the staffing roster, and shift hours (which
undoes every committed shift review batch the import sent). The line reads
_"Undoing removes the … this step wrote, so you can change the decisions and
commit it again."_ Select **Undo this step**.

![The same Training step once the company drills were undone: Undo this step is available, beside "Undoing removes the training records this step wrote, so you can change the decisions and commit it again."](./images/16-33-import-training-undo-ready.png)

The confirmation, **Undo the …?**, says what will happen before anything is
removed: how many records go; how many were **changed since the import and are
kept**; for the roster and shift hours, how many shifts and seats the step used
but did not make, which are left alone; and that former members the import
created are removed too, unless something else still refers to them. Select
**Undo this step** to go ahead, or **Keep it**.

![The Undo the training records? confirmation, once the drills were undone: how many records are removed, the one changed since the import that is kept, and that the former members it created go too, with Keep it and Undo this step](./images/16-34-import-undo-training-confirm.png)

Undoing the staffing roster also removes its unanswered **Imported Sign-ups**.
Seats an officer has answered are kept _(2026-12-28)_.

_(2026-11-21)_ Undoing the staffing roster also puts back any member it moved
to another seat. A roster written before 2026-11-21 did not record those moves,
so its moved members keep the roster's seat.

The rules, and why:

- **One step at a time, in order.** A step a later one builds on waits for
  that one: training cannot be undone while the company drills stand (the
  drill sessions hold the training records), and shift hours cannot be undone
  while the staffing roster stands (the roster fills the shifts the hours
  made). The button is greyed out with _"Undo the … step first: it builds on the
  …"_. For training, it reads "Undo the company drills step first: it builds on
  the training." Shift hours also waits while any of its batches is still in
  review: commit or discard those first.

  ![The Training step of a committed historical import: Imported 8 training records and 4 former members, and its Undo this step greyed out with "Undo the company drills step first: it builds on the training."](./images/16-32-import-training-undo-blocked.png)

- **Records an officer changed are kept.** A record edited after the import
  wrote it is treated as a correction, not as import output. It stays, and a
  notice after the undo lists it ("3 records were kept because they were
  changed after the import…"). Committing the step again leaves it as it is,
  so it is never written twice; fix or delete it by hand if it is still wrong.

  ![The Training step after its undo: the notice that 1 record was kept because it was changed after the import, naming it, and the step ready to import again](./images/16-35-import-undo-kept-notice.png)

- **A record already deleted by hand** is forgotten, so committing the
  step again writes it afresh.
- **A former member the undo removes goes back to "create"**, with the name
  you typed for them _(2026-11-24)_, so committing again makes them under that
  name rather than "Former member" and their number. An import committed
  before this date did not keep the typed name: retype it before committing
  again.
- **Attached files go too** _(2026-11-23)_. Files attached to the training
  records or company drills the undo removes are deleted shortly afterwards,
  unless another record still uses the same file. Before, the records went and
  their files stayed on the server with nothing pointing to them.

The toast says how many records (and former members) were removed. Only
holders of `integrations.historical_import` (the IT Manager by default) can
undo.

### Importing training

_(2026-11-04)_ Training rows become **completed** training records in one
step, credited with their recorded hours. Select **Set up training** (it is
greyed out until a column is marked as training hours), then:

- **Subject**, **Instructor** and **Taught the class** name the columns that
  hold them. They are detected from the header row; change any that were
  guessed wrong, or choose **Not in this file**.
- **Subjects.** Each distinct subject is listed once, with its record count
  and hours. Subjects that differ only in capitals and punctuation count as
  one. Pick a library course for a subject and its records take that course's
  name, type and category, exactly as a Target Solutions record mapped to the
  course would. **Accept all suggestions** maps every subject whose name
  closely matches a course; **Use** _course_ beside one subject accepts just
  that suggestion. A subject left on **Import as written** keeps its own name,
  as continuing education.
- **Instructor.** The instructor is kept as the file names them. On a row
  where **Taught the class** is set, an instructor written as "me" (or left
  blank) becomes the member's own name, and the record notes that they taught
  the class.
- **Training provider rows.** A row whose instructor names Target Solutions or
  Vector Solutions may already be in The Logbook through the provider sync
  (see [Training Provider Integrations](#training-provider-integrations)). A
  synced record for the same member within a day means the row is left out
  automatically, so nothing is counted twice. For rows nothing synced matches,
  choose once: **Import them as ordinary training records**, or **Leave them
  out — the sync is the record**. **Import training records** stays greyed out
  until you choose.
- **Members** lists everyone in the file The Logbook could not match. Map each
  to an existing member, or choose **Create as an archived former member**
  (**Create all unmatched as archived** does every one at once).

A row that names no member, or whose date cannot be read, is listed as a
problem by its line number ("Line 2: the row has no date.") and **Import
training records** stays greyed out until the file is fixed. _(2026-12-07)_ A
row with no readable date is no longer counted in **records to import**
either; before, the count included it.

**Import training records** asks first, saying how many records it will write.
To take the whole commit back, use **Undo this step** (see
[Undoing a step](#undoing-a-step)); a single wrong record can still be
corrected on its own. Rows already imported are counted and skipped, so
running it again adds only what is new.

### Where the imported hours show up

_(2026-11-04)_ Committed shift and on-call rows count in each member's
**My Hours** and in the **Shift & Call History** section of their profile:
hours by month and year, how many of them were on call, calls, and hours and
calls with other departments. The member sees their own; officers who can see
scheduling reports see anyone's. See
[Member Profiles](./01-membership.md#member-profiles). Imported training
appears in the member's training records, and administrative hours in their
**Administrative Hours**.

## MySQL Database: Another Application's Records

For a department that runs The Logbook and another application at the same time
while it moves over. The Logbook connects to the other application's MySQL (or
MariaDB) database, shows what is in it, and brings its hours over. It only reads. Nothing
is written to the other application, and looking saves nothing in The Logbook.

**Who can do this:** connecting needs **Manage integrations**. Opening the page
needs the historical import permission, which only the IT Manager has by
default, because the example values are another system's personal records.

### What the other server needs

Give these steps to whoever runs the other application's server. The same list,
with your database's name filled in, is on the page under **Prepare the other
server**.

1. **Accept only The Logbook.** In that server's firewall, allow the MySQL port
   (usually 3306) from The Logbook's address and from nowhere else on the
   internet. After the first connection, the page shows the address the other
   server sees. If your internet provider changes your address from time to
   time, the rule has to be changed with it.
2. **Offer an encrypted connection.** The Logbook refuses to send the login
   without one. MySQL 5.7 and later offer it by default. Copy the file `ca.pem`
   from MySQL's data folder and paste it into the connection settings.
3. **Make a login that can only read.** The page has the two commands to run.

If the only login you can get is also able to change data, it will work. The
Logbook puts its connection in MySQL's read-only mode, so the other server
refuses any change sent over it, and the page warns you that the login could do
more.

### Connecting

1. Open **Administration → Organization Settings → Integrations** and press
   **Connect** on **MySQL Database**.
2. Enter the server address (a name or an IP address, with no `http://`), the
   port, the database name, the username and the password. The password is
   stored encrypted and is never shown again. Do not send it by email or chat.
3. Choose the encryption setting:

   | Setting                           | Use it when                                                                                                           |
   | --------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
   | Check certificate and server name | The server has a certificate from a public authority, or from a hosting company whose certificate you paste           |
   | Check the certificate only        | The server made its own certificate, as MySQL does by default. Paste its `ca.pem`                                     |
   | Encrypt without checking          | You cannot get the certificate. The password is encrypted, but The Logbook cannot tell if it reached the right server |

4. Press **Connect**, then **Test**. The message says how many tables were
   found, or what to fix.

Changing the server address, port or username later asks for the password
again, so a saved password is never sent to a different server.

### Looking inside

Press **Open** on the card, then **Look inside**. The page lists each table with
its number of rows and columns. Open a table to see every column with a few
example values. Columns named like a password, a date of birth or a Social
Security number say only that they are filled in, and pictures are not read.
Each look is recorded in the audit log.

### When it does not connect

| Message                                       | What to do                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Nothing answered                              | Check the address and port, and that the firewall lets The Logbook in                                                                                              |
| Does not accept connections from this address | Allow the address the message names, for that user                                                                                                                 |
| Refused the username or password              | Enter them again. MySQL gives the same answer when the user is allowed only from another address                                                                   |
| The certificate does not name the server      | Choose **Check the certificate only** and paste `ca.pem`                                                                                                           |
| Does not offer an encrypted connection        | Turn on TLS for MySQL on that server                                                                                                                               |
| Is a private network address                  | The server is in your building or on a VPN. Whoever runs The Logbook's server can allow that with the `OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS` environment setting |

### Bringing hours over

Press **Look inside**, then fill in **Hours** below the list of tables. Some
choices are already made, guessed from the names in the other database. Check
each one.

1. **Name the other application.** The name appears on every import it makes and
   cannot change once hours have come over.
2. **Choose the table that holds the hours, and its row ID.** The ID keeps a row
   from coming over twice.
3. **Say who worked.** Most applications store a member's ID on each row and keep
   the names in another table, so choose both. Members are matched by membership
   number, then email, then name.
4. **Say when.** Choose the start and end, or a date and a number of hours. Many
   applications store UTC; the preview shows whether the times look right.
5. **Say what kind of hours they are.** If a column names the activity, each
   activity is listed with how many rows have it. Mark each one **Shift**, **On
   call**, **Training**, **Administrative** or **Leave out**. One you do not
   answer stays behind, and the page tells you about it.
6. **Enter a unit for shifts** if the other application does not record one. The
   Logbook files every shift under a unit, such as Station 1.
7. Press **Preview**. It says how many rows would come over, what would be left
   out and why, and shows the latest rows. Nothing is saved yet.
8. Press **Save and bring over for review**. The
   [historical import](#historical-data-import) opens with those rows. Review and
   commit it as you would a file. Members' records change only then.

**Check for new hours** brings over whatever was added since. Rows that came over
before are left out.

### Bringing event sign-ups over

Press **Look inside**, then fill in **Event sign-ups**. As with hours, some
choices are guessed for you.

1. **Choose the table that holds the sign-ups, and the table that lists the
   events.** From the events table, choose the event's ID, name and start.
2. **Say who signed up**, the same way as for hours.
3. **Say what each answer means**: **Going**, **Maybe**, **Not going** or
   **Leave out**. If the other application keeps no answer, signing up means
   going.
4. Press **Preview**. It lists the other application's upcoming events and the
   Logbook event each one goes to. Nothing is saved yet.
5. Press **Save and bring over**.

The Logbook pairs two events when they are on the same day, start within an hour
of each other and have nearly the same name, and no other event fits as well.
Any other event is listed as **Not decided**. Choose the right Logbook event from
the list, or **Leave out**, then press **Check for new sign-ups**.

- Only upcoming events are read. Signing up is not the same as attending, so past
  events are left alone. Bring past attendance over as hours.
- An answer a member already gave in The Logbook is never changed. The page
  counts the members who answered differently in the two applications.
- Your event's own rules still apply. A sign-up after the deadline is not
  accepted, and a full event puts the member on its waiting list. The page says
  how many were not accepted and why.
- Private meetings and other restricted events are never matched or listed.
- The Logbook does not create events from the other application. Add the event
  here first, and its sign-ups come over at the next pull.

### When the two disagree

When a record changes or is deleted in the other application after it came over,
or a member answered an event differently in each, The Logbook keeps its own
record and lists the difference at the top of the page, under **records to decide
on**. Both sides are shown.

- **Keep The Logbook's** settles it. It is not listed again unless the other
  application's record changes again.
- **Use theirs** records the other application's answer. It is offered for event
  sign-ups. For one that was withdrawn there, the button reads **Record as not
  going**.
- For hours, correct the member's hours in The Logbook if the other application
  is right, then press **Keep The Logbook's**.

If the two agree again before you decide, the difference drops off the list.

The members who hold the **IT Manager** position get one email each morning
listing what is open, and none on days with nothing to decide. If nobody holds
the position, it goes to the full administrators.

### Every night

Hours and sign-ups each have their own switch. For sign-ups, turn on **Bring new
sign-ups over every night** once you have brought them over yourself.

For hours, after you have imported the first ones, turn on **Bring new hours over
every night**. Each night, kinds of hours you have already imported from there are
added on their own. Anything that needs a decision waits for you in one import:
a member The Logbook does not recognize, a unit it has not seen, or a kind of
hours you have not imported before. **Review the import** opens it.

- What a nightly pull adds is recorded in the name of the person who turned it
  on. If that person leaves or loses the permission, nightly pulls stop and the
  page says so.
- Changing the set-up turns nightly pulls off until you turn them on again.

---

## Weather Alerts

The **NWS Weather Alerts** integration talks to the National Weather Service
(NWS), part of the US weather agency. It is free and needs no account or key.

### Configuration

| Field                                 | What to enter                                                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **NWS Zone ID**                       | Your area's zone code: state, then C or Z, then three digits. Example: `VAZ053`                                         |
| **Tell members about severe weather** | How members hear: a dashboard banner, a bell notice, an email, or any mix. Banner and bell start ticked, email unticked |

> **Tip.** Find your zone at
> [weather.gov/pdd/gis](https://www.weather.gov/pdd/gis). Search by county or
> zone.

To change the zone or how members hear later, use **Settings** on the connected
card.

### How It Works

The Logbook checks your zone every 15 minutes. Only **Severe** and
**Extreme** alerts count, which is warnings such as Tornado Warning, Severe
Thunderstorm Warning and Flash Flood Warning. Advisories, statements and most
watches are left out, so the banner is not always showing something. Test
messages and exercises are ignored.

What members see depends on what you ticked:

| Channel              | What happens                                                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard banner** | Every member's dashboard shows the alert while it is in effect: what it is, until when, and **What to do**. It goes when the alert expires or the weather service cancels it |
| **Bell notice**      | Every current member gets one bell notice when the alert is first issued                                                                                                     |
| **Email**            | Every current member gets one email when the alert is first issued. A member can turn these off under **Severe weather alerts** in their own email settings                  |

Each alert is announced once, however often the zone is checked. An alert the
weather service cancels and then reissues under the same name is not announced
twice.

**Test** asks the weather service for your zone's current alerts and tells you
whether the zone is valid and how many alerts are active, for example "Zone
VAZ053 is valid. 2 active alerts."

> **Important.** This is a convenience, not an alerting system. If the weather
> service or the connection to it is down, nothing is shown and nobody is told.
> Keep your department's own warning arrangements.

---

## EMS & Fire Reporting

**None of these is built yet.** **Generic ePCR Import**, **NEMSIS Response
Module Export** and **NFIRS Export** are in the catalog marked **Coming Soon**.
They have no **Connect** button and no settings screen.

What each is planned to do:

| Integration                   | Planned use                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| Generic ePCR Import           | Upload a CSV or NEMSIS XML export from any ePCR vendor, so run data feeds reports and compliance |
| NEMSIS Response Module Export | Produce a NEMSIS 3.5 file of response data for state EMS reporting                               |
| NFIRS Export                  | Produce an NFIRS 5.0 file of incident data for the state fire marshal                            |

Each needs incident or run records that The Logbook does not keep yet. Keep
using your current reporting system.

---

## Generic Webhooks

A generic webhook sends signed messages to a web address that you choose.

### Configuration

| Field                 | What to enter                                                  |
| --------------------- | -------------------------------------------------------------- |
| **Webhook URL**       | The address of the system that will receive the messages       |
| **Secret**            | Optional. Lets the receiving system check a message is genuine |
| **Send these events** | Which events to send. Leave all unticked to send every one     |

> **The Webhook URL is never shown back** _(2026-12-22)_. It is stored
> encrypted, like a Slack, Discord or Teams address, because it often carries
> the receiving system's token. In **Settings** the box is empty: leave it
> blank to keep the saved address, or type a new one to replace it.

The Logbook sends a message when one of these happens. They are the same
events Slack, Discord and Teams are told about:

| Event               | Event name      | Sent when                                                             |
| ------------------- | --------------- | --------------------------------------------------------------------- |
| An event is created | `event.created` | Someone creates a calendar event, or publishes a draft _(2026-11-26)_ |
| A shift is created  | `shift.created` | Someone creates a shift                                               |

**Test** sends one `test.ping` message, so you can check your system receives
it before anything real happens. To change the events later, choose
**Settings** on the card _(2026-12-22)_; you no longer have to disconnect. A webhook connected before 2026-10-29 has no
events ticked, so it is sent all of them.

**A webhook set only to completed training receives nothing** _(2026-12-22)_,
because that event is no longer sent. Its **Settings** say _"This webhook was
set to an event that is no longer sent, so it receives nothing."_ Tick the
events it should receive, or select **Send every event**, and save.

### When delivery fails

- **The address must start with `https://` and be on the public internet.** An
  address on a private network, such as `https://192.168.1.20/hook`, is refused
  when you save it. It is checked again before every message.
- **The receiving system must answer that it accepted the message.** Anything
  else counts as a failure.
- **The Logbook tries three times in all**, waiting 1 second, then 2 seconds.
  After that it gives up. The message is not kept or sent later.
- _(2026-12-01)_ The failure warnings in the system log name only the
  receiving server, not the full address, because the address often carries a
  token.

Without a **Secret**, messages are sent unsigned. The receiving system then
cannot tell a message from The Logbook apart from one sent by someone else.

### For the person who builds the receiving system

Pass this part to whoever writes the system that receives the messages.

**What your system receives.** An HTTP `POST` with a JSON body and these
headers:

| Header                | Value                                    |
| --------------------- | ---------------------------------------- |
| `Content-Type`        | `application/json`                       |
| `X-Webhook-Event`     | The event name, such as `shift.created`  |
| `X-Webhook-Delivery`  | An id for this delivery _(2026-12-06)_   |
| `User-Agent`          | `TheLogbook-Webhook/1.0`                 |
| `X-Webhook-Signature` | Only when a **Secret** is set; see below |

**A retry carries the same `X-Webhook-Delivery`.** A message that timed out
may still have reached you, so The Logbook sends it again with the same id.
Store the ids you have handled and ignore one you have seen, so a retry does
not act twice.

The body of the test message:

```json
{
  "event_type": "test.ping",
  "timestamp": 1782570600,
  "data": {
    "message": "The Logbook webhook test"
  }
}
```

`timestamp` is the sending time in whole seconds since 1 January 1970 (UTC).

The other events carry the same three keys, with these fields in `data`:

| Event name      | `data` fields                                              |
| --------------- | ---------------------------------------------------------- |
| `event.created` | `title`, `event_type`, `start_time` (ISO 8601), `location` |
| `shift.created` | `type`, `start_time`, `end_time` (ISO 8601), `crew`        |

Answer with any 2xx status, such as 200 or 204.

**Checking it is real.** With a secret, every message carries:

```
X-Webhook-Signature: sha256=3f0a…c9
```

The part after `sha256=` is an HMAC-SHA256 of the **exact bytes** of the body,
in lowercase hexadecimal, keyed with the secret. Compute the same value over
the raw body, before parsing it, and compare. For example, in Python:

```python
import hashlib, hmac

def is_genuine(raw_body: bytes, header: str, secret: str) -> bool:
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    received = header.removeprefix("sha256=")
    return hmac.compare_digest(expected, received)
```

---

## NFC ID Cards: Tap-In Attendance

This turns a member's ID card into the way they record attendance. An officer
links a card to a member. The member then taps it at a check-in station to be
checked into a shift, a meeting or an admin hours category.

### Turning it on

NFC ID Cards is a feature you switch on, not a service you connect. Find
**NFC ID Cards** on the Integrations page and select **Activate**. It starts
**off**.

**While it is off, nothing exists:** no ID Cards section on profiles, no
station page and no menu entry. A department that has never opened the
Integrations page counts as off.

Turning it off later (**Deactivate**) stops every issued card working. The
record of who held which card is kept.

Two permissions go with it. On the Role Management screen they read:

| Permission                                            | For                                               |
| ----------------------------------------------------- | ------------------------------------------------- |
| **Issue and revoke member ID card (NFC) credentials** | Issuing, labelling, suspending and revoking cards |
| **Check members in at an ID card check-in station**   | Running a check-in station                        |

The full walkthrough is in
[Membership → Member ID Cards and the Check-In Station](./01-membership.md#member-id-cards-and-the-check-in-station).

### Issuing a card

Officers who can issue ID cards see **Issue card** in the **ID Cards** section
on the **Membership** tab of a member's profile. There are two ways to link a card. The first is better:

| Option                           | Use it when                              | What is kept                            |
| -------------------------------- | ---------------------------------------- | --------------------------------------- |
| **Write a code to a blank card** | The tag can be written: a sticker, a fob | A new random code, written onto the tag |
| **Read a printed card's serial** | The card is already made and locked      | The chip's own serial number            |

Writing a code is better because:

- the code cannot be guessed and is not printed on the card
- the tag can be wiped and given to someone else later

A card known only by its chip serial belongs to that member for good.

On a computer with no NFC reader built in, hold the card on a **USB reader**
with the cursor in the serial box. Or type the serial printed on the card.
Writing a code needs Chrome on an Android phone.

**Members cannot do any of this themselves.** A card records attendance on
someone's behalf, so it is issued the way a key is: by an officer, by hand.

### Running a station

Open **Administration → Members → Check-In Station**. You need the
check-in station permission above.

1. Pick what members are checking into.
2. Turn on the reader.
3. Leave the device at the door.

Each tap shows the member's name and what was recorded, then clears for the
next person.

- **In, then out**: the default. One card covers arrival and departure.
- **Checks in** / **Checks out**: use one of these when a second station
  covers the other door.

A card tapped again within a minute counts as a double tap. The station shows
the member's current state instead of checking them out.

### Losing a card

- **Suspend** a card to stop it working for a while.
- **Report lost** if it is gone. That is permanent, because whoever picks it up
  could still tap it.

Then issue a replacement. For a card with a written code, that can be the same
tag written again.

### Looking after every card at once _(2026-10-24)_

<!-- video: 8ey-managing-id-cards-vertical.mp4 -->
<!-- /video -->

**Members Admin → Member ID cards** lists every card, who has none, cards still
held by former members, unused cards, and every tap, with a tap-log retention
setting (24 months by default). Cards stop by themselves when a member becomes
Inactive, Suspended, Dropped or Archived. See
[Membership → The Member ID Cards page](./01-membership.md#the-member-id-cards-page).
Where cards were tapped, by room and by event, is on **Card Readers** and the
event page: see
[Events → Seeing who tapped a card](./04-events-meetings.md#seeing-who-tapped-a-card-2026-10-24).

---

## Training Provider Integrations

Training providers are set up in **Training Administration > Settings & Data >
Integrations**, on
the **External Training Integrations** screen. That is separate from the
Integrations page. See
[Training & Certification > External Training Integrations](./02-training.md#external-training-integrations).

Available providers:

- **Vector Solutions**: category list, credit hours, automatic sync
- **Target Solutions**: course and policy completions from its Training
  Records report (see below)
- **Lexipol**: policy training
- **I Am Responding**: training logged through I Am Responding
- **Custom API**: pulls from a compatible REST endpoint; it does not accept
  incoming pushes

**Only Target Solutions credits completions automatically.** A Target Solutions
completion whose member is matched becomes a training record straight away.
Completions from the other providers wait in the **Import Queue** for an
officer.

Every completion is identified by the provider's record number. A second sync
updates it instead of adding it twice. A completion sent without a number is
identified by member, course and completion date instead.

### Setting up Target Solutions

Target Solutions gives you a **Training Records API** address that looks like
this:

`https://app.targetsolutions.com/tsapp/api/?action=reports.buildReport&reportType=completionsall&key=…&secret=…`

Split it into three boxes rather than pasting it whole:

| Box          | Enter                                        |
| ------------ | -------------------------------------------- |
| API Base URL | `https://app.targetsolutions.com/tsapp/api/` |
| API Key      | the part after `key=`                        |
| API Secret   | the part after `secret=`                     |

![Configure Provider for Target Solutions: Display Name, API Base URL empty with its helper text giving the Training Records API address, API Key and API Secret holding demo values, and under Sync Settings Enable Auto-Sync on, Pull new completions Every hour and Daily 30-day review at 02:00 with the department-timezone note](./images/16-17-target-solutions-details.png)

The key and secret are stored securely and never shown again. A base address
that still contains a key, secret or other sign-in code is refused, because the
base address is not kept secret. The key and secret are also removed from the
system log and from any error message an officer sees.

**How members are matched.** Each sync downloads the completions report for
its dates. Members are matched in this order:

1. The report's **Email** against the member's Logbook email (capital letters
   and spaces ignored; deleted members skipped).
2. If no email matches, the report's **Employee ID** against the member's
   **Membership Number**. Keep the two numbers the same in both systems.

A person who cannot be matched yet is listed on the **Users** tab under
**Mappings**. They are matched automatically on a later sync once their email
or membership number is on file, unless an officer has set or cleared that
mapping by hand.

**Mapping a member by hand.** Open the provider's **Mappings**, go to the
**Users** tab and pick the member from that person's list. Waiting completions
are imported immediately, including older entries outside the sync window.

**Hours.** Credit hours come from the report's **Duration (hours)** column, the
hours the course is accredited for. They never come from **Time Spent In
Course**, which counts how long the member had it open. A row with no duration
gives no hours.

**Policy acknowledgments.** The report's **Assignment Type** tells two things
apart:

- **TS Course**: a Target Solutions course.
- **Admin**: a document your department wrote that members must read and
  acknowledge. Often this is yearly, because a law requires it, such as a
  whistleblower policy or a code of conduct.

Admin rows are recorded with the training type **Policy Acknowledgment** and no
hours. They stay apart from courses and appear in each member's training
history under that type.

A requirement set only to the type **Policy Acknowledgment** is met by
acknowledging _any_ policy. To require one particular policy each year, map it
to a library course and link the requirement to that course. See
[Course mappings](#course-mappings) below.

Target Solutions records every click on an acknowledgment. A member who opens
the same policy twice in a day appears twice. The second one that day is kept in
the **Import Queue** marked **duplicate** and never becomes a training record.
An acknowledgment on a later day, such as next year's, is recorded as usual.

![The Target Solutions provider form filled in: API Base URL https://app.targetsolutions.com/tsapp/api/, API Key and API Secret with placeholder values, and Enable Auto-Sync on with Pull new completions Every hour and Daily 30-day review at 02:00](./images/16-18-target-solutions-filled.png)

### Syncing on a schedule

Under **Sync Settings**, turn on **Enable Auto-Sync**. A Target Solutions
provider then runs two kinds of sync:

| Run                     | When                                                    | Asks Target Solutions for                                     |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| **Pull**                | every hour at first (**Pull new completions**)          | completions since the last sync, and at least since yesterday |
| **Daily 30-day review** | once a day, 02:00 at first (**Daily 30-day review at**) | every completion from the last 30 days                        |

The hourly pulls stay small, so a class someone finishes shows up within about
an hour. The daily review exists because Target Solutions lets a completion be
recorded for a past date. A pull that only looks forward would never ask for
it. Records already brought in are updated in place, so the overlap never makes
duplicates.

Details:

- The review time is in your department's time zone and keeps its local time
  when the clocks change.
- The schedule is checked every 30 minutes, so each run starts within 30
  minutes of its time.
- A newly switched-on provider starts with a review, so its first sync brings
  in the last 30 days.
- A review that fails is tried again on the next run until one works.
- Automatic syncs run only for an active provider whose last **Test** passed.
  Run **Test** after saving the provider.
- A completion **deleted** in Target Solutions is not removed here, because
  the report lists only completions that still exist.
- The provider card's **Auto-Sync** line shows both, for example "Every 1h ·
  review daily at 02:00".

Other providers show only the interval, such as "Every 6h". Their form has a single **Sync
Interval**, counted from the previous sync.

#### Course mappings

> **Warning.** Bringing in completions does not make a requirement check the
> right course. A requirement of type **Hours**, filtered only by training
> type, is met by **any** course of that type. One department's first import
> showed a member's yearly HIPAA refresher as complete because of two medical
> courses, Hematology and Sepsis. The member had done no HIPAA training at all.
>
> Before your first import, make every topic requirement (HIPAA, bloodborne
> pathogens, policy acknowledgments and so on) a **Courses** requirement. Then
> map the provider's courses to it as below. See
> [Never Use an Hours Requirement for a Required Topic](./02-training.md#never-use-an-hours-requirement-for-a-required-topic).

Target Solutions gives each course a **Course ID**. It gives a new one each
time it publishes a new version: a new HIPAA video, a re-accredited course, a
revised policy. Your requirements link to courses in **your library**, not to
Target Solutions' numbers. So a new version never means editing a requirement:

1. Create the course once in your library, for example **HIPAA Awareness**.
   Link your yearly requirement to it, with the requirement type **Courses**.
2. Open the provider's **Mappings**, go to the **Courses** tab, and map each
   Target Solutions course to its library course. Map every version to the
   same library course. Completing any version meets the requirement.

The **Courses** tab lists every course Target Solutions has sent, with how many
members completed it. If an unmapped course looks like one in your library, it
shows a **Map to …** button. "Looks like" means the same title once the number
in brackets and the "CAPCE" prefix are ignored, or an earlier version you
mapped. Nothing is mapped until an officer chooses. Pick a different course
from the list if the suggestion is wrong.

**When a new version arrives**, everyone who can manage training is emailed
_New Course Version to Map_. It names the course and the library course it
looks like. Each course is emailed about once. Officers who turned off
**Training officer duties** emails in their notification preferences are not
emailed. Courses that look like nothing in the library are listed on the tab
without an email.

**Mapping credits past completions.** Members who completed a new version
before it was mapped show as not current until it is. Mapping it updates the
training records already brought in, so they become current at once. Unmapping
takes the course back off those records. A record an officer linked to a
different course by hand is left alone either way.

**Categories come from the course.** Target Solutions sends no category. An
imported completion is filed under its mapped library course's first active
category. The order of choice is:

1. the category an officer picks when importing
2. a category mapping
3. the mapped course's category
4. the bulk-import default
5. the provider's default category

Mapping a course also files its earlier records under the course's category,
if they had none or only the provider's default. A category someone chose is
kept.

#### Uploading a report by hand

An active Target Solutions provider card always has **Upload Report**. It
works whether or not the key and secret are set, and whether or not the last
test passed. Use it when the connection is not set up yet, is not answering,
or to load history older than 30 days. A deleted provider stays listed as
**Inactive** and accepts no uploads; _(2026-12-07)_ its card no longer offers
**Upload Report** or **Sync Now**.

1. In Target Solutions, run the Training Records report link, or download the
   completions report. Save it as a **CSV** file. The title lines above the
   column headings can stay.
2. On the provider card, choose **Upload Report** and pick the file. The limit
   is 25 MB.

Completions whose member is matched, by email and then Employee ID, become
training records at once, just as after a sync. Completions nobody matches wait
in the **Import Queue**. The upload appears on the **Sync History** tab as an
**Uploaded report**, and **Show classes** there lists what it brought in.

**Nothing is recorded twice.** Every completion is identified by its
**Transcript ID**. Each of these updates the one existing entry instead of
adding another:

- uploading the same file again
- uploading a report that overlaps a sync
- a sync that later brings in a completion already uploaded

A completion that is already a training record is never credited again. An
upload and a sync for the same provider take turns rather than running at the
same time.

**A voided completion stays voided.** If an officer voids a training record
that came from Target Solutions (a course a member cheated on, say), the
record keeps its Transcript ID. Every later sync or upload of it then links to
the voided record and credits nothing. See _Fixing a Mistaken Approval or
Record_ in the Training guide.

#### When the connection test or a sync fails

The message says what Target Solutions actually sent back. The same words
appear after **Test** and on a failed sync in the sync history.

| Message begins                                         | What to check                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Target Solutions rejected the API key or secret        | Enter the key and secret again from Target Solutions' API settings                                                        |
| Target Solutions redirected the report request to …    | The message names where it pointed. A sign-in page means the key or secret was not accepted; otherwise check the base URL |
| Target Solutions has no report API at this address     | Set **API Base URL** to `https://app.targetsolutions.com/tsapp/api/`                                                      |
| Target Solutions returned a web page titled "…"        | The title is Target Solutions' own. Check the key and secret, and that the base URL is the API address, not the website   |
| Target Solutions returned a file without the … columns | Target Solutions answered, but not with the completions report. The quoted first line often names the problem             |
| Target Solutions had a server error                    | A problem on their side. Try again later; the next scheduled sync tries again by itself                                   |
| did not respond within … seconds / Could not connect   | The Logbook cannot reach Target Solutions. Check the base URL, and ask your IT administrator to check internet access     |

The key and secret never appear in these messages, even when Target Solutions'
own page repeats them.

---

## Claude (MCP): asking questions of your Logbook

<!-- video: 03-admin-13-claude.mp4 -->
<!-- /video -->

**Claude (MCP)** lets Claude answer questions about your department's Logbook.
It works with Claude Code, Claude Desktop and claude.ai. MCP stands for Model
Context Protocol, the standard Claude uses to reach other systems. The card is
in the **AI Assistants** category.

> **Important. It is off until an administrator connects it, and it answers
> nothing until an IT administrator issues a service key or registers a
> client.** These are separate steps on purpose.

![Integrations → Claude (MCP) connect form: access mode Read-only, and the finance, medical screening, full duty schedule, medical supply inventory and member sign-in switches all off, as shipped](./images/16-08-mcp-connect-form.png)

![The Claude (MCP) service key panel in its shown-once state: Copy this key now, it is shown once and cannot be recovered, above a demo key value standing in for the real one](./images/16-09-mcp-service-key.png)

### What it can reach

**Read tools** cover the roster, events, shifts, training and certifications,
inventory, apparatus, facilities, meetings and published minutes, documents in
unrestricted folders, and elections.

**Four areas have their own switches, all off at first:**

| Switch                   | What it adds                                                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finance                  | Finance totals                                                                                                                                                                                                       |
| Medical screening status | Medical screening **status** only                                                                                                                                                                                    |
| Full duty schedule       | The full duty schedule. Without it, Claude sees only shifts open to all members, what any eligible member can already see                                                                                            |
| Medical supply inventory | Medical stock: counts, items below their reorder point, and lots expiring or already expired. Claude still cannot ask for a reorder of a medical item. A member's own connection also needs medical inventory access |

**Three write tools** draft an event, add a meeting action item, or raise a
reorder request. They need the access mode set to read/write, which is also off
at first.

**Tools your department has not switched on are not even listed to Claude.**

### Personal information never leaves

The same protection applies to **every** answer. These are always removed:
phone numbers, email addresses, home addresses, dates of birth, emergency
contacts, photos, membership and certification numbers, login names, medical
results, and passwords or sign-in codes.

On top of that, **email addresses and phone numbers are removed from all free
text**, such as a note or a description. Other details typed into published
content do pass through.

### The service key

- One active key per department.
- The key is shown **once**, when it is issued. It cannot be shown again.
- It can have an expiry date. **Issuing a new key cancels the old one.**
- Issuing and cancelling keys needs **Issue and revoke Claude MCP service
  keys**. Only the **IT Manager** position has it at first.
- Every question Claude asks, and every key issued or cancelled, is recorded in
  the audit log.

### Setting it up

1. **Integrations → Claude (MCP) → Connect.** Choose the access mode. Leave the
   four data switches off unless you want them.
2. **Issue a service key** from the **Service key** panel. Copy it at once; it
   is shown only once.
3. Give the key to whoever sets up the Claude client, with your Logbook's
   address followed by `/api/mcp`.

**Test** on the card says whether a key has been issued and when it expires.
Full setup detail, including client settings, is on the
`Integration-Claude-MCP` wiki page.

### Member sign-in (OAuth)

claude.ai and Claude Desktop sign in with OAuth instead of a pasted key.
**Member sign-in** lets each member connect Claude to their **own account**.
They sign in, see what Claude is asking for, and see how many tools each
request would actually reach for them. Then they choose **Allow** or **Don't
allow**. The connection can do only what that member can do in The Logbook,
within the switches above.

> **OAuth here does not mean Google or Microsoft sign-in.** The Logbook runs its
> own small sign-in service. A member signs in on The Logbook's ordinary login
> page with their **Logbook username and password** (and their second sign-in
> step, if they use one). Claude receives a short-lived pass for that member and
> never sees the password. A department without single sign-on needs nothing
> extra.

It stays **off** until three things are true:

1. The server operator sets `MCP_OAUTH_ENABLED` and `MCP_OAUTH_ISSUER_URL`.
2. An administrator ticks **Let members connect with their own account** on
   the integration.
3. An IT administrator registers the client (name, exact redirect address,
   optional secret) in the **Member sign-in (OAuth)** panel on the card.

- Changing or resetting a password ends every connection the member holds.
- **Fixed on 2026-10-14:** before then, every tool call on a member's
  connection was refused, and Claude showed only "Error executing tool". A
  member who connected before the fix and saw that does not need to reconnect;
  just ask again. A tool the member lacks the permission for, or that a
  department switch has turned off, is still refused, with its own message.
- Members cannot register a client themselves. Every client is registered by
  someone who can issue Claude service keys.

### Walkthrough: connecting the claude.ai connector

The steps below are in the order they have to happen. Steps 1–3 are done once
per department; steps 4–6 are done by each member who wants to connect.

#### Before you start: the server (operator)

Set both variables on the backend and restart it:

```bash
MCP_OAUTH_ENABLED=true
MCP_OAUTH_ISSUER_URL=https://logbook.yourdept.org   # public origin, no path
```

- The issuer must be the `https://` address members and claude.ai use to reach
  The Logbook, with no path and no trailing slash. If it is missing or invalid,
  member sign-in stays off and the backend logs a warning at startup.
- **claude.ai connects from the internet**, not from the member's browser. A
  Logbook reachable only on the station LAN or a home network cannot be added
  as a claude.ai connector, whatever the settings.

The MCP endpoint a client is given is the same address with `/api/mcp` on the
end, for example `https://logbook.yourdept.org/api/mcp`.

#### Step 1: Turn on member sign-in for the department (administrator)

**Integrations → Claude (MCP) → Connect**, choose the access mode and data
switches as usual, and tick **Let members connect with their own account**.

![The Claude (MCP) connect form's Let members connect with their own account switch, ticked, with its note that it needs the server's OAuth setting and a registered client](./images/16-10-mcp-member-signin-switch.png)

**Already connected?** Select **Settings** on the connected Claude (MCP) card,
tick the switch and select **Save settings**. The form opens with what is
already stored, so nothing else changes. _(2026-11-26: before, the form opened
with this switch unticked even when it was on, so any settings save turned
member sign-in off. If members' connections stopped after a save, open
**Settings** and check the switch.)_ The service key and every member
connection are kept, and the change applies to the next request a client makes.
Until the switch is on, the panel in step 2 shows a blue notice saying so, and a
member who tries to connect is sent straight back to claude.ai with the sign-in
refused.

![The Claude (MCP) settings form opened from the connected card: the stored access mode and switches with Let members connect with their own account ticked, a note that saving keeps the service key and members' connections, and a Save settings button](./images/16-15-mcp-settings.png)

#### Step 2: Register claude.ai as a client (IT administrator)

On the connected Claude (MCP) card, select **Service key**. The **Member
sign-in (OAuth)** panel opens below the service key panel. It shows the
authorization server address, which is your `MCP_OAUTH_ISSUER_URL` followed by
`/api/oauth` (the picture below was taken on a demo server at
`http://localhost:3000`). If it shows a yellow _Member sign-in is off on this
server_ notice instead, the operator step above is not done.

The **Register a client** form is prefilled for claude.ai: name `claude.ai`,
**Issue a client secret** ticked, and the redirect URI
`https://claude.ai/api/mcp/auth_callback`. Leave those as they are and select
**Register client**. Requires **Issue and revoke Claude MCP service keys**.

![The Member sign-in (OAuth) panel: the authorization server address, no clients registered yet, and the Register a client form prefilled with the name claude.ai, Issue a client secret ticked and claude.ai's redirect URI](./images/16-11-mcp-oauth-register-client.png)

#### Step 3: Copy the client ID and secret

The panel shows the **client ID** and the **client secret**, each with a copy
button. **The secret is shown once and cannot be recovered**; copy both now,
and select **I have copied it** when done. Hand them to whoever will add the
connector, by a channel you would trust with a password.

![The client ID and client secret shown once after registering, each with a copy button; demo values standing in for real ones](./images/16-12-mcp-oauth-client-secret.png)

Lost the secret? **Revoke** the client in the same panel and register a new
one. Revoking a client disconnects every member who connected through it.

#### Step 4: Add the connector in claude.ai (each member)

In claude.ai, open **Settings → Connectors** and add a **custom connector**:

| Field                                   | Value                                 |
| --------------------------------------- | ------------------------------------- |
| Name                                    | anything, e.g. `The Logbook`          |
| Remote MCP server URL                   | `https://<your-logbook-host>/api/mcp` |
| Advanced settings → OAuth Client ID     | the client ID from step 3             |
| Advanced settings → OAuth Client Secret | the client secret from step 3         |

**Fill in Advanced settings before you select Add.** A connector saved without
a client ID tries to register itself automatically, which The Logbook does not
allow, and fails with _Couldn't register with The Logbook's sign-in service_.
Remove that connector and add it again with both values filled in.

claude.ai's own screens are not pictured here: they belong to Anthropic and
change independently of The Logbook.

#### Step 5: Sign in and approve (each member)

Select **Connect** on the new connector. The browser goes to The Logbook:

1. If not already signed in, the member signs in on the normal login page with
   their Logbook username and password.
2. **Connect Claude to your account** names the client, lists what it is asking
   to do, and says how many tools each would reach **for this member** right
   now. Reading is always included. A row that says _Would not reach anything
   for you_ is honest, not an error: the department does not share it (the
   write row while the integration is read-only, for example) or the member's
   own permissions do not reach it. Optional rows can be unticked.
3. **Allow** returns the member to claude.ai, now connected. **Don't allow**
   returns them without a connection.

![The Connect Claude to your account screen as an ordinary member sees it: claude.ai is asking to use The Logbook as you, the read scope always included with the number of tools it reaches, the write scope reaching nothing because the department is read-only, and Don't allow and Allow buttons](./images/16-13-claude-consent.png)

#### Step 6: Review or end a connection

Members review and disconnect their own connections on the **Claude
connections** page (`/claude/connections`), linked from the consent screen. It
has no menu entry, so bookmark it or use the link. Administrators see every
member's connection in the Member sign-in (OAuth) panel and can end any of
them.

![The member's own Claude connections page listing the claude.ai connection with its scopes, when it was connected and a Disconnect button](./images/16-14-claude-connections.png)

### Troubleshooting member sign-in

| What you see                                                                                                                                                        | Where                        | What it means                                                                                                                   | Fix                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| _Couldn't register with The Logbook's sign-in service … add an OAuth Client ID in the connector settings_                                                           | claude.ai                    | The connector has no client ID, so claude.ai tried to register itself; The Logbook allows only administrator-registered clients | Remove the connector and add it again with the client ID and secret in **Advanced settings** (step 4) |
| Yellow _Member sign-in is off on this server_                                                                                                                       | Member sign-in (OAuth) panel | `MCP_OAUTH_ENABLED` is not set, or `MCP_OAUTH_ISSUER_URL` is missing or not an `https://` origin                                | Operator: set both and restart; check the backend startup log for the warning                         |
| Blue _Turn on Let members connect with their own account_                                                                                                           | Member sign-in (OAuth) panel | The department switch is off                                                                                                    | Step 1: **Settings** on the connected card                                                            |
| _Unknown client_                                                                                                                                                    | Logbook error page           | The client ID in claude.ai does not match a registered, unrevoked client                                                        | Re-copy the ID, or register a new client                                                              |
| _The redirect URI is not registered for this client_                                                                                                                | Logbook error page           | The client was registered with a different redirect URI                                                                         | Register a client with exactly `https://claude.ai/api/mcp/auth_callback`                              |
| The connection is refused before any Logbook sign-in page appears (`access_denied`, _Connecting Claude with a member account is not enabled for this organization_) | claude.ai                    | The department switch is off                                                                                                    | Step 1                                                                                                |
| _Client authentication failed_ / `invalid_client`                                                                                                                   | claude.ai, after **Allow**   | The secret in claude.ai is wrong, or belongs to a revoked client                                                                | Revoke and re-register (step 3), then update the connector                                            |
| The connector never reaches The Logbook's sign-in page                                                                                                              | claude.ai                    | claude.ai cannot reach the server from the internet, or the URL is wrong                                                        | Use the public `https://…/api/mcp` address; the server must be reachable from outside your network    |

Full setup detail, including Claude Code and Claude Desktop clients, is on the
`Integration-Claude-MCP` wiki page.

---

## Monitoring Integration Health

On the Integrations page, a card reads **Connected**, or a red **Failing** or
amber **Recent failure** when its last runs failed. To see how an integration
is doing, select **Details** on its card. The health
page is titled with the integration's name and its category, with its status
badge on the right; the trail above leads back to **Integrations**
_(2026-12-14; it replaces the **All integrations** link)_. It shows:

- **Last sync** and **Last success**
- **Failures in a row**
- **Status**: **Healthy**, **Recent failure**, **Failing** (three or more
  failures in a row) or **Not run yet**
- **Last error**, and when it happened
- the last 50 runs (syncs, connection checks and chat notifications) with
  what started each one

_(2026-12-06)_ Every kind of run now has a name in that list, such as
**Webhook delivery**, **Calendar sync**, **Zeffy payment sync** and **Weather
alert check**. Before, some showed their internal id.

**Retry sync** (Salesforce) runs the sync again. For other integrations the
same button reads **Retry connection check**. It can be used once a minute for
each integration.

Error text is cleaned before it is saved, so it never shows a webhook address,
key or email address.

---

## Troubleshooting

| Problem                                                    | What to do                                                                                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Test** reports a failure                                 | Check the details you entered have not expired or changed, then select **Test** again. Open **Details** for the last error                                                                 |
| Google Calendar or Outlook reads Coming Soon               | Calendar publishing is turned off on the server (`CALENDAR_SYNC_ENABLED`). Ask whoever runs it to turn it on. See [Calendar Integrations](#calendar-integrations)                          |
| Google Calendar or Outlook reads Reconnect required        | Select **Reconnect with Google** or **Reconnect with Microsoft** on the card                                                                                                               |
| Salesforce sync reports missing fields                     | Run **Check readiness**. Create the missing fields in Salesforce, or tick **Skip custom fields my Salesforce org hasn't created yet**                                                      |
| Webhook test never arrives                                 | Check the address is public and starts with `https://`. Ask whoever runs the receiving system to check it answers                                                                          |
| Weather alerts not showing                                 | Only Severe and Extreme alerts are shown, and only on the channels ticked in the integration's settings. Check the zone with **Test**                                                      |
| Shift feed or department feed not updating                 | Calendar apps check every so often, up to about an hour. Check the link is the current one, not one from before a **Reset link**                                                           |
| Slack, Discord or Teams posts not appearing                | Check the webhook address is still valid in the chat app. Open **Details** to see whether deliveries failed                                                                                |
| Documenso test fails                                       | Check the API token under **Settings > API** in Documenso, and the base URL if you run your own Documenso                                                                                  |
| Cal.com test fails                                         | Check the API key under **Settings > Developer > API keys** in Cal.com                                                                                                                     |
| Zeffy test fails                                           | Generate a new API key in Zeffy under **Settings → Integrations** (only the account owner can), then enter it under **Settings** on the Zeffy card                                         |
| Zeffy payments arrive only once an hour                    | No webhook signing secret is set. Add the webhook in Zeffy, then enter its `whsec_` secret under **Settings** on the Zeffy card. See [Adding the Zeffy Webhook](#adding-the-zeffy-webhook) |
| Zeffy webhook deliveries are refused                       | The signing secret in The Logbook does not match Zeffy's current one, often after it was regenerated. Enter the new secret under **Settings** on the Zeffy card                            |
| A signed document or booking did not move the applicant on | Check the Webhook Secret matches on both sides, the callback URL is right, the email matches the applicant, and the applicant's **current** stage uses that integration                    |
| A sign-in keeps expiring                                   | Most integrations renew it by themselves. If it keeps failing, disconnect and connect again                                                                                                |

---

## Realistic Example: Connecting Slack and the Shift Feed

### Background

**Oakville Fire Department** IT Manager **Steve Park** wants new events posted
in Slack. He also wants members to see their shifts in their own calendars.

### Part 1: Connecting Slack (Monday Morning)

1. Steve opens **Administration → Organization Settings → Integrations**.
2. He finds **Slack** in the Messaging category and selects **Connect**.
3. In another browser tab, he opens Oakville FD's Slack workspace settings. He
   creates an incoming webhook for the `#department-alerts` channel and copies
   its address: `https://hooks.slack.com/services/T0ABC.../B0DEF.../xxxxx`
4. Back in The Logbook, he pastes the address into **Webhook URL** and selects
   **Connect**.
5. On the Slack card, he selects **Test**. `#department-alerts` receives "The
   Logbook — Integration test successful!"

There are no event choices to make. From now on, every new event, new shift and
new training record posts to the channel.

That afternoon, Lt. Santos creates a training event, "Q3 Hazmat Refresher". A
message about it appears in `#department-alerts` with its title, date, time and
location.

### Part 2: Telling Members About the Shift Feed

Steve first looks at the Google Calendar card. It reads **Coming Soon**
because calendar publishing is turned off on the department's server, so he
connects the **iCalendar (ICS)** card instead, copies the department events
link it shows, and posts it in the members' channel.

Each member's shift feed is made the first time they open **Subscribe to my
shifts** on **My Shifts**. So Steve sends round an instruction, not a link:

> Open Scheduling → My Shifts, select **Subscribe to my shifts**, copy the
> link, and add it in your calendar app (Google, Apple or Outlook). It is yours
> alone; don't forward it. If you ever do, select **Reset link** and the old
> one stops working.

It is pictured under [iCalendar (ICS) Feed](#icalendar-ics-feed).

### Part 3: Monitoring Health (Ongoing)

The next week, Steve selects **Details** on the Slack card. It reads
**Healthy**, with the last run a few hours ago.

**What went wrong on Wednesday:** while Steve made a batch of events, Slack
refused one message because too many arrived at once. The Logbook does **not**
try that message again, so it never reaches the channel. The Slack
integration reads **Recent failure**, and its history shows "The platform did
not accept the message." The next message goes through and the status returns
to **Healthy**. If three in a row had failed, it would read **Failing**. If an
important announcement was the one lost, post it in Slack by hand.

**A member's calendar shows the wrong times:** a member says their shift
calendar shows UTC times instead of Eastern. The feed carries the time zone
correctly; the member's calendar app was set to UTC. It is fixed on the
member's phone, not in The Logbook.

### Edge Cases

| What happens                                      | What it means / what to do                                                                                                                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Slack webhook stops working (channel deleted) | Each post fails. The status reads **Recent failure**, then **Failing** after three in a row. The history shows "The platform did not accept the message." Create a new webhook in Slack and update the address |
| A calendar app checks the feed too often          | The Logbook refuses some of the checks for a while. The calendar app tries again by itself                                                                                                                     |
| Slack and email both carry the same news          | Each sends on its own, so a member may see it twice. There is no setting to prevent this                                                                                                                       |
| Generic webhook has no secret                     | The test message is sent unsigned, so the receiving system cannot tell it really came from The Logbook                                                                                                         |

---

## If You Learned an Older Version

If you are following older notes, an older recording or an SOP, these things
work differently from what they describe.

- **Google Calendar publishes one way, to a calendar The Logbook creates.**
  Older notes describe choosing one of your existing calendars and two-way
  sync. Neither exists: connecting creates a new department calendar, and
  nothing is read back from Google. Outlook works the same way.
- **There are no event choices for Slack, Discord or Teams.** Older notes
  describe ticking New Member, Training Completed, Event Scheduled or Shift
  Change. A chat integration takes only a webhook address, and posts new
  events, shifts and training records.
- **There is one department feed, not three.** Older notes describe copying
  "All Events", "Training Only" and "My Shifts" links from the iCalendar
  integration. The card gives one link, to the department's published events.
  Each member's shift feed comes from **Scheduling > My Shifts**.
- **Generic ePCR Import, NEMSIS Response Module Export, NFIRS Export and CSV
  Import/Export are Coming Soon**, not available. FirstWatch is also in the
  Coming Soon list. The NREMT and ImageTrend cards read **NREMT Verification**
  and **ImageTrend**.
- **The Salesforce panel has no Status tab, last-sync time or sync history.**
  Those are on the integration's **Details** page. The buttons are named by
  what they send, such as **Members → Contacts**, not "Push Members". There is no **View
  Field Mappings** button.
- **The health indicators changed.** A card shows **Connected**, **Recent
  failure** or **Failing** in words. The rest is on its **Details** page.
- **Test is on the card.** The connect window has no **Test Connection**
  button; connect first, then select **Test** on the card.
- **Training provider integrations are under Settings & Data.** Older notes
  say **Training Admin > Setup > Integrations**. There is no Setup area in
  Training Administration any more.
- **Opening Integrations needs the integrations permission.** Older notes say
  the page needs full settings access. It now needs **Manage third-party
  integrations**, or **Issue and revoke Claude MCP service keys** for the
  service key panel only.
- **NFC ID Cards is something you switch on.** A department that has not
  activated it has no ID Cards section and no check-in station.
- **An older Target Solutions setup may need entering again.** Older versions
  sent its details to the Vector Solutions service, so nothing useful came in.
  Edit the provider, enter the key and secret as described above, select
  **Test**, then **Sync Now**.
- **Target Solutions completions are credited automatically.** Older notes say
  every synced completion waits for an officer. Only completions nobody can
  match wait now; other providers still wait for an officer.
- **The Target Solutions waiting list is the Import Queue.** Older notes call
  it "Imports" and describe **Import** and **Bulk Import** buttons, which the
  screen does not have.
- **Cal.com: subscribe to MEETING_ENDED.** Older notes say BOOKING_CREATED,
  which moved applicants on as soon as they picked a time.
- **Duplicate Target Solutions entries from older versions** were kept, with
  all but one marked **duplicate** and the original number noted on them. No
  training record was changed.

---

**Previous:** [Prospective Members Pipeline](./15-prospective-members.md) | **Next:** [Privacy & Your Data](./17-privacy-data-rights.md)
