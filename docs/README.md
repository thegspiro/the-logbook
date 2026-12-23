<p align="center">
  <img src="../static/logo.png" alt="The Logbook" width="150" />
</p>

# The Logbook - Documentation

Welcome to The Logbook documentation! This directory contains comprehensive guides, references, and troubleshooting resources.

The training guides, the wiki's setup and administration pages and the reference docs are also published, with search, at **[thelogbook.us](https://thelogbook.us/)** _(2026-11-23)_. The site is built from this directory and `wiki/` unedited, by [`docs-site/`](../docs-site/README.md), so an edit here reaches it on the next merge to `main`. Review rotations, audits, agent rules and video scripts are kept off it.

Every finished video, by file name, and the guide and wiki sections it is placed under, is listed in **[VIDEOS.md](./VIDEOS.md)** _(2026-12-18)_.

---

## 📚 Documentation Index

### 🔄 Recent-change handoff

**[Change audit — 2026-09-24 through 2026-10-04](./CHANGE_AUDIT_2026-09.md#change-audit-september-24--october-4-2026)**
is the current release handoff. 250 pull requests and 62 migrations (head
`d058b5e7c1f4`), most of them fixes from the new browser-driven
[workflow review](./workflow-review/README.md), plus a plain-language pass over
every module's wording. Every email template was reset to one design;
probationary members can sign in; inventory NFC tags, room door tags, outside
shifts, "I was there" requests and a finance Approvals screen are new. It
carries the Alembic route, the permission movements, and the screenshot
(84 replace, 38 new) and YouTube disposition. A narrower
[October 3 – 4 audit](./CHANGE_AUDIT_2026-10.md#change-audit-october-3--4-2026), written in
parallel, covers the window's last day in more detail.

**[Change audit — 2026-09-15 through 2026-09-23](./CHANGE_AUDIT_2026-09.md#change-audit-september-15--23-2026)**
was the previous handoff. 40 pull requests and four migrations (head
`5a70c5dcd138`): **suggestion boxes** with structural anonymity, meeting stages
that advance on **finalized** attendance and bind a coordinator's own Advance,
inventory **label tracking** with print-by-filter, server-side conditional
form visibility, and the department's logo as the installed app's icon. It
carries the Alembic route, the permission grant, and the screenshot / YouTube
disposition. Operator documentation is in the module guides; where each topic
went is indexed in
[`training/20-september-2026-release-changes.md`](./training/20-september-2026-release-changes.md).

Earlier windows since the entry below:
[September 12–15](./CHANGE_AUDIT_2026-09.md#change-audit-september-12--15-2026),
[September 6–12](./CHANGE_AUDIT_2026-09.md#change-audit-september-6--12-2026),
[August 31 – September 6](./CHANGE_AUDIT_2026-08.md#change-audit-august-31--september-6-2026) and
[August 24–31](./CHANGE_AUDIT_2026-08.md#change-audit-august-2431-2026).

**[Change audit — 2026-08-23 through 2026-08-24](./CHANGE_AUDIT_2026-08.md#change-audit-august-2324-2026)**
was the release handoff for its window. 46 pull requests and twelve migrations in
nineteen hours: a scheduling board that claims a seat in one tap plus standing
(recurring) shifts, NFC ID cards and an unattended check-in station, network
label printers the server prints to directly, one shared frame across four
administration pages, sealed containers in equipment checks, three screens
rebuilt (member storefront, Submit External Training, My Admin Hours), a
nine-screen settings consolidation, and **five authorization gaps closed — four
of them reachable by an ordinary member**. It carries the Alembic route (head
`e7a41b6d09c2`, one non-reversible revision), the new data model, the
authorization analysis, the known limitations opened, and the screenshot /
YouTube disposition.

**[Change audit — 2026-08-19 through 2026-08-23](./CHANGE_AUDIT_2026-08.md#change-audit-august-1923-2026)**
covers the window immediately before it: 147 pull requests, the Governance →
Legal Documents module, the dashboard widget layer, the equipment-check rewrite
that made shift submissions atomic and idempotent, a breaking pagination change
on two scheduling endpoints, and the app-wide mobile overlay repair.

**[Three-day change and connection audit — 2026-08-17 through 2026-08-19](./CHANGE_AUDIT_2026-08.md#change-audit-august-1719-2026)**
was the release handoff before that. It covers PII-free call volume tracking and the
resumable shift close-out wizard, the cross-module NFC tag surface, the
configuration preflight tool, the rewritten privacy notice, and the red-team
security batch.

**[August 15–16 audit](./CHANGE_AUDIT_2026-08.md#change-audit-august-1516-2026)** covers the window
before that one.

**[Six-day change and connection audit — 2026-08-10 through 2026-08-16](./CHANGE_AUDIT_2026-08.md#six-day-change-and-connection-audit--2026-08-10-through-2026-08-16)**
was the previous release handoff. It carries what the three-day frame could not
show: every route added across the window with its real permission gate, the
full 28-revision Alembic route from `20260809_0002` to the then-head
`20260814_0004` with its
required preflight, the supply-loop and restock data paths, a client-side
storage map, and the 2026-08-15 → 08-16 onboarding and canvas changes.

**[Three-day change and connection audit — 2026-08-12 through 2026-08-14](./CHANGE_AUDIT_2026-08.md#three-day-change-and-connection-audit--2026-08-12-through-2026-08-14)**
remains authoritative for the middle of that window: the per-area inventory of
changed pages, API connection points, models/data points, data-sharing
boundaries, edge cases, training screenshot work, and YouTube script work. Its
companion [net changed-file manifest](./change-audit/2026-08-12-through-14-files.txt)
provides the auditable 879-file scope.

### 🚨 Troubleshooting & Errors

**Start here if you're experiencing issues:**

0. **[ERROR_CODES.md](./ERROR_CODES.md)** — **member quoted an error code?**
   - Every error shown in the app carries a support code like `LB-AUTH-002`
   - Look the code up here (or in-app: Admin → Error Monitoring → Error Code Reference) for what it means and how to resolve it

1. **[TROUBLESHOOTING.md](./TROUBLESHOOTING.md)** ⭐ **START HERE**
   - Comprehensive troubleshooting guide for common issues
   - Step-by-step solutions for onboarding, SMTP, network, database, and member management issues
   - Diagnostic commands and verification scripts
   - **Updated**: 2026-02-28 with scheduling module refactor, brute-force protection, IDOR/open-redirect fixes, security alert persistence, audit log export/archival, mobile responsiveness, cache-refresh detection, navigation module enablement, design accessibility audit, 132 test failures fixed, member ID card improvements, plus all previous updates

2. **[ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md)**
   - Complete catalog of all 94+ error messages in the application
   - Quality ratings and improvement status for each error
   - Troubleshooting steps for every error
   - Implementation roadmap

3. **[ERROR_MESSAGES_LOGO_UPLOAD.md](./ERROR_MESSAGES_LOGO_UPLOAD.md)**
   - Detailed guide for logo upload errors
   - Security validation explanations
   - File size, type, and dimension requirements
   - Testing procedures

---

### 🔒 Security Documentation

**[security/DYNAMIC_SECURITY_TESTING_GUIDE.md](./security/DYNAMIC_SECURITY_TESTING_GUIDE.md)** —
pre-DAST trust-boundary map and staging test plan covering authentication,
tenant isolation, public bearer tokens, uploads/downloads, SSRF, webhooks,
background jobs, and destructive business workflows.

**[COMPLIANCE.md](./COMPLIANCE.md)** — **start here for compliance questions.**
The framework overview (HIPAA, ISO/IEC 27001, 27701, 22301, 29147, WCAG,
NFPA), a technical-control inventory that acts as an audit evidence index
(control → where it lives in code → which clause it satisfies), an honest
known-gaps table, and what deploying departments must do themselves.

**[ISO_STANDARDS_ASSESSMENT.md](./ISO_STANDARDS_ASSESSMENT.md)** — the
standard-by-standard gap analysis and prioritized roadmap behind that hub.
Also explains the two meanings of "ISO" in this codebase (the fire-service
Insurance Services Office grading vs. ISO/IEC standards).

**[KEY_ROTATION.md](./KEY_ROTATION.md)** — rotating `ENCRYPTION_KEY` with no
downtime or data loss, via the legacy-key ring and drain script.

**[POST_QUANTUM_TLS.md](./POST_QUANTUM_TLS.md)** — hybrid post-quantum key
exchange on the browser connection, by deployment: Cloudflare Tunnel, the
bundled nginx, a host or third-party proxy, AWS; and keeping the pinned nginx
image current.

**[AES256_GCM_BACKFILL_RUNBOOK.md](./AES256_GCM_BACKFILL_RUNBOOK.md)** —
operator runbook for re-encrypting legacy Fernet fields to AES-256-GCM with
`backend/scripts/reencrypt_to_aesgcm.py`; zero downtime, both formats readable
throughout.

**[BACKUP.md](./BACKUP.md)** — what backups cover, why keys must be stored
separately, restore drills, RTO/RPO, and the disaster-recovery runbook.

**[policies/](./policies/)** — ISO 27001 policy set and Statement of
Applicability skeletons, pre-filled with what the platform enforces and
marked `[DEPARTMENT: ...]` wherever a department decision is required.

5. **[SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md)**
   - Comprehensive image upload security measures
   - Attack vectors addressed (XSS, file spoofing, DoS, privacy leaks)
   - Validation layers (frontend, magic bytes, metadata stripping)
   - Security workflow and compliance information

6. **[ENUM_CONVENTIONS.md](./ENUM_CONVENTIONS.md)**
   - Enum naming and case conventions (always lowercase)
   - Step-by-step guide for adding new enums
   - Migration patterns for fixing enum values
   - Automated validation and testing procedures
   - Prevents critical enum case mismatch bugs

7. **[module-audit/elections.md](./module-audit/elections.md)**
   - Comprehensive election/voting system security review (rating: 9.0/10)
   - Double-voting vulnerability analysis and database constraint fixes
   - Anonymous voting implementation review (HMAC-SHA256)
   - Election results timing enforcement

---

### 📋 Module Documentation

8. **[FORMS_MODULE.md](./FORMS_MODULE.md)**
   - Complete Forms module documentation
   - Public-facing forms with QR code generation
   - Cross-module integrations (Membership, Inventory)
   - Security: input sanitization, rate limiting, honeypot bot detection
   - API endpoint reference (20+ endpoints)
   - Database models, migrations, and permissions

9. **[PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md)**
   - Prospective Members Pipeline module documentation
   - Configurable pipeline stages (form submission, document upload, election/vote, manual approval)
   - Inactivity timeout system with per-stage overrides
   - Applicant lifecycle (active, on_hold, withdrawn, converted, rejected, inactive)
   - Conversion flow, reactivation, and auto-purge for data privacy
   - Kanban board and table view modes
   - Zustand store architecture and frontend components

10. **[MEETING_MINUTES_MODULE.md](./MEETING_MINUTES_MODULE.md)**
    - Meeting Minutes and Documents module documentation
    - 8 meeting types with tailored default section templates
    - Template system with configurable sections, header/footer
    - Dynamic sections: reorder, add, remove with draft/review/approved lifecycle
    - Publish approved minutes to Documents module as styled HTML
    - 7 system document folders with custom folder support
    - API endpoint reference and security considerations

11. **[COMMUNICATIONS_MODULE.md](./COMMUNICATIONS_MODULE.md)**
    - Department Messages: targeting, priority, acknowledgment tracking
    - In-app / email / SMS escalation by priority
    - Scheduled send, soft delete, editing, per-org escalation rate limits
    - Data model, API endpoint reference, permissions, and migrations

12. **[STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md)**
    - Optional department store: catalog, options, personalization, photos
    - Ordering windows, per-member limits, stock locking, vendor tallies
    - Payment tracking for Venmo / PayPal / Cash App / Zelle / cash / check
    - Per-department rules for what an unpaid order may do
    - The nine notices, their switches, previews and test sends
    - Editing the store's emails in Communications → Email Templates
    - Why the platform never takes a payment, and what that means for scope
    - Data model, permissions, exports, and design decisions

13. **[STOREFRONT_PAYPAL.md](./STOREFRONT_PAYPAL.md)**
    - Connecting a department's own PayPal Business account
    - Webhook setup, signature verification, and the auto-apply matching rules
    - The review queue for payments that cannot be matched confidently

14. **[PUBLIC_API_DOCUMENTATION.md](./PUBLIC_API_DOCUMENTATION.md)**
    - Public API v1.1.0 with public form endpoints
    - Form retrieval and submission without authentication
    - Rate limiting, security notes, integration examples

15. **[SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md)** (Updated 2026-02-28)
    - Skills Testing feature requirements specification
    - NREMT-style psychomotor evaluation system
    - Skill sheet templates, sections, steps, critical criteria, statement criteria
    - Test session workflow, timer, scoring, pass/fail, practice mode
    - Test visibility controls, post-completion review, test deletion
    - Point-based scoring with configurable criterion weights
    - Data model, integration points, API endpoints, implementation phases

16. **[SKILLS_TESTING_OFFLINE_PLAN.md](./SKILLS_TESTING_OFFLINE_PLAN.md)** (2026-08-07)
    - Scoping document — conducting a skills evaluation with no connectivity
    - Why the read path (`NetworkOnly` on `/api`) blocks before the write path does
    - Why the generic offline queue cannot carry repeated PUTs plus an ordered complete
    - Server-created vs. client-minted test ids, and what each option costs
    - Two open decisions: shared-device retention, and how far offline support must reach

17. **[TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md)** (Updated 2026-08-05)
    - Complete Training module documentation
    - Multi-class courses: syllabus, cohorts, schedule generation, edge cases
    - Pipeline programs, requirements, phases, enrollments, progress tracking
    - Self-reported training with configurable approval workflow
    - Shift completion reports with auto-pipeline progress updates
    - Member Training page with configurable visibility (14 toggle settings)
    - Training reports: training progress, annual training, date range picker
    - External training integration (Vector Solutions, Target Solutions, Lexipol)
    - Registry support (NFPA, NREMT, Pro Board)
    - API reference and database schema for all training tables

18. **[DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md)** (New 2026-02-14)
    - Configurable drop/separation notification messages
    - Organization-level settings: CC roles, static CC emails, personal email toggle
    - Default MEMBER_DROPPED email template with 10 template variables
    - CC/BCC support in EmailService for all outbound emails
    - Personal email field on user profiles for post-separation contact
    - Template editing via Settings > Email Templates
    - API reference for organization settings and email template endpoints

19. **Documents Module**
    - Document storage with folder hierarchy (create, browse, upload, delete)
    - File metadata tracking (size, MIME type, upload date)
    - Document status workflow (draft, active, archived)
    - API endpoints: 8 endpoints for folder CRUD, document CRUD, summary
    - Permissions: `documents.view`, `documents.manage`

20. **Meetings & Minutes Module**
    - Meeting creation with type classification (regular, special, emergency, committee, board)
    - Attendee tracking and action item management
    - Meeting approval workflow (draft, approved, archived)
    - API endpoints: 12 endpoints for meeting CRUD, attendees, action items, summary
    - Permissions: `meetings.view`, `meetings.manage`

21. **Scheduling Module** (Enhanced 2026-02-27)
    - Shift creation, templates, and recurring patterns (daily/weekly/platoon/custom)
    - Auto-generation of shifts from patterns with pre-assigned members and correct JS weekday mapping
    - Duty roster: assign members to shifts with position and confirm/decline workflow
    - Shift conflict detection: prevents duplicate assignments and overlapping time conflicts
    - Shift officer assignment from member dropdown in create/edit modals
    - Understaffing badges: amber warning on calendar cards when below minimum staffing
    - Template colors: shifts inherit color from templates for visual calendar organization
    - Shift swap requests with officer approval workflow
    - Time-off requests with approval, date range validation, and member availability checking
    - Shift call recording with incident details and responding members
    - Week and month calendar views with real shift data and enriched responses
    - Attendance tracking per shift with check-in/check-out
    - Reports: member hours, shift coverage, call volume analysis
    - Personal views: my-shifts, my-assignments with embedded shift data
    - API endpoints: 49 endpoints for shifts, templates, patterns, assignments, swaps, time-off, calls, reports
    - Permissions: `scheduling.view`, `scheduling.manage`, `scheduling.assign`, `scheduling.swap`, `scheduling.report`
    - Roles: Scheduling Officer with full scheduling access

22. **Admin Hours Module** (New 2026-02-27)
    - Administrative hours tracking for committee meetings, building maintenance, fundraising, etc.
    - QR code clock-in/clock-out for hands-free time tracking at work locations
    - Manual hours entry with notes for retroactive logging
    - Configurable categories with auto-approve thresholds
    - Approval workflow for entries exceeding threshold
    - Personal hours log and active session indicators
    - Admin dashboard with summary stats, pending reviews, and all entries
    - Printable QR codes per category for posting at locations
    - API endpoints: 12 endpoints under `/api/v1/admin-hours/`
    - Permissions: `admin_hours.view`, `admin_hours.log`, `admin_hours.manage`

23. **Facilities Module** (New 2026-02-14)
    - Building and property management with types, statuses, addresses, GPS, and photos
    - Maintenance scheduling with 20 default maintenance types and recommended frequencies
    - Facility inspections with pass/fail tracking and follow-up
    - Utility tracking: accounts and meter readings for electric, gas, water, sewer, internet, phone, trash
    - Key & access management: keys, fobs, cards, codes with member assignment
    - Room/space inventory with type, capacity, and equipment tracking
    - Emergency contacts & shutoff locations by category
    - Capital improvement projects with budget, timeline, and contractor tracking
    - Insurance policies: building, liability, flood, earthquake, equipment with coverage and renewal tracking
    - Occupant/unit assignments for multi-use facilities
    - ADA/compliance checklists with individual items and due dates
    - Seed data: 10 facility types, 6 statuses, 20 maintenance types
    - API endpoints: full CRUD for 14 entity types under `/api/v1/facilities/`
    - Permissions: `facilities.view`, `facilities.create`, `facilities.edit`, `facilities.delete`, `facilities.maintenance`, `facilities.manage`
    - Roles: Facilities Manager for day-to-day building management

24. **Reports Module** (Updated 2026-02-14)
    - Report generation: member roster, training summary, event attendance, training progress, annual training
    - Data aggregation from members, training records, events, shift reports, and pipeline enrollments
    - Customizable reporting period with date range picker (This Year, Last Year, Last 90 Days, Custom)
    - Tabular report display with filtering
    - API endpoints: 2 endpoints (available reports list, generate report)
    - Permissions: `reports.view`, `reports.manage`

25. **Notifications Module**
    - Notification rule creation with trigger/category configuration
    - Rule toggle (enable/disable) with persistence
    - Notification log tracking with delivery status and read state
    - API endpoints: 8 endpoints for rule CRUD, toggle, logs, mark-read, summary
    - Permissions: `notifications.view`, `notifications.manage`

26. **Events Module** (Enhanced 2026-02-26)
    - Event creation with dedicated `EventCreatePage` and reusable `EventForm` component
    - Event edit/delete with `EventEditPage`, cancel notifications
    - Event duplication from detail page
    - Recurring events with daily/weekly/monthly/yearly patterns
    - Event templates for reusable configurations
    - Attachment upload, download, and delete
    - Location booking prevention (double-booking protection across all event types including training)
    - `exclude_event_types` filter for hall coordinators to hide training events from their view
    - RSVP overrides for admin flexibility
    - Organization timezone support in date formatting
    - QR code check-in, self-check-in pages, analytics
    - Comprehensive test coverage (5 test files, 1,865+ lines)
    - **Public Outreach Request Pipeline** (New 2026-02-26):
      - Public event request form via Forms module integration
      - Configurable outreach types per department
      - Default coordinator auto-assignment with email notification
      - Flexible date preferences (specific dates, general timeframe, flexible)
      - Configurable pipeline tasks with reorderable checklist
      - Scheduling with room booking and double-booking prevention
      - Comment thread for internal coordinator discussion
      - Cancel/postpone by requester or department (postpone with/without new date)
      - Configurable email triggers per status change
      - Reusable email templates with template variables
      - Public token-based status page with optional task progress visibility
    - API endpoints: events CRUD, RSVP, attachments, templates, recurrence, duplication, event requests (18 endpoints)
    - Permissions: `events.view`, `events.manage`

27. **[FINANCE_MODULE.md](./FINANCE_MODULE.md)**
    - Finance module: budget tracking, approval chains, purchase requests, expense reports, check requests, dues & assessments
    - Phases 1–4 implemented; Phase 5 (dashboard, reports, QuickBooks export) planned
    - Enabled per organization via `enabled_modules`

28. **[GRANTS_FUNDRAISING_MODULE.md](./GRANTS_FUNDRAISING_MODULE.md)**
    - Grants & Fundraising: grant applications, fundraising campaigns, donor relationships, financial reporting
    - Research findings and design decisions behind the module

29. **[MEDICAL_SCREENING_MODULE.md](./MEDICAL_SCREENING_MODULE.md)**
    - Medical screenings, physicals, drug tests, fitness assessments, psychological evaluations
    - Covers both members and prospective members; PHI handling considerations

29a. **[MEDICAL_SUPPLIES_MODULE.md](./MEDICAL_SUPPLIES_MODULE.md)** - EMS consumables as dated lots, on their own page rather than in the gear catalog - Domain-scoped permissions, the EMS Supply Officer role, and the domain boundary that keeps the two supply lines apart

29c. **[EVALUATIONS_MODULE.md](./EVALUATIONS_MODULE.md)** - Member performance evaluations: templates, figures, the workflow, signatures, frozen PDFs, notices - Amendments, deletion records, the member's written response and calibration flags

29b. **[changelog/](./changelog/)** - Monthly archives of the project changelog through 2026-09-08, when the ledger was closed - Historical reference only; neither these archives nor `CHANGELOG.md` take new entries

30. **[PUBLIC_PORTAL_MODULE.md](./PUBLIC_PORTAL_MODULE.md)**
    - Public Portal architecture and security design
    - Exposing selected department data to a public-facing website
    - Security model for bridging internal systems and the public internet

30a. **[PUBLIC_WEBSITE.md](./PUBLIC_WEBSITE.md)** - The website a department publishes for its own community, rendered by its installation - The public website port, the settings screen, and pointing a public hostname at it

31. **[DEPARTMENT_OFFICERS.md](./DEPARTMENT_OFFICERS.md)**
    - Department office holders and email signatures
    - Outgoing email signed by the officeholder rather than whoever triggered the send

32. **[COMPLIANCE_CONFIG.md](./COMPLIANCE_CONFIG.md)**
    - Organization-wide compliance thresholds, profiles, and automated reporting configuration

33. **[training-compliance-calculations.md](./training-compliance-calculations.md)**
    - Every calculation used to determine training compliance: requirement evaluation, waiver adjustments, certification expiration handling

33a. **[CALCULATIONS.md](./CALCULATIONS.md)** - Every calculation across the app in one place — quorum, elections, compliance, proration, hours, grades, tests, finance, inventory — with its formula, code and exceptions

34. **[LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md)**
    - Barcode labels and station paperwork sent straight to a network printer, in ZPL or ESC/POS, with no print dialog to rescale a barcode
    - Printer registration, status read-back, and the published flag tables both parsers decode
    - The SSRF boundary: port allowlist, blocked address classes, and resolve-once-connect-to-literal

35. **[APPARATUS_MODULE.md](./APPARATUS_MODULE.md)**
    - The vehicle register: identity, configurable types and statuses, photos, documents, and an archive for previously-owned apparatus
    - Maintenance records and the due/overdue view, components and their note log, equipment, fuel logs, NFPA compliance, service providers
    - EVOC driver gating: the cumulative certification ladder, how scheduling asks whether a member may drive a given apparatus on a given shift's date, and the driver-exception request/approve/revoke workflow
    - Why archive beats delete — a hard-deleted apparatus leaves `shifts.apparatus_id` dangling and silently stops the EVOC gate (AP2-4)
    - Serializes **camelCase**, unlike inventory next door

36. **[INVENTORY_MODULE.md](./INVENTORY_MODULE.md)**
    - The largest module in the repo: 148 routes plus a WebSocket, 35 tables, 31 enums
    - The canonical quartermaster vocabulary — assignment, temporary loan, issuance, return, check-in, transfer, distribution — and the two tracking models behind it
    - Why the lot ledger, not the `quantity` column, is authoritative for a lot-tracked item
    - Issuance allowances, departure clearance, write-offs, reordering, NFPA gear compliance, kits, NFC, kiosk, impact planner
    - The twelve authentication-only routes and how each is self-scoped in code, since `inventory.view` is baseline and cannot gate a per-member read
    - Serializes **snake_case**, unlike apparatus next door

37. **[SHORT_LINKS_MODULE.md](./SHORT_LINKS_MODULE.md)**
    - The department's own link shortener: `/go/<code>` on the installation's own host, with click counts and QR codes, off by default
    - Code and destination rules, the anonymous redirect (one 404 for every refusal, 120 a minute per address), and why codes are unique across the installation
    - What a click stores (no IP address, full referrer or User-Agent), the keyed daily visitor hash, and the fixed 365-day click retention
    - `links.view` / `links.manage`, their seeded positions, and the `/go/` nginx location a self-managed web server needs

---

### 🗄️ Database Schema

**[DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md)** ⭐ **Schema reference**

- Every table, column, type, key, index and constraint — 232 tables, 3,989 columns
- Complete foreign key map, grouped by the table each id points at
- Naming and id conventions; the tables that are not directly org-scoped
- Generated from the models: `cd backend && python scripts/generate_schema_docs.py`

**[DATABASE_SCHEMA_DRIFT.md](./DATABASE_SCHEMA_DRIFT.md)**

- Where `create_all()` (fresh installs) and `alembic upgrade head` (existing
  installs) produce different databases, and which differences self-heal
- Known durable divergences, with recommended fixes

---

### 🛠️ Development & Operations

10. **[ONBOARDING_FLOW.md](./ONBOARDING_FLOW.md)**
    - Analysis of startup delays and optimization recommendations
    - Docker Compose configuration improvements
    - Database connection retry strategy
    - Migration performance optimization

11. **[TROUBLESHOOTING.md](./TROUBLESHOOTING.md)**
    - Full codebase audit of 32 flush() calls for greenlet errors
    - 87.5% safe, 4 low-risk patterns identified, 0 critical issues
    - Recommendations for async SQLAlchemy best practices

12. **[DEPLOYMENT.md](./DEPLOYMENT.md)**
    - Step-by-step deployment guide for all supported methods
    - See also the platform-specific guides in [deployment/](./deployment/) (AWS, Azure, Google Cloud, DigitalOcean, Proxmox, Synology, Unraid)
    - For hosting departments yourself, one install per department: [DEPARTMENT_INSTALLS.md](./DEPARTMENT_INSTALLS.md)

13. **[UPGRADING.md](./UPGRADING.md)**
    - Read before pulling a new version into a running deployment
    - How to check a configuration with `python -m app.preflight` before restarting
    - Changes that can stop an existing deployment from starting, and both ways out

14. **[DOCKER-BUILD-PUBLISH.md](./DOCKER-BUILD-PUBLISH.md)**
    - Building Docker images and publishing them to GitHub Container Registry (ghcr.io)

15. **[PORT_CONFIGURATION.md](./PORT_CONFIGURATION.md)**
    - Port layouts used by each deployment method and how to change them

16. **[ALEMBIC_MIGRATIONS.md](./ALEMBIC_MIGRATIONS.md)**
    - Migration revision tracking — consult before creating a new migration
    - Prevents revision-ID collisions and broken `down_revision` chains

17. **[EMAIL_DELIVERABILITY.md](./EMAIL_DELIVERABILITY.md)**
    - DNS records (SPF, DKIM, DMARC) and SMTP configuration for reliable email delivery to Gmail, Microsoft 365, and other providers

---

### 📝 Reviews, Audits & Working Documents

Point-in-time reviews and active plans — useful history and open decisions, not
evergreen reference:

- **[FEATURE_DOC_COVERAGE.md](./FEATURE_DOC_COVERAGE.md)** — which of the 36 reviewed features have documentation, where it lives, and the six with none; plus the convention to follow when writing one
- **[review-log.md](./review-log.md)** — ongoing rotating codebase review log (security, incomplete sections, documentation gaps)
- **[RELEASE_CANDIDATE_PLAN.md](./RELEASE_CANDIDATE_PLAN.md)** — path from `main` to a tagged 1.0.0-rc.2, with per-item status
- **[DEPARTMENT_TEMPLATE_EXPORT_IMPORT_PLAN.md](./DEPARTMENT_TEMPLATE_EXPORT_IMPORT_PLAN.md)** — design proposal for structure-only department template export/import (no implementation yet)
- **[SHIFT_SCHEDULING_UX_REVIEW.md](./SHIFT_SCHEDULING_UX_REVIEW.md)** — 2026-08-11 clarity review of the shift scheduling screens
- **[MOBILE_QUICK_ENTRY_REVIEW.md](./MOBILE_QUICK_ENTRY_REVIEW.md)** — 2026-09-01 review of phone use and how quickly information can be entered
- **[SKILLS_TESTING_DATA_REVIEW.md](./SKILLS_TESTING_DATA_REVIEW.md)** — seed data and data-lifecycle review of the skills-testing module
- **[scheduling-module-audit.md](./scheduling-module-audit.md)** — 2026-06-18 scheduling module audit (see [review-log.md](./review-log.md) for items closed since)
- **[module-audit/](./module-audit/)** — rotating module-by-module tenant-isolation and security audit
- **[app-review/](./app-review/)** — feature-by-feature application review notes

---

## 🎯 Quick Start Guide

### For End Users

**Having trouble with onboarding?**

1. Go to [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)
2. Use Ctrl+F to search for your error message
3. Follow the step-by-step solution

**Common Issues**:

- Username/email already exists → [User Account Issues](./TROUBLESHOOTING.md#user-account-issues)
- SMTP not working → [Email & SMTP Configuration](./TROUBLESHOOTING.md#email--smtp-configuration)
- Logo won't upload → [Image Upload Issues](./TROUBLESHOOTING.md#image-upload-issues)
- Can't connect to server → [Network & Connection Problems](./TROUBLESHOOTING.md#network--connection-problems)

---

### For Administrators

**Diagnosing issues:**

```bash
# Check all containers running
docker-compose ps

# Check backend logs
docker logs the-logbook-backend-1 --tail 100

# Verify database enums
python backend/scripts/verify_database_enums.py

# Run migrations
cd backend && alembic upgrade head
```

**Key Resources**:

- [Database & Migration Issues](./TROUBLESHOOTING.md#database--migration-issues)
- [Enum Verification](./ENUM_CONVENTIONS.md)
- [Security Validations](../SECURITY_IMAGE_UPLOADS.md)

---

### For Developers

**Adding new features:**

1. **Enums**: Follow [ENUM_CONVENTIONS.md](./ENUM_CONVENTIONS.md)
2. **Error Messages**: Use [errorHandler.ts](../frontend/src/modules/onboarding/utils/errorHandler.ts)
3. **Image Uploads**: Review [SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md)
4. **Migrations**: Check [Database Issues](./TROUBLESHOOTING.md#database--migration-issues)

**Testing:**

```bash
# Test enum consistency
pytest backend/tests/test_enum_consistency.py -v

# Verify database enums
python backend/scripts/verify_database_enums.py

# Check error messages
# See ERROR_MESSAGES_COMPLETE.md for complete catalog
```

---

## 📊 Error Message Quality (As of 2026-02-12)

Current Status:

```
✅ Good: 73+ errors (78%)
⚠️  Needs Improvement: 15 errors (16%)
❌ Poor: 6 errors (6%)

Total: 94+ errors documented
```

Recent Improvements (2026-02-12):

- ✅ Session timeout & inactivity messages - Show time limits and data retention
- ✅ Password reset messages - Include expiry duration and clear next steps
- ✅ Logout errors - Provide workaround actions
- ✅ Onboarding errors - Guide users to correct step
- ✅ Frontend errors standardized - "Unable to [action]. Please [fix]." pattern
- ✅ 25+ messages improved across 15+ files

Previous Improvements (2026-02-07):

- ✅ Email/username duplicate errors - Specific with suggestions
- ✅ Network error standardization - Comprehensive error handler
- ✅ SMTP errors - User-friendly instead of technical

See [ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md) for the full error message catalog.

---

## 🔍 Finding Information

### By Topic

| Topic                                         | Document                                                                                                                                                 |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can't complete onboarding                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#onboarding-issues)                                                                                             |
| Email/SMTP not working                        | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#email--smtp-configuration)                                                                                     |
| Logo upload fails                             | [ERROR_MESSAGES_LOGO_UPLOAD.md](./ERROR_MESSAGES_LOGO_UPLOAD.md)                                                                                         |
| Database errors                               | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#database--migration-issues)                                                                                    |
| Network/connection issues                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#network--connection-problems)                                                                                  |
| Enum case mismatch                            | [ENUM_CONVENTIONS.md](./ENUM_CONVENTIONS.md)                                                                                                             |
| Custom forms / public forms                   | [FORMS_MODULE.md](./FORMS_MODULE.md)                                                                                                                     |
| Documents / file management                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#documents-module)                                                                                              |
| Meeting minutes / action items                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meetings--minutes-module)                                                                                      |
| Shift scheduling / calendar                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#scheduling-module)                                                                                             |
| Shift templates / patterns                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#shift-template-not-appearing-in-template-list)                                                                 |
| Shift assignments / duty roster               | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#shift-assignment-member-cant-confirm)                                                                          |
| Shift swap requests                           | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#shift-swap-request-denied-unexpectedly)                                                                        |
| Time-off / availability                       | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#time-off-request-not-showing-in-availability)                                                                  |
| Facilities / building management              | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#facilities-module)                                                                                             |
| Facility maintenance                          | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#maintenance-scheduling-no-default-types)                                                                       |
| Facility compliance / ADA                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#compliance-checklist-items-not-saving)                                                                         |
| Reports / data export                         | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#reports-module)                                                                                                |
| Notification rules / alerts                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#notifications-module)                                                                                          |
| Membership tiers / life member                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#membership-tier-member-not-auto-advancing)                                                                     |
| Voter override (secretary)                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-granting-a-member-an-override-to-vote)                                                                  |
| Proxy voting setup                            | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-setting-up-proxy-voting)                                                                                |
| Secretary attendance dashboard                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-secretary-attendance-dashboard)                                                                        |
| Meeting attendance waivers                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-granting-an-attendance-waiver)                                                                         |
| Auto-enrollment on conversion                 | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-auto-enrollment-on-member-conversion)                                                                 |
| Incident-based requirements                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-incident-based-requirements-calls-shifts-hours)                                                       |
| Scheduled tasks / cron setup                  | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#scheduled-tasks-setting-up-the-cron)                                                                           |
| Membership tier config editor                 | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#membership-editing-tier-requirements)                                                                          |
| Bulk voter overrides                          | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-bulk-voter-overrides)                                                                                   |
| Meeting quorum config                         | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-configuring-quorum)                                                                                    |
| Peer skill eval sign-offs                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-configuring-peer-skill-evaluation-sign-offs)                                                          |
| Skills testing / evaluations                  | [SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md) and [Skills Testing Guide](./training/09-skills-testing.md)                                     |
| Skills testing without signal                 | [SKILLS_TESTING_OFFLINE_PLAN.md](./SKILLS_TESTING_OFFLINE_PLAN.md) (scoping — not yet implemented)                                                       |
| Cert expiration alerts                        | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-certification-expiration-alert-pipeline)                                                              |
| Competency matrix dashboard (retired)         | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-using-the-competency-matrix-dashboard)                                                                |
| Training calendar / booking                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-calendar-integration--double-booking-prevention)                                                      |
| Recruit school / multi-class course           | [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md#multi-class-courses--cohorts) and [Training Guide](./training/02-training.md#multi-class-courses--cohorts) |
| Cohort vs. recurring session                  | [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md#edge-cases--things-that-surprise-people)                                                                   |
| Voting attendance requirements                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-member-blocked-due-to-meeting-attendance)                                                               |
| Training exemptions by tier                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-life-member-still-showing-pending-requirements)                                                       |
| Drop notifications / CC config                | [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md)                                                                                                         |
| Email templates / customization               | [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md#email-template-management)                                                                               |
| Personal email / post-separation              | [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md#personal-email)                                                                                          |
| Prospective members pipeline                  | [PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md)                                                                                         |
| Member performance evaluations                | [EVALUATIONS_MODULE.md](./EVALUATIONS_MODULE.md)                                                                                                         |
| Inactivity timeouts / purging                 | [PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md#inactivity-timeout-system)                                                               |
| Meeting minutes / templates                   | [MEETING_MINUTES_MODULE.md](./MEETING_MINUTES_MODULE.md)                                                                                                 |
| Document management / folders                 | [MEETING_MINUTES_MODULE.md](./MEETING_MINUTES_MODULE.md#documents-module)                                                                                |
| Department messages / announcements           | [COMMUNICATIONS_MODULE.md](./COMMUNICATIONS_MODULE.md)                                                                                                   |
| Apparatus / fleet register                    | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md)                                                                                                             |
| Apparatus maintenance / service reports       | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md#maintenance)                                                                                                 |
| EVOC levels / who may drive an apparatus      | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md#evoc-driver-eligibility)                                                                                     |
| Driver exceptions (parade, mutual aid)        | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md#driver-exception-workflow)                                                                                   |
| Inventory / quartermaster records             | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md)                                                                                                             |
| Assignment vs issuance vs checkout            | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#terminology)                                                                                                 |
| Pool stock / lots / why a count reads zero    | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#quantity-columns-and-which-one-is-authoritative)                                                             |
| Departure clearance / unreturned gear         | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#departure-clearance)                                                                                         |
| Who can see a colleague's gear                | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#why-inventoryview-cannot-gate-a-per-member-read)                                                             |
| Department store / merch orders               | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md)                                                                                                           |
| Store payment buttons (Venmo/Cash App/Zelle)  | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md#payments)                                                                                                  |
| Store emails: switches, previews, test sends  | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md#notifications)                                                                                             |
| Rewording a store email                       | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md#wording-and-templates)                                                                                     |
| PayPal store reconciliation                   | [STOREFRONT_PAYPAL.md](./STOREFRONT_PAYPAL.md)                                                                                                           |
| Public API (forms, events)                    | [PUBLIC_API_DOCUMENTATION.md](./PUBLIC_API_DOCUMENTATION.md)                                                                                             |
| Election security                             | [module-audit/elections.md](./module-audit/elections.md), [BALLOT_FORENSICS_GUIDE.md](../BALLOT_FORENSICS_GUIDE.md)                                      |
| Events / recurring events / RSVP              | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#events-module-issues)                                                                                          |
| Public outreach requests                      | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#public-outreach-request-pipeline-issues)                                                                       |
| Public programs how-to                        | [wiki/Public-Programs.md](../wiki/Public-Programs.md)                                                                                                    |
| TypeScript build errors                       | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#typescript-build-issues)                                                                                       |
| TypeScript safeguards / `as any`              | [TYPESCRIPT_SAFEGUARDS.md](./TYPESCRIPT_SAFEGUARDS.md)                                                                                                   |
| Async SQLAlchemy issues                       | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md), [backend/](./backend/)                                                                                       |
| Security questions                            | [SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md)                                                                                                |
| Multi-factor authentication (MFA / TOTP)      | [MFA.md](./MFA.md)                                                                                                                                       |
| Shift scheduling / platoon rotations          | [Module-Scheduling-Developer](../wiki/Module-Scheduling-Developer.md), [PLATOON_SETUP.md](./PLATOON_SETUP.md)                                            |
| Barcode label printing / network printers     | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md)                                                                                                   |
| Printer faults / status read-back             | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md#status-flag-tables)                                                                                |
| Shift roster / apparatus check sheet printing | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md#what-prints)                                                                                       |
| Platoon scheduling — admin setup              | [PLATOON_SETUP.md](./PLATOON_SETUP.md)                                                                                                                   |
| Known limitations / open decisions            | [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md)                                                                                                           |
| Claude Code skills / agent tooling            | [CLAUDE_SKILLS_REVIEW.md](./CLAUDE_SKILLS_REVIEW.md)                                                                                                     |
| Alembic migration rules (full text)           | [rules/migrations.md](./rules/migrations.md)                                                                                                             |
| Backend endpoint / service rules (full text)  | [rules/tenancy.md](./rules/tenancy.md)                                                                                                                   |
| Org-scoping sweep (scoping / feasibility)     | [ORG_SCOPING_SWEEP.md](./ORG_SCOPING_SWEEP.md)                                                                                                           |

### By Error Message

1. Search [ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md)
2. Use Ctrl+F with keywords from your error
3. Each error includes:
   - Current message
   - Quality rating
   - Troubleshooting steps
   - Related files

### By File Type

**Guides** (Step-by-step):

- TROUBLESHOOTING.md - User-facing troubleshooting
- ENUM_CONVENTIONS.md - Developer conventions

**References** (Complete catalogs):

- ERROR_MESSAGES_COMPLETE.md - All errors
- ERROR_MESSAGES_LOGO_UPLOAD.md - Logo errors

**Technical** (Architecture & security):

- SECURITY_IMAGE_UPLOADS.md - Security implementation
- ONBOARDING_FLOW.md - Onboarding flow reference

---

## 🎓 Learning Resources

### New to The Logbook?

1. **Installation**: See main README.md in project root
2. **First Time Setup**: Follow onboarding at `/onboarding/start`
3. **Common Issues**: Bookmark [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)

### Contributing?

1. **Error Messages**: Follow standards in [ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md)
2. **Enums**: Follow [ENUM_CONVENTIONS.md](./ENUM_CONVENTIONS.md)
3. **Security**: Review [SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md)
4. **Testing**: Run enum tests and database verification

### Debugging?

**Step 1**: Check logs

```bash
docker logs the-logbook-backend-1 --tail 50
docker logs the-logbook-frontend-1 --tail 50
docker logs the-logbook-db-1 --tail 50
```

**Step 2**: Search documentation

- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) for solutions
- [ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md) for error details

**Step 3**: Verify environment

```bash
# Check enum consistency
python backend/scripts/verify_database_enums.py

# Check migrations
cd backend && alembic current

# Check containers
docker-compose ps
```

---

## 📝 Document Versions

| Document                       | Version | Last Updated | Status                                                                                                                             |
| ------------------------------ | ------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| SKILLS_TESTING_FEATURE.md      | 1.1     | 2026-02-28   | Current — added statement criteria, practice mode, visibility controls, post-completion review, test deletion, point-based scoring |
| SKILLS_TESTING_OFFLINE_PLAN.md | 1.0     | 2026-08-07   | Scoping proposal — awaiting two owner decisions (§5, §6); no implementation                                                        |
| TROUBLESHOOTING.md             | 2.1     | 2026-02-26   | Current                                                                                                                            |
| ERROR_MESSAGES_COMPLETE.md     | 1.0     | 2026-02-07   | Current                                                                                                                            |
| ERROR_MESSAGES_LOGO_UPLOAD.md  | 1.0     | 2026-02-07   | Current                                                                                                                            |
| SECURITY_IMAGE_UPLOADS.md      | 1.0     | 2026-02-07   | Current                                                                                                                            |
| ENUM_CONVENTIONS.md            | 1.0     | 2026-02-07   | Current                                                                                                                            |
| FORMS_MODULE.md                | 1.0     | 2026-02-12   | Current                                                                                                                            |
| PUBLIC_API_DOCUMENTATION.md    | 1.1     | 2026-02-12   | Current                                                                                                                            |
| PROSPECTIVE_MEMBERS_MODULE.md  | 1.0     | 2026-02-12   | Current                                                                                                                            |
| MEETING_MINUTES_MODULE.md      | 1.0     | 2026-02-13   | Current                                                                                                                            |
| COMMUNICATIONS_MODULE.md       | 1.0     | 2026-07-17   | Current                                                                                                                            |
| ONBOARDING_FLOW.md             | 1.3     | 2026-06-25   | Current — login page guards against unconfigured installs, EMT operational rank, optional-module enabled-state visibility          |
| DROP_NOTIFICATIONS.md          | 1.0     | 2026-02-14   | Current                                                                                                                            |
| TYPESCRIPT_SAFEGUARDS.md       | 1.1     | 2026-02-14   | Current                                                                                                                            |
| LABEL_PRINTING_MODULE.md       | 1.0     | 2026-08-24   | Current — flag tables verified against the ZPL II Programming Guide and Epson's ESC/POS reference                                  |

---

## 🆘 Getting Help

**Self-Service** (Try first):

1. Search [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) for your issue
2. Check [ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md) for error details
3. Review logs and run diagnostics

**Administrator**:

1. Gather diagnostic information (see [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#diagnostic-information-to-gather))
2. Check backend/frontend/database logs
3. Run verification scripts

**Developer**:

1. Check related documentation for feature area
2. Run automated tests
3. Review code references in error documentation

**Support**:

- GitHub Issues: https://github.com/anthropics/claude-code/issues
- Include: Error message, logs, steps to reproduce
- Reference: Relevant documentation section

---

## 🔄 Recent Updates

### 2026-08-08 - Skills Testing: Disclosure, Scorecard Integrity & Result Lifecycle

**What Changed**:

- **Result disclosure** — three axes resolved test → template → organization: **what** (`full` / `scores` / `none`), **when** (`on_completion` / `on_release`), **who** (candidate, `skill_test_viewers`, `result_viewer_positions`). Defaults match previous behaviour. Redaction lives in the single response builder every read funnels through; refusals are `404`, never `403`; emailing results resolves policy for the _recipient_
- **Result lifecycle** — `POST /tests/{id}/void` (scored official, reason required, reverts the pipeline requirement), `POST /tests/{id}/cancel` (unscored, previously a dead status), `POST /tests/{id}/release`. `DELETE` now refuses official tests
- **Template snapshots** — each test freezes the structure and scoring rules it was created against. Editing a published template could previously shift recorded marks onto their neighbours, drop a criterion's result, or re-grade a completed test
- **Measured elapsed time** — the examiner's stopwatch is recorded; wall clock is a fallback only. `started_at` is stamped once, so wall clock over-reported by hours
- **Autosave + optimistic concurrency** — a version counter with `409` on a stale `expected_version`; autosave suspends on conflict instead of retrying a doomed write
- **`max_attempts` enforced** on both create and complete; voided and practice attempts do not consume an attempt
- **Practice attempts belong to the member** — any member may run one on a peer, the candidate can view and discard their own, one-year retention
- **Member-facing results** — **My Training → Skills Tests** and `/training/my-skill-tests/:testId`

**New Documentation**:

- Updated [SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md) — §14.5 attempt limits, §15 result lifecycle, §16 disclosure, §17 scorecard integrity, §18 member-facing results, an as-built endpoint table, and a status note correcting §7's aspirational offline claims
- Updated [docs/training/09-skills-testing.md](./training/09-skills-testing.md) — disclosure, void/cancel/delete, attempt limits, autosave/concurrency/timer, the frozen scorecard, and ten new troubleshooting rows
- Updated [docs/training/02-training.md](./training/02-training.md) — the Skills Tests section on My Training
- Updated [wiki/Module-Training.md](../wiki/Module-Training.md) — key capabilities, endpoint block, edge cases
- Created [docs/youtube-scripts/15-skills-testing-evaluations.md](./youtube-scripts/15-skills-testing-evaluations.md) — full deep-dive script plus a shorts pack (15a–15h)
- Updated [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) — offline-support scope and the two decisions it needs from an owner

---

### 2026-08-07 - Web Push, Mobile/PWA Pass, Error Monitoring & Member CSV Import

**What Changed**:

- **Web Push** — lock-screen delivery for the installed PWA (iOS 16.4+ and Android), hooked in at `log_notification` so every existing notification source is covered. Per-device subscriptions, pruned on 404/410. `PUSH_ENABLED` defaults to `false`; `pywebpush` is imported behind a guard
- **Mobile/PWA** — bottom tab bar on phones, correct safe-area handling, keyboard-aware action bars, scanner camera release on background, pull-to-refresh gesture ownership, iOS launch screens, `start_url` at `/dashboard`, precache cut from 275 entries / 6.1 MB to 15 / 1.8 MB, 44px icon-only tap targets, iOS autocorrect opt-out on 54 identifier and search inputs
- **Error Monitoring** — client and server failures now reported automatically (5xx from both handlers, transport failures, uncaught exceptions and rejections, chunk-load failures); queued/retried delivery with page-hide flush and pre-session hold; occurrence counts and a `REPORTING_THROTTLED` row for anything the caps drop; PII scrubbing before send; 180-day retention; per-user ingest limit
- **Member CSV import** — full pre-flight validation with all problems per row at once, a rejected-rows CSV, roster-collision detection, welcome emails off by default, progress and Stop, template example-row rejection, row-width checks. Plus a 422 rendering fix affecting **every** validation error in the app
- **Training requirements** — course-library picker replacing free-text course names (which could never match), and a `recency_days` freshness window
- **Prospective members** — an applicant can no longer read their own record; full-name search
- **Communications** — email-template categories and officer signature variables
- **Members** — hard-delete refusal with named blockers, and a fix for role saves silently stripping positions
- **Security** — ORU-7 role-modification ceiling, `SECURITY_REQUIRE_TLS`, storefront search escaping (SF-1) and cache exclusion (SF-2)
- **Reliability** — 166 service methods now verify the arrays they promise; apparatus route-ordering fix restoring 16 unreachable endpoints

**New Documentation**:

- Updated [docs/training/10-mobile-pwa.md](./training/10-mobile-pwa.md) — push setup and its edge cases, the bottom tab bar, precache trade-off, and nine new troubleshooting rows
- Updated [docs/training/01-membership.md](./training/01-membership.md) — the pre-flight import walkthrough, the rejected-rows report, welcome-email default, and the deletion-refusal path
- Updated [docs/training/08-admin-reports.md](./training/08-admin-reports.md) — what now reaches Error Monitoring, template categories, officer signature variables
- Updated [docs/training/02-training.md](./training/02-training.md) and [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md) — course-library links and the freshness window
- Updated [docs/training/15-prospective-members.md](./training/15-prospective-members.md), [docs/training/06-apparatus-facilities.md](./training/06-apparatus-facilities.md), [docs/training/03-scheduling.md](./training/03-scheduling.md)
- Updated [wiki/Configuration-Environment.md](../wiki/Configuration-Environment.md) — Web Push and `SECURITY_REQUIRE_TLS`
- Updated [wiki/Module-Communications.md](../wiki/Module-Communications.md), wiki/Troubleshooting-Containers.md (since consolidated into docs/TROUBLESHOOTING.md), [wiki/Home.md](../wiki/Home.md)
- Updated [docs/youtube-scripts/](./youtube-scripts/) — new shorts 8r–8z, plus beats in Scripts 3, 5, 6 and 7
- Updated [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) — the equipment-check apparatus-id blocker, missing frontend routes, and the tier-configuration docs mismatch

---

### 2026-08-05 - Multi-Class Courses & Cohorts

**What Changed**:

- **Course syllabus**: A `TrainingCourse` can carry an ordered list of classes (`course_classes`), each linked to a catalog course and timed _relative to the course start_ (`day_offset` + a local `start_time`) rather than on a calendar date — so one outline schedules every intake. Meeting-pattern autofill derives the offsets from a cadence like Tue/Thu
- **Cohorts**: `course_cohorts` / `course_cohort_classes` / `course_cohort_members` — one scheduled run of a multi-class course. Generating creates **one Event + one linked TrainingSession per class** in a single transaction, builds or reuses the matching pipeline, enrolls the roster and RSVPs them to every class
- **Editable preview**: `POST /training/cohorts/preview` is read-only and returns every computed date plus per-class warnings (weekend/blackout moves, archived courses, room conflicts) before anything is created
- **Cohort management**: reschedule a class (the event moves with it), cancel one (the event is cancelled, not deleted), add an ad-hoc make-up class, shift remaining classes by N days, and repair missing events idempotently
- **New API surface**: `/api/v1/training/courses/{id}/classes` and `/api/v1/training/cohorts`, all `training.manage` except the syllabus read and a roster member's view of their own cohort
- **Migration** `20260805_0001` — four new tables plus a nullable `training_courses.program_id`, chaining off `20260802_0010`

**New Documentation**:

- Updated [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md) — _Multi-Class Courses & Cohorts_ feature section, the four new tables in the schema reference, an events cross-integration note, and an _Edge Cases & Things That Surprise People_ table
- Updated [docs/training/02-training.md](./training/02-training.md) — end-user section with the syllabus builder walkthrough, the cohort wizard, running a cohort, a cohort-vs-recurring-session comparison, and an Edge Cases table
- Updated [docs/training/04-events-meetings.md](./training/04-events-meetings.md) — cross-reference from event-linked training sessions to bulk cohort generation
- Updated [wiki/Module-Training.md](../wiki/Module-Training.md) — key features, pages, admin tabs, API endpoints, database tables, relationships, cross-module connections, and a dated deep-dive section
- Updated [wiki/API-Reference.md](../wiki/API-Reference.md) — full endpoint block with generation side effects and idempotency semantics
- Updated [wiki/Database-Schema.md](../wiki/Database-Schema.md) — table catalog rows and a 2026-08-05 schema-change section
- Updated [wiki/Module-Events.md](../wiki/Module-Events.md), [wiki/Configuration-Modules.md](../wiki/Configuration-Modules.md), [wiki/Home.md](../wiki/Home.md), [wiki/Quick-Reference.md](../wiki/Quick-Reference.md)
- Updated [APPLICATION_PAGES.md](../APPLICATION_PAGES.md) and [ARCHITECTURE.md](../ARCHITECTURE.md) — routes, admin tab, model/table/service inventories, entity tree
- Updated [docs/youtube-scripts/](./youtube-scripts/) — new Script 14, plus beats added to Scripts 5, 9, 11 and the member guide
- Updated [CHANGELOG.md](../CHANGELOG.md) — full feature changelog

---

### 2026-02-26 - Public Outreach Request Pipeline

**What Changed**:

- **Public Event Request Pipeline**: Complete system for community members to request events (fire safety demos, station tours, school visits, CPR classes, etc.) via public forms
- **18 Backend API Endpoints**: Public submission, status check, self-cancel, admin CRUD, assignment, comments, scheduling with room booking, postpone, email templates
- **Frontend UI**: Event Requests admin tab with assignment, comment thread, schedule/postpone dialogs, copy status link, send email templates; Settings tab with coordinator picker, pipeline task reorder, email trigger toggles, template CRUD
- **Public Status Page**: Token-based page with progress stepper, optional task progress visibility, self-service cancellation
- **Database Models**: Extended `EventRequest` with scheduling fields, new `EventRequestEmailTemplate` table

**New Documentation**:

- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) v2.1 — Public Outreach Request Pipeline troubleshooting (12 problems) with sample public education programs (6 programs with pipeline tasks and email templates)
- Created [wiki/Public-Programs.md](../wiki/Public-Programs.md) — Complete how-to guide with setup instructions, 6 sample programs, email template library, tips & best practices
- Updated [wiki/Module-Events.md](../wiki/Module-Events.md) — Pipeline features, status flow, pages table, 18 API endpoints
- Updated [docs/training/04-events-meetings.md](./training/04-events-meetings.md) — Full public outreach section with setup guide, managing requests, public form, status page, common programs table
- Updated [wiki/\_Sidebar.md](../wiki/_Sidebar.md) — Added Public Programs link under Modules
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog

---

### 2026-02-25 - Skills Testing Module

**What Changed**:

- **Skills Testing Feature**: Full digital psychomotor evaluation system — skill sheet templates, real-time test scoring, critical criteria auto-fail, pass/fail calculation, summary dashboard
- **12 Backend API Endpoints**: Templates (list, create, get, update, archive, publish, duplicate), Tests (list, create, get, update, complete), Summary
- **Frontend UI**: Tabbed interface with template builder, test administration, results view, and summary dashboard
- **Database Models**: `SkillTemplate` and `SkillTest` tables with organization scoping and composite indexes

**New Documentation**:

- Created [SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md) — Complete feature requirements specification
- Created [docs/training/09-skills-testing.md](./training/09-skills-testing.md) — Training guide with realistic NREMT Trauma Assessment walkthrough
- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) v2.0 — Added Skills Testing troubleshooting section
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog
- Updated [wiki/Module-Training.md](../wiki/Module-Training.md) — Skills testing section, API endpoints, and pages

---

### 2026-02-16 - Documentation Update: Changelog, Troubleshooting & Startup Reliability

**What Changed**:

- **CHANGELOG.md updated**: Added 20 previously undocumented commits covering database startup reliability (12 commits), hierarchical document folders (3 commits), testing & quality (2 commits), dark theme unification, role sync fixes, and form/security enhancements
- **TROUBLESHOOTING.md v1.9**: Rewrote "Startup Sequence Issues" section to reflect fast-path init (seconds, not 25-30 minutes); added new sections for hierarchical folder troubleshooting (personal folders, apparatus/facility/event folders, folder access control); updated table of contents
- **docs/README.md**: Updated version table and recent updates

**Key Documentation Corrections**:

- First-boot time: Corrected from "25-30 minutes" to "~7-10 minutes" (fast-path `create_all()` replaced sequential Alembic migrations)
- Connection retries: Updated from 20 to 40 to match current codebase
- System folders: Updated from 7 to 10 (added Member Files, Apparatus Files, Facility Files)
- Added troubleshooting for: fast-path leftover table crashes, silent init failures, folder access denied, missing personal/apparatus/facility folders

---

### 2026-02-14 - Shift Module Enhancement & Facilities Module

**What Changed**:

- **Shift Module Enhanced**: Added shift templates, recurring patterns (daily/weekly/platoon/custom), duty roster assignments, shift swap requests, time-off tracking, shift call recording, and reporting/analytics
- **5 New Shift Tables**: `shift_templates`, `shift_patterns`, `shift_assignments`, `shift_swap_requests`, `shift_time_off`
- **3 New Scheduling Permissions**: `scheduling.assign`, `scheduling.swap`, `scheduling.report`
- **Scheduling Officer Role**: New system role for dedicated scheduling coordinators
- **Facilities Module**: Complete building/property management with maintenance, utilities, keys, rooms, emergency contacts, capital projects, insurance, occupants, compliance checklists
- **Facilities Extended**: 11 additional tables for utility tracking, access keys, rooms, emergency contacts, shutoff locations, capital projects, insurance policies, occupants, compliance
- **Seed Data**: 10 facility types, 6 statuses, 20 maintenance types seeded automatically
- **Facilities Manager Role**: System role for day-to-day building management
- **Apparatus Hardened**: Tenant isolation, pagination, soft-delete, historic repair entries

**Updated Documentation**:

- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) v1.8 — Scheduling module expanded (10 new entries), Facilities module added (7 entries)
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog for shift enhancement, facilities, and apparatus hardening

---

### 2026-02-14 - Attendance Dashboard, Auto-Enrollment, Incident Tracking, Cron & Tier Editor

**What Changed**:

- **Secretary Attendance Dashboard**: `GET /api/v1/meetings/attendance/dashboard` shows per-member meeting attendance %, waiver counts, voting eligibility, and tier info
- **Meeting Attendance Waivers**: Secretary/president/chief can excuse members from meetings — attendance % not penalized, but member can't vote in that meeting
- **Auto-Enrollment on Conversion**: Prospective members automatically enrolled in probationary training program when converted; training officer can enroll anyone via `POST /api/v1/training/programs/enrollments`
- **Incident-Based Tracking**: Shift completion reports now match call types against `required_call_types` on requirements; tracks per-type running totals in `progress_notes`
- **Scheduled Tasks/Cron**: `GET /api/v1/scheduled/tasks` and `POST /api/v1/scheduled/run-task` for listing and triggering cron tasks (daily cert alerts, weekly struggling member checks, monthly tier advance)
- **Struggling Member Detection**: Flags members behind pace, approaching deadlines, or with stalled requirements; sends training officer notifications
- **Membership Tier Config Editor**: `GET/PUT /api/v1/users/membership-tiers/config` for editing tier benefits (attendance %, voting, training exemptions)
- **Migration**: `20260214_1300` adds waiver fields to meeting_attendees

**Updated Documentation**:

- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Dashboard, waivers, auto-enrollment, incident tracking, cron, tier config
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog

---

### 2026-02-14 - Training Module Enhancements (Calendar, Competency Matrix, Alerts, Peer Eval)

**What Changed**:

- **Training Calendar Integration**: Training sessions now appear on the organization calendar via linked Events; new `GET /api/v1/training/sessions/calendar` endpoint returns sessions with dates, times, locations
- **Double-Booking Prevention**: Training sessions with a `location_id` are checked against all other events — prevents scheduling conflicts across training and non-training events
- **Hall Coordinator Filtering**: `GET /api/v1/events?exclude_event_types=training` lets hall coordinators hide training events from their view while booking prevention remains organization-wide
- **Competency Matrix Dashboard** _(retired 2026-11-21; use `GET /api/v1/training/compliance-matrix`)_: `GET /api/v1/training/competency-matrix` generated a member vs. requirement heat map (current/expiring_soon/expired/not_started) with readiness percentage
- **Certification Expiration Alerts**: Tiered pipeline (90/60/30/7 days + expired escalation) with CC to training officer, compliance officer, and chief on escalating notifications
- **Peer Skill Evaluation Sign-Offs**: Training officer can configure who signs off on each skill — role-based (`shift_leader`, `driver_trainer`) or user-specific — with permission check endpoint
- **Meeting Quorum Enforcement**: Org-configurable quorum (count or percentage) with per-meeting override; auto-recalculates when attendees check in
- **Bulk Voter Overrides**: `POST /api/v1/elections/{election_id}/voter-overrides/bulk` — secretary can grant overrides to multiple members with enhanced audit logging
- **Migration**: `20260214_1200` adds quorum columns, allowed_evaluators, and cert alert tracking columns

**Updated Documentation**:

- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Quorum, peer eval, cert alerts, competency matrix, calendar/booking, bulk override troubleshooting
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog for all 7 features

---

### 2026-02-14 - Proxy Voting for Elections

**What Changed**:

- **Organization Opt-In**: Proxy voting is a department choice — enable via `settings.proxy_voting.enabled`; disabled by default
- **Proxy Authorization**: Secretary can designate one member to vote on behalf of another with `single_election` or `regular` proxy type
- **Proxy Vote Casting**: Proxy casts a vote; eligibility and double-vote prevention apply to the _delegating_ (absent) member
- **Hash Trail**: Each proxy vote records who physically voted (`proxy_voter_id`) and on whose behalf (`proxy_delegating_user_id`) — full forensic traceability
- **Ballot Email CC**: When ballot emails are sent, the proxy holder is automatically CC'd on the delegating member's notification
- **Forensics**: Election forensics report includes `proxy_voting` section with all authorizations and proxy votes
- **Migration**: `20260214_1100` adds `proxy_authorizations` column and vote proxy fields

---

### 2026-02-14 - Secretary Voter Override for Elections

**What Changed**:

- **Voter Override Endpoint**: Secretary/elections manager can grant a member voting rights for a specific election, bypassing tier and attendance restrictions
- **Audit Trail**: Each override records the reason, granting officer, and timestamp; logged with `warning` severity
- **Override Management**: List all overrides, revoke an override before the member votes
- **Scope**: Overrides skip tier/attendance checks only — NOT eligible_voters lists, role requirements, or double-vote prevention
- **Migration**: `20260214_1000` adds `voter_overrides` column to elections table

---

### 2026-02-14 - Membership Tiers, Voting Attendance Rules & Training Exemptions

**What Changed**:

- **Membership Tier System**: Organizations can define ordered tiers (Probationary, Active, Senior, Life) with years-of-service thresholds and per-tier benefits
- **Tier Benefits**: Training exemptions (full or by type), voting eligibility rules, meeting attendance requirements for voting, office-holding eligibility
- **Manual + Auto Advancement**: Leadership can change a member's tier directly, or trigger batch auto-advancement based on years of service
- **Voting Attendance Gating**: Election system enforces minimum meeting attendance percentage per tier before allowing votes
- **Training Exemptions**: Members at exempt tiers (e.g. Life Members) have all training requirements treated as met
- **Migration**: `20260214_0900` adds `membership_type` and `membership_type_changed_at` to users table

**Updated Documentation**:

- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Tier advancement, voting attendance, training exemption troubleshooting
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog

---

### 2026-02-14 - Configurable Drop Notifications & Email Template Settings

**What Changed**:

- **Configurable Drop Notifications**: Drop/separation notification messages are now fully configurable per organization
- **CC Recipient Settings**: Organization settings control which roles (admin, quartermaster, chief by default) and static email addresses are CC'd on every drop notification
- **Personal Email Field**: Members can now have a `personal_email` for post-separation contact; configurable whether it receives the drop notification
- **Default MEMBER_DROPPED Template**: Auto-created for each org with 10 template variables; fully editable via Settings > Email Templates
- **CC/BCC Support**: `EmailService.send_email()` now supports `cc_emails` and `bcc_emails` parameters for all outbound emails
- **Migration**: `20260214_0800` adds `personal_email` column to users table

**New Documentation**:

- Created [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md) — Complete configuration guide, template variables, API reference
- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — CC recipients, personal email, and template customization troubleshooting
- Updated [CHANGELOG.md](../CHANGELOG.md) — Full feature changelog

---

### 2026-02-14 - Events Module, TypeScript Quality & Backend Fixes

**What Changed**:

- **Events Module Enhanced**: Recurring events, event templates, event duplication, attachment upload/download/delete, booking prevention, RSVP overrides, cancel notifications, organization timezone support
- **Dedicated Event Pages**: New `EventCreatePage`, `EventEditPage` with `EventForm` component (extracted from monolithic `EventsPage`)
- **TypeScript Build Fixed**: All TypeScript compilation errors resolved across the entire frontend codebase
- **17 `as any` Assertions Removed**: All unsafe type assertions replaced with proper typing across 7 files
- **Backend Quality**: Fixed broken dependency injection, duplicate models, missing permissions across 29 backend files; fixed mutable default arguments across 9 models
- **Startup Fixes**: Fixed infinite polling loop in onboarding, type safety issues in hooks, API client signatures
- **Events Module Bugs**: Fixed critical runtime crashes, simplified event endpoints, fixed location model relationships
- **Comprehensive Event Tests**: 5 test files with 1,865+ lines covering all event components
- **JSX Merge Fixes**: Repaired broken JSX in `DocumentsPage` and `MinutesPage` from merge conflicts

**Updated Documentation**:

- Updated TROUBLESHOOTING.md v1.7 with events module and TypeScript build sections
- Updated TYPESCRIPT_SAFEGUARDS.md v1.1 with `as any` removal and mutable defaults fix
- Updated CHANGELOG.md with full details of all changes

---

### 2026-02-12 - Five New Modules: Documents, Minutes, Scheduling, Reports, Notifications

**What Changed**:

- Built complete backend stack for 5 new modules (models, schemas, services, endpoints, migration)
- Connected all 5 frontend pages to real database APIs (replacing placeholder/static data)
- **Documents**: Folder hierarchy, file upload/download, document status management
- **Meetings/Minutes**: Meeting CRUD with attendees, action items, approval workflow
- **Scheduling**: Shift management, week/month calendar views, attendance tracking
- **Reports**: Member roster, training summary, event attendance report generation
- **Notifications**: Rule-based notification configuration, delivery logging, read tracking
- Database migration creates 7 new tables: document_folders, documents, meetings, meeting_attendees, meeting_action_items, notification_rules, notification_logs
- Updated TROUBLESHOOTING.md with module-specific troubleshooting sections
- Updated ERROR_MESSAGES_COMPLETE.md with 20+ new error messages for new modules

**Rollout Status** (36 of 40 pages production-ready):

- Ready: Dashboard, Auth, Members, Events, Elections, Training, Forms, Inventory, Settings, Documents, Minutes, Scheduling, Reports, Notifications
- Deferred: Integrations (needs OAuth), Analytics Dashboard (localStorage), Error Monitoring (localStorage), Create Training Session (partial)

---

### 2026-02-12 - Security Hardening & Error Message Review

**What Changed**:

- Added 30-minute frontend session inactivity auto-logout
- Added DOMPurify sanitization for all form submissions
- Added 500-item limit on bulk external training imports
- Increased login password minimum from 1 to 8 characters
- Reduced onboarding session expiry from 2 hours to 30 minutes
- Blocked encryption salt fallback in production (hard failure)
- Added POST `/validate-reset-token` endpoint (replaced GET to prevent token in logs)
- Added bulk role replacement audit logging
- Added wildcard permission check to admin access endpoint
- Improved 25+ error messages across backend and frontend for clarity
- Updated TROUBLESHOOTING.md with security & session management section
- Updated ERROR_MESSAGES_COMPLETE.md with 14 new error entries

---

### 2026-02-12 - Forms Module & Public Forms

### 2026-02-12 - Prospective Members Module, Inactivity System & Forms

**What Changed**:

- Added Prospective Members Pipeline module with configurable stages, kanban/table views, and conversion flow
- Added inactivity timeout system with per-stage overrides, two-phase warnings, reactivation, and auto-purge
- Added prospective members module to onboarding as optional; Secretary and Membership Coordinator given manage permissions
- Added complete Custom Forms module with form builder, field management, and submissions
- Added public-facing forms accessible via unique URL slugs without authentication
- Added cross-module integrations (Membership, Inventory)
- Added QR code generation for physical form distribution
- Added comprehensive form security (input sanitization, rate limiting, honeypot bot detection)
- Updated Public API Documentation to v1.1.0 with public form endpoints

**New Documentation**:

- Created [PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md) - Complete prospective members documentation
- Updated [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) - Added prospective members troubleshooting section

---

### 2026-02-11 - Module UIs, Auth Fixes & Navigation

**What Changed**:

- Built 8 fully-featured module pages (Events, Inventory, Training, Documents, Scheduling, Reports, Minutes, Elections)
- Added persistent side navigation and top navigation with configurable layout
- Added dashboard stats API endpoint and training progress widget
- Fixed critical auth redirect loop, login flow (account lockout, token refresh, session creation)
- Added organization branding to login page
- Added 8 new system roles (Officers, Quartermaster, Training Officer, and more)
- Unified role initialization to single source of truth
- Fixed onboarding state persistence (role permissions, module configs, orphaned role IDs)
- Docker graceful shutdown (exec form CMD, stop_grace_period, init: true)
- Optimized first-boot startup from ~20 minutes to seconds with fast-path database initialization

---

### 2026-02-10 - Election Security, UX Improvements & Testing

**What Changed**:

- Fixed critical double-voting vulnerability with database-level unique constraints
- Enforced election closing time before revealing results
- Added password reset flow, user settings page, live dashboard stats
- Added logout confirmation modal, breadcrumb progress indicator, contextual help system
- Improved onboarding UX (module features visible, simplified org setup, focus traps)
- Added membership type field with prospective member warning
- Fixed SQLAlchemy async issues (greenlet errors in org creation and admin user creation)
- Added comprehensive onboarding test suite with MySQL database

**New Documentation**:

- Created [FORMS_MODULE.md](./FORMS_MODULE.md) - Complete forms documentation
- Updated [PUBLIC_API_DOCUMENTATION.md](./PUBLIC_API_DOCUMENTATION.md) - Added public form endpoints
- Updated [SECURITY.md](../SECURITY.md) - Added public form security section

---

### 2026-02-07 - Major Error Handling Update

**What Changed**:

- ✅ Comprehensive network error standardization
- ✅ Email/username duplicate errors now specific and actionable
- ✅ Soft-delete user filtering prevents false duplicates
- ✅ Created comprehensive TROUBLESHOOTING.md guide
- ✅ Error message quality improved from 49% → 66%

**New Features**:

- `frontend/src/modules/onboarding/utils/errorHandler.ts` - Standardized error handling
- `backend/scripts/verify_database_enums.py` - Enum verification
- `backend/tests/test_enum_consistency.py` - Automated enum tests

**Documentation**:

- Created TROUBLESHOOTING.md (comprehensive guide)
- Created ENUM_CONVENTIONS.md (developer guide)
- Updated all error references

---

## 📄 License

Documentation is part of The Logbook project.

---

**Maintained by**: Development Team
**Questions?**: See [Getting Help](#-getting-help) section
**Contributions**: Follow guidelines in individual documents
