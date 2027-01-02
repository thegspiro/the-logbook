"""
API Router v1

Combines all API route modules into a single router.
"""

from fastapi import APIRouter, Depends

from app.api.dependencies import require_module
from app.api.public import site as public_site_pages

# Import route modules
from app.api.v1 import onboarding, public_portal_admin
from app.api.v1.endpoints import (
    admin_hours,
    admin_hub,
    analytics,
    apparatus,
    apparatus_events,
    attendance_waiver_requests,
    audit_logs,
    auth,
    calcom_sync,
    compliance_config,
    compliance_officer,
    course_cohorts,
    course_syllabus,
    crr,
    dashboard,
    documents,
    elections,
    email_templates,
    equipment_check,
    error_logs,
    evaluations,
    event_attendance_petitions,
    event_requests,
    events,
    external_shift_hours,
    external_training,
    facilities,
    finance,
    forms,
    google_calendar_oauth,
    google_workspace,
    grants,
    historical_import,
    history,
    history_articles,
    history_documents,
    history_events,
    history_import,
    history_media,
    history_public,
    history_stations,
    hours_board,
    integrations,
    inventory,
    inventory_kiosk,
    inventory_last_seen,
    inventory_nfc,
    ip_security,
    knowledge_test_library,
    knowledge_tests,
    labels,
    leave_requests,
    legal_documents,
    locations,
    mcp_keys,
    mcp_oauth,
    mcp_oauth_admin,
    medical_screening,
    medical_supplies,
    meeting_waiver_requests,
    meetings,
    member_audience,
    member_badges,
    member_id_cards,
    member_leaves,
    member_past_positions,
    member_qualifications,
    member_retirement,
    member_service_history,
    member_status,
    member_supervisors,
    membership_pipeline,
    message_history,
    messages,
    minutes,
    minutes_records,
    nfc_activity,
    nfc_tags,
    notifications,
    officers,
    operational_ranks,
    org_chart,
    organizations,
    outlook_calendar_oauth,
    outreach_goals,
    outside_conflicts,
    outside_database,
    outside_signups,
    past_meetings,
    platform_analytics,
    public_site,
    qualifications,
    quickbooks_online,
    reimbursement_requests,
    reports,
    roles,
    salesforce_sync,
    scheduled,
    scheduling,
    scheduling_module_config,
    security_monitoring,
    shift_completion,
    shift_evaluation_templates,
    shift_evaluations,
    shift_history_import,
    short_links,
    signup_reviews,
    skill_evaluations,
    skills_testing,
    staffing_clearance,
    station_documents,
    stations,
    storefront,
    suggestions,
    system_notices,
    testing_checklist,
    training,
    training_enhancements,
    training_module_config,
    training_programs,
    training_sessions,
    training_submissions,
    training_waivers,
    users,
    youth_firesetter,
    zeffy,
)
from app.core.security_middleware import verify_csrf_token


def module_gate(module: str, label: str | None = None) -> list:
    """``dependencies=`` for a router owned by one configurable module.

    Gating here rather than per-endpoint is the point: a route added to an
    already-gated module inherits the gate, so the invariant cannot be lost
    by somebody forgetting a decorator on a new handler.

    A router is gated only when the module owns its data outright. Three
    kinds of router are deliberately left ungated, and each has a reason
    that is not "we did not get to it":

    * **Essential modules** — members, events, documents, roles, settings.
      ``ModuleSettings`` has no field for them and ``get_enabled_modules``
      always reports them, so a gate would be a permanent no-op.
    * **Cross-module infrastructure** — ``locations`` (the simplified stand-in
      the app serves when Facilities is off, so gating it on Facilities would
      remove the fallback along with the feature), ``forms`` (see below),
      ``labels`` and ``nfc_tags`` (printing
      and tag scanning for apparatus, facilities, prospects and members
      alike), ``email_templates`` (the templates behind mail the app sends
      regardless of which screens exist), and ``analytics`` and ``compliance``
      (which read across several modules at once), and ``signup_reviews``
      (imported shift and event sign-ups, each held to its own module's
      permission, and the shifts left out while Scheduling is switched off;
      turning Integrations off once an import is finished must not hide the
      questions it left).
    * **Platform and session surfaces** — auth, onboarding, audit, errors,
      security, platform analytics, scheduled tasks, and the dashboard and
      admin hub, which gate their own contents block by block because they
      deliberately span modules.

    ``forms`` is the one module gated in the UI and deliberately not here,
    and the asymmetry is the decision rather than an omission: the flag
    governs whether a department builds its own forms, not whether the form
    engine runs. Prospective Members' stage configuration lists published
    forms and ``FieldRenderer`` calls ``/forms/member-lookup`` from inside
    prospect applications and event requests, so gating this router would
    break screens belonging to modules that are still switched on. The
    builder screen carries the module gate instead, matching the navigation.
    ``UI_ONLY_GATES`` in tests/test_module_api_gating.py holds the same
    reasoning where the parity test can enforce it.

    ``admin_hours`` is ungated for a different reason: it is a real module
    with a frontend, a nav entry and its own permissions, but no
    ``ModuleSettings`` field, so there is nothing to gate on yet. Giving it a
    flag is a separate change.
    """
    return [Depends(require_module(module, label))]


api_router = APIRouter(dependencies=[Depends(verify_csrf_token)])

# Include route modules
api_router.include_router(onboarding.router)
api_router.include_router(events.router, prefix="/events", tags=["events"])
api_router.include_router(
    event_attendance_petitions.router, prefix="/events", tags=["events"]
)
api_router.include_router(event_requests.router, tags=["event-requests"])
api_router.include_router(
    apparatus_events.router, prefix="/apparatus-events", tags=["apparatus-events"]
)
api_router.include_router(crr.router, prefix="/crr", tags=["crr"])
api_router.include_router(
    youth_firesetter.router, prefix="/youth-firesetter", tags=["youth-firesetter"]
)
api_router.include_router(
    outreach_goals.router, prefix="/outreach-goals", tags=["outreach-goals"]
)
api_router.include_router(
    member_audience.router, prefix="/member-audience", tags=["member-audience"]
)
api_router.include_router(locations.router, prefix="/locations", tags=["locations"])
api_router.include_router(roles.router, prefix="/roles", tags=["roles"])
api_router.include_router(users.router, prefix="/users", tags=["users"])
api_router.include_router(nfc_tags.router, prefix="/nfc-tags", tags=["nfc-tags"])
api_router.include_router(
    nfc_activity.router, prefix="/nfc-activity", tags=["nfc-activity"]
)
api_router.include_router(
    organizations.router, prefix="/organization", tags=["organization"]
)
api_router.include_router(
    apparatus.router,
    prefix="/apparatus",
    tags=["apparatus"],
    dependencies=module_gate("apparatus", "Apparatus"),
)
api_router.include_router(
    facilities.router,
    prefix="/facilities",
    tags=["facilities"],
    dependencies=module_gate("facilities", "Facilities"),
)
api_router.include_router(
    security_monitoring.router, prefix="/security", tags=["security"]
)
api_router.include_router(
    ip_security.router, prefix="/ip-security", tags=["ip-security"]
)
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(dashboard.router, prefix="/dashboard", tags=["dashboard"])
api_router.include_router(admin_hub.router, prefix="/admin-hub", tags=["admin-hub"])
api_router.include_router(
    system_notices.router, prefix="/system-notices", tags=["system-notices"]
)
api_router.include_router(
    training.router,
    prefix="/training",
    tags=["training"],
    dependencies=module_gate("training", "Training"),
)
# Online knowledge tests: authoring, delivery, grading and officer review.
api_router.include_router(
    knowledge_tests.router,
    prefix="/training/knowledge-tests",
    tags=["training"],
    dependencies=module_gate("training", "Training"),
)
# The knowledge-test library: topic categories and reusable question banks.
api_router.include_router(
    knowledge_test_library.router,
    prefix="/training/knowledge-test-library",
    tags=["training"],
    dependencies=module_gate("training", "Training"),
)
# The skill-evaluation definitions behind shift-report skill scores. Mounted
# under /training like the rest of the module; the routes it replaced lived in
# training.py at the same paths.
api_router.include_router(
    skill_evaluations.router,
    prefix="/training/skill-evaluations",
    tags=["training"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    training_programs.router,
    prefix="/training/programs",
    tags=["training-programs"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    training_sessions.router,
    prefix="/training/sessions",
    tags=["training-sessions"],
    dependencies=module_gate("training", "Training"),
)
# Syllabus routes hang off the existing course paths
# (/training/courses/{id}/classes), so they are mounted on the same prefix as
# the course CRUD in training.py rather than getting a prefix of their own.
api_router.include_router(
    course_syllabus.router,
    prefix="/training/courses",
    tags=["course-syllabus"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    course_cohorts.router,
    prefix="/training/cohorts",
    tags=["course-cohorts"],
    dependencies=module_gate("training", "Training"),
)
# The prospect pipeline reaches in here: an ``election_vote`` stage renders
# ElectionPackageSection, which lists draft elections. Elections defaults off
# while Prospective Members defaults on, so a department that built an
# election stage without switching Elections on now gets the module error
# rather than a silent empty list — which is the honest answer, and names the
# switch that fixes it.
api_router.include_router(
    elections.router,
    prefix="/elections",
    tags=["elections"],
    dependencies=module_gate("elections", "Elections"),
)
# Gated with Elections, the module it serves: confirming what a new
# installation's voters attended must not need Meeting Minutes switched on.
api_router.include_router(
    past_meetings.router,
    prefix="/past-meetings",
    tags=["elections"],
    dependencies=module_gate("elections", "Elections"),
)
api_router.include_router(
    inventory.router,
    prefix="/inventory",
    tags=["inventory"],
    dependencies=module_gate("inventory", "Inventory"),
)
api_router.include_router(
    inventory_kiosk.router,
    prefix="/inventory",
    tags=["inventory"],
    dependencies=module_gate("inventory", "Inventory"),
)
api_router.include_router(
    inventory_last_seen.router,
    prefix="/inventory",
    tags=["inventory"],
    dependencies=module_gate("inventory", "Inventory"),
)
api_router.include_router(
    inventory_nfc.router,
    prefix="/inventory",
    tags=["inventory"],
    dependencies=module_gate("inventory", "Inventory"),
)
api_router.include_router(
    medical_supplies.router,
    prefix="/medical-supplies",
    tags=["medical-supplies"],
    dependencies=module_gate("medical_supplies", "Medical Supplies"),
)
api_router.include_router(
    storefront.router,
    prefix="/store",
    tags=["storefront"],
    dependencies=module_gate("storefront", "Department Store"),
)
api_router.include_router(labels.router, tags=["labels"])
api_router.include_router(
    member_id_cards.router, prefix="/member-id-cards", tags=["member-id-cards"]
)
api_router.include_router(
    member_badges.router, prefix="/member-badges", tags=["member-badges"]
)
api_router.include_router(
    hours_board.router, prefix="/hours-board", tags=["hours-board"]
)
api_router.include_router(station_documents.router, tags=["station-documents"])
# Ungated: a station is how members reach whichever modules are on.
api_router.include_router(stations.router, tags=["stations"])
api_router.include_router(forms.router, prefix="/forms", tags=["forms"])
api_router.include_router(
    training_submissions.router,
    prefix="/training/submissions",
    tags=["training-submissions"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    shift_completion.router,
    prefix="/training/shift-reports",
    tags=["shift-completion"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    external_training.router,
    prefix="/training/external",
    tags=["external-training"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    shift_evaluations.router,
    prefix="/training/shift-evaluations",
    tags=["shift-evaluations"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    shift_evaluation_templates.router,
    prefix="/training/shift-evaluation-templates",
    tags=["shift-evaluation-templates"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    training_module_config.router,
    prefix="/training/module-config",
    tags=["training-module-config"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    email_templates.router, prefix="/email-templates", tags=["email-templates"]
)
api_router.include_router(
    legal_documents.router, prefix="/legal-documents", tags=["legal-documents"]
)
api_router.include_router(officers.router, prefix="/officers", tags=["officers"])
api_router.include_router(org_chart.router, prefix="/org-chart", tags=["org-chart"])
api_router.include_router(
    message_history.router, prefix="/message-history", tags=["message-history"]
)
api_router.include_router(member_status.router, prefix="/users", tags=["member-status"])
api_router.include_router(
    staffing_clearance.router, prefix="/users", tags=["staffing-clearance"]
)
api_router.include_router(
    member_retirement.router, prefix="/users", tags=["member-status"]
)
api_router.include_router(
    member_service_history.router, prefix="/users", tags=["member-status"]
)
api_router.include_router(
    member_past_positions.router, prefix="/users", tags=["member-positions"]
)
api_router.include_router(
    member_supervisors.router, prefix="/users", tags=["member-supervisors"]
)
api_router.include_router(
    member_qualifications.router, prefix="/users", tags=["member-qualifications"]
)
api_router.include_router(
    qualifications.router, prefix="/qualifications", tags=["qualifications"]
)
api_router.include_router(
    membership_pipeline.router,
    prefix="/prospective-members",
    tags=["prospective-members"],
    dependencies=module_gate("prospective_members", "Prospective Members"),
)
api_router.include_router(
    medical_screening.router,
    prefix="/medical-screening",
    tags=["medical-screening"],
    dependencies=module_gate("medical_screening", "Medical Screening"),
)
api_router.include_router(
    short_links.router,
    prefix="/links",
    tags=["links"],
    dependencies=module_gate("links", "Short Links"),
)
api_router.include_router(
    history.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_import.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_media.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_documents.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_events.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_public.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_articles.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(
    history_stations.router,
    prefix="/history",
    tags=["history"],
    dependencies=module_gate("history", "History"),
)
api_router.include_router(documents.router, prefix="/documents", tags=["documents"])
# Ahead of the meetings router: its /{meeting_id} also matches
# /meetings/waiver-requests, and would answer the GET with a 422 for a
# meeting id that is not a UUID. TestRouterOrder pins the order.
api_router.include_router(
    meeting_waiver_requests.router,
    prefix="/meetings/waiver-requests",
    tags=["meetings"],
    dependencies=module_gate("minutes", "Meeting Minutes"),
)
api_router.include_router(
    meetings.router,
    prefix="/meetings",
    tags=["meetings"],
    dependencies=module_gate("minutes", "Meeting Minutes"),
)
api_router.include_router(
    minutes.router,
    prefix="/minutes-records",
    tags=["minutes"],
    dependencies=module_gate("minutes", "Meeting Minutes"),
)
api_router.include_router(
    minutes_records.router,
    prefix="/minutes-records",
    tags=["minutes"],
    dependencies=module_gate("minutes", "Meeting Minutes"),
)
api_router.include_router(
    scheduling.router,
    prefix="/scheduling",
    tags=["scheduling"],
    dependencies=module_gate("scheduling", "Scheduling"),
)
api_router.include_router(
    external_shift_hours.router,
    prefix="/scheduling/external-hours",
    tags=["scheduling"],
    dependencies=module_gate("scheduling", "Scheduling"),
)
api_router.include_router(
    shift_history_import.router,
    prefix="/scheduling/history-import",
    tags=["scheduling"],
    dependencies=module_gate("scheduling", "Scheduling"),
)
api_router.include_router(
    scheduling_module_config.router,
    prefix="/scheduling/shift-settings",
    tags=["scheduling-module-config"],
    dependencies=module_gate("scheduling", "Scheduling"),
)
api_router.include_router(
    equipment_check.router,
    prefix="/equipment-checks",
    tags=["equipment-checks"],
    # Inventory, not Scheduling: a checklist is a list of inventory items, and
    # the templates carry FKs into inventory_items / inventory_lots. The crew
    # still perform checks from the shift screen, but the data is Inventory's.
    # Migration 7e2f11397849 switches Inventory back on for any department
    # that had it off and is using checks, so nothing goes dark on upgrade.
    dependencies=module_gate("inventory", "Inventory"),
)
api_router.include_router(
    reports.router,
    prefix="/reports",
    tags=["reports"],
    dependencies=module_gate("reports", "Reports"),
)
# Member evaluations sit in the Reports area, so they follow its module switch.
api_router.include_router(
    evaluations.router,
    prefix="/evaluations",
    tags=["evaluations"],
    dependencies=module_gate("reports", "Reports"),
)
api_router.include_router(
    notifications.router,
    prefix="/notifications",
    tags=["notifications"],
    dependencies=module_gate("notifications", "Notifications"),
)
# Deliberately ungated. Department messages surface in every member's
# dashboard feed, and the communications flag defaults to False — gating this
# on it would delete a live feature from every existing installation on
# upgrade, which is the trap CLAUDE.md pitfall 19 describes. The same goes for
# message_history above, which is email-delivery diagnostics rather than a
# module screen.
api_router.include_router(messages.router, prefix="/messages", tags=["messages"])
# Ungated for the same reason as messages: the communications flag defaults to
# False and none of this module's screens honour it, so gating only this
# router would hide the suggestion boxes on almost every installation.
api_router.include_router(
    suggestions.router, prefix="/suggestions", tags=["suggestions"]
)
api_router.include_router(analytics.router, prefix="/analytics", tags=["analytics"])
api_router.include_router(
    platform_analytics.router, prefix="/platform-analytics", tags=["platform-analytics"]
)
api_router.include_router(error_logs.router, prefix="/errors", tags=["errors"])
api_router.include_router(audit_logs.router, prefix="/audit-logs", tags=["audit-logs"])
# The in-app testing home's shared run. Writing is open to any signed-in
# member by design — proving a gate refuses the right people means testing
# from those accounts — while reading everyone's marks needs settings.manage.
# The module gate is the department's own switch: a department that has
# finished setting up turns the whole checklist off.
api_router.include_router(
    testing_checklist.router,
    prefix="/testing-checklist",
    tags=["testing-checklist"],
    dependencies=module_gate("testing", "Testing Checklist"),
)
# Before ``integrations.router``: its ``/{integration_id}`` would otherwise
# capture ``/integrations/historical-imports``.
api_router.include_router(
    historical_import.router,
    prefix="/integrations/historical-imports",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    outside_conflicts.router,
    prefix="/integrations/outside-database/conflicts",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    outside_signups.router,
    prefix="/integrations/outside-database/signups",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    outside_database.router,
    prefix="/integrations/outside-database",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    signup_reviews.router, prefix="/signup-reviews", tags=["signup-reviews"]
)
api_router.include_router(
    integrations.router,
    prefix="/integrations",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    salesforce_sync.router,
    prefix="/integrations/salesforce",
    tags=["salesforce-sync"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    google_calendar_oauth.router,
    prefix="/integrations/google-calendar",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    outlook_calendar_oauth.router,
    prefix="/integrations/outlook",
    tags=["integrations"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    calcom_sync.router,
    prefix="/integrations/calcom",
    tags=["calcom"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    mcp_keys.router,
    prefix="/integrations/claude-mcp",
    tags=["claude-mcp"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    mcp_oauth_admin.router,
    prefix="/integrations/claude-mcp/oauth",
    tags=["claude-mcp"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    mcp_oauth.router,
    prefix="/mcp-oauth",
    tags=["claude-mcp"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    google_workspace.router,
    prefix="/integrations/google-workspace",
    tags=["google-workspace"],
    dependencies=module_gate("integrations", "Integrations"),
)
api_router.include_router(
    scheduled.router, prefix="/scheduled", tags=["scheduled-tasks"]
)
# Mounted before training_waivers, whose /{waiver_id} also matches the path
# /training/waivers/requests. Starlette prefers a full match over a method-only
# one, and that router has only PATCH and DELETE there, so today the order
# changes nothing; it matters if it ever gains a GET or POST /{waiver_id}.
# TestRouterOrder in tests/test_attendance_waiver_endpoints.py pins the order.
api_router.include_router(
    attendance_waiver_requests.router,
    prefix="/training/waivers/requests",
    tags=["training-waivers"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    training_waivers.router,
    prefix="/training/waivers",
    tags=["training-waivers"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    skills_testing.router,
    prefix="/training/skills-testing",
    tags=["skills-testing"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(member_leaves.router, prefix="/users", tags=["member-leaves"])
api_router.include_router(
    leave_requests.router, prefix="/users", tags=["leave-requests"]
)
api_router.include_router(
    operational_ranks.router, prefix="/operational-ranks", tags=["operational-ranks"]
)
api_router.include_router(
    admin_hours.router, prefix="/admin-hours", tags=["admin-hours"]
)
api_router.include_router(
    grants.router,
    prefix="/grants",
    tags=["grants"],
    dependencies=module_gate("grants", "Grants & Fundraising"),
)
api_router.include_router(
    zeffy.router,
    prefix="/grants/zeffy",
    tags=["grants"],
    dependencies=module_gate("grants", "Grants & Fundraising"),
)
api_router.include_router(
    finance.router,
    prefix="/finance",
    tags=["finance"],
    dependencies=module_gate("finance", "Finance"),
)
api_router.include_router(
    reimbursement_requests.router,
    prefix="/finance",
    tags=["finance"],
    dependencies=module_gate("finance", "Finance"),
)
api_router.include_router(
    quickbooks_online.router,
    prefix="/finance/quickbooks",
    tags=["finance"],
    dependencies=module_gate("finance", "Finance"),
)
api_router.include_router(
    training_enhancements.router,
    prefix="/training",
    tags=["training-enhancements"],
    dependencies=module_gate("training", "Training"),
)
api_router.include_router(
    compliance_officer.router,
    prefix="/compliance",
    tags=["compliance-officer"],
)
api_router.include_router(
    compliance_config.router,
    prefix="/compliance",
    tags=["compliance-config"],
)
api_router.include_router(
    public_portal_admin.router,
    dependencies=module_gate("public_info", "Public Information"),
)
api_router.include_router(
    public_site.router,
    prefix="/public-site",
    tags=["public-site"],
    dependencies=module_gate("public_info", "Public Information"),
)
api_router.include_router(
    public_site_pages.preview_router,
    dependencies=module_gate("public_info", "Public Information"),
)


# Placeholder routes
@api_router.get("/")
async def api_root():
    """API v1 root endpoint"""
    return {
        "message": "The Logbook API v1",
        "version": "1.0.0",
        "endpoints": {
            "docs": "/docs",
            "health": "/health",
            "onboarding": "/api/v1/onboarding/status",
            "auth": "/api/v1/auth",
            "users": "/api/v1/users",
            "organization": "/api/v1/organization",
            "roles": "/api/v1/roles",
            "events": "/api/v1/events",
            "locations": "/api/v1/locations",
            "training_courses": "/api/v1/training/courses",
            "training_sessions": "/api/v1/training/sessions",
            "training_cohorts": "/api/v1/training/cohorts",
            "training_programs": "/api/v1/training/programs",
            "training_external": "/api/v1/training/external",
            "elections": "/api/v1/elections",
            "inventory": "/api/v1/inventory",
            "medical_supplies": "/api/v1/medical-supplies",
            "apparatus": "/api/v1/apparatus",
            "facilities": "/api/v1/facilities",
            "security": "/api/v1/security",
            "ip_security": "/api/v1/ip-security",
            "email_templates": "/api/v1/email-templates",
            "legal_documents": "/api/v1/legal-documents",
            "officers": "/api/v1/officers",
            "org_chart": "/api/v1/org-chart",
            "forms": "/api/v1/forms",
            "documents": "/api/v1/documents",
            "meetings": "/api/v1/meetings",
            "minutes": "/api/v1/minutes-records",
            "scheduling": "/api/v1/scheduling",
            "reports": "/api/v1/reports",
            "notifications": "/api/v1/notifications",
            "analytics": "/api/v1/analytics",
            "platform_analytics": "/api/v1/platform-analytics",
            "errors": "/api/v1/errors",
            "integrations": "/api/v1/integrations",
            "prospective_members": "/api/v1/prospective-members",
            "public_portal": "/api/v1/public-portal",
            "admin_hours": "/api/v1/admin-hours",
            "message_history": "/api/v1/message-history",
        },
    }
