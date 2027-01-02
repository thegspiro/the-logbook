/**
 * The paths a breadcrumb trail is allowed to link to, and the gate each one
 * enforces.
 *
 * An auto-generated trail is built by accumulating URL segments, and two things
 * go wrong if it links every prefix it produces:
 *
 * 1. **The prefix is not a route.** `/inventory/admin/checklists/templates/new`
 *    yields `/inventory/admin/checklists/templates`, which no `<Route>`
 *    declares — only `/new` and `/:templateId` beneath it. App.tsx's catch-all
 *    answers the miss with "Page not found", so the crumb is a dead end. This
 *    is the same failure `routeIntegrity.test.ts` exists to catch, except a computed path
 *    has no `to="…"` literal for that scan to read.
 *
 * 2. **The prefix is a route the viewer cannot open.** Ancestry is not
 *    permission inheritance, and here it frequently inverts:
 *    `/inventory/admin/checklists` admits `inventory.check_manage`, while its
 *    parent `/inventory` demands `inventory.manage` — which `checkPermission`
 *    does not imply from it. A checklist manager offered an "Inventory" crumb
 *    gets Access Denied from a control the app itself put in front of them,
 *    the mistake `schedulingHubCards.ts` is written to avoid on the hub cards.
 *
 * So linking is opt-in: a crumb is a link only if its path appears here AND the
 * viewer holds one of the permissions listed. Anything else renders as plain
 * text, which is the safe direction — a trail that shows where you are without
 * offering a door that will not open.
 *
 * `permissions` MIRRORS the route's own gate; it is not a policy of its own.
 * Empty means the route is ungated. `breadcrumbRoutes.test.ts` resolves each
 * route's real gate out of the route source and fails on any drift, and derives
 * the ancestor set from the same source so an entry cannot go missing either.
 *
 * The module gate has no counterpart here, and that holds for every route but
 * one. An entry is a prefix of the URL the viewer is on, so it almost always
 * belongs to the module they are already inside — the route they arrived
 * through has proved that module is enabled, and re-checking would cost
 * `useEnabledModules` a request on every page that draws a trail.
 *
 * `/inventory/admin/store` is the exception: it is the Department Store hub,
 * gated on the `storefront` module, sitting in Inventory's URL space because
 * that is where an officer looks for it. A department can run the store with
 * Inventory switched off, and then both of its ancestors are refused. That page
 * passes `AdminHubFrame` an empty trail rather than a broken one — see the
 * comment there. It is the only route in the app whose module differs from its
 * URL prefix; a second one would have to make the same choice, or this file
 * would have to learn about modules.
 */

export interface BreadcrumbRoute {
  /** Overrides the segment-derived label. Only where the segment lies. */
  label?: string;
  /**
   * Any ONE of these opens the route (the router's `requiredAnyPermission`
   * semantics). Absent or empty means ungated.
   */
  permissions?: string[];
}

import { APPARATUS_ENTRY_PERMISSIONS } from '../../modules/apparatus/routes';
import { FACILITY_ENTRY_PERMISSIONS } from '../../modules/facilities/routes';
import { INTEGRATIONS_ENTRY_PERMISSIONS } from '../../modules/integrations/routes';
import { MEDICAL_VIEW_PERMISSIONS } from '../../modules/medical-supplies/routes';
import {
  MEMBERS_SETTINGS_ANY_PERMISSION,
  MEMBERS_SETTINGS_EVOC_GATE,
  MEMBERS_SETTINGS_HOURS_BOARD_GATE,
  MEMBERS_SETTINGS_IDS_GATE,
  MEMBERS_SETTINGS_RANKS_GATE,
  MEMBERS_SETTINGS_TIERS_GATE,
  MEMBERS_SETTINGS_DEPARTURE_GATE,
  MEMBERS_SETTINGS_LEAVE_GATE,
  MEMBERS_SETTINGS_CLEARANCE_GATE,
  MEMBERS_SETTINGS_SUSPENSION_GATE,
  MEMBERS_SETTINGS_VISIBILITY_GATE,
} from '../../modules/membership/routes';

/**
 * Keyed by full path, because the label a segment deserves depends on where it
 * sits: `admin` is "Scheduling Administration" under `/scheduling` and
 * "Inventory Administration" under `/inventory`, and the bare word "Admin" —
 * which is what a segment-keyed table can say — names neither page.
 */
export const BREADCRUMB_ROUTES: Record<string, BreadcrumbRoute> = {
  // ── Administration hubs ────────────────────────────────────────────────
  // Labels match each hub's own `title` prop; the test asserts that against
  // the hub sources, so a renamed hub cannot leave a stale crumb behind.
  '/scheduling/admin': { label: 'Scheduling Administration', permissions: ['scheduling.manage'] },
  '/inventory/admin': {
    label: 'Inventory Administration',
    permissions: ['inventory.manage', 'inventory.check_manage', 'storefront.manage'],
  },
  '/inventory/admin/quartermaster': { label: 'Quartermaster', permissions: ['inventory.manage'] },
  '/members/admin': { label: 'Members Administration', permissions: ['members.manage'] },
  '/station': {},
  '/training/admin': { label: 'Training Administration', permissions: ['training.manage'] },
  '/events/admin': { label: 'Events Administration', permissions: ['events.manage'] },

  // ── Module landing pages ───────────────────────────────────────────────
  '/admin-hours': {},
  '/apparatus': { permissions: [...APPARATUS_ENTRY_PERMISSIONS] },
  '/elections': {},
  '/events': {},
  '/facilities': { permissions: [...FACILITY_ENTRY_PERMISSIONS] },
  '/finance': { permissions: ['finance.view'] },
  '/grants': { label: 'Grants & Fundraising', permissions: ['fundraising.view'] },
  '/links': { label: 'Short Links', permissions: ['links.view', 'links.manage'] },
  // Published history is read by any signed-in member.
  '/history': {},
  '/history/people': {},
  '/history/import': { permissions: ['history.manage'] },
  '/history/media': {},
  '/history/albums': {},
  '/history/documents': {},
  '/history/timeline': {},
  '/history/events': {},
  '/history/articles': {},
  '/history/apparatus': {},
  '/history/stations': {},
  '/integrations': { permissions: [...INTEGRATIONS_ENTRY_PERMISSIONS] },
  // Registered for its label: the segment is "historical-import".
  '/integrations/historical-import': {
    label: 'Historical Data Import',
    permissions: ['integrations.historical_import'],
  },
  // Likewise: title case would give "Mysql Database".
  '/integrations/mysql-database': {
    label: 'MySQL Database',
    permissions: ['integrations.historical_import'],
  },
  '/inventory': { permissions: ['inventory.manage'] },
  '/ip-security': { permissions: ['security.manage', 'settings.manage'] },
  '/learning': {},
  '/locations': {},
  '/medical-screening': { permissions: ['medical_screening.view'] },
  '/medical-screening/first-annuals': { permissions: ['medical_screening.approve_gap'] },
  '/medical-supplies': { permissions: MEDICAL_VIEW_PERMISSIONS },
  '/members': {},
  '/messages': {},
  '/minutes': {},
  '/onboarding': {},
  '/prospective-members': { permissions: ['prospective_members.manage'] },
  '/reports': { permissions: ['reports.view'] },
  '/reports/evaluations': {
    label: 'Templates & periods',
    permissions: ['evaluations.configure', 'evaluations.manage'],
  },
  '/scheduling': {},
  '/settings': { permissions: ['settings.manage'] },
  // The news posts screen sits beneath it, so it appears mid-trail.
  '/admin/public-website': { permissions: ['settings.manage'] },
  '/store': { permissions: ['storefront.view'] },
  '/testing': {},
  '/training': {},

  // ── Sections within a module ───────────────────────────────────────────
  // An ancestor only because the public tokenized approval page sits beneath
  // it; gated like the in-app Approvals route.
  '/finance/approvals': { permissions: ['finance.approve', 'finance.request'] },
  // An ancestor of the Treasurer's review; the owner's screen needs only a
  // session, like My Budgets.
  '/finance/budget-requests': {},
  '/finance/budgets': { permissions: ['finance.view'] },
  '/finance/check-requests': { permissions: ['finance.request', 'finance.view', 'finance.manage'] },
  // Registered for its label: the segment is "expenses" while the page's own
  // heading, the detail page's back link and the testing registry all call it
  // Expense Reports.
  '/finance/expenses': {
    label: 'Expense Reports',
    permissions: ['finance.request', 'finance.view', 'finance.manage'],
  },
  '/finance/purchase-requests': { permissions: ['finance.request', 'finance.view', 'finance.manage'] },
  '/finance/reimbursement-requests': { permissions: ['finance.request', 'finance.view', 'finance.manage'] },
  '/finance/settings': { permissions: ['finance.manage'] },
  // Label only: the segment reads "Quickbooks"; the page is the export's settings.
  '/finance/settings/quickbooks': { label: 'QuickBooks Export', permissions: ['finance.manage'] },
  '/grants/applications': { permissions: ['fundraising.view'] },
  '/grants/donations': { permissions: ['fundraising.view'] },
  '/grants/opportunities': { permissions: ['fundraising.view'] },
  '/inventory/admin/checklists': { permissions: ['inventory.check_manage'] },
  '/inventory/checklists': { permissions: ['inventory.check_view'] },
  // Registered for its label, and so the hub-card agreement test covers it:
  // "checkouts" is not what either the card or the page calls this.
  '/inventory/checkouts': { label: 'Temporary Loans', permissions: ['inventory.manage'] },
  // Labels only: the segments are "nfc" and "put-away", and the pages call
  // themselves "NFC Tags" and "Put Away by NFC". Gates match the routes.
  '/inventory/admin/nfc': { label: 'NFC Tags', permissions: ['settings.manage', 'organization.update_settings'] },
  '/inventory/put-away': { label: 'Put Away by NFC', permissions: ['inventory.manage'] },
  '/inventory/shelf-audit': { label: 'Shelf Audit', permissions: ['inventory.manage'] },
  '/inventory/admin/nfc/enroll': { label: 'Tag Items in Bulk', permissions: ['inventory.manage'] },
  '/inventory/admin/not-seen': { label: 'Items Not Seen', permissions: ['inventory.manage'] },
  '/inventory/kiosk': { label: 'Self-Service Kiosk', permissions: ['inventory.kiosk'] },
  '/inventory/items': { permissions: ['inventory.manage'] },
  '/inventory/storage-areas': { label: 'Storage Areas', permissions: ['inventory.manage'] },
  '/onboarding/modules': {},
  // An ancestor because the opt-out list sits beneath it; labelled as its own
  // heading says, and gated as its route is.
  '/communications/member-emails': {
    label: 'Member Emails & Texts',
    permissions: ['settings.manage', 'organization.update_settings', 'notifications.manage'],
  },
  // An ancestor only because a posted set of minutes sits beneath the public
  // list; no gate, since the page is open to anyone the department chose to show it to.
  '/public/minutes': {},
  // A leaf, registered for its label: the segment is "closeout" and the page
  // calls itself "Shift Close-Out", so the fallback would give the trail and
  // the heading two different names for one screen.
  '/scheduling/admin/closeout': { label: 'Shift Close-Out', permissions: ['scheduling.manage'] },
  '/scheduling/admin/planning': { label: 'Shift Planning', permissions: ['scheduling.manage'] },
  // Registered for its label: the segment is "history-import".
  '/scheduling/admin/history-import': { label: 'Shift History Import', permissions: ['scheduling.manage'] },
  // Registered for its label: the segment is "signup-reviews".
  '/scheduling/admin/signup-reviews': { label: 'Imported Sign-ups', permissions: ['scheduling.manage'] },
  // A leaf, registered only for its label: the segment is "positions" and the
  // page calls itself "Who Can Fill What", so the fallback would give the trail
  // and the heading two different names for one screen.
  '/members/admin/settings': { label: 'Settings', permissions: MEMBERS_SETTINGS_ANY_PERMISSION },
  '/members/admin/settings/visibility': { label: 'Contact Visibility', permissions: MEMBERS_SETTINGS_VISIBILITY_GATE },
  '/members/admin/settings/ids': { label: 'Membership IDs', permissions: MEMBERS_SETTINGS_IDS_GATE },
  '/members/admin/settings/ranks': { label: 'Operational Ranks', permissions: MEMBERS_SETTINGS_RANKS_GATE },
  '/members/admin/settings/tiers': { label: 'Membership Tiers', permissions: MEMBERS_SETTINGS_TIERS_GATE },
  '/members/admin/settings/leave': { label: 'Leave of Absence', permissions: MEMBERS_SETTINGS_LEAVE_GATE },
  '/members/admin/settings/clearance': { label: 'Clearance to Staff', permissions: MEMBERS_SETTINGS_CLEARANCE_GATE },
  '/members/admin/settings/suspension': { label: 'Suspension', permissions: MEMBERS_SETTINGS_SUSPENSION_GATE },
  '/members/admin/settings/leaving': { label: 'Leaving Members', permissions: MEMBERS_SETTINGS_DEPARTURE_GATE },
  '/members/admin/settings/hours-board': { label: 'Hours Board', permissions: MEMBERS_SETTINGS_HOURS_BOARD_GATE },
  '/members/admin/settings/evoc': { label: 'EVOC Levels', permissions: MEMBERS_SETTINGS_EVOC_GATE },
  '/scheduling/admin/positions': { label: 'Who Can Fill What', permissions: ['scheduling.manage'] },
  '/scheduling/admin/settings': { permissions: ['scheduling.manage'] },
  '/scheduling/checkin': { label: 'Shift Check-In' },
  '/training/cohorts': { permissions: ['training.manage'] },
  '/training/programs': {},
  '/training/skills-testing': {},
  '/training/knowledge-tests': {},
  // The approver queue; ungated like its route, which the API scopes.
  '/attendance-waivers': { label: 'Waiver Requests' },
  '/meetings/waiver-requests': { label: 'Meeting Waiver Requests' },
  // Parent of the meeting waiver settings; gated like its route.
  '/minutes/attendance': { label: 'Attendance', permissions: ['meetings.manage'] },
};

/**
 * Is this path a crumb the viewer can follow?
 *
 * Fails closed on both counts: an unlisted path is not a link, and a listed one
 * is a link only for a viewer holding a permission the route accepts.
 */
export const canLinkCrumb = (path: string, checkPermission: (permission: string) => boolean): boolean => {
  const route = BREADCRUMB_ROUTES[path];
  if (!route) return false;
  const permissions = route.permissions ?? [];
  return permissions.length === 0 || permissions.some(checkPermission);
};
