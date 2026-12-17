# Application Review — Progress Tracker

Completion-driven rotation. Each iteration takes the **next pending feature**,
works it through [`CHECKLIST.md`](./CHECKLIST.md), records findings in
`docs/app-review/<feature>.md`, applies only safe/verified fixes, flags the
rest, and passes the completion gate before marking the feature done.

**Legend:** ⬜ pending · 🔄 in progress · ✅ done

---

## Tier A — never reviewed (front-loaded)

The [module audit](../module-audit/PROGRESS.md) covered 27 modules but these
areas were never in its rotation. They carry the most unknown risk, so they run
first. Storefront alone is ~11k lines of payment-handling code that has never
been through a review pass.

| #   | Feature                        | Code                                                                                                                                                                                                                                                                      | Prefix | Status |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------ |
| A1  | Storefront & payments          | `endpoints/storefront.py` (1597 L), `services/storefront_service.py` (2965 L), `storefront_notification_service.py` (987 L), `email_templates_storefront.py` (512 L), `utils/storefront_payments.py`, `public/paypal_webhook.py`; `modules/storefront` (29 files, 7965 L) | SF     | ✅     |
| A2  | Auth & session lifecycle       | `endpoints/auth.py` (1405 L), `services/auth_service.py` (970 L), `mfa_service.py`, `oauth_service.py`, `consent_service.py`                                                                                                                                              | AUTH   | ✅     |
| A3  | Scheduled tasks & cron         | `endpoints/scheduled.py` (60 L), `services/scheduled_tasks.py` (4570 L), `cert_alert_service.py`, `property_return_reminder_service.py`                                                                                                                                   | CRON   | ✅     |
| A4  | Email templates & delivery     | `endpoints/email_templates.py` (671 L), `services/email_template_service.py` (2739 L), `email_service.py` (1633 L)                                                                                                                                                        | MAIL   | ✅     |
| A5  | Course cohorts & syllabus      | `endpoints/course_cohorts.py` (697 L), `course_syllabus.py` (273 L), `services/course_cohort_service.py` (1442 L), `course_syllabus_service.py` (353 L); `pages/CourseLibraryPage.tsx`                                                                                    | CC     | ✅     |
| A6  | Member lifecycle & offboarding | `services/departure_clearance_service.py` (572 L), `property_return_service.py` (529 L), `member_archive_service.py` (322 L), `member_anonymization_service.py` (283 L), `membership_tier_service.py` (267 L), `retention_service.py` (224 L)                             | LIFE   | ✅     |
| A7  | Dashboard & action items       | `endpoints/dashboard.py` (1452 L, 7 routes), `services/attendance_dashboard_service.py` (329 L), `dashboard_widget_service.py`; `pages/Dashboard.tsx`, `ActionItemsPage.tsx`, `modules/action-items`, `components/dashboard/`                                             | DASH   | ✅     |
| A8  | Locations & kiosk              | `endpoints/locations.py` (434 L, 8 routes), `services/location_service.py` (394 L), `api/public/display.py` (550 L, 4 routes); `pages/LocationKioskPage.tsx`, `RoomCheckInPage.tsx`, `RoomQRCodesPage.tsx`                                                                | LOC    | ✅     |
| A9  | Platform ops & data lifecycle  | `services/admin_continuity_service.py` (216 L), `audit_ship_service.py` (165 L), `data_export_service.py` (192 L), `separation_of_duties.py` (70 L, 20 call sites in 8 modules)                                                                                           | OPS    | ✅     |

## Tier B — second pass over the audited 27

These already had a **security** pass (see `docs/module-audit/<module>.md`).
This pass carries the broader lens: duplication, dead code, documentation
accuracy, correctness beyond tenant isolation, and future-development
opportunities. Re-verify the security findings that were left open, but do not
re-derive the ones already fixed — read the module-audit file first and start
from its open list.

| #   | Feature                    | Prefix | Status |
| --- | -------------------------- | ------ | ------ |
| B1  | medical-screening          | MS2    | ✅     |
| B2  | apparatus                  | AP2    | ✅     |
| B3  | inventory                  | INV2   | ✅     |
| B4  | facilities                 | FAC2   | ✅     |
| B5  | elections                  | ELEC2  | ✅     |
| B6  | meetings & minutes         | MM2    | ✅     |
| B7  | equipment-check            | EC2    | ✅     |
| B8  | documents                  | DOC2   | ✅     |
| B9  | membership pipeline        | MP2    | ✅     |
| B10 | messaging & communications | MSG2   | ✅     |
| B11 | notifications              | NOTIF2 | ✅     |
| B12 | integrations               | INT2   | ✅     |
| B13 | forms                      | FORM2  | ✅     |
| B14 | grants & fundraising       | GF2    | ✅     |
| B15 | admin-hours                | AH2    | ✅     |
| B16 | reports & analytics        | RPT2   | ✅     |
| B17 | events                     | EV2    | ✅     |
| B18 | training                   | TR2    | ✅     |
| B19 | scheduling                 | SCH2   | ✅     |
| B20 | finance                    | FIN2   | ✅     |
| B21 | orgs, roles & users        | ORU2   | ✅     |
| B22 | compliance & skills        | CS2    | ✅     |
| B23 | security, audit & IP       | SEC2   | ✅     |
| B24 | core infra                 | CI2    | ✅     |
| B25 | onboarding                 | ONB2   | ✅     |
| B26 | public-portal              | PP2    | ✅     |
| B27 | frontend shared            | FE2    | ✅     |

**36 features total.** After B27 the rotation wraps to A1.

**Pass 9 (opened 2026-12-09).** Tier B reset to ⬜ once all 27 read ✅ for pass 8 on
`main` (B18, the last, merged 2026-12-08), at the owner's direction to start a ninth
pass. Tier A is not part of it. As before, the pass runs one feature per branch and
per pull request, each set to auto-merge, but **serially**: no more than two
pass-9 pull requests are open at once. Pass 8 opened one for every feature within a
day, so each merge left all the others conflicting on this file, and re-merging
`main` into each re-ran its full CI. An iteration starts from:

- the delta since the feature's pass 8;
- anything pass 8 recorded as not done or flagged;
- the same defect class in neighbouring code.

**Pass 8 (opened 2026-12-04).** Tier B reset to ⬜ once all 27 read ✅ for pass 7 on
`main`. This was done at the owner's direction that the hourly pass resume once
the pull request queue had cleared. As before, the pass runs one feature per
branch and per pull request, each set to auto-merge, and Tier A is not part of
it. An iteration starts from:

- the delta since the feature's pass 7;
- anything pass 7 recorded as not done;
- the same defect class in neighbouring code.

**Pass 7 (opened 2026-11-30).** Tier B reset to ⬜ once all 27 read ✅ for pass 6 on
`main` (B22–B27 landed 2026-11-30), at the owner's direction that a seventh pass run
hourly, one feature per branch and per pull request, each set to auto-merge. Tier A is
not part of this pass. An iteration starts from the delta since the feature's pass 6
and from anything pass 6 recorded as open or not done, and looks for the same defect
class in neighbouring code.

**Pass 6 (fresh, opened 2026-11-02).** Both tiers reset to ⬜ at the owner's direction, Tier A first (its
surfaces carry the most money and security risk), one feature per branch and per pull request. A pass-6
iteration starts from the delta since that feature's last pass and from any entry still marked OPEN,
not from a fresh sweep, and looks for the same defect class in neighbouring code.

**Pass 2 (fresh, opened 2026-08-06).** Tier B reset to ⬜ at the owner's
direction after the first full rotation completed. Tier A (A1–A9) stays ✅ —
those were front-loaded, never-reviewed surfaces; a fresh pass re-runs the
27-feature Tier B lens (duplication, dead code, doc accuracy, correctness,
future-dev), starting from the fixes the first pass already landed.

---

## Baseline health (2026-08-05)

Established before the first iteration, so any later failure is attributable:

| Check                                  | Result                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `frontend && npx tsc --noEmit`         | ✅ 0 errors                                                                                                                 |
| `backend && flake8 app/ tests/`        | ✅ 0 violations                                                                                                             |
| `backend && black --check app/ tests/` | ✅ 501 files unchanged                                                                                                      |
| `frontend && npx eslint .`             | ✅ 0 errors                                                                                                                 |
| `isort --check-only`                   | ⚠️ isort not installed in the review sandbox                                                                                |
| DB-backed `pytest`                     | ⚠️ cannot run — no MySQL, no Docker daemon. Non-DB tests do run. See CHECKLIST.md → _Known sandbox limitations_             |
| Full backend suite                     | ✅ 2498 passed, 0 failed (648 DB-fixture errors) — was 2494 passed / **4 failed** before the Alembic duplicate-revision fix |
| Full frontend suite                    | ✅ 2207 passed (159 files)                                                                                                  |

---

## Log

- **(init, 2026-08-05)** Tracker created. 36 features: 9 never-reviewed (Tier A)
  front-loaded ahead of a 27-feature second pass (Tier B). Coverage gap
  identified by diffing the endpoint/service file list against
  `docs/module-audit/PROGRESS.md` — `storefront`, `course_cohorts`,
  `course_syllabus`, `email_templates`, `dashboard`, `locations`, and
  `scheduled` (with `scheduled_tasks.py`, 4570 L) had never appeared in any
  rotation. Baseline health recorded above.
- **A1 storefront & payments ✅** — the largest never-reviewed feature (~11k L)
  and the only payment-handling surface. **It is in better shape than most
  modules the original security audit covered**, and several recurring defect
  classes are provably absent here: money is `Decimal` end-to-end (zero `float(`
  calls — contrast FIN-7/GF-9), the CSV export already uses `SafeCsvWriter`
  (contrast CI-1/CS-4), the order-number allocator has the unique constraint
  FIN-7 wanted, and the frontend uses the shared `createApiClient` so Pitfall #7
  doesn't apply. Verified: 47/47 endpoints permission-gated; member `/orders/mine/*`
  paths self-scoped (no IDOR); XC-3 clean; `_price_lines` re-prices every line
  server-side and validates product/variant/window org-scoped, so XC-1 is clean
  on the order path; refund guarded against exceeding paid; schema bounds reject
  negative quantities and refunds. PayPal webhook verification fails closed on
  every path, and its docstring's security claims were checked against the code
  and **hold** — including a real `UniqueConstraint(org, provider, external_id)`
  present in both model and migration, not merely asserted in a comment.
  **2 fixes applied:** SF-1 (LOW, latent: `/store/` was missing from
  `UNCACHEABLE_PREFIXES` although orders carry member email/phone/shipping
  address — not live, since the module's `createApiClient` has no cache
  interceptor, but the list exists to survive exactly that refactor), SF-2 (LOW:
  the unauthenticated PayPal webhook returned raw `str(exc)` instead of
  `safe_error_detail()`). 1 NIT open: SF-3 check-then-insert dedup, backstopped
  by the DB constraint so it degrades to a 500 + provider retry, never a double
  payment. 6 future-development items recorded, incl. no reconciliation backfill
  if PayPal's verify API is down, and payments SoD (same shape as FIN-4/AH-4).
  See storefront.md. Next: A2 auth & session lifecycle.
- **A2 auth & session lifecycle ✅** — the security surface here was already
  covered by the [July red-team review](../security/RED_TEAM_REVIEW_2026-07.md),
  so this pass re-verified a sample of its fixes rather than re-deriving them
  (M1 forced-Secure cookies, M2 refresh grace window, M3 dummy-verify on all
  three enumeration branches incl. the subtle locked-account one, H3 TOTP replay
  - lockout, H5 `get_client_ip`) — **all intact and matching their claims** —
    and applied the broader lens. Verified: 25/25 endpoints correctly gated (the
    10 public ones are public by necessity), every credential-guessing path rate
    limited, reset tokens SHA-256 hashed at rest, no dead endpoints, no TODOs.
    **2 fixes applied:** AUTH-1 (MED: six sites recorded `request.client.host` —
    the _proxy's_ IP behind the production nginx — into session rows and
    login/password-reset audit events, so the session list and reset forensics
    carried one identical internal IP for every user; the tell was that
    `mfa_login` already used `get_client_ip` for the same parameter while `login`
    computed it for rate limiting and then didn't use it), AUTH-3 (LOW: the
    `log_audit_event` docstring example taught the same wrong pattern — the likely
    origin of the class). **1 flagged:** AUTH-2 (MED: `ConsentService.has_consent`
    has **zero callers** — members can refuse photo use, public-roster listing and
    SMS, the choice is stored and audit-logged, and nothing checks it; the
    `SMS_NOTIFICATIONS` case cites TCPA, which carries statutory damages per
    message. Not auto-fixed: "never asked" counts as refused, so wiring it in as
    documented would immediately stop SMS to every existing member — needs a
    backfill decision).
    **New cross-cutting pattern AXC-1** with 28 sites still open across 7 files —
    see [CROSS-CUTTING.md](./CROSS-CUTTING.md). The elections instance is **HIGH**:
    per-vote IPs feed the ballot fraud detection documented in
    `BALLOT_FORENSICS_GUIDE.md`, so behind the proxy `unique_ip_count` collapses to
    1 and every election permanently trips the suspicious-IP threshold.
    See auth-session.md. Next: A3 scheduled tasks & cron.
- **Owner-directed follow-up (2026-08-05)** — two decisions taken on the A2
  findings, both implemented:
  - **AXC-1 swept.** The remaining **33** sites (the earlier "28" was an
    undercount) across 7 files now use `get_client_ip`. Verified behavior-neutral:
    the affected test selection returns an identical 151 passed / 145
    fixture-errors before and after. The sweep found one thing the survey had
    missed — `public_portal_security.py:469` keyed the **public-portal rate
    limiter** on the peer IP, so every anonymous visitor shared one bucket and a
    single caller could lock out the whole portal (the H5 global-lockout shape,
    still live on the public surface). Remaining decision: historical rows still
    hold proxy IPs; recommend noting the cutover in `BALLOT_FORENSICS_GUIDE.md`
    rather than rewriting hash-chained audit history.
  - **AUTH-2 resolved.** The owner's rule — _messages always go to the member's
    email_ — removed the backfill blocker, since consent can now suppress a text
    without suppressing the notice. SMS is gated on consent in both send paths
    (the second, an inventory low-stock alert in `scheduled_tasks.py`, was found
    by grepping every `SMSService` caller); email is unconditional and no longer
    honors the `email_notifications` preference. Three existing tests encoded the
    old contract and were **updated, not deleted**; three added, including
    `test_member_without_sms_consent_is_still_emailed` — the invariant the whole
    change rests on. `PHOTO_USE`/`PUBLIC_ROSTER_LISTING` still have no consumer
    to gate; the app has no public roster or photo publishing.
- **Pre-existing blocker found and fixed (2026-08-05)** — the full backend suite
  had **4 failing tests** that pre-dated this work: two branches merged the same
  day both claimed Alembic revision `20260805_0010`, leaving a duplicate id and
  two heads. `alembic upgrade head` — i.e. `npm run db:migrate` — **could not
  run at all**. `reconcile_index_set` renumbered to `20260805_0011` and
  sequenced after the drop (disjoint tables, so only the label moved).
  Backend suite now **2498 passed, 0 failed**; frontend **2207 passed**.
- **A3 scheduled tasks & cron ✅** — 38 task runners, 4570 L, never reviewed.
  Verified good: both endpoints correctly gated (`/run-task` behind the wildcard
  System Owner, with the reasoning documented — each task touches every org);
  `SCHEDULE`/`TASK_RUNNERS` exactly in sync 38/38; reminder dedup real and
  **avoiding Pitfall #12** (assigns a new dict rather than shallow-copy-and-
  mutate, so the "sent" flag actually persists — the alternative would have
  re-sent every reminder on every run); day-level reminders resolve the org's
  IANA timezone properly instead of approximating in UTC.
  **3 fixes applied:** CRON-1 (MED: `_for_each_org` rolls back a failed org's
  work and says why — but **8 runners re-implement that loop inline and none
  rolled back**, so after a failed flush the shared session was poisoned and
  every _later_ org in the run failed too; self-concealing, because it reports
  as "many orgs broken" rather than "one org poisoned the session"), CRON-2
  (LOW/latent: all 9 org queries ignored `Organization.active`; nothing sets it
  False today so the filter is a provable no-op now and correct once an
  org-deactivation flow exists), CRON-3 (LOW: the `/run-task` docstring listed
  5 of 38 tasks — replaced with a pointer to the generated `/tasks` endpoint so
  it cannot drift again). 1 open: CRON-4 (raw `str(e)` returned to the System
  Owner — deliberately left, since sanitizing would destroy the operator's only
  debugging signal; wants a correlation id instead).
  **3 structural tests added**, each verified to actually fail when its
  invariant is broken. Both CRON-1 and CRON-2 existed _only_ in the inline
  copies — the shared helper was correct — so the root cause is the
  duplication; consolidating the 8 copies is recorded as future work.
  Backend **2501 passed, 0 failed**. See scheduled-tasks.md. Next: A4 email
  templates & delivery.
- **A4 email templates & delivery ✅** — verified good: all 11 endpoints gated
  uniformly; the escaping design is right and **every member of the
  `_RAW_HTML_VARIABLES` allowlist was traced to its producer and escapes at
  construction** (this is the class that produced MSG-1/EV-2/CS-6/CI-7
  elsewhere); SMTP header injection defended by `_sanitize_header`;
  `run_scheduled_emails` holds a Redis lock, the overlap guard A3 found
  generally missing. Also **closed the duplication question A1 raised**:
  `email_templates_storefront.py` is a data module the main service imports and
  merges, not a duplicate — no action.
  **2 fixes applied:** MAIL-1 (MED, user-visible: subject lines and plain-text
  bodies were run through the HTML escaper, so `Falls Church Fire & Rescue`
  mailed as `Falls Church Fire &amp; Rescue` and `O'Brien` as `O&#x27;Brien` —
  in the subject line and throughout text/plain; the subject also reached the
  wrapper pre-escaped and was escaped a _second_ time into `<title>`. Fixed with
  an `escape_html` flag applied only to the two non-markup destinations; the
  HTML path and its XSS boundary are untouched, verified against an
  `onerror=` payload, and the subject is safe unescaped because `_sanitize_header`
  strips CR/LF at the send layer), MAIL-2 (MED cross-tenant: `POST /schedule`
  stored a client `template_id` unvalidated **and** the cron processor loaded it
  with no org filter while eager-loading its attachments — an org-A admin could
  render org-B's template body and uploaded files and mail them to an address of
  their choosing. The MM-1 shape, in a module the module-audit never covered.
  Fixed in both layers via `assert_in_org` + an org-scoped processor lookup).
  2 open: MAIL-3 (extension-only attachment validation — magic-byte checking
  needs an office-format policy decision), MAIL-4 (arbitrary recipients — the
  same policy call already recorded as CS-9, cross-referenced not re-derived).
  **7 tests added**, 3 verified to fail against the pre-fix renderer. Backend
  **2508 passed, 0 failed**. See email-templates.md. Next: A5 course cohorts &
  syllabus.
- **A5 course cohorts & syllabus ✅** — the newest code in the codebase (merged
  the day of review) and **the cleanest module reviewed so far**. It reads as
  though written against the module-audit findings: XC-3 clean (verified
  mechanically — all 16 public service methods take and use `organization_id`,
  and sub-resource ops resolve through `_get_cohort_class(id, org)` rather than
  a bare id); XC-1 clean (`create_cohort` uses the shared `assert_in_org` helper
  that CROSS-CUTTING recommended and most modules still don't, and `_add_members`
  filters users by org, warning on out-of-org ids); generation bounded by
  `MAX_GENERATED_CLASSES = 200` at four points (the SCH-3 lesson); the
  cross-module `cancel_event` call carries the org (the EC-1 failure mode);
  **DST handled correctly** — the date is resolved first, then wall-clock time
  attached in the org's zone and converted to UTC, so a 19:00 class stays 19:00
  across a transition; frontend avoids Pitfall #1 and the banned date APIs; 96
  tests, all passing without a DB; documented before review.
  **1 fix applied:** CC-1 (LOW defence-in-depth: the catalog-course outer join
  had no org predicate — the MM-1 shape, and it _does_ project into the response
  as `class_course_name`. Predicate moved onto the JOIN so an out-of-org row
  yields NULL rather than another department's catalog entry). **1 flagged:**
  CC-2 (MED: `location_id` is a fully-built, validated, double-booking-checked
  backend capability with **no UI that sets it** — so the room-clash warning the
  service docstring advertises can never fire. Same shape as the finance-dues-UI
  entry; a frontend build-out plus a per-cohort/per-class product call, not a
  correction; ✅ resolved 2026-10-06 — per-cohort room with per-class override). 1 NIT open (CC-3, spring-forward gap resolves via fold=0).
  See course-cohorts.md. Next: A6 member lifecycle & offboarding.
- **A6 member lifecycle & offboarding ✅** — the irreversible operations
  (anonymization, unattended retention deletion, archival) were the priority and
  are in good shape. Verified: anonymization org-scoped with an explicit
  "never resolve a target across tenants" fetch, self-anonymization blocked,
  departed-only precondition, idempotent; **its documented contract matches the
  code** (the ELEC-5/CI-5 claim-vs-code check — every claimed scrub verified
  present, and the deliberate retentions are audit logs, votes and operational
  history, all correctly justified); **applicant ID photos and background checks
  are removed from disk before the rows** — DOC-1's orphaned-file lesson applied
  exactly where it would have hurt most; PII coverage checked **mechanically**
  (58 User columns vs 31 cleared — the remainder are operational flags, no PII
  missed); retention is conservative by design (documents/minutes excluded from
  auto-deletion with sound reasoning, floors enforced twice, batched deletes,
  Pitfall #12 deepcopy cited); auto-archive checks all four outstanding-property
  categories; the two cron-trigger endpoints pass the caller's org — **the AH-2
  lesson applied**; org scoping verified mechanically across all six services.
  Also confirmed **ORU-9's deferred `member_status` state machine now exists**.
  **1 fix applied:** LIFE-1 (LOW: the clearance total — a member's chargeable
  liability for unreturned gear — was accumulated through `float` while the same
  file already summed correctly with `Decimal` 350 lines later; aligned to the
  file's own pattern). **1 flagged:** LIFE-2 (the per-unit float _division_ is
  bounded to ±1 cent by rounding, but converting it would shift figures members
  may already have been charged — belongs with the FIN-7 float→Decimal refactor,
  not a drive-by). 1 NIT (LIFE-3, null timestamps never retention-eligible —
  arguably the safe default). **Doc fix:** `KNOWN_LIMITATIONS.md` still listed
  the ORU-9 state machine as deferred four days after it shipped — corrected;
  this is what the "re-verify open findings" step is for.
  See member-lifecycle.md. Next: A7 dashboard & action items.
- **A7 dashboard & action items ✅** — a dashboard is a cross-module aggregator,
  so two failure modes matter here: an aggregate that forgets its org filter
  (RPT-1) and one that re-exposes what a sibling module restricted (XC-2). The
  first is **clean** — minutes action items have no `organization_id` column, and
  both places that touch them correctly join `MeetingMinutes` for the org scope,
  with a comment saying so. The second was not.
  **1 fix applied:** DASH-1 (MED XC-2: `GET /dashboard/action-items` merges the
  Meetings and Minutes feeds and requires **no permission at all**, but the
  minutes half filtered on `organization_id` only — so any authenticated member
  could read the description, assignee and due date of action items belonging to
  **unapproved drafts and closed executive-session minutes**, which is where
  discipline, terminations and legal matters live. MM-3 closed exactly this on
  the minutes module's own four read paths; this was a side door into the same
  rows. Fixed by extracting `minutes_visibility_filter` mirroring
  `MinuteService`'s `restricted` branch, keyed on the same existing permission —
  no new permission, no frontend change. **One judgment call for the owner:** it
  carves out items _assigned to the caller_ so `assigned_to_me` still shows a
  member their own tasks; drop that branch if executive items should be
  invisible even to their assignee — it is one line and one test.)
  **1 flagged:** DASH-2 (LOW: `GET /dashboard/stats` returns three hardcoded
  fields and has **zero frontend callers**. Harmless today, but
  `setup_percentage=100` asserts setup is complete rather than reporting
  unknown, and a real source already exists — whoever wires this up later gets a
  confident wrong answer. Delete-or-implement is a decision, not a correction.)
  **4 tests added**, asserting the authorization predicate against compiled SQL
  so it needs no MySQL. General lesson recorded: a restriction applied in the
  owning module must be applied at **every cross-module read of the same rows**.
  Backend **2512 passed, 0 failed**. See dashboard.md. Next: A8 locations &
  kiosk.
- **A8 locations & kiosk ✅** — the kiosk turned out not to use the locations
  module's own display endpoint at all, and both findings follow from that.
  Verified: 6/6 endpoints gated and org-scoped; **PP-3's ASCII display-code
  regex intact**; **no PP-1 recurrence** — `scalar_one_or_none()` on
  `display_code` is safe because the column is globally `unique=True` and the
  generator checks globally, so the constraint actually backs the assumption
  that broke public-portal auth in PP-1.
  **2 fixes applied:** LOC-1 (MED: the authenticated `/locations/{id}/display`
  computed the check-in window as a hardcoded `start - 1 hour`, but the
  canonical window is per-event configurable — FLEXIBLE defaults to **30**
  minutes and STRICT opens at `actual_start_time` — so it opened twice as early
  as the default and ignored STRICT entirely. The clean part: **the sibling
  public endpoint was already fixed**, its test docstring explicitly saying "not
  a hardcoded 1-hour guess" — the correction was applied to one copy of a
  duplicated capability and missed on the other. Now calls
  `EventService._get_check_in_window`.) LOC-2 (MED: `LocationKioskPage` is routed
  **publicly**, so `useTimezone()` had no user and **always** fell back to the
  tablet's own zone — a wall display left on its factory default, commonly UTC,
  showed every event time and check-in window shifted by hours, and the
  department's configured timezone was the one value never consulted, against
  the project's own date/time rule. Added an optional `timezone` to
  `LocationDisplayInfo`, populated from the org; the kiosk prefers it.)
  **1 flagged:** LOC-3 (the authenticated display endpoint has **zero callers** —
  a second implementation of the same capability that had already drifted, which
  is how LOC-1 happened. Delete-or-wire-up is an API-surface decision; it is now
  _correct_ dead code rather than wrong dead code. Second instance of this shape
  in two iterations, after DASH-2.)
  **2 tests added.** LOC-2's extra query broke three existing display tests whose
  `db` stub was a bare `MagicMock`; the stub was **extended**, not loosened, and
  no assertion weakened. Backend **2514 passed, 0 failed**; frontend **2207
  passed**. See locations-kiosk.md. Next: A9 platform ops & data lifecycle
  (last of Tier A).
- **A9 platform ops & data lifecycle ✅ — Tier A complete.** These four services
  are the _implementations_ of controls the module-audit deferred (FIN-4, AH-4,
  CS-8, TR-5, ORU-7), so the job was to verify they're correctly and completely
  wired and reconcile the tracking docs with the code. **Verified good:** the
  shared `assert_different_person` guard is well-built (no-ops on missing ids,
  approve-only, ValueError→400) and correctly wired into all four paths;
  admin-continuity (ORU-7) is comprehensively wired across all five documented
  paths, with the role-edit guard correctly at the **service** layer
  (`role_service.py`) so it covers every caller; data-export is self-scoped by
  construction (every section filters `model.user_id == user.id`, no arbitrary-id
  path), rate-limited, audited; audit-shipping POSTs to an **env-configured**
  URL (no SSRF), HMAC-signed, watermark advances only on 2xx.
  **No code changed** — the controls are sound. **5 doc-accuracy corrections**,
  each verified against code: OPS-1 (AH-4 is fixed unconditionally, docs said
  flagged — noted the single-officer consequence), OPS-2 (CS-8 skills-half fixed
  / attestation-half open, docs said fully open), OPS-3 (FIN-4 approval-chain
  self-approval closed / disbursement still open, docs framed only the open
  half), OPS-4 (**TR-5 looked fixed but is not** — the shared guard is on the
  manual path; the auto-approve branch the finding is actually about spawns a
  credited record with no reviewer, so it stands — clarified rather than
  ticked off), OPS-5 (storefront SoD stays flagged, but recorded two
  non-equivalent fix options). The near-miss on TR-5 is the case for verifying
  over pattern-matching. Corrected `admin-hours.md`, `compliance-skills.md`,
  `training.md`, and two `KNOWN_LIMITATIONS.md` rows. Gate clean (no code
  change); `test_separation_of_duties.py` 8/8 pass. See platform-ops.md.
  **Next: Tier B — B1 medical-screening (second, broader pass over the audited
  27).**
- **B1 medical-screening ✅ (Tier B begins).** Worked the module-audit's three
  open findings plus the broader lens; re-verified (not re-derived) the security
  pass's tenant-isolation/gating/audit/cache conclusions still hold.
  **2 fixes applied:** MS-3 (the create path stored client-supplied
  `user_id`/`prospect_id`/`requirement_id` unvalidated — worse than a generic
  XC-1 because the record holds **PHI**, so a foreign id mis-attributes a medical
  result to the wrong person; now validated via the shared `assert_in_org`, and
  the endpoint gained the missing `ValueError→400` conversion), MS-2 (was filed
  as "incomplete feature" but is a **live UI defect** — the dashboard renders
  `user_name ?? prospect_name ?? 'Unknown'`, so every expiring-screening row
  showed "Unknown"; added a batch `_resolve_names` helper, one org-scoped query
  per entity type, no N+1, org-scoping tested so a name can't cross tenants).
  **1 flagged (unchanged):** MS-1 (four PHI columns still plaintext vs CLAUDE.md's
  encryption claim — migration-shaped, verified no filter relies on plaintext
  matching so the conversion is safe when scheduled). **3 tests added**
  (`TestResolveNames`); pre-existing compliance/expiring tests refocused with an
  autouse stub. Backend **2517 passed, 0 failed**. See medical-screening.md.
  Next: B2 apparatus.
- **B2 apparatus ✅.** Worked the one open finding (AP-1) plus re-verified the
  security pass's 83/83 auth and tenant-isolation conclusions. AP-1 turned out
  partly closed already: `create_maintenance_record` validates its parent,
  `create_operator` was fixed in the zero-trust pass, `create_maintenance_type`
  has no apparatus FK — but **`create_photo` and `create_document` still stored
  the path `apparatus_id` unvalidated**, so a POST to another org's
  `/{apparatus_id}/photos|documents` filed a row against a foreign apparatus.
  **Fixed** both via the shared `assert_in_org` (mirroring `create_operator`) +
  the missing `ValueError→400` on both endpoints — **AP-1 now closed across every
  create path**, and one of the two modules that seeded the XC-1 cross-cutting
  pattern is fully resolved. Also fixed AP-2 (a `== True # noqa` → `.is_(True)`).
  Coverage rests on `test_org_scoping.py` (7/7). Backend **2517 passed, 0
  failed**. See apparatus.md. Next: B3 inventory.
- **B9 membership pipeline ✅.** A sensitive-PII module (DOB, home address,
  background checks, IDs); the security pass had already confirmed tenant
  isolation is solid and XC-3 doesn't occur here, so this pass worked the three
  open findings, weighting the two PII-shaped ones. **3 fixes applied:** MP-5
  (LOW XC-1 integrity: `complete_step`/`create_election_package`/`create_interview`
  stored a client `step_id`/`pipeline_id` unvalidated — `complete_step` would even
  write a `ProspectStepProgress` for a step not in the prospect's pipeline. Steps
  carry no `organization_id`, so each id is now validated against the prospect's
  own org-scoped pipeline steps — a foreign election-package `pipeline_id` via the
  org-scoped `get_pipeline` — rejecting with `ValueError → 400`; no cross-org
  disclosure existed, this is dangling-FK hardening), MP-6 (LOW data-min:
  `update_prospect` wrote plaintext old→new **DOB and home-address** values into
  `ProspectActivityLog.details`, which `GET /activity` returns to any
  `prospective_members.view` user — a sensitive allowlist now logs
  `{"changed": True}`, keeping who/when/what-field without the PII value; the
  non-sensitive fields keep full old→new), MP-7 (LOW disclosure/UX: `POST
/prospects` returned the archived match's `name`/`email`/**`user_id`** +
  `reactivate_url` in the 409 body while the sibling `/check-existing`
  deliberately strips to `status`+`match_type`. The kicker: the frontend never
  read the structured fields **and** the dict `detail` mis-rendered as
  `[object Object]` — so returning a plain-string message dropped the `user_id`
  leak _and_ fixed the broken toast in one change). **1 flagged:** whether the
  409 message should name the archived member at all (same disclosure
  `/check-existing` avoids — a product call), recorded in `KNOWN_LIMITATIONS.md`.
  Gate: flake8/black clean on both files; `test_membership_pipeline_flow` +
  `test_integrations_webhook_advance` 5 passed / 12 DB-fixture errors (no MySQL),
  no logic failures; all existing `complete_step` tests pass valid in-pipeline
  steps so the MP-5 guards don't affect them. See membership-pipeline.md. Next:
  B10 messaging & communications.
- **B10 messaging & communications ✅.** The security pass had already proven the
  module's crux — audience targeting can't cross org boundaries, because the
  single delivery/stats choke point `_targeted_users` loads candidates
  `WHERE organization_id == message.org`, so a foreign member id/role matches
  nobody. Re-verified against `_is_targeted` and the read/ack gate
  `_visible_message_or_none`; still holds. **1 fix applied:** MSG-2 (LOW XC-1
  defense-in-depth: `create_message`/`update_message` stored client
  `target_member_ids`/`target_roles` verbatim — not exploitable for delivery, but
  it persisted garbage/foreign ids. New `_validate_targeting` rejects any member
  id not in the org and any role entry that isn't a role id/name in the org —
  rename-safe, matching `_is_targeted`; `Role.organization_id` is NOT NULL so no
  cross-org system roles to special-case. Only request-supplied values are
  checked, so a legacy stored role name is never re-validated on an unrelated
  edit. The compose form's pickers only ever send the org's own role/member ids,
  so no legitimate-flow impact). **1 noted (by design):** MSG-3 (test-email to a
  client-supplied address — re-verified `settings.manage`-gated and sender-logged;
  a rate-limit is future-dev). **Cleanup:** removed three `== True  # noqa: E712`
  suppressions in favor of `.is_(True)` (the AP-2 fix, honoring Pitfall #10).
  **5 tests added** (`TestValidateTargeting`): in-org pass, foreign-member reject,
  role id+rename pass, foreign-role reject, empty-lists-no-query;
  `test_messaging_service.py` **36 passed** (was 31), no DB needed. flake8/black
  clean. See messaging.md. Next: B11 notifications.
- **B11 notifications ✅.** The prior audit had **no open findings** and rated the
  IDOR/user-scoping "exemplary," so this pass re-verified a sample (the `/my/*`
  recipient-scoping, the documented optional-`user_id` split in `mark_as_read`,
  and that `create_rule`/`update_rule` mass-assignment isn't reachable — the
  create/update schemas expose no `id`/`organization_id`/`created_by`) and applied
  the broader lens. **1 new fix:** NOTIF-2 (LOW info-disclosure: all six mutating
  service methods returned raw `str(e)` on failure, which the endpoints
  interpolated into the response detail — so a DB `IntegrityError`/
  `OperationalError` leaked SQL/column names to the client, and the real
  exception was swallowed with no ERROR log. Switched all six to
  `safe_error_detail(e)` — generic client message + server-side logging — the
  project standard, same class as SF-2). **Cleanup:** removed five
  `== True`/`== False  # noqa: E712` suppressions in favor of
  `.is_(True)`/`.is_(False)` (AP-2 pattern). **2 tests added**
  (`TestErrorSanitization`), 17 passed across the non-DB notification test files.
  NOTIF-1 re-verified fixed. flake8/black clean. See notifications.md. Next: B12
  integrations.
- **B12 integrations ✅.** The security pass had already hardened the external
  surfaces (send-time SSRF re-validation, OAuth state, inbound-webhook HMAC
  fail-closed, no secret exposure) — re-confirmed, not re-derived. **1 fix
  applied:** INT-4 (MED data-integrity: `_validate_config` returned
  `schema_cls(**config).model_dump()`, re-emitting every field at its default,
  which connect/update then merged over the stored config — so a partial PATCH
  silently reset omitted fields to defaults. A Salesforce `match_strategy`
  reverting from `email_lastname` to `email` — which _adopts_ pre-existing
  Contacts — is a real regression; and empty secret-named defaults leaked into
  public config. Fixed with `model_dump(exclude_unset=True)`: only supplied keys
  emitted, omitted keys keep their stored value via the merge; verified safe
  because every service reads config via `.get(key, default)` with matching
  defaults and construction still enforces required fields). **2 flagged
  (unchanged):** INT-3 (list/get reads on bare `get_current_user` — needs a
  dedicated `integrations.view` permission because the list is consumed
  cross-module under other permissions; recorded in KNOWN_LIMITATIONS), INT-5
  (uninvoked `KNOWN_WEBHOOK_DOMAINS` allowlist + unused `request` params —
  cosmetic/behavior-change, batched for later). **1 regression test added**
  (`test_omitted_fields_not_reemitted`); `test_integrations_security` 50 passed,
  `test_integration_services`+`test_salesforce_sync` 88 passed. flake8/black
  clean. See integrations.md. Next: B13 forms.
- **B13 forms ✅.** The HIGH cross-org integration writes (FORM-1/2) were already
  closed; the public-submission surface (slug regex, rate limits, honeypot,
  stored-XSS escaping) re-confirmed. **2 fixes applied:** FORM-7 (LOW-MED, newly
  found: 14 service methods returned raw `str(e)` which the endpoints surface as
  `HTTPException(detail=error)` — on the **public unauthenticated** submit path
  this leaked SQL/column names to anonymous callers, a worse NOTIF-2/SF-2.
  Swept all 14 client-facing tuple returns to `safe_error_detail(e)`; the 5
  remaining `str(e)` are internal processor dicts `_process_integrations` never
  returns to the client), FORM-6 (required-field check was presence-only — a key
  holding `""`/whitespace/`[]` satisfied "required"; new `_is_empty_value` helper
  rejects those while keeping `0`/`False` valid for number/boolean fields, applied
  to both submit paths). **2 flagged:** FORM-5 (require_authentication /
  allow_multiple_submissions not enforced — product decision, KNOWN_LIMITATIONS),
  FORM-4 (definition text unescaped — explicitly NOT fixed by escape-at-storage,
  which would double-escape the text-rendered labels; wants CSP/render-time). **9
  unit tests added** (`TestIsEmptyValue`, DB-free). flake8/black clean. See
  forms.md. Next: B14 grants & fundraising.
- **B14 grants & fundraising ✅.** The CRITICAL/HIGH cross-tenant financial
  corruption (GF-1/2/4 — unvalidated FKs feeding recompute-writes and read-leaks)
  was already closed; re-confirmed. **1 fix applied:** GF-6 (MED XC-1: five write
  paths stored client FKs unvalidated — `create/update_pledge` (campaign_id,
  donor_id), `create/update_fundraising_event` (campaign_id, `event_id` →
  calendar Event), `create/update_application` (linked_campaign_id, assigned_to,
  approved_by). Stored-only/dangling, no recompute-write or read-leak, but the
  standard XC-1 shape. Pledge/event FKs validated via the module's local
  `_entity_in_org`; application FKs via the **shared** `assert_in_org`
  (`allow_none=True`) — the CROSS-CUTTING-recommended path. All raise ValueError →
  400, no cross-tenant existence oracle). **3 flagged (unchanged, product
  decisions):** GF-7 (no grant state machine / overspend guard — `amount_remaining`
  can go negative, awarded→active→awarded regenerates duplicate compliance tasks),
  GF-8 (`is_anonymous` never enforced in responses), GF-9 (float money math /
  unbounded amounts / donor-PII gate breadth) — GF-7/8 mirrored to
  KNOWN_LIMITATIONS. **8 unit tests added** across both services; 40 passed.
  flake8/black clean. See grants-fundraising.md. Next: B15 admin-hours.
- **B15 admin-hours ✅.** A clean module — AH-1 (self-credit), AH-2 (cross-tenant
  stale-session mutation), AH-3, AH-4 (SoD via the shared `assert_different_person`)
  already fixed and re-confirmed, along with the time-integrity guarantees
  (server-computed duration, no member edit/delete, no impersonation). **1 fix
  applied:** AH-5 (LOW DiD: three internal queries filtered a narrower key than
  `organization_id` — `_get_active_session`/`get_active_session` (+ its category
  read), `_check_overlap`, and `delete_category`'s active-session count. None
  exploitable (each constrained by an org-verified parent or one-org-per-user),
  but not uniform with the org-scope-everything standard. Threaded
  `organization_id` through all three; endpoint passes
  `current_user.organization_id`). **2 compiled-SQL regression tests added**
  (`TestOrgScopedQueries`); 19 passed. flake8/black clean. See admin-hours.md.
  Next: B16 reports & analytics.
- **B16 reports & analytics ✅.** The #1 reporting risk — cross-org aggregate
  leakage — was already closed (RPT-1) and re-confirmed, along with "platform
  analytics is actually per-org" and the no-injection posture. **3 fixes
  applied:** RPT-4 (LOW: `_generate_annual_training` compared `organization_id`
  as a raw UUID vs `str()` everywhere else — dialect-fragile; normalized both),
  RPT-5a (LOW correctness: `completion_rate = completed/len(records)` but the
  numerator only counts tracked (active, non-exempt) members' records while the
  denominator included departed/exempt members' records — skewed low; now divides
  by `counted_records`), RPT-5b (LOW correctness: `department_overview.total_checkins`
  counted all-time while every sibling metric is period-bounded; now joins Event
  and filters the period). **2 flagged:** RPT-3 (member/applicant PII at
  `reports.view` — permission-granularity policy, KNOWN_LIMITATIONS), RPT-5c
  (inventory `float()` → FIN-7; apparatus `last_inspection_date` hardcoded None —
  incomplete feature). **Cleanup:** swept all 14 `== True/False # noqa: E712`
  suppressions (incl. one in a `case()`) to `.is_(...)`. **1 regression test
  added** (`TestTrainingSummaryCompletionRate`); 11 passed. flake8/black clean.
  See reports-analytics.md. Next: B17 events.
- **B17 events ✅.** The heavy surfaces (public event-request intake, attachment
  upload/download, RSVP integrity, tenant isolation) were solid; re-confirmed
  EV-1–4. **2 fixes applied:** EV-6 (LOW: `create_or_update_rsvp` blocked
  cancelled + deadline but not draft or ended events — a member who knew a draft's
  id could RSVP pre-publication, and an ended event with no deadline still
  accepted RSVPs. Now rejects `is_draft` and past `end_datetime`; `end_datetime`
  is non-null so it's the unambiguous "over" gate, leaving ongoing events to
  check-in), EV-7 (LOW crash: `send_template_email` did `str.replace`/`html.escape`
  on raw context values — a `None` base value like a missing `contact_name` raised
  TypeError → 500 on an `events.manage` action; now str-coerces each value). **1
  flagged:** EV-5 (public intake has no per-org opt-in + weaker anti-spam than
  forms — feature+config, KNOWN_LIMITATIONS). **Cleanup:** swept all 8 E712
  suppressions in `event_service.py`. **2 regression tests added** (draft + ended
  rejection); `_event` mock factory extended (not weakened) with
  `is_draft`/`end_datetime`; 15 passed. flake8/black clean. Also noted (not fixed):
  `send_template_email` escapes the logo img so `{{organization_logo_img}}`
  wouldn't render — a template-rendering behavior change left for future. See
  events.md. Next: B18 training.
- **B18 training ✅.** The largest module (154 endpoints, ~13 services); TR-1–3
  (PHI/record/user-mapping leaks) already fixed and re-confirmed. Focused on the
  TR-6 external-training FKs and found the audit had **under-rated** one: **1 live
  cross-org leak fixed** — `update_category_mapping` stored a client
  `internal_category_id` unchecked and the list/update enrichment lookups read
  `TrainingCategory.name` by that id with **no org filter**, so a `training.manage`
  user could map to a foreign org's category and read its name back (the TR-3
  shape, for categories — a real read leak, not just a dangling FK). Fixed:
  validate in-org on write + org-scope both enrichment reads. Also validated
  `provider.default_category_id` in-org on create/update (attributes imports at
  sync time). **Spot-check resolved:** `training_enhancement_service` by-id methods
  all filter `organization_id` — confirmed. **2 flagged (product/config):** TR-5
  (auto-approve submission branch spawns a COMPLETED self-credit record with no
  reviewer — the manual path's SoD guard doesn't apply; KNOWN_LIMITATIONS), TR-4
  (`year` default semantics). TR-6 residual (backstopped source_provider_id /
  bulk_enroll / sync re-fetch; `_decrypt_field` fail-closed after CI-5) stays
  flagged. **Cleanup:** swept 5 E712 in `external_training.py`. **2 endpoint-level
  regression tests added**; `test_training` 84 + new 2 passed. flake8/black clean.
  See training.md. Next: B19 scheduling.
- **B19 scheduling ✅.** SCH-1–4 (self-escalation, self-signup guards, generation
  DoS, `shift_officer_id`/hours-report) already fixed and re-confirmed. **1 fix
  applied:** SCH-6 — the real gap was `finalize_shift` creating a `ShiftAttendance`
  row from a client-supplied `manual_hours[].user_id` with no in-org check (a
  foreign user credited hours on this org's shift); now validated via
  `_user_in_org`. Also validated `apparatus_id` in-org on create/update shift
  (DiD — was backstopped). **Two phantom findings ruled out by verification:** the
  manual `hours` value is _already_ bounded at the schema (`Field(gt=0, le=48)`),
  and the service's ~15 `str(e)` returns are _not_ a live leak because every
  endpoint wraps them in `_safe_detail → safe_error_detail` (contrast
  NOTIF-2/FORM-7 where the raw string reached the client). `station_id` is an
  unwired placeholder; `template_id` isn't a Shift field. **1 flagged:** SCH-5
  (swap accept-path re-validation + approver-identity — a workflow design change,
  KNOWN_LIMITATIONS). **2 regression tests added** (foreign apparatus, foreign
  manual-hours user); DB suite unchanged (no-MySQL). flake8/black clean. See
  scheduling.md. Next: B20 finance.
- **B20 finance ✅ (clean-module verification).** One of the best-hardened modules
  — the money-corruption/PII paths (FIN-1 CRITICAL budget corruption, FIN-2, FIN-3
  dues, FIN-6 dues idempotency) are closed; re-confirmed `_validate_finance_fks`
  wired into all 7 create/update paths, the org-scoped budget write-helpers, the
  `dues_payments` ledger, and `approve_step`'s `assert_different_person` guard. **No
  new code-level security finding.** The one noted DiD gap — `get_approval_records`/
  `get_current_pending_step` querying `ApprovalStepRecord` without an org filter —
  re-verified **not live** (all 7 call sites pass an already-org-resolved
  entity_id) and **deliberately not threaded**: adding `org_id` through 4 methods +
  7 call sites on the critical money-approval path is regression risk for zero live
  benefit. **Flagged (unchanged, product/behavior):** FIN-4 (`finance.disburse`
  SoD), FIN-5 (view scoping), FIN-7 residual (float→Decimal, bounded export,
  overspend guard) — all already in KNOWN_LIMITATIONS. **Cleanup:** swept 2 E712 in
  `finance_service.py`. Tests: 19 pure unit tests pass (30 DB-fixture errors, no
  MySQL). flake8/black clean. See finance.md. Next: B21 orgs, roles & users.
- **B21 orgs, roles & users ✅.** The privilege-management surface; ORU-1–6, ORU-8,
  ORU-9 already fixed and re-confirmed. **1 fix applied:** ORU-7a (MED privilege
  sabotage: `_enforce_permission_grant_ceiling` on `update_role` only validated
  the _new_ permission list and early-returns on `[]`, so a privileged-but-not-`*`
  caller — e.g. a Fire Chief — could set the `*` System Owner role's permissions to
  `[]` or downgrade it to their subset, gutting the tenant's wildcard admin. New
  `_enforce_role_edit_ceiling` requires the caller's ceiling to cover the role's
  **current** permissions when changing them — you can't edit a role more
  privileged than you could create; the attempt is reported to security
  monitoring). **1 doc-drift correction:** ORU-7b (last-admin lockout) is **already
  fixed** — `assert_role_change_retains_administrator` recounts the org and blocks
  removing the last `members.manage` holder, wired into update/delete role. **1
  flagged:** ORU-7c (org-wide `member` role mass-escalation — intended-but-sharp,
  KNOWN_LIMITATIONS). **3 unit tests added** (`TestRoleEditCeiling`); role tests
  28 passed. flake8/black clean. See orgs-roles-users.md. Next: B22 compliance &
  skills.
- **B22 compliance & skills ✅.** The PHI-adjacent surface; CS-1–7 and the CS-8
  skills self-cert (`assert_different_person`) already fixed and re-confirmed. **1
  fix applied:** CS-9 officer #6 (LOW latent: `get_iso_readiness` compared
  `record.user_id` against a set of `str(id)` and keyed `member_hours` by those
  strings — works today because `TrainingRecord.user_id` is `String(36)`, but a
  UUID-typed value would silently drop that member's hours from the whole
  ISO/FSRS readiness computation. Normalized `str(record.user_id)` at both sites —
  the ORU-6/RPT-4 pattern; behavior-neutral today, robust to type drift). **Verified
  (phantom concern ruled out):** CS-8 attestation `compliance_percentage` is
  **already** schema-bounded (`Field(ge=0, le=100)`), so only the server-side
  recompute / dual-control half remains (behavior change, deferred). **Flagged
  (unchanged):** CS-8 attestation SoD, CS-9 monthly windowing (feature) + recipient
  allow-list (policy) — all already in KNOWN_LIMITATIONS/module-audit. **Cleanup:**
  swept 4 E712 in `compliance_officer_service.py`. **1 regression test added**
  (`test_iso_readiness_user_scoping`); 96 passed. flake8/black clean. See
  compliance-skills.md. Next: B23 security, audit & IP.
- **B23 security, audit & IP ✅.** An exhaustively-hardened surface (red-team +
  iteration-23 closed SEC-1–9). **1 fix applied:** SEC-2 residual (MED: audit-chain
  **tail-truncation** was undetectable — the genesis anchor catches deleting the
  oldest rows, but deleting the newest rows leaves a chain still consistent and
  anchored to genesis, so `verify_integrity` returned `verified: True` for a
  truncated tail. Now, on a full-chain verify, it cross-checks the chain's last id
  against the newest non-archival `AuditLogCheckpoint` — a checkpoint attests
  entries existed up to its `last_log_id`, so a chain ending before that is
  reported `"Chain tail truncated"`. Archival checkpoints excluded (they purge the
  old head, not the tail) → no false positive on retention or on an append-only
  chain. To truncate undetectably an attacker must now also rewrite the checkpoint,
  which can be attested out of band). **2 regression tests added**
  (`test_audit_hash_chain` 10 passed). All SEC-1–9 re-confirmed. flake8/black clean.
  See security-audit-ip.md. Next: B24 core infra.
- **B24 core infra ✅.** The crypto/auth/config foundation is strong (CI-1–8 fixed,
  re-confirmed). **1 fix applied:** CI-10 cache `clear_pattern` — an unused
  wildcard-delete footgun (no callers in source or tests) that let a future caller
  wipe swaths of Redis keys; removed (with a pointer to a namespaced replacement).
  **2 doc-drift corrections (both already fixed since the audit):** CI-5 — field
  encryption is now **AES-256-GCM** (`$gcm2$`, AEAD) with `reencrypt_to_aesgcm.py`
  backfilling legacy Fernet, so the "switching needs re-encryption — flagged" note
  no longer stands; CI-10 crypto#3 — the KDF is now **600k PBKDF2** iterations
  (`$gcm2$`), the 100k `$gcm1$` path read-only. Corrected core-infra.md +
  KNOWN_LIMITATIONS. **Flagged (unchanged, ops/behavior/migration):** CI-9 (TLS
  CRITICAL, `optimize_image` fail-open, Redis `CERT_NONE`), CI-10 residual (cache
  namespacing, MFA recovery-code entropy, CI-4 full fail-closed decrypt). cache
  tests 8 passed. flake8/black clean. See core-infra.md. Next: B25 onboarding.
- **B25 onboarding ✅.** The two catastrophic scenarios (post-completion reset,
  second owner) are blocked; ONB-1–6 re-confirmed. **1 fix applied:** ONB-8
  `/status` disclosure (LOW: the unauthenticated `GET /onboarding/status` returned
  the org name + setup progress even post-completion, leaking the department name
  off a provisioned instance to any anonymous caller. The only consumer,
  `LoginPage`, reads just `needs_onboarding` — so once `is_completed`, `/status`
  now returns the minimal response with `organization_name=None` and empty
  progress; the in-progress branch the wizard resumes from is unchanged). **Flagged
  (unchanged, product/robustness):** ONB-7 (role editor accepts client
  permissions/priority/system-flag — product decision, KNOWN_LIMITATIONS), ONB-8
  residual (reset re-auth, `reset_initiated` audit durability, template
  mass-assignment guard). **2 tests added** (`test_onboarding_status_disclosure`);
  8 onboarding non-DB tests pass. flake8/black clean. See onboarding.md. Next: B26
  public-portal.
- **B26 public-portal ✅ (clean-module verification).** The unauthenticated surface
  is well-hardened — PP-1–5 fixed, PP-7 mostly; re-confirmed auth/tenant-isolation/
  data-minimization/rate-limit-fail-closed. **No new code-level finding.** Added
  nuance to PP-6's deferred app-status-token-hashing: the token is _re-read_ to
  rebuild the status-check URL (emails + the status response), so it can't be
  hash-only — hashing at rest needs a two-column design (`status_token_hash` for
  lookup + the token encrypted for re-display) + backfill. Confirms the
  schema-change deferral; the naive "hash it" would break every status link.
  **Flagged (unchanged):** PP-6 (Redis limiter + token-at-rest — infra/schema,
  now in KNOWN_LIMITATIONS), PP-7 residual (nested-address whitelist, display-code
  lockout — accepted design limits). **Cleanup:** swept 4 E712 in `portal.py`.
  `test_public_portal_security` + `test_public_display` 21 passed. flake8/black
  clean. See public-portal.md. Next: B27 frontend shared (final Tier B item).
- **B27 frontend shared ✅ — Tier B complete.** The shared frontend layer had **no
  prior audit** (deferred here), so this was a security-first survey plus the
  correctness lens. **Verified good:** no stored-XSS in the shared render helpers
  (`simpleMarkdown` uses `React.createElement` + scheme-allowlisted links;
  `LinkifiedText` emits text nodes + `https?://`-only hrefs — the two
  `dangerouslySetInnerHTML` grep hits are comments saying they _don't_ use it); the
  HIPAA `UNCACHEABLE_PREFIXES` list (57 entries) is thorough and rationale-commented;
  auth plumbing matches the documented model (`withCredentials` + CSRF double-submit
  - shared-`refreshPromise` refresh; only `has_session` in localStorage). **1 fix
    applied:** FE-1 (LOW/MED: `toAppError` — used by every store/async handler —
    rendered a structured **object** `detail` as `[object Object]` in toasts because it
    only handled string + 422-array details; added an object-detail branch extracting
    `detail.message`. Generalizes the one-off MP-7 repair to the whole class). **2
    frontend regression tests added**; `errorHandling.test.ts` 34 passed; tsc + eslint
    clean. See frontend-shared.md.

---

## 🏁 Pass 1 complete (2026-08-06)

All 36 features reviewed in pass 1: **Tier A (A1–A9)** + **Tier B (B1–B27)**.
Every iteration applied only verified/safe fixes, flagged product/behavior/schema
decisions in `KNOWN_LIMITATIONS.md`, added regression tests, and passed the
completion gate (flake8/black/tsc/eslint; DB-backed tests are the known no-MySQL
sandbox limit).

## 🔄 Pass 2 opened (2026-08-06)

At the owner's direction ("continue with the next review items"), Tier B was reset
to ⬜ for a second full pass. Pass 2 starts from pass-1's landed fixes: re-verify
they still hold, and widen the lens for anything the first pass flagged-not-fixed or
didn't reach. Tier A remains ✅ (never-reviewed surfaces already covered once; not
re-run unless directed).

### Pass 2 log

- **B1 medical-screening ✅ (pass 2).** Re-verified pass-1: MS-3 create-path FK
  validation intact and **not bypassable via update** (`ScreeningRecordUpdate`
  omits the FK fields); MS-2 `_resolve_names` org-scoping intact; MS-1 (PHI
  plaintext) still stands, migration-shaped. **1 fix applied:** MS2-4 (MED, live UI
  defect — the same class as MS-2 on the path pass 1 didn't cover): the record
  list/detail responses (`GET /records`, `/records/{id}`, `POST`/`PUT /records`)
  declare `user_name`/`prospect_name`/`reviewer_name`/`requirement_name` but the
  service returned the raw ORM row, which has none of them — so every row on the
  **Records tab** rendered "Unknown". New `attach_record_names` reuses the MS-2
  `_resolve_names` helper (one org-scoped batch per entity type; reviewer folded
  into the user lookup), wired into all four record endpoints, enriching only the
  paged slice. **3 tests added** (`TestAttachRecordNames`); 22 medical-screening
  tests pass. Gate: flake8/black clean; no frontend change (the types already
  declare the fields and the UI already reads them — the backend now honors the
  existing contract). See medical-screening.md → Pass 2. Next: B2 apparatus.
- **B2 apparatus ✅ (pass 2).** Re-verified pass-1 (AP-1 create-path FK validation
  and AP-2 `.is_(True)` intact), then applied the B1 lesson across every
  FK-accepting update method. **1 fix applied:** AP2-1 (MED cross-tenant read
  leak): the create/change paths validate their client FKs in-org, but the
  matching **update** methods blindly `setattr`'d them — and each FK is
  eager-loaded into a response relationship, so a foreign id set via update is
  projected back, leaking the other org's row. Closed on `update_apparatus`
  (`apparatus_type_id`/`status_id`/`primary_station_id` — the last also
  unvalidated on create, so `create_apparatus` gained a `Location` check too;
  `status_id` was additionally being copied into the status-history audit trail
  unvalidated), `update_operator` (`evoc_level_id`), and `update_maintenance_record`
  (`maintenance_type_id`), each reusing the create path's own validator. **1
  flagged:** AP2-2 (LOW: the non-projected dangling FKs — `required_evoc_level_id`,
  maintenance `component_id`/`service_provider_id`, component-note
  `service_provider_id` — unvalidated on both paths but not read back
  cross-tenant; recommend a DiD sweep). MS2-4 class checked and absent here
  (responses project via eager-loaded relationships, not blank scalar fields).
  **6 tests added** (`test_apparatus_service.py`, the module's first service test
  file); 13 pass with `test_org_scoping.py`. Gate: flake8/black clean (black
  rewrapped the new guards); no frontend change. See apparatus.md → Pass 2. Next:
  B3 inventory.
- **B3 inventory ✅ (pass 2).** Re-verified pass-1 (INV-3/INV-5/INV-6 intact), then
  took the flagged INV-4 XC-1 sweep through the B1/B2 lens: which FK sites are
  projected into a response (real leak) vs dangling-only? **1 fix applied:** INV2-1
  (MED cross-tenant PII leak): `assign_item_to_user`/`checkout_item`/`issue_from_pool`
  (and `issue_kit_to_member` via delegation) org-validated the _item_ but stored a
  client `user_id` unchecked — and while the item response only exposes the id
  (pass 1's check), the assignment/checkout/issuance/**charge** listings format the
  member **name** from the record's eager-loaded `user` (`_format_user_name` at
  service 3016/3071/3121/3557), so a foreign `user_id` leaks another org's member
  name. Closed with `is_in_org(User, …)` on all four paths (chosen over
  `assert_in_org` to fit the `(None, "message")` return contract). **2 flagged:**
  INV-4 remainder narrowed to the dangling-FK-only set (category/location/storage
  ids — verified not projected by name, integrity-only), and INV2-2 (~55 `# noqa:
E712` suppressions — suppressed/clean, a 55-line sweep deferred to its own commit
  to avoid swamping the security fix). **5 tests added** (`TestMemberOrgValidation`);
  65/65 inventory-service tests pass (existing ones use a single `return_value`
  mock so the added lookup returns truthy and they're unaffected). Gate:
  flake8/black/tsc clean; no frontend change. See inventory.md → Pass 2. Next: B4
  facilities.
- **B4 facilities ✅ (pass 2).** Re-verified pass-1 (FAC-3/FAC-2b/FAC-4), then
  applied the B2 update-bypass lens to **every** FK-bearing update method — and
  corrected a pass-1 overclaim. **1 fix applied:** FAC2-1 (LOW→MED): pass 1 said
  FAC-3 was "closed in full," but its scope was the create-FK cluster + 3 updates;
  the other ~10 sub-entity update methods (utility-account, access-key, room,
  emergency-contact, shutoff, occupant, capital-project, insurance-policy,
  compliance-checklist on `facility_id`; compliance-item on `checklist_id`)
  reassign their parent FK through the blind `_apply_updates` setattr with no
  in-org check, though every create path validates it. `update_room` even silently
  dropped its linked-Location sync on a foreign facility (INV-3-style). Integrity
  only — **verified not a disclosure** (no sub-entity response projects the
  parent's name; `.facility` is never eager-loaded). Fixed with a shared
  `_assert_facility_in_org` helper (pass 1's recommended DRY) mirroring each
  create, wired into all 10 paths; endpoints already convert `ValueError → 400`.
  **A wrong guard on `update_utility_reading` (references a `utility_account_id`
  the Update schema doesn't expose → would `AttributeError`) was caught by the new
  test and removed** — the case for testing against the real schema. **9 tests
  added** (`test_facilities_service.py`, the module's first service test file);
  9 + org-scoping 7 pass (onboarding DB tests are the no-MySQL sandbox limit).
  Gate: flake8/black/tsc clean; no frontend change. See facilities.md → Pass 2.
  Next: B5 elections.
- **B5 elections ✅ (pass 2) — clean-module verification, no code change.** Ran the
  most-audited module's FK surface through the four productive pass-2 lenses; all
  clean. **Update-bypass not present:** `CandidateUpdate` exposes no FK fields, so
  the blind setattr in `update_candidate` can't reassign `user_id`/`election_id`
  (create validates `user_id`). **Projection read-leak not present:**
  `CandidateResponse` is scalar-only, no `User` eager-load. **MS2-4 not present:**
  the manual-ballot batch listing correctly batch-resolves recorder/attestor/
  candidate names (service 3298/3318-3326) — the pattern done right. **Newer
  FK-input paths validate:** `create_nomination` requires the nominee be an active
  in-org member (2800-2808); `merge_write_in_candidates` resolves ids under an
  org-scoped election so foreign ids fall out as missing (3546-3554). One noted
  nit (not fixed, per INV2-2): ~31 E712 suppressions in `election_service.py` — a
  pure-style sweep on the hash-chain/forensics file isn't worth the churn here. No
  code changed; verifications are the deliverable (same shape as B20/B26). See
  elections.md → Pass 2. Next: B6 meetings & minutes.
- **B6 meetings & minutes ✅ (pass 2).** Re-verified pass-1 (MM-4/MM-3-frontend/
  DASH-1 consistency), then chased the module's distinctive risk — the
  executive-session read restriction — across **every** minutes reader, not just
  the four surfaces it already covers. **1 fix applied:** MM2-1 (MED, the DASH-1
  shape in another module): `DocumentService.publish_minutes` (`POST
/minutes/{id}/publish`, `minutes.manage`) rendered the full minutes body into a
  Document in the shared meeting-minutes folder, checking `status == APPROVED` but
  **not** `meeting_type` — and every documents read gates on the far broader
  `documents.view`, so publishing an approved **executive** session exposed its
  body (discipline/termination/legal) to members who get a 404 on the minutes
  endpoints themselves. Fixed by refusing executive-session minutes in
  `publish_minutes` (`ValueError → 400`), enforcing the already-decided restriction
  at the leaking path (same disposition as DASH-1). CHANGELOG + KNOWN_LIMITATIONS
  updated (the deliberate "share executive to a restricted audience" flow is the
  same build as the deferred `minutes.view_executive` tier). Verified **not** a
  leak: the reports `open_from_minutes` figure is count-only (no content),
  `quorum_service` reads minutes for quorum math only. **3 tests added**
  (`TestPublishMinutesExecutiveGuard`); 36 documents/minutes/org-scoping tests
  pass. Gate: flake8/black/tsc clean. See meetings-minutes.md → Pass 2. Next: B7
  equipment-check.
- **B7 equipment-check ✅ (pass 2).** Re-verified pass-1 (EC-1…EC-11), then applied
  the update-bypass lens to the template CRUD — create/clone validate the
  apparatus in-org, the shared update `setattr` loop did not. **2 fixes applied:**
  EC2-1 (MED read leak): `update_template` re-parented to a foreign `apparatus_id`
  (exposed by `EquipmentCheckTemplateUpdate`, not in `PROTECTED_FIELDS`), and the
  checklist/supply listings resolved it to an apparatus **name** via an unscoped
  lookup — so another org's apparatus name read back. Fixed both layers (validate
  the reassigned id via `is_in_org` + org-scope the two name lookups), and added
  the missing `ValueError → 400` to the `update_template`/`update_item` endpoints
  (latent 500, the MM-1 class). EC2-2 (MED cross-org **write**): `update_item`
  re-parented via `compartment_id` with no check — and a check item is org-scoped
  only via `compartment → template`, so a foreign `compartment_id` transfers the
  item (with the caller's content) into another org's checklist. Fixed via the
  org-scoped `_get_compartment`. **1 flagged:** EC2-3 (LOW: `inventory_item_id`/
  `equipment_id`/`parent_compartment_id` on the same loops — dangling-only, not
  projected, not org-moving; DiD sweep). EC-7 residual (submit on bare auth)
  re-confirmed intra-org, left as the owner call. **8 tests added**
  (`test_equipment_check_service.py`); 21 pass with org-scoping. Gate:
  flake8/black/tsc clean; no frontend change. See equipment-check.md → Pass 2.
  Next: B8 documents.
- **B8 documents ✅ (pass 2).** Re-verified pass-1 (DOC-1/2/3/6). Pass 1 had noted
  `uploader_name`/`folder_name` on `DocumentResponse` as "never populated" and
  framed the fix as _remove or populate_; the B1/MS2-4 lens resolves it — the
  frontend renders it, so populate. **1 fix applied:** DOC2-1 (LOW→MED live UI
  defect): `get_documents`/`get_document_by_id` return the raw ORM row, so
  `uploader_name` always serialized null and `DocumentsPage.tsx:423`'s "Uploaded
  by …" attribution **never appeared** (degrades to blank, not "Unknown" — why it
  survived to pass 2). New `attach_document_names` helper (MS2-4 pattern)
  batch-resolves uploader (`uploaded_by`→User) and folder (`folder_id`→
  DocumentFolder) names, org-scoped, wired into all four response paths (list, get,
  upload, update). **3 tests added** (`TestAttachDocumentNames`); 39
  documents/org-scoping tests pass. CHANGELOG updated (attribution now shows).
  DOC-4/DOC-5 remain flagged product decisions (unchanged). Gate: flake8/black/tsc
  clean. See documents.md → Pass 2. **Next: B9 membership pipeline** — over halfway
  through Tier B pass 2.
- **BXC cross-cutting sweep (2026-08-06, at the owner's direction, in place of B9).**
  After B1–B8 kept surfacing the same two root causes, ran a targeted
  cross-cutting sweep across the _remaining_ modules for both at once (like the
  AXC-1 IP sweep): **BXC-1** — blind `setattr`-over-`model_dump` update loops that
  reassign a client FK without re-validating it in-org (classified read-leak /
  cross-org-write / dangling); **BXC-2** — response schemas declaring `*_name`
  enrichment fields the service never populates (classified rendered / not
  rendered). Discovery fanned out over 5 parallel readers; findings verified and
  the high-severity ones fixed inline. See `CROSS-CUTTING.md` → BXC. (B9 membership
  pipeline remains the next module iteration.) **Result — 3 fixed, 2 deferred,
  batch flagged:** BXC-1 read-leak — events `update_future_events` didn't validate
  a reassigned `location_id` (which projects as `location_name`) while
  `update_event`/`create_event` do → foreign location name leaked across the
  series; **fixed**. BXC-2 reliability — notifications `rule_name` property read an
  un-eager `rule` relationship → `MissingGreenlet`/500 on the logs list for any
  rule-triggered entry; **fixed** (`rule` now `lazy="joined"` like `recipient`).
  BXC-2 rendered — meetings `MeetingResponse.creator_name` never populated
  ("Created by" never showed); **fixed** (B6 already done, so fixed here). Two
  rendered name defects **deferred** to their imminent module slots: membership
  `pipeline_name` (B9, next) and the two training ones (B18). **Batch flagged**
  (DiD, no disclosure): ~18 dangling-only FK reassignments (training/events/
  scheduling/meetings/evoc/membership/forms/finance — finance's money-critical
  `budget_id` verified validated) + the cosmetic unpopulated-name set. grants/
  fundraising/storefront/admin-hours and ~14 other modules verified clean on both.
  **9 tests added** across events/notifications/meetings; gate flake8/black/tsc
  clean.
- **B9 membership pipeline ✅ (pass 2).** Resolved the two items the BXC sweep
  pre-flagged for this module. **2 fixes applied:** MP2-1 (LOW→MED live UI defect):
  `ProspectResponse.pipeline_name` was built only on the list path, so the
  applicant **detail/interview** view (which renders it) always showed a blank
  "Pipeline:" line — fixed at the `get_prospect` choke point (every detail/create/
  update/advance/regress path returns through it; the pipeline relationship is
  already eager-loaded). MP2-2 (LOW XC-1): `referred_by` (a User FK exposed by
  `ProspectUpdate`) was reassignable unvalidated — the protected set listed the
  relationship name `referrer`, not the column — now validated in-org via
  `is_in_org(User, …)` on both create and update, closing one entry from the BXC-1
  dangling batch. **Latent 500 corrected (MM-1 class):** neither the create nor
  update prospect endpoint wrapped `ValueError`, so MP-2's existing "Invalid
  pipeline" guard was 500-ing instead of 400 — both now convert `ValueError → 400`.
  **6 tests added** (`test_membership_pipeline_service.py`); 44 pass with
  membership/org-scoping. CHANGELOG updated (pipeline_name now shows). Gate:
  flake8/black/tsc clean. See membership-pipeline.md → Pass 2. Next: B10 messaging
  & communications.
- **B10 messaging & communications ✅ (pass 2) — clean-module verification, no code
  change.** BXC pre-scanned it clean on both patterns; this pass confirmed and
  swept the surfaces BXC didn't scope. Update-bypass clean (`update_message` uses
  an allow-list, targeting FKs re-validated by MSG-2's `_validate_targeting`);
  projection clean (`_targeted_users` org-scopes candidates so foreign ids match
  nobody); MS2-4 not a live defect (`MessageResponse.author_name` unpopulated but
  **not rendered** — only the inbox path renders it, from the populated
  `InboxMessage`; `MessageHistoryResponse` has no `*_name` field); AUTH-2 consent
  gate intact (email unconditional record-of-notice, SMS consent-gated fail-closed);
  `message_history` clean (2 endpoints, both `settings.manage`-gated). No code
  changed. See messaging.md → Pass 2. Next: B11 notifications.
- **B11 notifications ✅ (pass 2, against freshly-merged main).** After the 144-commit
  merge, re-verified the standing fixes hold (BXC `rule_name` `lazy="joined"` — no
  MissingGreenlet; NOTIF-2 `safe_error_detail` — also done in parallel on main,
  converged; `update_rule` no-FK). Then reviewed the **new Web Push feature** main
  merged in (`push_service.py`, `PushSubscription`, `/push/*`). **1 fix applied:**
  NOTIF2-3 (MED blind SSRF): `POST /push/subscribe` (any member) stored a bare-string
  `endpoint` URL with no validation, and `webpush` later POSTs to it — so a member
  could register an internal URL (metadata/localhost/intranet) and turn each push to
  themselves into a server-side request to an internal target. Fixed with
  `validate_push_endpoint` (HTTPS + reject IP-literal/localhost/internal hosts) at
  the API boundary — placed there, not in `service.subscribe`, so the delivery
  integration tests (which subscribe to a 127.0.0.1 test server) still work. Residual
  (DNS rebinding) flagged. Verified good: send is org+user-scoped, unsubscribe
  org-scoped, delivery fail-safe, VAPID private key never exposed. **17 unit tests
  added** (`test_push_endpoint_validation.py`); 32 notification tests pass.
  flake8/black/tsc clean. See notifications.md → Pass 2. Next: B12 integrations.
- **B12 integrations ✅ (pass 2, against freshly-merged main) — no code change.**
  After the merge, re-verified standing fixes (INT-1 send-time SSRF guard intact on
  all 5 senders — and _more robust_ than B11's push fix, since it re-resolves to a
  public IP at send, closing DNS rebinding; INT-4 converged with main's parallel
  `918e0b3`; update-bypass clean via config `exclude_unset` merge; no MS2-4). Then
  reviewed the **new PayPal integration** main merged (`paypal_service.py`, public
  `paypal_webhook.py`): **verified good** — no outbound SSRF (fixed `{sandbox,live}`
  host dict, not client-controlled), secrets from the encrypted column, and an
  **exemplary fail-closed webhook** (PayPal `verify-webhook-signature`, `raise 401`
  if not verified; returns False on missing webhook_id/headers/exception/non-2xx;
  rate-limited + idempotent). Storefront reconciliation depth deferred to an A1
  pass. INT-3/INT-5 stand (flagged). No code changed. See integrations.md → Pass 2.
  Next: B13 forms.
- **B13 forms ✅ (pass 2, against freshly-merged main) — no code change.** The merge
  brought forms' pass-1 work (`2e8e51e`: FORM-6 `_is_empty_value`, FORM-7 all 14
  client-facing returns → `safe_error_detail`) plus three migration commits
  (index rename/reconcile + `server_default` on NOT-NULL cols for fresh-install raw
  inserts). Re-verified FORM-6/FORM-7 hold, then ran the six pass-2 lenses — **all
  clean:** update paths are `model_dump(exclude_unset=True)`-fed (no protected-column
  injection; `FormUpdate`/`FormIntegrationUpdate` expose no FK);
  `_validate_field_mappings` rejects field-mapping keys not on the form; forms is
  Pattern-B clean (org/submitter/form names populated at the boundary); no
  latent-500 (`_process_integrations` catches every processor exception — incl. the
  `_reassign_prospect_pipeline` `ValueError` — into an internal `results` dict it
  never returns; all service methods return `safe_error_detail` tuples, endpoints
  guard `if error`); every field/integration/submission mutation resolves through
  the org-scoped `get_form_by_id`. **Residual (LOW, unchanged):**
  `FormFieldUpdate.condition_field_id` stored without a same-form check — a plain
  `String(36)` (not a DB FK), set on the caller's own-org form, consumed only
  client-side for conditional visibility (server never dereferences it), so a
  dangling value is a no-op toggle, not a leak; flagged under BXC-1, not fixed to
  avoid breaking the builder's two-phase save. Gate: flake8/black clean, 9
  `TestIsEmptyValue` unit tests pass. See forms.md → Pass 2. Next: B14 grants &
  fundraising.
- **B14 grants & fundraising ✅ (pass 2).** Re-verified pass-1 GF-6 FK validations
  (pledge/event/application create+update). The six-lens sweep found **3 fixes**, all
  in `grant_service.py`'s compliance-task paths (a corner pass-1's finding-focused
  review didn't reach): **GF-10** (MED latent-500 — `update_application` calls
  `_generate_compliance_tasks` before refresh, so `reporting_frequency` is still the
  plain-str Literal; line 390 read `.value` on it → AttributeError → uncaught 500
  when awarding a grant; routed through `_status_value`), **GF-11** (MED latent-500 —
  same shape completing a compliance task: `task.task_type.value` on a plain str;
  `_status_value`), **GF-12** (LOW XC-1 — `update_compliance_task` stored a client
  `assigned_to` via blind setattr with no in-org check; added `assert_in_org(User,
allow_none=True)` matching the application path). Lenses 2/3/4/5 clean (every
  sub-resource resolves through an org-scoped GrantApplication join; `*_name` are
  real columns). GF-7/8/9 stay flagged. **3 regression tests** added; 23 passed.
  flake8/black clean. Two user-visible 500→success fixes in CHANGELOG. See
  grants-fundraising.md → Pass 2. Next: B15 admin-hours.
- **B15 admin-hours ✅ (pass 2).** Re-verified pass-1 (AH-1/2/4 single-entry SoD,
  AH-5's three org-scoped queries). The sweep found **1 HIGH fix — AH-6:** the
  single-entry approve enforces `assert_different_person` ("the entire control"),
  but `bulk_approve` (`POST /entries/bulk-approve`, same permission) approved each
  entry with no actor-vs-subject check — and since manual entries are always created
  PENDING, an officer could self-credit at scale by bulk-approving their own
  entries, defeating AH-1+AH-4. Fixed: the loop skips self-owned entries (they stay
  PENDING for another approver) and logs the skipped count. Lenses 1–4 clean.
  **Flagged (LOW):** malformed `start_date`/`end_date` query params `fromisoformat`-
  parsed outside try/except → 500 instead of 400 on 4 endpoints (module-wide
  robustness nit, module-doc only). **2 regression tests** (mixed batch skips self;
  all-self approves nothing). flake8/black clean. User-visible SoD fix in CHANGELOG.
  See admin-hours.md → Pass 2. Next: B16 reports & analytics.
- **B16 reports & analytics ✅ (pass 2) — clean-module verification, no code
  change.** Re-verified pass-1 (RPT-1 per-org scoping, RPT-4 str-consistent org
  compare, RPT-5a/b correctness). The six-lens sweep confirmed the module is clean
  of cross-tenant leak / IDOR / update-bypass / cross-org write — the dominant
  reporting risk: every by-id/IN read resolves through an org-scoped anchor,
  `SavedReportUpdate` exposes no tenancy field, `*_name` all have fallbacks. **3
  flagged, none a drive-by:** RPT-3 (PII at `reports.view` — permission-granularity
  product decision, KNOWN_LIMITATIONS), RPT-6 (LOW: `requirement_breakdown`
  completion % can exceed 100% under shared-requirement + double-enrollment;
  mechanical distinct-user fix risks skewing the common case, so flagged), RPT-7
  (LOW: `/generate`+`/run` lack the `except ValueError→400` wrapper, but no
  generator raises deterministically — robustness sweep). No code changed. See
  reports-analytics.md → Pass 2. Next: B17 events.
- **B17 events ✅ (pass 2).** Re-verified pass-1 (EV-1–4, EV-6 draft/past RSVP,
  EV-7 None-coercion). The six-lens sweep found **3 fixes:** **EV-9** (MED: the
  `end_event` endpoint called `log_audit_event` with the wrong signature —
  `action=`/`resource_type=` instead of the required `event_type`/`event_category`/
  `severity`/`event_data` — → TypeError → 500 on _every_ end-event, after the event
  had already committed its end + bulk-checkout; rewrote to the canonical shape used
  by every sibling audit call), **EV-10** (LOW-MED public leak: `get_public_calendar`
  and the public-portal events query omitted the `is_draft` filter, so unpublished
  drafts showed on public feeds; added `or_(is_draft.is_(False), is_(None))` matching
  the tested `list_events` filter; swept an adjacent E712), **EV-8** (MED cross-org
  read-leak: `create_recurring_event` stored a client `location_id` unvalidated and
  the response projects `location_obj.name` on every occurrence — the BXC-1 class
  already closed on the single-event paths; added the same in-org
  `LocationService.get_location` guard). Lower-priority items (recurring
  `template_id` dangling, `attachments` blind-write + non-org-scoped download-dir
  guard, monitoring-stats by-id scope-in-Python) flagged in events.md. **1 DB-free
  regression test** (recurring foreign-location rejected); the audit + draft-filter
  fixes are endpoint-query changes mirroring tested patterns (no-MySQL sandbox).
  flake8/black clean. User-visible fixes in CHANGELOG (end-event 500, public drafts,
  recurring location). See events.md → Pass 2. Next: B18 training.
- **B18 training ✅ (pass 2).** The largest module (154 endpoints, ~13 services).
  Re-verified pass-1 TR-6 (external category/user mapping validation + org-scoped
  enrichment) and TR-5 (still flagged). Sweeping the projection-read-leak lens
  module-wide found **2 more live cross-org read-leaks** the pass-1 external-training
  focus didn't reach, plus 2 consistency gaps — **4 fixes:** **TR-7** (MED: the
  category-hours breakdown looked up `TrainingCategory.in_(cat_ids)` with no org
  filter and projected name/code/registry_code, while a record's `category_id` was
  never validated in-org on create/update — an org-A officer could set a record's
  category to an org-B UUID and read that category back; fixed the leak _and_ the
  root cause — org-scoped the lookup + validate `category_id` in-org on
  create_record/update_record), **TR-8** (MED-LOW: `generate_individual_pdf` fetched
  the member with no org filter and rendered their name into the PDF title while the
  records were org-scoped; org-scoped the User lookup), **TR-9** (LOW:
  `list_user_mappings` name/email enrichment not org-scoped — the lone TR-3-shape
  read whose siblings already scope; tightened), **TR-10** (LOW: bulk record-create
  expiration course lookup not org-scoped like the single-create; influence-only,
  fixed for consistency). Lens 6 (latent-500) clean. TR-4/5 + LOW non-projected
  dangling-FK stores flagged for a future FK-hardening batch. **2 endpoint-level
  regression tests** (create + update reject a foreign category); 58 training tests
  pass. flake8/black clean. Cross-org leak fixes in CHANGELOG (Security). See
  training.md → Pass 2. **Next: B19 scheduling.** B14–B18 complete — 18 of 27 Tier B
  modules through pass 2.
- **B21 orgs, roles & users ✅ (pass 2).** Re-verified ORU-7a/7b. The
  privilege-escalation lens found a **CRITICAL** — ORU-7d: effective permissions are
  the union of a member's positions _and_ their operational rank
  (`_collect_user_permissions` adds `get_rank_default_permissions(user.rank)`), but
  while every role grant is ceiling-checked, **rank had no ceiling** and a rank
  change is gated only on `members.manage`. The `fire_chief` rank carries
  `settings.manage`/`security.manage`/`positions.manage_permissions`, which the
  default secretary lacks — so a secretary could `POST /users` a member at
  `rank="fire_chief"` with a chosen password (only `role_ids` were ceiling-checked,
  not `rank`) and log in as near-superadmin, or `PATCH .../profile` their _own_ rank
  to fire_chief and gain those perms instantly. Fixed with a new
  `_enforce_rank_grant_ceiling` (mirrors the role ceiling — a rank's permissions
  must be ⊆ the caller's; wildcards honored; 403 + CRITICAL security alert), wired
  into `create_member` (any provided rank) and `update_user_profile` (only on an
  actual rank change). **2 LOW latent-500s** flagged (both unreachable); lenses 1–4
  clean (ALLOWED_PROFILE_FIELDS allowlist, org-scoped by-id, role org validated).
  **4 DB-free regression tests** (`test_rank_grant_ceiling.py`). flake8/black clean.
  Security fix in CHANGELOG. See orgs-roles-users.md → Pass 2. Next: B22 compliance
  & skills.
- **B19 scheduling ✅ (pass 2).** Re-verified SCH-1–4/6 (SCH-5 still flagged). **2
  fixes:** SCH-8 (MED latent-500: `GET /apparatus/{id}/active-shift` called
  `_get_apparatus_map(org_id)` but the signature requires `(org_id, apparatus_ids)`
  — so the endpoint 500'd the moment an apparatus actually had a shift; passed the
  apparatus id list), SCH-7 (LOW XC-1: `create_template`/`update_template` stored a
  client `apparatus_id` unvalidated while `create_shift` validates it — the id is
  stamped onto every generated shift, so a foreign one dangled + dropped
  min-staffing wiring; added `apparatus_ref_exists` guard to both, swept an E712).
  Lenses 2–5 clean (update endpoints use exclude_unset; name maps fed by org-scoped
  ids). **2 regression tests** (template rejects foreign apparatus). flake8/black
  clean. 500 fix in CHANGELOG. See scheduling.md → Pass 2. Next: B20 finance.
- **B20 finance ✅ (pass 2).** Re-verified this well-hardened module (FIN-1/2/3/6
  closed; `_validate_finance_fks` on budget/PR/CR/expense create+update; org-scoped
  budget write-helpers; `approve_step` SoD; denominators guarded; the known
  unscoped-approval-read DiD gap re-confirmed not-live). **1 fix — FIN-8** (LOW XC-1:
  `create_dues_schedule`/`update_dues_schedule` — the one create/update pair the
  "all 7 finance FK paths" statement missed — never called `_validate_finance_fks`,
  so a client `fiscal_year_id` was splatted onto the row unvalidated. Bounded to a
  dangling cross-tenant ref (no read-leak/corruption — only the id is projected),
  but the exact FK the validator exists to catch; added the call to both paths).
  Lenses 2/3/4 clean (responses expose only `*_id`; every finalize/approve path
  org-resolves the entity). FIN-4/5/7 stay flagged; `requester_name` hardcoded `""`
  noted. **2 regression tests** (create + update reject a foreign fiscal year).
  flake8/black clean. No user-visible change. See finance.md → Pass 2. Next: B22
  compliance & skills.
- **B22 compliance & skills ✅ (pass 2).** Re-verified CS-8/9 pass-1. **2 fixes:**
  CS-10 (MED SoD: `create_test` blocks examiner==candidate, but the scoring
  mutations `update_test`/`complete_test` authorize only via `_authorize_test_write`,
  which short-circuits on `training.manage` and never checked actor≠candidate — so
  an officer-candidate could score & complete their _own_ official test and
  self-credit the linked requirement. Added a candidate≠actor block before the
  officer short-circuit, non-practice only; the two callers are exactly the
  credit-granting mutations), CS-11 (LOW correctness: `generate_annual_report`
  computed each member's status but `executive_summary` omitted `at_risk_members`/
  `non_compliant_members`, so the report + email always showed 0 — silent risk
  understatement; aggregate and emit both keys). **Flagged (deferred):** CS-8
  attestation SoD, CS-9 recipient allow-list + monthly windowing. Lenses 1/3/4 clean
  (SkillTestUpdate exposes no candidate/examiner/template FK; requirement_id
  re-validated; org-scoped; handle_service_errors). **3 DB-free regression tests**
  (self-scoring guard). flake8/black clean. Both fixes user-visible in CHANGELOG.
  See compliance-skills.md → Pass 2. Next: B23 security, audit & IP.
- **B23 security, audit & IP ✅ (pass 2).** Re-verified this exhaustively-hardened
  surface (SEC-2 tail-truncation cross-check intact; SEC-1–9 hold; IP-rule mutations
  org-scoped; helpers fail closed; tracking caps enforced). **1 fix — SEC-10** (LOW:
  `GET /audit-log/entries` + `/audit-log/export` in `security_monitoring.py` scoped
  tenancy with a `user_id IN (SELECT users.id WHERE org=…)` subquery under a **false
  comment** that "AuditLog has no organization_id column" — it does, and the
  canonical `audit_logs.py` filters on it. The subquery dropped org-stamped system
  rows (NULL user_id) and resolved membership from the user's _current_ org rather
  than the row's write-time stamp, so a reassigned user could surface their old
  org's audit rows. Switched both to the canonical `AuditLog.organization_id` filter;
  removed the false comment). Narrow practical exposure (cross-org reassignment isn't
  a normal flow), hence LOW. Confirmed by-design: chain-level `/status` stats and
  org-agnostic IP block data. **2 compiled-SQL regression tests**. flake8/black
  clean. See security-audit-ip.md → Pass 2. **B19–B23 complete — 23 of 27 Tier B
  modules through pass 2.** Next: B24 core infra.
- **B24 core infra ✅ (pass 2) — no code change.** Re-verified the crypto/auth/
  config/cache/middleware foundation against the infra lenses: all middleware pure
  ASGI (no BaseHTTPMiddleware; async wrapped receives; Set-Cookie preserved); every
  request-state cache bounded + evicted (Pitfall #9); crypto fail-closed (AES-256-GCM
  `$gcm2$`, decrypt re-raises on no-key-verifies; `clear_pattern` footgun confirmed
  removed); JWT HS256+exp; secrets masked. **1 LOW DiD flag — CI-11:** the auth
  rate-limit's "fall back to in-memory on Redis error" path is unreachable (the redis
  helper returns False instead of raising, so a transient-command-error auth request
  is limited by neither backend — fail-open in that narrow window). Not
  attacker-triggerable; flagged (honoring intent is a behavior change). No code
  changed. See core-infra.md → Pass 2. Next: B25 onboarding.
- **B25 onboarding ✅ (pass 2).** Re-verified pass-1 (post-completion reset blocked;
  second owner/org blocked; ONB-8 status minimal-response). **1 fix — ONB-9** (MED:
  pass-1 added a `needs_onboarding()` replay guard to the mutating onboarding steps
  because completion doesn't delete the session, but `/session/stations` and
  `/session/apparatus` were missed — both write real Facility/Location/BasicApparatus
  rows, so a stale/stolen session could inject stations/apparatus into a completed
  org, bypassing the authenticated facilities.manage path; added the same guard to
  both). **Flagged (LOW):** `/complete` persists IT-team users before validating
  required steps; `save_session_roles` no slug-dedup → IntegrityError 500;
  `/organization` missing `except Exception`; `/status` unthrottled. **2 DB-free
  regression tests.** flake8/black clean. Security fix in CHANGELOG. See
  onboarding.md → Pass 2. Next: B26 public-portal.
- **B26 public-portal ✅ (pass 2) — essentially clean.** Re-verified the
  unauthenticated surface (org-scoped on the API key, data-minimized, fail-closed
  rate limiting, high-entropy tokens, no SSRF/raw-SQL; no unguarded `.isoformat()`
  500). **No exploitable defect.** 1 doc correction (the app-status docstring said
  30/min but enforces the shared 100/min default — corrected). **Flagged (LOW):**
  the app-status endpoint uses the per-process `validate_ip_rate_limit` rather than
  the shared-Redis `public_rate_limit` its siblings use (100×N/min behind N workers;
  LOW because the status token is high-entropy) — hardening-consistency, not a
  drive-by; PP-6/PP-7 residuals stand. No functional code changed. See
  public-portal.md → Pass 2. Next: B27 frontend shared.
- **B27 frontend shared ✅ (pass 2) — Tier B pass 2 COMPLETE.** Re-verified pass-1
  (no `dangerouslySetInnerHTML`; render helpers text-render; both axios instances
  set withCredentials + CSRF + shared refreshPromise; only `has_session` in
  localStorage; FE-1 object-detail handling). **1 fix — FE-2 (HIGH):** the HIPAA
  `UNCACHEABLE_PREFIXES` matched via `url.startsWith(prefix)`, so a trailing-slash
  prefix (`/users/`) matched `/users/123` but **not the bare list endpoint** `/users`
  — which the roster service hits on the cached global instance, caching member/PII
  lists in-memory for up to 90s (the list already omits the slash on `/elections`/
  `/officers`/`/audit-logs` for exactly this reason). Six confirmed live — `/users`
  (roster, HIGH), `/messages` (private messages, HIGH), `/integrations` (secrets,
  MED-HIGH), `/documents`, `/errors`, `/notifications/my` — fixed by dropping the
  trailing slash (covers list + sub-paths; no cacheable endpoint lost; verified no
  collision). **2 hardening additions:** `/meetings` + `/event-requests` (attendee/
  contact PII, previously unexcluded). **1 LOW flag** (module-factory 401 handler
  lacks the onboarding guard). Regression test pins all 8 exclusions + non-collision
  (`apiCache.test.ts` 71 pass); tsc + eslint clean. Security fix in CHANGELOG. See
  frontend-shared.md → Pass 2.

---

## 🏁 Tier B pass 2 complete (2026-08-08)

**All 27 Tier B modules (B1–B27) reviewed in pass 2.** Each iteration re-verified
the pass-1 landed fixes, applied the six pass-2 lenses (update-bypass, projection
read-leak, cross-org write, unpopulated `*_name`, cross-module restriction bypass,
latent-500) plus the XC org-scoping rules, applied only verified/safe fixes, flagged
product/behavior/migration decisions, added regression tests, and passed the
completion gate (flake8/black/tsc/eslint; DB-backed tests are the known no-MySQL
sandbox limit). Headline finds: **ORU-7d (CRITICAL** rank privilege-escalation),
**FE-2 (HIGH** HIPAA cache leak), **AH-6 (HIGH** bulk-approve SoD bypass), plus a
class of latent-500s (EV-9 end-event, SCH-8, GF-10/11) and cross-org read-leaks
(TR-7/8, EV-8, EV-10) the finding-focused pass 1 didn't reach.

## Tier A pass 2 (opened 2026-08-08)

The rotation wraps from B27 back to A1. Same discipline as Tier B pass 2.

- **A1 storefront & payments ✅ (pass 2).** Re-verified pass-1 (Decimal money,
  SafeCsvWriter, 47/47 gated, self-scoped member orders, server-side re-pricing,
  guarded refunds, fail-closed PayPal webhook, SF-1/2). Reviewed the out-of-band
  **reconciliation** surface B12 deferred here (`apply_payment_event`, AMBIGUOUS
  handling, batch settlement) — all org-scoped, XC-3 clean. **1 fix — SF-4** (MED
  money-integrity: `record_external_payment` auto-applied a capture when
  `amount == balance` but **never compared currency** to the store currency, so a
  `50 CAD` capture could auto-settle a `$50` USD order — wrong amount collected,
  `StoreOrder` has no currency column to catch it. Added a currency-mismatch →
  AMBIGUOUS guard; matching-currency exact amounts still auto-apply). Payments SoD
  stays flagged; 2 LOW webhook-robustness items noted. **2 regression tests**
  (DB-backed + DB-free). flake8/black clean. User-visible fix in CHANGELOG. See
  storefront.md → Pass 2. Next: A2 auth & session lifecycle.
- **A2 auth & session lifecycle ✅ (pass 2) — no code change.** Re-verified the
  heavily-hardened surface: every pass-1/red-team fix holds (M1/M2/M3, H3 TOTP,
  H5/AXC-1 get_client_ip, AUTH-1/2, SHA-256 reset tokens, JWT HS256+exp,
  compare_digest). Six lenses found no verified bug (no blind setattr on protected
  fields, no cross-user/org by-id write, no enumeration branch skipping dummy-verify,
  no rate-limit-skipping path). 2 informational flags (oldest-org lookup w/o active
  filter — single-org-benign; forgot_password config-construct w/o try/except —
  not attacker-controllable). No code changed. See auth-session.md → Pass 2. Next: A3.
- **A3 scheduled tasks & cron ✅ (pass 2).** Re-verified pass-1 (39/39 runner parity,
  Pitfall-#12 dedup, the 8 CRON-1 runners roll back). The sweep found the **CRON-1 fix
  was incomplete** — **6 fixes:** CRON-5 (MED: 3 more org-loops could poison the shared
  session — `run_shift_auto_checkout` _deferred_ its commit so a late org's rollback
  discarded every earlier org's checkouts; `run_compliance_auto_reports` +
  `run_officer_directory_sync` had no per-org commit/rollback; `cert_alert_service.
run_daily_cert_alerts` no rollback — all now commit-per-org + rollback), CRON-2b
  (LOW: run_daily_cert_alerts didn't filter `Organization.active`), CRON-6 (LOW-MED
  money: overdue-property reminder totalled chargeable value as float → Decimal; plus
  a ZoneInfo fallback guard in the unguarded `_to_local`). **Flagged:** naive
  `datetime.now()` at rolling-recurrence (aware-vs-naive TypeError risk vs the DB —
  needs DB-verified change), rolling-recurrence rollback (SELECT-only, low risk),
  cert-alert N+1 (perf), CRON-4 (raw str(e)). **1 DB-free regression test** (cron org-
  loop isolation). flake8/black clean. Money + reliability fixes in CHANGELOG. See
  scheduled-tasks.md → Pass 2. Next: A4.
- **A4 email templates & delivery ✅ (pass 2).** Re-verified pass-1 (11 endpoints
  gated, escape-at-construction, `_sanitize_header`, Redis overlap lock, MAIL-1/2).
  Lenses 1–6 clean on primary paths. **1 fix — MAIL-5** (LOW: the code-default
  `_render_with_fallback` path re-introduced MAIL-1 — its inline `_replace` had no
  escape flag and HTML-escaped the subject + text/plain, so `O'Brien`→`O&#x27;Brien`
  and `Fire & Rescue`→`Fire &amp; Rescue` on that path; added the same escape flag,
  off for subject/text, on for HTML — XSS boundary verified untouched). MAIL-3/4 stay
  flagged. **1 DB-free regression test** (fallback render). flake8/black clean.
  User-visible fix in CHANGELOG. See email-templates.md → Pass 2. Next: A5.
- **A6 member lifecycle & offboarding ✅ (pass 2).** Re-verified the irreversible ops
  (anonymization never-cross-tenant + self-block + idempotent; retention floors;
  every by-id op XC-3 clean; LIFE-1 Decimal). **1 fix — LIFE-4** (MED money:
  `property_return_service.generate_report` totalled the chargeable "Total Assessed
  Value" in the member's return letter as float — the LIFE-1 class unfixed in this
  sibling; converted to Decimal, verified safe across `:,.2f`/FastAPI-encoder/audit
  `default=str` consumers). **Flagged:** LIFE-2 (per-unit float division — FIN-7), the
  pool-issuance full-vs-per-unit valuation mismatch between the two member-facing
  figures (methodology reconciliation), and the DiD member-fetch org filter. Existing
  23 property-return tests pass. flake8/black clean. Money fix in CHANGELOG. See
  member-lifecycle.md → Pass 2. Next: A5 course cohorts (wave 2).
- **A5 course cohorts & syllabus ✅ (pass 2).** Re-verified the cleanest module (XC-3,
  generation bounds, CC-1, DST). **1 fix — CC-4** (MED XC-1: `add_ad_hoc_class`
  validated only instructor/location in-org but persisted client `category_id`/
  `requirement_id`/`phase_id` — which flow into the generated TrainingSession —
  unvalidated, while the syllabus path's `_validate_references` validates exactly
  these; extended the loop + phase-via-TrainingProgram-join to mirror it). Flagged:
  three catalog-course JOINs missing the CC-1 org predicate (not live), reschedule/
  cancel commit-before-cohort-match (cosmetic). **1 DB-free regression test.**
  flake8/black clean. See course-cohorts.md → Pass 2. Next: A7.
- **A7 dashboard & action items ✅ (pass 2).** Re-verified pass-1 (RPT-1 clean, DASH-1
  minutes filter). **1 fix — DASH-3 (HIGH XC-2):** `/dashboard/action-items` had **no
  permission gate** — the meeting half filtered only `organization_id`, so any member
  (even one with neither `meetings.view` nor `minutes.view`) could read every meeting
  action item's description org-wide, and the minutes half's `minutes_visibility_filter`
  only reproduced the inner restricted-split, not the outer view gate. Gated each half
  in-code as its owning module does (meeting half: meetings.view OR minutes.view;
  minutes half: minutes.view), independently. Flagged: DASH-2, admin-summary counts
  fold restricted items (integers only), display nits. **3 DB-free regression tests.**
  flake8/black clean. Security fix in CHANGELOG. See dashboard.md → Pass 2. Next: A8.
- **A8 locations & kiosk ✅ (pass 2).** Re-verified pass-1 (6/6 gated, LOC-1/2, no PP-1).
  **1 fix — LOC-4** (MED: LOC-1 fixed the display _rendering_ to use the canonical
  `_get_check_in_window`, but the _selection_ query still used a hardcoded 1h lead — a
  superset — so the kiosk showed an active check-in QR for STRICT/early-FLEXIBLE events
  up to an hour early, then rejected the scan. Kept a generous SQL prefilter, then
  narrow in Python to the canonical per-event window; swept an E712). Flagged (folded
  into LOC-3 dead-code): the authenticated display's hardcoded `is_valid` + missing
  timezone. **1 DB-free regression test.** flake8/black clean. Kiosk fix in CHANGELOG.
  See locations-kiosk.md → Pass 2. Next: A9.
- **A9 platform ops & data lifecycle ✅ (pass 2) — no code change; Tier A pass 2
  COMPLETE.** Re-verified the four services (assert_different_person wired to all four
  SoD sites; admin-continuity ORU-7 across five paths with the service-layer role-edit
  guard; data-export self-scoped + rate-limited + audited, no latent-500; audit-ship
  env-only URL + HMAC + 2xx-gated watermark). All clean. **1 caller-side flag — OPS-6**
  (MED, outside these four services): finance `approve_by_token` (public, unauth) sets
  APPROVED with no `assert_different_person` and no `acted_by`, a twin of the
  FIN-4-guarded `approve_step` — exploitability hinges on whether a requester can be an
  "email" approver on their own chain (a chain-config product question); recorded, not
  fixed. No code changed. See platform-ops.md → Pass 2.

---

## 🏁 Tier A pass 2 complete (2026-08-09) — full second pass done (all 36 features)

All 9 Tier A modules (A1–A9) reviewed in pass 2, completing the second full pass over
every feature (Tier A A1–A9 + Tier B B1–B27 = 36). Tier A pass-2 headline finds:
**DASH-3 (HIGH** action-items permission bypass), **SF-4 (MED** currency-blind
auto-settle), the **CRON-1 completion** (3 more org-loops + a deferred-commit
data-loss), and a cluster of **float-money** fixes on member-facing chargeable totals
(LIFE-4, CRON-6). Same discipline throughout: verified/safe fixes only, product/
behavior/migration items flagged, regression tests added, gate green (flake8/black/
tsc/eslint; DB-backed tests are the known no-MySQL sandbox limit).
</content>

---

## 🏁 Pass 2 complete (2026-08-09) — full second rotation done

Both tiers finished their second pass: Tier B pass 2 completed 2026-08-08, Tier A
pass 2 completed 2026-08-09 (all 36 features). Pass 2 also closed out the four
owner-approved product decisions that pass-2 findings had surfaced — money
separation-of-duties on the disburse step, training auto-approve self-credit,
external-recipient audit logging on report emails, and read-permission gates on
member/applicant PII (RPT-3 / INT-3 / FIN-5) — each with regression tests, mirrored
into `KNOWN_LIMITATIONS.md` and `CHANGELOG.md`.

## 🔄 Pass 3 opened (2026-08-09)

Tier B reset to ⬜ for a third full pass; Tier A remains ✅ (front-loaded,
never-reviewed surfaces already covered twice — not re-run unless directed). Pass 3
starts from pass-2's landed fixes and the owner-decision closures: re-verify they
still hold, confirm no regression re-opened a fixed finding, and widen the lens for
anything pass 2 flagged-not-fixed (the remaining migration/behavior items still open
in `KNOWN_LIMITATIONS.md`). Next feature: **B1 medical-screening**.

### Pass 3 log

(pending)

- **B1 medical-screening ✅ (pass 3).** Re-verified every landed fix holds: MS-3
  create-path FK validation intact and still un-bypassable via update
  (`ScreeningRecordUpdate` omits the FK fields); MS-2/MS2-4 name resolution
  org-scoped across the compliance, expiring, and record paths; all 13 endpoints
  gated; compliance-by-id org-scoped (no IDOR). MS-1 (PHI plaintext) still stands,
  migration-shaped. **1 fix — MS2-5 (LOW/MED, latent-500):** the request schemas
  typed `screening_type`/`status` as free strings, but the columns are strict MySQL
  ENUMs and SQLAlchemy doesn't validate the string (`validate_strings=False`) — so a
  bad value bound straight to MySQL and 500'd on the four write paths (`POST`/`PUT`
  records + requirements; only `POST /records` even caught `ValueError`). Verified
  the bind passes `'bogus_status'` through unvalidated. Added a `_validate_enum`
  helper + `@field_validator`s on the four request schemas (lowercase-normalize then
  reject unknown → 422), request-only so the responses are untouched. **7 tests
  added** (`TestRequestEnumValidation`); 29 medical-screening tests pass (was 22).
  Gate: flake8/black/tsc clean; eslint unaffected (no FE change). Fix in CHANGELOG.
  See medical-screening.md → Pass 3. Next: B2 apparatus.

- **B2 apparatus ✅ (pass 3).** Re-verified AP-1 (create-path FK validation) and
  AP2-1 (update-path re-validation of the three eager-loaded FKs) hold; 83/83 auth
  coverage intact; the service report resolves provider names org-scoped (confirming
  AP2-2 is integrity-only, not a read-leak). **Closed AP2-2** (the one item pass 2
  left open): the four dangling, non-projected FKs — `apparatus.required_evoc_level_id`
  (EvocLevel), `maintenance.component_id` (ApparatusComponent),
  `maintenance.service_provider_id` + `component_note.service_provider_id`
  (ApparatusServiceProvider) — are now validated in-org via `assert_in_org` on **both**
  create and update paths (all six endpoints already convert ValueError→400; the note
  update schema omits component_id so it can't be re-pointed). The XC-1 create/update
  FK class is now fully resolved for this module. **Also swept** the remaining 11
  `== True/False # noqa: E712` comparisons to `.is_()` (Pitfall #10), removing every
  E712 noqa from the service. Latent-500 lens (the B1 enum-as-free-str class) checked
  and clean — the sole enum column (`fuel_type`) is properly typed. **4 tests added**
  (`test_apparatus_service.py` now 10, was 6). Gate: flake8/black/tsc clean; eslint
  unaffected (no FE change). No CHANGELOG entry (integrity-only hardening, no
  user-visible change — matching AP2-1's treatment). See apparatus.md → Pass 3.
  Next: B3 inventory.

- **B3 inventory ✅ (pass 3).** Re-verified the landed fixes hold: INV2-1
  member-in-org validation intact at all four member-facing mutation sites; INV-3
  maintenance item guard intact; INV-1/2/5/6-safe-half unchanged. **Closed INV2-2**
  (the E712 cleanup pass 2 deferred to "one focused commit"): swept all 55
  `== True/False # noqa: E712` boolean-column comparisons in `inventory_service.py`
  to `.is_()` (Pitfall #10), removing every E712 noqa — behavior-neutral. **Latent-500
  lens clean:** an automated check of every inventory `*Create`/`*Update` schema field
  that maps to one of the module's 17 enum columns found 0 typed as free `str` (all
  properly enum-typed — no free-string→ENUM 500 path, unlike B1). **INV-4 remainder
  stays flagged** — the ~15-method dangling-only FK `assert_in_org` sweep is
  integrity-only (read-leak subset already closed in INV2-1) and, per pass 1/2,
  deserves a dedicated focused pass rather than a rushed half-sweep. No new tests
  (behavior-neutral sweep); gate: flake8/black/tsc clean, 142 non-DB inventory tests
  pass (75 db_session errors are the known no-MySQL limit). No CHANGELOG (no
  user-visible change). See inventory.md → Pass 3. Next: B4 facilities.

- **B4 facilities ✅ (pass 3).** Re-verified the FK-validation class is fully closed:
  FAC2-1's `_assert_facility_in_org` wired into all 9 `facility_id` update paths (+
  `update_compliance_item`'s checklist_id), "only when supplied" semantics intact;
  FAC-3 create-path validation intact; 95/95 endpoints permission-gated. **Swept the
  last E712** (FAC2-2): a second `is_primary == True # noqa: E712` survived in
  `update_photo`'s set-as-primary path (pass 1 only fixed `create_photo`'s) →
  `.is_(True)`; module now free of every E712 noqa. **Latent-500 lens clean:** an
  automated check of every facilities `*Create`/`*Update` field mapping to one of the
  16 enum columns found 0 typed as free `str`. **FAC-4 stays flagged** (owner call):
  `list_facilities` search is wired-but-unexposed — a one-line API addition, but an
  unrequested API-surface change. No new tests (behavior-neutral sweep; the 9
  FAC2-1 service tests still pass). Gate: flake8/black/tsc clean. No CHANGELOG (no
  user-visible change). See facilities.md → Pass 3. Next: B5 elections.

- **B5 elections ✅ (pass 3).** Re-verified the headline invariants on the
  most-audited module: `create_candidate` user_id `assert_in_org` (endpoint 1716);
  `CandidateUpdate` still has no FK fields (update-bypass closed); AXC-1 IP fix holds
  (`get_client_ip` 6 sites / `request.client.host` 0); `/elections` uncacheable;
  latent-500 clean (only `status` enum, properly typed). **Swept ELEC2-1** — the 31
  `== True/False # noqa: E712` suppressions passes 1–2 deferred citing security-file
  risk. On analysis the risk is churn not semantics: all 31 are boolean-flag WHERE
  comparisons (`is_active`/`is_test`/`is_manual`/`used`/`accepted`/`is_write_in`);
  `.is_()` changes only predicate syntax, never the matched set, so it can't touch
  vote counting or the hash-chain. Swept all 31 → module free of E712 noqa. No new
  tests (behavior-neutral); 82 non-DB election tests pass. Gate: flake8/black/tsc
  clean. No CHANGELOG. See elections.md → Pass 3. Next: B6 meetings & minutes.

- **B6 meetings & minutes ✅ (pass 3).** Re-verified MM-4/MM2-1/MM-3-frontend hold.
  **Fixed MM2-2** (LOW/MED latent-500, the B1 class): `meeting_type` was free `str`
  on six request schemas but maps to a strict MySQL ENUM — `create_minutes` inserts
  it raw, so a bad value 500'd. The care point: `meeting_type` maps to _two_ enums
  (MeetingType for meetings; MinutesMeetingType — which includes `executive` — for
  minutes/templates), so a naive shared validator would have rejected `executive`
  and broken the restricted-minutes path. Added per-model `@field_validator`s
  (request-only, lowercase-normalize, reject unknown → 422), each deriving its set
  from the correct enum; also fixed a stale MinutesBase docstring. **11 tests added**;
  150 existing meeting/minute tests still pass. **Flagged MM2-3**: `status`/`priority`
  free-str fields need per-field verification (priority is an Integer column — the
  lens over-matched; some status fields are server-set on create), so a focused
  follow-up rather than a guessed sweep. Gate: flake8/black/tsc clean. CHANGELOG
  updated (500→422 on malformed input). See meetings-minutes.md → Pass 3. Next: B7
  equipment-check.

- **B7 equipment-check ✅ (pass 3).** Re-verifying the EC2-3 "integrity-only" flag
  found it was **mis**classified: **EC2-4 (MED read-leak)** — `get_my_checklists`
  projects each item's `inventory_item_id` as `inventory_item_name`, but the
  `item_names` (InventoryItem) lookup lacked the org filter the adjacent
  `apparatus_names` query has, and `add_item`/`update_item` store the client-supplied
  `inventory_item_id` raw. So a manager setting a foreign `inventory_item_id` leaked
  another org's item name into the checklist (the EC2-1 shape). **Fixed two layers:**
  org-scoped the `item_names` lookup (definitive), and added `_validate_item_fks`
  (inventory_item_id + equipment_id in-org) on add_item/update_item/add_compartment
  nested items + `parent_compartment_id` validation on both compartment paths —
  **closing EC2-3.** Also fixed a latent-500: add_compartment/update_compartment/
  add_item endpoints had no `ValueError→400` handling (only update_item did), so the
  new guards would've 500'd; added the standard wrapper. **Swept EC2-5** (2 E712 in
  shift_completion). **6 tests added** (12 total); sibling equipment tests pass. Gate:
  flake8/black/tsc clean. No CHANGELOG (internal cross-tenant hardening, no
  user-visible change — matching EC2-1/EC2-2). See equipment-check.md → Pass 3.
  Next: B8 documents.

- **B8 documents ✅ (pass 3).** Re-verified DOC-6 (`assert_in_org` on folder
  parent_id/owner_user_id + update_document folder_id) and DOC2-1
  (`attach_document_names`) hold; DOC-2/DOC-3 access + upload guards intact. **Latent-500
  lens over-flagged, then cleared:** it flagged `DocumentFolderCreate/Update.visibility`
  as free-str→ENUM, but both carry `Field(pattern="^(organization|leadership|owner)$")`
  — validated at the schema (422), so no 500 path; with DOC-6's `status: Optional[DocumentStatus]`
  every enum-mapped request field is validated. **No fix needed** (a lens false positive a
  read resolves). **Swept DOC2-2** — 1 `is_system == True # noqa: E712` in the sibling
  `document_service.py`. Corrected a stale future-dev note: the "dead uploader_name/folder_name
  fields" were already populated by DOC2-1. DOC-4/DOC-5 remain flagged product decisions.
  39 document tests pass. Gate: flake8/black/tsc clean. No CHANGELOG. See documents.md →
  Pass 3. Next: B9 membership pipeline.

- **B9 membership pipeline ✅ (pass 3).** Re-verified MP2-1/MP2-2/MP-6 hold. **Fixed
  MP2-3** (latent-500): `step_type`/`action_type`/prospect `status` were free-str →
  strict ENUM, inserted raw (create_step/update_step; update_prospect setattr, status
  not protected) → 500 on bad value. Added `@field_validator`s (ProspectStatus,
  PipelineStepType, ActionType), request-only, → 422. **Cleared two lens false
  positives by reading:** interview `recommendation` goes through an
  `InterviewRecommendation(...)` coercion the endpoints already convert to 400 (not a
  500); `ProspectElectionPackage.status` is a plain String column, not an ENUM.
  **Swept MP2-4** (4 E712). **10 tests added**; existing MP tests pass. Gate:
  flake8/black/tsc clean. CHANGELOG updated. See membership-pipeline.md → Pass 3.
  Next: B10 messaging.

- **B10 messaging ✅ (pass 3).** Re-verified MSG-2 (`_validate_targeting` on
  create+update) and the org-scoped `_targeted_users` choke point hold. **Latent-500
  lens clean:** `DepartmentMessage`'s enum columns (`priority`, `target_type`) are
  already typed as `MessagePriority`/`MessageTargetType` in the inline `messages.py`
  schemas (with an explicit comment) — no free-string→ENUM path. **Swept MSG2-1** —
  1 residual `is_active == True # noqa: E712` in `message_delivery_service.py` that
  pass 1 missed (it swept messaging_service.py); module now E712-free. 36 messaging
  tests pass. Gate: flake8/black clean; tsc n/a (no FE change). No CHANGELOG. See
  messaging.md → Pass 3. Next: B11 notifications.

- **B11 notifications ✅ (pass 3).** Re-verified NOTIF2-3 (push-endpoint SSRF
  validator) and push scoping/fail-safe delivery hold. **Fixed NOTIF2-4** (latent-500):
  rule `trigger`/`category`/`channel` were free-str → strict ENUM, stored raw
  (create_rule `**rule_data`, update_rule setattr) → 500 on bad value. Added
  `@field_validator`s (NotificationTrigger/Category/Channel), request-only → 422. **7
  tests added.** **NOTIF2-3 DNS-rebinding residual kept flagged deliberately** — a
  shared `assert_outbound_url_safe` exists, but adding resolve-time checks needs care
  around the push test-harness (pass 2's reason) and the subscribe-vs-send rebinding
  window; not a batch drive-by. E712 already clean (pass 1). Gate: flake8/black clean;
  tsc n/a. CHANGELOG updated. See notifications.md → Pass 3. Next: B12 integrations.

- **B12 integrations ✅ (pass 3) — verified clean, no code change.** INT-3 (the last
  substantive open finding) was resolved earlier this session via the owner
  read-permission decision (config list/get → integrations.manage + a status-only
  `/connected` projection). Re-verified: INT-1 send-time SSRF holds
  (`assert_outbound_url_safe` at every channel service's send boundary), INT-3 gate +
  `/connected` route ordering hold, INT-4 config-merge (exclude_unset) holds.
  Latent-500 lens **N/A** — the integration model has no enum columns (config is JSON
  validated per-type). E712-free across the package. INT-5 (uninvoked
  `KNOWN_WEBHOOK_DOMAINS` allowlist) stays flagged as an owner behavior decision. No
  CHANGELOG. See integrations.md → Pass 3. Next: B13 forms.

- **B13 forms ✅ (pass 3).** Re-verified FORM-1/2/3/6/7 hold. **Fixed FORM2-1**
  (latent-500): `category`/`status`/`field_type`/`target_module`/`integration_type`
  (FormIntegration) were free-str → strict ENUM, inserted raw → 500. Notably
  `category` already had a validator but it only NORMALIZED case without rejecting
  unknowns, so it never prevented the 500. Added a shared `_enum_check` (normalize +
  validate) replacing the 2 normalize-only category validators and covering the
  others → 422. **Cleared two false positives:** `Form.integration_type` is a String
  column (not ENUM); `FormIntegrationUpdate` exposes no enum field. **Swept FORM2-2**:
  6 boolean-column E712 → `.is_()`, keeping 1 `json_extract == True` JSON compare with
  an explanatory noqa. **10 tests added.** Gate: flake8/black clean; tsc n/a. CHANGELOG
  updated. See forms.md → Pass 3. Next: B14 grants & fundraising.

- **B14 grants & fundraising ✅ (pass 3) — verified clean, no code change.**
  Re-verified GF-6/GF-12 `assert_in_org` FK guards and GF-10/GF-11 enum fixes hold;
  E712-free. **Latent-500 lens clears:** the module validates its enum fields with
  `Literal` types (63 uses — how GF-10/11 were fixed). The one flag
  (`GrantExpenditure*.payment_method`) is a double false positive — the lens doesn't
  recognize `Literal` validation, and that column is a plain `String` (not ENUM), so
  no 500. Noted GF2-obs (LOW): expenditure `payment_method` is free-text where a
  sibling uses `PaymentMethodLiteral` — an inconsistency not a defect (String column
  implies intentional free-text custom methods); folds into the GF-9 follow-up rather
  than a money-module auto-fix. GF-7/8/9 remain flagged. No CHANGELOG. See
  grants-fundraising.md → Pass 3. **B9–B14 batch complete.**

- **B15 admin-hours ✅ (pass 3) — verified clean, no code change.** Re-verified the
  self-credit/SoD guards hold on both approval paths: AH-4 single-entry
  `assert_different_person` (service ~750) and AH-6 bulk-approve skips self-owned
  entries (`skipped_self`, ~917); AH-1 (entries start PENDING) and AH-5 (org-scoped
  internal queries) intact. Latent-500 lens clean (`entry_method`/`status` properly
  typed); E712-free. FIN-7 float-money concern N/A — admin hours are time (24h/entry
  cap), not currency. Per-org SoD toggle stays flagged. No CHANGELOG. See
  admin-hours.md → Pass 3. Next: B16 reports & analytics.

- **B16 reports & analytics ✅ (pass 3).** Re-verified RPT-1/RPT-2 hold and **RPT-3
  confirmed resolved** (the PII-report gate landed this session via the owner
  decision — `PII_REPORT_PERMISSIONS`/`_enforce_report_pii_permission` on
  generate/run + `/available` filtering). Update-bypass clean. **Latent-500 lens
  clean:** SavedReport has no enum columns (report_type/schedule_frequency are
  String). **Swept RPT2-1** — 4 boolean-column E712 in reports.py (is_active) and
  platform_analytics.py (is_cancelled ×2, checked_in). RPT-6 (>100% completion),
  RPT-7 (defensive ValueError wrapper), RPT-5c stay flagged. 108 report/analytics
  tests pass. Gate: flake8/black clean; tsc n/a. No CHANGELOG. See
  reports-analytics.md → Pass 3. Next: B17 events.

- **B17 events ✅ (pass 3).** Re-verified EV-8 (location_id in-org on create/update),
  EV-9/EV-10, EV-1/2/6/7 hold; E712-free. **Fixed EV2-1** (the widest latent-500 this
  pass): `event_type`/`check_in_window_type`/`recurrence_pattern`/RSVP `status` are
  strict ENUMs but were free-str across **9 request schemas** with no validator,
  inserted raw → 500. Added a shared `_enum_check` + `@field_validator`s on all 9
  request classes (EventType/CheckInWindowType/RecurrencePattern/RSVPStatus), on the
  concrete request classes not the shared bases → responses untouched. **10 tests
  added**; 139 event tests pass. Gate: flake8/black clean; tsc n/a. CHANGELOG updated.
  See events.md → Pass 3. Next: B18 training.

- **B18 training ✅ (pass 3).** **TR-5 confirmed resolved** (Decision 4 this session —
  `_credits_certification_or_requirement` routes credited submissions to manual
  review); TR-6/TR-7/TR-1/2/3 hold. **Latent-500 lens clears:** the 10 flagged
  `training_type`/`status`/`frequency` fields are false positives — `schemas/training.py`
  already has 11 `@field_validator`s covering them (verified all three creates reject
  bad values). **Swept TR2-1** — 26 boolean-column E712 across 6 training services
  (enhancement 13, program/waiver 4 each, compliance/service 2 each, external 1) that
  passes 1–2 never swept; all boolean columns (no JSON compares) → `.is_()`. 95
  training tests pass. Gate: flake8/black clean; tsc n/a. No CHANGELOG. See training.md
  → Pass 3. Next: B19 scheduling.

- **B19 scheduling ✅ (pass 3).** Re-verified SCH-7 (`create_template` validates
  apparatus_id via `apparatus_ref_exists` → "Apparatus not found"; update mirrors),
  SCH-8 (`get_active_shift_for_apparatus` returns Optional[Shift], no 500),
  SCH-1/2/3/4/6 hold. **Latent-500 lens clears:** shift enum columns
  (assignment_status/pattern_type/position/status) are properly typed/validated in the
  scheduling schemas — 0 free-str. **Swept SCH2-1** — 7 boolean-column E712
  (Shift.is_finalized ×3, ShiftPattern.is_active, MemberLeaveOfAbsence.active ×2,
  TrainingRequirement.active) → `.is_()`. SCH-5 (swap accept-path design change) and
  SCH-6 residual stay flagged. 109 scheduling tests pass (DB-heavy module; db_session
  errors are the no-MySQL limit). Gate: flake8/black clean; tsc n/a. No CHANGELOG. See
  scheduling.md → Pass 3. Next: B20 finance.

- **B20 finance ✅ (pass 3) — B15–B20 batch complete.** Two standing flags closed
  this session and re-verified: **FIN-4 RESOLVED** (person-based SoD —
  `assert_different_person` on mark_pr_paid/mark_expense_paid/issue_check/waive_dues,
  Decision 1) and **FIN-5 RESOLVED** (`restrict_to_user` scoping, Decision 3). **Fixed
  FIN2-1** (latent-500): 13 free-str enum fields (applies_to/step_type/approver_type/
  frequency/expense_type/mapping_type/priority) across 8 request schemas mapped to
  strict ENUMs, no validator, stored raw → 500. Added a shared `_enum_check` +
  `@field_validator`s — input validation only, money math untouched. **8 tests
  added**; finance unit tests pass. E712 already clean (pass 2). FIN-7 residual
  (float→Decimal) + FIN-N stay flagged. Gate: flake8/black clean; tsc n/a. CHANGELOG
  updated. See finance.md → Pass 3.

- **B21 orgs, roles & users ✅ (pass 3) — verified clean, no code change.** Re-verified
  the permission-ceiling guards on the highest-risk (privilege-escalation) module:
  ORU-7a/7b (`_enforce_permission_grant_ceiling`/`_enforce_role_edit_ceiling`,
  roles.py 51/87 wired at 228/312/327/452) and **ORU-7d CRITICAL**
  (`_enforce_rank_grant_ceiling`, users.py 673, wired into create_member 234 +
  update_user_profile 1314; test_rank_grant_ceiling.py 4/4 pass). Latent-500 lens
  clean (identifier_type/leave_type/organization_type/status properly typed); E712-free
  across role/org/user services. ORU-7c (org-wide member-role mass-escalation) stays
  flagged. No CHANGELOG. See orgs-roles-users.md → Pass 3. Next: B22 compliance & skills.

- **B22 compliance & skills ✅ (pass 3).** Re-verified CS-10 (`_authorize_test_write`
  refuses examiner==candidate, test 2/2) and **CS-9 recipient audit confirmed** (the
  allow-list was resolved this session via Decision 2 — `audit_external_recipients` in
  `_email_report`). CS-1..7/CS-11 hold. **Latent-500 lens N/A** (no strict enum
  columns on the compliance/skills models). **Swept CS2-1** — 2 boolean-column E712
  (compliance_config `TrainingRequirement.active`, skills_testing `SkillTest.is_practice`)
  → `.is_()`. CS-8 attestation SoD + CS-9 monthly windowing stay flagged. Gate:
  flake8/black clean; tsc n/a. No CHANGELOG. See compliance-skills.md → Pass 3.
  Next: B23 security, audit & IP.

- **B23 security, audit & IP ✅ (pass 3).** Re-verified SEC-6 (security_monitoring
  resolves + org-scopes each alert), SEC-10 (audit stamps organization_id into the
  hash-chain input, v3; reads/exports filter it), SEC-1..9 hold. **Latent-500 lens
  clean** — the only enum column (`severity`) is server-set, not a client input.
  **Swept SEC2-1** — 2 boolean-column E712 (security_monitoring
  `SecurityAlertRecord.acknowledged`, ip_security `CountryBlockRule.is_blocked`) →
  `.is_()`. SEC-2 residual (DB-level tail-truncation detection) stays flagged. 354
  security/audit tests pass. Gate: flake8/black clean; tsc n/a. No CHANGELOG. See
  security-audit-ip.md → Pass 3. Next: B24 core infra.

- **B24 core infra ✅ (pass 3) — verified clean, no code change.** Re-verified the
  crypto/CSV/middleware foundation: CI-1 (SafeCsvWriter on the exporters), CI-4
  (decrypt narrows to `except InvalidToken`; genuine AES-256-GCM InvalidTag
  propagates), CI-5 (AES-256-GCM @ 600k PBKDF2). Pitfall #4 followed —
  `security_middleware.py` explicitly does NOT use BaseHTTPMiddleware (all pure ASGI).
  E712-free across app/core/ and main.py. Latent-500 lens N/A (foundational code, no
  enum request schemas). CI-9/CI-4-full/CI-10-residual/CI-11 stay flagged. No
  CHANGELOG. See core-infra.md → Pass 3. Next: B25 onboarding.

- **B25 onboarding ✅ (pass 3).** Re-verified ONB-3/ONB-9 (completion guard `if
status.is_completed: raise` + second-org/second-owner replay guards) and ONB-8
  (`/status` minimal post-completion body) hold. **Latent-500 lens N/A** — no
  dedicated onboarding schema module; the flow reuses the validated user/role/org
  schemas. **Swept ONB2-1** — 2 boolean-column E712 (`OnboardingStatus.is_completed`)
  → `.is_()`. ONB-7 (role-editor client permissions) + ONB-8 residual stay flagged. 11
  onboarding tests pass (DB-heavy integration tests hit the no-MySQL limit). Gate:
  flake8/black clean; tsc n/a. No CHANGELOG. See onboarding.md → Pass 3. Next: B26
  public-portal.

- **B26 public-portal ✅ (pass 3) — verified clean, no code change.** Re-verified the
  unauthenticated surface: PP-1 (webhook constant-time verifiers verify_shared_secret/
  verify_hmac_signature; API-key prefix-scan + constant-time compare), PP-4
  (public_rate_limit before expensive work on feeds/display), PP-2/3/5/7 hold.
  E712-free across app/api/public/. Latent-500 lens N/A/clean — the public surface is
  read/webhook; the one public write (form submission) goes through the forms schemas
  validated in B13 (FORM2-1). PP-6 (token-at-rest infra/schema) + PP-7 residual stay
  flagged. No CHANGELOG. See public-portal.md → Pass 3. Next: B27 frontend shared.

- **B27 frontend shared ✅ (pass 3) — verified clean, no code change; Tier B pass 3
  COMPLETE.** The backend enum-latent-500/E712 lenses don't apply to the frontend; the
  frontend-specific checks were re-run: FE-2 (PII list endpoints stay in
  UNCACHEABLE_PREFIXES, trailing-slash bug fixed — `/users` covers the list; the
  Decision-2/3 PII gating interacts here and the excluded set is intact), FE-1
  (`toAppError` object/array detail), auth invariants (httpOnly cookies, shared
  refreshPromise, CSRF, no token in localStorage), banned date/number APIs (ESLint
  enforced). Definitive gate: `tsc --noEmit` 0; eslint 0 across services/utils/hooks/
  contexts/components; 476 shared-layer tests pass (27 files). See frontend-shared.md
  → Pass 3.

---

## 🏁 Tier B pass 3 complete (2026-08-09) — all 27 features re-reviewed

Tier B (B1–B27) has now been through a **third** full pass. Pass 3's throughline was
the **B1 latent-500 enum lens** — a request field typed as free `str` mapping to a
strict MySQL `ENUM` column, inserted raw, 500ing on a bad value. It paid off with
**7 genuine 500-fixes** (B1 medical-screening, B6 meetings, B9 membership-pipeline,
B11 notifications, B13 forms, B17 events — the widest at 9 schemas, B20 finance — in
the money module) and, just as importantly, **numerous false positives cleared by
reading** rather than blind-fixing (Literal types, String columns, coercion paths,
existing `@field_validator`s, `pattern=` constraints, update-schemas that omit the
field). Two cross-tenant/behavior finds surfaced from fresh reading (B7 EC2-4 — a
read-leak pass 2 had misclassified as integrity-only; B2 AP2-2 closure), and the
`== True/False # noqa: E712` debt was swept module-by-module (≈**90 comparisons**
across the services, keeping the one intentional `json_extract == True`). Every
owner-decision fix from earlier this session (Money SoD, TR-5, external-recipient
audit, RPT-3/INT-3/FIN-5 read-gates → FIN-4/FIN-5 reconciled) was re-verified landed.
Same discipline throughout: verified/safe fixes only, product/behavior/migration items
flagged, regression tests added, gate green (flake8/black/tsc/eslint; DB-backed tests
are the known no-MySQL sandbox limit). Tier A remains ✅ (not re-run in pass 3).

## 🔄 Pass 4 opened (2026-08-09)

Tier B reset to ⬜ for a fourth full pass; Tier A remains ✅ (front-loaded,
never-reviewed surfaces already covered three times — not re-run unless directed).
Pass 4 starts from pass-3's landed fixes and the owner-decision closures: re-verify
they still hold, confirm no regression re-opened a fixed finding, and widen the lens
for anything still flagged in `KNOWN_LIMITATIONS.md` (the remaining
migration/behavior/product items — e.g. MS-1 PHI-at-rest, the FIN-7 float→Decimal
refactor, the FORM-4/5 and CS-8 product decisions, and the module-specific residual
FK sweeps like INV-4). Pass 3 drove the latent-500 enum lens and an E712 sweep to
completion across all 27 modules, so pass 4's marginal value is in the deeper,
migration-shaped and product-decision items rather than another mechanical sweep.
Next feature: **B1 medical-screening**.

### Pass 4 log

- **B1 medical-screening ✅ (pass 4) — MS-1 closed: PHI encrypted at rest.** The
  four PHI columns on `screening_records` (`provider_name`, `result_summary`,
  `result_data`, `notes`) were plaintext; MS-1 has been the top flagged follow-up
  since pass 1. Closed it safely without a backfill-risk migration: (1) added a new
  transparent `EncryptedJSON` column type alongside `EncryptedText`
  (`app/core/encrypted_types.py`) — `json.dumps`/`loads` around the payload, and a
  legacy-read path that `json.loads` a pre-encryption `JSON`→`TEXT` row; (2)
  converted the three text/identity columns to `EncryptedText` and `result_data`
  to `EncryptedJSON` (`app/models/medical_screening.py`); (3) wrote the Alembic
  migration (`20260809_0001_encrypt_medical_screening_phi.py`) — alters
  `provider_name` `VARCHAR(255)`→`TEXT` and `result_data` `JSON`→`TEXT`, then
  encrypts existing rows in place, with a reversible `downgrade()`. Safe because
  `EncryptedText`/`EncryptedJSON` return legacy plaintext untouched on
  `InvalidToken`, and a repo-wide search confirmed none of the four fields is used
  in a `WHERE`/`filter`. **7 DB-free tests** (`tests/test_encrypted_types.py`, 12
  cases) pin round-trip / ciphertext-at-rest / legacy tolerance for both types.
  MS2-5 enum validators re-verified intact. **Caveat:** the migration `ALTER`s +
  backfill can't run in the no-MySQL sandbox — must be verified in CI/staging with
  a DB backup first; partial runs are safe to re-run. Gate: flake8 0 · black clean
  · tsc n/a. See medical-screening.md → Pass 4. Next: B2 apparatus.

- **B2 apparatus ✅ (pass 4) — invariants re-verified, no code change.** Pass 3
  closed every code item; pass 4 confirmed the landed state holds: `assert_in_org`
  wired at 17 sites (create + update FK classes), 0 E712 noqa, `fuel_type`
  enum-typed (latent-500 lens clean). Open items unchanged (a MySQL-backed
  integration test blocked by the no-DB sandbox; a future maintenance/EVOC
  business-logic depth read). See apparatus.md → Pass 4.

- **B3 inventory ✅ (pass 4) — INV-4 closed: the dedicated XC-1 FK-scoping sweep.**
  Did the one substantive item the prior passes deferred: ~13 create/update methods
  persisted client-supplied FK ids (category parent, item location/storage/
  variant-group/assignee, maintenance performed_by, write-off clearance, return
  assignment/issuance/checkout, reorder item/category, equipment-kit line items,
  reorder-from-plan stock category) without an in-org check. Mapped every FK via a
  sub-agent (all targets org-scoped), then validated each with the shared
  `assert_in_org(..., allow_none=True)` — two DRY helpers (`_assert_item_fks_in_org`,
  `_assert_reorder_fks_in_org`) where a method group shares the FK set, direct
  calls elsewhere. `create_reorder_from_plan` now fails closed on a foreign stock
  category (it previously stamped the client id as a dangling FK). `EquipmentKitItem`
  child FKs validated directly (no org column of its own). Added `DepartureClearance`/
  `StorageArea`/`Location` imports. Integrity-only class (read-leak subset already
  closed in INV2-1), so a foreign id is now a clean `ValueError → 400`, no behavior
  change for valid callers. **10 DB-free tests** (`test_inventory_inv4_fk_scoping.py`).
  Closes the biggest standing item on the module. Gate: flake8 0 · black clean · tsc
  n/a. See inventory.md → Pass 4.

- **B4 facilities ✅ (pass 4) — invariants re-verified, no code change.**
  `_assert_facility_in_org` wired at 10 sites (all 9 `facility_id` update paths +
  `update_compliance_item`'s `checklist_id`), 0 E712 noqa, 16 enum columns all
  enum-typed (latent-500 clean). One open item: FAC-4 (`list_facilities` `search`
  wired but not exposed on `GET /facilities`) — an owner call, not a bug. See
  facilities.md → Pass 4.

- **B5 elections ✅ (pass 4) — 2 E712 the pass-3 sweep missed (ELEC2-2).** Pass 3's
  ELEC2-1 swept the 31 E712 in `election_service.py` but missed two in the endpoint
  file `elections.py` (`Candidate.accepted == True  # noqa: E712` at lines 409/3504,
  a Boolean column). Swept both to `.is_(True)`; the module (service + endpoints) is
  now fully E712-free. Headline invariants (create_candidate FK validation,
  CandidateUpdate no-FK, get_client_ip, cache exclusion, enum-typed status)
  re-verified. Gate: flake8 0 · black clean. See elections.md → Pass 4.

- **B6 meetings & minutes ✅ (pass 4) — MM2-3 resolved.** Pass 3 flagged
  `status`/`priority` free-str fields for per-field verification. Did that across
  both action-item stacks: the `app.schemas.minute` → `MinuteService` fields
  (`Motion.status`, `ActionItem.priority`/`status`) are **already safe** — the
  service coerces through the enum constructor (`MotionStatus(...)`), raising a
  caught `ValueError → 400`, so they're false positives (the pass-3 note also
  misread `priority` against the wrong model's Integer column). The genuine gap was
  the `app.schemas.meetings` → `MeetingsService` fields `MeetingUpdate.status` and
  `ActionItemUpdate.status`, applied via a blind `setattr` (bad value reaches
  MySQL: 500/DB-error under strict mode, silent `''` under non-strict). Fixed with
  `@field_validator`s (shared `_validate_enum` helper) → clean 422. **10 tests**
  (`test_meetings_status_validation.py`). Gate: flake8 0 · black clean · tsc n/a.
  See meetings-minutes.md → Pass 4.

- **B7 equipment-check ✅ (pass 4) — invariants re-verified, no code change.** EC2-4
  read-leak fix (item_names lookup org-filtered), EC2-3 write-side `_validate_item_fks`,
  and the three latent-500 endpoint guards all hold; both services E712-free. Open:
  EC-11 (feature), EC-7 residual (owner permission call). See equipment-check.md → Pass 4.

- **B8 documents ✅ (pass 4) — invariants re-verified, no code change.** DOC-6
  `assert_in_org` guards (6 sites), DOC2-1 name enrichment, E712-free both services.
  Open: DOC-4/DOC-5 owner decisions; the `get_folders`→`can_access_folder` ACL
  consolidation left flagged (a drift-risk refactor that wants its own DB-backed
  pass, not a rotation tick). See documents.md → Pass 4.

- **B9 membership pipeline ✅ (pass 4) — MP2-5: two client-FK gaps the MP-5 sweep
  missed.** A full FK audit (sub-agent) confirmed everything MP-5/MP2-2 hardened
  holds, and found two writes that stored a client-supplied FK raw: (1)
  `add_prospect_document.step_id` — the one MP-5 sibling skipped; now guarded with
  the same `step in prospect.pipeline.steps` check its siblings use; (2)
  `email_template_id` on `create_pipeline`/`add_step`/`update_step` — a FK to the
  org-scoped `EmailTemplate`, not in `_STEP_PROTECTED_FIELDS`; now validated via a
  shared `_assert_email_template_in_org` (assert_in_org, allow_none). Also fixed a
  latent-500: the three step-writer endpoints had no `except ValueError` (only
  reorder/prospect did), so the new guards would have 500'd — added the module-standard
  400 wrapper. 6 tests. See membership-pipeline.md → Pass 4.

- **B10 messaging ✅ (pass 4) — invariants re-verified, no code change.** MSG-2
  `_validate_targeting` wired into create/update, org-scoped `_targeted_users` choke
  point, enum-typed priority/target_type, E712-free both services. Open: MSG-3
  (test-email design), get_inbox pagination. See messaging.md → Pass 4.

- **B11 notifications ✅ (pass 4) — NOTIF2-3 DNS-rebinding residual closed at send
  time.** The push SSRF residual (a public host re-pointed at an internal IP after
  subscribe) is now caught where it matters: `_send_one` calls the shared
  `assert_outbound_url_safe` immediately before `webpush` (re-resolves, fails closed
  on a private IP), and `send_to_user` skips a now-non-public endpoint. Running the
  guard at _send_ time — not subscribe time — sidesteps the test-harness collision
  pass 3 flagged; it's gated to production/staging so the loopback wire-format tests
  (development env) still dispatch, and the subscribe-time IP-literal/localhost guard
  still runs everywhere. 4 DB-free tests. See notifications.md → Pass 4.

- **B12 integrations ✅ (pass 4) — invariants re-verified, no code change.** INT-1
  send-time SSRF (`assert_outbound_url_safe` at store+send in all 5 channel
  services), INT-3 read gate, INT-4 `exclude_unset` merge all hold; E712-free.
  Doc correction: pass 2's "INT-1 more robust than B11's push fix" note is
  superseded — B11 pass 4 gave push the same send-time guard, so the two outbound
  surfaces have converged. Open: INT-5 allowlist (owner decision). See integrations.md.

- **B13 forms ✅ (pass 4) — full FK re-audit; the one residual re-confirmed
  non-security, no code change.** A fresh exhaustive client-FK audit (sub-agent)
  found no new cross-org write gap: FORM-1/2 integration writes covered,
  `field_mappings` validated against the form's own fields, submit-path integration
  FKs `_entity_in_org`-checked. The only finding is the already-flagged BXC-1
  `condition_field_id` residual — a _soft_ reference (no DB FK), no org column,
  never dereferenced server-side (drives client-side conditional visibility only),
  so a foreign value is a dangling reference, not cross-org reach. Left flagged: the
  worthwhile hardening is a _same-form_ validation (correctness, not security), but
  its builder semantics (self-referential fields created in the same call, server-gen
  ids) want a DB-backed pass, not a rotation-tick guess. See forms.md → Pass 4.

- **B14 grants & fundraising ✅ (pass 4) — full FK re-audit: zero gaps, no code
  change.** Money module, so the FK surface got the closest look: every
  create/update writer's client FK is validated (`_validate_application_fks`,
  `_budget_item_in_application`, `_entity_in_org`, `_validate_pledge_fks`,
  `_validate_fundraising_event_fks`, `assert_in_org`) or popped from the org-verified
  URL path; the three response-only fields (`Donor.user_id`,
  `GrantExpenditure.approved_by`, create-path `assigned_to`) can't be client-injected.
  Open: GF-7/GF-8/GF-9 (product/refactor; GF-8 anonymity-in-staff-views is a genuine
  product decision). See grants-fundraising.md → Pass 4.

- **B15 admin-hours ✅ (pass 4) — invariants re-verified, no code change.** AH-4/AH-6
  separation-of-duties (`assert_different_person` + bulk self-skip), AH-1 PENDING
  default, AH-5 org-scoping, enum-typed request fields, E712-free all hold. Open:
  per-org SoD toggle (product/config). See admin-hours.md → Pass 4.

- **B16 reports & analytics ✅ (pass 4) — invariants re-verified; RPT-7 reconfirmed
  defensive-only, no code change.** RPT-1 cross-org leak guard, RPT-2 `_safe_int`,
  RPT-3 PII gate hold; E712-free. RPT-7 (the `except ValueError→400` wrapper on
  `/generate`+`/run`) re-traced and left flagged — both paths already map the
  generators' `{"error"}` dict to 400 and dates/filters are Pydantic-validated, so
  there's no `ValueError` path today and the wrapper would be dead code
  (anti-speculation). Open: RPT-6 (>100% completion edge), RPT-5c (float→Decimal).
  See reports-analytics.md → Pass 4.

- **B17 events ✅ (pass 4) — EV2-2: a cross-org read-leak + a dangling FK on the
  location paths.** A fresh full FK audit (sub-agent) confirmed EV-8/BXC-1 hold on
  every event-write path and found two location FKs on the adjacent surfaces: (1)
  `schedule_request` (event-request→event) stored `event_location_id` unvalidated
  when `create_calendar_event` was false (the default), and `_get_location_name`
  wasn't org-scoped — so a foreign location's name leaked into `event_location_name`
  (a real XC-1 read-leak); fixed two-layer (org-scope the enrichment + validate on
  write via assert_in_org → 400). (2) `create_template`/`update_template` stored
  `default_location_id` unvalidated (dangling-only, not projected); fixed with a
  shared `_assert_template_location_in_org` + the module-standard `except ValueError
→400` on both template endpoints (previously absent — latent-500). 6 tests. See
  events.md → Pass 4.

- **B18 training ✅ (pass 4) — TR-6: external-credential decrypt now fails closed.**
  `ExternalTrainingSyncService._decrypt_field` caught `except Exception: return
value`, so a genuine GCM auth failure (InvalidTag — tampered/wrong-key) handed the
  raw stored value to the external LMS as a live credential. Narrowed the catch to
  `except InvalidToken` (the legacy-plaintext case) so InvalidTag propagates and
  fails closed — the same posture as the MS-1 EncryptedText type. 4 tests. The LOW
  not-projected dangling-FK batch (session/recert/recurring/waiver + sync backstops)
  stays a deliberate future FK-hardening batch. See training.md → Pass 4.

- **B19 scheduling ✅ (pass 4) — invariants re-verified, no code change.** SCH-7
  `apparatus_id` in-org validation, SCH-8 no-500, update-bypass clean, E712-free.
  Open: SCH-5 (swap workflow), SCH-6 residual (conditional on unbuilt station link).
  See scheduling.md → Pass 4.

- **B20 finance ✅ (pass 4) — invariants re-verified, no code change.** FIN-4
  disburse-side SoD (`assert_different_person`, 6 refs), FIN-5 view scoping,
  `_validate_finance_fks` (13 refs), FIN2-1 enum validators hold; E712-free; FIN-N
  re-confirmed not-live. Open: FIN-7 (float→Decimal refactor + pagination). See
  finance.md → Pass 4.

- **B21 orgs/roles/users ✅ (pass 4) — invariants re-verified, no code change.** The
  privilege-escalation ceiling guards (ORU-7a/b permission+role-edit, ORU-7d CRITICAL
  rank-grant) all wired; latent-500 clean; E712-free. Open: ORU-7c (org-wide member
  role mass-edit — intended but sharp, owner decision). See orgs-roles-users.md.

- **B22 compliance & skills ✅ (pass 4) — full FK re-audit: zero gaps, no code
  change.** A fresh exhaustive client-FK audit (sub-agent) across all four services
  found every writer covered: skill-test `template_id`/`candidate_id` org-scoped
  selects, `requirement_id` via `_validate_requirement_link`, `add_test_viewer`
  user_id in-org (Pitfall #14c); compliance-profile `requirement_ids`/`role_ids`/
  `category_id` via `_validate_profile_fks` on create AND update. CS-8/CS-10 hold.
  Open: CS-8 attestation, CS-9 monthly windowing (product/feature). See
  compliance-skills.md → Pass 4.

- **B23 security/audit/IP ✅ (pass 4) — invariants re-verified, no code change.**
  SEC-6 alert org-scoping, SEC-10 audit org-column filter, SEC-2 tail cross-check,
  DoS caps/LIKE/geo all hold; E712-free. Open: SEC-2 residual (external chain-tip
  attestation, infra). See security-audit-ip.md → Pass 4.

- **B24 core-infra ✅ (pass 4) — invariants re-verified, no code change.** CI-1
  SafeCsvWriter, CI-4 InvalidToken-narrow decrypt (same fail-closed posture as B1/B18
  this session), CI-5 AES-256-GCM, Pitfall #4 pure-ASGI middleware all hold;
  E712-free. Open: CI-9/CI-4-full/CI-11/CI-10 (ops/config/migration-gated). See
  core-infra.md → Pass 4.

- **B25 onboarding ✅ (pass 4) — ONB2-2: 4 E712 the pass-3 sweep missed.** Pass 3's
  ONB2-1 swept 2 `is_completed` E712 and claimed "E712-free," but 4 more survived in
  `api/v1/onboarding.py` (`Organization.active`, `Role.is_system` — boolean columns).
  Swept all 4 to `.is_(...)`; module now genuinely E712-free (same class as B5's
  ELEC2-2). Open: ONB-7 (role editor product), ONB-8 residual. See onboarding.md.

- **B26 public-portal ✅ (pass 4) — invariants re-verified, no code change.** PP-1
  constant-time webhook auth, PP-4 rate-limit-before-work, PP-2/3/5/7 escaping/regex
  guards, per-org api-key scoping all hold; `app/api/public/` E712-free. Open: PP-6
  (Redis limiter + two-column status token — infra/schema), PP-7 residual. See
  public-portal.md → Pass 4.

- **B27 frontend shared ✅ (pass 4) — invariants re-verified, no code change; Tier B
  pass 4 closed.** FE-2 HIPAA cache exclusion, FE-1 object-detail handling, httpOnly
  auth / CSRF / refreshPromise, banned date/number APIs all hold. Open:
  frontend-cleanup follow-ups (a future dedicated iteration). See frontend-shared.md.

---

## 🏁 Tier B pass 4 complete (2026-08-09) — all 27 features re-reviewed

Tier B (B1–B27) has now been through a **fourth** full pass. Where pass 3's
throughline was the latent-500 enum lens, pass 4's was the **deeper, migration- and
audit-shaped items** pass 3 had deferred — plus a **fresh, exhaustive client-FK
re-audit** (via sub-agents) of the largest write-surface modules to catch anything
the incremental passes missed. Headline outcomes:

**Substantive fixes (10 modules):**

- **B1** MS-1 — PHI encrypted at rest (new `EncryptedJSON` type + Alembic migration).
- **B3** INV-4 — the deferred ~13-method inventory FK org-scoping sweep.
- **B6** MM2-3 — the two genuinely-unsafe meeting/action-item `status` validators.
- **B9** MP2-5 — two client-FK gaps the MP-5 sweep missed (`add_prospect_document`
  step, step-writer `email_template_id`) + a latent-500 endpoint wrapper.
- **B11** NOTIF2-3 — push DNS-rebinding SSRF closed at **send** time (the insight
  that sidestepped the test-harness collision that kept it deferred).
- **B17** EV2-2 — a real cross-org **read-leak** (`schedule_request` location) + a
  dangling template FK, found by the fresh FK audit.
- **B18** TR-6 — external-credential decrypt now **fails closed** (`InvalidTag`
  propagates instead of serving an unverified credential).
- **B5** ELEC2-2 / **B25** ONB2-2 — E712 residuals two prior "E712-free" claims had
  missed (endpoint files the service-only sweeps skipped).

**Fresh FK re-audits that came back clean** (verify-only with evidence, not a rubber
stamp): **B14** grants (money module), **B13** forms (one already-flagged
non-security dangling ref), **B22** compliance/skills. Cross-tenant discipline
(assert_in_org / is_in_org / `_validate_*_fks` / org-scoped fetch) is now
comprehensively verified across the write surface.

**Convergence noted:** B11's send-time push guard now matches B12 integrations'
outbound SSRF re-check, and the fail-closed decrypt posture (B1 EncryptedText, B18
`_decrypt_field`, B24 CI-4) is consistent across the crypto surface.

Same discipline throughout: verified/safe fixes only; product/behavior/migration/
infra items flagged in the module docs + `KNOWN_LIMITATIONS.md`; regression tests
added for every code change; gate green (flake8/black/tsc/eslint; DB-backed tests
are the known no-MySQL sandbox limit; the migration `ALTER`s need CI/staging
verification). Tier A remains ✅ (front-loaded surfaces, not re-run in pass 4).

---

## 🔄 Pass 5 opened (2026-08-09)

Tier B **and Tier A** reset to ⬜ for a fifth full pass — pass 5 covers **all 36
features** (A1–A9 + B1–B27), re-run at owner direction (2026-08-10), driven as an
overnight autonomous `/app-review` loop. Four passes have now driven the mechanical
lenses to completion — the
latent-500 enum sweep, the E712 sweep, and the cross-tenant client-FK re-audit are
done and comprehensively verified across the write surface, so pass 5's marginal
value is **not** another sweep of those. What remains, and where pass 5 should look:

- **The flagged items still open in `KNOWN_LIMITATIONS.md` and the module docs** —
  now mostly product/behavior/infra/migration decisions rather than defects. Pass 5
  should (a) re-verify every pass-1..4 fix still holds (no regression re-opened a
  finding), and (b) pick off any flagged item that has since become safely
  closeable, the way pass 4 closed MS-1 once `EncryptedText` made a backfill-free
  migration possible. Candidates: FIN-7 float→Decimal (money-math refactor), the
  training dangling-FK batch (session/recert/recurring/waiver — LOW, not projected),
  the B13 forms `condition_field_id` same-form correctness check, RPT-6 (>100%
  completion edge), PP-6 (Redis limiter + two-column status token), CI-4 full
  fail-closed decrypt (gated on the app-wide encryption backfill), CI-11.
- **Depth reads beyond tenant isolation** — the business-logic corners the
  security-first passes deliberately didn't reach (e.g. the apparatus
  maintenance-scheduling / EVOC logic, the finance approval-chain state machine),
  each as its own focused iteration.
- **The MS-1 migration** must be verified against real MySQL (CI/staging, with a DB
  backup) before deploy — carry this forward until confirmed.

Same discipline as always: verified/safe fixes only, flag the rest, regression tests
for every change, gate green. Next feature: **B1 medical-screening**.

### Pass 5 log

- **B10 messaging & communications ✅ (2026-08-13, owner-requested, taken out of
  rotation order).** The owner asked for a review of department messaging —
  "make sure everything works as described and matches the screenshots" — so
  this pass ran the docs/screenshots-accuracy lens rather than re-deriving the
  four security passes. **Both training screenshots verified element-for-element
  against the shipped UI** (compose form incl. the Post→Schedule button swap and
  helper text; acknowledgment report incl. the owes-first sort and state
  labels), and every documented behavior traced to code: routes/permissions,
  read-vs-acknowledge pending semantics, scheduling (15-min publish task,
  clear-before-deliver, no re-schedule of published), soft-delete evidence
  retention, persistent semantics, rename-safe role targeting, SMS
  consent/preference/Twilio gates, author exclusion, fail-open per-org rate
  limits, cache exclusion. **1 MED doc-accuracy fix (MSG2-2):** the delivery
  matrix in _five_ documents (technical doc, training guide, wiki, two YouTube
  scripts) still described the pre-AUTH-2 design — "Normal/Important don't
  email" — while the code deliberately emails **every** message as the
  record-of-notice channel (owner rule 2026-08-05, tests assert it); the wiki
  even claimed an email opt-out that doesn't exist. An officer following the
  guide would post a "Normal" FYI believing it stays in-app and email the whole
  department. All five corrected to match the code, plus the stale escalation
  comment in `endpoints/messages.py`. **3 small fixes:** MSG2-3 (the last
  messaging `# noqa: E712` — in `run_publish_scheduled_messages`, missed because
  it lives in `scheduled_tasks.py`), MSG2-4 (`apiCache.ts` mislabeled
  `/messages` as "member-to-member" messaging, which the app doesn't have),
  MSG2-5 (migration list cited the pre-renumber `20260720_0001` deleted_at
  filename). **1 flagged (MSG2-6, owner call):** the dashboard card loads the 10
  newest inbox messages with `include_read` defaulting true, so an unpinned
  persistent notice can be paged off the card — against the guide's "stays until
  leadership takes it down"; the backend filter exemption for a
  `include_read:false` dashboard already exists. Mirrored to KNOWN_LIMITATIONS;
  workaround is pinning. Gate: flake8 0 · black clean · tsc 0 · eslint 0 ·
  messaging backend tests 57 passed · frontend touched-area tests 187 passed
  (13 files) · `test_push_service.py` collection error is the sandbox's
  unbuildable optional `pywebpush` dep, pre-existing. See messaging.md → Pass 5.
- **MSG2-6 closed (2026-08-13, owner-directed follow-up).** The owner took the
  flagged option: the dashboard card now loads `getInbox({ include_read:
false, limit: 10 })`, showing only pending + persistent messages — resolved
  messages drop off on the next load (never mid-read; the just-clicked message
  is marked in place), and read messages can no longer page a persistent
  standing notice off the card. The backend filter exemption already existed
  for exactly this caller, so the change is one call-shape + state-handling
  comments. **3 Dashboard tests added** (exact call shape — fails against the
  old call — pending/persistent rendering + badge + unread count, card hidden
  when nothing pending); the test's `messagesService` mock extended, not
  weakened. Guides updated to the needs-attention semantics (incl.
  `00-getting-started.md`'s wrong "urgent items first" sort claim);
  KNOWN_LIMITATIONS entry marked resolved with the documented residual edge
  (10+ simultaneously _pending_ newer messages; pinning wins). Gate: tsc 0 ·
  eslint 0 · Dashboard tests 16 passed (was 13).
- **A1 storefront & payments ✅ (pass 5) — SF-8, a HIGH the first four passes
  could not see.** First Tier A re-run since pass 2; the module has grown ~1.2k
  lines since (endpoints 1597 → 1660 L, service 2965 → 3345 L) and gained the
  payment-policy gate, personalization thread colour/method, window rollups and
  the notification preview surface. Every pass-2 verdict re-verified and still
  holding — `Decimal` end to end, `SafeCsvWriter`, 44/44 routes gated,
  `/orders/mine/*` self-scoped, XC-3 clean, webhook fails closed, SF-4's
  currency guard present. This pass applied the **concurrency lens**, which no
  earlier pass had, and that is where the module is weakest. **2 fixed, 1
  flagged.** **SF-8 (HIGH, fixed):** `_price_lines` locked every cart product
  with `FOR UPDATE` and then compared against a **plain** `SELECT` tally —
  Pitfall #27's second half, with only the first half present. `create_order`
  reads settings and windows before reaching the lock, so its REPEATABLE READ
  snapshot is already open; the loser of two simultaneous submissions blocks on
  the lock, waits, counts, and still sees the tally from before the winner
  committed. Both members are sold the last shirt, and `max_per_member` and a
  window's `quantity_limit` fall the same way. Realistic here because ordering
  is bursty — the window-opened mail goes to the whole department at once.
  **Why four passes missed it:** `test_storefront_locking.py` asserts
  `_lock_products` locks the right ids (the half already correct) and reads as
  coverage of the whole question, while `test_capacity_locking.py` — the
  repository's ratchet for this exact rule — imported six services and not this
  one. Fixed with a `for_update` flag on `_ordered_quantities`, mirroring
  `scheduling_service.get_shift_by_id`; it is a flag rather than an
  unconditional lock because the same helper renders the member-facing store,
  where locking would block submission behind browsing. `FOR UPDATE` on the
  `GROUP BY` + `JOIN` aggregate was run against the live DB before the change
  was written. Ratchet extended: `TestStorefrontStockCapacity` asserts the tally
  locks, the order path passes the flag twice, **and the browse path does not** —
  the third is what stops the next reader collapsing it. **The tally lock alone
  was not the fix, and on its own was worse than the bug** (Codex P2 on PR
  #2446, corrected in `8499603`): those tallies are range reads over a window
  that is empty exactly when it opens, so InnoDB gap-locks that empty range —
  and gap locks do not conflict with each other, so two members ordering
  **different** products both pass `_lock_products` (disjoint product rows),
  both take the same gap, and then each one's `INSERT` is blocked by the other's
  gap lock. InnoDB kills one member's order with a 1213, and different products
  is the _common_ case when a window opens, so the intermediate version traded a
  rare same-product oversell for a frequent different-product failure.
  Reproduced against a real database: **2 deadlocks in 5 rounds** without the
  remedy, **0** with it. The remedy is the half of Pitfall #27 the intermediate
  version skipped — **lock the parent row, not the rows being counted**. Getting
  the granularity of that parent right then took a **second** round of review
  (Codex P3), because the window row is not a sufficient parent: `store_orders`
  is indexed on `(organization_id, window_id)`, so two open windows with empty
  ranges share one gap while their parent rows are different and therefore
  uncontended — and the store supports several open windows at once, which is
  what `other_open_windows` is for. Measured against a real database at each
  step: products only → 2 deadlocks / 5 rounds; + the window row → 0
  same-window but 1 deadlock / 4 rounds across windows; + the organisation → 0
  on both. `_price_lines` now locks the org's `store_settings` row (one per org
  by unique constraint, and `create_order` calls `get_settings()` first so it
  always exists), then the window, then the products, then the tallies — lock
  order organisation → window → products → tallies on every path, so they
  cannot invert. Order placement therefore serializes per organisation rather
  than per window, which is nothing for a department storefront and is what the
  capacity check needs anyway. Guarded by
  `tests/test_storefront_order_deadlock.py`, which exercises **both** cases
  against a real database: disabling the org lock leaves the same-window test
  passing and fails the cross-window one — which is exactly why the second case
  was easy to miss — plus a source guard pinning the lock _order_. That
  detector was itself strengthened after measurement: with a fixed `sleep` and
  orders left in place between rounds it caught the rejected protocol 4/4 in
  isolation but only **2 runs in 3** whole-file, which is how CI runs it. A
  rendezvous replaces the sleep and each round now starts from the empty range
  the gap lock needs; detection is 6/6, clean 3/3.
  **⚠️ The per-org lock missed PR #2446** — committed nine minutes after that
  PR merged (merge `fba00fe` took the branch at `92920e7`, the fix is
  `7b23d66`), so `main` briefly carried the window-only protocol measured at 1
  deadlock / 4 rounds. It ships on the follow-up branch. Everything else from
  A1–A4 was inside the merge.
  **SF-10 (NIT, fixed):**
  dead `exclude_order_id` parameter on the same helper. **SF-9 (MED, flagged):**
  `record_payment` is a read-modify-write on `amount_paid` with no row lock, so
  the webhook's auto-apply landing while a treasurer works the same order loses
  a payment off the ledger and the member is chased for money they sent; not
  fixed because the one-line lock moves transaction boundaries shared by
  `bulk_mark_paid`'s loop and the unauthenticated webhook, and this contract
  flags rather than guesses in a payments path. Two options written up; mirrored
  to KNOWN_LIMITATIONS. Pass-2's webhook-500-on-racing-duplicate item
  re-verified, still open, deliberately left with SF-9. Also noted, **not**
  fixed as out of scope: `CHECKLIST.md` and `CLAUDE.md` both point at
  `docs/endpoint-permissions.md`, which does not exist. Gate: tsc 0 · flake8 0 ·
  black 1101 unchanged · eslint 0 errors / 2 pre-existing warnings · backend 774
  passed, 1 skipped · frontend storefront 185 passed (15 files). DB-backed tests
  **did** run this pass — the session-start hook provides MariaDB and Redis. See
  storefront.md → Pass 5. Next: A2 auth & session lifecycle.
- **A2 auth & session lifecycle ✅ (pass 5) — AUTH-20, the lockout counter, one
  layer up from AUTH-9/AUTH-13.** The most heavily reviewed surface in the
  repository — four app-review passes plus the security-review track's 19
  findings, last touched 2026-09-08 — so this pass took the one lens that had
  produced results here before (concurrency) to the two auth paths AUTH-9 and
  AUTH-13 did **not** cover: the password step and the refresh rotation. Both
  carry the same unlocked read-then-write shape. **1 fixed (MED), 1 flagged
  (LOW).** **AUTH-20 (MED, fixed):** `authenticate_user` counted a failed
  sign-in by reading `failed_login_attempts` off the object the unlocked
  `candidates` query loaded, adding one, and committing — a read-modify-write on
  the exact field the lockout threshold is measured against. N simultaneous
  wrong passwords all read the same value, all write value+1, and the account
  absorbs N guesses per increment. Per-IP rate limiting does not cover this:
  account lockout is the layer that exists for the **distributed** case, where
  every source stays under its own per-IP limit and only the per-account tally
  sees the total. Calibrated honestly as a weakening rather than a bypass — the
  account still locks, just after ~N× more guesses — which is why MED and not
  the P1 that AUTH-9/AUTH-13 carried. **Reproduced, not argued:**
  `tests/test_auth_lockout_race.py` drives two real, independently-committing
  AsyncSessions through `authenticate_user` and asserts the stored counter is 2;
  against the unfixed code it fails with `recorded 1 failure(s), not 2`. The
  race is deterministic rather than lucky because Argon2 is slow — both requests
  read the counter, then both spend ~100-300ms hashing before either writes, so
  the overlap is the whole verify. Fixed with the `with_for_update()` +
  `populate_existing=True` re-read AUTH-9/AUTH-13 established, placed **inside
  the failure branch, after the verify**: taking it earlier would hold a user row
  across every Argon2 hash and hand an attacker a cheaper denial of service than
  the counter defends against, so a second test fails if the lock ever moves
  above the verify. `mfa_login`'s copy of the counter is already covered (both
  consume helpers lock before returning False); the one unlocked path there is a
  request supplying neither code, which is not a guess — recorded, not changed,
  since the tightening would turn a 401 into a 422 for existing clients.
  **AUTH-21 (LOW, flagged):** `refresh_access_token` rotates
  `session.refresh_token` after a plain SELECT, so two concurrent refreshes of
  the same token both write and the loser's client then presents a token that
  matches no session — which the replay branch answers by revoking **every**
  session the member has. Fails closed, but a benign double-fire logs someone out
  everywhere with an audit trail saying token theft. Explicitly **not
  reproduced**, and said so in the write-up; not fixed because a row lock on the
  hottest path in the auth surface is a performance decision, not a mechanical
  one. Three options recorded, including a conditional UPDATE that needs no lock;
  mirrored to KNOWN_LIMITATIONS. **Re-verified still open:** AUTH-15
  (max password age browser-only), AUTH-17 (sessions never reaped),
  `previous_refresh_token`/`_expires_at` still dead (dropping the columns needs a
  migration), and `/check` still has no production caller (left as pass 4 left
  it — wrapper and route are a pair). Finding ids start at AUTH-20 because the
  `AUTH-` prefix is shared with the security-review track and the two have
  **already collided** on AUTH-2/3/14/15; same structural problem recorded for
  `SF-` the same day, and giving one track its own prefix is an owner call.
  Gate: tsc 0 · flake8 0 · black 1102 unchanged · eslint 0 errors / 2
  pre-existing warnings · **full backend suite 11,922 passed, 21 skipped, 0
  failed** (run whole rather than the 433-test auth slice, since
  `authenticate_user` is reached by most of the suite). See auth-session.md →
  Pass 5. Next: A3 scheduled tasks & cron.
- **A3 scheduled tasks & cron ✅ (pass 5) — CRON-40, the scheduler's own claim.**
  **0 fixed, 1 flagged (HIGH).** Five prior passes (two here, three in the
  security-review track, the last on 2026-09-07 — two days before this one) have
  read the 44 runners closely, and `git log --since` on both target files
  returns **no commits**, so re-reading the runner bodies would have re-derived
  pass 3's conclusions rather than adding to them. This pass looked at the layer
  _above_ the runners — `main.py`'s in-process scheduler, which decides which
  worker runs them — and found the one defect that makes every runner's own
  correctness moot. **CRON-40 (HIGH, flagged):** `_scheduled_task_loop` claims
  the scheduler role with a Redis SETNX (`main.py:1739`) and then renews it at
  the bottom of each iteration (`:1789-1798`) with a **plain `set`** — no `nx`,
  no `xx`, no comparison against the PID in the key — and no code path ever
  exits the loop. Three verified facts combine: the TTL is 180s and is refreshed
  only _after_ the whole batch; the first iteration runs **all 43** scheduled
  runners back to back (`last_run` seeds to `0.0` and `time.monotonic()` is
  seconds since boot, so on any host up longer than the longest interval every
  task is due at once); and the losing workers retry every 60s. A first batch
  that overruns 180s therefore lets a second worker claim and enter its own run
  loop, after which the original unconditionally re-sets the key to its own PID —
  taking the claim back without ever learning it lost it. Both then run all 43
  runners every 60s, permanently and silently (each logs "started" once, minutes
  apart, in separate worker logs), and a later overrun adds a third. Production
  runs **four** workers (`backend/Dockerfile:104`), so the effect is members
  receiving event reminders, shift reminders, cert-expiry alerts and inactivity
  warnings two or more times, with every "stamp as sent" write becoming a
  cross-worker race. **There is no backstop:** exactly one of the 44 runners
  (`run_scheduled_emails`) takes its own distributed lock, and it is also the one
  task deliberately excluded from this loop — the codebase already has the
  pattern that would contain this, applied to the task that does not need it
  here. Explicitly **not reproduced** (needs a multi-worker deployment and an
  overrunning batch; the three constituent facts are each verified in source) and
  the write-up says so. Not fixed: this is background-worker coordination in
  production startup code and every remedy changes how workers agree on who
  schedules. Recommended shape recorded — compare-and-swap the renewal via Lua
  and `break` out of the loop when the CAS fails, plus a guard test whose fake
  Redis changes the value underneath the loop; two weaker options (renew during
  the batch, raise the TTL) written up as mitigations rather than fixes.
  Mirrored to KNOWN_LIMITATIONS. **Verified good:** the three-way task registry
  is consistent _and enforced_ — `SCHEDULE` 44 = `TASK_RUNNERS` 44,
  `TASK_INTERVALS_SECONDS` 43, the difference being `scheduled_emails` which is
  in `_MANUAL_ONLY_TASKS` because its own loop drives it every minute. This pass
  checked the **runner/interval** pair specifically: pass 3 verified
  SCHEDULE/TASK_RUNNERS, but the loop is built from `TASK_INTERVALS_SECONDS`, so
  that is the pair whose drift would silently stop a task firing.
  `tests/test_scheduled_task_coverage.py` fails the build in both directions —
  CLAUDE.md #19 done correctly. Both endpoints gated (`run-task` correctly
  stricter at wildcard `system.run_tasks`, since every runner spans all orgs).
  Pass-2's naive-datetime flag is **closed** — it was deferred pending a
  database to verify against, and `run_rolling_recurrence_extend` now uses
  `datetime.now(utc).replace(tzinfo=None)` with the reasoning in the code.
  **Re-verified still open:** CRON-31-7 (`newly_sent` appended after a send
  failure, now `:2972`), CRON-31-8 (due interval stamped sent with zero
  recipients), the Redis-down fail-open (same blast radius as CRON-40 by another
  route), and the `cert_alert_service` per-record N+1. Ids start at CRON-40
  because the `CRON-` prefix is shared **four** ways and `CRON-2` alone currently
  means three different things. Gate (tree as found; no code changed): tsc 0 ·
  flake8 0 · black 1102 unchanged · eslint 0 errors / 2 pre-existing warnings ·
  scheduled-task suites 122 passed, 1 skipped · docs link check 352 files, 0
  broken. See scheduled-tasks.md → Pass 5. Next: A4 email templates & delivery.
- **A4 email templates & delivery ✅ (pass 5) — MAIL-20: a decommissioned
  department kept mailing its members.** Unlike A3, this feature had genuinely
  new ground: ~970 lines since pass 2 (endpoints 671 → 904 L and 11 → 13 routes,
  template service 2,739 → 3,247 L, `email_service` 1,633 → 1,862 L), including
  the footer library and the layout/colourway fields. **2 fixed (1 MED, 1 LOW),
  1 flagged (LOW).** **MAIL-20 (MED, fixed):**
  `_run_scheduled_emails_inner` selected every due `PENDING` `ScheduledEmail`
  across all organizations with **no `Organization.active` filter** — its only
  org check (`if not org`) catches a _deleted_ row, not a deactivated one — so an
  organization switched off keeps sending everything still queued against it, to
  its former members. This is the CRON2-31-11/CRON-31-5 shape, and it had
  already been closed **next door**: the sibling `run_publish_scheduled_messages`
  was fixed as CRON3-31-1 two days earlier, with a comment naming the shape.
  Scheduled _email_ lives in a different function and that pass was scoped to its
  own diff, so this one was never in view — a good argument for the rotation
  running features rather than diffs. Fixed with the canonical join +
  `active.isnot(False)`; filtered rather than retired, so a reactivated
  department keeps its queue instead of this task destroying it in passing.
  **Reproduced:** `tests/test_scheduled_email_active_org.py` fails against the
  unfixed code with the row moved to `failed` and `total_processed: 1` — it _was_
  put through the send path. Worth knowing which assertion carries the weight:
  `result["sent"] == 0` holds either way in a test env with email disabled, so
  the real check is that the row is untouched; a second test asserts an **active**
  org's email is still processed, so the fix cannot degenerate into filtering
  everything out. **MAIL-21 (LOW, fixed):** `delete_attachment` did blocking
  `os.path.isfile`/`os.remove` on the event loop 60 lines below an upload path
  that correctly uses `asyncio.to_thread`. The `to_thread` move is the fix that
  stood; the ordering change shipped alongside it was **reverted** after review
  (Codex P2 on PR #2446, corrected in `3828a5e`). That change committed the row
  delete first and swallowed `OSError`, on the reasoning that a failed commit
  otherwise leaves a row pointing at a missing file and breaks the send path.
  That reasoning was incomplete and the conclusion inverted once the missing
  half was supplied: **the row is the only record the file exists** — nothing
  sweeps `storage/email_attachments` and no orphan-cleanup task exists anywhere
  (verified by repo-wide search) — so committing first and discarding an unlink
  error turns a transient `EACCES`/`EIO` into a member-facing attachment that
  survives forever with nothing pointing at it, while the API answers 204. On a
  HIPAA-scoped system that is a retention problem, not the "wasted bytes" the
  first draft called it; meanwhile the broken-send window it was avoiding is
  **self-healing**, since the retry's unlink raises `FileNotFoundError` and the
  delete then completes. So the original order was already recoverable in both
  directions. The handler now unlinks first and lets a genuine `OSError`
  propagate, leaving the row naming the file so the admin can retry; guarded by
  `tests/test_email_attachment_delete_order.py` (failed unlink leaves the row
  and raises, success removes file before row, already-missing file completes).
  **MAIL-22 (LOW, flagged):** `upload_attachment` sniffs the real MIME, uses it
  to accept/reject, then persists the **client's claimed** `content_type` — the
  expensive correct answer is computed and discarded, and extension and content
  are checked against two independent allowlists but never against each other.
  Not fixed because the obvious fix is wrong: `.docx`/`.xlsx`/`.pptx` are ZIP
  containers that libmagic commonly reports as `application/zip` (which is why
  the allowlist carries both), so storing the detected value would mail Word
  documents as zips. The right change is an extension↔MIME consistency table plus
  a decision on what to do on mismatch. Mirrored to KNOWN_LIMITATIONS.
  **Verified good:** all 13 endpoints gated (AST-enumerated — pass 2's note that
  the multi-line dependency defeats a line grep still holds); the new footer
  library deep-copies `Organization.settings` before a nested write (pitfall #12)
  and escapes both admin line text and substituted values; XC-1 closed on **both**
  scheduled-email write paths, with `update_scheduled_email` offering no way to
  swap `template_id` after the fact — the place this class of gap usually
  survives; and the scheduled-email send path does **not** carry the "marked sent,
  nothing delivered" bug its cron neighbours still have (CRON-31-7), branching on
  `success_count > 0`. **Re-verified still open:** MAIL-4 (arbitrary recipients,
  the standing CS-9 policy call) and a silent no-op where a PATCH with an
  unrecognised `status` returns 200 having written nothing. Ids start at MAIL-20
  because `MAIL-1…5` are used by both this file and MSG-25, and FORM-26 cites a
  `MAIL-4` of its own. Gate: tsc 0 · flake8 0 · black 1103 unchanged · eslint 0
  errors / 2 pre-existing warnings · **full backend suite 11,924 passed, 21
  skipped, 0 failed** (run whole rather than the 1,490-test email slice, since
  the MAIL-20 fix lands in `scheduled_tasks.py`). See email-templates.md → Pass 5.
  Next: A5 course cohorts & syllabus.
- **A5 course cohorts & syllabus ✅ (pass 3) — the shift endpoint, which did not
  exist at pass 2. 2 fixes, 1 flagged.** `POST /cohorts/{id}/shift` and
  `shift_remaining` are new since 2026-08-08 (endpoints 14 → 15, service
  1442 → 1544 lines); the rest of the module was re-verified rather than
  re-derived. Both fixes are in that new code and both are the CC-4 shape — a
  later path diverging from the convention established beside it in the same
  file. **CC-5 (MED, fixed):** the shift added `timedelta(days=N)` to the
  stored **UTC instant**, so a shift across a daylight-saving transition held
  the UTC clock still and moved the wall clock — a 19:00 class on 29 Oct became
  **18:00** on 5 Nov for `America/New_York`, with `_sync_event` pushing the
  wrong time onto the linked event so the RSVP and check-in window followed.
  This is the exact failure pass 1 had singled out as _avoided_, naming the
  naive alternative in as many words; the new endpoint reintroduced it 40 lines
  from a timezone helper it did not call, and it is reachable from the ordinary
  UI control (`CohortDetailPage.tsx:134`), not just the API. Fixed with
  `_shift_local_days`, which converts to the org zone, adds the delta there and
  converts back — the local-first order `resolve_class_datetimes` already uses
  — and normalizes the input, since a value from the driver is naive-already-UTC
  while one built in Python is aware. **CC-6 (MED, fixed):** `_sync_event` goes
  through `EventService.update_event`, which **commits on the same session** and
  raises the attendance lock for any clock change on a finalized event. Classes
  were processed in sequence order, so the first locked class aborted the run
  _after_ every earlier class had been moved and committed — the officer got a
  409 saying the change was refused while the schedule was in fact half-moved,
  with no indication how far it got. `_assert_shiftable` now resolves the
  batch's events in one org-scoped query and refuses before anything is
  mutated. Stated bound: that closes the refusal path, not general atomicity,
  which would need `update_event` not to commit. **CC-7 (LOW, flagged):**
  `from_sequence` **replaces** the future-only bound rather than narrowing it,
  so it moves classes that already happened; the docstring claimed the stricter
  rule, so the docstring was corrected (a doc fix) and the behaviour left alone
  — whether an officer may move a delivered class is a product call, and it is
  API-only today. Mirrored to KNOWN_LIMITATIONS. **Also corrected pass 2's own
  count:** it flagged _three_ catalog-course joins as missing the CC-1 org
  predicate; checked individually it is **two** — `:1499` gained the predicate
  since, `:1415` and `:1601` have not. Ids start at CC-5; the `CC-` prefix is
  shared across review tracks, like `CRON-`/`SF-`/`AUTH-`. Both fixes are
  mutation-verified: restoring `value + delta` fails the DST test with
  `'2026-11-05 18:00' == '2026-11-05 19:00'`, and removing the pre-check fails
  the lock test. The DST test sets its own timezone, because this module's
  autouse `_utc_department` pins the resolver to UTC and under UTC the two
  arithmetics are identical — left on the module default the assertion would
  have been unsatisfiable rather than weak (pitfall #28a). Gate: tsc 0 ·
  flake8 0 · black 1342 unchanged · isort clean · eslint 0 · docs links 419
  files 0 broken · **196 passed** across every test file that imports
  `CourseCohortService` or names a cohort (eight files, listed in the findings
  file) · **whole backend suite 15,689 passed, 21 skipped, 0 failed** in 8:43.
  An earlier version of this entry claimed the suite no longer finished inside
  the session's limits and blamed DB-backed tests added over the preceding three
  weeks; that was wrong and is corrected here so it is not inherited as fact.
  Two stale things in the review sandbox caused all of it — a schema built
  against `main` of 2026-09-10 and never rebuilt after the checkout moved on
  1165 commits (472 failures on an unknown column, and most of the runtime,
  since a test erroring through the ORM is not a fast test), and starlette
  1.6.0 installed against the repo's pinned 1.7.0 (2 failures). Neither fix
  touched the repository. See course-cohorts.md → Pass 3.
  Next: A6 member lifecycle & offboarding.
- **A6 member lifecycle & offboarding ✅ (pass 3) — the +602 lines passes 1–2
  never saw. 2 fixes, 1 hardening, 1 verification mechanised.** Every one of the
  six services has grown since 2026-08-08, two by more than half
  (`membership_tier_service` 267→471, `retention_service` 224→357), so this pass
  went at the growth and at the half of `property_return_service` pass 2
  recorded as _sampled rather than read_. **LIFE-5 (MED, fixed):**
  `advance_all` committed the membership-type changes and _then_ wrote their
  audit events, so on the scheduled path the audit trail was discarded —
  `log_audit_event` opens a SAVEPOINT whose release does not commit the
  enclosing transaction, `_for_each_org` never commits, and the task loop's
  `async with async_session_factory()` only closes the session. **Measured
  rather than reasoned about:** a cron-shaped advance moved a member from
  `active` to `senior` and wrote **zero** `membership_tier_auto_advanced` rows;
  after the fix, one, with the advancement still persisted. It matters more than
  a missing log line because the job is unattended and **clears the operational
  rank** of anyone it moves into an administrative tier — the audit row, which
  carries `cleared_rank`, is the only record those permissions went away. The
  endpoint path survived only because FastAPI's `get_session` commits on
  teardown, which is not something a service should rely on for its own audit
  trail. Fixed by auditing inside the same transaction and committing both
  together, which also closes a smaller pre-existing hole on _both_ paths (the
  change and its record used to commit separately). An AST scan of all six
  services found this site and no other, so it is one fix, not a class.
  **LIFE-6 (LOW, fixed as hardening):** `generate_report` resolved its member
  with no `organization_id` filter. Pass 2 flagged it as defence-in-depth;
  re-verified, the caller count has gone from two to **one** and that one does
  pre-verify, so still not live — fixed rather than flagged a third time
  because it is one line in the single path that builds a letter naming a member
  and stating a chargeable liability. **Anonymization PII coverage mechanised:**
  pass 2 did that diff by hand and recorded the obvious problem with having done
  so; `User` has since gained a column (58→59). It is now a ratchet test — a new
  column fails the build until somebody clears it or names it with a reason.
  Re-run correctly, no PII column is missed, so pass 2's conclusion holds. Worth
  knowing **how my first attempt got it wrong**, since the trap is now encoded
  in the test: `sa_inspect(User).columns` is keyed by column name, which for an
  encrypted field is not the attribute the service assigns (`mfa_secret` vs the
  `_mfa_secret_encrypted` the service correctly writes), so diffing those
  namespaces made a scrubbed field look untouched and briefly suggested MFA
  secrets were ignored — against a docstring that promises them — when they are
  cleared on three adjacent lines. **Verified good:** all six retention record
  classes checked mechanically for the `timestamp_attr` they declare and an
  `organization_id` column (a mismatch would fail inside the per-org `except`
  and silently never sweep); `enforce()` confirmed cron-only, so its raw
  `str(e)` errors never reach a client; both retention endpoints gated, scoped,
  and actually committing; `advance_all`'s row-lock-and-recheck concurrency left
  alone; no float on money anywhere in `property_return_service`. **Re-verified
  still open:** LIFE-2 (FIN-7), LIFE-3 (NULL retention timestamps), the
  pool-issuance valuation disagreement, and the anonymization docstring still
  not mentioning that membership numbers survive. **One self-inflicted failure,
  recorded because it is the second time:** the first lifecycle run showed 4
  failures in `test_audit_retention_archival.py`, which were not a regression —
  the probe that measured LIFE-5 cleaned up its org and user but not the audit
  row it caused, and that row was the only one in `audit_logs`. A probe that
  writes _through a service_ must clean up what the service wrote. Gate: tsc 0 ·
  flake8 0 · black/isort clean · eslint 0 · docs links 422 files 0 broken ·
  lifecycle-related tests **257 passed, 1 skipped**. **The whole-suite run caught one failure the targeted selection could not:** LIFE-6's org filter resolved a query `test_org_scoping_ratchet` had frozen in its baseline, so that entry went stale and the ratchet's both-directions check went red. Line removed (215 → 214 entries); the suite then ran **15,723 passed, 21 skipped, 0 failed**. The lesson is procedural — the pre-commit hook and the lifecycle selection both passed, because neither covers a check that sweeps the repo for a query _shape_; a change touching a globally-policed pattern wants the whole suite. See member-lifecycle.md →
  Pass 3. Next: A7 dashboard & action items.
- **A9 platform ops & data lifecycle ✅ (pass 3).** Pass 2 changed no code — its
  deliverable was reconciling the docs with four sound services — so pass 3 ran
  as a delta, and the delta is large in one place: **`assert_different_person`
  has gone from 4 call sites to 20 across 8 modules**, closing three of pass 2's
  own flags. **4 fixes, 2 flagged.** Two services are byte-identical to what
  pass 2 signed off (`separation_of_duties.py`, `admin_continuity_service.py`);
  `audit_ship_service.py` (136→165) and `data_export_service.py` (169→192) grew
  and were read in full. For the unchanged pair the drift risk is the **call
  sites**, not the service, so all 20 were extracted from the AST with their
  `action=`/`record=` arguments and read individually. **Closed since pass 2:**
  OPS-3 (FIN-4's disbursement half — `mark_pr_paid`, `mark_expense_paid`,
  `issue_check`, `waive_dues` all now compare actor against
  requester/submitter/member), OPS-5 (storefront, five call sites, pass 2's
  option (a)), OPS-6 (the public `approve_by_token` path), and admin-continuity
  went 5→7 guard sites. **OPS-6 closed by a better mechanism than pass 2
  proposed, and its residual recommendation should be dropped rather than
  carried:** an external approver has no Logbook id, so the conflict is enforced
  **by email address** — a step whose `approver_value` is the requester's own
  email is refused unless that step sets `allow_self_approval`, which is exactly
  the chain-config decision pass 2 said the owner had to make. Pass 2 also asked
  to "record `acted_by`/`approver_value` for audit parity"; `acted_by` is a
  **foreign key to `users.id`**, so there is no value an external approver could
  be written into it, and copying the email into the audit payload would put PII
  in a log payload, which CLAUDE.md forbids — the event already carries
  `step_record_id`, the join key to the step holding `approver_value`, so the
  attribution is reconstructible without the disclosure. **OPS-9** — audit
  shipping wrapped the URL guard and the whole batch loop in one
  `except ValueError` labelled "unsafe collector URL", so a misconfigured audit
  **signing key** was reported as a URL problem and sent the operator to the
  wrong setting while the trail kept not shipping; the guard now has its own
  handler and runs _before_ `_get_or_create_state`, so a blocking DNS lookup is
  no longer held across a `FOR UPDATE` lock and a run that cannot ship creates
  no watermark row. It still returns rather than raises on purpose — the first
  shape of this fix let the loop's `ValueError` propagate, which the scheduler
  handles but the manual `/scheduled/run-task` trigger does not wrap, so it
  would have turned a misconfiguration into a 500. **OPS-10** — the personal
  data export resolved each shift-report visibility setting with
  `visibility.get(setting, setting != "show_officer_narrative")`, a second copy
  of a policy `to_visibility_dict()` already owns, defaulting a _missing_ key to
  **visible**; unreachable today (that method always returns every key, hence
  LOW) but an export is the one path where handing a member their officer's
  written evaluation cannot be taken back, so it now fails closed. **OPS-11** —
  `KNOWN_LIMITATIONS.md` **contradicted itself**: the FIN-4 row called the
  disbursement actions "still open" while the money-disbursement row, updated
  through 2026-09-08, recorded them fixed. Verified all seven named methods
  individually: four guarded, two (`void_check`, `unwaive_dues`) correctly
  unguarded because they take no actor and are reversals that move money _away_
  from the actor, one genuinely open (OPS-8). This page's own preamble carried
  the same staleness and more pointedly — it uses FIN-4 as the worked example
  for "read the call site, not the import" and asserted in the present tense
  that those methods "remain gated by `finance.manage` alone", immediately below
  a paragraph warning that overstating open risk is the dangerous direction
  because this is the page a compliance reviewer reads. **OPS-12** —
  `docs/COMPLIANCE.md` mapped ISO 27001 A.5.3 to **one** call site out of
  twenty; implemented pass 2's own future-dev #5 as a coverage section listing
  every guarded path _and_ every deliberately-unguarded one with its reason
  (denial/withdrawal everywhere, the no-actor reversals, `approve_by_token`'s
  address-based check, training auto-approve having no reviewer to compare,
  and `record_dues_payment` as open) — **with a machine check behind it**, since
  that claim rotted precisely because nothing verified it: three AST-walking
  tests assert the guarded module set and call-site total match the table, so a
  new guarded module fails the build until the table is updated. **Flagged:**
  OPS-7 (MED) — audit shipping's `FOR UPDATE` watermark lock serializes only the
  **first batch**, because the per-batch `db.commit()` that makes progress
  durable is also what releases the lock, and `expire_on_commit=False` means
  neither run ever observes the other; no row is lost (at-least-once, and the
  collector gets First-Id/Last-Id to dedupe) but a run can deliver later batches
  twice, and the in-code comment claimed otherwise. Durable per-batch progress
  and whole-run exclusion genuinely conflict, so it needs a run-scoped claim
  (the `core/background_claim.py` shape from CRON-40) rather than a bolt-on.
  OPS-8 (MED) — `record_dues_payment` accepts a `recorded_by`, settles money and
  has no guard, while its exact storefront analogue (`record_payment`, guarded
  after SF-6 found this same shape) and its own sibling `waive_dues` on the same
  record both do; the exemption mechanism already exists (the guard no-ops on a
  missing id), the one-line fix is given in KNOWN_LIMITATIONS, and it is left to
  the owner because it would stop a treasurer recording their own cash dues
  payment — the single-officer cost OPS-1 already recorded. **Also
  re-verified:** the A6 attribute-vs-column trap does **not** apply to the
  export (all eight `_EXCLUDED_COLUMNS` entries match real `User` columns, and a
  regex sweep over the real columns found only `mfa_enabled`,
  `must_change_password`, `oauth_provider`, `password_changed_at` exported —
  legitimate subject data); pass 2's "no latent-500" claim survives the file's
  growth (every column type across all 24 exported models enumerated — the only
  non-primitives are `EncryptedText`/`EncryptedJSON`, which decode to `str` and
  a parsed object). Gate: tsc 0 · flake8 0 · black 1350 unchanged · isort clean
  · docs links 428 files 0 broken · 98 scoped backend tests passed, 1 skipped
  (was 92 — 6 added). Marker split confirmed by collection, not a local run.
  Both code fixes and the coverage guard mutation-verified. See platform-ops.md
  → Pass 3. **Tier A is complete again (A1–A9, pass 3); the rotation moves to
  Tier B.**
- **A8 locations & kiosk ✅ (pass 3).** The feature has roughly doubled since
  pass 2 — `locations.py` 294 → 434 lines and 6 → 8 routes,
  `location_service.py` 279 → 394, `public/display.py` to 550 and 4 routes, plus
  `RoomCheckInPage`, `RoomQRCodesPage` and the `locations.manage_nfc_tags`
  permission pair. **6 fixes, 3 flagged.** **Dimension 2 was deliberately not
  re-derived:** the security rotation reached this same feature _today_
  (`LOC5-32-locations-kiosk.md`, its fifth pass) and enumerated all 15 routes'
  auth, permissions, org scoping, rate limits and the badge-tap response's data
  minimisation. Re-running that lens would have produced a worse copy of a
  better document, so this pass re-read its open items and spent its effort on
  the five dimensions it does not cover. **LOC-3 is resolved by the branch
  nobody picked** — pass 2 said delete the dead authenticated
  `GET /locations/{id}/display` or give it a caller, and it got a caller
  (`RoomCheckInPage`, where a room's NFC tag lands a phone).
  **LOC-33** — rotating a leaked display code, which is the documented
  revocation ("kiosk tablets pointing at the old URL stop working"), did not
  take the kiosk down: on a 404 the poll set an error and returned **without
  clearing `data`**, and the permanent-error screen is guarded on `!data`, so a
  wall-mounted tablet kept rendering the room's last-known events indefinitely
  behind a green "connected" icon. The URL stopped working; the one screen
  revocation exists to clear never learned. Same path covers deactivating the
  room or the department. Fixed by clearing `data` on a 404 — categorically
  different from the transient failure in the `catch` below, which must keep
  showing the last payload so a blip does not blank a working display — and the
  copy changed from "Display not found. Check the URL." which asks something of
  a reader standing at a tablet with no URL bar. **LOC-34** — the
  (name, building) uniqueness rule has **no constraint behind it** (four plain
  indexes, no `UniqueConstraint`) and is a read-then-write, so a duplicate pair
  is reachable; after that `scalar_one_or_none()` raises `MultipleResultsFound`
  on every later write of that name, which is not a `ValueError`, so
  `handle_service_errors` renders it as a **500 with a generic message** and one
  name becomes permanently unsaveable with no clue why. Capped both queries with
  `.limit(1)`, which makes multiplicity unrepresentable; the durable fix is a
  migration (LOC-41). This is the shape pass 1 checked and cleared for
  `display_code`, where a global unique constraint does back the assumption —
  two call sites away it did not. **LOC-35** — `selectinload(Event.rsvps)` on
  the kiosk's check-in-window query, read by **no** caller (both display
  endpoints project scalars; `_only_event_checked_into` runs its own narrowed
  query), so a drill with 150 RSVPs loaded 150 unread rows per 30-second poll
  per open event behind a public endpoint. Verified safe _before_ removing,
  since a caller that did read it would have begun raising `MissingGreenlet` in
  production. **LOC-36** — two comments documented `check_in_minutes_before` as
  defaulting to 30; it is **60** in the column, both schemas and the helper
  fallback — and **this file's own prior reasoning is corrected with it**, since
  pass 1 claimed the old `start - 1h` opened the window "twice as early as the
  default" (true only at 30; at 60 it was identical) and pass 2 cited "the
  30-min canonical default". Their _fixes_ were right for the half of the
  reasoning that held; only the magnitude was wrong, and it was wrong in two
  code comments. **LOC-38** — three `# noqa: E712` replaced with `.is_()`, the
  idiom the same file already used eleven lines away; pass 2 swept one and left
  three. **LOC-39** — `wiki/API-Reference.md` listed three of the four public
  `/display/` endpoints, omitting `POST …/badge-tap`, a public unauthenticated
  endpoint that writes attendance, and had no `/api/v1/locations` row at all
  while listing every sibling module. **Flagged:** LOC-37 (MED) — the room-tag
  landing page is the only route in the app entered cold from a physical object
  and carries no `ProtectedRoute`, so an expired session gets a hard
  `window.location.href = '/login'` with no `state.from`, and the member lands
  on the dashboard having to walk back and re-tap; every `ProtectedRoute` passes
  `state={{ from: location }}` which `postLoginRedirect` honours, so the
  machinery exists and this route never reaches it — not fixed because
  `/events/:id/check-in` is ungated identically, making it a shared convention
  whose fix belongs to both pages at once and to a session flow this repo puts
  behind confirmation. LOC-40 (LOW) — both display implementations are live now
  and fill the same six-field schema differently (`is_valid`, `timezone`,
  `badge_check_in_enabled`, `allow_guest_check_in`), which is how LOC-1 happened
  the first time; consolidating needs `is_valid` as a parameter and touches a
  public kiosk endpoint. LOC-41 (LOW) — the missing unique constraint, blocked
  on MySQL permitting repeated NULLs for a nullable `building` and on existing
  duplicates a migration would have to resolve. **Also assessed rather than
  assumed:** pass 2's precondition that the newly-live endpoint "must compute
  `is_valid` like the public path and populate `timezone`" — neither holds as
  stated, since the selection query already applied the _stricter_ window
  (`_validate_check_in_window` is the permissive one) and `timezone` exists for
  an _unauthenticated_ tablet, while this endpoint's only caller is reached
  signed in, where `useTimezone()` already resolves the department zone. Both
  recorded in the code so the next reader does not mistake them for LOC-2
  returning. Gate: tsc 0 · flake8 0 · black 1351 unchanged · isort clean ·
  eslint 0 (full run) · docs links 428 files 0 broken · route permissions 244
  routes 0 errors · backend location/kiosk 267 passed 1 skipped (was 264) ·
  `LocationKioskPage.test.tsx` 6 passed (was 4). New backend tests are DB-free,
  marked `unit` per class, confirmed by collection rather than a local run.
  Every fix mutation-verified. See locations-kiosk.md → Pass 3.
  Next: A9 platform ops & data lifecycle.
- **B1 medical-screening ✅ (pass 5).** Ten prior passes cover this surface —
  four here and **six** in `docs/security-review/MS-09-medical-screening.md`,
  the latest 2026-09-16 — so this pass reviewed the delta since the newest of
  them and spent the rest on the dimensions the security track does not carry.
  **2 fixes, 1 flagged.** **The delta is two commits, both clean, and both
  verified rather than skimmed:** `78f52e4a` swapped
  `cascade="all, delete-orphan"` for `passive_deletes=True` so deleting a
  requirement unlinks records instead of destroying members' medical history —
  its claim that the FK "has been SET NULL and nullable since the table was
  created" is exactly CLAUDE.md Pitfall #2's pairing and checks out, and the
  design is consistent with compliance matching records by `screening_type`
  rather than `requirement_id`, so unlinking costs nobody their compliance; and
  `25cf5c01` replaced `date.today()` with `resolve_org_today`, **checked for
  completeness** rather than trusted, since a sweep that fixes what it searched
  for and misses the rest is the failure CLAUDE.md records for the contrast
  palette — grep for `date.today()|datetime.now()|utcnow()` across the service
  and endpoint returns nothing. **MS2-6** — `get_compliance_status` counted
  expiring-soon as `0 < days <= 30` while `get_expiring_soon` selects
  `expiration_date >= today`, so the two differed by exactly one day: **today**,
  the day a member's physical actually lapses. The compliance summary said
  nothing was due while the expiring list it links to named them — Pitfall #29's
  failure mode, and quiet, since both numbers look plausible alone. Fixed to
  `0 <=` with a comment naming the other site; the lower bound stays because an
  already-lapsed screening is reported by `non_compliant_count` and must not
  read as though there is still time. Two tests, one per bound, both
  mutation-verified — the existing coverage used `days=15`, so neither edge had
  one. **MS2-8** — reached by the ordinary route of checking this module's
  frontend types against its schema for drift (there is none): **CLAUDE.md
  asserted in two places that response schemas use `alias_generator=to_camel`,
  unconditionally, and 37 of the 54 schema modules declaring a `Response` class
  carry no alias generator at all** (17 do). The split is real on the wire,
  since FastAPI dumps response models `by_alias=True` — `schemas/apparatus.py`
  uses it and its frontend type is `organizationId`/`unitNumber`, while
  `schemas/medical_screening.py` does not and its type is
  `organization_id`/`screening_type`. Both conventions are internally consistent
  and every module's types match their own module, which is why nothing is
  broken today and why nothing would catch a new mistake either: a hand-written
  interface in the wrong casing type-checks, passes lint, satisfies
  `tsc --noEmit`, and reads every field as `undefined` at runtime — and somebody
  following the documented rule gets it wrong two times in three, against a
  checklist in the same file that says "Schema fields match". Corrected with the
  measurement and an actionable rule in place of a wrong one (check the module
  with a named grep; a new schema in an existing module follows that module's
  choice, because switching one is a breaking change for its frontend). No
  machine check, deliberately: the rule stays in CLAUDE.md in full so none is
  required, and a test asserting 17/37 would fail on every new schema module —
  noise, where the corrected guidance is self-verifying. **Flagged:** MS2-7
  (LOW) — the _same_ two surfaces also disagree about a **waived** screening,
  which compliance counts toward expiring-soon and the list (filtered to
  PASSED/COMPLETED) never shows; left open because either reading is defensible
  — a lapsing waiver is work coming, or a waiver is an exemption rather than a
  screening — and they are opposite one-line changes on a PHI-adjacent surface.
  **Re-verified, all still open:** the exactly-one-of `user_id`/`prospect_id`
  validator and MS-13 (the Add Record form has no subject control) are **two
  halves of one defect** — the validator would reject every create the UI makes,
  which is why neither half can land alone; MS-6's unbounded lists; and the
  compliance-by-id 404, now stated more precisely — an unknown id reads as
  **non-compliant against every active requirement**, and in an org with no
  active requirements comes back `is_fully_compliant: true` for a member who
  does not exist. MS-9's `grace_period_days` is still read by nothing, and the
  gap is concrete: documented "days past due before flagging non-compliant",
  default 30, while `is_compliant` applies no grace at all. **Clean, each
  checked:** no org-level N+1 (all four compliance callers resolve one subject);
  the module avoids Pitfall #11 without re-fetching, because all four
  record-returning routes — including create and update — call
  `attach_record_names`, which is also why the two unused by-id service methods
  are mild dead code rather than a skipped re-fetch; Pitfall #7 satisfied via
  the shared `createApiClient()`; `_resolve_names` org-scoped on all three
  lookups; `/compliance/me` declared before `/compliance/{user_id}`. Gate:
  flake8 0 · black 1350 unchanged · isort clean · docs links 428 files 0 broken
  · 162 backend medical tests passed, 1 skipped. No frontend source changed, so
  per CLAUDE.md's own "Match the Verification to the Change" the frontend suites
  were not run. See medical-screening.md → Pass 5. Next: B2 apparatus.
- **A7 dashboard & action items ✅ (pass 3).** `dashboard.py` has grown from the
  456 lines and 4 routes pass 2 reviewed to **1452 lines and 7 routes**;
  `/asset-widgets`, `/operations` and `/widgets` all arrived after it and are
  where this pass concentrated. **7 fixes, 4 flagged.** The authorization lens
  came back clean, including the lead worth chasing: `minutes_visibility_filter`
  is applied at one of the four places this file reads `ActionItem`, which looks
  like DASH-1 returning and is not — the filter returns `None` for
  `minutes.manage` holders and the new `/operations` read is gated on exactly
  that, so applying it there is a no-op by construction. Same for the meeting
  half of `/action-items`: `MeetingStatus` has a `DRAFT` state, but
  `MeetingsService.get_open_action_items` restricts neither draft nor status, so
  the dashboard mirrors its owning module exactly, which is what DASH-3 asked
  for. (That meetings restricts nothing where minutes restricts drafts and
  executive session is a real asymmetry — recorded in the findings file as a
  **B6** question, not a dashboard bug, so it is not rediscovered as one.)
  What this pass found instead is a dimension nothing was checking: **the
  dashboard's links.** **DASH-30** — five server-supplied navigation targets
  pointed at paths no route declares (`/inventory/lots`, `/inventory/requests`,
  `/apparatus/maintenance`, `/notifications/manage`, `/training/reports` — the
  first three are API paths), and `App.tsx`'s catch-all turned every click into
  a silent redirect back to the dashboard, indistinguishable from a dead button.
  `routeIntegrity.test.ts` has checked precisely this since the Add Member
  button broke, but it scans `frontend/src/**/*.tsx?` and these five are Python
  string literals served as response data, so no frontend sweep could have seen
  them — which is why two passes over this endpoint did not. **The fix is for
  the class:** that test now also walks a named list of backend modules that
  build navigation targets as data (`dashboard.py`, `admin_hub_service.py`, 40
  targets), matching `href="/…"` with a literal leading slash so the
  HTML-email anchors elsewhere in `app/services/` are excluded; a missing file
  throws rather than quietly halving the scan, and a per-source floor guards a
  regex that stops matching. It found two of the five on its first run that I
  had not spotted by reading. `admin_hub_service.py`'s 19 hrefs were all
  already valid. **DASH-31** — `facilities-maintenance` and
  `facilities-urgent-work-orders` rendered the same overdue count, so a
  department with three overdue work orders read "Urgent work orders: 3" beside
  "Maintenance due: 3"; the duplicate's title said "due" where its query said
  overdue, its empty state said "overdue" where its title said due, and its
  `href` was `?status=due`, a value `MaintenanceListPage` does not accept.
  Removed; a genuine upcoming figure needs a second query **and** a page filter,
  flagged as DASH-39 rather than guessed. **DASH-32** — the apparatus block
  carries a careful `_may_open_apparatus` guard against handing out a tile whose
  only action is Access Denied, and **the lesson landed on one of three
  blocks**: inventory and facilities grant on `settings.manage` with no
  destination check, so a delegated settings role holding neither module grant
  got **nine** dead tiles. Same guard on both; the existing apparatus test is
  now parametrized across all three, and its comment claiming `settings.manage`
  "legitimately opens the inventory and facilities blocks" is corrected, because
  the fix makes it false. **DASH-33** — `wiki/API-Reference.md` described
  `/asset-widgets` as gated on `*.view` with "no module check here"; both are
  wrong and wrong in the lax direction, since the code requires each module's
  _manage_ grant or `settings.manage` **and** the module enabled, and the
  endpoint's own comments explain at length why view is deliberately not enough.
  **DASH-34** (LOW) — the `/operations` 30-day event window was
  `local_midnight + timedelta(days=30)` on an already-UTC instant, so it ended
  at 23:00 or 01:00 local across a DST transition; same class as CC-5. Its test
  freezes the clock on purpose, because with the real one the assertion holds
  most of the year under the arithmetic it is meant to reject. **DASH-35** (LOW)
  — `/community-engagement`'s attendee tallies counted cancelled events while
  the event count beside them did not, and the comment above them claimed the
  figures described one population. **DASH-36** (LOW) — the wiki published the
  legacy alias `equipment_check.manage` for a section whose real grant has been
  `inventory.check_manage` since the module segment changed, and
  `OPERATIONS_SECTION_PERMISSIONS["critical_exceptions"]` is the one entry of
  six `_has_any` is never called with (the section is assembled per item, which
  is strictly finer), now documented as contract rather than control.
  **Flagged:** DASH-37 (MED) — every tile announces "Open filtered results" and
  **13 of 16** parameterised targets land on a page that ignores the parameter;
  the three that work are the two whose hrefs carry an explanatory comment plus
  the training hub, so the rest were written as if the pages already filtered.
  Eight components would need query-param support, which is its own iteration.
  DASH-38, DASH-39, DASH-40 (`/action-items` is unpaginated and carries free
  text, so the payload grows with content). **DASH-2 re-verified still open** —
  `/dashboard/stats` still returns three fabricated constants and
  `dashboardService.getStats` still has zero callers. Every fix is
  mutation-verified: the fix reverted, the new test confirmed to fail naming the
  right file and line, and the revert undone with the mechanism that applied it.
  Gate: tsc 0 · flake8 0 · black 1351 unchanged · eslint 0 (full run) ·
  `routeIntegrity` 7 passed (was 5) · backend dashboard suite 97 passed, 1
  skipped. See dashboard.md → Pass 3. Next: A8 locations & kiosk.
- **B2 apparatus ✅ (pass 5) — the depth read passes 1–4 deferred, and the test
  they could not run. 2 fixes, 1 flagged, 4 doc corrections.** Passes 1–4
  reviewed this module at the invariant level and each recorded the same two
  deferrals; this pass is both of them. **The integration test was deferred on a
  stale premise:** `CHECKLIST.md`'s "DB-backed pytest cannot run here" is no
  longer true — `.claude/hooks/session-start.sh` starts MariaDB and builds the
  schema — so three passes left the FK scoping resting on mocked sessions, and
  **a mocked session cannot distinguish a working `WHERE organization_id = :org`
  from a missing one.** The count of `assert_in_org` call sites was standing in
  as the evidence, and that count has now been wrong in the docs twice
  (17 → 16 → actually 19). **AP2-6** replaces it with
  `test_apparatus_service_fk_scoping_integration.py` (7 tests, `integration`):
  cross-org _and_ same-org cases on each FK, each cross-org case matching the
  guard's own message so a different `ValueError` cannot satisfy it, each paired
  with a positive case so a guard that rejected everything would still fail.
  Mutation-tested — removing `create_apparatus`'s `assert_in_org` fails exactly
  one test — and marker routing confirmed by collection (0 under the unit job's
  `-m`, 7 under `-m integration`), per pitfall #30b. Writing it against real SQL
  immediately surfaced two constraints the mocked tests never touched:
  `create_apparatus` stamps `status_changed_by`, which has a real FK to
  `users.id`, and `ApparatusMaintenanceType.code` is `NOT NULL`. **AP2-4 (MED,
  flagged)** is the depth read's finding: `check_driver_evoc_eligibility` returns
  _eligible_ both when an apparatus has no EVOC requirement and when it cannot be
  found, and the second case is reachable with no attacker — `shifts.apparatus_id`
  carries **no foreign key** and `delete_apparatus` is a hard delete, so retiring
  an engine leaves its shifts pointing at a missing row and the driver gate
  silently stops enforcing. The verdict was **deliberately not changed** (a
  safety-gate behavior change, and an org with that data would start blocking
  seatings on deploy); the silence was — the two cases are now separate paths and
  the unresolvable one logs the apparatus, org and member, with a test whose
  docstring says the verdict it asserts is the flagged one. Owner decision in
  `KNOWN_LIMITATIONS.md`: fail closed, or give `shifts.apparatus_id` a real
  `SET NULL` FK. **AP2-5 (fixed)** removed four copies of
  `[a if isinstance(a, dict) else a for a in ...]` — both branches identical,
  under a comment describing a conversion `model_dump()` had already done
  (verified by dumping a real payload, not assumed). **Verified rather than
  inherited:** all **88** endpoints (was 83) carry an auth dependency, enumerated
  mechanically rather than spot-checked, 87 of them permission-gated — the one
  authentication-only route is documented as member-readable and its "names and
  ranks only" claim checks out against both the schema and `list_approvers`,
  which also resolves `display_name`, correct for a "who to call" surface. The
  org-timezone sweep is **complete**: `date.today()` appears nowhere in the three
  files, with calendar-day decisions on `resolve_org_today` and timestamps on
  `datetime.now(timezone.utc)`. The stale-`is_overdue` defect I went looking for
  is **already closed** by `run_mark_overdue_maintenance`, whose "runs daily"
  docstring I verified against the registry, dispatch map and 86400s interval
  rather than taking it on trust — so it is recorded as checked, not re-reported.
  A line-grep "finding" of unescaped `ilike` was a false positive: the `escape`
  kwarg sits on the continuation line and `test_like_escaping.py` is green.
  **Doc corrections:** CHECKLIST.md told reviewers to update the frozen
  `CHANGELOG.md`; CHECKLIST.md's no-DB claim (the one that caused the deferral);
  pass 4's stale `assert_in_org` count; and `module-audit/apparatus.md`'s AP-1,
  whose heading said FIXED while its body still said "not auto-fixed".
  Flagged for later: no feature doc exists for the repo's largest module
  by endpoint count (**closed 2026-10-08** — `docs/APPARATUS_MODULE.md`; this
  entry originally named it `docs/APPARATUS.md`, but the house convention is
  `<NAME>_MODULE.md`), and `ApparatusMaintenanceType`'s four `default_interval_*`
  columns have no reader — completing an annual pump test schedules nothing
  (pitfall #19's shape, but plausibly deliberate, so recorded rather than
  called a bug). Gate: flake8 0 · black 1,370 unchanged · tsc 0 · eslint (no
  frontend change this pass) · backend **57 passed**. See apparatus.md → Pass 5.
  Next: B3 inventory.
- **B3 inventory ✅ (pass 5) — the real test baseline, the last open item closed,
  and no new code defects. 0 code fixes, 1 item closed, 1 process correction.**
  ~22,000 lines across three files, 51 commits since the last pass, so the scope
  is stated explicitly in the findings file rather than implied: 148 route gates,
  12 self-scoped routes, 31 LIKE calls, 8 quantity-mutating methods and every
  bounded quantity field were checked **exhaustively**; the lots/ledger
  internals, NFC, kiosk, labels, import/export, impact planner and vendors were
  **not read** and carry no verdict from this pass. **The headline is a number
  nobody had before:** passes 3–4 could only report "142 DB-free passed, 75
  fixture errors" because the checklist said DB tests cannot run here. They can.
  `-k inventory` is **1,169 passed, 1 skipped, 0 failed**. **Getting there
  produced the one thing this pass needed to write down:** the suite opened with
  **98 failures and 25 errors** on a tree I had not touched, every one of them
  `(1054, "Unknown column 'x'")` — the session-start hook builds the schema once,
  `main` moved several migrations past it during the session, and that failure
  signature is indistinguishable from a real defect in the feature under review.
  All 123 vanished after `alembic upgrade head && repair_schema.py`.
  `CHECKLIST.md` now says to rebuild before reading such a failure as a finding,
  because the next reviewer would otherwise lose the same time or report phantom
  findings. **INV2-3 closes the last open item** — the `_escape_like` DRY cleanup
  carried by passes 2, 3 and 4 is already resolved: `grep -c` returns 0, the
  repo-wide pitfall-#25 work replaced it with `like_pattern` /
  `LIKE_ESCAPE_CHAR`, and nobody closed the item because nobody looked. With
  INV-4 (pass 4) and INV-6 (the follow-up) already closed, **this module now
  carries no open code findings.** **Verified rather than inherited:** 148 routes,
  **0** without an auth dependency; all **12** authenticated-only routes
  correctly self-scoped — the five `users/{user_id}/…` reads through a
  `_require_self_or_quartermaster` that raises 403 with no fall-through, and both
  list endpoints _forcing_ the requester filter to the caller for non-managers so
  `mine_only` cannot widen a read; **every** quantity mutation serialized by a row
  lock, including the three private helpers, checked by resolving each call site's
  enclosing method rather than assuming — `issue_from_pool` is pitfall #27's
  exact shape and `_get_item_locked` documents the `populate_existing` trap that
  makes the lock real rather than decorative; negative stock closed on both sides
  (every `*Create`/`*Update` quantity bounded `ge=0`/`ge=1`, decrements check
  sufficiency, migration `7d2e4f6a8b13` clamped the history); 31/31 LIKE calls
  escaped, verified by paren-matching because a line grep false-positives on the
  continuation line; 0 E712. Also confirmed **yesterday's AP2-5 no-op ternary
  class is extinct repo-wide** — an AST sweep comparing each `IfExp`'s two
  branches finds 0 in `app/`, `tests/` and `scripts/` (the regex form yields ~49
  false positives, so the AST comparison is the check worth keeping).
  **No new code defects**, said plainly: four passes, a follow-up and a security
  rotation have worked this module hard, and the two dimensions most likely to
  still hide something came back clean under exhaustive checks. Doc gap recorded
  at the time, **closed 2026-10-08** by `docs/INVENTORY_MODULE.md`: this module
  had no structured reference under `docs/`, and neither did apparatus. (The
  entry originally said "no `docs/INVENTORY.md`" and that the module was
  documented only in docstrings and the wiki's nav tables — both wrong: the
  convention is `<NAME>_MODULE.md`, and a 1,472-line `wiki/Module-Inventory.md`
  existed throughout. See the correction in inventory.md.) Gate: flake8 0 · black 1,425
  unchanged · isort clean · tsc 0 · eslint 0 · docs links 0 broken · backend
  **1,169 passed**. See inventory.md → Pass 5. Next: B4 facilities.
- **B4 facilities ✅ (pass 5)** — the pass that went where four earlier ones
  said "n/a". Passes 1–4 each recorded `tsc --noEmit` as "no frontend change"
  and none of them read `modules/facilities` — **10,108 lines across 43 files**,
  about half the module. The backend was deliberately **not** re-derived:
  `docs/security-review/FAC-12-facilities.md` is a seven-pass review of the same
  files whose pass 7 (2026-10-06) found 0 new findings, so re-running that lens
  would have spent the iteration re-reading cleared ground. What was re-verified
  instead were this file's own two-month-old claims, because the module had grown
  underneath them: **98/98** endpoints permission-gated (was "95/95"), enumerated
  by parsing every decorator — and worth recording because a parser that looked
  right returned **48 of 98**, its block loop having eaten routes it had already
  passed; a spot-check would not have caught that. **FAC2-3 (MED, fixed)** is the
  frontend's half of pitfall #1: `useMaintenanceForm` and `useInspectionForm` each
  built **one** payload with `if (formData.x) payload.x = …` and handed it to both
  create and update, so on edit every cleared field was omitted — and the backend
  dumps update payloads `exclude_unset`, so omitted means "leave this alone".
  Sixteen fields across the two forms: a cost typed in error could not be removed
  and a vendor who did not do the work stayed attributed, behind a "Record
  updated" toast. The backend was already right (`apply_updates` clears on an
  explicit null), so the fix is frontend-only and uses `formCoercions(isEdit)`,
  the house helper written for this exact shape. Nullability was taken from live
  SQLAlchemy introspection, not read off the model text — two of my own regex
  readings were **wrong** (`performed_by`, `attachments`) — so
  `maintenance_type_id` stays _omitted_ when blank because its column is NOT NULL
  and nulling it would be a 400, not a clear; the payload types now encode that
  distinction so a future edit cannot null an un-clearable column without a type
  error. **FAC2-4 (MED, fixed)**: the dashboard's "Overdue maintenance" card is a
  true org-wide SQL count and deep-links to a list that loaded `limit=100`
  ordered `desc(created_at)` and then filtered `isOverdue` in the browser — so the
  truncation did not lose rows at random, it preferentially discarded the oldest
  overdue work, which is exactly what the filter was for. An org with 250 records
  and 12 overdue could see a red "12 — Action required" card linking to "No
  maintenance records found". The fix needed **no API change**: `is_overdue` and
  `is_completed` already existed as query parameters and simply were not
  forwarded (pitfall #29 — the screen reports what the backend decided).
  **FAC2-5 (flagged)** is what could not be fixed without an API change: the
  inspections endpoint's `passed: bool | None` cannot express "awaiting a
  result", so fixing two of three tabs server-side would make correctness vary by
  tab; that plus client-side-only search and no pagination on either list is in
  `KNOWN_LIMITATIONS.md`. **FAC2-6 (MED, flagged, cross-module)** is the
  uncomfortable one: chasing FAC2-3 found the identical defect in
  `apparatus/components/MaintenanceRecordModal.tsx` — sixteen conditional
  spreads, one payload, both verbs — which **B2 pass 5 missed three iterations
  ago**, along with that service's raw `setattr` loop where `apply_updates`
  belongs. Left unfixed on purpose (different module, one feature per run) and
  `apparatus.md` corrected to say so. Checked and **not** re-reported: inventory's
  same-shaped payload is create-only and its update method has no UI caller, so
  the B3 "no new code defects" claim stands. 7 new tests, each mutation-tested —
  forcing `isEdit` false fails exactly the null assertions and leaves the create
  and NOT NULL ones green; removing the filter forwarding fails 3 of 4, with
  `all` correctly still passing. **Doc corrections (5):**
  `module-audit/facilities.md`'s FAC-3 heading said FIXED while its body still
  said "flagged", a contradiction that survived four passes; two different
  findings were both numbered FAC-P11; FAC-P10 ("photos and documents are
  API-only") is closed by a `FilesSection` that has existed for some time; and
  the audit praised `list_facilities` for hand-escaping LIKE wildcards as "the
  correct pattern" — which pitfall #25 later established is **inert** without the
  `escape=` kwarg. The code was fixed properly in between, so the claim's
  conclusion is true for a reason it does not give, which is worse than being
  wrong: a reader would copy the described pattern into a new module. Gate: tsc 0
  (repo-wide; the first run failed on `exactOptionalPropertyTypes` and was fixed
  by widening the target type, not casting) · eslint clean · flake8 0 · black
  clean · facilities frontend **124 passed** (18 files) · widened-type consumers
  26 passed · backend n/a (no Python changed). See facilities.md → Pass 5.
  Next: B5 elections.
- **B4 follow-up: FAC2-6 closed, and a verification of mine corrected
  (2026-10-12)** — the B4 entry above reports FAC2-6 (the apparatus maintenance
  edit form losing cleared fields) as open and says it was re-verified as live on
  2026-10-11. **That re-verification was wrong.** The frontend half had been
  fixed on 2026-10-09 by a separate session (`f4e16fa0`, with tests across the
  operator, equipment and maintenance modals). The check I relied on was a grep
  for the conditional-spread idiom, which still matches in the modal's _create_
  branch — where omitting a blank is correct — so it could not distinguish a
  live bug from a fixed one, and it returned the same count either way. I then
  carried the result into a merged PR and into the hand-off to the owner as a bug
  to fix. What actually remained was the backend half:
  `ApparatusService.update_maintenance_record` applied updates with a bare
  `setattr` loop, so an explicit `null` for `is_completed` or
  `maintenance_type_id` — both NOT NULL columns typed `Optional` in the request
  schema — reached the commit and failed as `IntegrityError` (a 500) instead of a 400. Reproduced against real SQL before changing anything (2 of 4 new tests
  failed on the unmodified service, with MySQL error 1048), then fixed with the
  shared `apply_updates`. The reachable surface is narrow: the form always sends
  a type and a boolean, so only a direct API client could trigger it. The same
  doc also said a raw loop would set "an unknown field silently"; that is not
  reachable, because every key the schema can emit is a real column, and the
  claim is withdrawn in `facilities.md` and `apparatus.md`. Gate: backend
  apparatus + structural suites **678 passed, 1 skipped** (an optional
  dependency) · new file routes to the integration job only (0 under the unit
  job's marker expression, 4 under `integration`) · flake8 / black clean on the
  changed Python.
- **B5 elections ✅ (pass 6)** — the largest module this rotation has been
  pointed at, and the pass says up front how little of it it read: **69 routes,
  an 11,208-line service, 2,040 lines of schemas and ~11,155 frontend lines across
  96 files**, against the 46 routes and 4,616-line service that pass 5 saw. The
  backend's security lens was not redone — the security rotation's eighth pass
  on the same files ran the same day (PR #3142, real delta read, 0 fixed, 0
  flagged) — so this pass took the lenses that found real defects on facilities:
  every update path on both sides of the wire, the contract of the new in-app
  ballot routes, the browser clock, dead code, and what nothing reads. Business
  logic (tallying, runoffs, quorum, the hash chain) and the results, forensics
  and manual-ballot screens were **not** reviewed, and a clean result here says
  nothing about them. **ELEC2-7 (LOW, fixed):** an explicit `null` for a NOT
  NULL column answered 500 on `PATCH` of an election or a candidate. Reproduced
  field by field through the real handlers before changing anything: 14 election
  fields died with `IntegrityError` at commit, `start_date` and `end_date`
  died earlier with a `TypeError` from comparing a null date, and on
  candidates `name` and `display_order` did the same — 18 distinct 500s, with
  `quorum_type` and `accepted` already refused cleanly. Rated LOW because the UI
  cannot send them: the frontend update types carry no `| null` on any NOT NULL
  field, and every call site sends a real value behind an emptiness check, so only
  a direct API client sees it. Fixed in the **schemas** rather than the handlers
  — a `model_validator` on `ElectionUpdate` and `CandidateUpdate` answers 422
  naming every offender before any handler logic runs — because converting the
  `setattr` loops to `apply_updates` would not have covered the date fields,
  which fail earlier in a comparison. `accepted` is deliberately left out of the
  candidate set: its handler guard has its own message and an existing test.
  The required sets are hand-kept, so the unit file derives the NOT NULL set
  from the models and fails on drift, and the integration test's parametrization
  is itself derived — a new NOT NULL column becomes a failing case the day it
  lands. Positive halves (a null for a nullable column still clears) keep a
  validator that refused everything from passing. Mutation-tested: disabling
  each validator brings back exactly the failures reproduced at baseline.
  **ELEC2-8 (LOW, flagged):** an AST scan of all 151 definitions in the service
  found one with no production caller, `has_user_voted`; it is left alone
  because its test is also one of the few exercising the anonymous-voting
  identity filter end to end. **ELEC2-9 (LOW, flagged):** seven `default_*`
  election settings are accepted, stored and returned by `PATCH`/`GET
/elections/settings` and read by nothing — and the wiki says "there are no
  organization-wide election defaults" — pitfall #19 in API-only form, an owner
  decision with three options in `KNOWN_LIMITATIONS.md`. **Checked and clean,
  with checks that could have failed the other way:** the `update_election`
  allowlist matches the schema 30-for-30; the frontend's update payloads clear
  correctly (the meeting-link edit sends explicit nulls with a comment saying
  why); the four new ballot routes' response models match the frontend
  interfaces field for field, nested models included, in snake_case as the
  unaliased schemas require; the browser clock is used only for advisory
  warnings and compares instants rather than wall-clock strings; the settings
  save deep-copies before reassigning. **A slip of mine, caught:** my first
  version of the dead-code scan matched on text and returned zero, because a
  comment mentioning a method counted as a use; redoing it over real AST
  references is what surfaced `has_user_voted`. A first election test run also
  failed one storefront test — my `-k election` matched "s-**election**" — and
  the failure was a real stale-schema `Unknown column 'users.dashboard_pulse'`,
  so the schema was rebuilt and the run repeated rather than dismissed. Gate:
  election-named backend tests **807 passed, 1 skipped** (an optional
  dependency) · 22 integration + 7 unit new, failing first · flake8 0 · black
  1,627 unchanged · isort clean · tsc 0 · eslint clean · docs links and prettier
  checked before commit. See elections.md → Pass 6. Next: B6 meetings & minutes.
- **B6 meetings & minutes ✅ (pass 5) — a template update answered a cleared
  NOT NULL column with a 500 (MM5-1).** Drove the four minutes update endpoints
  over HTTP against the real schema, sending `null` for every NOT NULL field (13).
  The motion, action-item and minutes handlers refuse it with a 400 through
  `handle_service_errors`; `PUT /templates/{id}` was the one handler without that
  wrapper, so the `ValueError` from `apply_updates` escaped as a 500 for `name`,
  `meeting_type`, `is_default` and `sections` (4 of 13 failed on the unmodified
  handler). **Fixed** by wrapping the call. **Dead code (MM5-2):** an AST scan of
  the four B6 services found one method with no production caller,
  `TemplateService.get_default_for_type`; removed with its two tests.
  **Stale comment (MM5-3)** in `schemas/meetings.py` corrected. **Flagged
  (MM5-4):** the minutes page saves, reorders, adds and deletes sections by PUTting
  the whole `sections` array from its local copy and the server replaces the list
  wholesale, so two editors on one draft silently overwrite each other — needs an
  API decision (per-section update or a version precondition); mirrored to
  KNOWN_LIMITATIONS. **Verified good:** meetings updates use `exclude_unset` +
  `apply_updates` (the three `exclude_none` calls are create-only); the quorum
  routes added since pass 2 are `minutes.manage`-only and `GET /quorum` writes
  nothing; frontend update payloads are discrete partials with an explicit
  `event_id: null` for unlink; the shared `createApiClient` is used. **Not read:**
  `MinutesPage`, `AttendanceDashboardPage`, the store, `MeetingAttendance`, and
  the render half of `MinutesDetailPage` (the module is 3,166 lines; update paths
  only). A mistake caught on the way: my first draft test used `PATCH` against
  `PUT` routes and a loose `4xx` assertion would have passed on the resulting 405,
  so the assertion is `in (400, 422)`. Gate: flake8 / black / isort clean ·
  `tsc` 0 · new file 17 pass, 4 fail without the fix, 0 under the unit job's marker
  expression · related backend suites **1607 passed, 1 skipped**. See
  meetings-minutes.md → Pass 5. Next: B7 equipment-check.
- **B7 equipment-check ✅ (pass 5) — template and compartment edits answered a
  null NOT NULL column with a 500, and the builder could send one (EC2-6/EC2-7).**
  Drove the three update endpoints over HTTP against the real schema, sending
  `null` for every NOT NULL field the schema can name. `update_template` and
  `update_compartment` still applied their payload with a bare `setattr` loop, so
  10 of 21 cases (5 template + 5 compartment fields) were 500s on the unmodified
  service; `update_item` was already on `apply_updates` and the 3 nullable
  controls already cleared. **Fixed** by moving both loops onto `apply_updates`.
  **Reachable from the UI (EC2-7):** the builder's batch Save sent
  `container_type: null` for a "Custom…" storage type left blank and
  `expiration_warning_days: null` for an emptied warning-days box — both NOT NULL —
  while its own auto-save path already omitted them. Both now omit the key; the two
  update types lose `| null` so the compiler enforces it; the frontend test was
  mutation-checked per field. **Dead code (EC2-8):** `LastSealRecord` in
  `schemas/equipment_check.py` had no caller in `app/` (the endpoint camel-cases a
  bare dict; `test_last_seals_response_shape.py` pins the real shape); removed with
  the test that only exercised the class. My scan had skipped `tests/`, so the
  first removal failed collection on an importer — the scan's scope is now stated
  in the finding. **Stale record corrected:** the app-review doc still listed EC-7
  and EC-11 as open; both were resolved on 2026-10-11 (KNOWN_LIMITATIONS) and the
  routes verified. One existing service test had been passing without exercising a
  write (its compartment stand-in lacked `name`, and the old loop skipped unknown
  attributes), fixed with a one-line stand-in change. Nothing needs an owner
  decision. **Not read:** check submission and auto-fail logic, the readiness /
  compliance service, `EquipmentCheckForm`, photo upload, supply and lot-swap, and
  the PDF/CSV exports (module: 2,141 + 6,008 + 1,381 backend lines, 17,255 frontend
  lines incl. tests). Gate: flake8 / black / isort / tsc / eslint clean · backend
  related suites **1034 passed, 1 skipped** · frontend inventory **1661 passed** ·
  new backend file 21 pass, 10 fail without the fix, 0 under the unit job's marker
  expression. See equipment-check.md → Pass 5. Next: B8 documents.
- **B8 documents ✅ (pass 5) — the write paths were already right; evidence, a
  regression test and two dead surfaces.** Drove `PATCH /documents/{id}` and
  `PATCH /documents/folders/{id}` over HTTP against the real schema with `null` for
  every NOT NULL field (derived from schema and model) plus `color` / `icon`: all
  4xx, none 500, and the nullable `description` / `tags` still clear — so, unlike
  B4–B7, nothing to fix. The new 10-test file therefore has no red-before-fix run;
  it is **mutation-checked** instead (dropping `handle_service_errors` from
  `update_document` fails exactly `document-name` and `document-status`).
  **Dead code:** the AST scan (now including `tests/` as a reference source, the
  B7 lesson) found `schemas/documents.py::DocumentCreate` unreferenced anywhere,
  removed (DOC2-3); and three frontend client methods with no non-test caller —
  `getDocument`, `updateDocument`, `getMyFolder` — removed with their tests, the
  endpoints stay (DOC2-4). **Verified good:** folder dialog sends every field it
  owns with `blankToNull`; download checks ACL, confines the path to the org's
  storage, audits; all 13 document routes carry a permission; `legal_documents`
  and `station_documents` gate correctly (the latter in the handler). **Not read:**
  `DocumentsPage` rendering (1,297 lines), upload-validation / storage internals,
  the folder-ACL engine and the print service (the ACL is covered by passes 1–4 and
  649 passing tests). **Observation:** the Meetings types live in
  `documentsService.ts`; used, so not moved. Gate: flake8 / black / isort / tsc /
  eslint clean · backend related suites **649 passed, 1 skipped** · frontend
  documents tests **62 passed** · new file 10 pass, 0 under the unit job's marker
  expression. See documents.md → Pass 5. Next: B9 membership pipeline.
- **B9 membership pipeline ✅ (pass 5) — `PUT /pipelines/{id}` answered a null
  NOT NULL column with a 500 (MP2-6).** Drove the five update endpoints over HTTP
  against the real schema, sending `null` for every NOT NULL field the schemas can
  name (9, derived). The step, prospect, election-package and interview handlers
  already catch the `ValueError` `apply_updates` raises and return a 400;
  `update_pipeline` was the one handler with no `try/except`, so `name` and
  `public_show_future_stages` were 500s (2 of 15 cases failed on the unmodified
  handler, 13 passed). **Fixed** by catching it like its siblings; the nullable
  controls (`description`, `notes`, `coordinator_notes`) still clear. **Dead code
  (MP2-7):** the AST scan (counting `tests/`) flagged five names, four of them
  decorator-registered validators read and kept; `PipelineKanbanColumn` appears
  nowhere else in the repository and was removed. **Noted (MP2-8):** the step
  update schema accepts `sort_order` that the service deliberately strips (a stage
  moves via `reorder_steps`); the stage modal re-sends the current value, harmless,
  now pinned by a test, dropping the field from the schema and mapper is a small
  follow-up. **Verified good:** all five handlers use `exclude_unset`; the two
  routes without `require_permission` (`/my-sign-offs`, `approve-step`) are
  deliberate, role-scoped and documented; frontend update payloads send explicit
  nulls for the nullable clears; `/prospective-members/` is in
  `UNCACHEABLE_PREFIXES`. **Not read:** the rest of the 8,848-line service (advance /
  regress, auto-advance, form and email side effects, conversion, public status) and
  the 16,798-line frontend beyond its update payloads. **Sandbox faults, not code:**
  the Python lacked the pinned `nh3` dependency (16 files failed to collect) and the
  local schema predated `main`; both fixed in the sandbox and recorded in the gate.
  Gate: flake8 / black / isort clean · backend related suites **1256 passed, 1
  skipped** · new file 15 pass, 2 fail without the fix, 0 under the unit job's
  marker expression · route-permission check 0 errors · no frontend change. See
  membership-pipeline.md → Pass 5. Next: B10 messaging & communications — already
  marked ✅ in the status table, so the next ⬜ is B11 notifications.
- **B11 notifications ✅ (pass 5) — `PATCH /rules/{id}` with `enabled: null` stored NULL and
  then returned 500 (NOTIF2-5).** Drove the rule update endpoint over HTTP against the
  real schema. `name`, `trigger`, `category` and `channel` (NOT NULL) already come back
  400 and `description` / `config` still clear; `enabled` is a **nullable column behind
  a response field that is a plain `bool`**, so `apply_updates` wrote the NULL, the
  commit succeeded, and serializing the response failed — a 500 after the write that
  also broke every later `GET /rules` for the org, and left the rule reading as off
  (2 of 9 cases failed on the unmodified schema, including the follow-up listing).
  **Fixed** in the request schema with a validator that refuses an explicit null
  (422) and ignores an omitted key. Same shape as DOC-20 in documents. **Removed
  (NOTIF2-7):** a `# noqa: F401` re-export in `notification_rules.py` that no file
  imported. **Flagged (NOTIF2-6):** the rules screen can create and toggle a rule but
  not edit or delete it (the endpoints and client wrappers exist, nothing calls
  them); owner decision, mirrored to KNOWN_LIMITATIONS. **Observed, not changed:**
  67 `# noqa: E712` and 6 `# noqa: E711` in `backend/app`, all no-ops because
  `.flake8` ignores both globally — a mechanical sweep for its own PR. **Verified
  good:** #19 holds (all four `ENFORCED_TRIGGERS` have a resolver caller; the create
  form offers no inert control); log scope is the caller's own unless
  `notifications.manage`; `resolve_sms_recipients` is test-only by design (the
  documented wrapper over `resolve_sms_targets`). **Not read:** the Web Push send path
  (passes 2–4), the inbox rendering, the individual senders' delivery logic. Gate:
  flake8 / black / isort clean · backend related suites **607 passed, 1 skipped** · new
  file 9 pass, 2 fail without the fix, 0 under the unit job's marker expression ·
  route-permission check 0 errors · no frontend change. See notifications.md →
  Pass 5. Next: B12 integrations.
- **B12 integrations ✅ (pass 5) — `disconnect` promoted a `coming_soon` integration to
  connectable (INT2-1), and a chat or webhook integration could be "connected" with no
  destination (INT2-2).** This module has no `apply_updates` path — an update writes only
  a validated JSON `config` — so the null-on-NOT-NULL lens did not apply; the pass drove
  the **status lifecycle** over HTTP against the real schema instead. `disconnect` wrote
  `status="available"` with no `coming_soon` check, which is exactly what `connect`'s gate
  lets through: `connect` Zapier → 400, `disconnect` → 200, `connect` → 200 connected and
  enabled. **Fixed** (400 before any write). Separately, `webhook_url` / `url` are plain
  `str`, a blank secret means "keep", and the Connect button is not disabled on an empty
  field, so a first connect with a blank URL stored _connected + enabled_ on an
  integration whose every send fails with "No webhook URL configured" (all four types
  confirmed). **Fixed** with `_require_destination` on connect and on update of a
  connected row; the first draft let a blank generic-webhook `url` overwrite the stored
  one because that key is public config and a blank there is the value, caught by the
  reconnect control test. **Flagged (INT2-3):** PayPal, Documenso, Cal.com and Salesforce
  also connect with no credentials — a product call, since everything but the credential
  has a default; **flagged (INT2-4):** `ensure_catalog` only inserts, so a catalog status
  or wording change never reaches an existing organization (history squashed, drift not
  measurable). Both mirrored to KNOWN_LIMITATIONS. **Removed (INT2-5):** unused
  `COLOR_RED`. **Verified good:** INT-1 / INT-3 / INT-4 still hold, every by-id query is
  org-scoped, Retry Sync's lock + cooldown + rollback, Google Workspace admin gate on
  connect / update / disconnect. **Not read:** `salesforce_sync.py`, `calcom_sync.py` and
  the public webhook routers (INT-27 covered them), connector delivery logic, most of
  `IntegrationsPage.tsx`. Gate: flake8 / black / isort clean · 9 related integration
  suites **247 passed** · new file 22 pass, 11 fail without the fix, 0 under the unit job's
  marker expression · route-permission check 0 errors · no frontend change. See
  integrations.md → Pass 5. Next: B13 forms.
- **B13 forms ✅ (pass 5) — seven flags could be nulled into a row that broke the
  form's own screen (FORM2-2).** The three PATCH routes already write through
  `apply_updates` and the service turns its `ValueError` into a 400, so a null against a
  NOT NULL column was verified clean; the open shape was the DOC-20 / NOTIF2-5 one — a
  **nullable column behind a plain `bool` / `str` response field**. Sent `null` for every
  field of the three update schemas against a fresh form each time and read the row back:
  `allow_multiple_submissions`, `require_authentication`, `notify_on_submission`,
  `is_public` (form), `required`, `width` (field) and `is_active` (integration) stored
  NULL, answered 500, and left `GET /forms/{id}` at 500 too. Two read falsy afterwards:
  `if form.require_authentication and not submitted_by` means a NULL **opens an
  authenticated form to public submission**, and `allow_multiple_submissions` NULL reads
  as one-per-person. **Fixed** in the request schemas with a shared `_reject_null`
  validator (422; an omitted key is untouched). The frontend types never allow null for
  these, so it needs a direct client with `forms.manage`. The new test file derives its
  cases from schema ∩ model ∩ response model (NOT NULL → refused; nullable-but-plain →
  422 and the form still loads; other nullable → still clears) and pins the flag set, so
  a new column is a new case. **Observed, not changed:** one redundant `# noqa: E712` at
  `forms_service.py:2076` (part of the repo-wide sweep already recorded). **Verified
  good:** AST scan found nothing unreferenced; every by-id read resolves the form
  org-scoped first; enum validation (FORM2-1) holds; all 22 routes carry the expected
  gate. **Not read:** the submission pipeline, integration processors, email
  notification and stage-advance guards (their suites pass), most of `modules/forms`.
  Gate: flake8 / black / isort / mypy clean · 16 related suites **270 passed** · new
  file 39 pass, 7 fail without the fix, 0 under the unit job's marker expression ·
  route-permission check 0 errors · no frontend change. See forms.md → Pass 5. Next: B14
  grants & fundraising.
- **B14 grants & fundraising ✅ (pass 5) — eight of ten update endpoints answered 500 and
  lost the change (GF2-1).** The 149-case null probe over the ten `*Update` schemas was
  clean (NOT NULL columns come back 400, nullable ones are accepted), so the pass drove a
  **real change** through each `PUT` with a `get_db` that commits on success and rolls back
  on an exception, as `get_session` does. Opportunity, budget item, compliance task,
  campaign, donor, donation, pledge and fundraising event returned 500 and the table kept the
  old value; only application and expenditure worked. Cause: `updated_at` is
  `onupdate=func.now()`, MySQL / MariaDB cannot return it from an UPDATE, so SQLAlchemy
  expires it after the flush, and the response model's read lazy-loads in an async session
  (MissingGreenlet); the rollback then discards the write. The create paths carry the fix and
  an explanatory comment; the update paths never got it. The frontend calls four of them
  (pledge, event, campaign restriction, compliance task). **Fixed** with a shared
  `reload_updated_at` helper (one primary-key SELECT) called after the flush in the eight
  services; two mocked service tests now provide an awaitable `refresh`. Reproduced on
  MariaDB 10.11, not MySQL 8, and not in a browser. **Flagged (GF2-2):** a scan found seven
  more flush-and-return `update_*` services outside this module (finance chain step,
  inventory reorder request, label printer, legal draft, medical screening requirement and
  record, org chart node) — candidates, not driven; mirrored to KNOWN_LIMITATIONS for their
  own rotation passes. **Verified good:** AST scan found nothing unreferenced; GF-7 / GF-8
  fixed in code, GF-9's open half unchanged; all 45 routes gated. **Not read:** report
  builders, reminder notifications, application lifecycle internals (their suites pass), most
  of the frontend module. Gate: flake8 / black / isort / mypy clean · 17 related suites **449
  passed** · new file 159 pass, 9 fail without the fix, 0 under the unit job's marker
  expression · route-permission check 0 errors · no frontend change. See
  grants-fundraising.md → Pass 5. Next: B15 admin-hours.
- **B15 admin-hours ✅ (pass 5) — `PATCH /event-mappings/{id}` with `percentage: null` or
  `is_active: null` answered 200 and changed nothing (AH2-1).** This module is in better shape
  than most of the rotation: every create and update service already reloads `created_at` /
  `updated_at` after its flush, the category update goes through `apply_updates`, and the
  entry edits are explicit about null ("None leaves the description alone; a blank string
  clears it"). A real change through the category, event-mapping and officer entry-edit
  `PATCH`es, driven with a `get_db` that rolls back on an exception, saves and answers 200 on
  all three, so the GF2-1 shape (a flushed row returned with an expired `updated_at`) is not
  present here. The null probe found the one gap: `update_event_hour_mapping` reads `None`
  as "not provided", and `exclude_unset` hands it an explicit null as the same `None`, so a
  null on either NOT NULL column was acknowledged and ignored where every other update path
  answers 400. **Fixed** in the request schema with a validator (422; an omitted key is
  untouched, the service contract is unchanged); the frontend type never allows null. **Observed,
  not changed:** `eventHourMappingService.update` has no caller — the settings screen lists,
  creates and deletes mappings but cannot edit or switch one off (product call, NOTIF2-6's
  shape). **Verified good:** AST scan found nothing unreferenced; the AH-1 / AH-4 / AH-6
  invariants hold in their suites; every by-id read is org-scoped; all 27 routes gated.
  **Not read:** clock-in / out, auto-close, event-attendance crediting, the report builders and
  export (their suites pass). Gate: flake8 / black / isort / mypy clean · 14 related suites
  **191 passed** · new file 13 pass, 2 fail without the fix, 0 under the unit job's marker
  expression · route-permission check 0 errors · no frontend change. See admin-hours.md →
  Pass 5. Next: B16 reports & analytics.

---

## 🏁 Final page sweep (2026-10-20)

A pre-deployment pass over all 249 fixed routes and 35 detail pages at phone,
tablet and desktop widths, signed in as an administrator and as a plain member,
plus the public pages signed out — driven in a real browser against a real
backend. **Fixed:** pages that scrolled sideways at phone or tablet width, accessibility defects
(unnamed controls, nested interactive rows, QR codes with no alternative, a
malformed definition list), contrast failures in the orange, emerald and
warning-text palettes and on the compliance print sheet, and two unused
components. `GET /health/detailed` was found unauthenticated on staging; `main`
closed it independently by serving the route in development only, and that fix
was kept over a `settings.manage` dependency. `/onboarding/*` now redirects to sign-in once setup is
finished and an unknown URL shows "Page not found" instead of redirecting
silently (both approved by the owner). No owner decision from the sweep is left open.
**Verified good:** every protected route redirects signed
out, a member is denied every administrative page, no token in a response body,
secrets redacted for non-admins. See
[final-sweep-2026-10.md](./final-sweep-2026-10.md).

- **B16 reports & analytics ✅ (pass 5) — one member could take the analytics dashboard down
  for the whole organization (RPT2-1).** The module's one update route, `PATCH
/reports/saved/{id}`, came back clean: a real change saves and answers 200, `null` on the
  two NOT NULL columns is a 400, nullable ones are accepted, and the handler commits and
  refreshes, so the B14 `updated_at` shape is absent (nine cases kept as a regression file).
  So the pass looked at what a client-supplied value does when it is read back.
  `POST /analytics/track` stores any `metadata` dict from any member, and `/analytics/metrics`
  keys its failure breakdown by `metadata["error_reason"]`: a dict or list is unhashable, the
  row stays stored, and every later `/metrics` call for the organization answered 500 until
  the row was deleted by hand (reproduced over HTTP). **Fixed** — the reason is used only if
  it is a string, cut to 100 characters, otherwise `unknown`. **Fixed (RPT2-2)** — track
  accepted metadata of any size under a 60 MB body limit, and `/export` returns 1,000 rows of
  it; now 422 above 4,096 bytes (no rate limit added: a shared station network would drop
  legitimate events silently). **Flagged (RPT2-3):** nothing in the application writes an
  analytics event — `track*` is never called and the check-in handlers write none — so the QR
  dashboard reads zeros; the CLAUDE.md #19 shape in reverse, mirrored to KNOWN_LIMITATIONS
  with a correction under the accepted "no per-event analytics panel" entry. **Verified
  good:** AST scan found nothing unreferenced; gating and the PII gate; every analytics query
  org-scoped. **Not read:** the report generators (their suites pass), platform analytics
  beyond its gate, the `modules/reports` frontend. Gate: flake8 / black / isort / mypy clean ·
  14 related suites **180 passed** · new files 17 pass, 4 fail without the fix, 0 under the
  unit job's marker expression · route-permission check 0 errors · no frontend change. See
  reports-analytics.md → Pass 5. Next: B17 events.
- **B17 events ✅ (pass 5) — a null on a required field answered 500 in four update paths
  (EV2-3 to EV2-6).** The events service is the one place in the rotation that still writes
  updates with a bare `setattr` loop rather than `apply_updates`, so the null probe found work.
  `PATCH /events/{id}` with `null` for any of 13 NOT NULL fields (title, event_type, the two
  times, `requires_rsvp`, `is_mandatory`, `allow_guests`, `send_reminders`, `reminder_target`,
  `require_checkout`, `check_in_window_type`, the two guest check-in flags) answered 500 — a
  `TypeError` for the times (the end-after-start comparison ran on `None`), an
  `IntegrityError` at the flush for the rest — and `reminder_schedule: null` answered **200**
  and left a stored JSON `null` where every reader expects a list. `PATCH /events/templates/{id}`
  (10 fields), `PATCH /event-requests/email-templates/{id}` (4) and the external-attendee
  edit (`name`) did the same. **Fixed** with `reject_null_for_required` in
  `utils/model_updates.py` — `apply_updates`' refusal, made before the update reads its own
  payload — called ahead of the date arithmetic in `update_event` and in
  `update_future_events`, and `apply_updates` in the other three (all 400, "cannot be
  cleared"); nullable fields still clear. None is reachable from the app's own forms (the
  frontend type allows `null` only on nullable fields), so each needs a direct client with
  `events.manage`. The B14 `updated_at` shape is **absent** here: a real change saves and
  answers 200 on all three that return a row. **Verified good:** AST scan found nothing
  unreferenced; EV-1 / 8 / 9 / 10 hold in their suites; every fetch is org-scoped. **Not
  read:** creation, recurrence expansion, waitlist, finalization and training credit,
  reminder tasks, public intake (their suites pass). Gate: flake8 / black / isort / mypy clean
  · 28 related suites **818 passed** · new tests 72 pass, 30 fail without the fixes, 0 under
  the unit job's marker expression · route-permission check 0 errors · no frontend change.
  See events.md → Pass 5. Next: B18 training.
- **B18 training ✅ (pass 5) — 13 update schemas accepted `null` on 45 required fields, and the
  program edit modal could send one (TR2-2, TR2-3).** The update-payload contract driven through
  the real handlers: a test derives its cases from each route's request schema and model
  (15 routes, 212 cases) and sends `null` for every field. 46 failed, all in the "must be
  refused" group — a NOT NULL column answered 500 at the flush, and a nullable column behind a
  non-Optional response field was stored and then made the row unreadable. **Fixed** with a
  `RefusesNull` base class (`schemas/base.py`) naming the fields per schema; a null on one is
  now a 422 on that field, an omitted key is untouched. `prerequisite_program_ids` stays
  clearable on purpose (nullable column, response turns NULL into `[]`; an existing test pins
  it). **Fixed (TR2-3)** — blanking "First warning" in the program edit modal sent
  `warning_days_before: null`; the modal now requires a value, the update type no longer admits
  null, and the old test that pinned the null is corrected. **Open (TR2-4):** 15 other
  training update schemas are not in the derived test (listed in training.md), including
  `ProgramRequirementUpdate`, which answers 422 on nullable fields. **Not re-run:** the other
  five checklist dimensions; passes 1–4 stand. Gate: flake8 / black / isort / mypy (changed
  schema modules) clean · typecheck and lint 0 · 1,613 backend tests pass, 26 modal tests pass ·
  new file is all `integration`. See training.md → Pass 5. Next: B19 scheduling.
- **B19 scheduling ✅ (pass 5) — three update routes accepted a null they could not store
  (SCH2-2 to SCH2-4).** The B18 method on the seven `PATCH` routes: a test derives its cases
  from each route's request and response schemas and sends `null` for every field (67
  cases, 7 failed). **Fixed** — `PATCH /apparatus/{id}` answered 500 on `name`,
  `unit_number` and `apparatus_type` (bare `setattr`; now `apply_updates`, 400);
  `PATCH /calls/{id}` stored a null `incident_type`, `cancelled_en_route` or
  `medical_refusal` and the call then failed to serialize on every read (service writes
  through `apply_updates`, schema refuses with 422); a null assignment `position` was
  silently dropped behind a 200 (now 400). Shifts, attendance, templates and patterns were
  clean. **Verified good:** all 108 endpoints carry an auth dependency; the three settings
  `PUT`s type their fields non-Optional (422 on null). **Not covered:** the two closeout
  `PATCH`es. **Follow-up:** the test harness is a copy of B18's and should move to a shared helper. **Not re-run:**
  the other five checklist dimensions; SCH-5 and the SCH-6 residual stay flagged. Gate:
  flake8 / black / isort / mypy clean · route-permission check 0 errors · 2,398 related
  tests pass · new file 71 pass, all `integration`. See scheduling.md → Pass 5. Next: B20
  finance.
- **B20 finance ✅ (pass 5) — the update routes are clean; a second waiver overwrote the first
  (FIN2-2).** The B18/B19 method on the twelve `PUT` update routes: a test derives its cases
  from each route's request and response schemas and sends `null` for every field (99 tests,
  87 of them null cases), and all pass. Finance schemas are camelCase, so the first run of
  the snake_case harness derived 28 cases that proved nothing; it is now alias-aware.
  **Fixed (FIN2-2)** — `waive_dues` had no status guard and no row lock, so a repeat waive
  answered 200 and replaced who granted the waiver, when and why, and wrote a second audit
  event; it now locks the row and refuses a repeat with 400 (the UI never offers it). **Verified
  good:** all 136 endpoints carry an auth dependency; every other money state transition
  locks the row and checks status first. **Not covered:** the whole-object action bodies
  (charge access, functional class, export accounts, payment record). **Follow-up:** the test
  harness is now a third copy and should move to a shared helper. **Not re-run:** the other
  five checklist dimensions. Gate: flake8 / black / isort clean · 1,618 related tests pass,
  1 skipped for a missing time-zone table · new file all `integration`. See finance.md →
  Pass 5. Next: B21 orgs, roles & users.
- **B21 orgs, roles & users ✅ (pass 5) — seven fields acknowledged a null and ignored it
  (ORU2-2 to ORU2-4).** The B18–B20 method on the four row-backed update routes (roles,
  user profile, contact-info, leaves of absence), with the "may be cleared" half made
  stricter: it now seeds a value and checks it is actually gone, since a handler that skips a
  null still answers 200. **Fixed** — `PATCH /roles/{id}` answered 200 and changed nothing for
  a null `name`, `description`, `permissions` or `priority`; contact-info did the same for
  `email` and `notification_preferences`, and the profile for `emergency_contacts`. All are
  now 422 through `RefusesNull`. No permission or ceiling behaviour changes, and the frontend
  sends none of these nulls. **Verified good:** `member_class` / `member_status` re-derive by
  design; all 90 endpoints in the four files carry an auth dependency. **Not covered:** org
  settings routes and the whole-object role/service-period/qualification routes. **Follow-up:**
  apply the seeded-clear assertion to the training, scheduling and finance tests; the harness is
  a fourth copy. **Environment:** the sandbox database was one revision behind head (248 false
  failures on a clean `main`) until `alembic upgrade head`. **Not re-run:** the other five
  checklist dimensions. Gate: flake8 / black / isort / mypy (changed schemas) clean · 595
  related tests pass after the migration · new file 42 pass, all `integration`. See
  orgs-roles-users.md → Pass 5. Next: B22 compliance & skills.
- **B22 compliance & skills ✅ (pass 5) — a null on two skill-template fields made the template
  unreadable (CS2-2).** The B18–B21 method on the three row-backed update routes this module
  owns (skill templates, skill tests, compliance profiles): 39 derived cases. **Fixed** — a null
  `visibility` or `require_all_critical` on `PUT /templates/{id}` was committed and every later read of
  the template failed response validation; `SkillTemplateUpdate` now refuses it with a 422 through
  `RefusesNull`, and the builder never sends one. **Verified good:** compliance profiles clean; a skill
  test's `overall_score` / `result` / `status` are refused for any value by owner decision SKT4-7 (named
  in the test); all 55 endpoints in the four files carry an auth dependency. **Not covered:**
  `PUT /compliance/config` and the `compliance-exempt` action. **Follow-up:** the harness is a fifth
  copy. **Environment:** `main` has two Alembic heads (`b7e4c2a91d35` and `0a8d11fcada1`), so
  `alembic upgrade head` refuses; three open PRs each add a join (see the PR). **Not re-run:** the other
  five checklist dimensions. Gate: flake8 / black / isort / mypy (changed schema) clean · 1,079 related
  tests pass · new file 40 pass, all `integration`. See compliance-skills.md → Pass 5. Next: B23 security,
  audit & IP.
- **B23 security, audit & IP ✅ (pass 5) — three IP-exception state changes were unlocked
  check-then-writes (SEC2-2).** This module has no route that updates a model row from a partial
  payload (its `PUT`/`PATCH` routes write settings blobs), so the null-update method had nothing to
  drive; the pass used the pitfall #27 lens on its approval workflows instead. **Fixed** —
  `approve_exception`, `reject_exception` and `revoke_exception` read the `IPException` with a plain select
  and then wrote status plus who acted, so two administrators acting on one request could each pass the
  status check and leave an exception approved with a rejection's attribution beside it; the three
  lookups are now `FOR UPDATE`. The new unit test pins the locking read (the race needs two connections)
  and fails for all three with the change stashed. **Verified good:** alert acknowledge/resolve are
  locked, guarded and tested; the audit chain's head lock; the weekly report's send-then-stamp order;
  all 37 endpoints in the four files carry an auth dependency. **Not done:** a duplicate pending
  request from one member is not refused. **Not re-run:** the other five checklist dimensions; SEC-2's
  tail-truncation residual stays open. Gate: flake8 / black clean · 1,298 related tests pass · new file
  3 pass, unit-marked. See security-audit-ip.md → Pass 5. Next: B24 core infra.
- **B24 core infra ✅ (pass 5) — the shared null-refusal base class had no test of its own
  (CI2-1).** Foundation code with no endpoints, so the update-payload and state-machine lenses had
  nothing to drive; the pass looked at what this rotation added to the foundation. **Closed** —
  `RefusesNull`, now behind 17 schemas, was exercised only by other modules' integration tests, and
  nothing checked that a subclass's `null_refused` names real fields (a typo refuses nothing and reads as
  protection). `test_refuses_null.py` (42 unit tests, DB-free) covers the behaviour and sweeps every
  subclass; it found no existing typo and fails when one is introduced. **Open (owner):**
  `with_db_retry` / `retry_on_db_error` are used by no application code (only `is_transient_db_error` is);
  pitfall #36 lists them, so they stay, with a docstring now saying reads only. **Verified good:** the six
  in-memory caches are bounded; requirements pins. **Not re-run:** the other checklist dimensions; CI-9,
  CI-4, CI-10 and CI-11 stay open. Gate: flake8 / black clean · 1,007 related tests pass · new file 42 pass,
  unit-marked. See core-infra.md → Pass 5. Next: B25 onboarding.
- **B25 onboarding ✅ (pass 5).** Pitfall #27/#36 lens on the steps that replace
  their own earlier rows. **ONB2-3 FIXED:** `/session/stations` and
  `/session/apparatus` read the previous pass's ids from the session and then
  inserted, unlocked — a double-submit left both sets of rows, with only the last
  recorded, so the duplicates could never be replaced. Now serialised by
  `_lock_session_for_step` (status row, then session row, locking refresh) ahead
  of the completion check. Race test red→green (2 rows → 1). Pass-1 LOW items
  re-verified closed. `/session/roles` simultaneous double-submit noted, not
  fixed. See onboarding.md. Next: B26 public-portal.
- **B26 public-portal ✅ (pass 5).** Pitfall #27/#36 lens on the unauthenticated
  writes. **PP2-2 FIXED:** `check_in_guest` was find-then-insert with no lock, so a
  double scan of the guest QR (or a retried POST) inserted two attendee rows and
  counted the guest twice; now serialized on the event row with a locking lookup,
  covering both the guest-QR and room-kiosk paths. Race test red→green. Verified
  fine: finance token approvals (already `FOR UPDATE`), Documenso/Cal.com/
  Salesforce/PayPal webhooks. PP-6 and PP-7 residual unchanged. See
  public-portal.md. Next: B27 frontend shared.
- **B27 frontend shared ✅ (pass 5) — final row of the rotation.** Measured the
  hand-maintained `UNCACHEABLE_PREFIXES` against the API: parsed the list, walked
  every non-excluded GET route's response schema for member-identifying fields
  (94 hits, nearly all an object's own `name` or a business contact). **FE2-1
  FIXED:** `/reports/saved` (recipients' emails) and `/public-portal/access-logs`
  (external IPs) added to the list, two tests red→green. **FE2-2 FLAGGED:**
  `/inventory/items/{id}` names the holder and is cacheable, but FE9-34 decided
  the item detail stays cacheable and pins it with a test — not reversed here;
  owner decision recorded in KNOWN_LIMITATIONS.md. Suggested follow-up: a backend
  guard test for the list. See frontend-shared.md. Rotation complete: all 27 Tier B
  rows ✅.
- **A1 storefront & payments ✅ (pass 6, 2026-11-02) — no code change.** Took the delta since pass 5
  instead of re-sweeping. **Verified:** the email/phone encryption left no storefront query matching an
  encrypted column (the order search uses `customer_email_hash`); order-number allocation is settled by
  `uq_store_orders_org_number` plus a savepoint retry; a payment stranded between the event commit and
  the apply reaches the reconciliation queue and admin hub because `MATCHED` is counted unresolved
  (that dependency is now written down). **Corrected:** SF-3 was still marked OPEN, but the
  `IntegrityError` handler it asked for landed 2026-10-06 and is guarded by
  `test_a_concurrent_duplicate_returns_the_row_that_won` (fails with the handler disabled). Pass 6 reset
  both tiers. See storefront.md → Pass 6. Next: A2 auth & session lifecycle.
- **A2 auth & session lifecycle ✅ (pass 6, 2026-11-02) — 1 fixed.** The passkey, step-up and kiosk
  features were not re-reviewed (security-review pass 13 read them in full). Took the single-use-secret
  lens instead: TOTP, recovery codes, passkey challenges, training and finance approval links all have one
  winner under concurrency. **AUTH-24 FIXED:** the password-reset link was not single-use when submitted
  twice at once. Reproduced on MariaDB as a deadlock (error 1213), not a double success. The obvious
  `.with_for_update()` on the token lookup still deadlocks, because `password_reset_token` is a non-unique
  index and a locking read through it takes gap locks that the winner's `UPDATE` then blocks on; the fix
  re-reads the user by primary key under a lock, as AUTH-9 and AUTH-13 do. Race test red→green, stable over
  five runs. Auth/password/reset/MFA/passkey/login/session tests: 1,460 passed, 1 skipped. Worth a sentence
  in pitfall #27's rule text (owner's call). See auth-session.md → Pass 6. Next: A3 scheduled tasks & cron.
- **A3 scheduled tasks & cron ✅ (pass 6, 2026-11-02) — 1 fixed, 1 flagged.** Pass 5 had recorded the delta
  as nil; it is now 28 more runners and 77 commits, 20 of the runners named in no review. Lens: pitfall #36,
  _if the task runs twice does the member get two emails?_ — and the scheduler makes that routine, because
  `last_run` is held in memory and seeded to zero, so every restart runs every task at once. Of the 11
  runners that send from their own body, four are guarded by design and several delegate to services with a
  sent-log. **CRON-41 FIXED (MED):** `run_inventory_overdue_alerts` re-sent the overdue-gear email to every
  member holding gear on every deploy; it now keeps an email-channel `NotificationLog` sent-log, one email
  per member per department calendar day, written after the send and per member, no migration. Real-database
  test red→green (two runs sent two emails; now one), plus next-day-sends-again and failed-send-not-recorded.
  **CRON-42 OPEN (LOW):** the low-stock, supply-expiry and NFPA officer digests have the same gap — their
  `dedupe_key` guards the bell entry, not the email. Scheduled/overdue/inventory/notification/cron tests:
  2,164 passed, 1 skipped. See scheduled-tasks.md → Pass 6. Next: A4 email templates & delivery.
- **A4 email templates & delivery ✅ (pass 6, 2026-11-02) — 0 defects, 1 guard added.** Since pass 5 the
  module's addresses and phones were encrypted at rest (91 columns, 59 names, three encrypted types), and the
  failure that causes is silent: ciphertext is randomised, so `WHERE email = x` matches nothing and nothing
  raises. Swept every file under `app/` for a comparison, `IN`, `LIKE`, `BETWEEN`, SQL function, `filter_by`,
  `ORDER BY` or raw-SQL predicate on any of them: **none**. The first version of the sweep would have missed
  `func.lower(User.email) == x`, the commonest real form, so it was widened and proven against a synthetic
  tree before the zero was trusted. **Guard:** `tests/test_encrypted_column_predicates.py` makes the sweep
  permanent (planting `User.email == "x"` in a real service turned it red naming the line; restoring turned
  it green; eleven shapes it must flag and six safe ones it must not). **Verified:** the new Off switch sends
  by default (pitfall #19) and cannot silence the member security notices, which are not template types;
  delivery is a single attempt per recipient. MAIL-4, MAIL-22 unchanged. Email/template/notification/
  fingerprint/encryption tests: 3,809 passed, 1 skipped. See email-templates.md → Pass 6. Next: A5 course
  cohorts & syllabus.
- **A5 course cohorts & syllabus ✅ (pass 6, 2026-11-03) — 1 fixed, 2 flagged.** The service grew from 1,544 to
  2,283 lines after pass 3, mostly W27-3: a member added to a running cohort needs an officer to credit them for
  each earlier class or schedule a make-up. **CC-8 (fixed):** the decision was an unlocked read-then-write. The
  unique key stopped two first decisions only as a 500; after a cancelled make-up the row is updated rather than
  inserted, so two officers acting together produced two training records for one class, or two make-up classes
  with one orphaned. The decision path now locks the roster row and re-reads decisions with a locking read
  (pitfall #27; roster row first to avoid the gap-lock deadlock found in A2). `TestADecisionIsSerialized` was
  seen red, then green; it asserts the statements, not a live race. **Flagged:** CC-9 (a cancelled cohort still
  takes decisions, make-ups and new classes), CC-10 (class sequence and cap are read-then-write; the unique key
  makes it a 500, not corruption). Cohort, syllabus, late-joiner and capacity-locking tests pass. See
  course-cohorts.md → Pass 6. Next: A6 member lifecycle & offboarding.
- **A6 member lifecycle & offboarding ✅ (pass 6, 2026-11-10).** Started from the
  delta since pass 3 and the open list. 26 routes enumerated, every one gated.
  **Fixed:** LIFE-8 (MED) — marking a clearance line Returned unassigned the
  item from whoever held it now, so a helmet reissued to another member was
  taken off them; the resolve now passes the departing member as
  `expected_user_id`. LIFE-9 (LOW) — two requests could open two clearances for
  one member; the member row is locked and the open check is a locking read.
  LIFE-10 (MED) — a double reactivation recorded two open service stints; the
  member is read `FOR UPDATE`. All three pinned by
  `test_member_lifecycle_races.py`, which failed before the fixes. Also: the
  tier scan uses `ACTIVE_ACCOUNT_STATUSES`, a dead `if: pass` removed, the
  anonymization docstring names the kept membership numbers, and
  `COMPLIANCE.md`'s retention row corrected (six classes, `/organization/`
  prefix). **Flagged:** LIFE-11 (MED) — anonymization leaves the separation
  letter's home address and reason in Documents; and the pool-issuance
  valuation item (LIFE-2), now with evidence that the clearance understates by
  the pool's size. Both mirrored to KNOWN_LIMITATIONS. **Open:** LIFE-12 (LOW),
  clearance audit rows lack IP/browser, left to the inventory module's pass.
  Gate: typecheck, lint, flake8, black, isort and mypy clean; 664 tests across
  the 21 files touching the changed functions pass. Next: A7 dashboard & action
  items.
- **A7 dashboard & action items ✅ (pass 4).** Reviewed the delta since pass 3:
  `dashboard.py` grew from 7 routes to 13 (five `/pulse-layout` routes and
  `/action-items/page`). All 13 are authenticated (AST check). The pulse
  layout is self-scoped preference data: bounded, validated on write and read
  defensively. The paged feed returns the rows a full merge would, with totals
  counted under the same filters. **2 fixes:** DASH-41 (LOW), the
  department-default audit rows now record the caller's IP and browser; DASH-42
  (LOW), "Save as department default" is now offered for the same two
  permissions the server accepts. Both tests failed before the fix. **Re-verified:**
  DASH-37 resolved (all 22 tile links read their parameters; tile and list
  counts compared where no shared helper ties them), DASH-38/39/40 resolved.
  DASH-2 still open and now mirrored to KNOWN_LIMITATIONS, which no earlier
  pass did. **Leads:** B6 (waiver audit row without origin), B18
  (training-officer cards use `<a href>` and the browser's year). Gate:
  typecheck, lint, flake8, black and isort clean; the dashboard Vitest file and
  the backend dashboard/action-item/pulse selection pass. One setup error was
  the sandbox's stale schema (behind MS-18), cleared by `alembic upgrade head`.
  See dashboard.md → Pass 4. Next: A8 locations & kiosk.
- **A8 locations & kiosk ✅ (pass 4).** Reviewed the delta since pass 3: the
  LOC-41 uniqueness key (a generated `building_key` so locations with no
  building are covered), the LOC-40 shared display builder, and the new
  email-first guest sign-in (`guest-lookup`, `guest-confirm`). The security
  rotation re-derived authorization on 2026-11-11 (LOC13), so this pass
  re-checked rather than repeated it. Verified: every unavailable sign-in answers
  the same 404, a member's address is indistinguishable from an unknown one,
  the confirm token is typed and bound to its prospect, event, room and
  department and cannot authenticate a session, and lookups are audited without
  the email. **1 fix:** LOC-42 (LOW, docs), the delete route's docstring named
  three of the eleven reference kinds that make it deactivate and omitted its 409. **Every pass-3 flag resolved** (LOC-37, 40, 41; LOC-3 has a consumer).
  **Leads:** organizations (the department timezone is checked for length only,
  and an invalid zone throws in the frontend's formatters); membership pipeline
  (LOC10-4, still open there). Gate: typecheck, lint, flake8 and black clean; 301
  locations, display, kiosk and guest tests pass. See locations-kiosk.md → Pass 4. Next: A9 platform ops & data lifecycle.
- **A9 platform ops & data lifecycle ✅ (pass 4).** Reviewed the delta since pass
  3: audit shipping in chain order (SEC2-28-10), the data export's waiver
  sections and `badge_code` exclusion, and all 28 separation-of-duties call sites
  (20 at pass 3). Verified: the shipping watermark kept its meaning across the
  switch (`chain_seq` backfilled to `id`), the export carries no credential
  (every column of `User` and the 26 exported tables swept), and each guard pairs
  the actor with the right person. **1 fix:** OPS-13 (LOW, docs), the wiki said
  acknowledged rows are never re-shipped and the OPS-7 entry named the id
  headers for deduplication; both now say at-least-once and the `Seq` headers.
  **1 flagged:** OPS-14 (LOW), a driver-exception requester or beneficiary
  cannot deny their own request, unlike every other denial in the app; the
  panel matches the backend, so it may be intended, and it is in
  KNOWN_LIMITATIONS for a decision. **Earlier flags settled:** OPS-5, 6 and 8
  resolved; OPS-7 accepted by the owner. Gate: typecheck, lint, flake8, black and
  the docs link check clean; no application code changed. See platform-ops.md →
  Pass 4. Tier A's fourth pass is complete; next: B1 medical-screening.
- **B1 medical-screening ✅ (pass 6).** Reviewed the three commits since the
  security rotation's pass 15 (expiry reminders, `screening_type` and
  `requirement_id` encrypted, the requirement-link race fix) and the open list,
  which is now empty (MS-13 subject validation, MS-17, MS-6 and the grace
  period all resolved). Verified: all 16 routes gated; the expiry reminder is
  safe to run twice and keeps the screening out of plaintext at rest; the
  delete-versus-link race is serialized. **3 fixes:** MS2-11 (LOW), the officer
  page offered Add, Edit and Delete to view-only readers, which the server
  refuses — now shown only with `.manage`, test seen to fail first; MS2-10 (LOW,
  docs), the wiki said no expiry email is sent; MS2-9 (LOW, docs), a service
  comment said the officer screens were not built. Gate: typecheck, lint,
  flake8, black and the docs link check clean; 88 medical-screening tests pass.
  See medical-screening.md → Pass 6. Next: B2 apparatus.
- **B2 apparatus ✅ (pass 6).** Read for the first time the sub-resources
  (photos, documents, fuel logs, equipment, custom fields, operators, NFPA) and
  the whole frontend module, plus the delta since pass 5 (94 endpoints, all
  authenticated, 93 permission-gated, the approvers route deliberate). Verified:
  uploads magic-byte checked and size-capped, downloads confined to the stored
  path, fuel money `Decimal`, every edit form sends cleared fields as `null`, the
  frontend types match the camelCase schemas field for field. **6 fixes:** AP2-7
  (HIGH), deleting a vehicle's photo or document destroyed a library document it
  only referenced, which the library itself would refuse without
  `documents.manage` — now only the link goes unless the vehicle uploaded the
  file and nothing else links it, and the delete's refusals answer 400/403, not
  500; AP2-8 (MED), equipment, custom-field and operator updates answered 500 for
  a null on a NOT NULL column — now `apply_updates`, a 400; AP2-9 (MED), the edit
  page filled its form from the previously opened vehicle when a fetch failed and
  would save it onto the vehicle in the URL — the store drops a different record
  and both pages wait for a matching one; AP2-10 (LOW), tabs offered add, edit and
  delete the backend refuses; AP2-11 (LOW, docs), `APPARATUS_MODULE.md` still
  called AP2-4 open and the delete unguarded; AP2-12 (LOW), the EVOC gate's
  real-database test (9 tests, two filters mutation-tested). Every fix's test went
  red first. **3 flagged** to KNOWN_LIMITATIONS: AP2-13 (MED) odometer and hours
  can move backwards; AP2-14 (MED) re-activating a former member's operator row
  skips the current-member check; AP2-15 (LOW) custom-field definitions are
  stored and never read. Nine LOW items and the unused frontend service methods
  recorded as open. Gate: typecheck, lint, flake8, black, isort, the endpoint
  docstring check and the docs link check clean; 228 backend and 158 apparatus
  frontend tests pass. See apparatus.md → Pass 6. Next: B3 inventory.
- **B3 inventory ✅ (pass 6).** Read for the first time the lot ledger and the
  frontend module, and re-ran pass 5's exhaustive checks over the 77-commit
  delta: 150 routes all authenticated, the 14 authentication-only ones all
  self-scoped (two new, both behind `_require_self_or_quartermaster`), every
  quantity write still under a row lock, money `Decimal`, every edit form
  clearing with `null`. **7 fixes:** INV2-7 (HIGH), the lot +/- buttons saved
  only the first press (a value read back out of a React 19 updater was unset
  from the second on) — now a ref and per-lot ordered saves; INV2-6 (MED), two
  officers recording the same recall both succeeded — the duplicate check is a
  locking read; INV2-8 (MED), the Pool page's open card emptied after an issue or
  return; INV2-9 (MED), a blank or 0 fulfil quantity issued the request in full;
  INV2-4 (LOW), a null on a required reorder field answered with the driver's
  text; INV2-5 (LOW, latent), the lot locks did not refresh a cached lot
  (shown with two sessions, fixed to match every other locked read); INV2-10
  (LOW, docs), the authentication-only route count. Every fix's test went red
  first. **5 flagged** to KNOWN_LIMITATIONS: INV2-11 (HIGH) a lot edit can undo
  stock drawn while the form was open; INV2-12 (MED) no stock-movement ledger;
  INV2-13 (MED) retried stock requests apply twice; INV2-14 (MED) an item's
  quantity and its lots can drift; INV2-15 (LOW) the expiring tile and list
  disagree. Eight LOW items recorded as open. See inventory.md → Pass 6. Next:
  B4 facilities.
- **B4 facilities ✅ (pass 6).** Read the backend for business-logic correctness
  in depth for the first time (the security review covers access control) and
  every frontend file changed since pass 5. Verified: 102 routes all
  permission-gated, every update through `apply_updates` with `ValueError`
  mapped to 400, overdue logic on the department's date, the overdue task safe
  to run twice, utilities `Decimal`, the detail page id-checked. **4 fixes:**
  FAC2-7 (MED), the facilities dashboard counted archived facilities'
  inspections and both its links opened the unfiltered list — now the same
  population and `?dueWithin=30` as the main tile; FAC2-8 (MED), the edit
  dialogs offered a Facility picker the server ignored — now shown as text on
  edit; FAC2-9 (LOW), a maintenance record's system could belong to another
  facility; FAC2-10 (LOW), `floor=0` returned every floor. Every fix's test went
  red first. **4 flagged** to KNOWN_LIMITATIONS: FAC2-8's other half (whether
  records can move facility); FAC2-11 (MED) inspections redone early still count
  as upcoming and missed dates vanish; FAC2-12 (LOW) intervals and test
  frequencies nothing reads; FAC2-13 (LOW) facility renames and archives leave
  room Locations stale. Facilities still has no feature doc. Gate clean; 328
  backend and 218 frontend facilities tests pass. See facilities.md → Pass 6.
  Next: B5 elections.
- **B5 elections ✅ (pass 7).** The first pass to check that the **count is
  right**. Earlier passes and the security review covered who may act. Ran
  worked examples through the tally, then read every election screen. **8
  fixes**, each test red first:
  - ELEC2-10 (HIGH): a one-seat majority, supermajority or threshold race
    declared every qualifier elected.
  - ELEC2-11 (HIGH): a motion on a ranked-choice ballot was counted by instant
    runoff.
  - ELEC2-12 (HIGH): a merged write-in split its paper ballot into separate
    ballots.
  - ELEC2-13 (HIGH): a membership package was elected on a vote the results
    called failed.
  - ELEC2-14 (HIGH): moving to another election kept the last one's page
    state.
  - ELEC2-15 (MED): Void Batch was hidden after close.
  - ELEC2-16 (LOW): voiding a vote left the revision banner stale.
  - ELEC2-17 (LOW): Live Turnout judged quorum differently from the results.

  Results are recomputed live, so past elections that hit those cases now
  display the corrected result. The owner approved this on 2026-11-24. **5
  flagged** to KNOWN_LIMITATIONS:
  - ELEC2-18 (HIGH): instant-runoff ties are settled by candidate id.
  - ELEC2-19 (MED): the paper-only denominator.
  - ELEC2-20 (MED): runoff rules.
  - ELEC2-21 (MED): what a ranked-choice result shows.
  - ELEC2-22 (MED): the ballot builder saves per keystroke.

  Nine LOW items are recorded as open. Gate clean; 1,070 backend and 260
  frontend election tests pass. See elections.md → Pass 7. Next: B6 meetings &
  minutes.

- **B6 meetings & minutes ✅ (pass 6).** Read the module for business-logic
  correctness (lifecycle, quorum, motions, action items, reminders, meeting
  approval) and the frontend pass 5 left unopened. **17 fixes**, each test red
  first.
  - Frontend:
    - MM6-1: waivers showed an id and no reason.
    - MM6-2: meeting controls were gated on `minutes.manage` instead of
      `meetings.manage`.
    - MM6-3: every change unmounted the detail page and lost open drafts.
    - MM6-4: the last record's error and state carried over.
    - MM6-5: overdue items read Pending.
    - MM6-6: reject could be sent twice.
    - MM6-7, MM6-8: search and dashboard races.
  - Backend:
    - MM6-9: three section rewrites skipped `edit_version`.
    - MM6-10: count quorum truncated.
    - MM6-11: totals could contradict the roll call.
    - MM6-12: status changes were unlocked.
    - MM6-13: re-approval emailed finished items.
    - MM6-14: bells covered drafts and skipped overdue items.
    - MM6-15: a PATCH could un-approve a meeting and open the delete guard.
    - MM6-16: the reopen reason was logged.
    - MM6-17: reopened meeting items kept `completed_at`.

  **5 flagged** to KNOWN_LIMITATIONS: MM6-18 (items added to approved minutes),
  MM6-19 (approved meeting attendance), MM6-20 (quorum settled when), MM6-21
  (carried items hidden), MM6-22 (repeatable reminders). A KNOWN_LIMITATIONS
  passage that said `add_action_item` refuses approved minutes was corrected.
  Thirteen LOW items are recorded as open. Gate clean; 1,736 backend and 539
  frontend tests pass. See meetings-minutes.md → Pass 6. Next: B7
  equipment-check.

- **B7 equipment-check ✅ (pass 6).** Read performing and filing a check:
  submission and completion, expiry, the failure alert and deficiency flag,
  standalone checks, the board's rules, the PDF and reminders, and the check
  form, My Checklists, reports and settings screens. **10 fixes**, each test
  red first.
  - EC2-9 (MED-HIGH): an unchecked count was submitted as a recount and reset
    the truck's total.
  - EC2-10 (HIGH): continuing a check wiped the answers since its last save.
  - EC2-11 (MED): settings could save defaults over real values after a failed
    read.
  - EC2-12, EC2-13 (LOW): an incomplete check read as Fail and as completed.
  - EC2-14 (LOW): the PDF printed incomplete as FAIL.
  - EC2-15 (MED): the server's expiry check ignored an expired lot still
    aboard.
  - EC2-16 (HIGH): finishing a draft never alerted or flagged the truck.
  - EC2-17 (LOW-MED): a retried unscheduled check filed twice.
  - EC2-18 (LOW): a saved draft silenced the end-of-shift reminder.

  **6 flagged** to KNOWN_LIMITATIONS: EC2-19 (failures in an incomplete check
  are silent), EC2-20 (any pass clears the deficiency flag), EC2-21 (completion
  race, needs a migration), EC2-22 (history judged by today's checklists),
  EC2-23 (required not enforced), EC2-24 (editing mid-shift refuses the crew).
  Two MED engineering items (the lot-lock refresh, resuming an unscheduled
  check) and nine LOW are recorded as open. Gate clean; 673 backend and 2,015
  frontend tests pass. See equipment-check.md → Pass 6. Next: B8 documents.

- **B12 integrations ✅ (pass 6).** Read the connectors' delivery and sync
  logic (calendar sync, chat and webhook announcements, accounting syncs,
  health) and the connections screen. **4 fixes**, each test red first.
  - INT2-9 (HIGH): the secret mask damaged saved settings; saving Claude
    settings turned member sign-in off.
  - INT2-10 (HIGH): a Microsoft 365 directory connected through the screen
    could not work.
  - INT2-11: drafts were announced to chat, and publishing announced nothing.
  - INT2-12: every training record was announced as a completion.

  **2 MED defects recorded as open** (INT2-13 a calendar outage strands the
  soonest events; INT2-14 calendar health reads healthy while events are
  missing) and **3 flagged** (INT2-15 training in chat, INT2-16 Microsoft 365
  client ID, INT2-17 unused chat settings). See integrations.md → Pass 6.
  Next: B13 forms.

- **B13 forms ✅ (pass 6).** Read what pass 5 left: the submission pipeline,
  the integration processors and the forms screens. **17 fixes**, each test red
  first:
  - Backend: FORM2-10 (MED) reprocessing an event-request submission filed a
    new request and resent both emails; FORM2-11 length limits counted the
    escaped text; FORM2-12 optional `min_length` and `nan`/`inf` numbers were
    accepted; FORM2-13 a required Member Lookup blocked every public
    submission; FORM2-14 gear could be assigned to a former member; FORM2-15
    deleting a submission was not audited; FORM2-16 an applicant's email was
    logged.
  - Frontend: FORM2-17 (MED) switching forms on the Submissions tab kept the
    previous form's labels and page; FORM2-18 (MED) the Results view could show
    the form just left; FORM2-19 "Recent answers" were the oldest; FORM2-20
    (MED) public forms had no multi-select control; FORM2-21 (MED) the
    Integrations dialog hid its errors and carried mappings between forms;
    FORM2-22 Member Lookup kept a member typed over; FORM2-23 new and
    duplicated fields collided on order; FORM2-24 a refused reorder still
    showed the new order; FORM2-25 a public form could be sent twice;
    FORM2-26 the form list could show an earlier search.

  **7 flagged** to KNOWN_LIMITATIONS, led by FORM2-3 (HIGH, open defect): a
  registration form skips every RSVP rule, including capacity and the waitlist.
  Also FORM2-4 file and signature answers cannot be submitted, FORM2-5 escaped
  answers on screen, FORM2-6 starter templates with unanswerable questions,
  FORM2-7 an inert notify setting, FORM2-8 repeat applications replace stage
  answers, FORM2-9 equipment forms need no inventory permission. Eight LOW
  items are recorded as open. Gate clean. See forms.md → Pass 6. Next: B14
  grants & fundraising.

- **B11 notifications ✅ (pass 6).** Read the enforced senders' own delivery
  logic (cert alerts, event reminders, screening, push) and the bell, inbox,
  preferences and push screens. **4 fixes**, each test red first.
  - NOTIF2-8: certification alerts linked to a page that does not exist.
  - NOTIF2-9: a failed preferences load let Save turn texts back on.
  - NOTIF2-10: certification alerts went to departed members.
  - NOTIF2-11: "going" event reminders reached departed members.

  **5 flagged** to KNOWN_LIMITATIONS: NOTIF2-12 (daily repeat while email is
  down), NOTIF2-13 (alerts ignore renewals), NOTIF2-14 (push coverage),
  NOTIF2-15 (pinned past page one), NOTIF2-16 (push after sign-out). See
  notifications.md → Pass 6. Next: B12 integrations.

- **B14 grants & fundraising ✅ (pass 6).** Read what pass 5 left: the rest of
  both services, the reminder job and the whole frontend module. **13 fixes**,
  each test red first except one row lock:
  - Backend: GF2-9 (MED) Outstanding Pledges dropped overdue pledges and could
    go negative; GF2-10 (MED) a pledge's amount change never re-settled its
    status; GF2-11 year-to-date totals used UTC midnight; GF2-12 report due
    dates drifted to the 28th; GF2-13 (MED) tasks marked Overdue vanished from
    the dashboard; GF2-14 a budget line's remaining amount was null or stale;
    GF2-15 `update_pledge` now locks the row.
  - Frontend: GF2-16 (HIGH) the Opportunities page crashed on search; GF2-17
    (MED-HIGH) editing an event erased Zeffy-synced totals; GF2-18 (MED) the
    detail page could show the previous grant while writing to the new one;
    GF2-19 (MED) the Donations total counted refunded gifts; GF2-20 (MED) the
    application form stayed editable after a failed load; GF2-21 "New
    Application" showed to view-only members.

  **6 flagged** to KNOWN_LIMITATIONS: GF2-3 (MED) compliance tasks never
  generated for grants created as Awarded or awarded before their dates; GF2-4
  what "overdue" means in the report; GF2-5 the fixed closeout deadline; GF2-6
  the report's unassigned spending; GF2-7 a pledge's donor change locks its
  gifts; GF2-8 (MED) the Budget tab versus the overspend banner. One MEDIUM and
  several LOW items are recorded as open. Gate clean. See grants-fundraising.md
  → Pass 6. Next: B15 admin-hours.

- **B24 core infra ✅ (pass 7).** Read the core and shared-utility delta since pass 6
  (the pillow-heif decoder's coded-size cap, the audit-chain bounds and checkpoint ids,
  the GeoIP verdict cache, the youth firesetter permission, the portal access-log widths,
  the shared PDF running header) and what pass 6 left unread (`burn_password_verification`,
  the `aclose()` changes). Then looked for the portal access-log defect, a request header
  stored past its column, everywhere else a header is stored.

  **1 fix**, test red first.
  - CI2-7 (MED): `Vote.user_agent` is 500 characters and all six ballot paths stored the
    browser's header as sent, so under strict `sql_mode` a longer one refused the
    member's ballot with a 500. The model now keeps what fits.

  Nothing new flagged; CI2-5, CI2-6 and the `db_retry` question stay open as recorded.
  Gate clean. See core-infra.md → Pass 7. Next: B25 onboarding.

- **B25 onboarding ✅ (pass 7).** The onboarding code barely moved after pass 6, so
  the pass worked the four items pass 6 left not done.

  **4 fixes**, each test red first.
  - ONB7-1: the seeded admin-hours categories were credited to whichever account the
    database returned first; they now go to the System Owner.
  - ONB7-2: a dropped rank was logged with the IT contact's email; it now names the
    row.
  - ONB7-3: a failed save on the last step toasted nothing, then the previous
    failure's text.
  - ONB7-4: a custom position's name is trimmed before it becomes the id, and the
    name and description stop at the backend's limits.

  Nothing new flagged; ONB2-9 and ONB2-10 stay open. Gate clean. See onboarding.md →
  Pass 7. Next: B26 public-portal.

- **B26 public-portal ✅ (pass 7).** Read the delta since pass 6, which is mostly the
  public website's Minutes, Support and History pages, plus what pass 6 left unread
  (the portal's event listing, and the API Keys tab against its response). A
  separate reader found no record leaking to anonymous visitors and no XSS on the
  new pages. **5 fixed:**
  - PP7-1: a huge events `offset` answered 500; it is now capped.
  - PP7-2: the API Keys tab now shows Expires, and "Never" for an unused key. The
    created-key type was corrected to the real response.
  - PP7-3 (MED): a non-ASCII History file link answered 500.
  - PP7-4: article dates were UTC dates.
  - PP7-5: an early timeline decade got the API's JSON 422.

  **1 flagged:** PP7-6, every History page loads the whole public archive.
  Gate clean. See public-portal.md → Pass 7. Next: B27 frontend shared.

- **B27 frontend shared ✅ (pass 7).** Read the shared layer's delta since pass 6 and
  the three items pass 6 left undone, with a separate reader tracing the delta against
  the backend. **8 fixed, 0 flagged:**
  - FE2-16 (HIGH): reopening an RSVP erased the accommodation stored on it.
  - FE2-14: the inventory socket never reconnected after a drop.
  - FE2-15: the global client lost a blob export's error and its step-up prompt.
  - FE2-17: the skills-testing store outlived the session.
  - FE2-18: a failing reset stranded a member signed in.
  - FE2-19: the unread badge survived a replacing sign-in.
  - FE2-20: a queued seat tap stored a failed seat.
  - FE2-21: a dropzone's remove button submitted its form, and its previews leaked.

  Gate clean. See frontend-shared.md → Pass 7. **The last Tier B item of pass 7.**

- **B22 compliance & skills ✅ (pass 7).** Read what pass 6 left unread:
  - the remaining skills-test routes (save, release, cancel, return, email,
    duplicate, offline create) and the compliance officer's reports;
  - the templates and records tabs, starting and retaking a test, the member's
    Skills Testing page, the officer dashboard, the requirements config page,
    Member Training Status, skill evaluations and the practical-skills setting.

  **20 fixes**, each test red first.
  - CS7-1 (MED): the emailed scorecard mailed a failed step as its namesake's
    pass.
  - CS7-2, CS7-3, CS7-5: save, release and cancel now lock the test; a save
    could overwrite a just-filed result, a release could notify twice.
  - CS7-4 (MED): returning a test withdraws its release.
  - CS7-6 (MED): the officer's reports filed admin hours by UTC year.
  - CS7-7, CS7-8, CS7-9: a long template name, a doubled offline create, and the
    scorecard's critical-step flag.
  - CS7-F1/F2 (MED/HIGH): failed review-queue and template loads read as empty.
  - CS7-F3, F5, F6, F9: Release, Duplicate, Retake and Email could fire twice.
  - CS7-F4: Release offered on a result awaiting acceptance.
  - CS7-F7 (MED): Member Training Status could export one month under another's
    name.
  - CS7-F8 (MED): a failed config load showed the default thresholds.
  - CS7-F10, F11: the annual report's dead end, and two more failed loads.

  **2 flagged** to KNOWN_LIMITATIONS (plus CS7-4 for confirmation):
  - CS7-10: a manual report re-send also goes to the standing list;
  - CS7-11: a test can be opened for a member who has left.

  Gate clean. See compliance-skills.md → Pass 7. Next: B23 security, audit & IP.

- **B20 finance ✅ (pass 7).** Read what pass 6 left unread:
  - approvals by link, the pending queue, chain configuration, cash advances,
    shared receipts, budget requests, restricted funds and QuickBooks;
  - budget requests, My Budgets, approval chains, QuickBooks, the check
    request form, the advance panel and the report pages.

  **8 fixes**, each test red first.
  - FIN2-25 (MED): a budget request its owner had withdrawn could still be
    approved into next year's line.
  - FIN2-26 (MED): an advance could be voided while a report or return
    against it committed.
  - FIN2-27: an over-long or empty check number, or an over-long payment
    method, was a 500 or accepted.
  - FIN2-28 (MED): the check request form charged last year's budget line.
  - FIN2-29: the Treasurer's review could show another year's requests.
  - FIN2-30: "Next year's budget" could draft into the year just left.
  - FIN2-31: approval chains read "none configured" on a failed or slow load.
  - FIN2-32: QuickBooks settings read "No mappings yet" on a failed load.

  **5 flagged** to KNOWN_LIMITATIONS:
  - FIN2-33: a deleted advance return can still reach QuickBooks;
  - FIN2-34: approval steps that share an order;
  - FIN2-35: the review's Approved total ignores leadership's amounts;
  - FIN2-36: renumbering chain steps is not atomic;
  - FIN2-37: "Leave them out" on the re-import prompt downloads nothing.

  Recorded as open: the purchase request form has FIN2-28's bug and needs the
  restore guard. Gate clean. See finance.md → Pass 7. Next: B21 orgs, roles & users.

- **B21 orgs, roles & users ✅ (pass 7).** Read what pass 6 left unread:
  - member creation, photos, passkeys, anonymization, consent, the setup
    checklist and retention, roles, service history and tier advancement;
  - member import, audit history, My Crew, ID cards, waiver leave actions,
    the ranks, email, storage, sign-in and label-printer settings, and the
    profile's remaining sections.

  **9 fixes**, each test red first.
  - ORU2-25 (MED): anonymizing could erase a member reinstated a moment
    earlier.
  - ORU2-26 (MED): the unattended tier scan could strip the only
    administrator.
  - ORU2-27: a retention save could revert another settings change.
  - ORU2-28: adding a member could lose the record of who added them.
  - ORU2-29 (MED/HIGH): a failed settings load could be saved over the
    department's SSO and mail settings.
  - ORU2-30 (MED): member import could create the members of a file no
    longer shown.
  - ORU2-31 (MED): a failed training-waiver load read as no waivers.
  - ORU2-32: two quick taps on a rank's seat chips lost one.
  - ORU2-33: a failed "Load More" on audit history skipped a page.

  **3 flagged** to KNOWN_LIMITATIONS:
  - ORU2-34 (MED): a role can be taken apart by someone who does not hold it;
  - ORU2-35 (MED): anonymizing does not reach the audit history;
  - ORU2-36: a member's photo has no account ceiling.

  Gate clean. See orgs-roles-users.md → Pass 7. Next: B22 compliance & skills.

- **B19 scheduling ✅ (pass 7).** Read what pass 6 left unread:
  - shift reports, evaluations, outside shifts, history import and standing
    shifts;
  - the shift detail panel, close-out, Shift Reports, check-in, evaluation,
    platoon, roster, planning and outside-shift screens, and shift settings.

  **10 fixes**, each test red first.
  - SCH2-29 (MED): a report gave attendance to a member who had given up
    their seat.
  - SCH2-30: an attendance edit stored a negative duration.
  - SCH2-31: a member's outside-shift edit could land on an approval.
  - SCH2-32: one oversized CSV cell made a history import a 500.
  - SCH2-33 (MED): shift settings could be saved as the defaults over the
    department's own, and Reset did not ask.
  - SCH2-34 (MED): a failed crew load read as an empty crew.
  - SCH2-35 (MED): Shift Reports read "All reports have been reviewed" on a
    failed load.
  - SCH2-36: a report's crew could be the previous shift's.
  - SCH2-37: editing an overnight shift added 24 UTC hours.
  - SCH2-38: the reviewer comment box had no label.

  **6 flagged** to KNOWN_LIMITATIONS:
  - SCH2-39 (MED): a report on a finalized shift records attendance;
  - SCH2-40: an officer can approve their own outside shift;
  - SCH2-41: logging an outside shift has no idempotency key;
  - SCH2-42: a submitted evaluation can be rewritten without history;
  - SCH2-43: report hours and calls follow different rules;
  - SCH2-44: flagging an approved report keeps its credit.

  Recorded as open: (MED) a refused standing-claim seat expires the session,
  so later standing seats are silently skipped; two approvals of one report
  can both run its progress (a report-first lock deadlocked the call-type
  race test and was reverted). Gate clean. See
  scheduling.md → Pass 7. Next: B20 finance.

- **B23 security, audit & IP ✅ (pass 7).** Read what pass 6 left unread:
  - the GeoIP lookup and its cache, audit checkpoints, the integrity window, the
    audit export, error-log ingest and the IP-exception expiry sweep;
  - the member's My IP Exceptions page, the exception table, the IP security store
    across sign-outs, the Security Alerts tiles and the Audit Log's load error.

  **10 fixes**, each test red first.
  - SEC7-1 (MED): blocking or unblocking a country did not apply to an address
    already seen.
  - SEC7-2: a mistyped checkpoint raised a permanent truncation alarm and stalled
    archival.
  - SEC7-3, SEC7-4, SEC7-5: zero integrity bounds skipped the anchors; the export
    could not be verified offline; oversized text was a 500.
  - SEC7-F1 (MED): My IP Exceptions read a failed load as none.
  - SEC7-F2 (MED): the previous member's IP exceptions were shown to the next one.
  - SEC7-F3: a lapsed approval read Approved, with Revoke offered.
  - SEC7-F4, SEC7-F5: the alert tiles read 0, and the Audit Log's error had no
    alert or retry.

  **2 flagged** to KNOWN_LIMITATIONS:
  - SEC7-6 (MED): the daily expiry sweep has never worked (needs a migration);
  - SEC7-7: an approved exception outlives a departed member.

  Gate clean. See security-audit-ip.md → Pass 7. Next: B24 core infra.

- **B11 notifications ✅ (pass 7).** Read what pass 6 left unread: the
  remaining senders, sensitive text in pushes, and the storefront's settings.
  Re-checked pass 6's open list; push to deactivated members and the
  all-intervals reminder were already fixed. **9 fixes**, each test red first.
  - NOTIF2-17 (MED-LOW): a failed bell insert threw away the caller's audit
    row and the event-change email.
  - NOTIF2-18 (MED-LOW): event cancellation, postponement and change notices
    reached departed members.
  - NOTIF2-19 (MED-LOW): training alerts reached departed officers, and were
    about departed members.
  - NOTIF2-20: the struggling-member officer alert opened Not Found.
  - NOTIF2-21: the event-request coordinator was looked up by id alone.
  - NOTIF2-23: a failed inbox load read "You're all caught up".
  - NOTIF2-24: the inbox could show the wrong filter's page.
  - NOTIF2-25: the unread badge survived sign-out.
  - NOTIF2-26: the scheduling notifications panel saved defaults after a
    failed load.

  **2 flagged** to KNOWN_LIMITATIONS:
  - NOTIF2-22: skills-test outcomes in the push text;
  - NOTIF2-27: one failing event re-sends an organization's reminders.

  Gate clean. See notifications.md → Pass 7. Next: B12 integrations.

- **B13 forms ✅ (pass 7).** Read what pass 6 left unread:
  - field and form management;
  - the follow-up emails;
  - the embed.

  **9 fixes**, each test red first.
  - FORM2-27 (MED): a field change threw away hand-set integration mappings.
  - FORM2-28 (MED): a Follow-up Form stage's form could be deleted.
  - FORM2-29: the validation pattern checked the start of an answer only.
  - FORM2-30: a duplicate application logged the applicant's email.
  - FORM2-31: a failed Preview load read "no fields yet".
  - FORM2-32: deleting a later page's last submission stranded the viewer.
  - FORM2-33: the error summary outlived the errors and was never focused.
  - FORM2-34: the public page called every failure "removed".
  - FORM2-35: "Submit Another" dropped the default values.

  **4 flagged** to KNOWN_LIMITATIONS:
  - FORM2-36 (MED): nginx's CSP would block the CAPTCHA widget;
  - FORM2-37: no time limit on matching a pattern;
  - FORM2-38: archiving a form does not check pipeline steps;
  - FORM2-39: a reprocessed assignment can assign the item again.

  Gate clean. See forms.md → Pass 7. Next: B14 grants & fundraising.

- **B9 membership pipeline ✅ (pass 7).** Read what pass 6 left unread:
  event links, probationary auto-enrollment, the kanban and stats, follow-up
  forms, the stage editor, the builder and the conversion modal. **6 fixes**,
  each test red first.
  - MP2-24 (MED): Escape closed the Convert dialog mid-conversion.
  - MP2-26 (MED): a drag past a convert stage skipped the Convert dialog.
  - MP2-27 (MED): a refused stage save threw away the stage form.
  - MP2-28: a webhook refused by a stage gate answered 500.
  - MP2-29: the auto-transfer refusal log named the member.
  - MP2-25: the membership-type buttons ignored access.

  **4 flagged** to KNOWN_LIMITATIONS:
  - MP2-30 (MED-HIGH, escalated): auto-enrollment skips the requirement and
    phase setup;
  - MP2-31: the delete-stage warning undercounts;
  - MP2-32: a new required stage blocks existing applicants;
  - MP2-33: a status-page view resets the inactivity clock.

  Three MED drawer races stay open. Gate clean. See membership-pipeline.md →
  Pass 7. Next: B10 messaging & communications.

- **B17 events ✅ (pass 7).** Read what pass 6 left unread:
  - the list, CSV import, templates and the request intake;
  - the staffing, attachment, guest-link, transfer and postpone routes;
  - the event form, the detail cards and the request status page.

  **9 fixes**, each test red first.
  - EV2-29 (MED): CSV import read every time as UTC.
  - EV2-30: a CSV row's database error was returned verbatim.
  - EV2-31: `/notify` announced a draft.
  - EV2-32: the volunteer call could be sent for a draft.
  - EV2-33: the attachment list was rewritten without a lock.
  - EV2-34: saving an edit wrote back the attachment list it loaded.
  - EV2-35: a failed public cancel replaced the status page.
  - EV2-36: an attached file was reported as failed.
  - EV2-37: a late attendee added without their times was not shown.

  **4 flagged** to KNOWN_LIMITATIONS:
  - EV2-38: volunteer signups can be opened for a draft;
  - EV2-39: change notices reach members who have left;
  - EV2-40: a template link can wipe early typing;
  - EV2-41: the edit form sends back custom fields as loaded.

  Gate clean. See events.md → Pass 7. Next: B18 training.

- **B15 admin hours ✅ (pass 7).** Read what pass 6 left unread:
  - the NFC card admin;
  - the other admin-hours writers (historical import, CRR, outreach and event
    credit);
  - other modules' admin-hours totals;
  - the rest of the frontend.

  **9 fixes**, each test red first.
  - AH2-18 (MED): the next member on a shared computer saw the last one's
    hours.
  - AH2-19 (MED): a rejection reason carried over to the next entry.
  - AH2-20 (MED): the compliance officer's admin hours counted UTC days.
  - AH2-21: the category breakdown counted past members.
  - AH2-22: the QR page stuck on a session that had already ended.
  - AH2-23: a failed category load offered the defaults.
  - AH2-24: an "inf" or "nan" hours cell broke a historical import.
  - AH2-25: category edits kept a stale error and could save twice.
  - AH2-26: retiring a category and changing a mapping were not audited.

  **3 flagged** to KNOWN_LIMITATIONS:
  - AH2-27: no ceiling on an imported row's hours;
  - AH2-28: a mapping's event type is not checked;
  - AH2-29: free-text fields have no length limit.

  Gate clean. See admin-hours.md → Pass 7. Next: B16 reports & analytics.

- **B14 grants & fundraising ✅ (pass 7).** Read what pass 6 left unread:
  - the Zeffy webhook and sync;
  - donor privacy;
  - the handler bodies;
  - the detail modals.

  **5 fixes**, each test red first.
  - GF2-22 (MED): a saved detail write was reported as failed, and a late
    re-fetch replaced the grant opened since.
  - GF2-23: a Zeffy donation that could not be recorded still created a
    donor.
  - GF2-24: Donors and Campaigns showed a failed load as empty.
  - GF2-25: Mark Complete could record a completion twice.
  - GF2-26: the youth firesetter retention field could lose what was typed
    (an intermittent test on main).

  **4 flagged** to KNOWN_LIMITATIONS:
  - GF2-27 (MED): the Zeffy sync overwrites a treasurer's edit;
  - GF2-28: the Zeffy list shows an anonymous gift's payer to view-only
    members;
  - GF2-29: money changes are not audited;
  - GF2-30: database errors can log donor names.

  Gate clean. See grants-fundraising.md → Pass 7. Next: B15 admin-hours.

- **B10 messaging & communications ✅ (pass 7).** Read what pass 6 left
  unread: web push, message history and the test email, hard-delete recipient
  rows, and suggestions, templates, footers, officers and scheduled emails.
  **6 fixes**, each test red first.
  - MSG2-17 (MED): a failed footer load opened an editor whose Save wiped the
    library.
  - MSG2-21 (MED-LOW): the signature directory kept naming a member who had
    left.
  - MSG2-22: a suggestion-box push failure took the email with it.
  - MSG2-18: Delete could fire twice.
  - MSG2-19: the acknowledgment report could show another message's figures.
  - MSG2-20: a failed scheduled-email load read "No scheduled emails yet".

  **4 flagged** to KNOWN_LIMITATIONS:
  - MSG2-23: template test emails send real records to any address;
  - MSG2-24: the scheduled send order is unstated;
  - MSG2-25: the footer library is saved whole;
  - MSG2-26: the email-templates screen asks for less than its routes allow.

  Gate clean. See messaging.md → Pass 7. Next: B11 notifications.

- **B12 integrations ✅ (pass 7).** Read what pass 6 left unread:
  - OAuth;
  - the PayPal and Zeffy webhooks;
  - the Discord and Teams senders;
  - the historical-import pages.

  **6 fixes**, each test red first.
  - INT2-18 (MED): Microsoft 365 settings could not be saved.
  - INT2-19 (MED): a failing integration read green "Connected".
  - INT2-20: a failed list load read "No integrations match".
  - INT2-21: a failed Cal.com bookings load read "No upcoming bookings" for
    good.
  - INT2-22: delivered Teams and Discord messages were reported failed.
  - INT2-23: a failed generic webhook logged its full URL.

  **4 flagged** to KNOWN_LIMITATIONS:
  - INT2-25 (MED, payments): a partly failed PayPal webhook is answered as a
    duplicate on retry;
  - INT2-26 (auth): the Salesforce OAuth flow is weaker than the calendar
    flows;
  - INT2-27: a rotated Salesforce refresh token is dropped;
  - INT2-28 (MED, security): webhook URLs reach the logs through httpx's
    request line.

  Pass 6's MED items INT2-13, INT2-14 and the Salesforce JSON page stay
  open. Gate clean. See integrations.md → Pass 7. Next: B13 forms.

- **B18 training ✅ (pass 7).** Read what pass 6 left unread:
  - programs and enrollment, sessions, and the other training routes;
  - the review queue, the requirement and record modals, and External
    Training, Enhancements and Programs.

  **6 fixes**, each test red first.
  - TR2-18 (MED): a member who had left could be enrolled.
  - TR2-19: a deactivated program still took new enrollments.
  - TR2-20: a program import failed when two requirements shared a name.
  - TR2-21: an officer in both roles got two cert notices.
  - TR2-22 (MED): editing a requirement with no year pinned it to this year.
  - TR2-23 (MED): the review queue read "All caught up!" on a failed load.

  **4 flagged** to KNOWN_LIMITATIONS:
  - TR2-24: enrolling members on leave or suspended;
  - TR2-25 (MED): program notices are in-app only;
  - TR2-26: a member can undo an officer's sign-off;
  - TR2-27: a new requirement's year defaults to this year.

  Gate clean. See training.md → Pass 7. Next: B19 scheduling.

- **B16 reports & analytics ✅ (pass 7).** Read what pass 6 left unread:
  - platform analytics and the call-volume helpers;
  - the remaining report builders;
  - the evaluation services, editors and preview;
  - the analytics dashboard.

  **9 fixes**, each test red first.
  - RPT2-50 (MED): Training Summary graded members Compliance Status leaves
    out.
  - RPT2-51: Training Progress counted deleted members' enrollments.
  - RPT2-52 (MED): platform analytics counted former members.
  - RPT2-53: one failed analytics refresh replaced the figures.
  - RPT2-54: the template preview could show the wrong member's figures.
  - RPT2-55 (MED): the builder could not save after a rank or position was
    deleted.
  - RPT2-56 (MED): a Details change was lost on a refresh unasked.
  - RPT2-57: a failed ranks load blocked template creation.
  - RPT2-58: error messages were not announced.

  **4 flagged** to KNOWN_LIMITATIONS:
  - RPT2-59 (MED): renewed certificates count as expired;
  - RPT2-60: the overview's average hours mixes populations;
  - RPT2-61: the builder does not guard in-app navigation;
  - RPT2-62: a scheduled report's partial send failure is not retried.

  Gate clean. See reports-analytics.md → Pass 7. Next: B17 events.

- **B8 documents ✅ (pass 7).** Read what pass 6 left unread: the folder
  creators, upload scanning, storage and encryption, and the print sheet; and
  confirmed pass 6's open list. **8 fixes**, each test red first except the
  log line.
  - DOC2-21 (MED): "My folder" could be a folder the whole department reads.
  - DOC2-17 (MED): a temporary failure was described as the folder being
    deleted.
  - DOC2-18: an upload or delete could show one folder's documents under
    another's heading.
  - DOC2-19: closing the delete dialog mid-delete did not stop it.
  - DOC2-20: the Move browser read "No folders here." after a failure.
  - DOC2-22: a long upload name got a generic error.
  - DOC2-23: folders could be made inside History from Documents.
  - The upload failure log could carry document details.

  **2 flagged** to KNOWN_LIMITATIONS:
  - DOC2-24: a decryption failure is a bare 500;
  - DOC2-25: folder colours are CSS classes.

  Gate clean. See documents.md → Pass 7. Next: B9 membership pipeline.

- **B6 meetings & minutes ✅ (pass 7).** Read what pass 6 left unread: closed
  sessions and revisions, print data, the waiver engine and routes, the decline
  reminder, and the signature, revision, outline, carry-forward, adopt and
  waiver screens. **7 fixes**, each test red first.
  - MM7-7 (MED): an earlier version of executive minutes stayed readable to
    members after they were retyped.
  - MM7-1 (MED): a carry that worked read as failed when the reload failed.
  - MM7-2: the carry list could be stale and contradicted a failed load.
  - MM7-3: a failed load said adopted minutes had no approved version.
  - MM7-4: two kinds of change showed raw keys.
  - MM7-5: the Signatures panel vanished on a failed load.
  - MM7-6: duplicating an outline dropped its header and footer settings.

  **3 flagged** to KNOWN_LIMITATIONS:
  - MM7-8: retyping approved executive minutes;
  - MM7-9: the waiver list shows waivers that no longer count;
  - MM7-10: a decline reminder is not resent after a reschedule.

  Gate clean. See meetings-minutes.md → Pass 7. Next: B7 equipment-check
  (carry B3's three equipment-check findings).

- **B5 elections ✅ (pass 7; the module's pass 8).** Read the paths the tally
  pass left to the security review: casting a vote, the emailed links, proxies
  and eligibility, plus the voting screens. **7 fixes**, each test red first.
  - ELEC2-26 (HIGH): one emailed link could vote both Approve and Deny on a
    motion.
  - ELEC2-27 (MED): concurrent changes to attendance, proxy and override lists
    could silently lose one.
  - ELEC2-28 (MED): the link routes checked earlier votes against a stale
    snapshot.
  - ELEC2-23 (MED): the token ballot reported a recorded vote as a failure.
  - ELEC2-24 (MED): the in-app ballot lost the receipt when the reload after
    voting failed.
  - ELEC2-25: the paper-ballot tally truncated counts and closed mid-record.
  - ELEC2-29: the result bars had no accessible name.

  **3 flagged** to KNOWN_LIMITATIONS:
  - ELEC2-30: links use the eligibility frozen at send time;
  - ELEC2-31: a retried paper batch records twice;
  - ELEC2-32: an older election's quorum count ignores tier attendance.

  The proxy form's raw user IDs (MED) stay open. Gate clean. See
  elections.md → Pass 8. Next: B6 meetings & minutes.

- **B7 equipment-check ✅ (pass 7).** Read what pass 6 left unread on both
  sides (supply views, catalog linking, cloning, the reminders, the readiness
  board, NFC and clone components), plus three findings handed on by B3.
  **7 fixes**, each test red first.
  - EC2-29 (MED): a retried unscheduled check could be filed twice.
  - EC2-30 (MED): My Checklists read "Nothing to check" after a failed load.
  - EC2-31 (MED): the fleet board read "No apparatus found" after a failed
    load.
  - EC2-32 (MED): the reports read "no failures" after a failed load.
  - EC2-33 (MED): a failed template load read "No check templates
    configured".
  - EC2-34 (MED): the apparatus Findings tab gave an expiry all-clear after a
    failed load.
  - EC2-35 (MED): shift reminders named checklists the crew is never offered.

  **6 flagged** to KNOWN_LIMITATIONS:
  - EC2-36 (MED): the fleet board admits `scheduling.manage`, which its
    endpoints refuse;
  - EC2-37 (MED): a clone copies the source truck's serial, lot and expiry;
  - EC2-38: a phantom expiry date after a lot is used up or corrected;
  - EC2-39 (MED): re-linking or unlinking hides lots from recall;
  - EC2-40: pending assignees are reminded;
  - EC2-41 (MED): an edit hides the truck's stock from the supply officer.

  Gate clean. See equipment-check.md → Pass 7. Next: B8 documents.

- **B4 facilities ✅ (pass 7).** Read what pass 6 left unread: the photo and
  document endpoints, the whole store, and pass 6's open list. **10 fixes**,
  each test red first except the prose one.
  - FAC2-14 (MED): a failed dashboard read as "All caught up", and an old error
    was toasted on every visit.
  - FAC2-15: deleting the last row on the last page stranded the list.
  - FAC2-16: a checklist due tomorrow read as overdue from 7 PM Eastern.
  - FAC2-17: a hidden corrective-action deadline was still saved.
  - FAC2-18: a delete-only role got no Delete on the maintenance list.
  - FAC2-19: reopened work kept its completion, and redone work kept the first
    date.
  - FAC2-20: an update could clear a historic entry's date.
  - FAC2-21: a restored system kept its archive date.
  - FAC2-22: rooms, photos and documents paged without a tie-break.
  - FAC2-23: the `due_within_days` description was wrong.

  **5 flagged** to KNOWN_LIMITATIONS:
  - FAC2-24 (MED): a deleted file stays readable in Documents;
  - FAC2-25: a file cannot be opened from the facility page;
  - FAC2-26: no date pairs are validated;
  - FAC2-27: inactive types are accepted on create;
  - FAC2-28: a record created complete names no completer.

  Two MEDIUM items stay open: failed section loads read as empty, and a failed
  detail load reads "not found". Gate clean. See facilities.md → Pass 7.
  Next: B5 elections.

- **B3 inventory ✅ (pass 7).** Read what pass 6 left unread:
  - on the backend: transfer, write-offs, retire, the summary, the medical
    import, NFC, kiosk, labels, CSV import and export, and the impact planner;
  - on the frontend: NFC, kiosk, put-away, shelf audit and the remaining
    modals.

  **10 fixes**, each test red first.
  - INV2-16 (MED): the Never Inspected tab read "all inspected" while loading
    or after a failure.
  - INV2-17: maintenance history could show the wrong item's records.
  - INV2-18 (MED): an approved write-off left an open checkout, and checking
    it in put the item back in service.
  - INV2-19 (MED): a Retired write-off left the item active.
  - INV2-20: an unknown write-off status filter answered 500.
  - INV2-21 and INV2-22: transfer and the CSV import returned raw database
    error text.
  - INV2-23: the retire audit event named no one.
  - INV2-24: the kiosk reported a recorded loan or return as failed.
  - INV2-25: bulk tag enrollment ignored a tag for good after a failed read.

  **7 flagged** to KNOWN_LIMITATIONS:
  - INV2-26 (MED): a write-off has no quantity;
  - INV2-27 (MED): transfer skips the return side effects;
  - INV2-28 (MED): the impact planner repeats when run twice;
  - INV2-29: the summary disagrees with its screens;
  - INV2-30: maintenance lists show medical items;
  - INV2-31: write-off integrity;
  - INV2-32: a shelf audit can be filed twice.

  Three equipment-check findings are recorded for B7. Gate clean. See
  inventory.md → Pass 7. Next: B4 facilities.

- **B2 apparatus ✅ (pass 7).** Read the apparatus nights in full: crew plans,
  seats and seat requests, plus every crew screen. **6 fixes**, each test red
  first.
  - AP2-16 (MED): an edit or a removal could delete a seat a member had just
    claimed. Seats are now re-read with a lock (pitfall #27).
  - AP2-17: a night whose engine was archived could not be edited.
  - AP2-18: seat requests were taken after the night started.
  - AP2-19: a second seat's buttons worked while the first was answering.
  - AP2-20: waiting requests sat beside the seat on a wide card.
  - AP2-21: a failed driver check read "Checking…" for good.

  **4 flagged** to KNOWN_LIMITATIONS: AP2-22 (MED, crew seats and RSVPs count
  separately), AP2-23 (overlapping nights), AP2-24 (the RSVP screen ignores
  seats), AP2-25 (leaving after the night). Not done: the unit-swap 500, an
  unaudited release, the edit dialog's notes, and touch targets. Gate clean.
  See apparatus.md → Pass 7. Next: B3 inventory.

### Pass 9 log

- **B19 scheduling (pass 10, out of rotation, closed 2026-12-17, module not finished).** The owner
  asked on 2026-12-14 for a complete line-by-line review of the shifts
  module. It is read in tranches; the rotation's next feature is unchanged.
  Tranche 1 read every route in `endpoints/scheduling.py` from line 860,
  the waiting-list and seat-clearance services, and every hunk of
  `scheduling_service.py` since pass 9; tranches 2 to 7 read that file to its
  end, and the standing-shift, eligibility, pre-shift work, member
  shift-release and signup-sheet waiting-list services in full; tranche 9
  read the outside-shift service, the scheduling request schemas, the rest
  of the endpoint file and four of the scheduled tasks that touch shifts.
  The pass stopped at the 48 hours the owner set. Not read: the frontend,
  `shift_completion_service.py`, the shift evaluation, history-import,
  widget and module-configuration services, the scheduling response
  schemas, and the first 150 lines of the endpoint file; the full list is
  in `scheduling.md` → Pass 10.
  **18 fixed, 3 built to owner decisions, 8 with the owner, 2 open:**
  - Tranche 12: built the owner's decisions on SCH2-90 (#5386, cancelling
    a shift with attendance is refused), SCH2-99 (#5387, the CC gets one
    roster summary per shift) and SCH2-84 (#5388, the officer designation
    clears when the officer's seat goes). SCH2-87 and SCH2-95 are decided
    and not built.
  - Tranche 11: fixed SCH2-100 (#5376, a shift finalized late never sent
    its crew the end-of-shift summary); one part of it is flagged (a shift
    entered after the fact still sends none). Read the shift models; nothing
    found.
  - Tranche 10: fixed SCH2-98 (#5369, a draft end-of-shift check read as
    done in the officer's prompt). Flagged SCH2-99 (a CC'd address gets one
    copy of the shift reminder per crew member).
  - Tranche 9: fixed SCH2-94 (#5361, a saved
    outside-shift change answered with an error when a follow-up fails),
    SCH2-96 (#5362, template, pattern and shift fields wider than their
    columns) and SCH2-97 (#5363, the post-shift prompt counted the whole
    crew as needing reports). Flagged SCH2-95 (evaluation credit left wrong
    by a failed re-sync is never retried).
  - Tranche 8: fixed SCH2-88 (#5359, a saved swap, time-off, shift or
    close-out change answered with an error when a follow-up fails).
  - Tranche 7: fixed SCH2-91 (#5354, approving time off cancels seats on
    shifts already worked) and SCH2-92 and SCH2-93 (#5355, ending a standing
    series skipped the roster lock, and a refused date left the series
    running). SCH2-88 widened to reopening a shift.
  - Tranche 6: flagged SCH2-87 (MEDIUM, a two-way exchange never asks the
    colleague it names) and SCH2-90 (LOW, a shift cancelled after check-in
    leaves hours pending for good). Fixed SCH2-89 (#5350, a member's cancel
    can overwrite a decision made at the same moment). Found SCH2-88 (the
    SCH2-86 defect on the swap, time-off and leave paths) and SCH2-91.
  - Tranche 5: fixed SCH2-85 (#5321, a failed evaluation-credit re-sync
    failed a saved seat change) and SCH2-86 (#5330, a follow-up's rollback
    left a saved decline or new seat unreadable). Flagged SCH2-84 (MEDIUM):
    a shift officer who leaves the crew keeps the officer's authority.
  - Fixed since: SCH2-75 and SCH2-76 (#5297, stale texts and the close-out
    override audit), SCH2-82 (#5309, cancelled shifts in the summary's week
    and month counts). SCH2-81 went to the owner, with its assigner part
    fixed in #5311. Flagged SCH2-83 (LOW): the summary counts signup sheets.
  - SCH2-80 (LOW/MED, fixed in #5275): the generation skip notice missed
    schedulers who hold `scheduling.manage` by rank. Flagged SCH2-79
    (LOW/MED): an assigner without `manage` reads attendance and calls.
  - SCH2-71 (LOW/MED): a shift's assignments, attendance and calls answered
    for a shift whose detail was refused.
  - SCH2-72 (LOW/MED): a `scheduling.assign` holder, and the outreach
    manager on a signup sheet, could staff a shift the schedule hid from
    them.
  - Flagged SCH2-73 (LOW/MED): a training seat is never held to medical
    clearance. Flagged SCH2-74 (LOW): the signup picker offers a seat the
    clearance gate refuses.
  - Open SCH2-77 (LOW): a swap request for a specific shift is filed
    unchecked. Open SCH2-78 (LOW/MED): an attendance-only walk-on cannot
    open the shift from My Shifts.

  Not read yet: the response schemas and the models, the completion,
  evaluation and history-import services, three of the scheduled tasks that
  touch shifts, and the frontend. See scheduling.md → Pass 10.

- **B26 public-portal ✅ (pass 9).** Read the delta since pass 8: the
  members' preview of the website (`preview_router`, behind `settings.manage`
  and the module gate), the news feed, a time to appear for a news post, and a
  page for each listed campaign. Every unauthenticated route and every admin
  route was enumerated again: each public one is rate limited and resolves its
  department from a key, a token or the one-department rule, and all 24 admin
  routes are permission-gated. No code defect, no leak to an anonymous visitor
  and no unscoped query. **2 fixed (docs):**
  - PP9-1: the preview's feed, sitemap and `robots.txt` are what the public
    would see once the website is published, not while it is off.
  - PP9-2: the API reference now lists the preview routes.

  Flagged PP9-3 (LOW): PP8-4's derivable hidden goal applies to each campaign's
  own page too. Flagged PP9-4 (LOW): each campaign page view reads up to 2,000
  gifts, uncached (the PP7-6 class). Open PP9-F1 (LOW): a scheduled post's
  editor goes stale once its time passes. Pass 8's flags still hold. No code
  changed. Gate clean. See public-portal.md → Pass 9. Next: B27 frontend
  shared.

- **B27 frontend shared ✅ (pass 9).** Read the shared layer's delta since
  pass 8 (40 commits; the feature folders were left to their own pass-9
  reviews): `useLoadData`'s failure flag and request order, `RichTextEditor`'s
  described-by attributes, the `check_in_open` urgency and every consumer of
  `live`, the new service calls against their routes, the `/analytics/metrics`
  cache exclusion and the HEIC accept list. Then every store against the
  session-reset registry, and every shared component for a typeless button in
  a form. **2 fixed, 1 flagged:**
  - FE2-24 (MED): the shop store outlived the session. On a shared station the
    next member was shown the previous member's cart for the same window
    (personalization names included) and saved it as their own on the next
    add; My Orders kept the previous member's orders. The store now registers
    its reset, and a load answering after it is dropped.
  - FE2-25 (LOW): `InlineEdit`'s Save and Cancel submitted a surrounding form;
    both are `type="button"`.

  Flagged FE2-26 (LOW): sixteen module stores are not in the session-reset
  registry; register each, or reload the page on sign-out. FE2-10 to FE2-13
  still hold. Gate clean. See frontend-shared.md → Pass 9. Pass 9 complete once
  this merges.

- **B24 core infra ✅ (pass 9).** Read the delta since pass 8: the
  scheduler's set times (`scheduled_task_timetable.py` and the task loop in
  `main.py`), the WebP and GIF metadata walk in `photo_metadata.py`, HEIC on
  every upload path, `EncryptedInteger`, the ballot routes left out of the
  access logs, and `is_deadlock_error`. The audit-chain commits were left to
  B23. Set times survive DST and a timezone change, and the timetable tests
  pass with the clock moved past midnight (#40). A mutation run of 20,000
  damaged photos raised nothing but the 400 refusal. **1 fixed, 1 flagged:**
  - CI2-10 (docs): UPGRADING now says the monthly tier advancement waits for
    the next 1st after a restart on another day, and that a restart re-runs
    today's passed tasks.

  Flagged CI2-11 (LOW-MED): nothing records that today's run of a daily task
  happened, so a restart or a claim takeover runs it again, and the 07:00
  low-stock email goes out twice. CI2-5, CI2-6 and CI2-9 still hold, and the
  `db_retry` write helpers stay OPEN. No code changed. See core-infra.md →
  Pass 9. Next: B25 onboarding.

- **B23 security, audit & IP ✅ (pass 9).** No commit since pass 8 touches
  this module's own files. Read the shared changes around it: the scheduler's
  set-time timetable (archival and the IP-exception sweep now run at their
  cron times on the department's clock; the weekly report keeps its hourly
  check) and the new `UNCACHEABLE_PREFIXES` entry. Then pass 8's open list and
  its flags, and the rule sweeps; `check_endpoint_permissions.py --strict` is
  clean on 2,439 handlers. No control was loosened and no failure direction
  changed. **3 fixed, 1 flagged:**
  - SEC8-5: a member could file a second IP exception request for the same
    host under its IPv4-mapped or a legacy spelling. The duplicate check now
    compares by host, as the allow decision does.
  - SEC9-F1 (MED-LOW): on the member audit history, a Load More answering
    after a filter change appended the old filter's entries and skipped a
    page of the new one. Only the latest load now writes, and a failed first
    load offers Try again.
  - SEC9-F2: the IP exception request's Submit is a 44px `btn-primary`.

  Flagged SEC9-1 (the audit-log severity filters keep two `type: ignore`
  comments; typing them makes an unknown severity a 422). SEC2-11 to SEC2-14,
  SEC7-6, SEC7-7 and SEC8-4 are unchanged. Still open (LOW): the error export's
  silent 1000-row cap, and two small touch targets on the audit history's
  failure screen. Gate clean. See security-audit-ip.md → Pass 9. Next: B24
  core infra.

- **B25 onboarding ✅ (pass 9).** No commit since pass 8 touches the
  module's own files; the shared changes around it (the scheduler's timetable
  reading the timezone the wizard writes, training-seat tokens, a new encrypted
  integer type, the public-site preview router) do not reach it. Re-enumerated
  all 26 routes and their gates by AST, then worked pass 8's open list and
  flags; `check_endpoint_permissions.py --strict` is clean. **5 fixed, 0
  flagged:**
  - ONB2-13: a reset pressed while a Finish committed in another tab emptied
    the just-completed install. The reset now re-checks completion under the
    status row's lock before its first delete, and refuses.
  - ONB2-26, ONB2-28: the sign-in, email, file storage and navigation choice
    cards stayed clickable while their step saved, so the draft could name a
    choice the server never received.
  - ONB2-27, ONB2-29: field help on File Storage, Organization Setup and
    Email Configuration is now tied to its field.

  The IT contact prefill lost the module's last lint suppression, with no
  behaviour change. ONB2-9, ONB2-10, ONB2-11, ONB2-14, ONB2-15 and ONB2-25 are
  unchanged. Nothing left open. Gate clean. See onboarding.md → Pass 9. Next:
  B26 public-portal.

- **B21 orgs, roles & users ✅ (pass 9).** Read the delta since pass 8: the
  event-needs sync from `PUT /users/me/event-needs` to the member's own
  upcoming RSVPs (`600c24f1a`), the leave lookups' `.is_(True)`
  (`387266065`), the EVOC level delete refusal (`710fb7d1b`) and two wrapping
  classes. No role, organization, member-status or permission code changed.
  Then pass 8's open list, its flags, and the rule sweeps;
  `check_endpoint_permissions.py --strict` is clean on 2,439 handlers.
  **7 fixed, 1 flagged:**
  - ORU2-54 (MED-LOW): a failed ID-card settings load left the retention field
    open, so Save could replace a period nobody saw, and a shorter one deletes
    taps overnight.
  - ORU2-55, ORU2-56: ID-card coverage and the card roster kept the previous
    load's cards, with Revoke and bulk actions, beside a load error; both now
    clear and offer Try again.
  - ORU2-57: the storage location panel's load error gains Try again.
  - ORU2-58, ORU2-59: the credential show and hide toggles and the label
    printers' icon buttons meet the touch minimum.
  - ORU2-60: the welcome email's log lines name the member by id, not by
    username and email address.

  Flagged ORU2-61 (the welcome email's failure line still carries the
  provider's error text, which can name the address). ORU2-5 to ORU2-10 and
  ORU2-34 to ORU2-36 are unchanged. Still open (LOW): a unique-index log line
  quotes the duplicate value, and pass 6's dead code. Gate clean. See
  orgs-roles-users.md → Pass 9. Next: B22 compliance & skills.

- **B22 compliance & skills ✅ (pass 9).** Read the delta since pass 8: online
  knowledge-test credit in the shared grader and its wiring into the annual
  report and every other grader (`cf7240819`), the read-only template view,
  the Training header on the skills-testing pages, the compliance-config side
  of the monthly emails (the emails and the threshold inversion were B18's),
  and scheduled-task timing. Then pass 8's open list and flags. Every grader
  that loads evaluation credits also loads knowledge-test attempts (#29); the
  loader is org-scoped; the preview's gate holds. **4 fixed, 1 flagged:**
  - CS9-1: the attestation history added keys to the audit row's own
    `event_data` in memory; it now builds a copy.
  - CS9-F1: the read-only template view printed "Pass: null/10" and "nulls"
    for empty values stored as null.
  - CS8-F7: the builder's five checkboxes use `form-checkbox` (#17).
  - CS8-F6: Start Skill Test's "Change" and "Remove" links have a touch
    target.

  Flagged CS9-2 (a failed online knowledge test reads "In progress" until the
  window closes). CS6-3, CS6-4, CS6-8, CS6-9, CS6-F4, CS6-F9, CS6-F14, CS7-10,
  CS7-11 and CS8-5 still hold. Still open (LOW): CS8-F8, the read-only view
  omits the scoring and disclosure settings, and an online pass carries no
  expiry. Gate clean. See compliance-skills.md → Pass 9. Next: B23 security,
  audit & IP.

- **B20 finance ✅ (pass 9).** Read the delta since pass 8: HEIC receipts,
  the three receipt uploads now prepared before any lock, and the expense
  line read under the report's lock (`74dbb5fe3`, `6d7e45ee3`, `bd2920829`,
  `0ab3f778d`, `85986821b`). Then the other expense-line paths that work from
  the same stale list, and pass 8's open list. The receipt uploads hold:
  nothing is stored before the checks, HEIC is refused unless converted, and
  the lock order is folder, record, line. **3 fixed, 1 flagged:**
  - FIN2-52 (MED): an expense report's total left out a line another request
    added while it waited for the lock (120.00 stored against lines of
    150.00). The SUM is now a locking read.
  - FIN2-53: an edit to a line deleted meanwhile was a 500; the line is now
    read under the report's lock.
  - FIN2-54: the chart of accounts' failed load has Try again.

  Flagged FIN2-55 (a submit skips its receipt, deadline and budget checks for
  a line added while it waited). FIN2-33 to FIN2-37 unchanged. Still open
  (LOW): FIN2-56, a share onto a line deleted meanwhile; the delete
  response's line list; pass 8's budget locks and `ExportMappingDialog`.
  Gate clean. See finance.md → Pass 9. Next: B21 orgs, roles & users.

- **B18 training ✅ (pass 9).** Read the delta since pass 8: the monthly
  training emails (member summary, officer report and chief's escalation,
  with their settings, preview, lapse dating and scheduled send), the
  per-requirement escalation limit, the profile threshold inversion check,
  and the training-seat routes and services. Then pass 8's open list and
  flags. The emails hold: every figure is the shared grader's (#29), each
  email is claimed before it is sent (#36), recipients are current members
  (#32), and every name is escaped. **3 fixed, 2 flagged:**
  - TR2-51: the Files dialog's upload could not be reached from the keyboard.
  - TR2-52 (MED-LOW): duplicating a requirement dropped its escalation limit,
    so the copy never reached the chief.
  - TR2-53: two escalating requirements with one name shared a React key.

  Flagged TR2-54 (a lapse date survives a spell when the requirement was not
  graded, so a later lapse can reach the chief at once) and TR2-55 (expiry
  and catch-up lapses are dated a day early). TR2-33 to TR2-35 are still
  present. Still open (LOW): an overlapping manual run can fail one
  department's run, and forecast grading cost. Gate clean. See training.md →
  Pass 9. Next: B19 scheduling.

- **B17 events (pass 10, out of rotation, closed 2026-12-17, module not finished).** A line-by-line read
  of the whole module asked for by the owner, with how events are calculated
  first; it ran over two days. Nine sittings (the sixth read parts of the
  request, attendance-request, leave and signup-sheet services): series date generation,
  credited attendance time, the check-in window, End Event and Record Times,
  RSVP seats and the waitlist, `update_event`, `update_future_events`,
  postponing, cancelling, duplicating and deleting, the attendance writers,
  finalize and reopen, the event, monitoring and dashboard figures, creating
  and listing events, the missed-mandatory list, templates, the CSV import,
  reminders and organizer notices, the events endpoint file, and the
  recurrence and check-in controls of the event form.
  **21 fixed, 9 flagged, 5 open:** EV2-70 (an annual by-weekday series ended at
  the first year without its ordinal, #5254), EV2-71 (impossible ordinals and
  skipped dates were accepted and ignored, #5254), EV2-72 ("Minutes after end"
  could not be 0, #5256), EV2-73 (End Event worked before the start, #5261),
  EV2-75 (a training session accepted negative check-in minutes, #5271),
  EV2-76 (a member who had declined jumped the waitlist, #5272), EV2-77 (a
  going member lost their seat by editing on an over-capacity event, #5272),
  EV2-78 (raising or removing the capacity did not move the waitlist, #5282),
  EV2-79 (a postponed event kept its RSVP deadline on the old date, #5284),
  EV2-82 (a deadline placed in the hour the clocks skip fell after the start,
  #5300; the rolling extender's part is open), EV2-85 (Record Times accepted
  a future end, and an end before the start, #5303), EV2-87 (no average
  arrival when it was exactly the start, #5304), EV2-88 (waitlisted members
  were not told of a cancellation or postponement, #5305), EV2-89 (a series
  cancel or delete left admin hours on the ledger, #5306).
  Fixed in the fifth sitting: EV2-91 (an excused business meeting stayed on
  the missed list, #5318), EV2-92 (an organizer's notice could tell a member
  something untrue, #5319), EV2-93 (an edit did not tell the waitlist, or tell
  of a picked location, #5320), EV2-95 ("Remind everyone" reminded members
  on leave, #5322), EV2-90 (Add a member could free or queue a seat
  without the waitlist following, #5317) and EV2-99 (the edit form left the
  RSVP deadline behind a moved start, #5357) and EV2-101 (the request lead
  time was saved on every keystroke, #5372).
  Flagged for the owner: EV2-74 (a series' first event is the start date even
  when the pattern does not fall on it); EV2-80 (a waiting party with guests
  is promoted after guests are turned off, and Promote works on a draft);
  EV2-83 (what a check-in does to a member's answer; #5302 merged on
  2026-12-15 and three defects it brought are live until the rules are
  chosen); EV2-84 (a recorded actual start does not change credit, though the
  dialog says it does); EV2-86 (the dashboard's Check-in Rate divides by
  answers that cannot be check-ins); EV2-94 (a "this and future" edit tells
  nobody); EV2-96 (nothing limits an event's length); and EV2-98 (an attendance
  correction is not held to the event it is for).
  Open: EV2-81 (two first RSVPs to different capped events can deadlock; not
  reproduced), the rolling extender's part of EV2-82, and EV2-97 and EV2-100
  (small things seen and not changed). The seventh sitting read the frontend's
  calculations against the backend rules they mirror; the eighth read the
  arithmetic in the event page, its dialogs and the settings screens; the
  ninth read the scheduled reminder and rolling-series tasks, ran the
  clock-shift checks (all passed), and added EV2-102 (open) and EV2-103 (for
  the owner). Closed 2026-12-17 at the end of the two days given, with part
  of the module unread (listed in events.md → Pass 10 → Not read yet).
  Completion gate: typecheck, flake8 and black clean; the whole-tree frontend
  lint cannot finish in the review environment (out of memory), so the event
  directories were linted there and CI's lint job is green on `main`. See events.md → Pass 10
  for what is still unread.
- **B17 events ✅ (pass 9).** Read the delta since pass 8: the RSVP needs
  follow-up (`600c24f1a`, `1bf12dcb8`: roster counts and filter, profile sync
  to upcoming RSVPs, 30-day retention, the recorded export), the apparatus
  crew carried over a TBD re-schedule (`445b663b2`, `e611c66ff`), the outreach
  sheet's notices (`ea19003b8`, `35b7248a9`), outreach privacy on the public
  calendar and in duplicates (`927dab11c`, `383cfd3c3`), check-out state, and
  the grouped list counts (`6a48dda2c`). Then pass 8's open list, and all 114
  routes for gate, org scoping and rate limit. **5 fixed, 2 flagged:**
  - EV2-60: a declined member's leftover dietary or accessibility answer
    still carried the roster's "Has a request" badge, showed in its menu, and
    went into the export and its audit count. One rule now decides all of
    them.
  - EV2-61, EV2-62, EV2-63 (pass 8's open items): the request form's
    remove-role button is a 44px `btn-icon` named for its row; the roster's
    Check In names the member; "Respond anyway" names the event.
  - EV2-65: `GET /events/public-calendar` was the one unlimited public events
    route; 240 reads a minute per address now.

  Flagged EV2-64 (a public request submitted twice is stored twice) and
  EV2-67 (the department iCal feed names outreach requesters). EV2-59 closed
  (`9fdbbe8d`). Still open (LOW): the move branch of `schedule_request`
  commits early, and the public calendar answers for a deactivated
  department. Gate clean. See events.md → Pass 9. Next: B18 training.

- **B19 scheduling ✅ (pass 9).** Read the scheduling half of the
  training-seat change (`a80959370`, `83b905d98`, `590fa3000`, `45f510100`),
  which the training review had left to this pass. That covers the two new
  routes, the candidate check's training branch, seat settling, the move, the
  eligibility grants, and the panel, board and staffing-gap screens. Then
  pass 8's open list, and every other reader of crew strength for a trainee
  counted as crew. The outreach wording commits were read only in
  `scheduling_service.py`. **5 fixed, 1 flagged:**
  - SCH2-65 (LOW/MED): the scheduling widget counted a trainee as crew, so a
    shift with an empty crew seat read as staffed.
  - SCH2-66 (LOW/MED): an edit naming only `is_training` or
    `training_program_id` could take a trainee out of the training slot, or
    file the shift against another program.
  - SCH2-67 (LOW): a move refused on a finalized or locked shift left its
    added training seat in the transaction.
  - SCH2-68 (LOW): Open Shifts' Join button was about 32px tall on a phone.
  - SCH2-69 (LOW): a failed re-read after the close-out wizard finalized was
    silent.
  - Flagged SCH2-70 (LOW): a trainee keeps a training seat after their
    enrollment ends.

  SCH2-39 to SCH2-44 are unchanged. Still open (LOW): one of two empty
  training seats of a type cannot be removed alone, Call Volume's raw slugs,
  the template page's casts, and the check-out concurrency test. Gate clean.
  See scheduling.md → Pass 9. Next: B20 finance.

- **B15 admin-hours ✅ (pass 9).** Read the delta since pass 8: security
  review pass 19's bulk-approve `skipped_self` count (`411244d3f`) and the
  physicals self-service, which claims a visit's time through
  `create_manual_entry` and so gets every manual-entry rule and always lands
  pending. Then pass 8's open list, and all 30 routes again for gate, org
  scoping and the caller's own id. **5 fixed, 0 flagged:**
  - AH2-47: a repeated id in a bulk approve counted a self-owned entry twice.
  - AH2-48: the bulk-approve toast left out entries another officer had
    reviewed, or a member withdrawn, since the page loaded.
  - AH2-49: Active Sessions showed a start time without its day past the
    department's midnight.
  - AH2-50: End Session could send a second force clock-out while the first
    ran.
  - AH2-36 (INFO): the clock-in log line named the category, not its id.

  AH2-35 closed: no path un-checks-in one attendee. AH2-2 to AH2-5 and AH2-27
  to AH2-29 still match their flags. Still open (LOW): the elapsed time does
  not tick, the retired-category filter, and the hidden requirements section.
  Gate clean. See admin-hours.md → Pass 9. Next: B16 reports & analytics.

- **B16 reports & analytics ✅ (pass 9).** Read the delta since pass 8: the
  Excel download (`10fb797ea`, `7378eeaf9`), the PDF's added headline figures
  (`85b7e3924`), and these evaluation changes: discarding a draft response,
  printed scoring ranges, handing over a hard-deleted evaluator's work, and
  keeping a grade picked by name. Then re-checked pass 8's open list and
  every route in `reports.py`, `analytics.py` and `platform_analytics.py`
  for gate, PII permission, org scoping, LIKE, CSV, log shape, status gates,
  reporting timezone and the frontend cache. The Excel download takes the
  CSV's path, re-run under the PII gate and audited. Formula cells are inert
  text. **2 fixed, 0 flagged:**
  - RPT2-75 (LOW-MED): the analytics dashboard polls every ten seconds, but
    a 30-second cached copy answered two polls in three. `/analytics/metrics`
    is now uncacheable. FE2-34's test asserting it cacheable was changed,
    with the reason stated.
  - RPT2-76 (LOW): the Excel download answered 500 when a saved report's
    name or a call-type label held a control character, and wrote NaN as a
    damaged cell.

  RPT2-59 to RPT2-62 and RPT2-30 to RPT2-36 are unchanged. Still open (LOW):
  RPT2-65 (`/analytics/track` takes any event id), the new-template dialog's
  Escape, and RPT2-77 (PDF figures without thousands separators). Gate clean.
  See reports-analytics.md → Pass 9. Next: B17 events.

- **B12 integrations ✅ (pass 9).** Read the delta since pass 8: secrets
  compared as bytes (`288a7476a`), iCal lines folded at 75 octets, and a
  wrapped file name. Checked the gate, organization scoping and response
  secrets of every integrations route, the public webhooks and both iCal
  feeds. Then took up pass 8's open list. **4 fixed, 1 flagged:**
  - INT2-44 (LOW-MED): Slack, Discord and Teams printed event and shift times
    as raw UTC. They now use the department's zone, through the helper
    emailed times use. The generic webhook still gets ISO text.
  - INT2-45: the calendar connection test dropped a refresh token the
    provider rotated. Test and Retry now keep it, locked against a disconnect
    made during the test.
  - INT2-46 (INFO): PayPal's signature check logged the exception text.
  - INT2-47: one integration's pending save showed as busy on another's
    dialog.

  Flagged INT2-43 (LOW): the generic webhook URL is public config and is
  returned in full. INT2-13, INT2-41, INT2-42 and INT2-25 to INT2-28
  re-verified and stay flagged. Still open (LOW), with reasons: the page
  origin in URLs, the Outlook orphan, and mapping rows left after a
  disconnect. Gate clean. See integrations.md → Pass 9. Next: B13 forms.

- **B14 grants & fundraising ✅ (pass 9).** The delta since pass 8 was one
  feature: a campaign can show its gift count, or donor names approved one by
  one, on the public website, and each listed campaign has its own page. Read
  the name review service and its four routes, the campaign page and sitemap,
  the three migrations, the daily names-waiting notice and the screens, then
  pass 8's open list, and all 59 routes plus the Zeffy webhook for their gate.
  The review holds: anonymity is re-read on every request, a decision is
  bound to the exact text under a row lock, every route is org-scoped, and no
  money path changed. **3 fixed, 2 flagged:**
  - GF2-45 (LOW-MED): choosing to print donors' names was the one public
    choice not audited.
  - GF2-46 (LOW): every campaign card's "Public website" button had the same
    name; it now names the campaign.
  - GF2-47 (LOW): two quick name decisions could leave the older waiting
    count on screen.

  Flagged GF2-48 (an approval survives a campaign move and an anonymity round
  trip) and GF2-49 (a campaign's address keeps the name it was created
  under); GF2-32 now covers the campaign pages too. GF2-27 to GF2-30 and
  GF2-33 to GF2-35 are still present. Still open (LOW): the notice reads its
  whole sent-log daily, and the review list has no stale-response guard.
  Gate clean. See grants-fundraising.md → Pass 9. Next: B15 admin-hours.

- **B13 forms ✅ (pass 9).** Read the four forms commits since pass 8: the
  refusal to put a form with a required Member Lookup on its link, the
  honeypot reply (PP8-3), Unpublish, and the Membership Interest template's
  options. Re-checked the gate and organization scoping of all 28 forms
  routes, authenticated and public. **5 fixed, 1 flagged:**
  - FORM2-54: the honeypot still answered 201 where a person's submission got
    a 400. It is now checked after the answers are validated.
  - FORM2-55: publishing and archiving through their own routes wrote no
    audit row.
  - FORM2-56 (LOW-MED): 35 choice questions across all seven starter
    templates had no options. 31 of them were required, so a form made from
    a template could not be submitted.
  - FORM2-57 and FORM2-58, from pass 8's open list: a failed delete or
    reprocess replaced the submissions list, and half- and third-width
    questions stayed narrow on phones.

  Flagged FORM2-59: at the daily limit, a person gets 429 and a caught bot
  still gets 201. FORM2-36 to FORM2-39 are unchanged; Unpublish is a new
  one-click route into FORM2-38. Still open (LOW): the form list is not
  paged, the Integrations dialog's 500-submission health count, and option
  length limits. Gate clean. See forms.md → Pass 9. Next: B14 grants &
  fundraising.

- **B9 membership pipeline ✅ (pass 9).** Little had changed since pass 8, so
  this pass read the delta and took up pass 8's open list. The delta was HEIC
  for applicant documents, the closed-mode honeypot answer, and `b248e33e1`,
  which reminds applicants of a medical screening. It also checked the gate
  and organization scoping of all 67 routes and the public paths that create
  applicants. **4 fixed, 0 flagged:**
  - MP2-49: a pause past its re-open time could not be edited until the hourly
    task re-opened it, and its banner named the past time as upcoming.
  - MP2-50 (LOW-MED): Convert and Back were judged against the board's
    pipeline for an applicant from another one, so Advance could carry their
    convert stage past the Convert dialog. My Applicants used the previous
    applicant's stages until the next pipeline loaded.
  - MP2-51: a stage save overwrote a pipeline refresh that arrived during it.
  - MP2-52: the stage editor showed the field check for a form no longer
    chosen.

  The screening reminder reaches only applicants still in the pipeline,
  scoped to the department, and is safe to run twice. MP2-46 to MP2-48 still
  match their flags. Still open (LOW): the form check's gate is narrower than
  the stage editor's. Gate clean. See membership-pipeline.md → Pass 9. Next:
  B10 messaging & communications.

- **B11 notifications ✅ (pass 9).** The module itself did not change since
  pass 8. Re-verified security review pass 18's two commits (the push worker
  logs an id and an exception type, and a scheduled email cannot copy a
  never-copied template). Read the senders that changed since: the new
  monthly training emails, the donor-names-waiting notice, the per-event and
  per-shift commits, and outreach reminders. Each is email-first, org-scoped,
  safe to run twice and limited to current members. Swept all 20
  notifications routes plus the preference and CC writers. **1 fixed, 0
  flagged:**
  - NOTIF2-39 (LOW): the CC box lost focus each time an address was saved.
    It gets its focus back when the save ends.

  NOTIF2-37 is still open. NOTIF2-38 and NOTIF2-27 were resolved upstream by
  1d9ac67f7, and their `KNOWN_LIMITATIONS.md` entries now say so. Still open
  (LOW): the departed member's enrollment-expired notice, which waits on
  NOTIF2-37. Gate clean. See notifications.md → Pass 9. Next: B12
  integrations.

- **B10 messaging & communications ✅ (pass 9).** Read the delta since pass 8
  that touches this module: the messages search debounce, the day-before and
  day-of screening reminders and their templates, the due reminder as a
  template, and the one-kind email policy endpoint. Then pass 8's open list,
  and all 65 routes again for gate and org scoping. **4 fixed, 0 flagged:**
  - MSG2-38: the screening reminders, the scheduled confirmation and the
    department message fan-out logged the exception's text, which for a
    refused recipient is the address.
  - MSG2-39: the footer save wrote no audit event, and read the organization
    without the lock the policy writers take, so it could write an older
    required list back.
  - MSG2-40: the officer directory sync rewrote the same settings JSON from an
    unlocked read.
  - MSG2-41: a recipient list too long for its column failed as a 500; it is
    now a 422, bounded at what the column stores.

  MSG2-23 to MSG2-26 are still accurate and stay with the owner. Gate clean.
  See messaging.md → Pass 9. Next: B11 notifications.

- **B6 meetings & minutes ✅ (pass 9).** Little had changed since pass 8 (two
  display tweaks and the untitled-contest label), so the pass enumerated the
  routes again and took up pass 6's open LOW list, which passes 7 and 8 had
  not reached. **7 fixed, 0 flagged:**
  - MM9-1: re-saving a done action item's notes re-stamped its completion date.
  - MM9-2: motion and action-item edits checked the minutes' status without
    the row lock the status changes take.
  - MM9-3: "majority of those present" with no roll recorded suggested
    "passed" for any yes vote.
  - MM9-4: clearing an item's assignee id kept the old name.
  - MM9-5: retyping the default outline left two defaults for the new type.
  - MM9-6: a failed reload after "Mark done" emptied "Assigned to me".
  - MM9-7: the detail page's Delete and Unlink links were red-500 and unnamed.

  Still open (LOW): the minutes list page loads `/minutes` beside `/meetings`
  in one `Promise.all`, and the rest of pass 6's list. Gate clean. See
  meetings-minutes.md → Pass 9. Next: B7 equipment-check.

- **B7 equipment-check ✅ (pass 9).** Since pass 8 only a serial-number wrap
  and a notes line touched the check screens, so this pass took pass 8's open
  list and re-read the write paths, the member page and the prefill. **3
  fixed, 1 flagged:**
  - EC2-48: Move tag sent the earlier choice while a new search was loading.
  - EC2-50: a failed history load on My Checklists read "No check history
    found."
  - EC2-51: finishing a draft raised restock reports that named nobody.

  Pass 8's note that post-shift validation and the end-of-shift summary
  commit once per organization was stale: both commit per shift. Flagged
  EC2-49: a type-level checklist prefills from whichever truck ran it last,
  and a shared item's running quantity is one value for every truck, so a
  per-truck prefill needs an owner decision. EC2-21
  (completing a check twice at once) stays flagged. Gate clean. See
  equipment-check.md → Pass 9. Next: B8 documents.

- **B8 documents ✅ (pass 9).** Read the seven commits since pass 8 (filed
  minutes viewable in Documents, the sandboxed preview, generated HTML in the
  total size, queued backing-file cleanup) and every route in
  `documents.py` for its permission and organization scoping; all were
  correct. Then took up pass 8's open list. **2 fixed, 0 flagged:**
  - DOC2-35: a failed positions load read as a department with no positions,
    with no Try again.
  - DOC2-36: the list table was wider than its card on tablets; it now
    reflows on its card's width (`rwd-table-narrow`), with a table-fit spec.

  DOC2-24, DOC2-25 and DOC2-28 re-verified and stay flagged. Gate clean. See
  documents.md → Pass 9. Next: B9 membership pipeline.

- **B4 facilities ✅ (pass 9).** Separate backend and frontend reviewers read
  the module again; it had changed only in two components since pass 8. **15
  fixed, 3 flagged:**
  - FAC2-34: a blank facility number, or two requests for one number, answered 500.
  - FAC2-35: two room moves at once could put two rooms inside each other.
  - FAC2-36 and FAC2-38: an explicit null erased a completion date; the
    facility folder's name depended on which route made it.
  - FAC2-37: the two-step photo and document creates trusted the client's
    file name and type, and filed any file as a photo.
  - FAC2-39 to FAC2-48: pass 8's open frontend list (discard guards, the
    types load, upload limits, money fields and the status colour, store
    leftovers, `filePath`, the old error blocks) plus Facility Settings' failed
    load and phone-sized touch targets.

  Flagged: FAC2-49 (audit coverage), FAC2-50 (`attachments`), FAC2-51
  (issuing access keys) in `KNOWN_LIMITATIONS.md`. Gate clean. See
  facilities.md → Pass 9. Next: B5 elections.

- **B5 elections ✅ (pass 9).** Read the officers' write paths and the
  nomination phase, which passes 7 to 9 left: candidates, nominations, write-in
  merges, clone, paper-batch attest and void, election update and delete, and
  saved templates, plus the election page's dialogs. **5 fixed, 4 flagged:**
  - ELEC2-42 (MED): merging a write-in that already had variants lost their
    votes from the results; a merge now re-points the source's own variants
    to the new target.
  - ELEC2-43: the service merged a write-in into another contest's candidate,
    where neither contest counted it; refused now, as the screen already did.
  - ELEC2-44 (MED): seven writers that decide on the election's status read it
    unlocked, so an edit could change an open ballot, a "draft" delete could
    skip the leadership alert, and a decline could land after Close
    Nominations froze the slate. Each now takes the election lock.
  - ELEC2-45: nine election dialogs closed on Escape while their request was
    in flight, inviting a second send.
  - ELEC2-46: a failed nominations load read "No nominations yet."

  Flagged: ELEC2-47 (MED, simultaneous attestations can leave a paper batch
  pending), ELEC2-48 (duplicate nominations, no unique key) and ELEC2-49 (Add
  Candidate ignores the frozen slate) and ELEC2-50 (MED, merge chains stored
  before the fix still lose votes; recounting a closed election needs an
  audited correction) (`KNOWN_LIMITATIONS.md`). Gate clean. See
  elections.md → Pass 10. Next: B6 meetings & minutes.

- **B3 inventory ✅ (pass 9).** Separate backend and frontend reviewers read
  the module again, the equipment-check screens left to B7. **23 fixed, 4
  flagged:**
  - INV2-38: a kit that failed part-way left its earlier lines issued; it is
    now issued whole or not at all.
  - INV2-39 and INV2-40: Return to service freed gear a member still held,
    and an open repair un-retired an item's status.
  - INV2-41 and INV2-42: a storage area could be filed inside itself; the edit
    route could hide a stocked area; a null answered 500.
  - INV2-43: a request could be fulfilled with a past return date.
  - INV2-44 to INV2-48: a received reorder could be deleted, pool items could
    be checked out whole, a plan's description could not be cleared, a vendor
    could be renamed blank, and a double pin answered 500.
  - INV2-49 to INV2-60: twelve screens showed a failed load as empty or done,
    or let a superseded answer land; the admin hub called every request
    overdue; Receive Stock dropped a line with no item; the return notice kept
    the last item's answers; Import's Remove file did not clear the input.

  Flagged: INV2-61, INV2-62, INV2-63 and INV2-64 (`KNOWN_LIMITATIONS.md`).
  INV2-62's lock was withdrawn after review found two deadlocks in it. Gate
  clean. See
  inventory.md → Pass 9. Next: B4 facilities.

- **B2 apparatus ✅ (pass 9).** Separate backend and frontend reviewers read
  the module again. **18 fixed, 3 flagged:**
  - AP2-31: seven update paths dropped explicit nulls; they use
    `apply_updates`.
  - AP2-32: the provider update skipped the email and website checks.
  - AP2-33: an EVOC level members hold could be deleted.
  - AP2-34: maintenance and component notes could name another apparatus's
    component.
  - AP2-35: the specialty filter matched substrings.
  - AP2-36: completion and reopening left stale stamps.
  - AP2-37 to AP2-47: failed loads read as empty on the driver exceptions,
    detail tabs, maintenance types and approvers; maintenance dates, touch
    targets, an unsaved request dialog, EVOC refreshes and the label page.
  - AP2-48: edit-only users could archive providers and components through
    PATCH. Decided by the owner (2026-12-10): both update schemas refuse
    `isActive`, and components gained a manage-gated restore route.

  Flagged: AP2-49 to AP2-51 (`KNOWN_LIMITATIONS.md`). Gate clean. See
  apparatus.md → Pass 9. Next: B3 inventory.

- **B1 medical-screening ✅ (pass 9).** This opened pass 9. Separate backend
  and frontend reviewers read the delta since pass 8 (members' own physicals and
  admin hours, appointment times and invites, the reminders, the formatted page,
  the applicants' link). **7 fixed:**
  - MS2-27: a move made without the email left the old confirmation, so a move
    back to that date sent nothing.
  - MS2-28: the day-of reminder went out at whatever hour the backend started;
    it is now checked hourly and sent 06:00–12:00 department time.
  - MS2-29: a failed page read hid "Your physicals".
  - MS2-30: the admin-hours picker read "Don't offer admin hours" while a
    category was saved.
  - MS2-31: a formatted field's hint and error were not tied to its editor.
  - MS2-32: a failed 30-day check showed no banner (pass 8's "not done").
  - MS2-33: claimed hours could be for any past day. Flagged, then decided by
    the owner (2026-12-09): they must fall on the completion date, department
    time.

  Gate clean. See medical-screening.md → Pass 9. Next: B2 apparatus.

- **B8 documents ✅ (pass 8).** Took up pass 7's open list and checked the
  physicals page's new folder. **8 fixed, 1 flagged:**
  - DOC2-26: two concurrent uploads with no folder could answer 500.
  - DOC2-27: folder-creation logs carried names and titles.
  - DOC2-29: downloads ignored the server's filename.
  - DOC2-30: a failed permissions load read "No permissions match".
  - DOC2-31: the upload dialog could be discarded mid-upload.
  - DOC2-32: `file_name` was typed as always present.
  - DOC2-33: truncated names had no title.
  - DOC2-34: the check sheet ticked headers and printed no expiry date.
  - Flagged: DOC2-28 (MED), existing installations never get the Medical
    Screening folder.

  Gate clean. See documents.md → Pass 8. Next: B9 membership pipeline.

- **B10 messaging & communications ✅ (pass 8).** Re-checked all 70 routes,
  the pushes and templates added since pass 7, and pass 7's open list.
  **10 fixed, 1 flagged:**
  - MSG2-33: one reviewer's database error stopped later reviewers' pushes.
  - MSG2-34: scheduled emails decided CC by the wrong rule.
  - MSG2-35: a refused recipient's address reached the log.
  - MSG2-36: an office could be given to a member who had left.
  - MSG2-27: Message History searched per keystroke, and the last answer won.
  - MSG2-28: failed loads read as empty on four screens.
  - MSG2-29 (LOW-MED): a save could land on the submission opened after it.
  - MSG2-30: Acknowledged showed no date until reload.
  - MSG2-31: overlapping officer saves could show an older directory.
  - MSG2-32: accessibility on the inbox and history.
  - Flagged: MSG2-37, scheduled screening emails accept typed CC and BCC.

  Gate clean. See messaging.md → Pass 8. Next: B11 notifications.

- **B9 membership pipeline ✅ (pass 8).** Read the new recruitment pause
  (`16bf7887f`) and re-checked pass 7's open list. **12 fixed, 3 flagged:**
  - MP2-34 (MED): two event links racing answered 500.
  - MP2-35: a release kept releasing after a re-pause.
  - MP2-36: an application could miss a just-committed pause.
  - MP2-37: a manual Convert left the final stage in progress.
  - MP2-38 (MED): a held application resumed through the generic update was
    never started.
  - MP2-39 (MED): a pause answer for the pipeline just left was shown under
    the next.
  - MP2-40: the table advanced an applicant on the convert stage.
  - MP2-41 (MED): the drawer showed a stale applicant and reopened when
    closed.
  - MP2-42 (MED): the activity log showed the previous applicant's entries.
  - MP2-43: documents and linked events could show the previous applicant's.
  - MP2-44: a settings toggle discarded unsaved edits.
  - MP2-45: a failed pipeline load read "No pipelines yet".
  - Flagged:
    - MP2-46 (MED): a release commits before it starts the application, and
      nothing retries a failed start.
    - MP2-47: closed mode and the form's application path disagree.
    - MP2-48: a stale pause screen's Save pauses again.

  Gate clean. See membership-pipeline.md → Pass 8. Next: B10 messaging &
  communications.

- **B14 grants & fundraising ✅ (pass 8).** The new public fundraising goals
  were verified to expose only published, completed-donation totals. Fixed
  GF2-31 (website choices audited), GF2-37 (a donation edit no longer undoes a
  Zeffy refund), GF2-38 (deadlines on the department's calendar) and GF2-39 to
  GF2-44 (dashboard, stale lists, failed-load states, pickers). Flagged GF2-32
  to GF2-35. Gate clean. Next: B15 admin-hours.

- **B11 notifications ✅ (pass 8).** Fixed NOTIF2-28 to NOTIF2-36: in-flight
  locks on scheduling sections, rule toggles and pins; screen-reader text for
  unread, delivery and pressed state; nullable API types; erasure subject
  truncation; the struggling-member alert names the requirement; bulk
  mark-all-read; anonymization deletes push subscriptions. Flagged NOTIF2-37
  (departed members' recert resets) and NOTIF2-38 (end-of-shift summary
  re-sends). Gate clean. Next: B12 integrations.

- **B12 integrations ✅ (pass 8).** Fixed INT2-29 (a calendar sync pass
  re-reads the row under a lock and writes back only what it owns, so a
  disconnect is no longer undone), INT2-14 (stranded pushes keep the card
  failing), INT2-30 (webhook delivery id), INT2-31 in part (Salesforce
  authorize refusals return to the screen) and INT2-32 to INT2-40 on the
  connections screens. Flagged INT2-13, INT2-41 and INT2-42. Gate clean. Next:
  B13 forms.

- **B13 forms ✅ (pass 8).** Fixed FORM2-40 (a submission is found only
  through its own form's URL), FORM2-41 (locked field positions), FORM2-42
  (date and time answers checked), FORM2-43 (comma and duplicate option values
  refused on write) and FORM2-44 to FORM2-53 on the builder, viewer, public
  page and embed, including a full CSV export and a builder that no longer
  reads a failed load as an empty form. No new flags. Gate clean. Next: B14
  grants & fundraising.

- **B15 admin-hours ✅ (pass 8).** Fixed AH2-30 to AH2-34 (offset date
  filters, retiring via PATCH, the force clock-out cap, blank rejections, zero
  credit) and AH2-37 to AH2-46 (failed loads read as empty, stale and
  page-1 reloads after a review, Pending Review's pickers and counts, the QR
  pages, re-reads, department dates, times re-sent on edit). No new flags.
  Gate clean. Next: B16 reports & analytics.

- **B21 orgs, roles & users ✅ (pass 8).** The Short Links grants were
  verified, and no permission check was changed. Fixed:
  - ORU2-37: a double-tapped consent.
  - ORU2-38: a stint save that reopened a drop.
  - ORU2-39: lost checklist acknowledgements.
  - ORU2-47 to ORU2-49: failed loads read as empty, including a label-printer
    default moved by mistake.
  - ORU2-50: credential fields named.
  - ORU2-51 and ORU2-52: member screens that showed another member.
  - ORU2-53: per-consent in-flight guard.

  No new flags. Gate clean. Next: B22 compliance & skills.

- **B19 scheduling ✅ (pass 8).** The on-leave self-signup was verified to
  apply to self-signup only. Fixed:
  - SCH2-45: a refused standing-claim seat no longer drops the other claims
    or answers 500.
  - SCH2-46: attendance edits no longer keep a stale duration.
  - SCH2-47: a double approval no longer runs a report's progress twice.
  - SCH2-55 to SCH2-64: false failures, stale responses, blank failed loads,
    labels and outreach wording.

  No new flags; TR2-33 confirmed. Gate clean. Next: B20 finance.

- **B27 frontend shared ✅ (pass 8).** The shared layer's delta since pass 7
  read against the backend, and pass 7's not-done item (already fixed by the
  security review's pass 19). Fixed:
  - FE8-C1: a tapped tooltip never dismissed itself.
  - FE8-C2: DateRangePicker's label, Escape and touch targets.
  - FE8-C3: long links in minutes ran out of their card.

  FE2-22 and FE2-23 are covered by B17 Events (EV2-51 and EV2-52).
  Nothing flagged. **The last Tier B item of pass 8.**

- **B16 reports & analytics ✅ (pass 8).** Verified the new amend
  re-verification is enforced server-side. Fixed RPT2-63 (cancelled events'
  check-ins), RPT2-64 (a scheduled report sent twice by an overlapping manual
  run) and RPT2-66 to RPT2-74 (builder number boxes, item removal, starters,
  stale lists and reports, Compare's period, error and double run). No new
  flags. Gate clean. Next: B17 events.

- **B22 compliance & skills ✅ (pass 8).** No in-scope backend change since
  pass 7; the four frontend commits were verified. Fixed:
  - CS8-1: Release no longer re-notifies a result the candidate could already
    read (CS6-6's open half), plus a two-connection race test for CS7-3.
  - CS8-2: "tests this month" uses the department's month.
  - CS8-3: a double-tapped viewer grant answers with one grant, not a 500.
  - CS8-4: two `type: ignore` comments removed.
  - CS8-F1 to CS8-F5: failed loads read as "none published", "not yours",
    "no reports", or with no Try again.

  Flagged: CS8-5 ("quarterly" auto reports are monthly reports). Gate clean.
  Next: B23 security, audit & IP.

- **B20 finance ✅ (pass 8).** The QuickBooks client, the journal export and
  the dues, advance and chart sections were read in full and found sound.

  Fixed:
  - FIN2-38 and FIN2-39: locked reads now refresh.
  - FIN2-40: a disconnect during a token refresh no longer stores the tokens
    again.
  - FIN2-48: the purchase request form no longer keeps a line from another
    year.
  - FIN2-49: a step deletion no longer reports a failure when only the
    renumbering failed.
  - FIN2-50 and FIN2-51: stale loads.
  - An xdist collection fix.

  Flagged FIN2-41. Gate clean. Next: B21 orgs, roles & users.

- **B24 core infra ✅ (pass 8).** The five core and utils commits since pass 7
  were read hunk by hunk, Short Links' shared parts included (grants, no open
  redirect, rate limit, bounded click columns), and pass 7's header sweep was
  repeated. Fixed: CI2-8, a preview PDF of a form with a new, empty section
  failed with a reportlab error. Flagged: CI2-9 (the Short Links bot heuristic
  counts CUBOT phones as bots). Gate clean. Next: B25 onboarding.

- **B17 events ✅ (pass 8).** The decline-and-excuse form, saved needs and
  members on leave were verified. Fixed:
  - EV2-42: a saved RSVP answered 500 after a failed excuse withdrawal.
  - EV2-43: the public request status page is now rate limited.
  - EV2-51 and EV2-52: the partial save.
  - EV2-53 and EV2-54: the detail and request pages kept the previous record.
  - EV2-55 and EV2-56: pickers named and on the department's timezone.
  - EV2-57: role rows keep focus.
  - EV2-58: Check In double tap.

  Flagged EV2-44, EV2-45 and EV2-59. Gate clean. Next: B18 training.

- **B23 security, audit & IP ✅ (pass 8).** Two in-scope commits since pass 7,
  neither changing behaviour. Fixed:
  - SEC8-1: a whole chain deleted under a checkpoint is reported as truncation.
  - SEC8-2: the audit log's API date filters are department days, end day
    included.
  - SEC8-3: an IP exception matches the same peer seen IPv4-mapped.
  - SEC8-F1, F4, F5, F8: stale answers on the IP admin lists, Audit Log,
    Security Alerts and Error Monitor.
  - SEC8-F2, F7, F9: lists capped at 50, 200 and 100 now say so.
  - SEC8-F3, F6, F10: Unblock guarded, Try again and `role="alert"`.

  Flagged: SEC8-4 (`DELETE /errors` has no step-up). Gate clean. Next: B24 core
  infra.

- **B26 public-portal ✅ (pass 8).** The delta since pass 7 (fundraising goals,
  physicals links, Short Links' redirect, the recruitment pause) read and sound.
  Fixed:
  - PP8-1: a malformed `?page=`/`?decade=` got the JSON 422 on the website.
  - PP8-2: iCal lines are folded at 75 octets.
  - PP8-3: the honeypot's fake reply differed from a person's.
  - PP8-F1: Copy said "Copied!" when the copy had failed.
  - PP8-F2: Escape closed the one-time key reveal without asking.

  Flagged: PP8-4, PP8-5, PP8-6, PP8-F3, PP8-F4 (all LOW). Gate clean. Next: B27
  frontend shared.

- **B25 onboarding ✅ (pass 8).** The rest of the route file and wizard, which
  pass 7 left unread, read end to end; Short Links is consistent with onboarding.
  Fixed:
  - ONB2-12: re-saving stations or apparatus after a session lapse created them
    twice.
  - ONB2-21: Retry after a failed Skip ran Continue.
  - ONB2-22: the owner's name and membership number stored untrimmed.
  - ONB2-23: Escape closed the reset dialog mid-reset.
  - ONB2-24: the error banner's buttons too small to tap.

  Flagged: ONB2-11 (a lapsed session drops most saved steps), ONB2-14, ONB2-15,
  ONB2-25. Gate clean. Next: B26 public portal.

- **B18 training ✅ (pass 8).** Fixed:
  - TR2-28 and TR2-29: certification and program notices sent twice by
    overlapping runs.
  - TR2-30: self-report edits are held to the department's limits.
  - TR2-31: the per-member report grades as the profile card does.
  - TR2-32: impossible period days are refused.
  - TR2-38 to TR2-50: the review queue's record editor, hours and overrides,
    stale responses, and failed loads read as empty.

  Flagged TR2-33 to TR2-35. Gate clean. Next: B19 scheduling.

- **B7 equipment-check ✅ (pass 8).** Only a photo fix had touched
  equipment-check since pass 7, so this pass took up its open list.
  **6 fixed, 0 flagged:**
  - EC2-45 (MED): a retry after a lost answer bypassed the replay guard.
  - EC2-42: the shift reminder named only basic apparatus, from an unscoped
    lookup.
  - EC2-43: one shift's error resent the other shifts' reminders.
  - EC2-44: the "last check" prefill ordered by start and took a partial
    standalone check.
  - EC2-46: the template list reloaded the page, and its switch was too small.
  - EC2-47: the move-tag dialog kept a choice across a new search.

  Gate clean. See equipment-check.md → Pass 8. Next: B8 documents.

- **B6 meetings & minutes ✅ (pass 8).** Reviewed three cross-cutting changes
  since pass 7 (waiver-read auditing, photo metadata, the revision gate) and
  took up pass 7's open list. **5 fixed, 0 flagged:**
  - MM8-5 (MED): two officer views showed a meeting waiver reason without
    auditing the read.
  - MM8-1: a new outline section changed key when renamed after a partial
    save.
  - MM8-2: another waiver request kept the previous one's note and error.
  - MM8-3: a failed "Show more" hid the whole waiver queue.
  - MM8-4: the adopt dialog said nothing when its meeting list failed.

  Gate clean. See meetings-minutes.md → Pass 8. Next: B7 equipment-check.

- **B5 elections ✅ (pass 8).** Only a B24 column-length change had touched
  elections since its last pass, so this pass took up the open list.
  **7 fixed, 2 flagged:**
  - ELEC2-33 (MED): the emailed-link vote checked ranks against the election's
    method, not the item's own.
  - ELEC2-34: the results email called a motion "Elected".
  - ELEC2-35 (MED): the proxy form's labels named no field.
  - ELEC2-36: a refused in-app vote left the stale ballot on screen.
  - ELEC2-37: results did not refresh after a member voted.
  - ELEC2-38: an untitled ballot item showed as its raw id.
  - ELEC2-39: the tie banner contradicted a failed quorum.
  - Flagged: ELEC2-40, a tied motion is carried under the default tie policy;
    ELEC2-41, the wording of a motion under a failed quorum.

  Gate clean. See elections.md → Pass 9. Next: B6 meetings & minutes.

- **B4 facilities ✅ (pass 8).** Only one fix had touched facilities since pass 7
  (a test-backed dialog fix), so this pass took up pass 7's open list.
  **5 fixed, 0 flagged:**
  - FAC2-29: two photos could both become primary under concurrent requests.
  - FAC2-30 (MED): every detail section, Files and utility readings included,
    read a failed load as an empty list with "(0)".
  - FAC2-31 (MED): a failed facility load said "Facility not found" for any
    error.
  - FAC2-32: a double tap on Mark completed sent two PATCHes.
  - FAC2-33: New Inspection was offered on edit, though create accepts
    `facilities.create`.

  Gate clean. See facilities.md → Pass 8. Next: B5 elections.

- **B3 inventory ✅ (pass 8).** Inventory's changes since pass 7 were all
  equipment-check screens that B7 had already reviewed, so this pass took up
  what pass 7 left open. **5 fixed, 0 flagged:**
  - INV2-33: the CSV dry run passed over-long or out-of-range values that the
    real import then refused with a database error.
  - INV2-34 to INV2-37: four lists showed a failed load as empty or all done:
    - the NFC enroll page;
    - the NFC tags card;
    - the shelf audit's recent audits;
    - the match modal, which also kept the previous open's choices.

  Gate clean. See inventory.md → Pass 8. Next: B4 facilities.

- **B2 apparatus ✅ (pass 8).** Apparatus had barely changed since pass 7, so this
  pass took up the four items pass 7 left not done. **5 fixed, 1 flagged:**
  - AP2-26 (MED): swapping a night's units answered 500. Beside it, a seat
    moved off a dropped unit was cascade-deleted along with its occupant.
  - AP2-27: an untouched edit-night dialog asked to discard changes.
  - AP2-28: removing a seat members had asked for gave no warning.
  - AP2-29: the crew boards' seat buttons were too small to tap.
  - AP2-30 flagged: claiming and releasing a seat are not audited, though
    assigning one is.

  Gate clean. See apparatus.md → Pass 8. Next: B3 inventory.

- **B1 medical-screening ✅ (pass 8).** This opened pass 8. The pass read the
  delta since pass 7 (`e91698e42`: the physicals information page and the
  "screening scheduled" email) with a separate reviewer, and fixed the two items
  pass 7 left not done. **6 fixed, 0 flagged:**
  - MS2-23 (MED): moving an appointment back to a date already confirmed sent
    nothing. A record now keeps only the date it was last confirmed for.
  - MS2-24: an error before the claim deleted an earlier confirmation.
  - MS2-25: the office email refused `'` and `&`.
  - MS2-26: one oversized stored FAQ entry failed the page for every member.
  - MS2-21: a tab's load error was cleared by any later fetch, and the tabs
    shared one loading flag.
  - MS2-22: a late 30-day expiring response replaced the 60-day list.

  Gate clean. See medical-screening.md → Pass 8. Next: B2 apparatus.

- **B1 medical-screening ✅ (pass 7).** Pass 7 opened (all 27 read ✅ for
  pass 6 on `main`). The delta since pass 6 was one page change, so the pass
  read the service in full, the endpoints, the reminder task and every screen.
  **6 fixes**, each test red first.
  - MS2-16: one date past the calendar stopped every compliance read.
  - MS2-17: the expiring list ignored the roster's position scope.
  - MS2-12: roster rows counted against the department's requirements.
  - MS2-13: a lapsed waiver read "No qualifying record".
  - MS2-14: delete accepted a second tap.
  - MS2-15: the expiring list read empty while loading.

  **3 flagged** to KNOWN_LIMITATIONS: MS2-18 (departed people on the expiring
  list), MS2-19 (Records capped at 100), MS2-20 (no bounds on frequency, grace
  or dates). See medical-screening.md → Pass 7. Next: B2 apparatus.

- **B27 frontend shared ✅ (pass 6).** Read the shared layer's delta since
  pass 5: services, cache, stores, hooks and utilities, and the shared `ux` and
  `layout` components. **8 fixes**, each test red first.
  - FE2-2: the layout switch erased the department logo.
  - FE2-3: FileDropzone ignored `accept` on a drop and kept several files in a
    single-file zone.
  - FE2-4: the same file could not be chosen twice.
  - FE2-5: the phone side drawer had no Escape, a dead "More", and hidden
    links in the tab order.
  - FE2-6: `/youth-firesetter/` (a child's case file) was cacheable.
  - FE2-7: an apparatus-event seat change left the event and dashboard stale.
  - FE2-8: an expired MFA challenge signed the member out.
  - FE2-9: training linkage data never settled under StrictMode.

  **4 flagged** to KNOWN_LIMITATIONS: FE2-10 (the Testing Home menu entry),
  FE2-11 (date-only values overdue a day early), FE2-12 (the chunk-reload
  guard), FE2-13 (a list past its last page). Gate clean. See
  frontend-shared.md → Pass 6. **The last Tier B item of pass 6**; pass 7
  opens once B23, B25, B26 and B27 have merged.

- **B26 public-portal ✅ (pass 6).** Read the delta since pass 5 (the new
  public website, guest, calendar and legal changes), the in-scope public
  routes in full, and the admin screens against their endpoints. **5 fixes**,
  each test red first.
  - PP2-3: a new API key's secret could be lost when the list failed to
    reload.
  - PP2-4: Access Logs filters lost focus on each keystroke, fetched twice,
    and could not pick "Not Flagged".
  - PP2-5: a failed config load read as "Portal Disabled" and could save the
    default limit.
  - PP2-6: the revoke dialog stayed live in flight.
  - PP2-7: an over-long Referer turned a valid portal request into a 500.

  **4 flagged** to KNOWN_LIMITATIONS: PP2-8 (a former member's shift feed),
  PP2-9 (public lockouts only without Redis), PP2-10 (the portal `logo` is a
  data URI), PP2-11 (public counts and listings). Gate clean. See
  public-portal.md → Pass 6. Next: B27 frontend shared.

- **B25 onboarding ✅ (pass 6).** Read the delta since pass 5, then the rest
  of the route file, the service methods it calls, and the wizard against its
  routes. **5 fixes**, each test red first.
  - Backend:
    - ONB2-4: a long or non-Latin department name could not pass step 1.
    - ONB2-5: an IT contact's blank phone was stored as `""`.
    - ONB2-6: completion and the positions step checked completion unlocked,
      so a retry re-seeded defaults or failed with a 500.
  - Frontend:
    - ONB2-7: a setup session restart signed the owner out by the end of
      setup.
    - ONB2-8: Skip left a counted IT contact in the summary.

  **2 flagged** to KNOWN_LIMITATIONS:
  - ONB2-9: setup read routes answer after completion.
  - ONB2-10: going back to File Storage can discard saved credentials.

  Gate clean. See onboarding.md → Pass 6. Next: B26 public-portal.

- **B24 core infra ✅ (pass 6).** Read the delta in `core/` and the shared
  `utils/` since pass 5, with the code each change touches. **3 fixes**, each
  test red first.
  - CI2-2: a migration that existing rows break (`1062 Duplicate entry`) was
    marked as applied and never retried; it now stops startup, with an
    UPGRADING note.
  - CI2-3: every `EncryptedEnum` shared one statement-cache key.
  - CI2-4: phone photos were stored on their side.

  **2 flagged** to KNOWN_LIMITATIONS:
  - CI2-5: one HEIC conversion per worker, not per container.
  - CI2-6: with Redis down, per-account sign-in keys can trip the limiter's
    scope-wide refusal.

  Also corrected the B21 entry's claim that it ended pass 6. Gate clean. See
  core-infra.md → Pass 6. Next: B25 onboarding.

- **B23 security, audit & IP ✅ (pass 6).** Read alert and audit
  serialization, download activity, exception requests, the status checks and
  audit-log paging, then the IP Security admin page, the weekly report card,
  the Error Monitor and the alert and audit screens. **8 fixes**, each test red
  first.
  - Backend:
    - SEC2-3: alert and download times had no UTC offset, and the download
      Member column was empty.
    - SEC2-4: a lapsed approval blocked a renewal until the daily sweep.
  - Frontend:
    - SEC2-5: a failed IP list load read as an empty queue.
    - SEC2-6: dialogs kept a cancelled record's text.
    - SEC2-7: IP lists stopped at 50.
    - SEC2-8: failed actions toasted twice.
    - SEC2-9: the weekly report card showed invented settings.
    - SEC2-10: Export offered without `audit.export`.

  **4 flagged** to KNOWN_LIMITATIONS:
  - SEC2-11: status reads re-verify the chain and repeat critical alerts.
  - SEC2-12: audit-log paging repeats a row.
  - SEC2-13: the Error Monitor route permission.
  - SEC2-14: the weekly report sends right after re-enabling.

  Gate clean; 2,190 backend and 4,580 frontend tests pass. See
  security-audit-ip.md → Pass 6. Next: B24 core infra.

- **B22 compliance & skills ✅ (pass 6).** Read grading, the test
  lifecycle, the records filter, threshold writes and the daily member notices,
  then My Results, the template builder and both scorecard views. **9 fixes**,
  each test red first.
  - Backend:
    - CS6-1 (HIGH): a step sharing a label was graded from its namesake's mark.
    - CS6-2: a completed test's marks could be rewritten.
    - CS6-5: the records date filter used UTC days.
    - CS6-6: Complete read the test unlocked.
    - CS6-7: an inverted threshold pair could be stored.
    - CS6-10: one failed notice re-sent earlier members' notices.
  - Frontend:
    - CS6-F1: My Results opened the examiner scorecard.
    - CS6-F5: a failed template load drew a blank form that Save would write.
    - CS6-F11: the scorecards matched results by label.

  **8 flagged** to KNOWN_LIMITATIONS:
  - CS6-3: a pass mark with no point pool passes every-step-failed.
  - CS6-4: allowed evaluators are not enforced.
  - CS6-8: a missed monthly report is never generated.
  - CS6-9: voiding one of two passes clears the requirement.
  - CS6-F3: opening a live test writes to it.
  - CS6-F4: leaving loses up to 30s of scoring.
  - CS6-F9: the annual report's colours are re-derived.
  - CS6-F14: page permissions disagree with the endpoints.

  Gate clean; 1,398 backend and 4,372 frontend tests pass. See
  compliance-skills.md → Pass 6. Next: B23 security, audit & IP.

- **B21 orgs, roles & users ✅ (pass 6).** Read the member lifecycle,
  leaves, the tier ladder, the last-administrator guards, settings writes and
  member numbers, then the roster, profile, account and role screens. **14
  fixes**, each test red first except where noted.
  - Backend:
    - ORU2-11: clearing the sole admin's rank removed the last
      administrator.
    - ORU2-12: general settings rewrote the tier ladder past its guards.
    - ORU2-13: settings saves could revert a concurrent change.
    - ORU2-14: a leave extended by edit left the member rostered.
    - ORU2-15: probationary refused for the sole admin.
    - ORU2-16: a blank member number 500.
    - ORU2-17: unlocked archiving (no race test).
    - ORU2-18: escalation attempts never audited.
  - Frontend:
    - ORU2-19: address and photo errors never shown.
    - ORU2-20: a refused row action blanked Members Admin.
    - ORU2-21: profile ignored the department's module switches.
    - ORU2-22: delete dialog reset mid-delete.
    - ORU2-23: account fields stored as empty strings.
    - ORU2-24: role delete double tap.

  **6 flagged** to KNOWN_LIMITATIONS:
  - ORU2-5: undo-drop and reactivate skip the account ceiling (reproduced);
    the recommended fix awaits sign-off.
  - ORU2-6: two definitions of "on leave".
  - ORU2-7: overlapping leaves.
  - ORU2-8: undo-drop launders a suspension.
  - ORU2-9: position counts include deleted members.
  - ORU2-10: two member totals.

  Five items are recorded as open. Gate clean; 9,614 backend and 240
  frontend member tests pass. See orgs-roles-users.md → Pass 6. Next: B22
  compliance & skills (B22–B27 remain for pass 6; corrected 2026-11-30, this
  entry first said B21 ended the pass).

- **B20 finance ✅ (pass 6).** Earlier passes covered scoping and update
  payloads. This one asked whether the money is right: budget totals through
  every request type, dues generation, payments, waivers and overdue rules,
  fiscal years, concurrency, and the finance screens. **14 fixes**, each test
  red first except where noted.
  - Backend:
    - FIN2-11: concurrent dues generation billed twice.
    - FIN2-12: waivers took outstanding totals negative.
    - FIN2-13: backwards fiscal years.
    - FIN2-14: unlocked waiver reversal (no race test).
    - FIN2-15: duplicate payment audited; reference logged.
    - FIN2-16: unlocked expense line add (no race test).
  - Frontend:
    - FIN2-17: a refused submit said "submitted for approval".
    - FIN2-18: a detail page showed the previous record under a new id.
    - FIN2-19: the store survived sign-out.
    - FIN2-20: lists silently capped at 100.
    - FIN2-21: list and dues-total races.
    - FIN2-22: double taps on five actions.
    - FIN2-23: empty states beside load errors.
    - FIN2-24: dashboard links to Access Denied.

  **7 flagged** to KNOWN_LIMITATIONS:
  - FIN2-3: cross-year and locked-year budget lines (reproduced).
  - FIN2-4: unique key on dues.
  - FIN2-5: waiving paid dues and the collection rate.
  - FIN2-6: dues overdue on the due day itself (reproduced).
  - FIN2-7: Mark Paid uncapped over the estimate: $50 approved, $49,999 paid.
  - FIN2-8: overlapping fiscal years.
  - FIN2-9: department dues totals for viewers.

  Seven items are recorded as open. Gate clean; 2,341 backend and 903
  frontend finance tests pass. See finance.md → Pass 6. Next: B21 orgs, roles &
  users.

- **B19 scheduling ✅ (pass 6).** Read how a seat moves (swaps, pick-ups,
  declines, time off, finalize), check-in and check-out, pattern generation and
  swap expiry, then the board, Create Shift, templates, requests and report
  screens. **15 fixes**, each test red first except where noted.
  - Backend:
    - SCH2-14: a member who had declined a shift could not take a seat on it
      by swap (500).
    - SCH2-15: check-out was unlocked.
    - SCH2-16: time off cancelled seats on finalized shifts.
    - SCH2-17: declines on finalized or cancelled shifts were accepted.
    - SCH2-18: negative pattern days.
    - SCH2-19: swap expiry overwrote a concurrent pick-up (no race test).
  - Frontend:
    - SCH2-20: Create Shift's end time ignored custom times (a 32-hour shift)
      and moved 24 UTC hours across DST.
    - SCH2-21: stale template list in Create Shift.
    - SCH2-22: the board drew stale responses.
    - SCH2-23: the call-type pickers kept the old list.
    - SCH2-24: shift reports hid load failures; Acknowledge double tap.
    - SCH2-25: templates load failure read as empty.
    - SCH2-26: Open Shifts stale date answers.
    - SCH2-27: the board's Today used the device's clock.
    - SCH2-28: Decline and Cancel double taps.

  **9 flagged** to KNOWN_LIMITATIONS: SCH2-5 (uncapped check-out, 120 hours
  reproduced), SCH2-6 (time off on past unfinalized shifts), SCH2-7 (concurrent
  double booking), SCH2-8 (template fallback on failure), SCH2-9 (supervisor
  time-off count), SCH2-10 (coverage counts outreach), SCH2-11 (unweighted
  average response), SCH2-12 (reports permission), SCH2-13 (moved seat keeps
  `confirmed_at`). Three LOW items are recorded as open. Gate clean; 3,064
  backend and 1,670 frontend scheduling tests pass. See scheduling.md → Pass 6.
  Next: B20 finance.

- **B18 training ✅ (pass 6).** Read the compliance grader, member stats,
  waivers and self-reported training, and the training screens. **8 fixes**,
  each test red first:
  - Backend: TR2-10 (HIGH) an impossible period day (June 31, or a leap-year
    winter window) took every grade in the department down; TR2-11 a
    certificate read expired on its expiry day on the stats card.
  - Frontend: TR2-12 (HIGH) re-editing a draft with a file put the edit back;
    TR2-13 (MED) leaving an edit kept the old values, so the next Submit
    duplicated; TR2-14 (MED) a refused visibility save said nothing; TR2-15
    (MED) duplicating an attendance requirement always failed; TR2-16 (MED) a
    failed requirements load looked empty; TR2-17 voided certificates counted as
    expired.

  **5 flagged** to KNOWN_LIMITATIONS: TR2-5 (MED) a month fully on leave still
  owes a share; TR2-6 (MED) tier exemption read by one report; TR2-7 (MED)
  auto-approved self-reports credit requirements; TR2-8 (MED) officers record
  their own training; TR2-9 certifications versus Upcoming. Several LOW items
  are recorded as open. Gate clean. See training.md → Pass 6. Next: B19
  scheduling.

- **B17 events ✅ (pass 6).** Read creation and recurrence, the waitlist,
  check-in and finalization, the reminder tasks and the event screens. **14
  fixes**, each test red first:
  - Backend: EV2-15 (MED) "Send reminders" sent nothing; EV2-16 (MED) rolling
    monthly series on the 29th–31st drifted; EV2-17 "5th weekday" series cut
    short; EV2-18 recurring series could end before starting; EV2-19 rolling
    Feb 29 and daily edges; EV2-20 skipped dates counted against the cap;
    EV2-21 removing a party promoted one; EV2-22 reminders to departed members
    and one per interval.
  - Frontend: EV2-23 (MED) series navigation searched only 200 old events;
    EV2-24 (MED) quick Going wiped guests; EV2-25 the kiosk kept a dead code;
    EV2-26 one failed poll replaced the dashboard; EV2-27 a cleared guest box;
    EV2-28 calendar and CSV location.

  **8 flagged** to KNOWN_LIMITATIONS, led by EV2-7 (MED, open defect):
  re-finalizing leaves admin hours nobody earns. Also EV2-8 capacity changes and
  the waitlist, EV2-9 late self check-out, EV2-10 (MED) self check-in needs no
  presence, EV2-11 bulk add, EV2-12 (MED) the Past view, EV2-13 Record Times,
  EV2-14 cancelled-event actions. Several LOW items are recorded as open. Gate
  clean. See events.md → Pass 6. Next: B18 training.

- **B15 admin-hours ✅ (pass 6).** Read clock-in and clock-out, the stale-session
  sweep, event crediting, approval, the summaries, the export and the whole
  frontend module. **12 fixes**, each test red first except row locks, an export
  cell and a log line:
  - Backend: AH2-6 (MED) clocking out past the session limit kept and often
    approved the whole session; AH2-7 (MED) the overlap check ignored open
    sessions; AH2-8 (MED) a re-crediting to an unmapped event type kept the old
    credit; AH2-9 (MED) one oversized limit stopped the sweep for everyone;
    AH2-10 locks on clock-out, force clock-out and the sweep; AH2-11 review
    decisions are audited; AH2-12 a 0-minute export cell and a log typo.
  - Frontend: AH2-13 (MED) "Requirement met" beside "At risk"; AH2-14 every
    period end a day late; AH2-15 (MED) officers could not correct an entry in a
    retired category; AH2-16 a refused clock-out left the card up; AH2-17 the
    timer stopped while the phone slept.

  **4 flagged** to KNOWN_LIMITATIONS: AH2-2 (MED) members can rewrite
  system-closed entries; AH2-3 (MED) no-limit categories approve any length;
  AH2-4 self-approval controls; AH2-5 no reactivation. Several LOW items are
  recorded as open. Gate clean. See admin-hours.md → Pass 6. Next: B16 reports
  & analytics.

- **B16 reports & analytics ✅ (pass 6).** Read the report builders, the export
  and schedule services, the reports screens and the analytics dashboard. **13
  fixes**, each test red first:
  - Backend: RPT2-37 (MED) Annual Training listed deleted members; RPT2-38
    (MED) failed and cancelled training hours were counted; RPT2-39 (MED) draft
    and flagged shift reports were counted; RPT2-40 (MED) the Inventory report
    subtracted issued units twice and listed retired items; RPT2-41 the roster's
    join date; RPT2-42 malformed filters answered 500.
  - Frontend: RPT2-43 (MED) the analytics dashboard showed zeros on a failure;
    RPT2-44 (MED) a failed export saved a stand-in file; RPT2-45 (MED) Compare
    on a saved report used the wrong period; RPT2-46 date presets used the
    browser's calendar; RPT2-47 (MED) Saved Reports hid a failed load; RPT2-48
    (MED) the template builder had no unsaved-changes guard; RPT2-49 "Days Left"
    colour.

  **7 flagged** to KNOWN_LIMITATIONS: RPT2-30 (MED) Event Attendance versus the
  W21-6 dashboard definition; RPT2-31 (MED) inventory low stock and value;
  RPT2-32 calls on unapproved reports; RPT2-33 forged check-in metrics; RPT2-34
  a certificate's expiry day; RPT2-35 the QR analytics tab; RPT2-36 Compare on
  saved reports. Several LOW items are recorded as open. Gate clean. See
  reports-analytics.md → Pass 6. Next: B17 events.

- **B8 documents ✅ (pass 6).** Read the folder tree's lifecycle (deletes,
  moves, files, republished minutes, the admin-only digest, printed station
  documents) and the Documents screen beyond its upload path. **5 fixes**, each
  test red first.
  - DOC2-8 (MED): a keystroke could leave the list loading forever.
  - DOC2-9 (MED-LOW): a refused delete showed behind the dialog.
  - DOC2-10 (MED): an emptied folder page left "No folders yet" with no way
    back.
  - DOC2-11 (MED): a folder moved in mid-delete left its documents folder-less
    and open to every member. Reproduced with two real sessions; the walk is
    now a locking read.
  - DOC2-12 (LOW-MED): the digest stamp undid settings saved meanwhile.
    Reproduced with two real sessions.

  **4 flagged** to KNOWN_LIMITATIONS: DOC2-13 (folder-less documents are open
  to all), DOC2-14 (deleted minutes leave their published copy), DOC2-15 (the
  upload folder picker), DOC2-16 (owner-only folders nobody can reopen). Open:
  a double-publish race, the roster count, untracked file deletes, the same
  stale-settings write in three other digests, and six frontend LOWs. Gate
  clean. See documents.md → Pass 6. Next: B9 membership pipeline.

- **B10 messaging & communications ✅ (pass 6).** Read the business logic of
  44 commits no pass had (audience and recipient rows, scheduled publishing,
  delivery and retries, acknowledgments) and the message screens. **5 fixes**,
  each test red first.
  - MSG2-7: an expired message could not be edited.
  - MSG2-8: scheduling was offered on a published message.
  - MSG2-9: the Dashboard's clear took a message down for everyone on one tap,
    and was offered to members the endpoint refuses.
  - MSG2-10: every edit re-resolved a published audience.
  - MSG2-11: a failed scheduled publish went live for nobody and was never
    retried.

  **5 flagged** to KNOWN_LIMITATIONS: MSG2-12 (HIGH-MED defect, open: stuck
  retries drain the email limit), MSG2-13 (statuses the picker cannot reach),
  MSG2-14 (frozen or live audiences), MSG2-15 (the author counted), MSG2-16
  (acknowledgments after an edit). See messaging.md → Pass 6. Next: B11
  notifications.

- **B9 membership pipeline ✅ (pass 6).** Read the lifecycle pass 5 left
  unread (gates, auto-advance, conversion, the inactivity sweep, the status
  link, interviews and election packages) and the prospective-members screens.
  **8 fixes**, each test red first.
  - MP2-9: a document from an earlier stage ticked this stage's requirement.
  - MP2-10: bulk actions could reach applicants no longer shown.
  - MP2-11: one applicant's election package could appear, and be saved, for
    another.
  - MP2-12: the interview page could show and post for the previous applicant.
  - MP2-13: rejected, withdrawn, on-hold or inactive applicants could be
    converted.
  - MP2-15: an applicant reactivated and idle again was never re-marked.
  - MP2-16: checklist ticks were counted, not matched.
  - MP2-17: a stage email's status link could be expired.

  **7 flagged** to KNOWN_LIMITATIONS: MP2-14 (the login email goes out
  before the conversion commits; deferring it conflicts with the
  never-carry-the-password rule), MP2-18 (HIGH: Reference Check cannot be
  completed), MP2-19 (a failed vote undone by a new package), MP2-20 (interview
  panel rule), MP2-21 (screening panel shows nothing), MP2-22 (which moves send
  stage emails), MP2-23 (closed or regressed state left behind). See
  membership-pipeline.md → Pass 6. Next: B10 messaging & communications.

- **Follow-up (2026-12-14, PR #5243) — MAIL-21's ordering superseded.**
  `delete_attachment` now deletes the row and queues its file on
  `pending_file_deletions` in one commit, and removes the file after the
  commit. A failed removal answers 204 and the hourly sweep finishes it. See
  email-templates.md → MAIL-21's addendum.
