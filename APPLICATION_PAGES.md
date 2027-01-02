# The Logbook - Application Pages & URLs

Complete reference of all pages in the application, organized by module.

---

## Public Pages (No Authentication Required)

| URL                                    | Page                      | Description                                                                                                                                                                         |
| -------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                    | Welcome                   | Landing / onboarding entry point                                                                                                                                                    |
| `/login`                               | Login                     | User authentication                                                                                                                                                                 |
| `/station`                             | `StationScreenPage`       | What a shared station's touchscreen shows while nobody is signed in: a setup code, or the QR code members sign in with _(2026-12-29)_                                               |
| `/station-sign-in`                     | `StationSignInPage`       | Opened on a member's phone by a station's QR code; asks for their passkey or authenticator code and opens the station as them _(2026-12-29)_                                        |
| `/forgot-password`                     | Forgot Password           | Password reset request                                                                                                                                                              |
| `/reset-password`                      | Reset Password            | Password reset form                                                                                                                                                                 |
| `/auth/callback`                       | `OAuthCallbackPage`       | OAuth sign-in landing page (Google, Microsoft or Authentik)                                                                                                                         |
| `/f/:slug`                             | Public Form               | Public form submission (token-based)                                                                                                                                                |
| `/embed/f/:slug`                       | Public Form (embedded)    | The same form inside an iframe on a department's own website; framing allowed only from the sites it lists _(2026-10-25)_                                                           |
| `/embed/history/:token`                | History widget (embedded) | The "Today in history" widget inside an iframe on a department's own website, reached by its secret link; framing allowed only from the department's listed websites _(2026-11-24)_ |
| `/ballot`                              | Ballot Voting             | Public ballot voting (token-based)                                                                                                                                                  |
| `/display/:code`                       | Location Kiosk Display    | QR code display for tablets in rooms (display-code-based); reads member ID cards where the room has badge check-in on _(2026-10-03)_                                                |
| `/display/:code/events/:eventId/guest` | `GuestCheckInPage`        | Guest (non-member) sign-in for an event held in that room _(2026-08-09)_                                                                                                            |
| `/event-guest/:token`                  | `GuestCheckInPage`        | Guest (non-member) sign-in through the event's own guest QR code, for an event with no room kiosk (token-based) _(2026-10-25)_                                                      |
| `/privacy`                             | Privacy Policy            | Public privacy notice; department control + status-based access, dated; department-configurable text                                                                                |
| `/terms`                               | Terms of Service          | Public terms of use; department control + status-based access, dated; department-configurable text                                                                                  |
| `/public/minutes`                      | Public Minutes            | Minutes the department posted publicly (list); off until the department turns on public posting under Minutes → Publishing _(2026-10-17)_                                           |
| `/public/minutes/:copyId`              | Public Minutes            | One posted set of minutes, in the narrower public form; shows the version it replaced and a notice while under correction _(2026-10-17)_                                            |

> **Badge check-in at the room kiosk** _(2026-10-03)_. A room with **Badge
> check-in** switched on (Check-In QR Codes, `locations.manage_nfc_tags`, needs
> the NFC ID Cards integration) shows "Or tap your ID card here" on its kiosk
> while an event is open, and reads cards through Web NFC on an Android tablet
> (one "Start card reader" press after loading, which the browser requires) or a
> USB reader that types the serial. A tap posts to
> `POST /api/public/v1/display/{code}/badge-tap` with no session: the room
> decides the event — exactly one in its check-in window; two at once are
> refused unless the member is checked in to exactly one of them — and the tap
> checks the member in, or out when they already are, through the same event
> self check-in rules as everywhere else. The kiosk shows only a first name and
> last initial. Every tap that moves attendance is audited
> (`nfc_kiosk_badge_tap`) with the room and the caller's IP, taps are limited
> to 60 a minute per IP and per room, and both switches are re-checked on every
> tap. The accepted risk is recorded in `docs/KNOWN_LIMITATIONS.md`.

> **The guest check-in page is addressed through the room's display code**, not
> through the event alone, so the backend can resolve the department without a
> session — the event id by itself would leave the organization to be taken from
> the request. It renders outside `AppLayout` and uses bare `fetch`, not the
> shared axios instance, because that instance's 401 interceptor would redirect
> the very visitors this page exists for. The route only produces a working page
> when the event has `allow_guest_check_in` set and is actually held in that
> room; otherwise it renders a "sign-in is not available" state. See
> **Events → Check-In Settings** below.

> **Public routes sit outside `AppLayout`** and therefore do not inherit its background. Until 2026-08-08 the public form page, ballot voting page and the prospective-member application-status page painted `bg-theme-surface-secondary` — a **translucent** token in dark mode, designed to composite over `AppLayout`'s gradient — so they rendered over the browser's bare white canvas: white-on-white labels with dark inputs. The **root element (`html`)** now carries the themed gradient — moved there from `body` on 2026-08-15 so it also covers the browser's stable scrollbar gutter — and these pages use the same gradient utility as `LoginPage`. **Any new public route must use the gradient utility, not a surface token.** Print styles force a white background on `html` and `body`, so printed output is unaffected.

---

## Onboarding

| URL                                    | Page                     | Description                                                                                    |
| -------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| `/onboarding`                          | Onboarding Check         | Entry point / status check                                                                     |
| `/onboarding/prepare`                  | Setup Prerequisites      | What setup will ask for — pre-flight, collects nothing                                         |
| `/onboarding/start`                    | Organization Setup       | Step 1 - create organization                                                                   |
| `/onboarding/navigation-choice`        | Navigation Choice        | Choose navigation layout                                                                       |
| `/onboarding/email-platform`           | Email Platform           | Select email provider (Gmail, Microsoft 365, Self-Hosted SMTP, Cloudflare, Other/Skip)         |
| `/onboarding/email-config`             | Email Configuration      | Configure email settings (platform-specific: OAuth, SMTP, or Cloudflare API credentials)       |
| `/onboarding/file-storage`             | File Storage             | Choose file storage provider                                                                   |
| `/onboarding/file-storage-config`      | File Storage Config      | Configure file storage                                                                         |
| `/onboarding/authentication`           | Authentication           | Choose auth method                                                                             |
| `/onboarding/it-team`                  | IT Team & Backup         | IT team & backup access setup                                                                  |
| `/onboarding/positions`                | Position Setup           | Configure positions (formerly roles)                                                           |
| `/onboarding/modules`                  | Module Selection         | Choose which modules to enable                                                                 |
| `/onboarding/module-selection`         | Module Selection (alias) | Renders the same page as `/onboarding/modules` — **not** a redirect, so the URL stays as typed |
| `/onboarding/modules/:moduleId/config` | Module Config            | Configure individual module                                                                    |
| `/onboarding/system-owner`             | System Owner Creation    | Create initial system owner account                                                            |
| `/onboarding/encryption-key`           | Encryption Key           | Confirm the encryption key is stored apart from the server and its backups (required)          |
| `/onboarding/security-check`           | Security Check           | Security verification                                                                          |
| `/onboarding/stations`                 | Station Setup            | Create the department's stations                                                               |
| `/onboarding/apparatus`                | Apparatus Setup          | Create the department's apparatus                                                              |
| `/onboarding/complete`                 | Setup Complete           | Confirmation / hand-off into the app                                                           |

> **Setup steps close once setup is finished** _(2026-10-20)_. Every row above
> except `/onboarding` and `/onboarding/complete` sits behind `OnboardingGate`,
> which asks `GET /onboarding/status` once and sends a visitor to `/login` when
> setup is already done, instead of showing a form the backend would refuse to
> save (`LB-ONBD-001`). A failed or rate-limited status call lets the step render
> as before (the backend remains the authority). `/onboarding/complete` stays
> open because the last step of a first run lands there just after setup is
> marked finished.

> **Completed setup cannot be replayed** _(2026-08-08)_. Once onboarding is
> finished, the station and apparatus setup endpoints refuse further writes, so a
> retained link cannot be used to add stations or apparatus after the fact.

> **`/onboarding/module-selection` is an alias, not a redirect**
> _(corrected 2026-08-16)_. It was listed below as redirecting to
> `/onboarding/modules`; in fact both routes render `<ModuleOverview />`
> directly, so a member who follows an old link stays on the old URL rather than
> being moved to the current one. Found by
> `scripts/check_route_permissions.py`.

**Legacy redirects:**

- `/onboarding/department` → `/onboarding/start`
- `/onboarding/roles` → `/onboarding/positions`
- `/onboarding/admin-user` → `/onboarding/system-owner`

---

## Dashboard

| URL                 | Page            | Permission    |
| ------------------- | --------------- | ------------- |
| `/dashboard`        | Main Dashboard  | Authenticated |
| `/learning`         | Learning Center | Authenticated |
| `/learning/:pathId` | Learning lesson | Authenticated |

> **Learning Center (`/learning`)** _(added 2026-08-11)_. The in-app guide index, sitting beside the dashboard inside `AppLayout`. Authenticated-only by design — it teaches the application rather than exposing any department record, so gating it on a permission would hide the help from the members most likely to need it.

> **Learning lessons (`/learning/:pathId`)** _(added 2026-08-24)_. The lesson itself, taught in the app: per step, why it matters, how to do it against the current screens, and what proves it is done. The step content lives in `frontend/src/pages/learning/learningPaths.ts` rather than being rendered from `docs/training/*.md` — the frontend image copies only `frontend/`, so the guide library is not in its build context, and precaching the whole guide library and its screenshots would be the cost of keeping help available offline. The external reference guide stays linked at the foot of each lesson for anyone who wants the full manual. Progress is stored per member in `localStorage` (`logbook.learning-progress.v2.<userId>`); the unnamespaced v1 key was shared by every member of a station browser and is discarded rather than migrated, since nothing records who entered it. Week-one coverage is Getting Started, the phone/PWA lesson, Events, Training, Scheduling and Issued Gear, module-gated where the module can be switched off. A dashboard prompt (`DashboardOrientation`) is the entry point and hides once orientation is complete or dismissed.

> _(2026-05-02)_ The volunteer dashboard "Now" section has been redesigned. The dashboard "Upcoming Events" stat now counts only events in the **next 30 days** (card labeled "Next 30 days") rather than all future events. _(2026-12-26)_ That stat was removed with the other plain totals; **Your work as (position)**, what is waiting on the member because of the positions they hold, heads the **My Department** tab, which anyone whose positions carry department work now has. The top navigation shows an **offline / pending-sync pill** indicating queued training submissions and RSVPs that will sync when connectivity returns.

---

## Testing Home

| URL                     | Page                   | Permission    | Module    |
| ----------------------- | ---------------------- | ------------- | --------- |
| `/testing`              | Testing Home           | Authenticated | `testing` |
| `/testing/report/print` | Testing Report (print) | Authenticated | `testing` |

> An index of every route in this document, as boxes that open the page and
> record Pass/Fail/Blocked plus a note. The run is stored per department, one
> row per tester per page (`/api/v1/testing-checklist`), so a member testing
> from their own account and an officer testing from theirs contribute to the
> same list.
>
> Each box also shows the gate its route enforces and whether the signed-in
> account satisfies it, which is how the permission gates are tested from the
> outside — so the route is deliberately **authenticated-only**: a page a
> firefighter could not open would be useless for checking what a firefighter
> is refused. The navigation entry is gated on `settings.manage`; the URL is
> not.
>
> The module is **off by default** and is not offered during onboarding — a
> department turns **Testing Checklist** on under Settings → Modules when it
> wants it. While it is off the nav entry, the route and `/api/v1/testing-checklist`
> all refuse; recorded marks are kept and return when it is switched back on.
>
> Marks belong to a **run** — one named pass over the checklist. The newest run
> is the current one, so starting a run archives the previous one; earlier runs
> stay readable and exportable from the picker. Each mark also records the build
> it was made against and what the app predicted that account would meet, which
> is what turns "this page opened for a firefighter" into a reported finding
> rather than a pass. Exports: CSV, a page-by-tester permission matrix, the
> printable report at `/testing/report/print`, and Markdown.
>
> `settings.manage` (which the System Owner's `*` covers) additionally opens
> **every tester's** marks: each box lists what other accounts found and the
> position they held, and the same grant unlocks clearing the department's
> whole run — an audited, irreversible action. Without it a tester reads and
> clears only their own. See TESTING_CHECKLIST.md → "How to work through this".

---

## Members

### Member-Facing Pages

| URL                         | Page                    | Permission    |
| --------------------------- | ----------------------- | ------------- |
| `/members`                  | Members (directory)     | Authenticated |
| `/members/:userId`          | Member Profile          | Authenticated |
| `/members/:userId/training` | Member Training History | Authenticated |
| `/members/my-crew`          | My Crew                 | Authenticated |
| `/members/leave-requests`   | Leave Requests          | Authenticated |
| `/members/hours-board`      | Hours Board             | Authenticated |

> **Leave Requests (`/members/leave-requests`)** _(added 2026-11-14)_. A member asks for a leave of absence here, when the department has turned requests on under **Members Settings — Leave of Absence**, and sees where their requests stand. Members who may decide a request see it under **To decide**: the department's chosen approver positions, or, when nobody else holds them, the Chief, then everyone with `members.manage`. Authenticated with no permission: who decides is not a permission, and the server lists each caller only the requests they may see (`GET /users/leave-requests`, `GET /users/leave-requests/me`). The member's reason is shown to them and their approvers only, and is never emailed. _(2026-11-16)_ The menu offers the page when the department takes requests or one waits on the member (`GET /users/leave-requests/summary`); approvers can ask a question or approve with changed dates, and the member answers or accepts there. _(2026-11-17)_ A member on leave can end it early from **Your leave** (`POST /users/leave-requests/my-leaves/{leave_id}/end-early`, their own leave only).

> **Hours Board (`/members/hours-board`)** _(added 2026-12-16)_. Each member's hours and calls for the year, half, quarter or month, in lists the department sets up under **Members Settings — Hours Board** (for example officers, firefighters, administrative members), for year-end awards. Authenticated with no permission: the department switches the board on for every member, and the menu offers it only then (`GET /hours-board/status`). A list the department keeps to leadership is left out of `GET /hours-board` for a member without `settings.manage`, `members.manage` or `reports.view`. The figures are the ones an evaluation shows for the same dates.

> **My Crew (`/members/my-crew`)** _(added 2026-11-04)_. The members the signed-in member supervises today, by the dated Reports To assignments (owner decision 2026-11-01, crew views). Authenticated with no permission: the assignment is the grant, and the server lists only the caller's current crew (`GET /users/me/crew`). Each card shows the member's training standing from `GET /training/compliance-summary/{id}` and links to their training records; the page also lists the evaluations written about the crew (`GET /evaluations/crew`). The menu offers My Crew only to a member who supervises someone. Medical records and contact details are not part of crew access.

> **The directory is headed "Members" for everyone** _(2026-12-17, #5424)_. It used to read **Membership Management** for a `members.manage` holder and **Member Directory** for everyone else; the subtitle still differs (manage vs. find and contact), as do the columns and row actions. The row's remove button is labelled **Remove _name_** (tooltip and accessible name), not "Delete".

> _(2026-08-04)_ **Member Profile** is authenticated-only, but two of its fields are not. Date of birth and emergency contacts are served only to `members.manage` holders and to the member themselves; the page hides the emergency-contacts section entirely for everyone else rather than rendering it empty. No organization setting can publish them — `contact_info_visibility` (email/phone/mobile) has no flag for either. The rest of the contact block is redacted against that setting, on the same terms as the member directory.

### Members Admin Hub (`/members/admin`)

Requires `members.manage` permission. Drawn with the same two-level navigation as Training, Events, Scheduling and Inventory Administration: area tabs above a strip of the chosen area's pages (the shared AdminHubAreaNav, with the areas declared in membersAdminTabs). The URL is `?tab=<page>`; the area is derived from the page, so a link never names it.

| Area         | `?tab=`          | Label                 | Additional Permission |
| ------------ | ---------------- | --------------------- | --------------------- |
| Roster       | `manage`         | Member Management     | —                     |
| Roster       | `former`         | Former Members        | —                     |
| Add & Import | `add`            | Add Member            | `users.create`        |
| Add & Import | `import`         | Import Members        | `users.create`        |
| Add & Import | `qualifications` | Import Qualifications | —                     |
| Settings     | `settings`       | Settings              | —                     |

A missing or unknown `?tab=`, or one the viewer lacks the permission for, opens Member Management.

Member Management lists every member except the archived, deceased and dropped (voluntary or involuntary) ones; Former Members lists only those, with the same views and actions.

### Members Admin Pages

| URL                                   | Page                                  | Permission                                                                                                                                       |
| ------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/members/add`                        | Add Member                            | `users.create`                                                                                                                                   |
| `/members/admin/edit/:userId`         | Admin Member Edit                     | `members.manage`                                                                                                                                 |
| `/members/admin/history/:userId`      | Member Audit History                  | `members.manage`                                                                                                                                 |
| `/members/admin/waivers`              | Waivers                               | `members.manage`                                                                                                                                 |
| `/members/admin/clearance`            | Clearance to Staff                    | `members.confirm_clearance`                                                                                                                      |
| `/members/admin/reporting-lines`      | Reporting Lines                       | `members.manage`                                                                                                                                 |
| `/members/admin/advancements`         | Tier Confirmations                    | `members.manage`                                                                                                                                 |
| `/members/admin/id-cards`             | ID Cards                              | `members.manage_id_cards`                                                                                                                        |
| `/members/admin/settings`             | Members Settings                      | `members.manage`, `settings.manage`, `settings.manage_contact_visibility`, `settings.edit`, `organization.update_settings` or `apparatus.manage` |
| `/members/admin/settings/visibility`  | Members Settings — Contact Visibility | `members.manage`, `settings.manage`, `settings.manage_contact_visibility` or `organization.update_settings`                                      |
| `/members/admin/settings/ids`         | Members Settings — Membership IDs     | `members.manage`, `settings.edit` or `organization.update_settings`                                                                              |
| `/members/admin/settings/ranks`       | Members Settings — Operational Ranks  | `members.manage` or `settings.manage`                                                                                                            |
| `/members/admin/settings/tiers`       | Members Settings — Membership Tiers   | `members.manage`                                                                                                                                 |
| `/members/admin/settings/leave`       | Members Settings — Leave of Absence   | `members.manage`                                                                                                                                 |
| `/members/admin/settings/clearance`   | Members Settings — Clearance to Staff | `members.manage`, `settings.manage` or `organization.update_settings`                                                                            |
| `/members/admin/settings/suspension`  | Members Settings — Suspension         | `members.manage`, `settings.manage` or `organization.update_settings`                                                                            |
| `/members/admin/settings/leaving`     | Members Settings — Leaving Members    | `members.manage`, `settings.manage` or `organization.update_settings`                                                                            |
| `/members/admin/settings/hours-board` | Members Settings — Hours Board        | `members.manage` or `settings.manage`                                                                                                            |
| `/members/admin/settings/evoc`        | Members Settings — EVOC Levels        | `members.manage` or `apparatus.manage`                                                                                                           |
| `/members/check-in-station`           | Check-In Station                      | `members.check_in`                                                                                                                               |

> _(2026-09-06, extended 2026-09-08)_ **Members Settings** holds Contact
> Visibility, Membership IDs, Operational Ranks and EVOC Levels, moved here from
> the global settings page — they are decisions about the roster, not platform
> configuration. `/members/admin/settings` redirects to the first section;
> `/settings?tab=members` and `/settings?tab=ranks` redirect here, carrying the
> sub-page. Bare `/settings?tab=evoc` — the address from before EVOC became a
> sub-page of Ranks — is answered too, because those links are still in
> bookmarks and the old screen had been remapping them ever since.
>
> **Each route admits its own section's grants as well as the hub's**
> _(2026-09-08)_. Gating them on `members.manage` alone would have locked out
> the officers the move took the page away from: someone holding
> `settings.manage` and not `members.manage` ran all of these from `/settings`,
> and the legacy redirect now lands them here. `members.manage` stays in every
> gate so a roster officer reaches the screen and is told which sections their
> grants open, rather than meeting Access Denied.
>
> **The route's permission is still not the endpoint's, and this is the one page
> in the app where that gap is load-bearing.** `members.manage` opens the screen;
> neither section's save accepts it. Contact Visibility writes through
> `PATCH /organization/settings/contact-info` (`settings.manage`,
> `settings.manage_contact_visibility` or `organization.update_settings`) and
> Membership IDs through `PATCH /organization/settings/membership-id`
> (`settings.edit` or `organization.update_settings`). The page lists only the
> sections the officer's grants admit, and says so when it can offer none.

> **Admin Edit** provides full member editing (all fields, rank/station dropdowns, status, roles). **Audit History** shows timestamped change log. **Waiver Management** is a unified page covering training, meeting, and shift waivers with Active/Create/History tabs.

> _(2026-08-23)_ **Check-In Station** turns a phone, tablet or front-desk PC into an attendance reader: pick a shift, an event or meeting, or an admin hours category, arm the reader, and members tap the NFC tag inside their ID card to be checked in. Reads either through Web NFC (Chrome on Android, over HTTPS) or a USB reader that types the serial like a keyboard, so a department is not obliged to buy either. `members.check_in` is deliberately narrower than `events.manage` / `scheduling.manage`: running the station records attendance for other members but confers no ability to edit the shift or event it writes to.

> **ID cards are issued by officers only.** The **ID Cards** section on a member's profile (`members.manage_id_cards`) is where a card is bound — either by writing a generated code to a blank NFC tag, or by recording the serial of an already-printed card — and where it is suspended, reported lost or removed. There is no self-service view and no member-facing route: a card records attendance on the member's behalf, so it is issued the way a key is. The whole feature is gated by the **NFC ID Cards** integration (Administration → Integrations); while it is off, the page, the profile section and the navigation entries are all absent and every `/nfc-tags` endpoint refuses.

> **Add Member is its own page** _(2026-12-17, #5428)_. `/members/add` renders the Add Member form headed **Add New Member**, gated on `users.create` — the grant `POST /users` checks — so a delegated creator without `members.manage` can reach it. Quick Add's **Add a member** (now gated on `users.create`, was `members.manage`) and the command palette's **Add Member** both open it. It used to redirect to `/members/admin?tab=add`, behind the hub's `members.manage`. The hub's **Add Member** tab still embeds the same form, with a visually hidden heading.

**Legacy redirects:**

- `/admin/members` → `/members/admin`
- `/members/import` → `/members/admin?tab=import`

---

## Prospective Members

| URL                                           | Page                         | Permission                                           |
| --------------------------------------------- | ---------------------------- | ---------------------------------------------------- |
| `/prospective-members`                        | Prospective Members Pipeline | `prospective_members.manage`                         |
| `/prospective-members/settings`               | Pipeline Settings            | `prospective_members.manage`                         |
| `/prospective-members/:applicantId/interview` | Applicant Interview          | Authenticated                                        |
| `/prospective-members/my-applicants`          | My Applicants                | Authenticated                                        |
| `/prospective-members/sign-offs`              | Sign-offs                    | Authenticated                                        |
| `/application-status/:token`                  | Public Application Status    | None (token-based; see the public-routes note above) |
| `/application-form/:token`                    | Applicant Follow-up Form     | None (token-based; see the public-routes note above) |

> **Board view fetch size** _(2026-08-08)_: the kanban view requests `KANBAN_PAGE_SIZE` (**200**, the list endpoint's ceiling), not `DEFAULT_PAGE_SIZE` (25) — it groups applicants into stage columns client-side, so a page of 25 produced a board silently assembled from a fraction of the pipeline. Switching between board and table **refetches** rather than inheriting the other view's page. Past 200 the board renders a truncation notice naming the real total. Column headers count only the cards that loaded, so a stage on a truncated board can read low — the table view is the accurate one at that size.
>
> **Board cards carry the prospect-list projection only** _(2026-08-08)_. The kanban endpoint previously declared no response model, so FastAPI serialized every `ProspectiveMember` column — including `status_token` (the credential behind the public application-status page), coordinator notes, date of birth and home address — to anyone holding `prospective_members.view`. The list and kanban endpoints now share one mapper.
>
> **Bulk actions are server-side** _(2026-08-08)_: `POST /membership-pipeline/prospects/bulk-advance` and `/bulk-status`, capped at 200 ids, returning a per-applicant outcome. The UI previously looped one request per applicant and discarded every error.

---

## Apparatus

| URL                   | Page             | Permission                                                            |
| --------------------- | ---------------- | --------------------------------------------------------------------- |
| `/apparatus`          | Apparatus List   | `apparatus.view` **OR** `apparatus.manage`                            |
| `/apparatus/new`      | Add Apparatus    | `apparatus.create` **OR** `apparatus.manage`                          |
| `/apparatus/:id`      | Apparatus Detail | `apparatus.view` **OR** `apparatus.manage`                            |
| `/apparatus/:id/edit` | Edit Apparatus   | `apparatus.manage` **OR** (`apparatus.view` **AND** `apparatus.edit`) |
| `/apparatus-basic`    | Apparatus Basic  | Authenticated                                                         |

> `/apparatus-basic` is a lightweight alternative used when the full Apparatus module is disabled.

---

## Events

### Member-Facing Pages

| URL                            | Page                 | Permission                |
| ------------------------------ | -------------------- | ------------------------- |
| `/events`                      | Events List          | Authenticated             |
| `/events/:id`                  | Event Detail         | Authenticated             |
| `/events/:id/qr-code`          | Event QR Code        | Authenticated             |
| `/events/:id/check-in`         | Self Check-In        | Authenticated             |
| `/event-request/status/:token` | Event Request Status | Token-based (public link) |

### Per-Event Admin Pages

| URL                      | Page                | Permission                                                  |
| ------------------------ | ------------------- | ----------------------------------------------------------- |
| `/events/:id/edit`       | Edit Event          | `events.manage` or `training.manage` (Training events only) |
| `/events/:id/monitoring` | Check-In Monitoring | `events.manage`                                             |
| `/events/:id/analytics`  | Event Analytics     | `analytics.view`                                            |

> _(2026-11-11)_ **Edit Event opens a Training event in the training-event form**: the step-by-step Event Details, Training Info, Settings, Review form that Training Admin's **Create Session** uses, with the session's own fields on Training Info. Every other type keeps the single-page form, and changing the type swaps the form in place. `?step=training` opens it on Training Info; the event page's **Edit training details** links there. It is a query parameter on this route, not a route of its own. Saving training details needs `events.manage`: a training manager admitted by `training.manage` alone edits the event's own fields and sees Training Info read-only ("Training details are changed by an event manager."), because the API refuses `training_details` from them (403).

> _(2026-08-23)_ **Check-In Monitoring** also lists members whose check-in landed before the event's scheduled start, with how early each one was. Their attendance is already credited from the scheduled start rather than from the tap, so the list is not a correction queue — it exists so an organizer can spot the member who really was working beforehand and set their check-in time by hand, which is credited verbatim. Members already given an explicit check-in time drop off the list.

### Events Module Pages (2026-03-13)

| URL                 | Page                       | Permission       |
| ------------------- | -------------------------- | ---------------- |
| `/events/analytics` | Event Analytics Dashboard  | `analytics.view` |
| `/events/templates` | Event Templates Management | `events.manage`  |

### Attendance Requests _(2026-10-09)_

| URL                           | Page                              | Permission    |
| ----------------------------- | --------------------------------- | ------------- |
| `/events/attendance-requests` | Attendance requests across events | Authenticated |

> Authenticated rather than `events.manage` on purpose: an event's organizer or alternate decides its "I was there" requests whether or not they hold `events.manage`. The server scopes the list to the events the viewer organizes; **All events** needs `events.manage`.

### CRR Activities _(2026-11-22)_

| URL                      | Page           | Permission                      |
| ------------------------ | -------------- | ------------------------------- |
| `/events/crr-activities` | CRR Activities | `crr.record` or `events.manage` |

> The community risk reduction log, also drawn as the Community Outreach area's **CRR Activities** page in Events Administration (`?tab=crr_activities`). A page of its own because the Community Outreach Team records activities without holding `events.manage` (owner decision, 2026-11-22). A resident's address, contact and the notes come back only with `crr.view_contact`.

| URL                        | Page                   | Permission                |
| -------------------------- | ---------------------- | ------------------------- |
| `/events/youth-firesetter` | Youth Firesetter Cases | `youth_firesetter.manage` |

> Juvenile firesetter intervention referrals, their sessions and outcomes (owner decisions, 2026-11-29). Also the Community Outreach area's **Youth Firesetter Cases** page in Events Administration (`?tab=youth_firesetter`), offered there only to a holder of `youth_firesetter.manage`. A page of its own because the Youth Firesetter Interventionist position holds that permission without `events.manage`. Every list and case read is audited by case id.

### Check-In Settings _(2026-08-09)_

Set per event on **Edit Event → Check-In Settings**. Both default to off.

| Setting                                     | Field                             | Effect                                                                                                                                                                                                                                          |
| ------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Allow guest check-in                        | `allow_guest_check_in`            | Adds a second, guest QR code to the room display and opens `/display/:code/events/:eventId/guest`; also gives the event its own guest QR code (`/event-guest/:token`), shown to `events.manage` holders on the event's QR code and detail pages |
| Create a prospective member from each guest | `guest_check_in_creates_prospect` | Also opens a pipeline record for each guest who supplies an email, linked to the event                                                                                                                                                          |

> **Turning on guest check-in exposes an unauthenticated write path.** It is for
> outreach events — volunteer interest nights, open houses — and should stay off
> for business meetings and training sessions, whose attendance drives records
> that only apply to members. The room display renders both QR codes side by side
> when the event opts in; the member code (`/events/:id/check-in`) is unchanged,
> and check-out remains member-only.

> **Event Analytics Dashboard** shows summary cards (total events, RSVPs, check-ins, attendance rate), event type distribution chart, monthly trends chart, top events table, and date range filtering. **Event Templates Management** lists all templates with create/edit/toggle/delete actions.

### Events Admin Hub (`/events/admin`)

Requires `events.manage` permission. Drawn with the same two-level navigation as Training, Scheduling and Inventory Administration: area tabs above a strip of the chosen area's pages (the shared AdminHubAreaNav, with the areas declared in eventsAdminTabs). The URL is `?tab=<page>`; the area is derived from the page, so a link never names it.

| Area               | `?tab=`            | Label                                                   |
| ------------------ | ------------------ | ------------------------------------------------------- |
| Events             | `create`           | Create Event                                            |
| Events             | `past_events`      | Past Events                                             |
| Community Outreach | `overview`         | Overview                                                |
| Community Outreach | `requests`         | Outreach Requests                                       |
| Community Outreach | `crr_activities`   | CRR Activities                                          |
| Community Outreach | `youth_firesetter` | Youth Firesetter Cases (also `youth_firesetter.manage`) |
| Community Outreach | `community`        | Outreach Impact                                         |
| Community Outreach | `apparatus_events` | Apparatus Events                                        |
| Check-ins          | `analytics`        | QR Code Analytics                                       |
| Check-ins          | `card_checkins`    | Card Check-ins                                          |
| Check-ins          | `signup_reviews`   | Imported Sign-ups                                       |
| Settings           | `settings`         | Settings                                                |

A missing or unknown `?tab=` opens Create Event.

> _(2026-11-16)_ **Apparatus Events** (`?tab=apparatus_events`) is outreach that rolls an apparatus with a named crew but is not a shift — a Santamobile run, a parade. Templates (apparatus, free-text seats, a Driver seat's EVOC rule, an Admin Hours category) are scheduled onto one or many nights; each night is an ordinary event whose crew card sits on its event page, and appears on Shift Scheduling as a read-only "Outreach · not a shift" chip. Managing it needs `apparatus_events.manage`; taking a seat needs `apparatus_events.signup`.

| Route                           | Page                            | Access          |
| ------------------------------- | ------------------------------- | --------------- |
| `/events/admin/community/print` | Outreach Impact summary (print) | `events.manage` |

> The Outreach Impact tab's **Print summary** opens this page for the period chosen on the tab (`?period=`), and it opens the print dialog once the report has loaded. Every figure comes from the same two endpoints the tab and its CSV export read.

### Outreach Request (`/events/admin/requests/:requestId`)

Requires `events.manage` permission. One request from the Community Outreach **Requests** board, on a page of its own _(2026-11-21, owner decision: a page rather than the side panel it replaced)_: its next action, checklist, scheduling, volunteer staffing, what was asked for, contact details and activity, with a link back to the board. A row on the board, and a request just entered with **New request**, open here, so a request can be linked, bookmarked, refreshed into and left with the back button.

> _(2026-11-11)_ **Create Event hands a Training event to the training-event form.** Picking **Training** as the type, or a Training template, swaps the single-page form for the step-by-step one in place, carrying every value typed so far; picking another type swaps it back. `?tab=create&template=<id>` (the Events list's **Use template** link) opens with that template applied.

**Legacy redirects:**

- `/events/new` → `/events/admin?tab=create`

---

## Locations (when Facilities module is off)

| URL                               | Page                            | Permission                                                                                                                                  |
| --------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `/locations`                      | Locations Management            | Authenticated                                                                                                                               |
| `/locations/qr-codes`             | Check-In QR Codes               | `locations.manage` **OR** `facilities.manage` **OR** `apparatus.view` **OR** `locations.manage_nfc_tags` **OR** `apparatus.manage_nfc_tags` |
| `/locations/card-readers`         | Card Readers                    | `locations.manage` **OR** `facilities.manage` **OR** `locations.manage_nfc_tags`                                                            |
| `/locations/:locationId/check-in` | Room Check-In (NFC tag landing) | Authenticated                                                                                                                               |

> Manages stations, addresses, and rooms for use by events, training, QR code check-in, and other modules. Each room gets a unique kiosk display code for tablet-based QR check-in. The Check-In QR Codes page is a printable directory of every kiosk QR code, grouped by station/facility (available in both Locations and Facilities modes), plus apparatus shift check-in codes when the Scheduling module is enabled.

> **Name check:** the page's on-screen heading is **"Check-In QR Codes"** — that is what a reader will see and what the command palette calls it. "Room QR Codes" is the component's filename (`RoomQRCodesPage.tsx`) and appears in some engineering notes; it is not a user-facing label. Documentation should use the heading.

> **Room check-in** _(2026-10-02)_ is where a room's NFC tag sends a member's phone. The tag names the room rather than an event, so one sticker by the door serves every event held there. The page reads `GET /locations/{id}/display` (org-scoped, signed in) and, with exactly one event in its check-in window, forwards to that event's `/events/:id/check-in`; with several it asks which one, because guessing would file attendance on the wrong event; with none it says so. It records nothing itself — the event's own check-in does, with all of its rules. Registered by the Facilities module but, like the event check-in page it forwards to, gated only on being signed in, so a room tag works in both Locations and Facilities modes.

> **The QR directory is restricted, unlike the rest of Locations** _(corrected 2026-08-16)_. This page was previously listed here as Authenticated; it is not. The route is registered by the Facilities module (so it resolves in both Locations and Facilities modes) behind any of the five grants in the table above. The restriction is the point: a kiosk display code is a check-in credential, so a bulk directory of every room's code is a different object from any one room's QR. Regenerating a display code invalidates the previous one, and codes are tenant-bound.

> **`apparatus.view` also opens it** _(documented 2026-08-18)_. The page carries apparatus shift check-in codes as well as room kiosk codes, and an apparatus code is a permanent id-based URL rather than a bearer credential — there is nothing in it to leak. Room kiosk codes are redacted by the backend for anyone without `locations.manage` or `facilities.manage`, so those cards simply do not render for an apparatus-only viewer.

---

## Facilities (when Facilities module is on)

| URL                       | Page                       | Permission                                   |
| ------------------------- | -------------------------- | -------------------------------------------- |
| `/facilities`             | Facilities Dashboard       | `facilities.view` **OR** `facilities.manage` |
| `/facilities/:id`         | Facility Detail            | `facilities.view` **OR** `facilities.manage` |
| `/facilities/maintenance` | Cross-Facility Maintenance | `facilities.view` **OR** `facilities.manage` |
| `/facilities/inspections` | Cross-Facility Inspections | `facilities.view` **OR** `facilities.manage` |
| `/facilities/settings`    | Facility Settings          | `facilities.manage`                          |

> The **Dashboard** shows summary statistics (total facilities, pending maintenance, upcoming inspections), recent maintenance completions, and a searchable facility card grid. The **Facility Detail** page uses sidebar navigation to sections: overview, rooms, building systems, maintenance, inspections, utilities, emergency contacts, access keys, shutoff locations, capital projects, insurance, occupants, and compliance checklists. The utilities, access keys, capital projects, insurance, and occupants sections carry sensitive data (door/alarm codes, account numbers, budgets, lease terms) and require `facilities.view_sensitive`, `facilities.edit`, or `facilities.manage` — they are hidden from members who only hold `facilities.view`, and the API enforces the same restriction. `facilities.view_sensitive` is a read-only, organization-wide grant; the default position templates give it to Vice President and Treasurer, while chief officers, President, and Facilities Manager see everything through `facilities.manage`. Station-specific ranks such as Captain are not granted organization-wide sensitive access by default. Rooms created in Facilities own and automatically synchronize linked Location records for Events and QR check-in; standalone Locations may reference a Facility but do not create or update Facility Rooms. **Rooms can be nested inside other rooms** _(2026-08-16)_: the Rooms section renders the containment tree with per-room sub-room counts and an add-a-room-inside action, the room form offers a "Located inside" picker (same facility only, no cycles, five levels max), and deleting a room re-parents its sub-rooms one level up rather than deleting them. A nested room's linked Location carries the full containment path (e.g. "Quartermaster's Storage — Volunteer Office — Station 1"), and the cross-module room picker in Events, Training, and Scheduling indents sub-rooms under their container. Cross-facility **Maintenance** and **Inspections** pages provide department-wide views. The module replaces the standalone Locations page when enabled.

---

## Training

### Member-Facing Pages

| URL                                   | Page                                        | Permission        |
| ------------------------------------- | ------------------------------------------- | ----------------- |
| `/training`                           | My Training                                 | Authenticated     |
| `/training/my-training`               | My Training                                 | Authenticated     |
| `/training/submit`                    | Submit Training                             | Authenticated     |
| `/training/record-crew`               | Record Crew Training                        | Authenticated     |
| `/training/courses`                   | Course Library                              | Authenticated     |
| `/training/programs`                  | Training Programs                           | Authenticated     |
| `/training/programs/:programId`       | Program Detail                              | Authenticated     |
| `/training/cohorts`                   | Course Cohorts                              | `training.manage` |
| `/training/cohorts/:cohortId`         | Cohort Detail (class timeline + roster)     | Authenticated     |
| `/training/my-skill-tests/:testId`    | My Skill Test Result (read-only)            | Authenticated     |
| `/training/my-progress/:enrollmentId` | My Program Progress                         | Authenticated     |
| `/training/approve/:token`            | Training Approval (officer credit review)   | `training.manage` |
| `/attendance-waivers`                 | Attendance Waiver Requests (approver queue) | Authenticated     |
| `/attendance-waivers/:id`             | Attendance Waiver Decision                  | Authenticated     |

> **`/attendance-waivers` and `/attendance-waivers/:id` are the session waiver
> request screens** _(2026-11-11)_. A member asks to be excused from a training
> session that counts toward their attendance requirement from the event page;
> the queue lists the requests the viewer may decide or has decided, and the
> decision page is the one the approver's email opens. Neither route names a
> permission: who decides is the positions the department chose in Training
> Admin → Settings & Data → Session Waivers, the Chief and, failing both, the
> training managers, and the API scopes the queue and answers 404 for a request
> the viewer may not see. `?action=approve|deny` only pre-selects the choice; the
> decision is a POST after a confirmation, because mail scanners open links.

> **`/training/approve/:token` is the officer's review of a Training event's
> credit** _(2026-09-29)_. When a Training event's session requires officer
> confirmation, Finalize Attendance holds each member's record at In Progress
> and emails training officers this link; the event page links to it too. The
> officer confirms or adjusts each member's approved minutes (0 gives no credit)
> and records the credit. The token is not the authorization — the roster carries
> member names and emails, so the API requires `training.manage` in the
> approval's organization. The link had no route before this, so the email
> bounced officers to the dashboard. An expired link is replaced by reopening the
> event's attendance and finalizing it again.

> **`/training/cohorts/:cohortId` is open to a cohort's own roster**
> _(2026-11-01)_. A member reaches it from **My classes** on My Training and sees
> the class timeline only — no roster, classmates, progress or officer actions.
> The API is the authority: it returns 404 to a member who is not on the roster
> and `members: []` with no attendance counts to one who is, so the route gates
> on sign-in and the Training module only. A `training.manage` holder gets the
> full management page at the same URL.

> **`/training/my-progress/:enrollmentId` is where every training notification
> now lands** _(2026-08-09)_. All eight `action_url`s previously pointed at
> `/training/programs/{id}/progress` or `.../enrollments`, neither of which is a
> route — the router's catch-all bounced the member to the dashboard. They point
> here and at `/training/programs?tab=enrollments` instead.

### Skills Testing _(permissions revised 2026-08-08)_

| URL                                            | Page                                                              | Permission        |
| ---------------------------------------------- | ----------------------------------------------------------------- | ----------------- |
| `/training/skills-testing`                     | Skills Testing — **member-facing** (Available Tests / My Results) | **Authenticated** |
| `/training/skills-testing/templates/new`       | Skill Template Builder                                            | `training.manage` |
| `/training/skills-testing/templates/:id`       | Skill Template Detail                                             | `training.manage` |
| `/training/skills-testing/templates/:id/edit`  | Skill Template Builder (edit)                                     | `training.manage` |
| `/training/skills-testing/test/new`            | Start Skill Test                                                  | **Authenticated** |
| `/training/skills-testing/test/:testId`        | Active Skill Test (review)                                        | **Authenticated** |
| `/training/skills-testing/test/:testId/active` | Active Skill Test (scoring)                                       | **Authenticated** |
| `/training/skills-testing/print/template`      | Blank skill sheet (print)                                         | **Authenticated** |
| `/training/skills-testing/print/scorecard`     | Completed scorecard (print)                                       | **Authenticated** |

> **The two print pages are authenticated-only, and that is not an oversight** _(added 2026-08-11)_. A **blank skill sheet** carries no member data — it is the empty form, and the templates list that links to it already applies the template's own visibility rules; the backend's template fetch enforces visibility and org scoping. A **completed scorecard** is redacted by the backend to the reader's disclosure level _before the data leaves the server_, which is why the route is not gated on `training.manage`: doing so would stop a member printing a result they are already allowed to read, without withholding anything from anyone else. Same principle as the route guards below — the API decides what the page can contain.

> **`/training/skills-testing` is the member's entry point, not the officer console** _(2026-08-08)_. When skills testing opened to members, this page became **Available Tests / My Results** — a member browses published sheets and reads their own results. The officer-facing **Templates** and **Test Records** tabs live under the Training Admin hub (`/training/admin?tab=templates` and `?tab=tests`), which is where validating, voiding and releasing happen.
>
> **Running a test no longer needs `training.manage`** _(2026-08-08)_. Departments routinely use senior members as evaluators, so any member may start, score and complete an official test. The officer's authority moved to a separate **validation** step (`POST /training/skills-testing/tests/{id}/validate`), which does still require `training.manage`. Template authoring is unchanged.
>
> Route guards are deliberately thin here — **per-record read access is enforced by the API**, so a member opening a test they are not party to receives a `404` from the API rather than being blocked at the route. A withheld result reads as absent, never as forbidden.
>
> Officer-only controls rendered _within_ these pages: **Validate** and **Void** on the Test Records tab, the **Release** action, the per-template **Result Disclosure** editor in the template builder, and the **TestViewersPanel** on the active test screen.

### Knowledge Tests _(2026-10-06)_

| URL                                             | Page                                                  | Permission        |
| ----------------------------------------------- | ----------------------------------------------------- | ----------------- |
| `/training/knowledge-tests`                     | Knowledge Tests — **member-facing** (published tests) | **Authenticated** |
| `/training/knowledge-tests/attempts/:attemptId` | Taking a knowledge test, and its result               | **Authenticated** |

> Any member may sit a published test, so both routes are authenticated-only.
> The API scopes an attempt to the member who sat it (an officer may read it,
> never submit it) and withholds the answers until it is submitted.
> _(2026-12-27)_ An open attempt hides the app's menus and records each time the
> member leaves it. Writing
> tests and questions is the **Knowledge Tests** tab of the Training Admin hub.

### Training Admin Hub (`/training/admin`)

Requires `training.manage` permission. Tab-based admin interface.

The URL is `?page=<area>&tab=<page>`. The areas and their pages are declared in
`components/training/trainingAdminAreas.ts`.

| Area                 | `?page=`       | Pages (`?tab=`)                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview             | `dashboard`    | Dashboard (`overview`), Compliance Matrix (`compliance`), Expiring Certs (`expiring-certs`), Training Waivers (`waivers`)                                                                                                                                                                                                                                   |
| Records              | `records`      | Submissions to Review (`submissions`), Waiver Requests (`waiver-requests`), Waiver Report (`waiver-report`), Sessions (`sessions`), Possible Double Credit (`double-credit`), Course Cohorts (`cohorts`), Shift Reports (`shift-reports`), Monthly Status (`member-status`)                                                                                 |
| Curriculum           | `curriculum`   | Requirements (`requirements`), Course Library (`courses`), Course Links (`course-links`), Programs (`pipelines`), Qualifications (`qualifications`)                                                                                                                                                                                                         |
| Evaluations          | `evaluations`  | Skill Evaluations (`skill-evaluations`), Knowledge Tests (`knowledge-tests`), Skills Test Templates (`templates`), Skills Test Records (`tests`)                                                                                                                                                                                                            |
| Program Management   | `enhancements` | Recertification (`recertification`), Competency (`competency`), Instructors (`instructors`), Effectiveness (`effectiveness`), Multi-Agency (`multi-agency`), Reports (`reports`)                                                                                                                                                                            |
| Compliance Reporting | `compliance`   | Annual Report (`annual-report`), ISO Readiness (`iso-readiness`), Record Quality (`record-completeness`), Attestations (`attestations`), Forecast (`forecast`)                                                                                                                                                                                              |
| Settings & Data      | `settings`     | Manual Entry (`manual-entry`), Practical Skills (`practical-skills`), Member Visibility (`member-visibility`), Session Waivers (`session-waivers`), Shift Evaluations (`shift-evaluations`), Requirements (`requirements-link`), Compliance (`compliance-settings`), Integrations (`integrations`), Import History (`import`), Headline Metrics (`metrics`) |

A department runs one practical-skills system, so Evaluations leaves out the
pages of the other, and a page whose permission the viewer lacks is not listed.

> `templates` is the skill-sheet library (create, edit, publish, archive, and the per-template result-disclosure override); `tests` is the records tab, which is where an officer **validates**, **voids**, **releases** and **cancels** results, and where the "awaiting validation" filter lives. Both are officer-only, unlike `/training/skills-testing`, which is the member's entry point.

> The **Create Session** tab (`sessions`, under **Records**) is the training-event form _(2026-11-11)_: the same step-by-step form Events → Create Event opens for a Training event, with the type fixed to Training. It saves through `POST /events` and `/events/recurring`, which need `events.manage`, so a training manager without that permission sees a notice naming it instead of a form whose save would be refused.

> The **Programs** tab (`pipelines`) lists the department's existing programs. Its New Pipeline button opens the create wizard in the same tab at `&view=new`; selecting Programs in the hub nav returns to the list. Its views are Programs and Templates; requirements, including **Import from Registry** (NFPA, Pro Board, NREMT), are on the hub's own **Requirements** tab. The standalone `/training/programs` and `/training/courses` pages are read-only and the same for everyone, with a Manage link to the hub for `training.manage` _(2026-12-30)_.

> The **Training Waivers** page (under **Overview**) shows all training waivers with summary cards, status filtering, and source tracking (Auto LOA vs Manual).
>
> The **Shift Reports** tab contains sub-views: My Reports (trainee), Filed by Me (officer), Pending Review, Flagged _(2026-04-07)_, Drafts, and Create. The Flagged sub-view shows reports flagged by reviewers with re-review capability. Batch review (approve/flag up to 100 at once) is available in the Pending Review and Flagged sub-views _(2026-04-07)_.
>
> The **Program Management** area covers recertification pathways, instructor qualifications, training effectiveness evaluations (Kirkpatrick model) and multi-agency session coordination. The compliance officer's tools are the **Compliance Reporting** area.

### Manual Shift Report _(2026-04-11)_

| URL                           | Page                           | Permission                                |
| ----------------------------- | ------------------------------ | ----------------------------------------- |
| `/training/log-shift`         | Log Shift                      | `training.manage`                         |
| `/training/compliance-config` | Compliance Requirements Config | `compliance.manage`                       |
| `/training/member-visibility` | Training Visibility            | `training.configure` or `training.manage` |

> **`/training/manual-shift-report` was listed here and does not exist**
> _(corrected 2026-08-16)_. No route declares it; `/training/log-shift` is the
> page that logs a shift manually. Found by
> `scripts/check_route_permissions.py`.

> **Manual entry settings look empty when the feature is off** — everything below
> the enable checkbox on the **ManualEntrySettingsPanel** is conditional on it.
> A single-checkbox panel is the feature switched off, not a broken page.

> For departments without the Scheduling module enabled. Officers can file shift completion reports by manually entering shift date, start/end times, apparatus, crew members, and trainee evaluations. Supports apparatus-specific skill/task auto-population and save-as-draft. Admin configuration via the **ManualEntrySettingsPanel** on the Training Admin page controls whether manual entry is enabled, which apparatus types are available, and default shift times.

**Legacy redirects:**

- `/training/officer` → `/training/admin?page=dashboard&tab=overview`
- `/training/submissions` → `/training/admin?page=records&tab=submissions`
- `/training/requirements` → `/training/admin?page=setup&tab=requirements`
- `/training/sessions/new` → `/training/admin?page=records&tab=sessions`
- `/training/programs/new` → `/training/admin?page=curriculum&tab=pipelines&view=new`
- `/training/shift-reports` → `/training/admin?page=records&tab=shift-reports`
- `/training/integrations` → `/training/admin?page=setup&tab=integrations`

> _(corrected 2026-11-11)_ Six of these targets were listed without the `page=` area the redirects in `modules/training/routes.tsx` send, and `/training/officer` with a `dashboard` tab the hub no longer has.

---

## Documents

| URL          | Page      | Permission    |
| ------------ | --------- | ------------- |
| `/documents` | Documents | Authenticated |

---

## Inventory

### Member-Facing Pages

| URL                                     | Page                         | Permission         |
| --------------------------------------- | ---------------------------- | ------------------ |
| `/inventory`                            | Inventory Items List         | `inventory.manage` |
| `/inventory/items`                      | Inventory Items List (alias) | `inventory.manage` |
| `/inventory/my-equipment`               | My Equipment                 | Authenticated      |
| `/inventory/items/:id`                  | Item Detail                  | Authenticated      |
| `/inventory/storage-areas`              | Storage Areas                | `inventory.manage` |
| `/inventory/storage-areas/print-labels` | Storage Area Labels          | `inventory.manage` |

> **The catalogue is manager-only; a member's own kit is not.** The two items-list
> routes show the whole department's gear and gate on `inventory.manage`. A member's
> business with inventory is their own issued items and the request or return they
> raise against one — all of which live on `/inventory/my-equipment`, which stays
> open to any authenticated member, as does the detail page for an item they hold.
>
> `inventory.view` is deliberately **not** the gate on the list. The seeded `member`
> and `firefighter` roles hold it and need it: the request picker on My Issued Gear
> searches `GET /items` to find something to ask for, and item detail reads
> `GET /items/{id}`. Gating the list on `inventory.view` would have gated nothing.

### Inventory Admin Hub (`/inventory/admin`)

Requires `inventory.manage`, `inventory.check_manage` or `storefront.manage`
_(widened 2026-09-04)_. The page carries cards for the equipment-check console
and the department store, whose own routes accept those grants, so gating the
hub on `inventory.manage` alone refused each officer the only page linking to
the console they run — and `inventory.check_manage` appears in no navigation
entry, which left it reachable by typed URL and no other way. Every card still
resolves its own gate, so a viewer sees only what they can open, and one who
can open nothing is told so rather than shown a blank page. The nav entry
carries the first two: a store manager already has the **Department Store**
row under Administration (labelled **Store Admin** until 2026-12-17), which
lands on the console itself.

Titled **Inventory Administration**, reached from the nav as **Inventory
Administration** (labelled **Inventory Admin** until 2026-12-17, #5430). The launching point for whoever runs the department's stock — gear,
PPE, uniforms and EMS supplies, which share one catalog partitioned by
`InventoryCategory.item_type`.

Navigation matches Training Administration _(2026-10-24)_: five **area tabs**
— Overview, Catalog, Readiness & Compliance, Department Store, Setup & Tools — above a strip of the chosen
area's pages and a line naming the open page. Unlike Training, each page keeps
its own route: the admin pages listed in `INVENTORY_ADMIN_SHELL_PATHS`
(`modules/inventory/pages/inventoryAdminAreas.ts`) wrap their element in
`InventoryAdminLayout`, inside their `ProtectedRoute`, so every route keeps its
own gate and URL. A page outside that list (the kiosk, the NFC scanning tools,
Storage Areas, Print Labels, Import, EMS Supplies, the store console) still
sits in the strip, marked as opening its own page. A viewer who passes a page's
gate but not the hub's gets that page with a breadcrumb trail and no header.
Area tabs and pages are badged with the work waiting in them.

The Overview body, top to bottom: a **Needs attention** queue of record-level
work (each row links to the record itself, not to a list); then a
**supply-line** row — PPE & Turnout Gear and Uniforms, both opening
`/inventory/admin/items` filtered by `item_type`, plus EMS Supplies opening
`/medical-supplies`. **Headline Metrics** is Overview's second page, still at
`?tab=settings`.

> **Every page carries the gate of the route it targets**, from the registry in
> `modules/inventory/pages/inventoryHubCards.ts`, and an area with no visible
> pages is not rendered. This matters where a department splits the role:
> `checkPermission` is exact match plus module wildcard, so `inventory.manage`
> implies neither `inventory.view_medical` nor `inventory.check_*`. The seeded
> Quartermaster holds no check grant, so the checklist cards do not appear for
> them; the seeded EMS Supply Officer holds no `inventory.manage`, and reaches
> Medical Supplies and the checklists from the Operations nav group instead.
> `inventoryHubCards.test.ts` resolves each card's route gate out of the route
> source and fails if a card ever advertises more than its route accepts.

### Quartermaster (`/inventory/admin/quartermaster`)

Requires `inventory.manage`. Its own **Quartermaster** entry in the
Administration menu, above Inventory Administration _(2026-12-27)_: handing gear
out, taking it back, and deciding what members ask for. Six tabs — Desk (this
page), Member Gear, Requests & Returns, Loans, Kits & Limits, Losses & Charges —
over pages that kept the URLs they had as two areas of the hub. The routes in
`QUARTERMASTER_SHELL_PATHS` (`modules/inventory/pages/inventoryAdminAreas.ts`)
wrap their page in `QuartermasterLayout`, and `QUARTERMASTER_PATHS`
(`components/layout/adminNavigation.ts`) keeps the menu entry current on them;
`inventoryAdminAreas.test.ts` holds both to the tabs.

### Inventory Admin Pages

| URL                                        | Page                      | Permission                                                                    |
| ------------------------------------------ | ------------------------- | ----------------------------------------------------------------------------- |
| `/inventory/admin`                         | Admin Dashboard           | `inventory.manage` **OR** `inventory.check_manage` **OR** `storefront.manage` |
| `/inventory/admin/quartermaster`           | Quartermaster             | `inventory.manage`                                                            |
| `/inventory/admin/setup`                   | Inventory Setup           | `inventory.manage`                                                            |
| `/inventory/admin/items`                   | Manage Items              | `inventory.manage`                                                            |
| `/inventory/admin/pool`                    | Pool Items                | `inventory.manage`                                                            |
| `/inventory/admin/categories`              | Categories                | `inventory.manage`                                                            |
| `/inventory/admin/maintenance`             | Maintenance Records       | `inventory.manage`                                                            |
| `/inventory/admin/members`                 | Member Gear               | `inventory.manage`                                                            |
| `/inventory/admin/charges`                 | Charges & Fees            | `inventory.manage`                                                            |
| `/inventory/admin/vendors`                 | Vendors                   | `inventory.manage`                                                            |
| `/inventory/admin/returns`                 | Return Requests           | `inventory.manage`                                                            |
| `/inventory/admin/requests`                | Equipment Requests        | `inventory.manage`                                                            |
| `/inventory/admin/write-offs`              | Write-Off Requests        | `inventory.manage`                                                            |
| `/inventory/admin/clearances/:clearanceId` | Departure Clearance       | `inventory.manage`                                                            |
| `/inventory/admin/reorder`                 | Reorder Requests          | `inventory.manage`                                                            |
| `/inventory/admin/allowances`              | Issuance Allowances       | `inventory.manage`                                                            |
| `/inventory/admin/impact-planner`          | Impact Planner            | `inventory.manage`                                                            |
| `/inventory/admin/kits`                    | Equipment Kits Management | `inventory.manage`                                                            |
| `/inventory/admin/variant-groups`          | Variant Groups Management | `inventory.manage`                                                            |
| `/inventory/checkouts`                     | Active Checkouts          | `inventory.manage`                                                            |
| `/inventory/import`                        | CSV Import                | `inventory.manage`                                                            |
| `/inventory/print-labels`                  | Barcode Label Printing    | `inventory.manage`                                                            |
| `/inventory/admin/nfc`                     | NFC Tag Settings          | any of `settings.manage`, `organization.update_settings`                      |
| `/inventory/tag/:code`                     | NFC Tag Link (redirect)   | `inventory.view`                                                              |
| `/inventory/put-away`                      | Put Away by NFC           | `inventory.manage`                                                            |
| `/inventory/shelf-audit`                   | Shelf Audit by NFC        | `inventory.manage`                                                            |
| `/inventory/admin/nfc/enroll`              | Tag Items in Bulk         | `inventory.manage`                                                            |
| `/inventory/admin/nfc/tags`                | NFC Tag Register          | any of `inventory.manage`, `inventory.check_manage` (compartment tags only)   |
| `/inventory/admin/not-seen`                | Items Not Seen            | `inventory.manage`                                                            |
| `/inventory/kiosk`                         | Self-Service Kiosk        | `inventory.kiosk`                                                             |

> **NFC tags on items are opt-in** _(2026-09-24)_. `/inventory/admin/nfc` turns on `inventory.nfc_tracking_enabled` in the organization settings; until then every `/inventory/nfc*` and `/inventory/items/{id}/nfc-tags` endpoint answers 403. Once on, item detail shows an **NFC Tags** card to `inventory.manage` holders (link by writing a URL onto a blank tag, by reading the chip serial, or by typing the serial), and the distribute/return scanner gains **Tap NFC**. A written tag carries `/inventory/tag/<code>`: the code names the tag, not the item, so unlinking a tag stops its URL resolving, and any phone — an iPhone included — opens the item by tapping it. Only Chrome on Android can link tags or read them inside the app.
>
> **Phase 2** _(2026-09-24)_: storage areas carry tags too (linked from the storage area editor), and `/inventory/put-away` records where items are by tap — shelf first opens the shelf for every item tapped after it; item first moves that one item onto the next shelf tapped. The move goes through the barcode put-away's rule (`InventoryService.put_away_items`), so an item that is assigned, checked out, lost, stolen or retired is refused, and the item takes the room of the nearest storage area that has one. Every tap by an `inventory.manage` holder is logged in `inventory_nfc_scans` and shown on the item as **Last Seen (NFC)**; a member opening a written tag from their own phone is not logged. A shelf's written tag opens put-away with that shelf chosen for an inventory manager.
>
> **Phase 3** _(2026-09-24)_: `/inventory/shelf-audit` compares the items tapped on a shelf with the items recorded there and saves the result (`inventory_nfc_audits`). Missing items are only listed — an audit never marks anything lost — and unexpected ones move onto the shelf only when ticked and confirmed, through the same put-away rule. `/inventory/admin/nfc/enroll` links tags to untagged items one after another. `/inventory/admin/not-seen` lists active items with no staff tap or custody event (assignment, return, checkout, check-in, issuance) in 30–365 days, with a CSV; it works with NFC switched off. With the NFC ID Cards integration connected, the member ID scanner on the inventory screens also accepts a tapped card.
>
> **Tag register** _(2026-10-24)_: `/inventory/admin/nfc/tags` lists every NFC tag the department has linked — on items, storage areas and equipment-check compartments — with what it names and, for item tags, when a staff tap last found it. The quartermaster marks tags lost or found (one or a selection), moves a tag onto another target of the same kind, unlinks one, and downloads the filtered register as a CSV. `inventory.manage` manages compartment tags here and through `/inventory/nfc-tags/{id}` too, alongside `inventory.check_manage`; a checklist builder still cannot change item or shelf tags. A checklist manager (`inventory.check_manage` alone) opens the register limited to compartment tags _(2026-10-24)_, and the server applies the same limit.
>
> **Phase 4** _(2026-09-25)_: storage areas can carry a shelf-audit schedule (due list on `/inventory/shelf-audit`, weekly overdue email). `/inventory/kiosk` is a self-service checkout kiosk, gated by its own `inventory.kiosk` grant (seeded to no position): members tap their ID card, then an item, to borrow or return it. Only categories with **Allow self-checkout** qualify, and a category's kiosk loan period sets the due date.

> **Receiving a delivery and stocking the catalog are both one-pass jobs now** _(2026-08-10)_. Two modals open from the items list (`/inventory`, and the same screen at `/inventory/admin/items`):
>
> | Modal             | What it does                                                                                                                                                                                                                                                                                                                                                    |
> | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | **Receive Stock** | One dated lot per line — item, lot number, expiration, quantity — with a single received date for the whole delivery. Posts to `POST /inventory/lots/bulk`, which **applies all lines or none**: a partly applied delivery is worse than a rejected one, because the officer cannot tell which lines landed and re-entering it would double-count whatever did. |
> | **Add Several**   | Paste a list of catalog items. Names already in the catalog are **skipped and reported, not rejected**, so a list can be re-pasted after it grows. Any validation failure writes nothing.                                                                                                                                                                       |
>
> The CSV import at `/inventory/import` was built and routed but unreachable from the items page; an **Import CSV** button now sits beside these two.
>
> **The Qty column reads from in-date lots** for any item that has them, labelled "in-date lots" so it is not mistaken for the pool figure beside it, and the CSV export carries the same number in a **Ready Lot Stock** column. `InventoryItem.quantity` is not maintained for lot-stocked consumables — receiving a lot does not touch it and an equipment-check swap decrements only the lot — so the grid used to report whatever the number happened to be when the item was created. An item whose lots have all expired reads as **zero**, not as its stale quantity.

> **Inventory Setup** (`/inventory/admin/setup`) _(documented 2026-08-18)_ is the
> guided first-run workflow. Adding an item usefully requires four things to
> exist first, in order — a room, a storage area inside it, a category (which
> decides what fields the item form shows), and only then the item — and
> nothing on the admin hub said so. A new quartermaster met the item form
> first, found three empty dropdowns, and left them empty; the resulting record
> cannot be found on a shelf, never appears in a low-stock alert, and has no
> inspection cycle. This page puts the four steps in dependency order on one
> screen and carries each answer into the next. Any step can be skipped — a
> department that already has rooms is not made to re-declare them — and each
> step links to its full admin page, which remains the place to do the work at
> volume.

> The admin dashboard provides summary statistics and quick-link navigation with grouped card sections. Individual sub-pages handle items, pool items, categories, maintenance, members, charges, return/equipment/write-off/reorder requests, equipment kits, and variant groups. The **Issuance Allowances** page (`/inventory/admin/allowances`) configures per-category issue limits by role and period (annual/career/one-time). The **Impact Planner** (`/inventory/admin/impact-planner`) scopes a prospective new issue: filter the roster to see who is impacted and the sizes needed, net demand against on-hand stock for the quantity to buy, estimate cost, then act on it (draft reorders, bulk-issue stock, request missing sizes, export PDF/CSV, save named plans). Member uniform/PPE sizing is captured via the **Size Preferences** modal — members edit their own (`/inventory/my/size-preferences`) and quartermasters edit any member's (`/inventory/members/{user_id}/size-preferences`). The Item Detail page (`/inventory/items/:id`) has a two-column layout with barcode sidebar and tabbed content (overview, history, maintenance, NFPA compliance). Members see their own equipment on `/inventory/my-equipment`.

---

## Medical Supplies _(documented 2026-08-18)_

| URL                            | Page                      | Permission                                       |
| ------------------------------ | ------------------------- | ------------------------------------------------ |
| `/medical-supplies`            | Medical Supplies          | `inventory.view_medical` **OR** `inventory.view` |
| `/medical-supplies/categories` | Medical Supply Categories | `inventory.view_medical` **OR** `inventory.view` |

> The EMS side of the department's stock, on its own pages so it can be run by
> its own officer. Gear and uniforms live under **Inventory** and never appear
> here. The list opens on what expires rather than on a full item count: dated
> stock is what goes wrong quietly, and an officer checking in wants to know
> what is about to lapse before they want an inventory figure.

> **An item is medical because of its category** — there is no item-type field.
> That is why `/medical-supplies/categories` exists as a page of its own and why
> it has no type picker: everything created there is medical by construction.

> **Both grants open these pages, and that is deliberate.** The route mirrors
> the API's OR check rather than gating on the narrow permission alone. A
> department that runs one supply line grants `inventory.view`; one that
> appointed an EMS supply officer grants only `inventory.view_medical`. Gating
> on the narrow permission by itself would bounce the first group off a page the
> API would have served them — a redirect to the dashboard with no explanation.
> The shared list lives in `MEDICAL_VIEW_PERMISSIONS` in the module's
> `routes.tsx` so the two routes cannot drift apart.

---

## Scheduling

| URL                     | Page                   | Permission    |
| ----------------------- | ---------------------- | ------------- |
| `/scheduling`           | Scheduling             | Authenticated |
| `/scheduling?tab=<tab>` | Scheduling (deep-link) | Authenticated |

Supports `?tab=` query parameter for deep-linking to specific tabs: `schedule`, `my-shifts`, `open-shifts`, `requests`, `shift-reports`. An unknown value opens **Schedule**. Shift notifications deep-link to the scheduling page with the relevant shift pre-selected.

The My Shifts tab has three sub-views, deep-linked with `?view=`: `upcoming` (default), `past`, and `hours` — the member's own hours and calls by month for a year.

| Tab             | Label         | Shown when                        |
| --------------- | ------------- | --------------------------------- |
| `schedule`      | Schedule      | Always                            |
| `my-shifts`     | My Shifts     | Always                            |
| `open-shifts`   | Open Shifts   | Always                            |
| `requests`      | Requests      | Always                            |
| `shift-reports` | Shift Reports | The department uses shift reports |

Templates, reports and settings are pages of **Scheduling Administration**
below, and equipment checks are on the **Fleet Board** (`/inventory/checklists`).

### Scheduling Administration (2026-09-05)

Everything an officer administers about the schedule sits under
`/scheduling/admin`, reached from the **Administration** section of the
navigation beside Training Administration and Inventory Administration (the
rows read **Scheduling Admin**, **Training Admin** and **Inventory Admin** until
2026-12-17). It was previously reached
only from a row of cards on the member-facing `/scheduling` page — so an
administrator opened the schedule to find the settings, and the Administration
section had no scheduling entry at all. That row is gone.

| URL                                                                  | Page                           | Permission          |
| -------------------------------------------------------------------- | ------------------------------ | ------------------- |
| `/scheduling/admin`                                                  | Scheduling Administration hub  | `scheduling.manage` |
| `/scheduling/admin/planning`                                         | Shift Planning — staffing gaps | `scheduling.manage` |
| `/scheduling/admin/planning/templates`                               | Shift Templates Management     | `scheduling.manage` |
| `/scheduling/admin/planning/patterns`                                | Shift Pattern Management       | `scheduling.manage` |
| `/scheduling/admin/closeout`                                         | Shift Close-Out — the queue    | `scheduling.manage` |
| `/scheduling/admin/history-import`                                   | Shift History Import           | `scheduling.manage` |
| `/scheduling/admin/history-import/:importId`                         | Shift History Import — review  | `scheduling.manage` |
| `/scheduling/admin/signup-reviews`                                   | Imported Sign-ups              | `scheduling.manage` |
| `/scheduling/admin/reports`                                          | Scheduling Reports             | `scheduling.report` |
| `/scheduling/admin/platoons`                                         | Platoon Management             | `scheduling.manage` |
| `/scheduling/admin/positions`                                        | Position Qualification Roster  | `scheduling.manage` |
| `/scheduling/admin/settings`                                         | `?tab=` → the section's route  | `scheduling.manage` |
| `/scheduling/admin/settings/general`                                 | Scheduling Settings — General  | `scheduling.manage` |
| `/scheduling/admin/settings/apparatus`                               | Settings — Apparatus           | `scheduling.manage` |
| `/scheduling/admin/settings/platoons`                                | Settings — Platoons            | `scheduling.manage` |
| `/scheduling/admin/settings/eligibility`                             | Settings — Eligibility         | `scheduling.manage` |
| `/scheduling/admin/settings/notifications`                           | Settings — Notifications       | `scheduling.manage` |
| `/scheduling/admin/settings/shift-reports`                           | Settings — Shift Reports       | `scheduling.manage` |
| `/scheduling/admin/settings/outside-apparatus`                       | Settings — Outside Apparatus   | `scheduling.manage` |
| `/scheduling/checkin`                                                | Shift Check-In                 | Authenticated       |
| `/scheduling/shift-reports/:shiftId/evaluations/:memberId/:scopeKey` | Shift Evaluation               | Authenticated       |
| `/scheduling/outside-shifts/:entryId/evaluations/:scopeKey`          | Outside Shift Evaluation       | Authenticated       |
| `/shift-evaluation/:token`                                           | Preceptor Shift Evaluation     | None (token-based)  |

> **The old URLs are gone, with no redirect.** `/scheduling/templates`,
> `/scheduling/patterns`, `/scheduling/reports`, `/scheduling/platoons`,
> `/scheduling/qualifications` and `/scheduling/settings` no longer resolve.

Navigation matches Training and Inventory Administration _(2026-10-25)_:
seven **area tabs** — Overview, Planning, On the Shift, Close-Out & History,
People & Eligibility, Reports, Settings — above a strip of the chosen area's
pages and a line naming the open page, with a red **Create Shift** in the
header (it opens the Create Shift dialog on `/scheduling` via
`?create=shift`). The tool-card grid that sat under the setup guide is gone;
the areas replace it. Each page keeps its own route: the routes listed in
`SCHEDULING_ADMIN_SHELL_PATHS` (`pages/scheduling/admin/schedulingAdminAreas.ts`)
wrap their element in `SchedulingAdminLayout`, inside their `ProtectedRoute`,
and draw no title, back arrow or trail of their own. The history-import review
screen is the exception: it is reached from the list and keeps its own trail.
On the Shift's two pages open Inventory's own screens, and the strip marks them
so.

> **One grant runs the whole area** _(2026-09-05)_: `scheduling.manage`, on the
> hub's route, on every page behind it, and on the nav rows that offer it. The
> hub and the position roster briefly accepted `training.view_all` /
> `training.manage`, on the grounds that the roster reads as a training-compliance
> view — but nothing in the app has ever linked a training officer to it, so the
> wider gate bought a page reachable only by typing its URL while forcing every
> gate above it to widen to match. A hub gate wider than every card behind it
> only opens an empty page.

#### Shift Planning (`/scheduling/admin/planning`) _(2026-09-05)_

Planning a stretch of calendar was three unconnected places: the templates that
say what a shift is, the patterns that repeat it, and — for the gaps the
generation leaves — the shift board, one day at a time. One screen now, with
three routed sections in the order the work happens.

| Section       | Route                                  | What it is                                                          |
| ------------- | -------------------------------------- | ------------------------------------------------------------------- |
| Staffing gaps | `/scheduling/admin/planning`           | Every short shift over a date range, with the assignment on the row |
| Templates     | `/scheduling/admin/planning/templates` | The shapes a shift comes in                                         |
| Patterns      | `/scheduling/admin/planning/patterns`  | Repeating rotations, and generating calendar from them              |

> **What counts as short is the board's rule, not a second one.**
> `modules/scheduling/utils/staffingGaps.ts` reads `shiftCapacity`,
> `shiftStatusInfo` and `buildSeats` from `shiftBoard.ts`, so this screen cannot
> answer differently about a shift than the calendar does. A shift naming
> neither positions nor a `min_staffing` has never said how big its crew is and
> is not listed — "crew size not set" is the absence of a staffing level, not
> one of them. The hub's **Short-staffed** metric does count such a shift while
> nobody is on it, because the server's `filter_shifts_with_open_positions`
> falls back to a minimum of one; the two numbers can differ only for a
> department that has stated no crew size anywhere, and each is right about the
> question it answers.

> **One thing is judged differently, on purpose:** openness. `shiftStatusInfo`
> zeroes a shift's open seats once the _member_ signup window closes, which is
> right for a board offering a claim button. An officer can still seat somebody
> after that, so inheriting the member's answer would hide the shifts most
> urgently in need of one — the ones starting today.

> **The planning settings are shown here and edited in Scheduling settings.**
> General and Apparatus are written by one footer Save that PUTs the whole
> `ShiftSettings` object, so a second screen writing them means whichever saved
> last silently reverts the other. Same trap that moved checklist timing to a
> single home in Inventory.

#### Shift Close-Out (`/scheduling/admin/closeout`) _(2026-09-05)_

A shift nobody closed out leaves no trace on the board, which draws the future.
The only sign of one was the hub's **To close out** number, which says how many
there are and not which — so finding them meant paging back through the calendar
a day at a time. This is the list behind that number, oldest first, with the
close-out opened on the row and the settings that govern it shown beneath.

> **When a shift ended is one answer, shared.**
> `modules/scheduling/utils/closeoutQueue.ts` reads `shiftEndInstant` from
> `shiftBoard.ts` — `end_time`, else `start_time` plus the department's
> open-ended cushion — which is also what the roster lock stands on and how the
> server derives the hub's metric. A shift with no recorded end is not
> malformed: a crew goes out and comes back when the job is done. Reading it as
> ended the instant it began is what put a crew still working at the top of the
> backlog, where nothing could clear it until somebody finalized a shift they
> were still on.

> **There is one close-out implementation, and it is not this page.** A
> department recording a call count gets `ShiftCloseoutWizard`, opened in place
> on the row. Every other department's close-out is the finalize checklist inside
> `ShiftDetailPanel`, which reads that shift's attendance, equipment checks and
> manual hours — so the row opens the shift instead of re-rendering a flow that
> decides what goes on a member's record.

> **The open-ended cushion is Inventory's setting, and the row says so.** It is
> derived from `checkin_closes_hours_after` under Checklist Timing, floored at
> twelve hours and capped at seventy-two, so the roster lock and check-in cannot
> make two statements about one shift. Scheduling settings expose no control for
> it, so that row links to `/inventory/admin/checklists/settings` — and only for
> a viewer holding one of its grants with the Inventory module on. Everyone else
> sees the value as plain text, because a link the app itself offers onto Access
> Denied is worse than no link.

> **A failed checklist lookup is not "no checks outstanding".** The endpoint
> wants `inventory.check_view` or `inventory.check_submit`, neither implied by
> `scheduling.manage`, so it refuses an ordinary scheduling officer. Reading
> that refusal as an empty list opens the wizard with its override control
> hidden, and the server then declines every finalize with nothing on screen to
> explain it. The row says what happened and offers the retry instead.

> **The page is department-wide; a shift officer's own route is unchanged.**
> `ShiftDetailPanel` grants the named officer authority over their shift's crew,
> attendance, calls and close-out without a department-wide grant, mirroring the
> backend, and that path does not come through here. This page is the
> officer-of-the-department view, so it stands on `scheduling.manage` like every
> other page in Scheduling Administration.

> **`scheduling.manage` is in `ADMIN_NAVIGATION_PERMISSIONS`.** Without it a
> scheduling officer holding nothing else administrative never sees the
> Administration section open, so the row inside it is never built — a child gate
> cannot admit anyone its parent has already turned away.

> **`/scheduling/admin/settings?tab=…` still resolves.** The sections are routes,
> so the bare path names none; `SchedulingSettingsRedirect` forwards it to the
> section its parameter names, and an unknown or absent one to General.

> **`/scheduling/checkin` accepts `?shift=<id>` or `?apparatus=<id>`**
> _(2026-08-18)_. Prefer the **apparatus** form for anything physically mounted:
> it resolves at scan/tap time rather than naming a shift, so one sticker on the
> truck serves every shift. A shift-keyed URL is dead the moment that shift
> ends. **`get_active_shift_for_apparatus` is not a "currently running"
> lookup**: it takes the _earliest-starting_ non-finalized shift dated today,
> else one whose `end_time` is within the last two hours, else the next
> upcoming — with no start/end window check and no `status == cancelled`
> exclusion. Two shifts on one apparatus in a day, or a stale un-finalized row,
> therefore resolve to the wrong shift; `ShiftCheckInPage` names the unit, date
> and hours before the member confirms. `buildShiftCheckInUrl`
> takes `{ apparatusId }` or `{ shiftId }` so the choice is explicit at the call
> site; `shift` is read first when both are present.

#### Position Qualification Roster (`/scheduling/admin/positions`) _(documented 2026-08-18)_

Answers "who is cleared to drive?" in one screen rather than one apparatus
operator tab at a time. Shift-position eligibility is OR'd from three
independent sources — rank, completed training, and the organization's
open-position list — so a member can hold a position for a reason their
profile does not show; the roster names the source next to each member. A
second tab lists **driver exceptions**: members whose rank alone clears them
to sign up as a driver with no EVOC certification behind it.

> **It requires `scheduling.manage`** _(2026-09-05)_. It accepted the training
> grants until the administration hub was locked down: the screen reads as a
> training-compliance view, but it is administered from Scheduling and nothing
> has ever linked a training officer to it.

> **Tab clicks now write `?tab=`** _(2026-08-09)_. Until this was fixed, clicking
> any tab on `/scheduling` selected it and immediately snapped back to
> **Schedule**, so Equipment Checks and every other tab could only be reached by
> deep link. Selecting **Schedule** removes the param, so the default URL stays
> clean.

### Scheduling Settings Sections _(rebuilt 2026-08-09)_

> **Address changed since this section was written** _(2026-09-05)_. These
> sections now live at `/scheduling/admin/settings/<section>` — each one a
> route in its own right rather than a `?tab=` on a single page — and the
> original `/scheduling/settings` no longer resolves. The layout described
> below is still current; only where it is reached has moved. See
> **Scheduling Administration** above.

> **No longer drawn in `SettingsLayout`** _(2026-10-25)_. Inside the
> Scheduling Administration header the shell's section row, title and narrower
> column repeated what the header's Settings strip already shows, so
> `SchedulingSettingsPage` now renders only the body card. The header is the
> section nav: General, Apparatus Defaults, Platoon Rosters (only while
> platoon scheduling is on, via `requiresPlatoons` on its card), Outside
> Apparatus and Notifications under Settings; Eligibility under People &
> Eligibility; Shift Reports under Reports. The panel no longer opens on its
> own `SettingsPanelHead`; the page's `sr-only` `<h2>` names the section. The
> history below is kept as written.

`/scheduling/settings` used the **shared settings layout**
(`components/settings/SettingsLayout.tsx`) — the same shell as Organization
Settings and Event Settings: a section sidebar with descriptions on desktop, a
scrollable tab strip on phones, and the section body in a surface card under a
single header. It replaced the pill/segmented tab bar and the two stacked titles
("Scheduling Settings" from the page, then "Shift Settings" from the panel) it
had before.

Sections are defined in
`modules/scheduling/components/schedulingSettingsSections.ts`:

| Section             | Route                                          | Description                             | Saved by footer |
| ------------------- | ---------------------------------------------- | --------------------------------------- | --------------- |
| `general`           | `/scheduling/admin/settings/general`           | Shift defaults, overtime, and close-out | Yes             |
| `apparatus`         | `/scheduling/admin/settings/apparatus`         | Apparatus and resource type defaults    | Yes             |
| `platoons`          | `/scheduling/admin/settings/platoons`          | Platoon rosters and assignments         | No              |
| `eligibility`       | `/scheduling/admin/settings/eligibility`       | Who may sign up for a shift             | No              |
| `notifications`     | `/scheduling/admin/settings/notifications`     | Shift reminders and alerts              | No              |
| `shift-reports`     | `/scheduling/admin/settings/shift-reports`     | End-of-shift reporting options          | No              |
| `outside-apparatus` | `/scheduling/admin/settings/outside-apparatus` | Other departments members ride with     | No              |

> **The Save/Reset footer appears only on the two sections it actually
> writes** (`LOCALLY_SAVED_SECTIONS`). It used to be shown on all seven while
> saving three, so Notifications and Shift Reports offered a Save button that
> flashed "Settings saved" without touching their values. Every other section
> owns its own save control.

> **Each section is its own route** _(2026-09-05)_, so a section can be linked
> to, bookmarked, refreshed into and reached with the back button — selecting one
> navigates. It was a `?tab=` that only client state read. A deep link to
> **Platoons** while the department has that feature switched off falls back to
> General by derivation rather than by redirecting, so the link still lands once
> the feature flag loads.

> **The Equipment section is gone** _(2026-09-05)_. Nothing on it was ever
> edited there — checklists are Inventory's, and so are the settings that govern
> them — so what was left was two links behind a settings tab, which is not where
> anyone looks for a link. They are cards on the administration hub now, each
> gated on the Inventory grant its destination requires.

> **Eligibility here is not the same screen as rank eligibility.**
> **Scheduling Administration → Eligibility Rules** governs which _membership types_ may
> self-sign-up for a shift; per-rank shift-**position** eligibility is set on
> **Members Administration → Settings → Operational Ranks** _(moved from
> Settings → Ranks, 2026-09-08)_.

> The **Shift Reports** section links to the Training Module Configuration for defaults (call types, skills, tasks) and provides an inline UI for managing per-apparatus-type skill and task mappings. Changes to form section toggles control which sections officers see when filing shift completion reports. It is a section navigator of its own eight sections, not a page of three cards.

#### Shift Close-Out — two different screens _(2026-08-19)_

Close-out is reached the same way in both cases — **Close out shift** on the
shift detail panel, visible to `scheduling.manage` or the shift's own officer,
on a past shift that is neither finalized nor cancelled. What opens depends on
one organization setting, **Scheduling → Settings → General → Shift close-out
rules → Record a call count at close-out**
(`scheduling.call_tracking.mode`):

| Mode                 | What opens                                      | Notes                                                                     |
| -------------------- | ----------------------------------------------- | ------------------------------------------------------------------------- |
| `detailed` (default) | The single finalize checklist, unchanged        | Calls are logged per incident as `ShiftCall` rows                         |
| `count_only`         | The three-step **close-out wizard**             | The officer reports a number; no incident detail is collected or accepted |
| `off`                | The single finalize checklist, no call question |                                                                           |

The wizard's three steps each save as they advance, so an interrupted close-out
resumes rather than restarting:

| Step | Question                              | Writes                                                                                                          |
| ---- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1    | When was each member actually on?     | `PATCH /scheduling/shifts/{id}/closeout/attendance` → `ShiftAttendance` times; `shifts.closeout_step = 1`       |
| 2    | How many calls did the apparatus run? | `PATCH /scheduling/shifts/{id}/closeout/calls` → `org_calls` + `org_call_responses`; `shifts.closeout_step = 2` |
| 3    | Confirm each member's credit          | `POST /scheduling/shifts/{id}/finalize` → `ShiftAttendance.call_count`, `shifts.call_count`                     |

> **The wizard replaces the checklist, so it carries everything the checklist
> could do** — the end-of-shift-check override (still gated on a logged reason,
> still audited as `shift_finalized_check_override`) and pass-down notes. Without
> them a count-only department that enforces equipment checks could never close a
> shift at all.

> **The total on step 2 is derived from the per-type rows and is read-only.**
> There is exactly one source for the number. A design with both a total field
> and a breakdown needs a reconciliation rule per direction, and the downward one
> was missing — revising a count down left the old total on screen, and that is
> what got saved.

> **Reopening a finalized shift restarts the wizard at step 1.**
> `shifts.closeout_step` is cleared on finalize, and a finalized shift reports
> step 0 regardless.

### Equipment Check Pages (2026-03-19)

| URL                                                 | Page                             | Permission                                                                   |
| --------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------- |
| `/inventory/admin/checklists/templates/new`         | Equipment Check Template Builder | `inventory.check_manage`                                                     |
| `/inventory/admin/checklists/templates/:templateId` | Edit Equipment Check Template    | `inventory.check_manage`                                                     |
| `/inventory/admin/checklists/reports`               | Equipment Check Reports          | `inventory.check_view`                                                       |
| `/inventory/checklists/my`                          | My Equipment Checklists          | Authenticated                                                                |
| `/inventory/admin/checklists`                       | Equipment Checklists admin       | `inventory.check_manage`                                                     |
| `/inventory/admin/checklists/supply`                | Expiring on Apparatus            | any of `inventory.check_view`, `inventory.manage`                            |
| `/inventory/admin/checklists/catalog-links`         | Catalog Links                    | `inventory.check_manage`                                                     |
| `/inventory/admin/checklists/settings`              | Checklist Settings               | any of `settings.manage`, `organization.update_settings`                     |
| `/inventory/checklists/apparatus-inventory`         | Apparatus Inventory              | any of `inventory.check_submit`, `inventory.check_view`, `inventory.view`    |
| `/inventory/checklists`                             | Fleet Board                      | `inventory.check_view`                                                       |
| `/inventory/checklists/log`                         | Check Log                        | any of `inventory.check_submit`, `inventory.check_view`, `scheduling.manage` |
| `/inventory/checklists/apparatus/:apparatusId`      | Apparatus Detail                 | `inventory.check_view`                                                       |

> The **Template Builder** provides a drag-and-drop interface for creating structured checklists with nested compartments and multiple check types (pass/fail, quantity, level, date/lot, reading). Its quick-add bar searches the inventory catalog as you type, so **adding a position and linking it to a catalog item are one act** _(2026-08-10)_ — and the toolbar carries a linked/unlinked count, because everything the supply screens can do hangs off `inventory_item_id`. For checklists that already exist there is a reviewed bulk pass that proposes a catalog item for every unlinked position; **only exact name matches are pre-selected**, since "Oxygen Mask" scores high against both the adult and the pediatric mask. The **Reports** page has three tabs: Compliance Dashboard, Failure/Deficiency Log, and Item Trend History with CSV and PDF export.

#### Fleet Board (`/inventory/checklists`) _(documented 2026-08-18)_

The front door for equipment checks, organised around the apparatus rather than
the checklist assignment — "is E-1 good?" is the question an officer arrives
with, and the older checklist grid could not answer it because one truck's state
was spread across several cards, a separate inventory page, and an admin-only
report. A member's own due checks stay on the page as a strip at the top, ranked
so an overdue check cannot read as one due next Tuesday.

#### Apparatus Detail (`/inventory/checklists/apparatus/:apparatusId`) _(documented 2026-08-18)_

One rig, four tabs, each of which used to be a different page: today's checks,
what it carries (Apparatus Inventory), what is wrong or expiring with it
(Supply, plus a failure log only admins could reach), and whether it has been
getting checked at all. Nothing new is added here — the existing surfaces are
gathered behind the apparatus they were always about.

#### Check Log (`/inventory/checklists/log`) _(documented 2026-08-18)_

Expected-versus-actual check history, in two views over one dataset: a **grid**
of apparatus against duty days, read by colour, for "is the pattern okay?"; and
a chronological **log** for "what happened on that one?". Rows for checks that
_did not happen_ are the reason the page exists — the stored checks alone can
only ever report 100% completion, so the server reconstructs the expected side
and a missed check arrives as an entry with no check id. The same component runs
scoped to a single apparatus as the Check log tab of Apparatus Detail.

> **Crew-level, unlike the rest of the fleet pages.** `inventory.check_submit`
> opens the Check Log because the server narrows a member without
> `inventory.check_view` to their own checks rather than returning 403 — the
> route matches what the API will actually serve.

#### Expiring on Apparatus (`/inventory/admin/checklists/supply`) _(documented 2026-08-10)_

The supply officer's worklist. Reached from the **Inventory Admin Hub**, the
**Fleet Board** and **Apparatus Detail**. Lists checklist positions that are
expiring, expired, short of target, or reported used, each with the ready
replacement stock behind it.

> **Narrowed 2026-09-06, for the reason the note above gives.** The route also
> admitted `scheduling.manage`, which `GET /equipment-check/supply/expiring-items`
> does not: a shift officer holding only it passed the guard and met a 403 on
> load, reaching a page that rendered nothing but its failure state. Narrowed
> rather than widening the endpoint, because the worklist is fleet-wide item
> stock and expiry — inventory data, and a purely scheduling grant is not
> authority to read it. The hub card and the two inbound links carried the same
> over-wide reading and were corrected with it, so none of them now offers the
> page to somebody it will refuse.

| Control    | Options                                       |
| ---------- | --------------------------------------------- |
| Look-ahead | 30 / 60 / 90 days                             |
| Filter     | All · Needs restock · Used or short · Expired |
| Sort       | Soonest expiry · By apparatus                 |

Summary pills count rows needing attention, rows with ready stock, and rows that
need ordering. **Expired shelf stock is struck through and cannot be swapped** —
offering it would put expired supplies in service and fail the item on the next
check.

#### Catalog Links (`/inventory/admin/checklists/catalog-links`) _(added 2026-10-12)_

Every checklist line not yet connected to inventory or Medical Supplies, across
every template (drafts labelled), grouped by name. Reached from **Equipment
Checklists** admin. Exact matches are pre-selected; the bottom bar links every
position under each chosen name in one step. Names with no plausible catalog
match are collapsed at the end.

| Control            | Options                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Per-name selector  | Don't link · each suggested catalog item · Search the catalog                                             |
| "_n_ positions"    | Expands to the templates and compartments carrying the name                                               |
| No catalog match   | Expands the names nothing in the catalog resembles                                                        |
| Link _n_ positions | Applies every chosen name; reloads the report afterwards                                                  |
| Left as they were  | Lines linked in the builder meanwhile, with both items and a link to each template; stays until dismissed |

#### Apparatus Inventory (`/inventory/checklists/apparatus-inventory`) _(added 2026-08-10)_

The standing view of one truck, outside any check. Reached from **My Equipment
Checklists → Apparatus Inventory**. Pick an apparatus and see its tracked
positions compartment by compartment: what is aboard, the lots and dates on each
position, and the ready stock behind it.

**Reporting usage is deliberately crew-level.** An equipment check is a
scheduled, signed pass over a whole apparatus that produces a report; a crew
that used the last of something at 03:00 needs somewhere to put that fact
_now_, not at the next morning's check. So reporting an item used accepts
`inventory.check_submit` — the default member position — as well as the manage
permissions. **Corrections of record are not** _(2026-08-11)_: withdrawing a
restock report, swapping a lot onto the apparatus, and rewriting a deployed
lot's number or expiration date require `inventory.check_manage` or
`inventory.manage`.

| Action on a position | What it means                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **−**                | Consumption. The count drops and a restock report goes up with it, drawing soonest-expiring-first                                 |
| **+**                | A hand restock                                                                                                                    |
| **Swap**             | Draws N units off a shelf lot onto the truck; defaults to the shortfall                                                           |
| **Flag**             | Damaged, contaminated or missing — on a counted position, where **−** already records use                                         |
| **Lots**             | A position carrying lots opens them rather than offering a stepper: two units with two dates cannot be moved by one plus or minus |

> **Headers and free-text lines do not appear here.** They are checklist
> scaffolding, not things anyone stocks.

---

## Elections

| URL                        | Page                        | Permission         |
| -------------------------- | --------------------------- | ------------------ |
| `/elections`               | Elections List              | Authenticated      |
| `/elections/:id/*`         | Election Detail             | Authenticated      |
| `/elections/settings`      | Election Settings           | `elections.manage` |
| `/elections/attendance`    | Election Meeting Attendance | `elections.manage` |
| `/elections/past-meetings` | Confirm Past Meetings       | `meetings.manage`  |

> **Voiding a paper-ballot batch** used to ask for its reason with
> `window.prompt`, which a browser may suppress — and which silently dropped any
> reason shorter than three characters. It now uses an in-app dialog that shows
> the validation message _(2026-08-09)_.

---

## Minutes

| URL                                   | Page                                     | Permission        |
| ------------------------------------- | ---------------------------------------- | ----------------- |
| `/minutes`                            | Minutes List                             | Authenticated     |
| `/minutes/attendance`                 | Meeting Attendance Dashboard             | `meetings.manage` |
| `/minutes/attendance/waiver-settings` | Meeting Waiver Request Settings          | `meetings.manage` |
| `/minutes/attendance/waiver-report`   | Meeting Waiver Request Report            | `meetings.manage` |
| `/minutes/outlines`                   | Meeting Outlines                         | `minutes.manage`  |
| `/minutes/settings`                   | Minutes Settings                         | `minutes.manage`  |
| `/minutes/:minutesId`                 | Minutes Detail                           | Authenticated     |
| `/meetings/waiver-requests`           | Meeting Waiver Requests (approver queue) | Authenticated     |
| `/meetings/waiver-requests/:id`       | Meeting Waiver Decision                  | Authenticated     |

> **`/meetings/waiver-requests` and `/meetings/waiver-requests/:id` are the
> business-meeting waiver request screens** _(2026-11-13)_. They are the session
> waiver screens above, bound to the meeting workflow. A member asks to be
> excused from a business meeting on its event page, and answers an officer's
> question or confirms a moved meeting on that same card. Neither route names a
> permission: who decides is the positions chosen in the meeting waiver settings,
> the Chief and President, then the Secretary and, failing both, the members who
> manage meetings, and the API scopes the queue and answers 404 for a request the
> viewer may not see. The paths are the backend's `decider_path`, which the
> deciders' emails link to. The settings need
> `meetings.manage`, the permission the API saves the policy under.
> _(2026-12-26)_ They are the **Meeting waivers** page of Events Administration →
> Settings → Attendance. `/minutes/attendance/waiver-settings` forwards there, or
> draws the screen itself for an officer without `events.manage`.

---

## Medical Screening (2026-03-13)

| URL                                | Page                       | Permission                      |
| ---------------------------------- | -------------------------- | ------------------------------- |
| `/medical-screening`               | Medical Screening          | `medical_screening.view`        |
| `/medical-screening/first-annuals` | First Annual Approvals     | `medical_screening.approve_gap` |
| `/medical-screening/info`          | Physicals information page | Authenticated                   |
| `/physicals/:token`                | Physicals page (applicant) | None (token-based)              |

> Compliance dashboard for tracking member and prospect medical screenings (physicals, drug tests, fitness assessments, psychological evaluations). Includes screening requirements configuration, individual records management, compliance status per member, and expiring screenings alerts. Availability is controlled per organization via the `enabled_modules` setting in Organization/Admin Settings.

> `/medical-screening/first-annuals` _(2026-12-22)_ lists new members whose first annual would fall more than 13 months after their entry screening, for the Chief to allow or not. It shows names and dates only.

> `/medical-screening/info` _(2026-12-02)_ is the physicals information page every member reads: the office where screenings take place, how to schedule, what to bring, the department's FAQ, and the forms in the **Medical Screening** documents folder. Officers edit it from the **Info Page** tab (`/medical-screening?tab=info`, `medical_screening.manage`). It is gated on the module only. The "screening scheduled" email links to it.

> `/physicals/:token` _(2026-12-05)_ is the same page for an applicant, who cannot sign in. The screening-scheduled email sent to a prospective member links here with a signed token that names the department and the applicant and lasts 90 days. The page shows the same content and serves the forms by the same token. It stops working when the applicant leaves the pipeline or the department switches Medical Screening off, and it lists forms only while the documents folder is open to every member.

---

## History _(2026-11-03)_

| URL                                    | Page                                      | Permission                            |
| -------------------------------------- | ----------------------------------------- | ------------------------------------- |
| `/history`                             | History home                              | Authenticated                         |
| `/history/people`                      | Member records                            | Authenticated                         |
| `/history/people/new`                  | Add a past member                         | `history.manage`                      |
| `/history/people/:personId`            | Past member                               | Authenticated                         |
| `/history/people/:personId/edit`       | Edit a past member                        | `history.manage`                      |
| `/history/people/:personId/merge`      | Merge two records                         | `history.manage`                      |
| `/history/import`                      | Import a roster                           | `history.manage`                      |
| `/history/media`                       | Photos and media                          | Authenticated                         |
| `/history/media/upload`                | Upload photos and media                   | `history.manage`                      |
| `/history/media/:mediaId`              | Photo or media item                       | Authenticated                         |
| `/history/media/:mediaId/edit`         | Edit a photo or media item                | `history.manage`                      |
| `/history/documents`                   | Documents                                 | Authenticated                         |
| `/history/documents/upload`            | Upload documents                          | `history.manage`                      |
| `/history/documents/:documentId`       | Document                                  | Authenticated                         |
| `/history/documents/:documentId/edit`  | Edit a document                           | `history.manage`                      |
| `/history/timeline`                    | Timeline                                  | Authenticated                         |
| `/history/events`                      | Historical events                         | Authenticated                         |
| `/history/events/new`                  | Add an event                              | `history.manage`                      |
| `/history/events/:eventId`             | Event                                     | Authenticated                         |
| `/history/events/:eventId/edit`        | Edit an event                             | `history.manage`                      |
| `/history/articles`                    | Articles                                  | Authenticated                         |
| `/history/articles/new`                | Write an article                          | `history.manage`                      |
| `/history/articles/:articleId`         | Article                                   | Authenticated                         |
| `/history/articles/:articleId/edit`    | Edit an article                           | `history.manage`                      |
| `/history/apparatus`                   | Historical apparatus                      | Authenticated                         |
| `/history/apparatus/new`               | Add an apparatus                          | `history.manage`                      |
| `/history/apparatus/:apparatusId`      | Historical apparatus record               | Authenticated                         |
| `/history/apparatus/:apparatusId/edit` | Edit an apparatus                         | `history.manage`                      |
| `/history/stations`                    | Stations                                  | Authenticated                         |
| `/history/stations/new`                | Add a station                             | `history.manage`                      |
| `/history/stations/:stationId`         | Station                                   | Authenticated                         |
| `/history/stations/:stationId/edit`    | Edit a station                            | `history.manage`                      |
| `/history/albums`                      | Albums                                    | Authenticated                         |
| `/history/albums/:albumId`             | Album                                     | Authenticated                         |
| `/history/import/:importId`            | Review a roster import                    | `history.manage`                      |
| `/history/honor-roll`                  | Honor Roll                                | Authenticated                         |
| `/history/clearance/:requestId`        | Clearance review                          | Authenticated                         |
| `/history/settings`                    | Titles, clearance list and public website | `history.manage` or `settings.manage` |

> The department archive, off by default and turned on under Settings → Modules. Any signed-in member reads what is published to members; the server decides what each caller receives, so a member's response never carries a past member's birth date, addresses, verification sources or research notes, and each memorial detail (date of death, circumstances, resting place) only where its own visibility allows. `history.view` reads drafts and research without editing, `history.manage` creates and edits, and `history.publish` publishes. Publishing to the public needs the department's clearance list — each step a position, any one holder of which clears it — to have cleared the record's latest substantial revision; with no list, a publisher publishes directly. The review page opens for the archive's keepers, the member who submitted the record and holders of a step's position. Public records are stored now and appear on the department's website once the public feed ships. A roster CSV is imported through a reviewed draft: each row is matched to an existing record (which only gains the fields it is missing), mapped to a member account, created as a new draft record, or skipped, and no login account is ever created. Merging two records of one person keeps one, moves the other's service, family links and change history to it, and forwards the removed record's address. Photos, audio and video keep their original exactly as uploaded, downloadable by `history.manage` only; everyone else sees a photo as a re-encoded copy with its location and camera data stripped, and audio and video as a copy with their recording-device tags and data tracks removed. TIFF is not accepted. Documents (PDFs and scans) live in the protected History folder in Documents with their catalogue in History; everyone but `history.manage` opens a copy rebuilt without its metadata, scripts or attachments, in the browser's own viewer in a new tab, and search covers each PDF's own text and transcription. A tagged person's photo-use answer is shown to the archive's keepers as a warning, never a block. Events (a start date, an optional end, and links to people with their roles, apparatus, photos and documents) and historical apparatus (with their unit numbers over time; one can start from an Apparatus-module truck, copying only its descriptive details once) are published the same way. The timeline shows events plus milestones read from the published records — apparatus in and out of service, line-of-duty deaths where the death date's own visibility allows, and the starts of titles the Historian has switched on and dated — and "Today in history" lists day-precise entries on today's date in earlier years, on the History home and the Dashboard.

---

## Short Links _(2026-12-04)_

The department's own link shortener. Off until the **Short Links** module is
switched on under Settings → Modules.

| URL              | Page        | Permission                     |
| ---------------- | ----------- | ------------------------------ |
| `/links`         | Short links | `links.view` or `links.manage` |
| `/links/:linkId` | Link clicks | `links.view` or `links.manage` |

> Creating, editing and deleting a link need `links.manage`; the screens hide
> those controls from a member holding only `links.view`, and the API refuses
> them. The short address itself, `/go/<code>`, is **not** an app page: the
> frontend's web server passes it to the backend, which redirects the visitor
> and counts the click without a sign-in. An unknown code, a link switched off,
> an expired one and a department with the module off all get the same
> "Link not available" page.

---

## Compliance Requirements Configuration (2026-03-13)

| URL                           | Page                           | Permission                                |
| ----------------------------- | ------------------------------ | ----------------------------------------- |
| `/training/compliance-config` | Compliance Requirements Config | `compliance.manage`                       |
| `/training/member-visibility` | Training Visibility            | `training.configure` or `training.manage` |

> **This was listed as `/compliance/config`, which is the API path, not a page**
> _(corrected 2026-08-16)_. `GET`/`PUT /compliance/config` is what the screen
> calls; the screen itself is `/training/compliance-config`. Found by
> `scripts/check_route_permissions.py`.

> Configure organization-wide compliance thresholds (percentage or all-required), create compliance profiles targeting specific membership types and roles, schedule automated compliance reports (monthly, quarterly, yearly) with email delivery, and generate on-demand reports. Linked from the compliance officer dashboard.

---

## Action Items

| URL             | Page         | Permission    |
| --------------- | ------------ | ------------- |
| `/action-items` | Action Items | Authenticated |

> Unified cross-module action items view. _(2026-12-17, #5425)_ The route is gated on the **Meeting Minutes** module (`requiredModule="minutes"`): with it off the page shows "Meeting Minutes is not enabled", and Quick Add's **Add an action item** is hidden, matching the Governance menu, which already hid the link.

---

## Organizational Chart (Governance)

| URL                     | Page                 | Permission                                    |
| ----------------------- | -------------------- | --------------------------------------------- |
| `/governance/org-chart` | Organizational Chart | Any signed-in member (read)                   |
|                         |                      | `orgchart.manage` or `settings.manage` (edit) |

> The department's real chain of command: who holds each position, what area they are in charge of, and who they report to. Deliberately hand-curated rather than generated from positions or permissions — those describe what someone may do in this application, and the two hierarchies genuinely disagree (the IT Manager holds the wildcard grant and sits at the top of the permission tree while reporting to the Chief in real life). A position's title is free text and needs no matching Position or role in the software, its holder can be somebody with no account here at all (a board member, a chaplain, an auxiliary officer), and its reporting line is whatever leadership picks — the only structural rule is that a position cannot be listed under one of its own subordinates. Reading is open to every member, because the screen exists so a member can find the right person without asking around. Editing is a separate grant so a secretary or adjutant can maintain the chart without full settings access. A position can be hidden while a reorganisation is built out, which hides everyone reporting to it too. Published contact details belong to the position (`training@department.org`), never copied from the holder's member record — those stay governed by the organization's contact-visibility setting. Not gated on a module flag.

---

## Legal Documents (Governance)

| URL                 | Page            | Permission                                            |
| ------------------- | --------------- | ----------------------------------------------------- |
| `/governance/legal` | Legal Documents | `legal.propose`, `legal.publish` or `settings.manage` |

> Where the secretary and department leaders read the wording currently published on `/privacy` and `/terms` and propose alternatives that fit local bylaws, SOPs, and law. Proposing and publishing are separate grants: a proposal is a draft that changes nothing until somebody with `legal.publish` (Chief, President, IT Manager by default) publishes it. Publishing archives the previous version rather than deleting it, so the department can answer what a member was shown on a given date. Regular members hold neither grant and never see the screen. Not gated on a module flag — every deployment publishes the two public pages.

---

## Forms

| URL      | Page             | Permission     |
| -------- | ---------------- | -------------- |
| `/forms` | Forms Management | `forms.manage` |

---

## Notifications

| URL              | Page                      | Permission    |
| ---------------- | ------------------------- | ------------- |
| `/notifications` | Notification Rules & Logs | Authenticated |

> **Deep-linkable tabs** _(fixed 2026-08-10)_: `?tab=inbox`, `?tab=rules`,
> `?tab=templates`, `?tab=log`. Previously only one of the four was
> addressable — the rest fell through to the rules tab, and switching tabs
> deleted the parameter rather than updating it, so the Send Log (the one screen
> anyone has cause to send a colleague a link to) could not be linked at all. All
> four now round-trip, still gated on the permission that shows them.

> **My Notifications** is the personal inbox, with **Show read** and **Mark all as read** when there are unread items. **Send Log** shows delivery history with **All**, **Email**, and **In-App** channel filters, status indicators, and a mark-all-read action. Permissions determine whether **Notification Rules** (list and manage rules; shows total rules, active rules, and sends this month) and **Email Templates** (link to template management) also appear.

> Dashboard notification cards include **clear/dismiss buttons**. Administrators can create **persistent department messages** that only admins can clear.

---

## Reports

| URL                                          | Page                        | Permission                                                            |
| -------------------------------------------- | --------------------------- | --------------------------------------------------------------------- |
| `/reports`                                   | Reports                     | `reports.view`                                                        |
| `/reports/saved`                             | Saved Reports               | `reports.view`                                                        |
| `/reports/evaluations`                       | Templates & periods (setup) | `evaluations.configure` or `evaluations.manage`                       |
| `/reports/evaluations/templates/:templateId` | Evaluation Template Builder | `evaluations.configure`                                               |
| `/reports/evaluations/conduct`               | Evaluations I conduct       | `evaluations.conduct`, `evaluations.view_all` or `evaluations.manage` |
| `/reports/evaluations/mine`                  | My evaluations              | Authenticated                                                         |
| `/reports/evaluations/:evaluationId`         | Evaluation                  | Authenticated                                                         |

> **Member Evaluations** _(added 2026-10-31)_. Templates for each member class and status (sections, evaluation tools with behavior descriptions, data blocks with scoring rules, rank-triggered officer sections, and a forward-only workflow with deadlines) and the review periods they are completed for. Drafting, the data snapshot, the self-evaluation and evaluator parts and calibration _(added 2026-11-01)_ run from **Evaluations**; a member reads their own on **My evaluations**, with their figures for the current period measured live. An evaluation's own page is open to any signed-in member because the server decides access: it admits only the evaluation's member, its evaluator, approvers at an open step, anyone a manager named on a step, the member's current supervisor (read-only, once released to the member) and holders of the view-all or manage grants, and answers anyone else as not found. Signing, the final PDF, emails, bulk drafting, amendment, the member's response and calibration flags shipped 2026-11-02. _(2026-11-03)_ The navigation carries a single **Evaluations** entry for every member, opening My evaluations; the conduct list and Templates & periods are reached from the section strip at the top of each evaluation page, shown only to holders of their grants. The conduct list is labelled All evaluations for `view_all` and `manage` holders. Reports no longer highlights on evaluation pages. Templates & periods shows a Getting started checklist until the first evaluation is drafted, and a new template can start from a ready-made Annual Member Evaluation or Probationary Check-in. The template builder's Preview tab renders the unsaved form with sample figures, or a chosen member's real figures for builders who also hold `evaluations.view_all` (audited). A form can be **graded by section**: each section's weighted ratings give a score on the 1–5 scale and a grade from the form's grade ranges, the sections' weights give the overall, and the evaluator may change a grade with a reason; the evaluation screen, the preview and the PDF show both.

---

## Integrations

| URL                                         | Page                                                             | Permission                                           |
| ------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------- |
| `/integrations`                             | Integrations                                                     | `integrations.manage` **OR** `integrations.mcp_keys` |
| `/integrations/:integrationId`              | Integration detail — health, last error, run history, Retry Sync | `integrations.manage`                                |
| `/integrations/historical-import`           | Historical Data Import — upload a previous system's export       | `integrations.historical_import`                     |
| `/integrations/historical-import/:importId` | Historical Data Import — columns, sorting, shift batches, log    | `integrations.historical_import`                     |
| `/integrations/mysql-database`              | MySQL Database — look at another application's tables            | `integrations.historical_import`                     |
| `/claude/authorize`                         | Connect Claude (consent)                                         | Authenticated                                        |
| `/claude/connections`                       | My Claude connections                                            | Authenticated                                        |

> _(2026-10-06)_ **Claude (MCP) member sign-in.** `/claude/authorize` is the OAuth consent screen the backend's `/api/oauth/authorize` sends a member to (with `?request=`); `/claude/connections` lists and ends the member's own connections. Both need only a session and the Integrations module: what a connection can reach is bounded server-side by the member's own permissions. See `wiki/Integration-Claude-MCP.md`.

> _(2026-04-11)_ The Integrations page now includes **Salesforce CRM** as a connectable integration. Configuration requires `integrations.manage` permission. Features: OAuth 2.0 connection, bidirectional sync (members↔contacts, training→tasks, events→events), configurable field mappings, webhook-based real-time updates, and sync history dashboard. Supports both production and sandbox Salesforce environments.

---

## Finance _(documented 2026-08-10)_

| URL                                        | Page                         | Permission                                                               |
| ------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------ |
| `/finance`                                 | Finance Dashboard            | `finance.view`                                                           |
| `/finance/budgets`                         | Budgets                      | `finance.view`                                                           |
| `/finance/budgets/:id`                     | Budget Detail                | Authenticated                                                            |
| `/finance/my-budgets`                      | My Budgets                   | Authenticated                                                            |
| `/finance/budget-requests`                 | Next Year's Budget           | Authenticated                                                            |
| `/finance/budget-requests/review`          | Budget Requests (review)     | `finance.manage` or `finance.budget_review`                              |
| `/finance/budget-amendments`               | Budget Amendments (queue)    | `finance.manage` or `finance.budget_review`                              |
| `/finance/purchase-requests`               | Purchase Requests            | `finance.request`, `finance.view` or `finance.manage`                    |
| `/finance/purchase-requests/new`           | New Purchase Request         | `finance.request` or `finance.manage`                                    |
| `/finance/purchase-requests/:id`           | Purchase Request Detail      | `finance.request`, `finance.view`, `finance.manage` or `finance.approve` |
| `/finance/purchase-requests/:id/edit`      | Edit Purchase Request        | `finance.request` or `finance.manage`                                    |
| `/finance/expenses`                        | Expense Reports              | `finance.request`, `finance.view` or `finance.manage`                    |
| `/finance/expenses/new`                    | New Expense Report           | `finance.request` or `finance.manage`                                    |
| `/finance/expenses/:id`                    | Expense Report Detail        | `finance.request`, `finance.view`, `finance.manage` or `finance.approve` |
| `/finance/check-requests`                  | Check Requests               | `finance.request`, `finance.view` or `finance.manage`                    |
| `/finance/check-requests/new`              | New Check Request            | `finance.request` or `finance.manage`                                    |
| `/finance/check-requests/:id`              | Check Request Detail         | `finance.request`, `finance.view`, `finance.manage` or `finance.approve` |
| `/finance/reimbursement-requests`          | Reimbursement Requests       | `finance.request`, `finance.view` or `finance.manage`                    |
| `/finance/reimbursement-requests/new`      | New Reimbursement Request    | `finance.request` or `finance.manage`                                    |
| `/finance/reimbursement-requests/:id`      | Reimbursement Request Detail | `finance.request`, `finance.view`, `finance.manage` or `finance.approve` |
| `/finance/reimbursement-requests/:id/edit` | Edit Reimbursement Request   | `finance.request` or `finance.manage`                                    |
| `/finance/my-dues`                         | My Dues                      | Authenticated                                                            |
| `/finance/dues`                            | Dues                         | `finance.view`                                                           |
| `/finance/reports`                         | Finance Reports              | `finance.view`                                                           |
| `/finance/screening-invoices`              | Screening Invoices           | `finance.manage` or `medical_screening.manage`                           |
| `/finance/approvals`                       | Approvals                    | `finance.approve` or `finance.request`                                   |
| `/finance/settings`                        | Finance Settings             | `finance.manage`                                                         |
| `/finance/settings/approval-chains`        | Approval Chains              | `finance.configure_approvals`                                            |
| `/finance/settings/quickbooks`             | QuickBooks Export            | `finance.manage`                                                         |
| `/finance/settings/reimbursement-types`    | Reimbursement Types          | `finance.manage`                                                         |
| `/finance/approvals/:token`                | Tokenized Approval Landing   | Token-based                                                              |

> **Finance Administration** _(2026-12-22)_. Eleven of these pages are drawn
> inside one administration header with area tabs: `/finance`, Budgets, Budget
> Requests (review), Budget Amendments, Approvals, Dues, Finance Reports and the
> four settings pages. Paths and permissions are unchanged. It shows for a holder
> of `finance.view`, `manage`, `approve`, `budget_review` or
> `configure_approvals`; a member with only `finance.request` sees the page
> without it. Headline Metrics is `/finance?tab=metrics` (`finance.view` and
> `finance.manage`).
>
> **Approvals** _(2026-12-20)_. `/finance/approvals` opens on `finance.approve`
> or `finance.request`, so the owner of a budget line named to cover a grant overrun, who may hold
> nothing more, can decide it there. The approval-step and unrouted lists on
> the page still need `finance.approve`; a `finance.request` holder sees only
> the cover approvals waiting on them.

> **Next year's budget requests** _(2026-10-08)_. `/finance/budget-requests`
> is a line owner's screen for proposing next year's amounts: it lists the
> draft-year lines whose owner position the member holds, each with this
> year's budget and spending, its request and the Treasurer's decision, and
> the year's request deadline. Like My Budgets it needs only a session — the
> API decides what is the member's — and the navigation offers it only to a
> member who owns a draft-year line or has a request. The Treasurer reviews
> and decides at `/finance/budget-requests/review` (`finance.manage`, the
> decide endpoint's gate), also linked from a draft year's row in Finance
> Settings. _(2026-10-09)_ Senior leadership (`finance.budget_review`) uses the
> same screen to change decided amounts while the year is in leadership review.

> **Budget-line owners read their own lines** _(2026-10-08)_. A budget line
> is owned by a position (or inherits its category's). `/finance/my-budgets`
> lists the lines whose owner position the signed-in member holds, in every
> fiscal year, and is empty for everyone else; the navigation offers it only
> to a member who owns at least one. `/finance/budgets/:id` needs only a
> session because ownership is not a permission: the API serves the line, its
> amendments and its transactions to `finance.view` or the line's owner, and
> a 404 — shown as "Budget not found" — to anyone else. An owner reads only:
> Edit and Add amendment stay `finance.manage`.

> **Every member raises their own requests** _(2026-10-07)_. `finance.request`
> is seeded to every member. It opens the purchase request, expense report and
> check request pages for the requests the member raised — the API confines a
> holder without `finance.view` / `finance.manage` to their own records, and
> another member's is a 404. The lists read **My Purchase Requests** (and so on)
> for them, and the forms pick a budget line from
> `GET /finance/budgets/options`, which returns a label and the amount
> remaining and nothing else. `finance.view` alone keeps its org-wide read of
> the purchase and check request queues but is no longer offered the New / Edit
> forms, which it could never save.

> **Separation of duties on money out** _(2026-08-09)_. The member who
> **disburses** may not be the member the record is **about**. Enforced
> server-side — not merely hidden in the UI — so a direct API call is refused
> with a `400` too:
>
> | Action                                      | Actor must differ from  |
> | ------------------------------------------- | ----------------------- |
> | Mark a purchase request paid                | the request's requester |
> | Mark an expense report paid                 | the report's requester  |
> | Issue a check                               | the request's requester |
> | Waive dues                                  | the dues member         |
> | Mark a store order paid / waive / refund it | the order's member      |
>
> **Edge case:** the out-of-band reconciliation path runs with no actor id and is
> exempt — the guard no-ops on a missing id, so an automated bank
> reconciliation is not blocked by a rule about people. A treasurer paying out
> their own reimbursement needs a second officer to record the payment.

> **Read-permission gates** _(2026-08-09)_. Reimbursement detail now requires the
> read permission rather than being reachable by any authenticated member
> (FIN-5).

---

## Grants & Fundraising _(documented 2026-08-10)_

| URL                                  | Page                | Permission           |
| ------------------------------------ | ------------------- | -------------------- |
| `/grants`                            | Grants Dashboard    | `fundraising.view`   |
| `/grants/opportunities`              | Grant Opportunities | `fundraising.view`   |
| `/grants/opportunities/new`          | New Opportunity     | `fundraising.manage` |
| `/grants/opportunities/:id/edit`     | Edit Opportunity    | `fundraising.manage` |
| `/grants/applications`               | Grant Applications  | `fundraising.view`   |
| `/grants/applications/new`           | New Application     | `fundraising.manage` |
| `/grants/applications/:id`           | Grant Detail        | `fundraising.view`   |
| `/grants/applications/:id/edit`      | Edit Application    | `fundraising.manage` |
| `/grants/campaigns`                  | Campaigns           | `fundraising.view`   |
| `/grants/donors`                     | Donors              | `fundraising.view`   |
| `/grants/donations`                  | Donations           | `fundraising.view`   |
| `/grants/donations/new`              | Record Donation     | `fundraising.manage` |
| `/grants/donations/:donationId/edit` | Edit Donation       | `fundraising.manage` |
| `/grants/pledges`                    | Pledges             | `fundraising.view`   |
| `/grants/events`                     | Fundraising Events  | `fundraising.view`   |
| `/grants/zeffy`                      | Zeffy               | `fundraising.view`   |
| `/grants/reports`                    | Fundraising Reports | `fundraising.view`   |

> **Grant Detail's finance controls.** On the **Budget** tab, the **Class**
> column and the **Posting accounts** button, and on the **Expenditures** tab
> **Record Expenditure** and Edit/Delete on hand-entered rows, show only to
> `finance.manage`. Expenditures recorded by Finance are read-only here.

---

## Storefront _(documented 2026-08-10)_

| URL                      | Page                                  | Permission          |
| ------------------------ | ------------------------------------- | ------------------- |
| `/store`                 | Department Store                      | `storefront.view`   |
| `/store/checkout`        | Review Your Order                     | `storefront.view`   |
| `/store/orders`          | My Orders                             | `storefront.view`   |
| `/inventory/admin/store` | Store Administration                  | `storefront.manage` |
| `/store/admin`           | Redirects to `/inventory/admin/store` | —                   |

Store Administration is drawn with the same two-level navigation as the other administration hubs (the shared AdminHubAreaNav, with the areas declared in storeAdminTabs). The URL is `?tab=<page>`, with none for Overview; the area is derived from the page, so a link never names it.

| Area              | `?tab=`    | Label         |
| ----------------- | ---------- | ------------- |
| At a Glance       | (none)     | Overview      |
| Selling           | `windows`  | Order Windows |
| Selling           | `catalog`  | Catalog       |
| Orders & Payments | `orders`   | Orders        |
| Orders & Payments | `payments` | Payments      |
| Store Settings    | `settings` | Settings      |

A missing or unknown `?tab=` opens Overview.

> Recording an order payment is subject to the same separation-of-duties rule as
> finance disbursement — see **Finance** above.

---

## Administrative Hours _(documented 2026-08-10)_

| URL                                           | Page                      | Permission           |
| --------------------------------------------- | ------------------------- | -------------------- |
| `/admin-hours`                                | My Admin Hours            | Authenticated        |
| `/admin-hours/:categoryId/clock-in`           | Clock In / Out            | Authenticated        |
| `/admin-hours/categories/:categoryId/qr-code` | Category QR Code          | Authenticated        |
| `/admin-hours/manage`                         | Manage Categories & Hours | `admin_hours.manage` |

> **Bulk approval cannot be used to approve your own hours** _(2026-08-08)_, and
> **deactivating a category leaves already-logged hours alone** — the confirmation
> dialog now says so _(2026-08-09)_.

---

## Communications & Messaging _(documented 2026-08-10)_

| URL                                      | Page                      | Permission                                                                                      |
| ---------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------- |
| `/messages`                              | Messages                  | Authenticated                                                                                   |
| `/messages/:messageId`                   | Message Detail            | Authenticated _(2026-08-26)_                                                                    |
| `/communications/messages`               | Message Administration    | `notifications.manage`                                                                          |
| `/communications/email-templates`        | Email Template Management | `settings.manage` or `organization.update_settings`                                             |
| `/communications/member-emails`          | Member Emails & Texts     | any of `settings.manage`, `organization.update_settings`, `notifications.manage` _(2026-09-28)_ |
| `/communications/member-emails/opt-outs` | Member Email Opt-Outs     | any of `settings.manage`, `organization.update_settings`, `notifications.manage` _(2026-11-05)_ |
| `/communications/photo-use-consent`      | Photo Use Consent         | any of `users.view_consents`, `notifications.manage`, `members.manage`, `users.edit`            |
| `/communications/suggestion-boxes`       | Suggestion Box Management | `suggestions.manage` _(2026-09-23)_                                                             |
| `/suggestions`                           | Suggestions               | Authenticated _(2026-09-23)_                                                                    |

> **Suggestions** _(2026-09-23)_ is where every member submits to the
> department's suggestion boxes — named or anonymously, as each box allows —
> follows their own named submissions, and follows up on an anonymous one with
> its private key. Its Review tab appears only for a box's reviewers — and for
> anyone a single suggestion was forwarded to, who reviews that suggestion alone
> — which is decided on the backend rather than by a permission. **Suggestion Box
> Management** configures boxes and their reviewers; `suggestions.manage` does
> not by itself read any box's submissions.

> **Photo Use Consent** _(2026-08-25)_ lists every member's answer to the
> photo-use privacy choice they set in User Settings, so the PIO can check the
> whole roster before a newsletter or social post rather than one member at a
> time. Read-only: consent recorded by somebody else is not consent, so there is
> no admin write counterpart — matching `/users/{user_id}/consents`.
>
> **"Not answered" is counted separately from "Declined" and means the same
> thing.** Both are "do not publish"; they are split because only one of them
> describes a member who can still be asked. Suspended and former members are hidden by
> default (a former member's photo can still be in the archive, so the toggle exists).
>
> **Permission: `notifications.manage`, `members.manage`, or `users.edit`.**
> `users.view` was the first choice and was wrong _(corrected in review)_: it
> reads as a narrow grant but most of the default positions carry it — the EMS
> Supply Officer and Apparatus Officer among them — which would have made a
> whole-department list a **weaker** gate than reading one member's consent via
> `/users/{user_id}/consents` (`users.edit` or `members.manage`).
> `notifications.manage` is what puts the PIO here: it is the grant that
> distinguishes the Communications Officer, and it already gates this page's
> neighbours under Forms & Comms.
>
> **`users.view_consents` was added for the Historian and Public Outreach
> positions** _(2026-08-25)_, who have a real claim on the page — a historian
> curates the photo archive — but who share nothing with each other beyond
> broad grants (`users.view`, `members.view`, `events.view`). Widening to any
> of those would have reopened what the paragraph above closed, so the grant
> had to be one that means only this. It is seeded to those two positions plus
> the Communications Officer, and backfilled onto existing installations by
> `20260825_1900_c4a91b7e2f08` — a registry change alone reaches new
> departments only (CLAUDE.md pitfall 23). Since 2026-12-23 the Chief and the
> President hold it too, so that they can assign those positions; both already
> reached the page through `members.manage`.
>
> That backfill rewrites a stored position **only when its permission set still
> equals the pre-change default**, not merely when `is_system` is true:
> `RoleService.update_role` edits a system position's permissions in place, so
> the flag stays true on one a department has customized. A department that has
> changed its Historian keeps its own set and grants the permission itself in
> Role Management if it wants the page.
>
> The response deliberately carries **no contact fields**. The member directory
> gates email behind the organization's contact-visibility setting, and a second
> list carrying it unconditionally would quietly undo that — so the roster
> returns only what identifies somebody on a photo call sheet: name, rank,
> station, membership number.

> The Email Templates page has a **Footers** tab _(2026-08-10)_. The footer used
> to be copy-pasted into every default body; it is now a named library on the
> organization, and each template names the footer it closes with. Three are
> seeded — **Internal** (members, the default), **Public** (outside the
> department: invites a reply and carries the mailing address) and **Official
> notice** (on the record: separations, property return, election results) — and
> a department can rename, reword, add and delete them.
>
> **Edge cases:** a template's `footer_key` of NULL means "the one marked
> default", so changing the default reaches every template that has not
> overridden it. An **unrecognised key resolves to the default rather than to
> nothing** — deleting a footer should cost the templates naming it their
> _choice_, not their footer — and the screen says how many templates use each
> one before you delete it. The library **saves whole**, because a per-footer
> save could leave `default_key` naming a footer the same request deleted.
>
> Permission: `settings.manage` **or** `organization.update_settings`.
>
> **Deep-linkable tabs** _(2026-08-11)_: `?tab=templates`, `?tab=footers`,
> `?tab=officers`, `?tab=scheduled`, `?tab=history`, `?tab=recipients`. The page held its tab in
> plain state, so none of them could be linked — a secretary could not send
> a colleague a link to the footer library, and the screenshot harness could
> only ever capture the default. Same fix, and the same reason, as the
> Notifications page took on 2026-08-10.

---

## IP Security _(documented 2026-08-10)_

| URL                        | Page                       | Permission                                  |
| -------------------------- | -------------------------- | ------------------------------------------- |
| `/ip-security`             | IP Security Administration | any of `security.manage`, `settings.manage` |
| `/ip-security/my-requests` | My Access Requests         | Authenticated                               |

---

## Label, Badge & Print Routes _(documented 2026-08-10)_

Print-optimized routes. They render a print layout rather than an app screen, and
are opened from the corresponding module's list view.

| URL                                     | Prints                  | Permission                                        |
| --------------------------------------- | ----------------------- | ------------------------------------------------- |
| `/members/print-labels`                 | Member labels           | `members.manage` **OR** `members.manage_id_cards` |
| `/members/print-id-cards`               | Member ID cards         | `members.manage` **OR** `members.manage_id_cards` |
| `/members/:userId/id-card`              | Member ID card          | Authenticated                                     |
| `/members/scan`                         | Member badge scanner    | `users.view` **OR** `members.manage`              |
| `/prospective-members/print-labels`     | Applicant badges        | `prospective_members.view_all`                    |
| `/inventory/print-labels`               | Inventory labels        | `inventory.manage`                                |
| `/inventory/storage-areas/print-labels` | Storage area labels     | `inventory.manage`                                |
| `/apparatus/print-labels`               | Apparatus labels        | `apparatus.view` **OR** `apparatus.manage`        |
| `/facilities/print-labels`              | Facility / room labels  | `facilities.view` **OR** `facilities.manage`      |
| `/training/print/member`                | Member training history | Authenticated                                     |
| `/training/print/program`               | Training program        | Authenticated                                     |
| `/training/print/compliance`            | Compliance matrix       | `training.manage`                                 |
| `/scheduling/checkin/print`             | Shift check-in sheet    | Authenticated                                     |
| `/scheduling/shift-reports/print`       | Shift report            | Authenticated                                     |
| `/scheduling/shift-evaluations/print`   | Shift evaluation        | Authenticated                                     |

---

## NFC Tags — a cross-module surface _(2026-08-18)_

Not a page. NFC is a second way in to a check-in that already has a QR code, so
it appears **on the QR pages** rather than getting screens of its own. A station
can mount one reusable sticker instead of reprinting a sheet per event, and a
member taps it — no camera, which is the part that fails in a dark apparatus bay
or with gloves on.

### Where the writer appears

| Page                                    | Writes a tag pointing at             | Component                                     |
| --------------------------------------- | ------------------------------------ | --------------------------------------------- |
| `/events/:id/qr-code`                   | `/events/:id/check-in`               | `NfcTagWriter`                                |
| `/admin-hours/categories/:id/qr-code`   | that category's clock-in URL         | `NfcTagWriter`                                |
| Shift detail panel → QR block           | `/scheduling/checkin?apparatus=<id>` | `NfcTagWriter`                                |
| `/locations/qr-codes` (apparatus cards) | `/scheduling/checkin?apparatus=<id>` | `NfcTagWriteButton` (compact, toast feedback) |
| `/locations/qr-codes` (room cards)      | `/locations/<id>/check-in`           | `NfcTagWriteButton` (compact, toast feedback) |

> **Who writes which tag** _(2026-10-02)_. Each kind of tag has its own grant,
> because seeing a code and being the officer who mounts its tag are different
> jobs. Room tags take `locations.manage_nfc_tags` (leadership — President, Vice
> President, Chief, Deputy Chief, Assistant Chief — and the Facilities Manager);
> apparatus tags, on the QR directory and the shift panel alike, take
> `apparatus.manage_nfc_tags` (leadership and the Apparatus Officer); member ID
> cards stay on `members.manage_id_cards`. The two tag grants gate the writer in
> the app only: writing a tag never reaches the server and the link carries no
> secret, so a generic NFC app can write the same URL — and the member who taps
> it still signs in and meets the check-in's own rules. A room-tag writer the
> backend withholds kiosk codes from (the Vice President, by default) gets a
> **Room NFC Tags** list on `/locations/qr-codes` instead of the kiosk cards, as
> does any room without a kiosk code. Migration `5bed4c485d2f` writes these
> grants onto existing departments' seeded positions.

> **What a member sees, and what an officer sees** _(2026-10-03)_. On
> `/events/:id/qr-code` and `/admin-hours/categories/:id/qr-code` every viewer
> gets one line — "Have an NFC tag here? Tap it with your phone to check in"
> (or "to clock in or out") — because reading a tag needs nothing but a phone,
> an iPhone included. The writer appears only to the officers who own the
> target (`events.manage`, `admin_hours.manage`), and everywhere it appears,
> the shift panel included, it starts closed behind a **Set up an NFC tag**
> link. Before this a member opening either page on a phone got a full card of
> tag-writing instructions and a large **Write tag** button — or, on an iPhone,
> a sentence telling them to switch to Chrome on Android. The line is worded
> conditionally because the page cannot know whether a tag has gone up, and is
> left off the printed sheet for the same reason.

### Where the reader appears

**Tap Tag** (`NfcTapButton`) reads a tag while the app is already open, and
routes by what the tag _says_ rather than by where the button lives. It is on
the **Events** page, **My Admin Hours**, and the **scheduling calendar**. It
exists for the case Android does not cover on its own: with the app in the
foreground the OS does not hand a URL tag off to the browser, so a member
holding a phone they are already using would otherwise have to close the app to
use the tag.

### What a tag may point at

`TAG_TARGETS` in `constants/nfc.ts`, keyed by `NfcTagTarget` in
`constants/enums.ts`, is the whole reachable surface — adding a module means
adding one spec, not another parser, and what a tag may point at stays
reviewable in one place.

> **A tag is untrusted input.** Anyone with a phone can write one, so the
> payload is on par with a scanned QR code rather than with configuration.
> `parseNfcTagPath` resolves it against the app's own origin and rejects
> anything that does not land back on that exact origin — which also disposes of
> `javascript:` and `data:`, whose origin parses as `"null"`. It returns the
> **rebuilt** route, never the raw string, so a tap hands react-router a
> fixed-shape path instead of assigning an attacker-supplied URL to
> `window.location`. An unrecognized tag leaves the scan armed and says so
> rather than navigating somewhere unintended.

> **Only spec-named query parameters may carry an id.** Shift check-in is
> `?shift=` or `?apparatus=`, so refusing every query parameter would have made
> it untaggable. Each named value is validated against the same id pattern as a
> path segment, only the first valid one survives, and the route is rebuilt from
> those pieces — a tag cannot smuggle `?next=` past the parser by hanging it off
> an otherwise legitimate route.

> **`/display/:code` is deliberately not taggable.** It is a public,
> unauthenticated kiosk screen keyed by a non-guessable code. Writing that code
> to a tag anyone can read hands it to whoever walks past, and sending a member's
> phone to a wall display is not a check-in. A test asserts it stays rejected.
> A room card's **Write NFC tag** button therefore writes the room's
> `/locations/<id>/check-in` link rather than the kiosk URL its QR carries: the
> room id is no secret, because that page requires a session and resolves the
> room inside the member's own organization.

> **Web NFC is Android-Chromium only, and requires a secure context.** The two
> compact controls — **Tap Tag** and the `/locations/qr-codes` **Write NFC tag**
> button — render nothing where the API is absent, rather than offering a
> control that cannot work. The full `NfcTagWriter` panel instead prints _why_,
> because two very different failures present identically as a missing
> `NDEFReader`: an insecure origin (plain HTTP over a LAN IP — browsers expose
> Web NFC only in a secure context) versus a browser that never shipped the API.
> Without that split an iPhone user and an admin on `http://` both see "NFC
> unavailable" and neither learns what to do about it. QR remains the universal
> path; NFC is strictly an addition.

---

## Platform Administration

| URL                         | Page               | Permission        |
| --------------------------- | ------------------ | ----------------- |
| `/admin/platform-analytics` | Platform Analytics | `settings.manage` |

---

## User Account

| URL                 | Page                  | Permission    |
| ------------------- | --------------------- | ------------- |
| `/account`          | User Account Settings | Authenticated |
| `/settings/account` | Redirect → `/account` | Authenticated |

## Unknown Addresses _(2026-10-20)_

An address that matches no route shows **Page not found** (`NotFoundPage`)
inside the signed-in layout: it names the path that matched nothing (never the
query string or fragment, which can carry a token) and offers **Go to the
dashboard** and **Go back**. A signed-out visitor is sent to sign in first, as
before, and sees it afterwards. This used to redirect silently to the
dashboard, which made a bookmark to a removed page look like the app had ignored
the click.

## Settings & Administration

| URL                          | Page                  | Permission                     |
| ---------------------------- | --------------------- | ------------------------------ |
| `/settings`                  | Organization Settings | `settings.manage`              |
| `/settings/roles`            | Role Management       | `positions.manage_permissions` |
| `/setup`                     | Department Setup      | `settings.manage`              |
| `/admin/errors`              | Error Monitor         | `audit.view`                   |
| `/admin/stations`            | Shared Stations       | `system.manage_stations`       |
| `/station/home`              | Station home          | Any authenticated user         |
| `/admin/analytics`           | Analytics Dashboard   | `analytics.view`               |
| `/admin/audit-log`           | `AuditLogPage`        | `audit.view`                   |
| `/admin/security-alerts`     | `SecurityAlertsPage`  | `audit.view`                   |
| `/admin/public-portal`       | Public Portal Admin   | `settings.manage`              |
| `/admin/public-website`      | Public Website        | `settings.manage`              |
| `/admin/public-website/news` | Public Website News   | `settings.manage`              |
| `/account`                   | User Account Settings | Any authenticated user         |

> **Organization Settings** includes the **records-retention schedule**
> (`GET/PUT /organizations/retention-policy`) — per-record-class retention
> with safe defaults and minimum floors, enforced daily. Documents and
> meeting minutes are deliberately excluded from automatic deletion.

> **User Account Settings → Security** carries each member's privacy
> controls: **Privacy Choices** (photo use, public roster listing, SMS
> notifications — never-asked is treated as "no") and **Your Data**
> (download a full personal-data export as JSON).

---

## Prospective Members — Reports

| URL                             | Page                         | Permission                   |
| ------------------------------- | ---------------------------- | ---------------------------- |
| `/prospective-members`          | Prospective Members Pipeline | `prospective_members.manage` |
| `/prospective-members/settings` | Pipeline Settings            | `prospective_members.manage` |

> **My Applicants (`/prospective-members/my-applicants`) and the Interview page** _(added 2026-10-31)_. A member assigned to an applicant as case manager or interviewer (`prospect_assignments`) reaches them here, and the Interview page is open to them for that applicant. Authenticated with the module on, and no permission beyond it: an assigned board member or trustee holds no `prospective_members` access, and the server admits the caller per applicant — `prospective_members.view_all`, or an assignment to that applicant — answering 404 otherwise. The menu offers My Applicants only to a member who has an assignment.

> **Sign-offs (`/prospective-members/sign-offs`)** _(added 2026-09-28)_. Where the officers a Multi-Signer Approval stage names (the Chief, the President) approve an applicant. Authenticated with the module on, and no permission beyond it: those officers rarely hold `prospective_members` access, and `GET /prospective-members/my-sign-offs` lists only stages asking for a role the caller holds — by applicant name and stage, not their record. Conversion refuses until every required stage is complete.

> The **Pipeline Settings** page includes a **Report Stage Groups Editor** for configuring how pipeline stages are grouped in the pipeline overview report (e.g., combining Application + Interview into "Early Stages").

---

`scripts/check_route_permissions.py` compares every route declared in `App.tsx`
and `modules/*/routes.tsx` with this page, and CI fails on a route that is
missing here or listed with the wrong permission.

> **Note (2026-03-24, corrected 2026-08-10):** Module availability is **per
> organization**, held in the organization's `enabled_modules` setting and
> consumed by the frontend navigation. The onboarding flow
> (`/onboarding/modules`) is where an organization chooses them, and they are
> editable afterwards in Organization Settings. There are **no deployment-level
> `MODULE_*_ENABLED` environment flags** — those were removed because they gated
> nothing and merely duplicated the per-org mechanism. A module switched off
> hides its navigation, and the API refuses its requests with a 403.
