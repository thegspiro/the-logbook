import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockClearance } from '../../lib/clearance';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 11 — "Common Admin Tasks Quick Reference", on a
 * landscape tablet. The last chapter of the IT Manager guide.
 *
 * Oakville Fire Department as the earlier chapters left it: the roster
 * 03-admin-02-members loaded, the positions 03-admin-03-positions edited
 * (Training Officer with two scheduling grants more, Social Media
 * Coordinator, Casey Morgan holding Safety Officer too), and Jesse Marlowe
 * archived. Dana Whitfield, the System Owner, holds IT Manager (`*`) and signs
 * in with an authenticator app.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Reset Password sits behind each row's More actions menu on Member
 *   Management (MembersAdminPage rowMenuActions). The officer types the new
 *   password twice; nothing is emailed. POST /users/{id}/reset-password needs
 *   a recent step-up (require_stepup), signs the member's sessions out and
 *   clears a lockout (endpoints/users.py admin_reset_password).
 * - "Only an active member can sign in" is wrong: ACTIVE_ACCOUNT_STATUSES
 *   (models/user.py) is Active and Probationary, and login refuses every other
 *   status ("Account is inactive", endpoints/auth.py). The dialog is Change
 *   Member Status, opened from the pencil beside Status on the Membership card
 *   (MemberProfilePage), and offers what ALLOWED_STATUS_TRANSITIONS allows. A
 *   drop also writes a property return report and, by default, emails it
 *   (member_status.py change_member_status); it can be undone for a week.
 * - There is no screen showing one member's combined permissions: GET
 *   /roles/user/{id}/permissions exists, but no page calls it. Role Management
 *   cards show up to five permissions (Edit shows all); View by Position on
 *   Member Management shows counts and holders; Manage Positions shows one
 *   member's positions.
 * - There is no admin dashboard health view and no health page: the nearest
 *   real screen is Platform Analytics, whose System Health section counts
 *   error reports from seven days and colours the count green at none, yellow
 *   under ten and red from ten (PlatformAnalyticsPage). The command-line
 *   health check is left out.
 * - Reports export as CSV, Excel or PDF, each built and audited by the server
 *   (ExportControls, endpoints/reports.py report_exported).
 *
 * Every write is asserted, and any write this capture does not expect, and
 * any read none of its routes answers, fails the run at the end. Names are
 * invented; emails are at example.com, addresses from RFC 5737, phone numbers
 * in the 555-01xx range; the password and the authenticator code are
 * throwaway values.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';
const STAMP = '2026-12-01T15:00:00Z';

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

/** Six arbitrary digits; the step-up route below accepts only these. */
const AUTHENTICATOR_CODE = '482913';

/** A throwaway value that passes every rule on the reset form. */
const NEW_PASSWORD = 'Not-a-real-secret-73';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const day = (offset: number) => dayKey(zoneDay(offset));
const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute).toISOString();

// ── The permission catalog, as GET /roles/permissions/by-category serves it
// (get_permissions_by_category in core/permissions.py) ──

const CATALOG: [string, [string, string][]][] = [
  [
    'users',
    [
      ['users.view', 'View user list'],
      ['users.create', 'Create new users'],
      ['users.edit', 'Edit user information'],
      ['users.delete', 'Delete users'],
      ['users.view_contact', 'View user contact information'],
      ['users.view_consents', 'View member privacy consent records'],
      ['users.update_positions', 'Update user positions'],
    ],
  ],
  [
    'members',
    [
      ['members.view', 'View member list'],
      ['members.manage', 'Manage member profiles'],
      ['members.assign_positions', 'Assign positions to members'],
      ['members.manage_id_cards', 'Issue and revoke member ID card (NFC) credentials'],
      ['members.check_in', 'Check members in at an ID card check-in station'],
      ['members.create', 'Add prospective members to the recruitment pipeline'],
    ],
  ],
  [
    'positions',
    [
      ['positions.view', 'View positions'],
      ['positions.create', 'Create new positions'],
      ['positions.edit', 'Edit positions'],
      ['positions.update', 'Update positions'],
      ['positions.delete', 'Delete positions'],
      ['positions.manage_permissions', 'Manage position permissions'],
    ],
  ],
  [
    'organization',
    [
      ['organization.view', 'View organization info'],
      ['organization.edit', 'Edit organization info'],
      ['organization.update_settings', 'Update organization settings'],
      ['organization.template.manage', 'Export and import department configuration templates'],
      ['orgchart.manage', 'Maintain the department organizational chart'],
    ],
  ],
  [
    'settings',
    [
      ['settings.view', 'View settings'],
      ['settings.edit', 'Edit settings'],
      ['settings.manage', 'Full settings and admin management'],
      ['settings.manage_contact_visibility', 'Manage contact info visibility'],
      ['legal.propose', 'View legal documents and propose revisions'],
      ['legal.publish', 'Publish legal document revisions to the public pages'],
    ],
  ],
  [
    'security',
    [
      ['security.manage', 'Manage IP security and access controls'],
      ['security.kiosk_session', 'Run a long-lived station kiosk session'],
    ],
  ],
  [
    'training',
    [
      ['training.view', 'View training records'],
      ['training.manage', 'Manage training records'],
      ['training.configure', 'Configure training module settings'],
      ['training.view_all', 'View all training records across organization'],
      ['training.view_analytics', 'View department-wide shift report analytics'],
    ],
  ],
  [
    'compliance',
    [
      ['compliance.view', 'View compliance records'],
      ['compliance.manage', 'Manage compliance records'],
      ['medical_screening.view', 'View member medical screenings'],
      ['medical_screening.view_details', 'View the clinical detail of medical screenings (provider, results, notes)'],
      ['medical_screening.manage', 'Manage member medical screenings'],
    ],
  ],
  [
    'scheduling',
    [
      ['scheduling.view', 'View schedules'],
      ['scheduling.manage', 'Manage schedules'],
      ['scheduling.assign', 'Assign members to shifts'],
      ['scheduling.swap', 'Request and manage shift swaps'],
      ['scheduling.report', 'View shift reports and analytics'],
    ],
  ],
  [
    'inventory',
    [
      ['inventory.view', 'View gear, uniforms and equipment'],
      ['inventory.manage', 'Manage gear, uniforms and equipment'],
      ['inventory.view_medical', 'View medical supplies'],
      ['inventory.manage_medical', 'Manage medical supplies, stock lots, and expiration tracking'],
      ['inventory.check_view', 'View equipment check templates and results'],
      ['inventory.check_manage', 'Create and edit equipment check templates'],
      ['inventory.check_submit', 'Submit equipment checks on shifts'],
      ['inventory.kiosk', 'Open self-service checkout kiosk mode'],
      ['storefront.view', 'Browse the department store and track your own orders'],
      ['storefront.order', 'Place store orders'],
      ['storefront.manage', 'Manage the store catalog, order windows, orders, and payments'],
    ],
  ],
  [
    'meetings',
    [
      ['meetings.view', 'View meetings'],
      ['meetings.manage', 'Manage meetings'],
    ],
  ],
  [
    'elections',
    [
      ['elections.view', 'View elections'],
      ['elections.manage', 'Manage elections'],
    ],
  ],
  [
    'fundraising',
    [
      ['fundraising.view', 'View fundraising data'],
      ['fundraising.manage', 'Manage fundraising'],
    ],
  ],
  [
    'audit',
    [
      ['audit.view', 'View audit logs'],
      ['audit.export', 'Export audit logs'],
      ['audit.manage', 'Manage and clear diagnostic error logs'],
    ],
  ],
  [
    'events',
    [
      ['events.view', 'View events'],
      ['events.create', 'Create events'],
      ['events.edit', 'Edit events'],
      ['events.delete', 'Delete events'],
      ['events.manage', 'Manage all events'],
      ['events.reopen_attendance', 'Reopen finalized event attendance'],
      ['apparatus_events.signup', 'Sign up for crew seats on apparatus events'],
      ['apparatus_events.manage', 'Manage apparatus event templates, nights and crew assignments'],
      ['crr.record', 'Record community risk reduction activities and see the activity log'],
      ['crr.view_contact', 'View the resident address and contact details on CRR activities'],
      ['youth_firesetter.manage', 'Record and view juvenile firesetter intervention cases'],
    ],
  ],
  [
    'locations',
    [
      ['locations.view', 'View locations'],
      ['locations.create', 'Create locations'],
      ['locations.edit', 'Edit locations'],
      ['locations.delete', 'Delete locations'],
      ['locations.manage', 'Manage all locations'],
      ['locations.manage_nfc_tags', 'Write NFC check-in tags for rooms'],
    ],
  ],
  [
    'forms',
    [
      ['forms.view', 'View forms and submissions'],
      ['forms.manage', 'Create, edit, and manage forms'],
      ['sensitive_answers.view', 'View answers to form fields marked Sensitive'],
    ],
  ],
  [
    'admin',
    [
      ['admin.access', 'Full administrative access'],
      ['system.run_tasks', 'Trigger platform-wide background tasks'],
      ['system.manage_link_domain', 'Change the address links in outgoing email use'],
    ],
  ],
  [
    'minutes',
    [
      ['minutes.view', 'View meeting minutes'],
      ['minutes.manage', 'Create, edit, and manage meeting minutes'],
    ],
  ],
  [
    'documents',
    [
      ['documents.view', 'View documents'],
      ['documents.manage', 'Manage documents and folders'],
    ],
  ],
  [
    'apparatus',
    [
      ['apparatus.view', 'View apparatus and fleet information'],
      ['apparatus.create', 'Create new apparatus records'],
      ['apparatus.edit', 'Edit apparatus records'],
      ['apparatus.delete', 'Delete apparatus records'],
      ['apparatus.maintenance', 'Log and manage maintenance records'],
      ['apparatus.manage', 'Full apparatus and fleet management'],
      ['apparatus.approve_driver_exception', 'Approve exceptions to the EVOC driving requirement'],
      ['apparatus.manage_nfc_tags', 'Write NFC shift check-in tags for apparatus'],
    ],
  ],
  [
    'facilities',
    [
      ['facilities.view', 'View facilities and buildings'],
      [
        'facilities.view_sensitive',
        'View sensitive facility data (access codes, utility accounts, insurance, budgets, occupants)',
      ],
      ['facilities.create', 'Create new facility records'],
      ['facilities.edit', 'Edit facility records'],
      ['facilities.delete', 'Delete facility records'],
      ['facilities.maintenance', 'Log and manage facility maintenance'],
      ['facilities.manage', 'Full facility management'],
    ],
  ],
  ['analytics', [['analytics.view', 'View analytics and dashboards']]],
  [
    'integrations',
    [
      ['integrations.manage', 'Manage third-party integrations'],
      ['integrations.mcp_keys', 'Issue and revoke Claude MCP service keys'],
      ['integrations.historical_import', 'Import historical hours from a previous system'],
    ],
  ],
  [
    'notifications',
    [
      ['notifications.view', 'View notifications'],
      ['notifications.manage', 'Manage notification rules'],
    ],
  ],
  ['suggestions', [['suggestions.manage', 'Create and configure suggestion boxes and their reviewers']]],
  [
    'links',
    [
      ['links.view', "View the department's short links and their click counts"],
      ['links.manage', 'Create, change and delete short links'],
    ],
  ],
  [
    'reports',
    [
      ['reports.view', 'View and generate reports'],
      ['reports.manage', 'Create, edit, and delete saved reports'],
    ],
  ],
  [
    'evaluations',
    [
      ['evaluations.configure', 'Build evaluation templates and their workflows'],
      ['evaluations.manage', 'Open and close evaluation review periods'],
      ['evaluations.conduct', 'Evaluate members as their assigned evaluator'],
      ['evaluations.view_all', "View every member's evaluations and record that calibration is complete"],
      ['evaluations.delete', "Delete an evaluation, with a reason kept on the member's history"],
    ],
  ],
  [
    'admin_hours',
    [
      ['admin_hours.view', 'View own admin hours'],
      ['admin_hours.log', 'Log admin hours (clock in/out, manual entry)'],
      ['admin_hours.manage', 'Manage admin hours categories, approve/reject entries, view all members'],
    ],
  ],
  [
    'finance',
    [
      ['finance.view', 'View financial data and budgets'],
      ['finance.manage', 'Manage budgets, fiscal years, categories, and process payments'],
      ['finance.approve', 'Approve purchase requests, expenses, and check requests'],
      ['finance.configure_approvals', 'Manage approval chains and routing configuration'],
      ['finance.request', 'Create, submit and track your own purchase requests, expense reports and check requests'],
      ['finance.budget_review', "Adjust next year's budget requests during leadership review"],
    ],
  ],
  [
    'history',
    [
      ['history.view', 'View unpublished history records, research and change history'],
      ['history.manage', 'Create and edit history records, the title list and the clearance list'],
      ['history.publish', 'Publish history records to the department and the public'],
    ],
  ],
  [
    'prospective_members',
    [
      ['prospective_members.view', 'View prospective member pipeline'],
      ['prospective_members.manage', 'Manage prospective members and pipeline'],
      ['prospective_members.view_all', 'View every prospective member, assigned or not'],
    ],
  ],
];

const PERMISSION_CATEGORIES = CATALOG.map(([category, permissions]) => ({
  category,
  permissions: permissions.map(([name, description]) => ({ name, description, category })),
}));

// ── The positions setup kept, with the grants DEFAULT_POSITIONS seeds ──

/** slug, name, description, priority, kind, permissions (space-separated). */
const SEEDED: [string, string, string, number, string, string][] = [
  [
    'fire_chief',
    'Chief',
    'Highest-ranking officer with full operational and administrative authority',
    95,
    'system',
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose training.view training.view_all compliance.view scheduling.view inventory.check_view inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view fundraising.view audit.view events.view apparatus_events.signup locations.view forms.view minutes.view documents.view apparatus.view analytics.view notifications.view reports.view prospective_members.view prospective_members.view_all users.create users.edit users.delete users.update_positions members.manage members.manage_id_cards members.check_in prospective_members.manage members.assign_positions members.create positions.create positions.edit positions.update positions.delete positions.manage_permissions organization.edit organization.update_settings settings.edit settings.manage legal.publish orgchart.manage security.manage settings.manage_contact_visibility training.manage training.configure training.view_analytics compliance.manage scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_manage inventory.manage inventory.view_medical inventory.manage_medical storefront.manage meetings.manage elections.manage fundraising.manage audit.export audit.manage events.create events.edit events.delete events.manage apparatus_events.manage crr.record crr.view_contact youth_firesetter.manage events.reopen_attendance locations.create locations.edit locations.delete locations.manage forms.manage minutes.manage documents.manage apparatus.create apparatus.edit apparatus.delete apparatus.maintenance apparatus.manage apparatus.approve_driver_exception facilities.create facilities.edit facilities.delete facilities.maintenance facilities.manage facilities.view_sensitive integrations.manage notifications.manage suggestions.manage links.view links.manage evaluations.configure evaluations.manage evaluations.conduct evaluations.view_all evaluations.delete admin.access apparatus.manage_nfc_tags locations.manage_nfc_tags',
  ],
  [
    'deputy_chief',
    'Deputy Chief',
    "Second in command, oversees operations in the Chief's absence",
    90,
    'system',
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose training.view training.view_all compliance.view scheduling.view inventory.check_view inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view fundraising.view audit.view events.view apparatus_events.signup locations.view forms.view minutes.view documents.view apparatus.view analytics.view notifications.view reports.view prospective_members.view prospective_members.view_all users.create users.edit users.update_positions members.manage members.manage_id_cards members.check_in prospective_members.manage members.assign_positions members.create training.manage training.configure training.view_analytics compliance.manage scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_manage inventory.manage inventory.view_medical inventory.manage_medical storefront.manage meetings.manage elections.manage fundraising.manage events.create events.edit events.delete events.manage apparatus_events.manage crr.record crr.view_contact events.reopen_attendance locations.create locations.edit locations.delete locations.manage forms.manage minutes.manage documents.manage apparatus.create apparatus.edit apparatus.delete apparatus.maintenance apparatus.manage apparatus.approve_driver_exception facilities.create facilities.edit facilities.delete facilities.maintenance facilities.manage facilities.view_sensitive integrations.manage notifications.manage suggestions.manage links.view links.manage apparatus.manage_nfc_tags locations.manage_nfc_tags',
  ],
  [
    'assistant_chief',
    'Assistant Chief',
    'Assists the Chief and Deputy Chief with operational oversight',
    85,
    'system',
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose training.view training.view_all compliance.view scheduling.view inventory.check_view inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view fundraising.view audit.view events.view apparatus_events.signup locations.view forms.view minutes.view documents.view apparatus.view analytics.view notifications.view reports.view prospective_members.view prospective_members.view_all users.create users.edit users.update_positions members.manage members.manage_id_cards members.check_in prospective_members.manage members.assign_positions members.create training.manage training.configure training.view_analytics compliance.manage scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_manage inventory.manage inventory.view_medical inventory.manage_medical storefront.manage meetings.manage events.create events.edit events.manage apparatus_events.manage crr.record crr.view_contact events.reopen_attendance locations.create locations.edit locations.manage forms.manage minutes.manage documents.manage apparatus.create apparatus.edit apparatus.maintenance apparatus.manage apparatus.approve_driver_exception facilities.create facilities.edit facilities.maintenance facilities.manage facilities.view_sensitive notifications.manage suggestions.manage links.view links.manage apparatus.manage_nfc_tags locations.manage_nfc_tags',
  ],
  [
    'captain',
    'Captain',
    'Company officer responsible for crew management and operations',
    70,
    'system',
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose training.view training.view_all compliance.view scheduling.view inventory.check_view inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view fundraising.view audit.view events.view apparatus_events.signup locations.view forms.view minutes.view documents.view apparatus.view analytics.view notifications.view reports.view prospective_members.view prospective_members.view_all members.manage members.manage_id_cards members.check_in prospective_members.manage training.manage training.configure compliance.manage scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_manage events.create events.edit apparatus.edit apparatus.maintenance facilities.maintenance',
  ],
  [
    'lieutenant',
    'Lieutenant',
    'Company officer assisting the Captain with crew supervision',
    60,
    'system',
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose training.view training.view_all compliance.view scheduling.view inventory.check_view inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view fundraising.view audit.view events.view apparatus_events.signup locations.view forms.view minutes.view documents.view apparatus.view analytics.view notifications.view reports.view prospective_members.view prospective_members.view_all training.manage training.configure scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_manage apparatus.maintenance events.manage events.*',
  ],
  [
    'engineer',
    'Engineer / Driver Operator',
    'Apparatus operator responsible for vehicle operations and maintenance',
    40,
    'system',
    'members.view organization.view training.view compliance.view scheduling.view scheduling.swap inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view apparatus.view apparatus.maintenance locations.view',
  ],
  [
    'firefighter',
    'Firefighter',
    'Line firefighter with standard operational access',
    15,
    'system',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view',
  ],
  [
    'emt',
    'EMT',
    'Emergency medical technician with standard operational access',
    12,
    'system',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view',
  ],
  ['it_manager', 'IT Manager', 'System Owner \u2013 full system access for IT administration', 100, 'system', '*'],
  [
    'president',
    'President',
    'Organisation president with full administrative access',
    95,
    'office',
    'users.view users.create users.edit users.delete users.view_contact users.update_positions members.view members.manage members.manage_id_cards members.check_in prospective_members.manage prospective_members.view_all members.assign_positions members.create positions.view positions.create positions.edit positions.update positions.delete positions.manage_permissions organization.view organization.edit organization.update_settings settings.view legal.propose settings.edit settings.manage legal.publish orgchart.manage security.manage settings.manage_contact_visibility training.view training.manage training.configure training.view_all training.view_analytics compliance.view compliance.manage scheduling.view scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_manage inventory.view storefront.view storefront.order inventory.manage inventory.view_medical inventory.manage_medical storefront.manage meetings.view meetings.manage elections.view elections.manage fundraising.view fundraising.manage audit.view audit.export audit.manage events.view apparatus_events.signup events.create events.edit events.delete events.manage apparatus_events.manage crr.record crr.view_contact events.reopen_attendance locations.view locations.create locations.edit locations.delete locations.manage forms.view forms.manage minutes.view minutes.manage documents.view documents.manage apparatus.view apparatus.create apparatus.edit apparatus.delete apparatus.maintenance apparatus.manage facilities.view facilities.create facilities.edit facilities.delete facilities.maintenance facilities.manage analytics.view integrations.manage notifications.view notifications.manage suggestions.manage links.view links.manage reports.view reports.manage admin.access apparatus.manage_nfc_tags locations.manage_nfc_tags',
  ],
  [
    'vice_president',
    'Vice President',
    'Organisation vice president',
    80,
    'office',
    'users.view users.view_contact members.view members.manage members.manage_id_cards members.check_in prospective_members.manage prospective_members.view_all members.assign_positions positions.view organization.view settings.view legal.propose training.view compliance.view compliance.manage scheduling.view inventory.view storefront.view storefront.order meetings.view meetings.manage elections.view elections.manage fundraising.view fundraising.manage audit.view events.view apparatus_events.signup forms.view minutes.view minutes.manage documents.view apparatus.view facilities.view facilities.view_sensitive analytics.view notifications.view reports.view reports.manage apparatus.manage_nfc_tags locations.manage_nfc_tags',
  ],
  [
    'treasurer',
    'Treasurer',
    'Financial oversight, fundraising management, and budget reporting',
    75,
    'office',
    'users.view users.view_contact members.view positions.view organization.view storefront.view storefront.order settings.view legal.propose fundraising.view fundraising.manage finance.view finance.manage finance.approve finance.configure_approvals facilities.view facilities.view_sensitive meetings.view documents.view documents.manage reports.view reports.manage audit.view notifications.view',
  ],
  [
    'secretary',
    'Secretary',
    'Organisation secretary with record-keeping access',
    75,
    'office',
    'users.view users.create users.view_contact users.update_positions members.view members.manage members.manage_id_cards members.check_in prospective_members.manage prospective_members.view_all members.assign_positions positions.view organization.view storefront.view storefront.order settings.view legal.propose settings.manage_contact_visibility meetings.view meetings.manage compliance.view compliance.manage training.view elections.view elections.manage events.view apparatus_events.signup events.manage apparatus_events.manage crr.record locations.view forms.view forms.manage minutes.view minutes.manage documents.view documents.manage apparatus.view facilities.view notifications.view reports.view reports.manage members.create',
  ],
  [
    'board_of_directors',
    'Board of Directors',
    'Board member with governance oversight',
    70,
    'office',
    'users.view users.view_contact members.view positions.view organization.view storefront.view storefront.order settings.view legal.propose meetings.view elections.view fundraising.view audit.view minutes.view documents.view reports.view reports.manage notifications.view',
  ],
  [
    'quartermaster',
    'Quartermaster',
    'Manages gear, uniforms, and member issuance \u2014 and medical supplies too, unless the department appoints an EMS supply officer',
    85,
    'office',
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose inventory.view storefront.view storefront.order inventory.manage inventory.view_medical inventory.manage_medical storefront.manage inventory.check_manage compliance.view apparatus.view facilities.view locations.create',
  ],
  [
    'ems_supply_officer',
    'EMS Supply Officer',
    'Manages medical supplies, stock lots, and what is aboard each rig \u2014 without access to gear or uniforms',
    55,
    'office',
    'users.view members.view positions.view organization.view storefront.view storefront.order inventory.view_medical inventory.manage_medical inventory.check_view inventory.check_manage apparatus.view locations.view',
  ],
  [
    'public_outreach',
    'Community Outreach Manager',
    "Leads the department's community outreach and risk reduction work",
    55,
    'office',
    'users.view users.view_contact members.view positions.view organization.view storefront.view storefront.order events.view apparatus_events.signup events.create events.edit events.manage apparatus_events.manage crr.record crr.view_contact locations.view locations.create locations.edit locations.manage users.view_consents links.view links.manage scheduling.assign',
  ],
  [
    'communications_officer',
    'Communications Officer / PIO',
    'Website, social media, newsletters, and notification management',
    55,
    'office',
    'users.view users.view_contact members.view positions.view organization.view storefront.view storefront.order events.view apparatus_events.signup events.create events.edit events.manage apparatus_events.manage crr.record locations.view documents.view notifications.view notifications.manage suggestions.manage links.view links.manage users.view_consents',
  ],
  [
    'historian',
    'Historian',
    'Preserves department history, photos, and records',
    50,
    'office',
    'users.view members.view organization.view storefront.view storefront.order meetings.view minutes.view documents.view documents.manage events.view apparatus_events.signup notifications.view users.view_consents history.view history.manage history.publish',
  ],
  [
    'apparatus_officer',
    'Apparatus Officer',
    'Day-to-day fleet tracking, maintenance logging, and equipment checks, including the medical stock carried on the rigs',
    50,
    'office',
    'users.view members.view positions.view organization.view inventory.view storefront.view storefront.order inventory.manage inventory.view_medical inventory.manage_medical storefront.manage compliance.view locations.view inventory.check_view inventory.check_manage inventory.check_submit apparatus.view apparatus.create apparatus.edit apparatus.maintenance apparatus.manage_nfc_tags',
  ],
  [
    'membership_coordinator',
    'Membership Coordinator',
    'Manages member records, applications, and onboarding/offboarding',
    55,
    'office',
    'users.view users.create users.edit users.view_contact users.update_positions members.view members.manage members.manage_id_cards members.check_in prospective_members.manage prospective_members.view_all members.assign_positions members.create positions.view organization.view storefront.view storefront.order settings.view legal.propose compliance.view training.configure events.view apparatus_events.signup notifications.view',
  ],
  [
    'assistant_membership_coordinator',
    'Assistant Membership Coordinator',
    'Helps run the applicant pipeline alongside the Membership Coordinator',
    50,
    'office',
    'users.view members.view prospective_members.manage prospective_members.view_all positions.view organization.view storefront.view storefront.order events.view apparatus_events.signup notifications.view members.manage_id_cards',
  ],
  [
    'safety_officer',
    'Safety Officer',
    'Safety compliance, regulatory oversight, and department rule enforcement',
    65,
    'office',
    'users.view users.view_contact members.view positions.view organization.view training.view training.manage training.configure training.view_all compliance.view compliance.manage events.view apparatus_events.signup events.create events.edit inventory.view storefront.view storefront.order locations.view forms.view forms.manage documents.view documents.manage reports.view reports.manage apparatus.view facilities.view notifications.view',
  ],
  [
    'compliance_officer',
    'Compliance Officer',
    'Compliance records, attestations, annual compliance reporting, and compliance concerns',
    60,
    'office',
    'users.view members.view positions.view organization.view storefront.view storefront.order training.view training.view_all training.manage training.configure compliance.view compliance.manage reports.view reports.manage documents.view documents.manage forms.view events.view apparatus_events.signup notifications.view',
  ],
  [
    'training_officer',
    'Training Officer',
    'Manages training programs and events',
    65,
    'office',
    'users.view users.view_contact members.view positions.view organization.view storefront.view storefront.order training.view training.manage training.configure training.view_all training.view_analytics compliance.view compliance.manage scheduling.view apparatus.view facilities.view events.view apparatus_events.signup events.create events.edit events.manage apparatus_events.manage crr.record locations.view locations.create locations.edit locations.manage documents.view notifications.view reports.view reports.manage',
  ],
  [
    'fundraising_chair',
    'Fundraising Chair',
    'Organises and manages department fundraising activities',
    55,
    'office',
    'users.view users.view_contact members.view organization.view storefront.view storefront.order fundraising.view fundraising.manage events.view apparatus_events.signup events.create events.edit locations.view documents.view notifications.view compliance.view reports.view reports.manage',
  ],
  [
    'assistant_secretary',
    'Assistant Secretary',
    'Assists the secretary with records, minutes, and communications',
    70,
    'office',
    'users.view users.view_contact members.view members.manage members.manage_id_cards members.check_in positions.view organization.view storefront.view storefront.order settings.view legal.propose meetings.view meetings.manage events.view apparatus_events.signup minutes.view minutes.manage documents.view documents.manage notifications.view',
  ],
  [
    'scheduling_officer',
    'Scheduling Officer',
    'Manages duty rosters and shift scheduling',
    55,
    'office',
    'users.view users.view_contact members.view positions.view organization.view storefront.view storefront.order scheduling.view scheduling.manage scheduling.assign scheduling.swap scheduling.report inventory.check_view inventory.check_manage inventory.check_submit events.view apparatus_events.signup notifications.view',
  ],
  [
    'facilities_manager',
    'Facilities Manager',
    'Day-to-day building management, maintenance logging, and inspections',
    50,
    'office',
    'users.view members.view positions.view organization.view inventory.view storefront.view storefront.order inventory.manage storefront.manage facilities.view facilities.create facilities.edit facilities.maintenance facilities.manage locations.view notifications.view locations.manage_nfc_tags',
  ],
  [
    'community_outreach_team',
    'Community Outreach Team',
    'Members who deliver community outreach, education and risk reduction events',
    10,
    'committee',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request crr.record',
  ],
  [
    'history_committee',
    'History Committee',
    "Members who keep the department's history, archives and memorials",
    10,
    'committee',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request',
  ],
  [
    'fundraising_committee',
    'Fundraising Committee',
    "Members who plan and run the department's fundraising",
    10,
    'committee',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request',
  ],
  [
    'membership_committee',
    'Membership Committee',
    'Members who review applications and interview prospective members',
    10,
    'committee',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request',
  ],
  [
    'member',
    'Regular Member',
    'Default position assigned to every department member for baseline access',
    10,
    'system',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request',
  ],
  [
    'youth_firesetter_interventionist',
    'Youth Firesetter Interventionist',
    'Trained members who work juvenile firesetter intervention referrals',
    55,
    'office',
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request youth_firesetter.manage',
  ],
];

/** Chaplain, made in setup with View ticked on every module. */
const CHAPLAIN =
  'members.view events.view documents.view forms.view training.view inventory.view inventory.view_medical scheduling.view apparatus.view facilities.view storefront.view storefront.order elections.view minutes.view reports.view notifications.view prospective_members.view positions.view settings.view';

/** Positions that mirror a rank (RANK_MIRRORING_POSITION_SLUGS). */
const MIRRORS = new Set([
  'fire_chief',
  'deputy_chief',
  'assistant_chief',
  'captain',
  'lieutenant',
  'engineer',
  'firefighter',
  'emt',
]);

interface Role {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string | null;
  permissions: string[];
  is_system: boolean;
  priority: number;
  mirrors_rank: boolean;
  kind: string;
  created_at: string;
  updated_at: string;
}

const ROLES: Role[] = [
  ...SEEDED.map(([slug, name, description, priority, kind, permissions]) => ({
    id: `role-${slug}`,
    organization_id: ORG_ID,
    name,
    slug,
    description,
    permissions: permissions.split(' '),
    is_system: true,
    priority,
    mirrors_rank: MIRRORS.has(slug),
    kind,
    created_at: STAMP,
    updated_at: STAMP,
  })),
  // The custom position 02-setup-03 created: view on every setup module.
  {
    id: 'role-chaplain',
    organization_id: ORG_ID,
    name: 'Chaplain',
    slug: 'chaplain',
    description: 'Offers support to members and their families',
    permissions: CHAPLAIN.split(' '),
    is_system: false,
    priority: 50,
    mirrors_rank: false,
    kind: 'office',
    created_at: STAMP,
    updated_at: STAMP,
  },
];

const roleBy = (slug: string): Role => {
  const found = ROLES.find((r) => r.slug === slug);
  if (!found) throw new Error(`no position ${slug}`);
  return found;
};
const MEMBER_ROLE = roleBy('member');
const IT_MANAGER = roleBy('it_manager');
const TRAINING = roleBy('training_officer');
const TREASURER = roleBy('treasurer');
const SAFETY = roleBy('safety_officer');
const TRAINING_SEEDED = [...TRAINING.permissions];

// What 03-admin-03-positions saved: two scheduling grants more for the
// Training Officer, and the Social Media Coordinator it created.
TRAINING.permissions = [...TRAINING_SEEDED, 'scheduling.manage', 'scheduling.assign'];
ROLES.push({
  id: 'role-social_media_coordinator',
  organization_id: ORG_ID,
  name: 'Social Media Coordinator',
  slug: 'social_media_coordinator',
  description: 'Posts department news and upcoming events',
  permissions: ['events.view', 'links.view', 'links.manage'],
  is_system: false,
  priority: 50,
  mirrors_rank: false,
  kind: 'office',
  created_at: STAMP,
  updated_at: STAMP,
});

/** The position this chapter creates. */
const RECORDS = {
  name: 'Records Clerk',
  description: 'Files department documents and keeps the records schedule',
  permissions: ['documents.view', 'documents.manage'],
};

// ── Ranks and stations, as setup left them ──

const RANKS = [
  ['fire_chief', 'Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['assistant_chief', 'Assistant Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Driver Operator'],
  ['firefighter', 'Firefighter'],
  ['emt', 'EMT'],
  ['firefighter_ii', 'Firefighter II'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: code === 'firefighter_ii' ? 0 : 1,
  is_built_in: code !== 'firefighter_ii',
  created_at: STAMP,
  updated_at: STAMP,
}));

const TIERS = [
  { id: 'probationary', name: 'Probationary' },
  { id: 'active', name: 'Full Member' },
  { id: 'senior', name: 'Senior Member' },
  { id: 'life', name: 'Life Member' },
];

const location = (id: string, name: string, address: string) => ({
  id,
  organization_id: ORG_ID,
  name,
  address,
  city: 'Oakville',
  state: 'IL',
  zip: '62999',
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const HEADQUARTERS = DEPARTMENT;
const MAPLE_RIDGE = 'Maple Ridge Station';
const STATIONS = [
  location('loc-station-1', HEADQUARTERS, '400 Station Street'),
  location('loc-station-2', MAPLE_RIDGE, '1820 Maple Ridge Road'),
];

// ── The roster as 03-admin-03-positions left it ──

interface Member {
  id: string;
  organization_id: string;
  username: string;
  email: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  preferred_name: string | null;
  full_name: string;
  display_name: string;
  membership_number: string | null;
  phone: string | null;
  mobile: string | null;
  photo_url: string | null;
  status: string;
  membership_type: string;
  member_class: string;
  member_status: string;
  mfa_enabled: boolean;
  has_passkey: boolean;
  locked_until: string | null;
  hire_date: string | null;
  rank: string | null;
  station: string | null;
  platoon: string | null;
  roles: Role[];
}

function member(
  id: string,
  first: string,
  last: string,
  number: string,
  phone: string,
  hired: string,
  standing: { status: string; membership_type: string; member_class: string; member_status: string },
  rank: string | null,
  station: string,
  roles: Role[]
): Member {
  return {
    id,
    organization_id: ORG_ID,
    username: `${first}_${last}`.toLowerCase(),
    email: `${first}.${last}@example.com`.toLowerCase(),
    first_name: first,
    middle_name: null,
    last_name: last,
    preferred_name: null,
    full_name: `${first} ${last}`,
    display_name: `${first} ${last}`,
    membership_number: number,
    phone,
    mobile: null,
    photo_url: null,
    ...standing,
    mfa_enabled: false,
    has_passkey: false,
    locked_until: null,
    hire_date: hired,
    rank,
    station,
    platoon: null,
    roles: [MEMBER_ROLE, ...roles],
  };
}

const REGULAR = { status: 'active', membership_type: 'active', member_class: 'operational', member_status: 'regular' };
const PROBATION = {
  status: 'probationary',
  membership_type: 'probationary',
  member_class: 'operational',
  member_status: 'probationary',
};
const CASEY_ID = 'member-4';

const ROSTER: Member[] = [
  {
    ...member(
      OWNER.id,
      OWNER.first,
      OWNER.last,
      'OFD-0100',
      '(217) 555-0140',
      '2011-04-18',
      REGULAR,
      'lieutenant',
      HEADQUARTERS,
      [IT_MANAGER]
    ),
    username: OWNER.username,
    email: OWNER.email,
    mfa_enabled: true,
  },
  member(
    'member-2',
    'Morgan',
    'Lee',
    'OFD-0101',
    '(217) 555-0121',
    '2026-12-01',
    PROBATION,
    'firefighter',
    MAPLE_RIDGE,
    []
  ),
  member(
    'member-3',
    'Jordan',
    'Reyes',
    'OFD-0102',
    '(217) 555-0131',
    '2018-03-14',
    REGULAR,
    'firefighter',
    HEADQUARTERS,
    []
  ),
  member(CASEY_ID, 'Casey', 'Morgan', 'OFD-0103', '(217) 555-0133', '2009-09-14', REGULAR, 'captain', HEADQUARTERS, [
    TRAINING,
    SAFETY,
  ]),
  member(
    'member-5',
    'Riley',
    'Park',
    'OFD-0104',
    '(217) 555-0137',
    '2026-10-01',
    PROBATION,
    'firefighter',
    MAPLE_RIDGE,
    []
  ),
  member(
    'member-6',
    'Sam',
    'Okafor',
    'OFD-0105',
    '(217) 555-0139',
    '1998-05-01',
    { status: 'active', membership_type: 'administrative', member_class: 'administrative', member_status: 'life' },
    null,
    HEADQUARTERS,
    [TREASURER]
  ),
];

const JORDAN_ID = 'member-3';
const RILEY_ID = 'member-5';
const JORDAN_SINCE = '2018-03-14';
const DROP_REASON = 'Moved out of the area for a new job.';

// ── Modules, as 03-admin-09-privacy left them ──

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: false,
  forms: true,
  integrations: true,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

const ESSENTIAL_MODULES = ['members', 'events', 'documents', 'roles', 'settings'];

const enabledModules = () => [
  ...ESSENTIAL_MODULES,
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

// ── Dana's own record ──

const OWNER_ME = {
  ...TEST_USER,
  id: OWNER.id,
  organization_id: ORG_ID,
  username: OWNER.username,
  email: OWNER.email,
  first_name: OWNER.first,
  last_name: OWNER.last,
  membership_type: 'active',
  rank: 'lieutenant',
  timezone: ZONE,
  permissions: ['*'],
  // An authenticator app and no passkey: the step-up asks for a code.
  mfa_enabled: true,
  passkey_count: 0,
};

// ── Jordan's profile, as a members.manage holder receives it ──

const JORDAN_CREDITED_DAYS = Math.round((zoneDay(0).getTime() - new Date(`${JORDAN_SINCE}T00:00:00Z`).getTime()) / DAY);

function jordanRecord() {
  const base = ROSTER.find((m) => m.id === JORDAN_ID);
  if (!base) throw new Error('Jordan is not on the roster');
  return {
    ...base,
    is_active: base.status === 'active' || base.status === 'probationary',
    service_since: JORDAN_SINCE,
    date_of_birth: '1992-08-21',
    address_street: '61 Example Lane',
    address_city: 'Oakville',
    address_state: 'IL',
    address_zip: '62999',
    address_country: 'USA',
    personal_email: null,
    emergency_contacts: [
      { name: 'Alex Reyes', relationship: 'Sibling', phone: '(217) 555-0132', email: null, is_primary: true },
    ],
    notification_preferences: { email_notifications: true, sms_notifications: false },
    profile_visibility: { email: true, personal_email: false, phone: true, mobile: false, address: false },
    past_positions: [],
    permissions: [],
  };
}

// ── Platform Analytics: the roster's current members, and two error reports ──

const CURRENT = () => ROSTER.filter((m) => m.status === 'active' || m.status === 'probationary').length;
const ERROR_DAYS = [-5, -2];
/** The last days of the trend, oldest first: each signed-in member once, on their latest day. Morgan has not signed in yet. */
const LATEST_SIGN_IN = [1, 0, 0, 1, 0, 2];

function analytics() {
  const total = CURRENT();
  const signedIn = LATEST_SIGN_IN.reduce((a, b) => a + b, 0);
  return {
    totalUsers: total,
    activeUsers: signedIn,
    inactiveUsers: total - signedIn,
    newUsersLast30Days: 1,
    adoptionRate: Math.round((signedIn / total) * 1000) / 10,
    // Each member's latest sign-in only, so the days add up to the signed-in count.
    loginTrend: Array.from({ length: 30 }, (_, i) => ({
      date: day(i - 29),
      count: LATEST_SIGN_IN[i - 30 + LATEST_SIGN_IN.length] ?? 0,
    })),
    modules: [
      { name: 'Events', enabled: true, recordCount: 18, lastActivity: at(-1, 16) },
      { name: 'Training', enabled: true, recordCount: 64, lastActivity: at(-1, 20) },
      { name: 'Scheduling', enabled: true, recordCount: 41, lastActivity: at(-2, 9) },
      { name: 'Inventory', enabled: true, recordCount: 87, lastActivity: at(-3, 15) },
      { name: 'Meetings', enabled: true, recordCount: 4, lastActivity: at(-6, 19) },
      { name: 'Elections', enabled: true, recordCount: 1, lastActivity: at(-41, 10) },
      { name: 'Documents', enabled: true, recordCount: 9, lastActivity: at(-9, 11) },
      { name: 'Forms', enabled: true, recordCount: 6, lastActivity: at(-3, 7) },
    ],
    totalEvents: 18,
    eventsLast30Days: 4,
    totalCheckIns: 96,
    trainingHoursLast30Days: 42.5,
    formsSubmittedLast30Days: 3,
    errorsLast7Days: ERROR_DAYS.length,
    errorTrend: Array.from({ length: 7 }, (_, i) => ({
      date: day(i - 6),
      count: ERROR_DAYS.filter((d) => d === i - 6).length,
    })),
    topErrorTypes: { API_SERVER_ERROR: 1, CHUNK_LOAD_ERROR: 1 },
    totalDocuments: 9,
    documentsLast30Days: 1,
    generatedAt: new Date().toISOString(),
  };
}

// ── Reports ──

/** ReportsService.get_available_reports for a holder of every permission. */
const REPORT_CATALOG = [
  ['member_roster', 'Member Roster', 'member', false],
  ['training_summary', 'Training & Program Progress Summary', 'training', false],
  ['event_attendance', 'Event Attendance', 'event', false],
  ['training_progress', 'Training Progress', 'training', false],
  ['annual_training', 'Annual Training Report', 'training', false],
  ['admin_hours', 'Admin Hours Report', 'admin', true],
  ['position_hours', 'Hours by Position', 'operations', true],
  ['department_overview', 'Department Overview', 'compliance', true],
  ['certification_expiration', 'Certification Expiration', 'compliance', false],
  ['compliance_status', 'Program Requirement Progress', 'compliance', false],
  ['apparatus_status', 'Fleet / Apparatus Status', 'operations', false],
  ['inventory_status', 'Inventory Status', 'operations', false],
  ['call_volume', 'Incident / Call Volume', 'operations', true],
  ['pipeline_overview', 'Pipeline Overview', 'member', true],
].map(([id, title, category, usesDateRange]) => ({
  id,
  title,
  description: '',
  category,
  available: true,
  ...(usesDateRange ? { usesDateRange: true } : {}),
}));

/** [title, days ago, replies, checked in] */
const TURNOUT: [string, number, number, number][] = [
  ['Hose and Ladder Drill', 6, 6, 5],
  ['Monthly Business Meeting', 13, 6, 6],
  ['CPR Recertification Class', 22, 5, 5],
  ['Pump Operations Drill', 41, 6, 4],
  ['Monthly Business Meeting', 48, 5, 5],
  ['Station Open House', 63, 4, 3],
  ['Search and Rescue Drill', 84, 6, 4],
];

const LAST_90 = { start: day(-90), end: day(0) };

/** EventAttendanceReport, as _generate_event_attendance builds it: newest first. */
function attendanceReport(start: string, end: string) {
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const events = TURNOUT.map(([title, ago, replies, attended], i) => ({
    event_id: `evt-${i}`,
    event_title: title,
    event_date: day(-ago),
    total_rsvps: replies,
    attended,
    attendance_rate: round1((attended / replies) * 100),
  }));
  const rates = TURNOUT.map(([, , replies, attended]) => (attended / replies) * 100);
  return {
    report_type: 'event_attendance',
    generated_at: new Date().toISOString(),
    period_start: start,
    period_end: end,
    total_events: events.length,
    average_attendance_rate: round1(rates.reduce((a, b) => a + b, 0) / rates.length),
    events,
  };
}

// ── State ──

interface State {
  roles: Role[];
  /** Whether the session has re-verified; until it has, a sensitive write is refused. */
  steppedUp: boolean;
  stepUps: Record<string, unknown>[];
  /** Writes the step-up refused, by path. */
  refused: string[];
  resets: { id: string; body: Record<string, unknown> }[];
  statusChanges: { id: string; body: Record<string, unknown> }[];
  roleCreates: Record<string, unknown>[];
  reportGenerates: Record<string, unknown>[];
  reportExports: Record<string, unknown>[];
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  roles: ROLES.map((r) => ({ ...r, permissions: [...r.permissions] })),
  steppedUp: false,
  stepUps: [],
  refused: [],
  resets: [],
  statusChanges: [],
  roleCreates: [],
  reportGenerates: [],
  reportExports: [],
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

/** The answer require_stepup gives a session that has not re-verified. */
const stepUpRequired = (route: Route, path: string) => {
  state.refused.push(path);
  return route.fulfill({
    status: 403,
    contentType: 'application/json',
    headers: { 'X-Stepup-Required': 'true' },
    body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
  });
};

/** GET /roles: priority first, then name, with how many members hold each. */
const rolesWithCounts = () =>
  [...state.roles]
    .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
    .map((r) => ({ ...r, user_count: ROSTER.filter((m) => m.roles.some((held) => held.id === r.id)).length }));

function rolesRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/roles\/?/, '');
  if (method === 'GET' && path === '') return json(route, rolesWithCounts());
  if (method === 'GET' && path === 'permissions/by-category') return json(route, PERMISSION_CATEGORIES);
  if (method === 'POST' && path === '') {
    if (!state.steppedUp) return stepUpRequired(route, 'POST /roles');
    const body = request.postDataJSON() as Record<string, unknown>;
    state.roleCreates.push(body);
    const role: Role = {
      id: 'role-records_clerk',
      organization_id: ORG_ID,
      name: String(body.name),
      slug: 'records_clerk',
      description: typeof body.description === 'string' ? body.description : null,
      permissions: Array.isArray(body.permissions) ? (body.permissions as string[]) : [],
      is_system: false,
      priority: typeof body.priority === 'number' ? body.priority : 0,
      mirrors_rank: false,
      kind: typeof body.kind === 'string' ? body.kind : 'office',
      created_at: STAMP,
      updated_at: STAMP,
    };
    state.roles.push(role);
    return json(route, role, 201);
  }
  if (method === 'GET') {
    state.unmocked.add(`GET /roles/${path}`);
    return route.fallback();
  }
  return refuse(route, request, `/roles/${path}`);
}

/** GET /users for a manager: the department hides contact details, so no email. */
const withoutEmail = (m: Member) => {
  const { email: _email, ...rest } = m;
  return rest;
};

/** Everything under /users…: the roster, Dana's own reads, the reset and Jordan's profile. */
function usersRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/users\/?/, '');
  const method = request.method();

  const reset = /^([^/]+)\/reset-password$/.exec(path);
  if (reset && method === 'POST') {
    if (!state.steppedUp) return stepUpRequired(route, `POST /users/${path}`);
    const id = reset[1] ?? '';
    state.resets.push({ id, body: request.postDataJSON() as Record<string, unknown> });
    const who = ROSTER.find((m) => m.id === id);
    return json(route, { message: `Password has been reset for ${who?.username ?? id}` });
  }
  if (path === `${JORDAN_ID}/status` && method === 'PATCH') {
    if (!state.steppedUp) return stepUpRequired(route, `PATCH /users/${path}`);
    const body = request.postDataJSON() as Record<string, unknown>;
    state.statusChanges.push({ id: JORDAN_ID, body });
    const jordan = ROSTER.find((m) => m.id === JORDAN_ID);
    if (!jordan) return json(route, { detail: 'Member not found' }, 404);
    const previous = jordan.status;
    jordan.status = String(body.new_status);
    return json(route, { user_id: JORDAN_ID, previous_status: previous, new_status: jordan.status });
  }
  if (method !== 'GET') return refuse(route, request, `/users/${path}`);

  if (path === '') return json(route, ROSTER.map(withoutEmail));
  if (path === 'with-roles') return json(route, ROSTER);
  if (path === 'contact-info-enabled') {
    return json(route, { enabled: false, show_email: false, show_phone: false, show_mobile: false });
  }
  if (path === 'membership-tiers/names') return json(route, { tiers: TIERS });
  if (path === 'me/crew') return json(route, { members: [] });
  if (path === 'leave-requests/summary') {
    return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
  }
  if (path === 'property-return-reminders/overdue') return json(route, { overdue_count: 0, members: [] });

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id === JORDAN_ID) {
    const jordan = jordanRecord();
    if (sub === 'with-roles') return json(route, jordan);
    if (sub === 'leaves-of-absence') return json(route, []);
    if (sub === 'qualifications') return json(route, []);
    if (sub === 'supervisor') return json(route, { member_id: JORDAN_ID, current: null, history: [] });
    if (sub === 'status-change') {
      const change = state.statusChanges.at(-1);
      return json(route, {
        user_id: JORDAN_ID,
        status: jordan.status,
        status_changed_at: change ? new Date().toISOString() : null,
        status_change_reason: change ? (change.body.reason ?? null) : null,
        allowed_next_statuses: change
          ? ['probationary', 'active']
          : ['probationary', 'suspended', 'dropped_voluntary', 'dropped_involuntary', 'deceased'],
      });
    }
    if (sub === 'undo-drop') {
      return json(route, { available: jordan.status === 'dropped_voluntary', available_until: ahead(7 * DAY) });
    }
    if (sub === 'service-history') {
      const left = jordan.status === 'dropped_voluntary';
      return json(route, {
        user_id: JORDAN_ID,
        hire_date: JORDAN_SINCE,
        periods: [
          {
            id: `sp-${JORDAN_ID}`,
            start_date: JORDAN_SINCE,
            start_is_hire_date: true,
            end_date: left ? day(0) : null,
            separation_status: left ? 'dropped_voluntary' : null,
            counts_toward_service: true,
            notes: null,
            days: JORDAN_CREDITED_DAYS,
          },
        ],
        credited_days: JORDAN_CREDITED_DAYS,
        credited_years: Math.floor(JORDAN_CREDITED_DAYS / 365),
        prior_days: 0,
        effective_service_start: JORDAN_SINCE,
        is_recorded: true,
        is_estimated: false,
        default_rejoin_credit: 'continue',
      });
    }
  }
  state.unmocked.add(`GET /users/${path}`);
  return route.fallback();
}

/** The frame's headline row, counted from the roster as the server counts it. */
function hubSummary() {
  const count = (status: string) => ROSTER.filter((m) => m.status === status).length;
  const types = new Set(ROSTER.filter((m) => m.status === 'active').map((m) => m.membership_type)).size;
  return {
    moduleKey: 'members',
    generatedAt: new Date().toISOString(),
    timezone: ZONE,
    metrics: [
      {
        key: 'active_members',
        label: 'Active',
        value: String(count('active')),
        context: `across ${types} membership type${types === 1 ? '' : 's'}`,
        fixed: false,
      },
      {
        key: 'probationary_members',
        label: 'Probationary',
        value: String(count('probationary')),
        context: 'still on probation',
        fixed: false,
      },
      {
        key: 'not_cleared_members',
        label: 'Not cleared',
        value: '0',
        context: 'not cleared to staff',
        fixed: false,
      },
      { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
    ],
    attention: [],
  };
}

const PROFILE = {
  name: DEPARTMENT,
  short_name: 'OFD',
  timezone: ZONE,
  phone: '(217) 555-0140',
  email: 'contact@example.com',
  website: '',
  county: '',
  founded_year: null,
  logo: null,
  mailing_address: { line1: '400 Station Street', line2: '', city: 'Oakville', state: 'IL', zip: '62999' },
  physical_address_same: true,
  physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
};

async function mockQuickReference(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: ['*'] });
  // Every read that reaches here was answered by no route of this guide's and
  // would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The routes below are registered later, so they win where they overlap.
  await page.route(
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/'),
    (route) => usersRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles' || url.pathname.startsWith('/api/v1/roles/'),
    (route) => rolesRoute(route, route.request())
  );
  await page.route('**/api/v1/auth/step-up', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.stepUps.push(body);
    if (body.code !== AUTHENTICATOR_CODE) {
      return json(route, { detail: 'Verification failed', code: 'LB-AUTH-004' }, 400);
    }
    state.steppedUp = true;
    return json(route, { verified: true, valid_for_minutes: 10 });
  });
  await page.route('**/api/v1/admin-hub/members/summary**', (route) => json(route, hubSummary()));
  await page.route(
    (url) => url.pathname === '/api/v1/locations',
    (route) => json(route, STATIONS)
  );
  await page.route('**/api/v1/platform-analytics', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/platform-analytics');
    return json(route, analytics());
  });
  await page.route('**/api/v1/reports/available', (route) => json(route, { available_reports: REPORT_CATALOG }));
  await page.route('**/api/v1/reports/google-sheets/status', (route) => json(route, { available: false }));
  await page.route('**/api/v1/reports/generate', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.reportGenerates.push(body);
    if (body.report_type !== 'event_attendance') return refuse(route, route.request(), '/reports/generate');
    return json(route, attendanceReport(String(body.start_date ?? ''), String(body.end_date ?? '')));
  });
  await page.route('**/api/v1/reports/export', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.reportExports.push(body);
    return route.fulfill({
      status: 200,
      contentType: 'text/csv',
      headers: { 'Content-Disposition': `attachment; filename="event_attendance_${day(0)}.csv"` },
      body: 'Event,Date,RSVPs,Attended\n',
    });
  });

  // Backups have been encrypted and the key confirmed since 03-admin-08.
  await page.route(
    (url) => url.pathname === '/api/v1/system-notices',
    (route) => {
      if (route.request().method() !== 'GET') return refuse(route, route.request(), '/system-notices');
      return json(route, []);
    }
  );
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 0, total_count: 0, enabled_modules: enabledModules() })
  );
  await page.route('**/api/v1/integrations/connected', (route) =>
    json(
      route,
      ['ical', 'generic-webhook'].map((type) => ({ integration_type: type, status: 'connected', enabled: true }))
    )
  );
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/organization/modules', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
    return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/profile');
    return json(route, PROFILE);
  });
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, OWNER_ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours of its own. ──
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NOTHING_WAITING));
  // The status shot opens a member's profile, which asks whether they are cleared to staff.
  await mockClearance(page);
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: [], is_excluded: false })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) =>
    json(route, {
      totalHours: 0,
      totalEntries: 0,
      approvedHours: 0,
      approvedEntries: 0,
      pendingHours: 0,
      pendingEntries: 0,
      byCategory: [],
    })
  );
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: true, pending: 0 })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/scheduling/settings**', (route) =>
    json(route, {
      platoons_enabled: false,
      require_end_of_shift_checks: false,
      call_tracking: { mode: 'detailed', call_types: [] },
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      open_ended_shift_cushion_hours: 12,
    })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: ahead(11 * HOUR),
      is_kiosk: false,
      kiosk_available: true,
    })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });

  // ── Jordan's profile: the history a status change keeps ──
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, { built_in: [], department: [] })
  );
  await page.route('**/api/v1/admin-hours/compliance/**', (route) => json(route, []));
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route(`**/api/v1/training/compliance-summary/${JORDAN_ID}**`, (route) =>
    json(route, {
      user_id: JORDAN_ID,
      requirements_met: 4,
      requirements_total: 4,
      certs_expiring_soon: 0,
      certs_expired: 0,
      compliance_status: 'green',
      compliance_label: 'Compliant',
      hours_this_year: 38,
      active_certifications: 2,
    })
  );
  await page.route(`**/api/v1/training/module-config/members/${JORDAN_ID}/requirements**`, (route) =>
    json(route, {
      user_id: JORDAN_ID,
      as_of: day(0),
      standing: 'green',
      leave_month_rule: 'any_day',
      requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 100 },
      requirements_detail: [],
      leaves_of_absence: [],
    })
  );
  await page.route('**/api/v1/training/records**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('user_id') !== JORDAN_ID || Number(url.searchParams.get('skip') ?? '0') > 0) {
      return json(route, []);
    }
    const record = (id: string, course: string, type: string, done: number, hours: number) => ({
      id,
      organization_id: ORG_ID,
      user_id: JORDAN_ID,
      course_name: course,
      training_type: type,
      completion_date: day(done),
      hours_completed: hours,
      status: 'completed',
      created_at: at(done, 18),
      updated_at: at(done, 18),
    });
    return json(route, [
      record('tr-jordan-1', 'Hose Line Advancement', 'skills_practice', -6, 2),
      record('tr-jordan-2', 'EMT Refresher', 'continuing_education', -40, 8),
      record('tr-jordan-3', 'Pump Operations Refresher', 'continuing_education', -95, 6),
    ]);
  });
  await page.route(`**/api/v1/scheduling/members/${JORDAN_ID}/hours-history**`, (route) => {
    const year = Number(day(0).slice(0, 4));
    const empty = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };
    const months = Array.from({ length: 12 }, (_, i) => ({ year, month: i + 1, ...empty }));
    const month = Number(day(0).slice(5, 7));
    return json(route, {
      year,
      earliest_year: year - 8,
      timezone: ZONE,
      months,
      totals: empty,
      all_time: { ...empty, shifts: 318, hours: 3816, calls: 905 },
      current_month: months[month - 1] ?? { year, month, ...empty },
      previous_month: { year: month > 1 ? year : year - 1, month: month > 1 ? month - 1 : 12, ...empty },
      years: [],
    });
  });
  await page.route(`**/api/v1/elections/members/${JORDAN_ID}/voting-eligibility**`, (route) =>
    json(route, {
      user_id: JORDAN_ID,
      member_type: 'regular',
      member_type_label: 'Regular',
      type_since: JORDAN_SINCE,
      wait_starts: null,
      voting_wait_from: null,
      voting_wait_waived: false,
      voting_wait_override_reason: null,
      outcomes: [],
    })
  );
}

/** The plain round logo 02-setup-01-organization uploaded. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-10-quick-reference', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockQuickReference(page);

  // Off camera: draw the logo on the app origin and plant the session.
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;

  await page.goto('/dashboard');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => menuEntry(nav, { name, exact: true });
  const group = (label: string) =>
    nav.locator(`button[aria-controls="submenu-${label.replace(/[^a-zA-Z0-9]+/g, '-')}"]`);
  const openGroup = async (label: string) => {
    const button = group(label);
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await tap(page, button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    }
  };
  const rosterRows = () => main.locator('tr').filter({ has: page.locator('td[data-label="Member"]') });
  const openMemberManagement = async () => {
    await openGroup('Members');
    await tap(page, navButton('Members Administration'));
    await page.waitForURL('**/members/admin**');
    await main.getByRole('heading', { name: 'Members Administration', level: 1 }).waitFor();
    await expect(rosterRows().first()).toBeVisible();
    await settle(page);
  };
  /** One position's card on Role Management, by its heading. */
  const card = (name: string) =>
    main.locator('li').filter({ has: page.getByRole('heading', { name, exact: true, level: 2 }) });
  /** A module group's own checkbox in the position dialog, by the category's name. */
  const category = (dialog: Locator, name: string) =>
    dialog
      .locator('label')
      .filter({ has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) })
      .getByRole('checkbox');
  const permission = (dialog: Locator, name: string) =>
    dialog
      .locator('label')
      .filter({ has: page.getByText(name, { exact: true }) })
      .getByRole('checkbox');
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '03-admin-10-quick-reference', async (shot) => {
    // ── Member accounts ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    const riley = () => rosterRows().filter({ hasText: 'Riley Park' });
    const resetDialog = page.getByRole('dialog', { name: 'Reset Password for Riley Park', exact: true });

    await shot('reset-open', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openMemberManagement();
      await centre(page, riley());
      await page.waitForTimeout(600);
      await tap(page, riley().getByRole('button', { name: 'More actions for Riley Park', exact: true }));
      const menu = page.getByRole('menu', { name: 'More actions for Riley Park' });
      await expect(menu.getByRole('menuitem')).toHaveText(['Reset Password', 'Delete']);
      await page.waitForTimeout(800);
      await tap(page, menu.getByRole('menuitem', { name: 'Reset password for Riley Park' }));
      await resetDialog.waitFor();
    });

    await shot('reset-type', async () => {
      const next = resetDialog.getByLabel('New Password', { exact: true });
      await tap(page, next);
      await next.pressSequentially(NEW_PASSWORD, { delay: 60 });
      const rules = resetDialog.getByRole('list', { name: 'Password rules' });
      await expect(rules.getByText(/^Not met:/)).toHaveCount(0);
      const again = resetDialog.getByLabel('Confirm Password', { exact: true });
      await tap(page, again);
      await again.pressSequentially(NEW_PASSWORD, { delay: 40 });
      const force = resetDialog.getByRole('checkbox', {
        name: 'Require the member to change this password at next sign-in',
      });
      await expect(force).toBeChecked();
      const box = await force.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    const confirm = page.getByRole('dialog', { name: "Confirm it's you", exact: true });

    await shot('reset-confirm', async () => {
      await tap(page, resetDialog.getByRole('button', { name: 'Reset Password', exact: true }));
      await confirm.waitFor();
      expect(state.refused).toEqual([`POST /users/${RILEY_ID}/reset-password`]);
      const code = confirm.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 120 });
      await tap(page, confirm.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect
        .poll(() => state.resets)
        .toEqual([{ id: RILEY_ID, body: { new_password: NEW_PASSWORD, force_change: true } }]);
      await expect(resetDialog).toHaveCount(0);
      await expect(page.getByText('Password reset for Riley Park')).toBeVisible();
    });

    const statusDialog = page.getByRole('dialog', { name: 'Change Member Status', exact: true });
    const changeStatus = main.getByRole('button', { name: 'Change status, currently Active', exact: true });

    await shot('status-open', async () => {
      await toastsGone();
      const jordan = rosterRows().filter({ hasText: 'Jordan Reyes' });
      await centre(page, jordan);
      await page.waitForTimeout(600);
      await tap(page, jordan.getByRole('link', { name: 'Jordan Reyes', exact: true }));
      await page.waitForURL(`**/members/${JORDAN_ID}**`);
      await main.getByRole('heading', { name: 'Jordan Reyes', level: 1 }).waitFor({ timeout: 15_000 });
      await main.getByRole('heading', { name: 'Membership', exact: true }).waitFor();
      await settle(page);
      await centre(page, changeStatus);
      await page.waitForTimeout(800);
      await tap(page, changeStatus);
      await statusDialog.waitFor();
    });

    await shot('status-rule', async () => {
      const select = statusDialog.getByLabel('New Status', { exact: true });
      await expect(select).toHaveValue('active');
      await expect(select.locator('option')).toHaveText([
        'Active',
        'Suspended',
        'Probationary',
        'Dropped (voluntary)',
        'Dropped (involuntary)',
        'Deceased',
      ]);
      await page.waitForTimeout(1500);
    });

    await shot('status-drop', async () => {
      await choose(page, statusDialog.getByLabel('New Status', { exact: true }), 'dropped_voluntary');
      const effective = statusDialog.getByLabel('Effective date', { exact: true });
      await expect(effective).toHaveValue(day(0));
      await expect(statusDialog).toContainText('Dropping a member creates a property return report');
      const reason = statusDialog.getByLabel('Reason (optional)', { exact: true });
      await tap(page, reason);
      await reason.pressSequentially(DROP_REASON, { delay: 40 });
      await page.waitForTimeout(500);
      await tap(page, statusDialog.getByRole('button', { name: 'Update Status', exact: true }));
      await expect
        .poll(() => state.statusChanges)
        .toEqual([
          { id: JORDAN_ID, body: { new_status: 'dropped_voluntary', reason: DROP_REASON, separation_date: day(0) } },
        ]);
      await expect(statusDialog).toHaveCount(0);
      // The reset's step-up still held: only that first write was refused.
      expect(state.refused).toHaveLength(1);
    });

    await shot('status-done', async () => {
      const undo = main.getByTestId('undo-drop');
      await expect(undo).toContainText('Dropped by mistake? You can undo this drop until');
      await expect(
        main.getByRole('button', { name: 'Change status, currently Dropped (voluntary)', exact: true })
      ).toBeVisible();
      await centre(page, undo);
    });

    // ── Positions and permissions ──

    const create = page.getByRole('dialog', { name: 'Create New Role', exact: true });

    await shot('role-create', async () => {
      await openGroup('Organization Settings');
      await tap(page, navButton('Role Management'));
      await page.waitForURL('**/settings/roles');
      await main.getByRole('heading', { name: 'Role Management', level: 1 }).waitFor();
      await expect(card('Social Media Coordinator')).toBeVisible();
      await settle(page);
      await page.waitForTimeout(800);
      await tap(page, main.getByRole('button', { name: 'Create Custom Role', exact: true }));
      await create.waitFor();
      const name = create.getByLabel('Role Name');
      await tap(page, name);
      await name.pressSequentially(RECORDS.name, { delay: 70 });
    });

    await shot('role-perms', async () => {
      const description = create.getByLabel('Description');
      await tap(page, description);
      await description.pressSequentially(RECORDS.description, { delay: 35 });
      await centre(page, category(create, 'documents'));
      await tap(page, category(create, 'documents'));
      await expect(permission(create, 'documents.view')).toBeChecked();
      await expect(permission(create, 'documents.manage')).toBeChecked();
      await page.waitForTimeout(1200);
      await tap(page, create.getByRole('button', { name: 'Create Role', exact: true }));
      await expect.poll(() => state.roleCreates).toEqual([{ ...RECORDS, priority: 50, kind: 'office' }]);
      await expect(create).toHaveCount(0);
      await main.getByRole('heading', { name: 'Role Management', level: 1 }).waitFor();
      await settle(page);
      await centre(page, card(RECORDS.name));
      await page.waitForTimeout(400);
      await expect(card(RECORDS.name).getByText('documents.manage', { exact: true })).toBeVisible();
    });

    await shot('role-view', async () => {
      const officer = card('Training Officer');
      await centre(page, officer);
      await expect(officer.getByText(`+${TRAINING.permissions.length - 5} more`)).toBeVisible();
      await page.waitForTimeout(1200);
      const box = await officer.getByRole('button', { name: 'Edit Training Officer', exact: true }).boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    await shot('by-position', async () => {
      await openMemberManagement();
      await tap(page, main.getByRole('button', { name: 'View by Position', exact: true }));
      const safetyCard = main
        .locator('div.bg-theme-surface')
        .filter({ has: page.getByRole('heading', { name: 'Safety Officer', exact: true, level: 3 }) });
      await expect(safetyCard.getByText(`${SAFETY.permissions.length} permissions • 1 member`)).toBeVisible();
      await centre(page, safetyCard);
      await expect(safetyCard.getByRole('link', { name: 'Casey Morgan', exact: true })).toBeVisible();
    });

    const manage = page.getByRole('dialog', { name: 'Manage Positions for Casey Morgan', exact: true });

    await shot('by-member', async () => {
      await tap(page, main.getByRole('button', { name: 'View by Member', exact: true }));
      const casey = rosterRows().filter({ hasText: 'Casey Morgan' });
      await centre(page, casey);
      await page.waitForTimeout(600);
      await tap(page, casey.getByRole('button', { name: 'Manage positions for Casey Morgan', exact: true }));
      await manage.waitFor();
      for (const held of ['Regular Member', 'Training Officer', 'Safety Officer']) {
        await expect(
          manage
            .locator('label')
            .filter({ has: page.getByText(held, { exact: true }) })
            .getByRole('checkbox')
        ).toBeChecked();
      }
      await centre(page, manage.locator('label').filter({ has: page.getByText('Safety Officer', { exact: true }) }));
    });

    // ── Health and reports ──

    const section = (name: string) => main.getByRole('heading', { name, level: 2, exact: true });

    await shot('health', async () => {
      // Backed out of: nothing is assigned here.
      await tap(page, manage.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(manage).toHaveCount(0);
      expect(state.unexpected).toEqual([]);
      await openGroup('Organization Settings');
      await tap(page, navButton('Platform Analytics'));
      await page.waitForURL('**/admin/platform-analytics');
      await main.getByRole('heading', { name: 'Platform Analytics', level: 1 }).waitFor();
      await settle(page);
      await page.waitForTimeout(600);
      await centre(page, section('System Health'));
    });

    await shot('health-colour', async () => {
      await expect(main.getByText('Errors', { exact: true })).toBeVisible();
      await expect(main.getByText('API_SERVER_ERROR', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, nav.getByText('Error Monitor', { exact: true }));
    });

    const results = page.getByRole('dialog', { name: 'Event Attendance', exact: true });
    const reportCard = main
      .locator('div.card-secondary')
      .filter({ has: page.getByRole('heading', { name: 'Event Attendance', exact: true, level: 2 }) });

    await shot('report-generate', async () => {
      await tap(page, navButton('Reports'));
      await page.waitForURL('**/reports');
      await main.getByRole('heading', { name: 'Reports', exact: true, level: 1 }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Events', exact: true }));
      await expect(main.getByRole('button', { name: 'Generate Report' })).toHaveCount(1);
      await tap(page, main.getByRole('button', { name: 'Last 90 Days', exact: true }));
      await expect(main.getByLabel('Reporting period start date')).toHaveValue(LAST_90.start);
      await expect(main.getByLabel('Reporting period end date')).toHaveValue(LAST_90.end);
      await page.waitForTimeout(500);
      await tap(page, reportCard.getByRole('button', { name: 'Generate Report' }));
      await results.waitFor({ timeout: 15_000 });
      await expect
        .poll(() => state.reportGenerates)
        .toEqual([{ report_type: 'event_attendance', start_date: LAST_90.start, end_date: LAST_90.end }]);
      await expect(results.locator('tbody tr')).toHaveCount(TURNOUT.length);
      await settle(page);
    });

    await shot('report-export', async () => {
      await expect(results.getByRole('button', { name: 'Excel', exact: true })).toBeEnabled();
      await expect(results.getByRole('button', { name: 'PDF', exact: true })).toBeEnabled();
      const csv = results.getByRole('button', { name: 'CSV', exact: true });
      const [download] = await Promise.all([page.waitForEvent('download'), tap(page, csv)]);
      expect(download.suggestedFilename()).toBe(`event_attendance_${day(0)}.csv`);
      await expect
        .poll(() => state.reportExports)
        .toEqual([
          { report_type: 'event_attendance', start_date: LAST_90.start, end_date: LAST_90.end, format: 'csv' },
        ]);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
