"""
Permission System

Defines the permission taxonomy and constants for the application.

Terminology
-----------
- **Position**: A corporate/organisational position that carries
  permissions (e.g., President, Treasurer, IT Manager).
- **Operational Rank**: A fire-service rank (e.g., Chief, Captain).
  Ranks carry *default* permissions that are combined with position
  permissions at runtime.
- **Membership Type**: A classification with *no* permissions
  (e.g., Active, Retired, Honorary, Administrative).
"""

from collections.abc import Callable, Iterable, Sequence
from enum import Enum
from typing import Any, NamedTuple, TypeVar


class PermissionCategory(str, Enum):
    """Categories of permissions"""

    ADMIN = "admin"
    USERS = "users"
    POSITIONS = "positions"
    ORGANIZATION = "organization"
    SETTINGS = "settings"
    SECURITY = "security"
    MEMBERS = "members"
    TRAINING = "training"
    COMPLIANCE = "compliance"
    SCHEDULING = "scheduling"
    INVENTORY = "inventory"
    MEETINGS = "meetings"
    MINUTES = "minutes"
    ELECTIONS = "elections"
    FUNDRAISING = "fundraising"
    AUDIT = "audit"
    EVENTS = "events"
    LOCATIONS = "locations"
    FORMS = "forms"
    DOCUMENTS = "documents"
    APPARATUS = "apparatus"
    FACILITIES = "facilities"
    ANALYTICS = "analytics"
    INTEGRATIONS = "integrations"
    NOTIFICATIONS = "notifications"
    SUGGESTIONS = "suggestions"
    REPORTS = "reports"
    EVALUATIONS = "evaluations"
    PROSPECTIVE_MEMBERS = "prospective_members"
    ADMIN_HOURS = "admin_hours"
    FINANCE = "finance"
    HISTORY = "history"
    LINKS = "links"


class Permission:
    """Permission definition"""

    def __init__(self, name: str, description: str, category: PermissionCategory):
        self.name = name
        self.description = description
        self.category = category

    def __str__(self):
        return self.name


# ============================================
# User & Member Management Permissions
# ============================================

USERS_VIEW = Permission("users.view", "View user list", PermissionCategory.USERS)
USERS_CREATE = Permission("users.create", "Create new users", PermissionCategory.USERS)
USERS_EDIT = Permission("users.edit", "Edit user information", PermissionCategory.USERS)
USERS_DELETE = Permission("users.delete", "Delete users", PermissionCategory.USERS)
USERS_VIEW_CONTACT = Permission(
    "users.view_contact", "View user contact information", PermissionCategory.USERS
)
USERS_UPDATE_POSITIONS = Permission(
    "users.update_positions", "Update user positions", PermissionCategory.USERS
)
USERS_VIEW_CONSENTS = Permission(
    "users.view_consents",
    "View member privacy consent records",
    PermissionCategory.USERS,
)

MEMBERS_VIEW = Permission(
    "members.view", "View member list", PermissionCategory.MEMBERS
)
MEMBERS_MANAGE = Permission(
    "members.manage", "Manage member profiles", PermissionCategory.MEMBERS
)
MEMBERS_ASSIGN_POSITIONS = Permission(
    "members.assign_positions",
    "Assign positions to members",
    PermissionCategory.MEMBERS,
)

# Issuing a physical credential is a separate act from editing a profile: the
# officer who hands out ID cards is rarely the one who edits membership
# records, and a card that opens attendance for someone else is worth its own
# grant rather than riding along with members.manage.
MEMBERS_MANAGE_ID_CARDS = Permission(
    "members.manage_id_cards",
    "Issue and revoke member ID card (NFC) credentials",
    PermissionCategory.MEMBERS,
)
# Operating a check-in station means recording attendance on other members'
# behalf. Deliberately narrower than events.manage / scheduling.manage so a
# duty officer can run the station without gaining the ability to edit the
# shift or the event itself.
MEMBERS_CHECK_IN = Permission(
    "members.check_in",
    "Check members in at an ID card check-in station",
    PermissionCategory.MEMBERS,
)
# Taking a member off the crew, and putting them back, is the Chief's call and
# its own grant (owner decision 2026-12-27): an officer who edits profiles does
# not thereby decide who may staff an apparatus.
MEMBERS_CONFIRM_CLEARANCE = Permission(
    "members.confirm_clearance",
    "Confirm whether a member is cleared to staff",
    PermissionCategory.MEMBERS,
)

PROSPECTIVE_MEMBERS_VIEW = Permission(
    "prospective_members.view",
    "View prospective member pipeline",
    PermissionCategory.PROSPECTIVE_MEMBERS,
)
PROSPECTIVE_MEMBERS_MANAGE = Permission(
    "prospective_members.manage",
    "Manage prospective members and pipeline",
    PermissionCategory.PROSPECTIVE_MEMBERS,
)
# Without it, a holder of view or manage sees only the applicants they are
# assigned to as case manager or interviewer (prospect_assignments). Unassigned
# applicants, pipeline statistics and reports are visible to this alone.
PROSPECTIVE_MEMBERS_VIEW_ALL = Permission(
    "prospective_members.view_all",
    "View every prospective member, assigned or not",
    PermissionCategory.PROSPECTIVE_MEMBERS,
)

# ============================================
# Position Management Permissions
# ============================================

POSITIONS_VIEW = Permission(
    "positions.view", "View positions", PermissionCategory.POSITIONS
)
POSITIONS_CREATE = Permission(
    "positions.create", "Create new positions", PermissionCategory.POSITIONS
)
POSITIONS_EDIT = Permission(
    "positions.edit", "Edit positions", PermissionCategory.POSITIONS
)
POSITIONS_UPDATE = Permission(
    "positions.update", "Update positions", PermissionCategory.POSITIONS
)
POSITIONS_DELETE = Permission(
    "positions.delete", "Delete positions", PermissionCategory.POSITIONS
)
POSITIONS_MANAGE_PERMISSIONS = Permission(
    "positions.manage_permissions",
    "Manage position permissions",
    PermissionCategory.POSITIONS,
)

# ============================================
# Organization & Settings Permissions
# ============================================

ORGANIZATION_VIEW = Permission(
    "organization.view", "View organization info", PermissionCategory.ORGANIZATION
)
ORGANIZATION_EDIT = Permission(
    "organization.edit", "Edit organization info", PermissionCategory.ORGANIZATION
)
ORGANIZATION_UPDATE_SETTINGS = Permission(
    "organization.update_settings",
    "Update organization settings",
    PermissionCategory.ORGANIZATION,
)
# Department-template export/import. Deliberately NOT granted to any default
# role — only the ``it_manager`` System Owner (wildcard ``*``) holds it. This is
# a high-blast-radius capability (bulk read/write across every module), so it is
# gated to the super user by design (plan §8.1).
ORGANIZATION_TEMPLATE_MANAGE = Permission(
    "organization.template.manage",
    "Export and import department configuration templates",
    PermissionCategory.ORGANIZATION,
)

SETTINGS_VIEW = Permission(
    "settings.view", "View settings", PermissionCategory.SETTINGS
)
SETTINGS_EDIT = Permission(
    "settings.edit", "Edit settings", PermissionCategory.SETTINGS
)
SETTINGS_MANAGE = Permission(
    "settings.manage", "Full settings and admin management", PermissionCategory.SETTINGS
)
# IP allow/deny lists and access-control monitoring. Endpoints accept this OR
# settings.manage; registering it lets admins delegate security management
# without granting full settings access.
SECURITY_MANAGE = Permission(
    "security.manage",
    "Manage IP security and access controls",
    PermissionCategory.SECURITY,
)
# Lets a member mark their own session as a station kiosk, which swaps the
# standard idle timeout and absolute lifetime for the longer kiosk ones.
# Seeded to no position: a department decides who may park a signed-in
# tablet. The ``security.*`` module wildcard and ``*`` grant it, like every
# security permission.
SECURITY_KIOSK_SESSION = Permission(
    "security.kiosk_session",
    "Run a long-lived station kiosk session",
    PermissionCategory.SECURITY,
)
SETTINGS_MANAGE_CONTACT_VISIBILITY = Permission(
    "settings.manage_contact_visibility",
    "Manage contact info visibility",
    PermissionCategory.SETTINGS,
)

# Governance -> Legal Documents. The public /privacy and /terms pages are the
# department's own publication, so drafting is deliberately separated from
# publishing: legal.propose lets the secretary and department leaders read the
# live wording and write alternatives that fit local rules, while legal.publish
# is what actually changes what the public sees. Backfilled onto existing
# positions from settings.view / settings.manage respectively (migration
# 06adc68a8b84), which is the split that already distinguishes leadership from
# the general membership.
LEGAL_PROPOSE = Permission(
    "legal.propose",
    "View legal documents and propose revisions",
    PermissionCategory.SETTINGS,
)
LEGAL_PUBLISH = Permission(
    "legal.publish",
    "Publish legal document revisions to the public pages",
    PermissionCategory.SETTINGS,
)

# Governance -> Organizational Chart. The chart is the department's real chain
# of command, not the application's permission tree, so maintaining it is
# clerical work a secretary or adjutant can hold without also holding
# settings.manage. Reading the chart needs no permission at all: it exists so
# any member can find who is in charge of an area.
ORG_CHART_MANAGE = Permission(
    "orgchart.manage",
    "Maintain the department organizational chart",
    PermissionCategory.ORGANIZATION,
)

# ============================================
# Module-Specific Permissions
# ============================================

# Training
TRAINING_VIEW = Permission(
    "training.view", "View training records", PermissionCategory.TRAINING
)
TRAINING_MANAGE = Permission(
    "training.manage", "Manage training records", PermissionCategory.TRAINING
)
# Configure the training module's org-level settings — chiefly the member
# visibility panel, which decides how much of an officer's written assessment
# the member being assessed may read. Deliberately separate from
# ``training.manage``: setting disclosure policy is a records-administration
# job (the Membership Coordinator's), while ``training.manage`` is the power
# to create and edit anybody's training records. The endpoints accept either,
# so roles that already held ``training.manage`` keep the access they had.
TRAINING_CONFIGURE = Permission(
    "training.configure",
    "Configure training module settings",
    PermissionCategory.TRAINING,
)

# Compliance
COMPLIANCE_VIEW = Permission(
    "compliance.view", "View compliance records", PermissionCategory.COMPLIANCE
)
COMPLIANCE_MANAGE = Permission(
    "compliance.manage", "Manage compliance records", PermissionCategory.COMPLIANCE
)
# Medical screening (fitness-for-duty / clearances — PHI). The medical
# screening endpoints gate on these; they must be registered here to be
# assignable to roles, otherwise the feature is unreachable except by a
# global ("*") admin.
MEDICAL_SCREENING_VIEW = Permission(
    "medical_screening.view",
    "View member medical screenings",
    PermissionCategory.COMPLIANCE,
)
MEDICAL_SCREENING_MANAGE = Permission(
    "medical_screening.manage",
    "Manage member medical screenings",
    PermissionCategory.COMPLIANCE,
)
# MS-14 (owner decision 2026-11-01): ``.view`` shows compliance status — who is
# due, dates, requirement names, results as passed/failed/waived — and this
# reads the clinical narrative a record carries (provider, result summary,
# structured results, notes). ``.manage`` reads it too, because the edit form
# that writes those fields has to show them.
MEDICAL_SCREENING_VIEW_DETAILS = Permission(
    "medical_screening.view_details",
    "View the clinical detail of medical screenings (provider, results, notes)",
    PermissionCategory.COMPLIANCE,
)
# Owner decision 2026-12-22: the Chief may let a new member's first annual fall
# more than 13 months after their entry screening. It opens that list only,
# names and dates, and no screening record or result.
MEDICAL_SCREENING_APPROVE_GAP = Permission(
    "medical_screening.approve_gap",
    "Allow more than 13 months between an entry screening and the first annual",
    PermissionCategory.COMPLIANCE,
)

# Scheduling
SCHEDULING_VIEW = Permission(
    "scheduling.view", "View schedules", PermissionCategory.SCHEDULING
)
SCHEDULING_MANAGE = Permission(
    "scheduling.manage", "Manage schedules", PermissionCategory.SCHEDULING
)
SCHEDULING_ASSIGN = Permission(
    "scheduling.assign", "Assign members to shifts", PermissionCategory.SCHEDULING
)
# Owner decision, 2026-12-12: the outreach manager fills the volunteer signup
# sheets they open and nothing else. ``scheduling.assign`` reaches every shift,
# duty shifts included, so the sheet-only authority is its own grant. It is
# honoured only where ``Shift.is_outreach`` is set; ``scheduling.assign`` covers
# it everywhere.
SCHEDULING_ASSIGN_OUTREACH = Permission(
    "scheduling.assign_outreach",
    "Assign members to community outreach signup sheets",
    PermissionCategory.SCHEDULING,
)
SCHEDULING_SWAP = Permission(
    "scheduling.swap", "Request and manage shift swaps", PermissionCategory.SCHEDULING
)
SCHEDULING_REPORT = Permission(
    "scheduling.report",
    "View shift reports and analytics",
    PermissionCategory.SCHEDULING,
)

# Inventory — gear, uniforms and everything else on the one catalog
INVENTORY_VIEW = Permission(
    "inventory.view", "View gear, uniforms and equipment", PermissionCategory.INVENTORY
)
INVENTORY_MANAGE = Permission(
    "inventory.manage",
    "Manage gear, uniforms and equipment",
    PermissionCategory.INVENTORY,
)

# Inventory — medical supplies.
#
# A separate domain so a department can appoint an EMS supply officer without
# handing over the uniform closet, and vice versa. These are additive: the
# broad ``inventory.manage`` still covers medical stock, so a department
# running everything through one quartermaster is unaffected, and every
# medical route accepts either. ``inventory.*`` continues to grant all of it.
INVENTORY_VIEW_MEDICAL = Permission(
    "inventory.view_medical",
    "View medical supplies",
    PermissionCategory.INVENTORY,
)
INVENTORY_MANAGE_MEDICAL = Permission(
    "inventory.manage_medical",
    "Manage medical supplies, stock lots, and expiration tracking",
    PermissionCategory.INVENTORY,
)

# Inventory — apparatus equipment checklists.
#
# A checklist is a list of inventory items: ``check_template_items`` carries an
# ``inventory_item_id`` into the catalog and ``check_item_deployed_lots``
# snapshots ``inventory_lots``, so the grants live with the stock they describe
# rather than with the shift somebody happens to walk them on. Renamed here from
# ``equipment_check.*`` — see ``LEGACY_PERMISSION_ALIASES`` for the stored rows
# the rename has to keep honouring.
#
# Being in the inventory namespace, these are granted by the ``inventory.*``
# module wildcard, exactly as ``view_medical``/``manage_medical`` above are.
INVENTORY_CHECK_VIEW = Permission(
    "inventory.check_view",
    "View equipment check templates and results",
    PermissionCategory.INVENTORY,
)
INVENTORY_CHECK_MANAGE = Permission(
    "inventory.check_manage",
    "Create and edit equipment check templates",
    PermissionCategory.INVENTORY,
)
INVENTORY_CHECK_SUBMIT = Permission(
    "inventory.check_submit",
    "Submit equipment checks on shifts",
    PermissionCategory.INVENTORY,
)

# Inventory — self-service checkout kiosk (NFC phase 4b).
#
# Opening kiosk mode on a shared tablet, where members check loaner gear out
# and back in themselves by tapping their ID card and then the item's tag.
# Seeded to no position: a department decides who may run a kiosk. The
# ``inventory.*`` module wildcard grants it, like every inventory permission.
INVENTORY_KIOSK = Permission(
    "inventory.kiosk",
    "Open self-service checkout kiosk mode",
    PermissionCategory.INVENTORY,
)

# Storefront (optional department store that sits alongside logistics)
STOREFRONT_VIEW = Permission(
    "storefront.view",
    "Browse the department store and track your own orders",
    PermissionCategory.INVENTORY,
)
STOREFRONT_ORDER = Permission(
    "storefront.order",
    "Place store orders",
    PermissionCategory.INVENTORY,
)
STOREFRONT_MANAGE = Permission(
    "storefront.manage",
    "Manage the store catalog, order windows, orders, and payments",
    PermissionCategory.INVENTORY,
)

# Meetings
MEETINGS_VIEW = Permission(
    "meetings.view", "View meetings", PermissionCategory.MEETINGS
)
MEETINGS_MANAGE = Permission(
    "meetings.manage", "Manage meetings", PermissionCategory.MEETINGS
)

# Elections
ELECTIONS_VIEW = Permission(
    "elections.view", "View elections", PermissionCategory.ELECTIONS
)
ELECTIONS_MANAGE = Permission(
    "elections.manage", "Manage elections", PermissionCategory.ELECTIONS
)

# Fundraising
FUNDRAISING_VIEW = Permission(
    "fundraising.view", "View fundraising data", PermissionCategory.FUNDRAISING
)
FUNDRAISING_MANAGE = Permission(
    "fundraising.manage", "Manage fundraising", PermissionCategory.FUNDRAISING
)

# Audit
AUDIT_VIEW = Permission("audit.view", "View audit logs", PermissionCategory.AUDIT)
AUDIT_EXPORT = Permission("audit.export", "Export audit logs", PermissionCategory.AUDIT)
# Diagnostic error-log management (clearing the ErrorLog table). NOTE: this
# does NOT grant deletion of the tamper-evident AuditLog trail, which is
# append-only by design (no deletion path exists; entries are checkpointed and
# retained per HIPAA_AUDIT_RETENTION_DAYS, never purged). Kept anti-forensics
# sensitive and gated more strongly than read/export.
AUDIT_MANAGE = Permission(
    "audit.manage", "Manage and clear diagnostic error logs", PermissionCategory.AUDIT
)

# Events
EVENTS_VIEW = Permission("events.view", "View events", PermissionCategory.EVENTS)
EVENTS_CREATE = Permission("events.create", "Create events", PermissionCategory.EVENTS)
EVENTS_EDIT = Permission("events.edit", "Edit events", PermissionCategory.EVENTS)
EVENTS_DELETE = Permission("events.delete", "Delete events", PermissionCategory.EVENTS)
EVENTS_MANAGE = Permission(
    "events.manage", "Manage all events", PermissionCategory.EVENTS
)
# Reopening a finalized event unlocks attendance that already fed admin hours,
# training records and compliance totals, so it is deliberately NOT part of
# events.manage. That grant reaches nine default roles — public outreach and
# communications among them — and the point of the lock is that the organizer
# who closed the event cannot quietly reopen it to change the numbers. Granted
# by default to the chief ranks and the president only; an organization that
# wants it elsewhere adds it in the role editor.
EVENTS_REOPEN_ATTENDANCE = Permission(
    "events.reopen_attendance",
    "Reopen finalized event attendance",
    PermissionCategory.EVENTS,
)

# Apparatus events: community outreach that rolls an apparatus with a named
# crew (a Santamobile run, a parade) but is not a shift. Its own namespace
# rather than events.*, because a seat behind the wheel carries an EVOC rule
# and the hours go to Admin Hours, never to shift records. Every seeded list
# granting events.manage grants the manage half, except the administrative
# aides, who run no crews, and every list granting events.view grants the
# signup half; tests/test_apparatus_event_grants.py
# holds that pairing, and migration 3f8a1c6e2b94 applies it to stored rows.
APPARATUS_EVENTS_SIGNUP = Permission(
    "apparatus_events.signup",
    "Sign up for crew seats on apparatus events",
    PermissionCategory.EVENTS,
)
APPARATUS_EVENTS_MANAGE = Permission(
    "apparatus_events.manage",
    "Manage apparatus event templates, nights and crew assignments",
    PermissionCategory.EVENTS,
)

# Community risk reduction (owner decisions, 2026-11-22). Recording an activity
# is granted to every seeded list holding events.manage and to the Community
# Outreach Team; seeing a resident's address and contact is narrower, the
# Community Outreach Manager and above (the chiefs and the president).
# tests/test_crr_grants.py holds both, and migration 5c2e8a417d90 applies them
# to stored rows.
CRR_RECORD = Permission(
    "crr.record",
    "Record community risk reduction activities and see the activity log",
    PermissionCategory.EVENTS,
)
CRR_VIEW_CONTACT = Permission(
    "crr.view_contact",
    "View the resident address and contact details on CRR activities",
    PermissionCategory.EVENTS,
)
# Juvenile firesetter intervention (owner decisions, 2026-11-29). Its records
# concern minors, so it is a module of its own -- `events.*` does not reach it,
# only `*` does -- held by the seeded Youth Firesetter Interventionist position
# and the Chief, and by nobody else unless a department grants it.
# tests/test_youth_firesetter_grants.py holds the set, and migration
# 7e4b1c9d2a63 applies it to stored rows.
YOUTH_FIRESETTER_MANAGE = Permission(
    "youth_firesetter.manage",
    "Record and view juvenile firesetter intervention cases",
    PermissionCategory.EVENTS,
)

# Locations
LOCATIONS_VIEW = Permission(
    "locations.view", "View locations", PermissionCategory.LOCATIONS
)
LOCATIONS_CREATE = Permission(
    "locations.create", "Create locations", PermissionCategory.LOCATIONS
)
LOCATIONS_EDIT = Permission(
    "locations.edit", "Edit locations", PermissionCategory.LOCATIONS
)
LOCATIONS_DELETE = Permission(
    "locations.delete", "Delete locations", PermissionCategory.LOCATIONS
)
LOCATIONS_MANAGE = Permission(
    "locations.manage", "Manage all locations", PermissionCategory.LOCATIONS
)
# Writing a room's NFC tag happens entirely on the officer's phone — the tag
# carries /locations/<id>/check-in, which holds no secret, and nothing reaches
# the server. This grant decides who the app offers the writer to, so tags
# go up under the officers accountable for the room; it cannot stop a generic
# NFC app from writing the same link, and need not, because the member who
# taps it still signs in and the event's own check-in rules still apply.
LOCATIONS_MANAGE_NFC_TAGS = Permission(
    "locations.manage_nfc_tags",
    "Write NFC check-in tags for rooms",
    PermissionCategory.LOCATIONS,
)

# Forms
FORMS_VIEW = Permission(
    "forms.view", "View forms and submissions", PermissionCategory.FORMS
)
FORMS_MANAGE = Permission(
    "forms.manage", "Create, edit, and manage forms", PermissionCategory.FORMS
)
# Answers to form fields marked Sensitive. Deliberately outside the `forms.`
# namespace: the onboarding wizard's Forms "manage" checkbox writes `forms.*`,
# and a module wildcard matches every action under its prefix, so a
# `forms.view_sensitive` would reach every forms manager. No position is
# seeded with this grant and no checkbox writes `sensitive_answers.*`, so out
# of the box only the global `*` (System Owner) holds it; anyone else is
# granted it by hand.
SENSITIVE_ANSWERS_VIEW = Permission(
    "sensitive_answers.view",
    "View answers to form fields marked Sensitive",
    PermissionCategory.FORMS,
)

# Admin
ADMIN_ACCESS = Permission(
    "admin.access", "Full administrative access", PermissionCategory.ADMIN
)
# Triggering a background task runs it for EVERY organization (all-org sweep),
# so this is intentionally granted to no default role — only the wildcard
# "System Owner" (it_manager) matches it. Keeps a single-org admin from firing
# platform-wide side effects.
SYSTEM_RUN_TASKS = Permission(
    "system.run_tasks",
    "Trigger platform-wide background tasks",
    PermissionCategory.ADMIN,
)
# The saved link domain decides where every emailed link — password resets and
# ballots included — sends its recipient, for the whole deployment. Granted to
# no default role: only the wildcard "System Owner" (it_manager) matches it, and
# a chief who wants to delegate it grants it to a position explicitly.
SYSTEM_MANAGE_LINK_DOMAIN = Permission(
    "system.manage_link_domain",
    "Change the address links in outgoing email use",
    PermissionCategory.ADMIN,
)
# The mail server receives every password-reset link and ballot the department
# sends, so whoever chooses it can read them and sign in as somebody with more
# access. Held by no default role but the wildcard one (owner decision,
# 2026-12-27); settings.manage still covers the sender name and the on/off
# switch.
SYSTEM_MANAGE_MAIL_SERVER = Permission(
    "system.manage_mail_server",
    "Change the mail server or account that sends the department's email",
    PermissionCategory.ADMIN,
)
# A station lets other people's sign-ins onto a screen, so choosing which screens
# are stations, and what each can open, is the IT Manager's (owner decision,
# 2026-12-29). Held by no default role but the wildcard one.
SYSTEM_MANAGE_STATIONS = Permission(
    "system.manage_stations",
    "Set up shared stations and choose what each can open",
    PermissionCategory.ADMIN,
)

# Minutes
MINUTES_VIEW = Permission(
    "minutes.view", "View meeting minutes", PermissionCategory.MINUTES
)
MINUTES_MANAGE = Permission(
    "minutes.manage",
    "Create, edit, and manage meeting minutes",
    PermissionCategory.MINUTES,
)

# Documents
DOCUMENTS_VIEW = Permission(
    "documents.view", "View documents", PermissionCategory.DOCUMENTS
)
DOCUMENTS_MANAGE = Permission(
    "documents.manage", "Manage documents and folders", PermissionCategory.DOCUMENTS
)

# Apparatus
APPARATUS_VIEW = Permission(
    "apparatus.view",
    "View apparatus and fleet information",
    PermissionCategory.APPARATUS,
)
APPARATUS_CREATE = Permission(
    "apparatus.create", "Create new apparatus records", PermissionCategory.APPARATUS
)
APPARATUS_EDIT = Permission(
    "apparatus.edit", "Edit apparatus records", PermissionCategory.APPARATUS
)
APPARATUS_DELETE = Permission(
    "apparatus.delete", "Delete apparatus records", PermissionCategory.APPARATUS
)
APPARATUS_MAINTENANCE = Permission(
    "apparatus.maintenance",
    "Log and manage maintenance records",
    PermissionCategory.APPARATUS,
)
APPARATUS_MANAGE = Permission(
    "apparatus.manage",
    "Full apparatus and fleet management",
    PermissionCategory.APPARATUS,
)
# Deliberately separate from apparatus.manage and scheduling.assign. Approving
# a waiver of the EVOC driving requirement puts an uncertified member behind
# the wheel of an apparatus; that is a chief's call, not something every
# officer who can edit the fleet or fill a roster should be able to sign off.
APPARATUS_APPROVE_DRIVER_EXCEPTION = Permission(
    "apparatus.approve_driver_exception",
    "Approve exceptions to the EVOC driving requirement",
    PermissionCategory.APPARATUS,
)
# The apparatus counterpart of locations.manage_nfc_tags, and client-side for
# the same reason: the tag carries /scheduling/checkin?apparatus=<id>. Kept
# apart from apparatus.manage because the Apparatus Officer writes the truck's
# tags without holding full fleet management, and from scheduling.manage
# because filling a roster is not the same job as fitting out the rig.
APPARATUS_MANAGE_NFC_TAGS = Permission(
    "apparatus.manage_nfc_tags",
    "Write NFC shift check-in tags for apparatus",
    PermissionCategory.APPARATUS,
)

# Facilities
FACILITIES_VIEW = Permission(
    "facilities.view", "View facilities and buildings", PermissionCategory.FACILITIES
)
# Read-only access to the restricted facility families (access keys/codes,
# utility accounts, capital-project budgets, insurance, occupants) for
# ranks that need facility knowledge without facility write access.
FACILITIES_VIEW_SENSITIVE = Permission(
    "facilities.view_sensitive",
    "View sensitive facility data (access codes, utility accounts, "
    "insurance, budgets, occupants)",
    PermissionCategory.FACILITIES,
)
FACILITIES_CREATE = Permission(
    "facilities.create", "Create new facility records", PermissionCategory.FACILITIES
)
FACILITIES_EDIT = Permission(
    "facilities.edit", "Edit facility records", PermissionCategory.FACILITIES
)
FACILITIES_DELETE = Permission(
    "facilities.delete", "Delete facility records", PermissionCategory.FACILITIES
)
FACILITIES_MAINTENANCE = Permission(
    "facilities.maintenance",
    "Log and manage facility maintenance",
    PermissionCategory.FACILITIES,
)
FACILITIES_MANAGE = Permission(
    "facilities.manage", "Full facility management", PermissionCategory.FACILITIES
)

# Analytics
ANALYTICS_VIEW = Permission(
    "analytics.view", "View analytics and dashboards", PermissionCategory.ANALYTICS
)

# Integrations
INTEGRATIONS_MANAGE = Permission(
    "integrations.manage",
    "Manage third-party integrations",
    PermissionCategory.INTEGRATIONS,
)
# Deliberately not part of ``integrations.manage``: the MCP service key acts
# for the whole department, so issuing one is an IT-administrator decision.
# Only the wildcard-holding ``it_manager`` position has it by default; a chief
# who wants to delegate it grants it to a position explicitly.
INTEGRATIONS_MCP_KEYS = Permission(
    "integrations.mcp_keys",
    "Issue and revoke Claude MCP service keys",
    PermissionCategory.INTEGRATIONS,
)
# Bringing a previous system's history in writes years of shifts, attendance
# and calls across every member in one pass, and creates archived member
# records for people the department no longer has. Granted to no default role:
# only the wildcard-holding ``it_manager`` System Owner has it, because the
# owner decided the IT administrator runs an import (2026-11-04). A chief who
# wants to delegate it grants it to a position explicitly.
INTEGRATIONS_HISTORICAL_IMPORT = Permission(
    "integrations.historical_import",
    "Import historical hours from a previous system",
    PermissionCategory.INTEGRATIONS,
)

# Notifications
NOTIFICATIONS_VIEW = Permission(
    "notifications.view", "View notifications", PermissionCategory.NOTIFICATIONS
)
NOTIFICATIONS_MANAGE = Permission(
    "notifications.manage",
    "Manage notification rules",
    PermissionCategory.NOTIFICATIONS,
)

# Suggestion boxes. Configuring a box (its reviewers, anonymity rule and
# follow-up setting) is deliberately separate from reading it: only a box's
# own reviewers read its submissions, so this grant alone discloses nothing a
# complaint box receives.
SUGGESTIONS_MANAGE = Permission(
    "suggestions.manage",
    "Create and configure suggestion boxes and their reviewers",
    PermissionCategory.SUGGESTIONS,
)

# Link shortener. A short link on the department's own address is trusted by
# whoever receives it, so pointing one somewhere is its own grant and is not
# given to every member; reading the click counts is the lesser one.
LINKS_VIEW = Permission(
    "links.view",
    "View the department's short links and their click counts",
    PermissionCategory.LINKS,
)
LINKS_MANAGE = Permission(
    "links.manage",
    "Create, change and delete short links",
    PermissionCategory.LINKS,
)

# Reports
REPORTS_VIEW = Permission(
    "reports.view", "View and generate reports", PermissionCategory.REPORTS
)
# Creating/editing/deleting saved-report definitions (incl. email recipients)
# is a mutation and must be gated separately from read/generate access.
REPORTS_MANAGE = Permission(
    "reports.manage",
    "Create, edit, and delete saved reports",
    PermissionCategory.REPORTS,
)

# Member performance evaluations
#
# Only the grants something reads are registered (CLAUDE.md pitfall #19).
#
# There is no ``view_own``. A member reaches their own evaluations on
# authentication alone, as with their own notifications: the member signs or
# refuses the acknowledgement and may file a written response, so a grant a
# department could withdraw would let it withhold a record the member is
# entitled to see.
EVALUATIONS_CONFIGURE = Permission(
    "evaluations.configure",
    "Build evaluation templates and their workflows",
    PermissionCategory.EVALUATIONS,
)
EVALUATIONS_MANAGE = Permission(
    "evaluations.manage",
    "Open and close evaluation review periods",
    PermissionCategory.EVALUATIONS,
)
EVALUATIONS_CONDUCT = Permission(
    "evaluations.conduct",
    "Evaluate members as their assigned evaluator",
    PermissionCategory.EVALUATIONS,
)
EVALUATIONS_VIEW_ALL = Permission(
    "evaluations.view_all",
    "View every member's evaluations and record that calibration is complete",
    PermissionCategory.EVALUATIONS,
)
# Removing a personnel record. Kept apart from ``manage`` so running the
# review process does not carry the power to erase its results; a deletion
# always leaves a record with its reason on the member's history.
EVALUATIONS_DELETE = Permission(
    "evaluations.delete",
    "Delete an evaluation, with a reason kept on the member's history",
    PermissionCategory.EVALUATIONS,
)

# Members (additional)
#
# Despite the name, this does NOT gate creating a member: POST /users requires
# users.create, and the prospect-transfer path that also mints a User row
# requires members.manage or prospective_members.manage. members.create is
# enforced only on the prospect pipeline (POST /prospects and
# /prospects/check-existing). The description said "Create new members", and the
# members admin hub gated its Add Member and Import tabs on it for exactly that
# reason -- the tabs post to POST /users, so they were reading the name rather
# than the enforcement (corrected 2026-09-06). Renaming it to match would be a
# breaking config change for any department that granted it, so the description
# is what moved.
MEMBERS_CREATE = Permission(
    "members.create",
    "Add prospective members to the recruitment pipeline",
    PermissionCategory.MEMBERS,
)

# Training (additional)
TRAINING_VIEW_ALL = Permission(
    "training.view_all",
    "View all training records across organization",
    PermissionCategory.TRAINING,
)
# Department-wide shift-report analytics: every officer's reports summed, a
# per-trainee table and the monthly trend. Split from training.manage
# (2026-10-04) because every company officer holds that to file reports, and
# the department's totals are a leadership view, not a line officer's.
TRAINING_VIEW_ANALYTICS = Permission(
    "training.view_analytics",
    "View department-wide shift report analytics",
    PermissionCategory.TRAINING,
)


# Admin Hours
ADMIN_HOURS_VIEW = Permission(
    "admin_hours.view", "View own admin hours", PermissionCategory.ADMIN_HOURS
)
ADMIN_HOURS_LOG = Permission(
    "admin_hours.log",
    "Log admin hours (clock in/out, manual entry)",
    PermissionCategory.ADMIN_HOURS,
)
ADMIN_HOURS_MANAGE = Permission(
    "admin_hours.manage",
    "Manage admin hours categories, approve/reject entries, view all members",
    PermissionCategory.ADMIN_HOURS,
)

# Finance
FINANCE_VIEW = Permission(
    "finance.view", "View financial data and budgets", PermissionCategory.FINANCE
)
FINANCE_MANAGE = Permission(
    "finance.manage",
    "Manage budgets, fiscal years, categories, and process payments",
    PermissionCategory.FINANCE,
)
FINANCE_APPROVE = Permission(
    "finance.approve",
    "Approve purchase requests, expenses, and check requests",
    PermissionCategory.FINANCE,
)
FINANCE_CONFIGURE_APPROVALS = Permission(
    "finance.configure_approvals",
    "Manage approval chains and routing configuration",
    PermissionCategory.FINANCE,
)
# Senior leadership's part in adopting next year's budget: adjusting the
# amounts the Treasurer decided while a draft year is in leadership review.
# Seeded to no position; a department grants it to the positions that sit in
# that review (typically the President and the Chief).
FINANCE_BUDGET_REVIEW = Permission(
    "finance.budget_review",
    "Adjust next year's budget requests during leadership review",
    PermissionCategory.FINANCE,
)
# The member-side grant. It opens the requester's own purchase requests,
# expense reports and check requests and nothing else: the list and detail
# endpoints confine a holder without finance.view/finance.manage to records
# they raised, and the budget pages stay finance.view.
FINANCE_REQUEST = Permission(
    "finance.request",
    "Create, submit and track your own purchase requests, expense reports "
    "and check requests",
    PermissionCategory.FINANCE,
)

# ============================================
# History Permissions
# ============================================

# Published history needs no permission at all: any signed-in member of a
# department with the module on reads what is published to members. These
# gate the archive behind publication — the drafts, the research, and the act
# of putting something in front of the department or the public.
HISTORY_VIEW = Permission(
    "history.view",
    "View unpublished history records, research and change history",
    PermissionCategory.HISTORY,
)
HISTORY_MANAGE = Permission(
    "history.manage",
    "Create and edit history records, the title list and the clearance list",
    PermissionCategory.HISTORY,
)
HISTORY_PUBLISH = Permission(
    "history.publish",
    "Publish history records to the department and the public",
    PermissionCategory.HISTORY,
)

# ============================================
# All Permissions Registry
# ============================================

ALL_PERMISSIONS: list[Permission] = [
    # Users & Members
    USERS_VIEW,
    USERS_CREATE,
    USERS_EDIT,
    USERS_DELETE,
    USERS_VIEW_CONTACT,
    USERS_VIEW_CONSENTS,
    USERS_UPDATE_POSITIONS,
    MEMBERS_VIEW,
    MEMBERS_MANAGE,
    MEMBERS_ASSIGN_POSITIONS,
    MEMBERS_MANAGE_ID_CARDS,
    MEMBERS_CHECK_IN,
    MEMBERS_CONFIRM_CLEARANCE,
    # Positions
    POSITIONS_VIEW,
    POSITIONS_CREATE,
    POSITIONS_EDIT,
    POSITIONS_UPDATE,
    POSITIONS_DELETE,
    POSITIONS_MANAGE_PERMISSIONS,
    # Organization & Settings
    ORGANIZATION_VIEW,
    ORGANIZATION_EDIT,
    ORGANIZATION_UPDATE_SETTINGS,
    ORGANIZATION_TEMPLATE_MANAGE,
    SETTINGS_VIEW,
    SETTINGS_EDIT,
    SETTINGS_MANAGE,
    SECURITY_MANAGE,
    SECURITY_KIOSK_SESSION,
    SETTINGS_MANAGE_CONTACT_VISIBILITY,
    # Legal documents (governance)
    LEGAL_PROPOSE,
    LEGAL_PUBLISH,
    # Organizational chart (governance)
    ORG_CHART_MANAGE,
    # Modules
    TRAINING_VIEW,
    TRAINING_MANAGE,
    TRAINING_CONFIGURE,
    COMPLIANCE_VIEW,
    COMPLIANCE_MANAGE,
    MEDICAL_SCREENING_VIEW,
    MEDICAL_SCREENING_VIEW_DETAILS,
    MEDICAL_SCREENING_MANAGE,
    MEDICAL_SCREENING_APPROVE_GAP,
    SCHEDULING_VIEW,
    SCHEDULING_MANAGE,
    SCHEDULING_ASSIGN,
    SCHEDULING_ASSIGN_OUTREACH,
    SCHEDULING_SWAP,
    SCHEDULING_REPORT,
    INVENTORY_VIEW,
    INVENTORY_MANAGE,
    INVENTORY_VIEW_MEDICAL,
    INVENTORY_MANAGE_MEDICAL,
    INVENTORY_CHECK_VIEW,
    INVENTORY_CHECK_MANAGE,
    INVENTORY_CHECK_SUBMIT,
    INVENTORY_KIOSK,
    STOREFRONT_VIEW,
    STOREFRONT_ORDER,
    STOREFRONT_MANAGE,
    MEETINGS_VIEW,
    MEETINGS_MANAGE,
    ELECTIONS_VIEW,
    ELECTIONS_MANAGE,
    FUNDRAISING_VIEW,
    FUNDRAISING_MANAGE,
    AUDIT_VIEW,
    AUDIT_EXPORT,
    AUDIT_MANAGE,
    # Events
    EVENTS_VIEW,
    EVENTS_CREATE,
    EVENTS_EDIT,
    EVENTS_DELETE,
    EVENTS_MANAGE,
    EVENTS_REOPEN_ATTENDANCE,
    APPARATUS_EVENTS_SIGNUP,
    APPARATUS_EVENTS_MANAGE,
    CRR_RECORD,
    CRR_VIEW_CONTACT,
    YOUTH_FIRESETTER_MANAGE,
    # Locations
    LOCATIONS_VIEW,
    LOCATIONS_CREATE,
    LOCATIONS_EDIT,
    LOCATIONS_DELETE,
    LOCATIONS_MANAGE,
    LOCATIONS_MANAGE_NFC_TAGS,
    # Forms
    FORMS_VIEW,
    FORMS_MANAGE,
    SENSITIVE_ANSWERS_VIEW,
    # Admin
    ADMIN_ACCESS,
    SYSTEM_RUN_TASKS,
    SYSTEM_MANAGE_LINK_DOMAIN,
    SYSTEM_MANAGE_MAIL_SERVER,
    SYSTEM_MANAGE_STATIONS,
    # Minutes
    MINUTES_VIEW,
    MINUTES_MANAGE,
    # Documents
    DOCUMENTS_VIEW,
    DOCUMENTS_MANAGE,
    # Apparatus
    APPARATUS_VIEW,
    APPARATUS_CREATE,
    APPARATUS_EDIT,
    APPARATUS_DELETE,
    APPARATUS_MAINTENANCE,
    APPARATUS_MANAGE,
    APPARATUS_APPROVE_DRIVER_EXCEPTION,
    APPARATUS_MANAGE_NFC_TAGS,
    # Facilities
    FACILITIES_VIEW,
    FACILITIES_VIEW_SENSITIVE,
    FACILITIES_CREATE,
    FACILITIES_EDIT,
    FACILITIES_DELETE,
    FACILITIES_MAINTENANCE,
    FACILITIES_MANAGE,
    # Analytics
    ANALYTICS_VIEW,
    # Integrations
    INTEGRATIONS_MANAGE,
    INTEGRATIONS_MCP_KEYS,
    INTEGRATIONS_HISTORICAL_IMPORT,
    # Notifications
    NOTIFICATIONS_VIEW,
    NOTIFICATIONS_MANAGE,
    # Suggestion boxes
    SUGGESTIONS_MANAGE,
    # Link shortener
    LINKS_VIEW,
    LINKS_MANAGE,
    # Reports
    REPORTS_VIEW,
    REPORTS_MANAGE,
    # Member performance evaluations
    EVALUATIONS_CONFIGURE,
    EVALUATIONS_MANAGE,
    EVALUATIONS_CONDUCT,
    EVALUATIONS_VIEW_ALL,
    EVALUATIONS_DELETE,
    # Members (additional)
    MEMBERS_CREATE,
    # Training (additional)
    TRAINING_VIEW_ALL,
    TRAINING_VIEW_ANALYTICS,
    # Admin Hours
    ADMIN_HOURS_VIEW,
    ADMIN_HOURS_LOG,
    ADMIN_HOURS_MANAGE,
    # Finance
    FINANCE_VIEW,
    FINANCE_MANAGE,
    FINANCE_APPROVE,
    FINANCE_CONFIGURE_APPROVALS,
    FINANCE_REQUEST,
    FINANCE_BUDGET_REVIEW,
    # History
    HISTORY_VIEW,
    HISTORY_MANAGE,
    HISTORY_PUBLISH,
    # Prospective Members
    PROSPECTIVE_MEMBERS_VIEW,
    PROSPECTIVE_MEMBERS_MANAGE,
    PROSPECTIVE_MEMBERS_VIEW_ALL,
]


def get_all_permissions() -> list[str]:
    """Get list of all permission names"""
    return [p.name for p in ALL_PERMISSIONS]


# ── What the setup wizard's module checkboxes actually grant ──────────────
#
# The wizard's Positions step shows two checkboxes — View and Manage — for each
# module in the frontend registry, and its ids are *module settings* keys: the
# same strings ``Organization.settings.modules`` stores. For most modules that
# key is also the permission prefix, so the boxes mean ``{id}.view`` and
# ``{id}.manage`` (plus the ``{id}.*`` wildcard, which is what actually carries
# a module's action grants). Four modules are not that shape, and every one of
# them wrote permissions no endpoint has ever read:
#
#   medical_supplies  Stored under its own settings key, gated by
#                     ``inventory.view_medical`` / ``inventory.manage_medical``.
#                     A position given Manage here held ``medical_supplies.*``,
#                     which no route checks, and the navigation entry — gated on
#                     ``view_medical`` — never appeared. The EMS supply officer
#                     could not open the module the department had just enabled.
#   mobile            The PWA has no permission gate at all.
#   integrations      There is no read-only console; every route requires
#                     ``integrations.manage``.
#   positions         The manage tier is ``positions.create`` / ``.edit`` /
#                     ``.delete`` / ``.manage_permissions``, reached through the
#                     wildcard. ``positions.manage`` does not exist.
#
# ``tests/test_module_checkbox_grants.py`` holds every entry, and every
# defaulted module, to permissions that exist.


class ModuleCheckboxTier(NamedTuple):
    """One checkbox on the setup wizard's position editor.

    ``grants`` is everything ticking the box writes. ``defining`` is the single
    permission whose presence means the box is ticked — which is not the same
    question, because Manage writes both ``{module}.manage`` and the
    ``{module}.*`` wildcard while a seeded position may hold either one alone.

    ``defining`` is ``None`` for a tier the app has no permission for. The
    wizard does not render that checkbox: a box that cannot grant anything is a
    promise the app will not keep.
    """

    grants: tuple[str, ...]
    defining: str | None


_NO_TIER = ModuleCheckboxTier((), None)

_MODULE_CHECKBOX_GRANTS: dict[str, dict[str, ModuleCheckboxTier]] = {
    "medical_supplies": {
        "view": ModuleCheckboxTier(
            ("inventory.view_medical",), "inventory.view_medical"
        ),
        # Manage does not imply view here: the route and the navigation entry
        # both gate on view_medical, and there is no manage-implies-view rule.
        "manage": ModuleCheckboxTier(
            ("inventory.view_medical", "inventory.manage_medical"),
            "inventory.manage_medical",
        ),
    },
    "mobile": {"view": _NO_TIER, "manage": _NO_TIER},
    # Public Information is offered during setup (owner decision 2026-11-01,
    # W01-24) but has no permissions of its own: its admin screens require
    # settings.manage and its pages are public. A row would write grants
    # nothing reads, so it has none.
    "public_info": {"view": _NO_TIER, "manage": _NO_TIER},
    "integrations": {
        "view": _NO_TIER,
        "manage": ModuleCheckboxTier(("integrations.manage",), "integrations.manage"),
    },
    "positions": {
        "view": ModuleCheckboxTier(("positions.view",), "positions.view"),
        "manage": ModuleCheckboxTier(("positions.*",), "positions.*"),
    },
}


def module_checkbox_tier(module_id: str, action: str) -> ModuleCheckboxTier:
    """One module checkbox, as the wizard and the save handler both read it.

    ``action`` is ``"view"`` or ``"manage"``. Defaults to the module's own
    prefix, which is right for every module whose settings key and permission
    prefix are the same string.
    """
    override = _MODULE_CHECKBOX_GRANTS.get(module_id)
    if override is not None:
        return override[action]
    if action == "manage":
        return ModuleCheckboxTier(
            (f"{module_id}.manage", f"{module_id}.*"), f"{module_id}.manage"
        )
    return ModuleCheckboxTier((f"{module_id}.view",), f"{module_id}.view")


def module_checkbox_grants(module_id: str, action: str) -> tuple[str, ...]:
    """The permissions ticking one module checkbox writes."""
    return module_checkbox_tier(module_id, action).grants


def module_checkbox_offered(module_id: str, action: str) -> bool:
    """Whether the wizard shows this module's View or Manage checkbox."""
    return module_checkbox_tier(module_id, action).defining is not None


def module_checkbox_is_held(module_id: str, action: str, granted: set[str]) -> bool:
    """Whether a granted set already says what this checkbox says.

    A module wildcard satisfies both of its tiers, which is what lets a
    position seeded with ``training.*`` present as ticked rather than as an
    administrator having cleared both boxes.
    """
    tier = module_checkbox_tier(module_id, action)
    if tier.defining is None:
        return False
    if "*" in granted or tier.defining in granted:
        return True
    prefix = tier.defining.partition(".")[0]
    return f"{prefix}.*" in granted


#: A checkbox tier that a *different* module's checkbox also confers, because
#: the routes behind it accept that module's grant as well as their own.
#:
#: Medical Supplies is the only one, and it is not a quirk of the wizard: every
#: route in ``api/v1/endpoints/medical_supplies.py`` is gated
#: ``require_permission("inventory.view_medical", "inventory.view")`` or the
#: manage pair, which is an OR. So the broad Inventory grant opens the module
#: on its own -- and every seeded position down to ``member`` carries
#: ``inventory.view``, while ``facilities_manager`` carries
#: ``inventory.manage`` with no medical grant at all.
#:
#: The editor showed those positions an unticked Medical Supplies box, which
#: was a claim that they could not reach the module. Reporting it instead is
#: the whole of what this map does: it changes no grant and no route. Unticking
#: could not revoke the access anyway -- that would mean taking Inventory away
#: -- so the box is shown ticked and not editable while Inventory confers it.
#:
#: ``tests/test_module_checkbox_grants.py`` reads the medical endpoints and
#: fails if a route stops accepting the broad grant, or if one starts.
_CHECKBOX_CONFERRED_BY: dict[str, dict[str, tuple[str, str]]] = {
    "medical_supplies": {
        "view": ("inventory", "view"),
        "manage": ("inventory", "manage"),
    },
}


def module_checkbox_conferred_by(module_id: str, action: str) -> tuple[str, str] | None:
    """The other checkbox that also confers this one, as ``(module, action)``.

    ``None`` when nothing outside this module's own grants opens it, which is
    every row but Medical Supplies.
    """
    return _CHECKBOX_CONFERRED_BY.get(module_id, {}).get(action)


#: Permission -> the module checkbox that owns it, for the ones that are not
#: named after their own module. Built once; the reverse of the map above.
_PERMISSION_OWNER: dict[str, str] = {
    permission: module_id
    for module_id, tiers in _MODULE_CHECKBOX_GRANTS.items()
    for tier in tiers.values()
    for permission in tier.grants
    if not permission.startswith(f"{module_id}.")
}


def module_for_permission(permission: str) -> str:
    """Which module checkbox a stored permission belongs to.

    ``inventory.manage_medical`` belongs to the Medical Supplies row, not the
    Inventory one. Bucketing it by prefix meant that editing a position's
    Inventory boxes rebuilt the inventory grants from those two checkboxes and
    dropped the medical ones with them.
    """
    owner = _PERMISSION_OWNER.get(permission)
    if owner is not None:
        return owner
    return permission.partition(".")[0]


def permission_matches(required: str, granted: set[str]) -> bool:
    """
    Single source of truth for whether a granted permission set satisfies a
    required permission. Used by the HTTP dependency layer, the role service,
    and any admin-access checks so they cannot diverge.

    Matching levels:
    1. Global wildcard: ``"*"`` grants everything.
    2. Exact match: ``"settings.edit"`` matches ``"settings.edit"``.
    3. Module wildcard: ``"settings.*"`` matches any ``"settings.<action>"``.

    Retired permission names are resolved first, so a row written before a
    rename still authorizes. This is the choke point every server-side check
    reaches — the HTTP dependency layer, the role service and the admin
    checks — which is why the compatibility lives here rather than in each of
    the three places that assemble a granted set independently.
    """
    if "*" in granted:
        return True
    granted = expand_legacy_permissions(granted)
    if required in granted:
        return True
    if "." in required:
        module = required.split(".")[0]
        if f"{module}.*" in granted:
            return True
    return False


def permission_matches_any(required: Iterable[str], granted: set[str]) -> bool:
    """True if any one of the required permissions is satisfied (OR logic)."""
    return any(permission_matches(p, granted) for p in required)


def holds_duty(required: Iterable[str], granted: set[str]) -> bool:
    """True if ``granted`` names one of ``required`` without the global wildcard.

    Deciding who is *told* about work is not the same question as deciding who
    *may* do it. The IT Manager holds ``"*"`` so that nothing in the system is
    out of their reach, not because every officer's duty is theirs, and
    counting the wildcard put them on every low-stock alert, leave request and
    ballot report in the department (owner decision, 2026-12-15: officer email
    goes to the people who own the duty). Module wildcards (``"inventory.*"``)
    still count: a department grants one of those to give a position the whole
    module.
    """
    return permission_matches_any(required, set(granted) - {"*"})


_Candidate = TypeVar("_Candidate")


def pick_duty_holders(
    candidates: Iterable[_Candidate],
    required: Sequence[str],
    granted_of: Callable[[_Candidate], set[str]],
) -> list[_Candidate]:
    """The candidates who own a duty, for addressing officer email about it.

    Those who hold one of ``required`` by name (see :func:`holds_duty`). When
    nobody does, the wildcard holders instead, so a department that never gave
    the duty to anyone still hears about it rather than losing the email.
    """
    with_grants = [(candidate, granted_of(candidate)) for candidate in candidates]
    named = [c for c, granted in with_grants if holds_duty(required, granted)]
    if named:
        return named
    return [
        c for c, granted in with_grants if permission_matches_any(required, granted)
    ]


#: Read-only permissions whose action word does not contain ``view`` at all.
#:
#: The heuristic below reads the naming convention, and two grants in this
#: catalog do not follow it. Listing them by name is the only honest way to
#: classify them: there is no rule in ``scheduling.report`` that says "read",
#: and guessing from a substring would misfile the next write permission that
#: happens to contain a reading verb.
#:
#: Under-detecting a read is the direction that costs something:
#: ``permission_matches_any_write`` keeps only the entries it believes are
#: writes, so a read left out of this set is offered as proof of write
#: authority. Over-detecting only withholds a write from somebody who should
#: have had it, which fails closed. That asymmetry is why this set is
#: maintained explicitly and pinned by
#: ``tests/test_permission_read_write_tiers.py``.
_READ_ONLY_PERMISSION_EXCEPTIONS: frozenset[str] = frozenset(
    {
        "scheduling.report",  # "View shift reports and analytics"
    }
)


def is_read_only_permission(name: str) -> bool:
    """True if a permission's action names a read, not a write.

    The naming convention most permission families in this file follow:
    ``<module>.view`` / ``<module>.view_<detail>`` (e.g. ``users.view_contact``,
    ``facilities.view_sensitive``) read a resource; every other action
    (``create``, ``edit``, ``update``, ``delete``, ``manage``, ...) writes it.

    ``view`` is matched as a **word** in the action rather than as a prefix,
    because the convention also produces two-word actions on a nested
    resource: ``inventory.check_view`` is the read half of the equipment-check
    family and a prefix test filed it as a write. Anything the convention
    cannot express is named in ``_READ_ONLY_PERMISSION_EXCEPTIONS``.
    """
    action = name.rsplit(".", 1)[-1] if "." in name else name
    if name in _READ_ONLY_PERMISSION_EXCEPTIONS:
        return True
    return "view" in action.split("_")


def permission_matches_any_write(required: Iterable[str], granted: set[str]) -> bool:
    """Like ``permission_matches_any``, restricted to write-tier permissions.

    A caller can be *read*-admitted into a resource by holding any one of its
    required permissions, including a view-only one -- that is what
    ``permission_matches_any`` answers. Authorizing a *mutation* on that same
    resource is a different question: holding only the view-only permission
    must not be enough. Filtering ``required`` down to its non-view-only
    entries before matching turns the same required-permissions list into a
    write-authorization check without duplicating it.
    """
    write_tier = [p for p in required if not is_read_only_permission(p)]
    return permission_matches_any(write_tier, granted)


def get_permissions_by_category() -> dict[str, list[Permission]]:
    """Get permissions grouped by category"""
    categorized: dict[str, list[Permission]] = {}
    for permission in ALL_PERMISSIONS:
        category = permission.category.value
        if category not in categorized:
            categorized[category] = []
        categorized[category].append(permission)
    return categorized


def get_permission_details() -> list[dict[str, str]]:
    """Get permission details for API responses"""
    return [
        {"name": p.name, "description": p.description, "category": p.category.value}
        for p in ALL_PERMISSIONS
    ]


# ============================================
# Backward-compatible permission name aliases
# ============================================
# During migration, code that references the old "roles.*" permission
# names will still work via these aliases.  The canonical names are
# now "positions.*".

ROLES_VIEW = POSITIONS_VIEW
ROLES_CREATE = POSITIONS_CREATE
ROLES_EDIT = POSITIONS_EDIT
ROLES_UPDATE = POSITIONS_UPDATE
ROLES_DELETE = POSITIONS_DELETE
ROLES_MANAGE_PERMISSIONS = POSITIONS_MANAGE_PERMISSIONS
USERS_UPDATE_ROLES = USERS_UPDATE_POSITIONS
MEMBERS_ASSIGN_ROLES = MEMBERS_ASSIGN_POSITIONS


# Stored permission STRINGS that no longer exist, mapped to the ones that
# replaced them. The aliases above rename Python constants, which costs nothing
# because both names point at the same ``Permission``; this map exists because
# ``equipment_check.*`` was renamed to ``inventory.check_*`` as a *value*, and
# a value lives in ``positions.permissions`` JSON on every department's
# database.
#
# The rename migration rewrites those rows, but this map is what makes the
# rename safe regardless: a row the migration could not reach — a database
# restored from an older backup, a position created by an integration against
# the old vocabulary — keeps granting what its author intended instead of
# silently dropping to no access. Expanded in
# ``app.api.dependencies._collect_user_permissions``, the single point every
# permission check funnels through.
#
# ``equipment_check.*`` is the module wildcard, which ``permission_matches``
# can no longer resolve on its own: the module segment changed, so
# ``inventory.*`` is not something the old wildcard implies. It is listed
# explicitly and expands to all three grants.
LEGACY_PERMISSION_ALIASES: dict[str, tuple[str, ...]] = {
    "equipment_check.view": (INVENTORY_CHECK_VIEW.name,),
    "equipment_check.manage": (INVENTORY_CHECK_MANAGE.name,),
    "equipment_check.submit": (INVENTORY_CHECK_SUBMIT.name,),
    "equipment_check.*": (
        INVENTORY_CHECK_VIEW.name,
        INVENTORY_CHECK_MANAGE.name,
        INVENTORY_CHECK_SUBMIT.name,
    ),
}


_LEGACY_PERMISSION_KEYS = frozenset(LEGACY_PERMISSION_ALIASES)


def expand_legacy_permissions(granted: set[str]) -> set[str]:
    """Add the current name of any retired permission string in *granted*.

    Additive on purpose: the old string is left in place rather than swapped
    out, so a caller that reports a user's raw grants still shows what is
    actually stored.

    ``permission_matches`` calls this on every check, so the common case — a
    grant set with nothing retired in it — returns the original set after one
    intersection, without building a copy.
    """
    if not _LEGACY_PERMISSION_KEYS & granted:
        return granted
    expanded = set(granted)
    for legacy, replacements in LEGACY_PERMISSION_ALIASES.items():
        if legacy in granted:
            expanded.update(replacements)
    return expanded


#: Modules a ``<module>.*`` wildcard may name: the prefix of some catalog
#: permission, which is the same split ``permission_matches`` resolves a
#: wildcard by. A wildcard on any other prefix would be stored and grant
#: nothing.
_WILDCARD_MODULES = frozenset(p.name.partition(".")[0] for p in ALL_PERMISSIONS)

#: Longest list of rejected grants named in a validation message. The endpoint
#: layer's ``safe_error_detail`` replaces any message over 300 characters with
#: a generic one, so naming every stale grant on a large role would hide all of
#: them.
_INVALID_GRANTS_SHOWN = 5


def invalid_permission_grants(permissions: Iterable[str]) -> list[str]:
    """Return the entries of *permissions* that no permission check honours.

    A role may store more than catalog names: ``*`` (the System Owner role), a
    ``<module>.*`` wildcard (what the setup wizard's Manage checkbox writes)
    and a retired name from ``LEGACY_PERMISSION_ALIASES``. All three are
    resolved by ``permission_matches``, so validating a role's list against the
    bare catalog rejected every edit to a role holding one of them — the
    editor sends the role's whole stored list back, wildcards included.

    Accepting a wildcard here is not a grant: the endpoint's grant ceiling
    still requires the caller to hold whatever a wildcard confers.
    """
    catalog = set(get_all_permissions())
    invalid = set()
    for perm in permissions:
        if perm in catalog or perm == "*" or perm in _LEGACY_PERMISSION_KEYS:
            continue
        module, _, action = perm.partition(".")
        if action == "*" and module in _WILDCARD_MODULES:
            continue
        invalid.add(perm)
    return sorted(invalid)


def describe_invalid_permission_grants(invalid: list[str]) -> str:
    """The validation message for *invalid*, kept short enough to reach the
    client (see ``_INVALID_GRANTS_SHOWN``)."""
    shown = ", ".join(invalid[:_INVALID_GRANTS_SHOWN])
    hidden = len(invalid) - _INVALID_GRANTS_SHOWN
    if hidden > 0:
        shown += f" and {hidden} more"
    return f"Invalid permissions: {shown}"


# ============================================
# Membership Types (no permissions)
# ============================================

MEMBERSHIP_TYPES = [
    {
        "value": "prospective",
        "label": "Prospective",
        "description": "Interested/applying, no department ID or email yet (separate table)",
    },
    {
        "value": "probationary",
        "label": "Probationary",
        "description": "Accepted but in trial period",
    },
    {
        "value": "active",
        "label": "Active / Regular Member",
        "description": "Full department member",
    },
    {
        "value": "life",
        "label": "Life Member",
        "description": "Lifetime membership status",
    },
    {"value": "retired", "label": "Retired", "description": "No longer active duty"},
    {
        "value": "honorary",
        "label": "Honorary Member",
        "description": "Ceremonial/recognition membership",
    },
    {
        "value": "administrative",
        "label": "Administrative",
        "description": "Organisational/clerical classification, no special permissions",
    },
]


# ============================================
# Operational Rank Definitions (with default permissions)
# ============================================
# Each rank carries default permissions that are combined with the
# member's position permissions at runtime.  These are NOT positions —
# they are stored in User.rank (one per member).

_LEADERSHIP_VIEW_PERMISSIONS = [
    USERS_VIEW.name,
    USERS_VIEW_CONTACT.name,
    MEMBERS_VIEW.name,
    POSITIONS_VIEW.name,
    ORGANIZATION_VIEW.name,
    SETTINGS_VIEW.name,
    LEGAL_PROPOSE.name,
    TRAINING_VIEW.name,
    TRAINING_VIEW_ALL.name,
    COMPLIANCE_VIEW.name,
    SCHEDULING_VIEW.name,
    INVENTORY_CHECK_VIEW.name,
    INVENTORY_CHECK_SUBMIT.name,
    INVENTORY_VIEW.name,
    STOREFRONT_VIEW.name,
    STOREFRONT_ORDER.name,
    MEETINGS_VIEW.name,
    ELECTIONS_VIEW.name,
    FUNDRAISING_VIEW.name,
    AUDIT_VIEW.name,
    EVENTS_VIEW.name,
    APPARATUS_EVENTS_SIGNUP.name,
    LOCATIONS_VIEW.name,
    FORMS_VIEW.name,
    MINUTES_VIEW.name,
    DOCUMENTS_VIEW.name,
    APPARATUS_VIEW.name,
    ANALYTICS_VIEW.name,
    NOTIFICATIONS_VIEW.name,
    REPORTS_VIEW.name,
    PROSPECTIVE_MEMBERS_VIEW.name,
    PROSPECTIVE_MEMBERS_VIEW_ALL.name,
]

# What a rank-and-file member of the department can see, whatever their
# discipline.
#
# Firefighter and EMT are **independent** ranks, not a progression: plenty of
# firefighters never certify as EMTs, plenty of EMTs never ride the engine,
# and an EMS-only agency has no firefighters at all. Neither implies the
# other, and holding one says nothing about the other.
#
# They share this list because standing at the bottom of the operational
# ladder is what decides what a member may *see*, and that is the same
# question for both. Two copies would answer it differently within a release.
# Anything added here is added to every rank-and-file member of every
# department, which is what ``tests/test_baseline_member_grants.py`` exists to
# make deliberate.
#
# Note the alias below: ``DEFAULT_POSITIONS["firefighter"]["permissions"]``
# resolves to this same object, so onboarding writes these grants into a
# system *position* too (CLAUDE.md pitfall #23).
_LINE_MEMBER_PERMISSIONS = [
    MEMBERS_VIEW.name,
    ORGANIZATION_VIEW.name,
    TRAINING_VIEW.name,
    SCHEDULING_VIEW.name,
    SCHEDULING_SWAP.name,
    INVENTORY_VIEW.name,
    STOREFRONT_VIEW.name,
    STOREFRONT_ORDER.name,
    MEETINGS_VIEW.name,
    ELECTIONS_VIEW.name,
    EVENTS_VIEW.name,
    APPARATUS_EVENTS_SIGNUP.name,
    FORMS_VIEW.name,
    MINUTES_VIEW.name,
    DOCUMENTS_VIEW.name,
    LOCATIONS_VIEW.name,
    # No finance.request — it lives on the `member` position only, which every
    # member holds. A rank default resolves at runtime and no department can
    # withdraw it, while a position grant can be removed on the positions
    # screen; departments that do not want members raising requests must be
    # able to say so.
    # No apparatus.view — the fleet record is a maintenance and compliance
    # workspace (inspection expirations, out-of-service status, deficiency
    # flags, driver qualifications), not a member amenity. Engineer keeps it
    # because that rank is the driver/operator and holds
    # apparatus.maintenance beside it; the crew work a member actually does
    # on a rig lives under /inventory/checklists/* on the inventory.check_*
    # grants and needs none of this.
    # No notifications.view — see the `member` position in
    # DEFAULT_POSITIONS. The Send Log it opens is org-wide.
]

OPERATIONAL_RANKS: dict[str, dict] = {
    # The code stays ``fire_chief`` — it is stored on users.rank, keys every
    # registry here and the office catalog — but the title is plain "Chief":
    # the department's highest operational officer, whatever its discipline.
    # A department that runs parallel Fire and EMS chiefs adds those beneath it.
    "fire_chief": {
        "label": "Chief",
        "priority": 95,
        "default_permissions": _LEADERSHIP_VIEW_PERMISSIONS
        + [
            USERS_CREATE.name,
            USERS_EDIT.name,
            USERS_DELETE.name,
            USERS_UPDATE_POSITIONS.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            MEMBERS_CONFIRM_CLEARANCE.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            MEMBERS_CREATE.name,
            POSITIONS_CREATE.name,
            POSITIONS_EDIT.name,
            POSITIONS_UPDATE.name,
            POSITIONS_DELETE.name,
            POSITIONS_MANAGE_PERMISSIONS.name,
            ORGANIZATION_EDIT.name,
            ORGANIZATION_UPDATE_SETTINGS.name,
            SETTINGS_EDIT.name,
            SETTINGS_MANAGE.name,
            LEGAL_PUBLISH.name,
            ORG_CHART_MANAGE.name,
            SECURITY_MANAGE.name,
            SETTINGS_MANAGE_CONTACT_VISIBILITY.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            TRAINING_VIEW_ANALYTICS.name,
            COMPLIANCE_MANAGE.name,
            # The Chief alone, and nothing else in Medical Screening: which
            # members' screening records the Chief may read stays the
            # department's choice.
            MEDICAL_SCREENING_APPROVE_GAP.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_MANAGE.name,
            INVENTORY_MANAGE.name,
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            STOREFRONT_MANAGE.name,
            MEETINGS_MANAGE.name,
            ELECTIONS_MANAGE.name,
            FUNDRAISING_MANAGE.name,
            AUDIT_EXPORT.name,
            AUDIT_MANAGE.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_DELETE.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            CRR_VIEW_CONTACT.name,
            YOUTH_FIRESETTER_MANAGE.name,
            EVENTS_REOPEN_ATTENDANCE.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_DELETE.name,
            LOCATIONS_MANAGE.name,
            FORMS_MANAGE.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_MANAGE.name,
            APPARATUS_CREATE.name,
            APPARATUS_EDIT.name,
            APPARATUS_DELETE.name,
            APPARATUS_MAINTENANCE.name,
            APPARATUS_MANAGE.name,
            # Chief ranks only. Deliberately not granted to captain,
            # lieutenant, or the president: authorizing an uncertified driver
            # on an apparatus is an operational safety call.
            APPARATUS_APPROVE_DRIVER_EXCEPTION.name,
            FACILITIES_CREATE.name,
            FACILITIES_EDIT.name,
            FACILITIES_DELETE.name,
            FACILITIES_MAINTENANCE.name,
            FACILITIES_MANAGE.name,
            # facilities.manage already implies the sensitive read on the
            # endpoints, but the role/rank grant ceilings compare permission
            # names literally (exact/wildcard only) — without the explicit
            # grant a chief gets a 403 assigning a position whose defaults
            # include facilities.view_sensitive (vice president, treasurer).
            FACILITIES_VIEW_SENSITIVE.name,
            INTEGRATIONS_MANAGE.name,
            NOTIFICATIONS_MANAGE.name,
            SUGGESTIONS_MANAGE.name,
            LINKS_VIEW.name,
            LINKS_MANAGE.name,
            # Evaluations are personnel records; setting up the forms and
            # periods starts with the Chief, who delegates by position.
            EVALUATIONS_CONFIGURE.name,
            EVALUATIONS_MANAGE.name,
            EVALUATIONS_CONDUCT.name,
            EVALUATIONS_VIEW_ALL.name,
            EVALUATIONS_DELETE.name,
            ADMIN_ACCESS.name,
            APPARATUS_MANAGE_NFC_TAGS.name,
            LOCATIONS_MANAGE_NFC_TAGS.name,
            # Held so that this office can assign the ones that carry them (owner
            # decision, 2026-12-23): the grant ceilings compare permission names
            # literally. tests/test_chief_and_president_assign_offices.py holds
            # which offices stay out of reach, and why.
            FACILITIES_VIEW.name,
            REPORTS_MANAGE.name,
            USERS_VIEW_CONSENTS.name,
            SCHEDULING_ASSIGN_OUTREACH.name,
            HISTORY_VIEW.name,
            HISTORY_MANAGE.name,
            HISTORY_PUBLISH.name,
        ],
    },
    "deputy_chief": {
        "label": "Deputy Chief",
        "priority": 90,
        "default_permissions": _LEADERSHIP_VIEW_PERMISSIONS
        + [
            USERS_CREATE.name,
            USERS_EDIT.name,
            USERS_UPDATE_POSITIONS.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            MEMBERS_CONFIRM_CLEARANCE.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            MEMBERS_CREATE.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            TRAINING_VIEW_ANALYTICS.name,
            COMPLIANCE_MANAGE.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_MANAGE.name,
            INVENTORY_MANAGE.name,
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            STOREFRONT_MANAGE.name,
            MEETINGS_MANAGE.name,
            ELECTIONS_MANAGE.name,
            FUNDRAISING_MANAGE.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_DELETE.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            CRR_VIEW_CONTACT.name,
            EVENTS_REOPEN_ATTENDANCE.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_DELETE.name,
            LOCATIONS_MANAGE.name,
            FORMS_MANAGE.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_MANAGE.name,
            APPARATUS_CREATE.name,
            APPARATUS_EDIT.name,
            APPARATUS_DELETE.name,
            APPARATUS_MAINTENANCE.name,
            APPARATUS_MANAGE.name,
            # Chief ranks only. Deliberately not granted to captain,
            # lieutenant, or the president: authorizing an uncertified driver
            # on an apparatus is an operational safety call.
            APPARATUS_APPROVE_DRIVER_EXCEPTION.name,
            FACILITIES_CREATE.name,
            FACILITIES_EDIT.name,
            FACILITIES_DELETE.name,
            FACILITIES_MAINTENANCE.name,
            FACILITIES_MANAGE.name,
            # Explicit so the grant ceilings let this rank assign the
            # sensitive-facility offices — see the note on fire_chief.
            FACILITIES_VIEW_SENSITIVE.name,
            INTEGRATIONS_MANAGE.name,
            NOTIFICATIONS_MANAGE.name,
            SUGGESTIONS_MANAGE.name,
            LINKS_VIEW.name,
            LINKS_MANAGE.name,
            APPARATUS_MANAGE_NFC_TAGS.name,
            LOCATIONS_MANAGE_NFC_TAGS.name,
        ],
    },
    "assistant_chief": {
        "label": "Assistant Chief",
        "priority": 85,
        "default_permissions": _LEADERSHIP_VIEW_PERMISSIONS
        + [
            USERS_CREATE.name,
            USERS_EDIT.name,
            USERS_UPDATE_POSITIONS.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            MEMBERS_CONFIRM_CLEARANCE.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            MEMBERS_CREATE.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            TRAINING_VIEW_ANALYTICS.name,
            COMPLIANCE_MANAGE.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_MANAGE.name,
            INVENTORY_MANAGE.name,
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            STOREFRONT_MANAGE.name,
            MEETINGS_MANAGE.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            CRR_VIEW_CONTACT.name,
            EVENTS_REOPEN_ATTENDANCE.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_MANAGE.name,
            FORMS_MANAGE.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_MANAGE.name,
            APPARATUS_CREATE.name,
            APPARATUS_EDIT.name,
            APPARATUS_MAINTENANCE.name,
            APPARATUS_MANAGE.name,
            # Chief ranks only. Deliberately not granted to captain,
            # lieutenant, or the president: authorizing an uncertified driver
            # on an apparatus is an operational safety call.
            APPARATUS_APPROVE_DRIVER_EXCEPTION.name,
            FACILITIES_CREATE.name,
            FACILITIES_EDIT.name,
            FACILITIES_MAINTENANCE.name,
            FACILITIES_MANAGE.name,
            # Explicit so the grant ceilings let this rank assign the
            # sensitive-facility offices — see the note on fire_chief.
            FACILITIES_VIEW_SENSITIVE.name,
            NOTIFICATIONS_MANAGE.name,
            SUGGESTIONS_MANAGE.name,
            LINKS_VIEW.name,
            LINKS_MANAGE.name,
            APPARATUS_MANAGE_NFC_TAGS.name,
            LOCATIONS_MANAGE_NFC_TAGS.name,
        ],
    },
    "captain": {
        "label": "Captain",
        "priority": 70,
        "default_permissions": _LEADERSHIP_VIEW_PERMISSIONS
        + [
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            COMPLIANCE_MANAGE.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_MANAGE.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            APPARATUS_EDIT.name,
            APPARATUS_MAINTENANCE.name,
            FACILITIES_MAINTENANCE.name,
        ],
    },
    "lieutenant": {
        "label": "Lieutenant",
        "priority": 60,
        "default_permissions": _LEADERSHIP_VIEW_PERMISSIONS
        + [
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_MANAGE.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            APPARATUS_MAINTENANCE.name,
        ],
    },
    "engineer": {
        "label": "Engineer",
        "priority": 40,
        "default_permissions": [
            MEMBERS_VIEW.name,
            ORGANIZATION_VIEW.name,
            TRAINING_VIEW.name,
            COMPLIANCE_VIEW.name,
            SCHEDULING_VIEW.name,
            SCHEDULING_SWAP.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            MEETINGS_VIEW.name,
            ELECTIONS_VIEW.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            FORMS_VIEW.name,
            MINUTES_VIEW.name,
            DOCUMENTS_VIEW.name,
            APPARATUS_VIEW.name,
            APPARATUS_MAINTENANCE.name,
            LOCATIONS_VIEW.name,
            # No notifications.view — see the `member` position in
            # DEFAULT_POSITIONS. The Send Log it opens is org-wide.
        ],
    },
    "firefighter": {
        "label": "Firefighter",
        "priority": 10,
        "default_permissions": _LINE_MEMBER_PERMISSIONS,
    },
    # Seeded by ``DEFAULT_RANKS`` since the rank list shipped, but missing
    # from this registry until 2026-08-26 — so ``get_rank_default_permissions
    # ("emt")`` answered ``[]`` and a member whose only standing was the EMT
    # rank held nothing at all. Unlike Firefighter there is no mirroring entry
    # in ``DEFAULT_POSITIONS``, so nothing else made up the difference.
    "emt": {
        "label": "EMT",
        "priority": 5,
        "default_permissions": _LINE_MEMBER_PERMISSIONS,
    },
}


# ============================================
# Agency Type — what a department's discipline changes about this vocabulary
# ============================================
# Ranks and positions share one code vocabulary, and an agency type changes two
# things about it: which discipline rungs exist at all, and what a couple of
# them are called. Both live here, once, because both registries live here —
# a second copy in the rank service is how ``chief`` and ``fire_chief`` came to
# name the same thing in two files.
#
# **Only disciplines are listed.** Every agency has a chief, captains and
# lieutenants, so officer codes are absent from these sets and are seeded
# everywhere by construction. That is deliberate: a code added to a registry
# and forgotten here is seeded to everybody, which is the recoverable
# direction. The alternative — enumerating the officers and filtering to that
# list — silently drops any rung nobody remembered to add.

_FIRE_DISCIPLINES = frozenset({"engineer", "firefighter", "emt"})

# An EMS-only service has the same officer ladder as anyone else and no fire
# line at all. Firefighter and EMT are independent ranks, not two rungs of one
# ladder, so dropping one says nothing about the other.
_EMS_DISCIPLINES = frozenset({"engineer", "emt"})

DISCIPLINE_CODES_BY_ORG_TYPE: dict[str, frozenset[str]] = {
    "fire_department": _FIRE_DISCIPLINES,
    "fire_ems_combined": _FIRE_DISCIPLINES,
    "ems_only": _EMS_DISCIPLINES,
}

#: Every code that is a discipline for *some* agency. A code outside this set is
#: universal.
ALL_DISCIPLINE_CODES: frozenset[str] = frozenset().union(
    *DISCIPLINE_CODES_BY_ORG_TYPE.values()
)

# What an agency calls a code, where it differs from the registry's own wording.
#
# One map for ranks and positions together, on purpose: a department that calls
# the rank "Chief" calls the position "Chief" too, and the two screens sit next
# to each other in settings. The base wording differs between the registries
# (the rank is "Engineer", the position "Engineer / Driver Operator"); the
# override does not, which is precisely why it is written once.
LABELS_BY_ORG_TYPE: dict[str, dict[str, str]] = {
    "ems_only": {
        "engineer": "Driver / Operator",
    },
}


def disciplines_for(organization_type: str | None) -> frozenset[str]:
    """The discipline codes an agency of this type actually has.

    Falls back to the full fire set for an unknown or missing type: a
    department handed one rung too many can delete it, while one handed too few
    has no indication anything is absent.
    """
    return DISCIPLINE_CODES_BY_ORG_TYPE.get(organization_type or "", _FIRE_DISCIPLINES)


def is_seeded_for(code: str, organization_type: str | None) -> bool:
    """Whether a rank code / position slug is seeded to this kind of agency."""
    return code not in ALL_DISCIPLINE_CODES or code in disciplines_for(
        organization_type
    )


def label_for(code: str, organization_type: str | None, default: str) -> str:
    """What this agency calls ``code``, or the registry's own wording."""
    return LABELS_BY_ORG_TYPE.get(organization_type or "", {}).get(code, default)


def is_built_in_rank_code(rank_code: str | None) -> bool:
    """Whether ``rank_code`` is one of the registry's own ranks.

    The registry is keyed by code, and so is everything a built-in rank
    carries beyond its row -- its default permissions, the system position
    that mirrors it, the shift-eligibility fallback. That is why a built-in
    rank's code cannot change (``OperationalRankService.update_rank``) while
    its display name can. Membership of the code is the test, not a flag on
    the row: there is no such flag, and a rank a department deleted and then
    re-created under the same code is keyed into the registry exactly as the
    seeded one was.
    """
    return bool(rank_code) and rank_code in OPERATIONAL_RANKS


def get_rank_default_permissions(rank: str) -> list[str]:
    """
    Get the default permissions for an operational rank.

    Returns an empty list if the rank is not recognised.
    """
    rank_def = OPERATIONAL_RANKS.get(rank)
    if rank_def:
        permissions: list[str] = rank_def["default_permissions"]
        return permissions
    return []


def member_rank_permissions(user: Any) -> list[str]:
    """What *user*'s operational rank grants them.

    The rank's stored mirror position is the authority, so an edit on Role
    Management reaches every member holding the rank — including an edit that
    empties it. ``User.stored_rank_permissions`` loads that list with the
    member; it is ``None`` when the organization has no mirror for the rank,
    and only then do the registry's defaults apply.
    """
    if not user.rank:
        return []
    stored = getattr(user, "stored_rank_permissions", None)
    # A department can name its own rank after an office ("Safety Officer").
    # That office's position is not the rank's mirror.
    mirrored = str(user.rank).lower() in RANK_MIRRORING_POSITION_SLUGS
    if mirrored and isinstance(stored, list):
        return stored
    return get_rank_default_permissions(str(user.rank))


# ============================================
# Default Position Definitions (Corporate Positions)
# ============================================
# These are created for every new organisation during onboarding.

DEFAULT_POSITIONS: dict[str, dict] = {
    # ------------------------------------------------------------------
    # Operational rank positions (mirror OPERATIONAL_RANKS permissions)
    # ------------------------------------------------------------------
    "fire_chief": {
        "name": "Chief",
        "slug": "fire_chief",
        "description": "Highest-ranking officer with full operational and administrative authority",
        "is_system": True,
        "priority": 95,
        "permissions": OPERATIONAL_RANKS["fire_chief"]["default_permissions"],
    },
    "deputy_chief": {
        "name": "Deputy Chief",
        "slug": "deputy_chief",
        "description": "Second in command, oversees operations in the Chief's absence",
        "is_system": True,
        "priority": 90,
        "permissions": OPERATIONAL_RANKS["deputy_chief"]["default_permissions"],
    },
    "assistant_chief": {
        "name": "Assistant Chief",
        "slug": "assistant_chief",
        "description": "Assists the Chief and Deputy Chief with operational oversight",
        "is_system": True,
        "priority": 85,
        "permissions": OPERATIONAL_RANKS["assistant_chief"]["default_permissions"],
    },
    "captain": {
        "name": "Captain",
        "slug": "captain",
        "description": "Company officer responsible for crew management and operations",
        "is_system": True,
        "priority": 70,
        "permissions": OPERATIONAL_RANKS["captain"]["default_permissions"],
    },
    "lieutenant": {
        "name": "Lieutenant",
        "slug": "lieutenant",
        "description": "Company officer assisting the Captain with crew supervision",
        "is_system": True,
        "priority": 60,
        "permissions": OPERATIONAL_RANKS["lieutenant"]["default_permissions"],
    },
    "engineer": {
        "name": "Engineer / Driver Operator",
        "slug": "engineer",
        "description": "Apparatus operator responsible for vehicle operations and maintenance",
        "is_system": True,
        "priority": 40,
        "permissions": OPERATIONAL_RANKS["engineer"]["default_permissions"],
    },
    "firefighter": {
        "name": "Firefighter",
        "slug": "firefighter",
        "description": "Line firefighter with standard operational access",
        "is_system": True,
        "priority": 15,
        "permissions": OPERATIONAL_RANKS["firefighter"]["default_permissions"],
    },
    # Mirrors the EMT rank for the same reason Firefighter and Engineer do, and
    # its absence was not harmless. The onboarding wizard offers ``emt`` to
    # every agency type (``DISCIPLINE_POSITION_IDS``), so a department that
    # ticked it reached ``save_session_roles`` with no seeded row to update —
    # the create branch, which stores the position editor's checkbox expansion
    # verbatim as an ``is_system`` row. Those checkboxes came from a role-type
    # heuristic rather than from here, so every EMT position was created
    # holding grants the registry never intended, ``reports.view`` among them.
    # Migration ``f3b8d0c26a17`` cleans the rows already written; this entry is
    # what stops the next onboarding writing another.
    #
    # Priority sits below Firefighter, matching the rank registry's ordering of
    # the two, and above the baseline Member position.
    "emt": {
        "name": "EMT",
        "slug": "emt",
        "description": "Emergency medical technician with standard operational access",
        "is_system": True,
        "priority": 12,
        "permissions": OPERATIONAL_RANKS["emt"]["default_permissions"],
    },
    # ------------------------------------------------------------------
    # Corporate / organisational positions
    # ------------------------------------------------------------------
    "it_manager": {
        "name": "IT Manager",
        "slug": "it_manager",
        "description": "System Owner – full system access for IT administration",
        "is_system": True,
        "priority": 100,
        "permissions": ["*"],  # Wildcard grants all current and future permissions
    },
    "president": {
        "name": "President",
        "slug": "president",
        "description": "Organisation president with full administrative access",
        "is_system": True,
        "priority": 95,
        "permissions": [
            USERS_VIEW.name,
            USERS_CREATE.name,
            USERS_EDIT.name,
            USERS_DELETE.name,
            USERS_VIEW_CONTACT.name,
            USERS_UPDATE_POSITIONS.name,
            MEMBERS_VIEW.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            PROSPECTIVE_MEMBERS_VIEW_ALL.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            MEMBERS_CREATE.name,
            POSITIONS_VIEW.name,
            POSITIONS_CREATE.name,
            POSITIONS_EDIT.name,
            POSITIONS_UPDATE.name,
            POSITIONS_DELETE.name,
            POSITIONS_MANAGE_PERMISSIONS.name,
            ORGANIZATION_VIEW.name,
            ORGANIZATION_EDIT.name,
            ORGANIZATION_UPDATE_SETTINGS.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            SETTINGS_EDIT.name,
            SETTINGS_MANAGE.name,
            LEGAL_PUBLISH.name,
            ORG_CHART_MANAGE.name,
            SECURITY_MANAGE.name,
            SETTINGS_MANAGE_CONTACT_VISIBILITY.name,
            TRAINING_VIEW.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            TRAINING_VIEW_ALL.name,
            TRAINING_VIEW_ANALYTICS.name,
            COMPLIANCE_VIEW.name,
            COMPLIANCE_MANAGE.name,
            SCHEDULING_VIEW.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_MANAGE.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            INVENTORY_MANAGE.name,
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            STOREFRONT_MANAGE.name,
            MEETINGS_VIEW.name,
            MEETINGS_MANAGE.name,
            ELECTIONS_VIEW.name,
            ELECTIONS_MANAGE.name,
            FUNDRAISING_VIEW.name,
            FUNDRAISING_MANAGE.name,
            AUDIT_VIEW.name,
            AUDIT_EXPORT.name,
            AUDIT_MANAGE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_DELETE.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            CRR_VIEW_CONTACT.name,
            EVENTS_REOPEN_ATTENDANCE.name,
            LOCATIONS_VIEW.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_DELETE.name,
            LOCATIONS_MANAGE.name,
            FORMS_VIEW.name,
            FORMS_MANAGE.name,
            MINUTES_VIEW.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            APPARATUS_VIEW.name,
            APPARATUS_CREATE.name,
            APPARATUS_EDIT.name,
            APPARATUS_DELETE.name,
            APPARATUS_MAINTENANCE.name,
            APPARATUS_MANAGE.name,
            FACILITIES_VIEW.name,
            FACILITIES_CREATE.name,
            FACILITIES_EDIT.name,
            FACILITIES_DELETE.name,
            FACILITIES_MAINTENANCE.name,
            FACILITIES_MANAGE.name,
            ANALYTICS_VIEW.name,
            INTEGRATIONS_MANAGE.name,
            NOTIFICATIONS_VIEW.name,
            NOTIFICATIONS_MANAGE.name,
            SUGGESTIONS_MANAGE.name,
            LINKS_VIEW.name,
            LINKS_MANAGE.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            ADMIN_ACCESS.name,
            APPARATUS_MANAGE_NFC_TAGS.name,
            LOCATIONS_MANAGE_NFC_TAGS.name,
            # Held so that this office can assign the ones that carry them (owner
            # decision, 2026-12-23): the grant ceilings compare permission names
            # literally. tests/test_chief_and_president_assign_offices.py holds
            # which offices stay out of reach, and why.
            FACILITIES_VIEW_SENSITIVE.name,
            INVENTORY_CHECK_VIEW.name,
            USERS_VIEW_CONSENTS.name,
            SCHEDULING_ASSIGN_OUTREACH.name,
            HISTORY_VIEW.name,
            HISTORY_MANAGE.name,
            HISTORY_PUBLISH.name,
        ],
    },
    "vice_president": {
        "name": "Vice President",
        "slug": "vice_president",
        "description": "Organisation vice president",
        "is_system": True,
        "priority": 80,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            PROSPECTIVE_MEMBERS_VIEW_ALL.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            TRAINING_VIEW.name,
            COMPLIANCE_VIEW.name,
            # Elected officers set the department's member requirements
            # (compliance profiles, required admin hours), not just read them.
            COMPLIANCE_MANAGE.name,
            SCHEDULING_VIEW.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            MEETINGS_VIEW.name,
            MEETINGS_MANAGE.name,
            ELECTIONS_VIEW.name,
            ELECTIONS_MANAGE.name,
            FUNDRAISING_VIEW.name,
            FUNDRAISING_MANAGE.name,
            AUDIT_VIEW.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            FORMS_VIEW.name,
            MINUTES_VIEW.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_VIEW.name,
            APPARATUS_VIEW.name,
            FACILITIES_VIEW.name,
            # Stands in for the president (who holds facilities.manage), so
            # the restricted facility data stays readable during a handoff.
            FACILITIES_VIEW_SENSITIVE.name,
            ANALYTICS_VIEW.name,
            NOTIFICATIONS_VIEW.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            APPARATUS_MANAGE_NFC_TAGS.name,
            LOCATIONS_MANAGE_NFC_TAGS.name,
        ],
    },
    "treasurer": {
        "name": "Treasurer",
        "slug": "treasurer",
        "description": "Financial oversight, fundraising management, and budget reporting",
        "is_system": True,
        "priority": 75,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            FUNDRAISING_VIEW.name,
            FUNDRAISING_MANAGE.name,
            FINANCE_VIEW.name,
            FINANCE_MANAGE.name,
            # The approval chain is the treasurer's to run: without these two
            # the feature has a model, endpoints and a settings screen that no
            # seeded position could reach, so a department that built a chain
            # had every submitted request strand in PENDING_APPROVAL. Granting
            # approve does not let the treasurer wave through their own
            # spending -- `assert_different_person` in FinanceService refuses
            # self-approval whoever holds the permission (SEC FIN-4).
            FINANCE_APPROVE.name,
            FINANCE_CONFIGURE_APPROVALS.name,
            # Utility accounts, insurance policies, and capital-project
            # budgets are financial records the treasurer must read without
            # holding facility write access.
            FACILITIES_VIEW.name,
            FACILITIES_VIEW_SENSITIVE.name,
            MEETINGS_VIEW.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            AUDIT_VIEW.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "secretary": {
        "name": "Secretary",
        "slug": "secretary",
        "description": "Organisation secretary with record-keeping access",
        "is_system": True,
        "priority": 75,
        "permissions": [
            USERS_VIEW.name,
            USERS_CREATE.name,
            USERS_VIEW_CONTACT.name,
            USERS_UPDATE_POSITIONS.name,
            MEMBERS_VIEW.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            PROSPECTIVE_MEMBERS_VIEW_ALL.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            SETTINGS_MANAGE_CONTACT_VISIBILITY.name,
            MEETINGS_VIEW.name,
            MEETINGS_MANAGE.name,
            COMPLIANCE_VIEW.name,
            # Secretary keeps the department's compliance records, including
            # the required-hours rules members are graded against.
            COMPLIANCE_MANAGE.name,
            TRAINING_VIEW.name,
            ELECTIONS_VIEW.name,
            ELECTIONS_MANAGE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            LOCATIONS_VIEW.name,
            FORMS_VIEW.name,
            FORMS_MANAGE.name,
            MINUTES_VIEW.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            APPARATUS_VIEW.name,
            FACILITIES_VIEW.name,
            NOTIFICATIONS_VIEW.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            MEMBERS_CREATE.name,
        ],
    },
    "board_of_directors": {
        "name": "Board of Directors",
        "slug": "board_of_directors",
        "description": "Board member with governance oversight",
        "is_system": True,
        "priority": 70,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            MEETINGS_VIEW.name,
            ELECTIONS_VIEW.name,
            FUNDRAISING_VIEW.name,
            AUDIT_VIEW.name,
            MINUTES_VIEW.name,
            DOCUMENTS_VIEW.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "quartermaster": {
        "name": "Quartermaster",
        "slug": "quartermaster",
        "description": "Manages gear, uniforms, and member issuance — and medical "
        "supplies too, unless the department appoints an EMS supply officer",
        "is_system": True,
        "priority": 85,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            INVENTORY_MANAGE.name,
            # Departments that run one supply line seed the quartermaster with
            # both domains; those that split it drop these two from this role
            # and appoint an ems_supply_officer.
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            STOREFRONT_MANAGE.name,
            # Building the apparatus checklists the stock above is carried on.
            # Authoring only: reading check results stays with check_view,
            # which the checklist screens already hide rather than refuse.
            # Written to stored rows by 20260930 (add_quartermaster_check_manage).
            INVENTORY_CHECK_MANAGE.name,
            COMPLIANCE_VIEW.name,
            APPARATUS_VIEW.name,
            FACILITIES_VIEW.name,
            # Adding rooms, the inventory setup wizard's first step (owner
            # decision, workflow review W38-1). Create only: editing and
            # deleting rooms stay with whoever manages locations. Written to
            # stored rows by 20261011 (grant_quartermaster_locations_create).
            LOCATIONS_CREATE.name,
        ],
    },
    "ems_supply_officer": {
        "name": "EMS Supply Officer",
        "slug": "ems_supply_officer",
        "description": "Manages medical supplies, stock lots, and what is aboard "
        "each rig — without access to gear or uniforms",
        "is_system": True,
        "priority": 55,
        "permissions": [
            USERS_VIEW.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            # Both halves of the shelf-to-truck loop: stock is only useful if
            # the same officer can put it on the apparatus checklist and see
            # what is expiring out there.
            INVENTORY_CHECK_VIEW.name,
            INVENTORY_CHECK_MANAGE.name,
            APPARATUS_VIEW.name,
            LOCATIONS_VIEW.name,
        ],
    },
    "public_outreach": {
        "name": "Community Outreach Manager",
        "slug": "public_outreach",
        "description": "Leads the department's community outreach and risk reduction work",
        "is_system": True,
        "priority": 55,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            CRR_VIEW_CONTACT.name,
            LOCATIONS_VIEW.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_MANAGE.name,
            USERS_VIEW_CONSENTS.name,
            LINKS_VIEW.name,
            LINKS_MANAGE.name,
            # Owner decision, 2026-12-12: the outreach manager fills the
            # signup sheets they open, and cannot change who is on a duty
            # shift. events.manage opens the sheet and nothing more; this
            # grant seats and removes members on a sheet and on no other shift.
            SCHEDULING_ASSIGN_OUTREACH.name,
        ],
    },
    "communications_officer": {
        "name": "Communications Officer / PIO",
        "slug": "communications_officer",
        "description": "Website, social media, newsletters, and notification management",
        "is_system": True,
        "priority": 55,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            LOCATIONS_VIEW.name,
            DOCUMENTS_VIEW.name,
            NOTIFICATIONS_VIEW.name,
            NOTIFICATIONS_MANAGE.name,
            SUGGESTIONS_MANAGE.name,
            LINKS_VIEW.name,
            LINKS_MANAGE.name,
            USERS_VIEW_CONSENTS.name,
        ],
    },
    "historian": {
        "name": "Historian",
        "slug": "historian",
        "description": "Preserves department history, photos, and records",
        "is_system": True,
        "priority": 50,
        "permissions": [
            USERS_VIEW.name,
            MEMBERS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            MEETINGS_VIEW.name,
            MINUTES_VIEW.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            NOTIFICATIONS_VIEW.name,
            USERS_VIEW_CONSENTS.name,
            HISTORY_VIEW.name,
            HISTORY_MANAGE.name,
            HISTORY_PUBLISH.name,
        ],
    },
    "apparatus_officer": {
        "name": "Apparatus Officer",
        "slug": "apparatus_officer",
        "description": "Day-to-day fleet tracking, maintenance logging, and "
        "equipment checks, including the medical stock carried on the rigs",
        "is_system": True,
        "priority": 50,
        "permissions": [
            USERS_VIEW.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            INVENTORY_MANAGE.name,
            # Stated rather than inherited. The broad INVENTORY_MANAGE above
            # already satisfies every medical route's OR check, so this widens
            # nothing — it makes the role editor honest, where a chief deciding
            # who runs EMS stock would otherwise read this role's permission
            # list and see no mention of medical supplies at all.
            #
            # Earned on the merits too: this officer builds the equipment-check
            # templates that consume medical stock, and a template position is
            # only as good as the lots behind it.
            INVENTORY_VIEW_MEDICAL.name,
            INVENTORY_MANAGE_MEDICAL.name,
            STOREFRONT_MANAGE.name,
            COMPLIANCE_VIEW.name,
            LOCATIONS_VIEW.name,
            # The role has been described as covering equipment checks since it
            # was written, and held none of these — lieutenants, captains and
            # the scheduling officer could build a rig's checklist but the
            # apparatus officer could not open one.
            INVENTORY_CHECK_VIEW.name,
            INVENTORY_CHECK_MANAGE.name,
            INVENTORY_CHECK_SUBMIT.name,
            APPARATUS_VIEW.name,
            APPARATUS_CREATE.name,
            APPARATUS_EDIT.name,
            APPARATUS_MAINTENANCE.name,
            APPARATUS_MANAGE_NFC_TAGS.name,
        ],
    },
    "membership_coordinator": {
        "name": "Membership Coordinator",
        "slug": "membership_coordinator",
        "description": "Manages member records, applications, and onboarding/offboarding",
        "is_system": True,
        "priority": 55,
        "permissions": [
            USERS_VIEW.name,
            USERS_CREATE.name,
            USERS_EDIT.name,
            USERS_VIEW_CONTACT.name,
            USERS_UPDATE_POSITIONS.name,
            MEMBERS_VIEW.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            PROSPECTIVE_MEMBERS_VIEW_ALL.name,
            MEMBERS_ASSIGN_POSITIONS.name,
            MEMBERS_CREATE.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            COMPLIANCE_VIEW.name,
            # Sets how much of a member's own training file the member may
            # read. Not accompanied by training.manage: the coordinator
            # administers the disclosure policy, not the records themselves.
            TRAINING_CONFIGURE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "assistant_membership_coordinator": {
        "name": "Assistant Membership Coordinator",
        "slug": "assistant_membership_coordinator",
        "description": "Helps run the applicant pipeline alongside the Membership Coordinator",
        "is_system": True,
        "priority": 50,
        # Deliberately narrower than the coordinator: the applicant pipeline
        # and read access to the roster it feeds, but no member-record edits,
        # position assignment or disclosure-policy settings. Holders receive
        # the coordinator's pipeline notices (applicant withdrawals).
        #
        # ID cards are the one exception: the deputy coordinator issues them
        # alongside the coordinator, because handing a new member their card
        # is the last step of the pipeline this role already runs.
        "permissions": [
            USERS_VIEW.name,
            MEMBERS_VIEW.name,
            PROSPECTIVE_MEMBERS_MANAGE.name,
            PROSPECTIVE_MEMBERS_VIEW_ALL.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            NOTIFICATIONS_VIEW.name,
            MEMBERS_MANAGE_ID_CARDS.name,
        ],
    },
    "safety_officer": {
        "name": "Safety Officer",
        "slug": "safety_officer",
        "description": "Safety compliance, regulatory oversight, and department rule enforcement",
        "is_system": True,
        "priority": 65,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            TRAINING_VIEW.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            TRAINING_VIEW_ALL.name,
            COMPLIANCE_VIEW.name,
            COMPLIANCE_MANAGE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            LOCATIONS_VIEW.name,
            FORMS_VIEW.name,
            FORMS_MANAGE.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            APPARATUS_VIEW.name,
            FACILITIES_VIEW.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "compliance_officer": {
        "name": "Compliance Officer",
        "slug": "compliance_officer",
        "description": "Compliance records, attestations, annual compliance reporting, and compliance concerns",
        "is_system": True,
        "priority": 60,
        # training.manage is here because the Compliance Officer dashboard
        # (ISO readiness, attestations, annual report, record completeness)
        # is gated on it; without it the position could not open the screen
        # named for it. training.configure rides along because the training
        # settings endpoints already accept training.manage, and every
        # training.manage holder carries it so the UI agrees with the API
        # (tests/test_training_member_visibility.py). This slug is also what
        # DEFAULT_COMPLIANCE_OFFICER_ROLES names for the certification-expiry
        # CC, and what the default Compliance suggestion box names as its
        # reviewer.
        "permissions": [
            USERS_VIEW.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            TRAINING_VIEW.name,
            TRAINING_VIEW_ALL.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            COMPLIANCE_VIEW.name,
            COMPLIANCE_MANAGE.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            FORMS_VIEW.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "training_officer": {
        "name": "Training Officer",
        "slug": "training_officer",
        "description": "Manages training programs and events",
        "is_system": True,
        "priority": 65,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            TRAINING_VIEW.name,
            TRAINING_MANAGE.name,
            TRAINING_CONFIGURE.name,
            TRAINING_VIEW_ALL.name,
            TRAINING_VIEW_ANALYTICS.name,
            COMPLIANCE_VIEW.name,
            COMPLIANCE_MANAGE.name,
            SCHEDULING_VIEW.name,
            APPARATUS_VIEW.name,
            FACILITIES_VIEW.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            LOCATIONS_VIEW.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_MANAGE.name,
            DOCUMENTS_VIEW.name,
            NOTIFICATIONS_VIEW.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
        ],
    },
    "fundraising_chair": {
        "name": "Fundraising Chair",
        "slug": "fundraising_chair",
        "description": "Organises and manages department fundraising activities",
        "is_system": True,
        "priority": 55,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            FUNDRAISING_VIEW.name,
            FUNDRAISING_MANAGE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            LOCATIONS_VIEW.name,
            DOCUMENTS_VIEW.name,
            NOTIFICATIONS_VIEW.name,
            COMPLIANCE_VIEW.name,
            REPORTS_VIEW.name,
            REPORTS_MANAGE.name,
        ],
    },
    "assistant_secretary": {
        "name": "Assistant Secretary",
        "slug": "assistant_secretary",
        "description": "Assists the secretary with records, minutes, and communications",
        "is_system": True,
        "priority": 70,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            MEMBERS_MANAGE.name,
            MEMBERS_MANAGE_ID_CARDS.name,
            MEMBERS_CHECK_IN.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            SETTINGS_VIEW.name,
            LEGAL_PROPOSE.name,
            MEETINGS_VIEW.name,
            MEETINGS_MANAGE.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            MINUTES_VIEW.name,
            MINUTES_MANAGE.name,
            DOCUMENTS_VIEW.name,
            DOCUMENTS_MANAGE.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "scheduling_officer": {
        "name": "Scheduling Officer",
        "slug": "scheduling_officer",
        "description": "Manages duty rosters and shift scheduling",
        "is_system": True,
        "priority": 55,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            SCHEDULING_VIEW.name,
            SCHEDULING_MANAGE.name,
            SCHEDULING_ASSIGN.name,
            SCHEDULING_SWAP.name,
            SCHEDULING_REPORT.name,
            INVENTORY_CHECK_VIEW.name,
            INVENTORY_CHECK_MANAGE.name,
            INVENTORY_CHECK_SUBMIT.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "meeting_hall_coordinator": {
        "name": "Meeting Hall Coordinator",
        "slug": "meeting_hall_coordinator",
        "description": "Manages meeting hall and location bookings",
        "is_system": True,
        "priority": 60,
        "permissions": [
            USERS_VIEW.name,
            USERS_VIEW_CONTACT.name,
            MEMBERS_VIEW.name,
            ORGANIZATION_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            EVENTS_CREATE.name,
            EVENTS_EDIT.name,
            EVENTS_MANAGE.name,
            APPARATUS_EVENTS_MANAGE.name,
            CRR_RECORD.name,
            LOCATIONS_VIEW.name,
            LOCATIONS_CREATE.name,
            LOCATIONS_EDIT.name,
            LOCATIONS_MANAGE.name,
            SCHEDULING_VIEW.name,
            NOTIFICATIONS_VIEW.name,
        ],
    },
    "facilities_manager": {
        "name": "Facilities Manager",
        "slug": "facilities_manager",
        "description": "Day-to-day building management, maintenance logging, and inspections",
        "is_system": True,
        "priority": 50,
        "permissions": [
            USERS_VIEW.name,
            MEMBERS_VIEW.name,
            POSITIONS_VIEW.name,
            ORGANIZATION_VIEW.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            INVENTORY_MANAGE.name,
            STOREFRONT_MANAGE.name,
            FACILITIES_VIEW.name,
            FACILITIES_CREATE.name,
            FACILITIES_EDIT.name,
            FACILITIES_MAINTENANCE.name,
            FACILITIES_MANAGE.name,
            LOCATIONS_VIEW.name,
            NOTIFICATIONS_VIEW.name,
            LOCATIONS_MANAGE_NFC_TAGS.name,
        ],
    },
    # Committees and teams. A committee is a position so membership of it is
    # recorded, shown on the profile and the roster, and assignable from the
    # same Manage Positions dialog as an office -- but it is not an office: it
    # grants nothing beyond the baseline every member holds. Its permission
    # list is a *copy* of the `member` position's, settled below the dict
    # (the baseline is defined last), so a member whose only position is a
    # committee still reaches the store and the rest of the member screens
    # (`tests/test_corporate_storefront_grants.py`), and
    # `tests/test_baseline_member_grants.py` holds it to the baseline. The
    # existing officer positions these sit beside -- `public_outreach`,
    # `historian`, `fundraising_chair`, `membership_coordinator` -- are the
    # chairs, with the permissions the chair's work needs.
    "community_outreach_team": {
        "name": "Community Outreach Team",
        "slug": "community_outreach_team",
        "description": (
            "Members who deliver community outreach, education and risk reduction "
            "events"
        ),
        "is_system": True,
        "priority": 10,
        "kind": "committee",
        "permissions": [],
    },
    "history_committee": {
        "name": "History Committee",
        "slug": "history_committee",
        "description": "Members who keep the department's history, archives and memorials",
        "is_system": True,
        "priority": 10,
        "kind": "committee",
        "permissions": [],
    },
    "fundraising_committee": {
        "name": "Fundraising Committee",
        "slug": "fundraising_committee",
        "description": "Members who plan and run the department's fundraising",
        "is_system": True,
        "priority": 10,
        "kind": "committee",
        "permissions": [],
    },
    "membership_committee": {
        "name": "Membership Committee",
        "slug": "membership_committee",
        "description": "Members who review applications and interview prospective members",
        "is_system": True,
        "priority": 10,
        "kind": "committee",
        "permissions": [],
    },
    "member": {
        "name": "Member",
        "slug": "member",
        "description": "Default position assigned to every department member for baseline access",
        "is_system": True,
        "priority": 10,
        "permissions": [
            MEMBERS_VIEW.name,
            ORGANIZATION_VIEW.name,
            TRAINING_VIEW.name,
            SCHEDULING_VIEW.name,
            SCHEDULING_SWAP.name,
            # Members perform shift/apparatus checks, and the check-flow
            # read endpoints are gated view-OR-submit (EC-7) — submit is the
            # baseline "do checks" grant; view stays leadership-only because
            # it also opens the compliance/failure reports.
            INVENTORY_CHECK_SUBMIT.name,
            INVENTORY_VIEW.name,
            STOREFRONT_VIEW.name,
            STOREFRONT_ORDER.name,
            MEETINGS_VIEW.name,
            ELECTIONS_VIEW.name,
            EVENTS_VIEW.name,
            APPARATUS_EVENTS_SIGNUP.name,
            FORMS_VIEW.name,
            MINUTES_VIEW.name,
            DOCUMENTS_VIEW.name,
            LOCATIONS_VIEW.name,
            # Raising your own purchase requests, expense reports and check
            # requests. Own-records-only: a holder without finance.view sees
            # and acts on only the requests they raised (endpoints/finance.py).
            # Seeded here and not on the rank lists, so a department can
            # withdraw it by editing this one position.
            FINANCE_REQUEST.name,
            # apparatus.view is deliberately absent — see
            # _LINE_MEMBER_PERMISSIONS. The fleet pages are a maintenance
            # and compliance workspace; the crew work a member does on a rig
            # runs on the inventory.check_* grants above.
            #
            # notifications.view is deliberately absent. It gates the
            # department's notification *rules* — org-level configuration a
            # member has no call to read.
            #
            # It does NOT open the organization-wide send log: that is
            # `GET /notifications/logs?scope=organization`, which
            # `_resolve_log_scope` gates on `notifications.manage`, the same
            # grant as the org-wide read-all write beside it.
            #
            # Withholding view costs a member nothing they can act on: their
            # inbox (`GET /notifications/my`) and their own send log
            # (`GET /notifications/logs`, whose default `scope=mine`
            # filters to the caller) are both gated on authentication
            # alone. Granting it to fix "my notifications do not load" is
            # the wrong lever — it hands over the rules and still does not
            # reach the audit view.
        ],
    },
}


#: The position slugs that are the system mirror of an operational rank.
#:
#: Each of these positions carries the rank registry's own permission list
#: (the aliasing pitfall #23 describes), so a member who holds the matching
#: rank gains nothing from also holding the position — and a member who holds
#: the position without the rank reads as "Firefighter" in one column and
#: blank in the other. The member screens therefore keep these out of the
#: position pickers and off the roster chips: a rank is set in the Rank
#: field, never by assigning a position named after it. The positions screen
#: still lists them, because that is where their stored grants are edited.
RANK_MIRRORING_POSITION_SLUGS: frozenset[str] = frozenset(OPERATIONAL_RANKS)

#: What a position is. An **office** is a permission-bearing job (Treasurer,
#: Quartermaster, Training Officer); a **committee** is a group a member
#: serves on (History Committee), recorded like an office but granting
#: nothing; a **system** position is the platform's own -- the baseline
#: `member`, the `it_manager` owner, and the mirrors of the operational
#: ranks -- and is never offered as either on the member screens.
POSITION_KIND_OFFICE = "office"
POSITION_KIND_COMMITTEE = "committee"
POSITION_KIND_SYSTEM = "system"
POSITION_KINDS: tuple[str, ...] = (
    POSITION_KIND_OFFICE,
    POSITION_KIND_COMMITTEE,
    POSITION_KIND_SYSTEM,
)

#: The seeded slugs that are the platform's own rather than a department's
#: office: the rank mirrors, the baseline member position and the owner.
SYSTEM_POSITION_SLUGS: frozenset[str] = RANK_MIRRORING_POSITION_SLUGS | frozenset(
    {"member", "it_manager"}
)

#: The seeded committee slugs, by name so a migration and a test can list them.
COMMITTEE_POSITION_SLUGS: frozenset[str] = frozenset(
    slug
    for slug, definition in DEFAULT_POSITIONS.items()
    if definition.get("kind") == POSITION_KIND_COMMITTEE
)


def position_kind_for(slug: str | None) -> str:
    """The kind a seeded slug carries; an unknown slug is an office."""
    if not slug:
        return POSITION_KIND_OFFICE
    definition = DEFAULT_POSITIONS.get(slug)
    if definition and definition.get("kind") in POSITION_KINDS:
        return str(definition["kind"])
    if slug in SYSTEM_POSITION_SLUGS:
        return POSITION_KIND_SYSTEM
    return POSITION_KIND_OFFICE


# Every seeded definition states its kind. The committees state theirs
# inline; the rest are settled here so a new office cannot be added without
# being one, and the system set stays one list.
for _slug, _definition in DEFAULT_POSITIONS.items():
    _definition.setdefault(
        "kind",
        (
            POSITION_KIND_SYSTEM
            if _slug in SYSTEM_POSITION_SLUGS
            else POSITION_KIND_OFFICE
        ),
    )

# A committee carries the baseline, as a copy (never the `member` list object:
# pitfall #23 is what sharing it would reintroduce).
for _slug in COMMITTEE_POSITION_SLUGS:
    DEFAULT_POSITIONS[_slug]["permissions"] = list(
        DEFAULT_POSITIONS["member"]["permissions"]
    )

# The one committee grant beyond the baseline: the Community Outreach Team
# records the CRR activities its members deliver (owner decision, 2026-11-22).
DEFAULT_POSITIONS["community_outreach_team"]["permissions"].append(CRR_RECORD.name)

# The trained members who run juvenile firesetter intervention (owner decision,
# 2026-11-29): the baseline, as its own copy (pitfall #23), plus the cases.
DEFAULT_POSITIONS["youth_firesetter_interventionist"] = {
    "name": "Youth Firesetter Interventionist",
    "slug": "youth_firesetter_interventionist",
    "description": (
        "Trained members who work juvenile firesetter intervention referrals"
    ),
    "is_system": True,
    "priority": 55,
    "kind": POSITION_KIND_OFFICE,
    "permissions": list(DEFAULT_POSITIONS["member"]["permissions"])
    + [YOUTH_FIRESETTER_MANAGE.name],
}

# Whoever runs the department's physicals (owner request, 2026-12-21): the
# baseline, as its own copy (pitfall #23), plus medical screening. These are
# health records, so no other seeded position holds them; a department widens
# that itself. tests/test_physicals_coordinator_position.py holds the set, and
# migration 5d1a7c93e0b4 gives existing departments the position.
DEFAULT_POSITIONS["physicals_coordinator"] = {
    "name": "Physicals Coordinator",
    "slug": "physicals_coordinator",
    "description": "Books physicals, records results and tracks medical clearance",
    "is_system": True,
    "priority": 55,
    "kind": POSITION_KIND_OFFICE,
    "permissions": list(DEFAULT_POSITIONS["member"]["permissions"])
    + [
        MEDICAL_SCREENING_VIEW.name,
        MEDICAL_SCREENING_VIEW_DETAILS.name,
        MEDICAL_SCREENING_MANAGE.name,
    ],
}

# The Chief's and the President's administrative aides (owner decision,
# 2026-12-28): the baseline, as each one's own copy (pitfall #23), plus the
# office work an aide does and read-only oversight. Neither changes member
# records, gives out positions, approves money or staffs a shift; a department
# widens that itself. "Administrative" is in the name because a plain "Chief's
# aide" is often the Chief's driver, an operational job.
# tests/test_administrative_aide_positions.py holds the set, and migration
# 3f9b6d20c8e7 gives existing departments the positions.
_AIDE_OFFICE_WORK = [
    USERS_VIEW.name,
    USERS_VIEW_CONTACT.name,
    # Without APPARATUS_EVENTS_MANAGE, which every other list holding this one
    # carries: it assigns members to crew seats.
    EVENTS_MANAGE.name,
    CRR_RECORD.name,
    MEETINGS_MANAGE.name,
    MINUTES_MANAGE.name,
    DOCUMENTS_MANAGE.name,
    FORMS_MANAGE.name,
    REPORTS_VIEW.name,
    COMPLIANCE_VIEW.name,
]
DEFAULT_POSITIONS["chief_administrative_aide"] = {
    "name": "Administrative Aide to the Chief",
    "slug": "chief_administrative_aide",
    "description": "Handles the Chief's office work; not an operational position",
    "is_system": True,
    "priority": 55,
    "kind": POSITION_KIND_OFFICE,
    "permissions": list(DEFAULT_POSITIONS["member"]["permissions"])
    + _AIDE_OFFICE_WORK
    + [APPARATUS_VIEW.name, FACILITIES_VIEW.name],
}
DEFAULT_POSITIONS["president_administrative_aide"] = {
    "name": "Administrative Aide to the President",
    "slug": "president_administrative_aide",
    "description": "Handles the President's office work; not an operational position",
    "is_system": True,
    "priority": 55,
    "kind": POSITION_KIND_OFFICE,
    "permissions": list(DEFAULT_POSITIONS["member"]["permissions"]) + _AIDE_OFFICE_WORK,
}


def position_mirrors_rank(slug: str | None, is_system: bool | None) -> bool:
    """Whether a stored position is the system mirror of an operational rank.

    Only a *system* row counts. An EMS-only service is never seeded a
    ``firefighter`` position, and one it creates itself under that name is its
    own office, offered wherever its other custom positions are.
    """
    return bool(is_system) and slug in RANK_MIRRORING_POSITION_SLUGS


def default_positions_for(organization_type: str | None) -> dict[str, dict]:
    """The default positions an agency of this type should be seeded.

    An EMS-only service has no firefighters and never will, and its engineer is
    a Driver / Operator. Everything else in the registry is
    administrative or universal and is seeded to every agency.

    The returned definitions are **shallow** copies, and must stay that way:
    ``DEFAULT_POSITIONS[slug]["permissions"]`` *is* the rank registry's list
    object for the seven rank-mirroring slugs (pitfall #23), and copying the
    list would quietly end the aliasing that
    ``tests/test_rank_registry_agreement.py`` asserts. Only ``name`` is
    rewritten, so a caller reading ``permissions`` still gets the shared list.
    """
    return {
        slug: {
            **definition,
            "name": label_for(slug, organization_type, definition["name"]),
        }
        for slug, definition in DEFAULT_POSITIONS.items()
        if is_seeded_for(slug, organization_type)
    }


# Backward-compatible alias
DEFAULT_ROLES = DEFAULT_POSITIONS


def get_admin_position_slugs() -> list[str]:
    """
    Get list of position slugs that should have access to the Members admin page.
    """
    return [
        "it_manager",
        "fire_chief",
        "deputy_chief",
        "assistant_chief",
        "captain",
        "president",
        "vice_president",
        "secretary",
        "quartermaster",
        "membership_coordinator",
    ]


# Backward-compatible alias
get_admin_role_slugs = get_admin_position_slugs
