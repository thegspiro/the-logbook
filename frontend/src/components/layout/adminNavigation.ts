import { FINANCE_ADMIN_HUB_PERMISSIONS } from '../../modules/finance/hub/financeAdminShell';
import { LEGAL_DOCUMENTS_PERMISSIONS } from '../../modules/governance/routes';
import { INTEGRATIONS_ENTRY_PERMISSIONS } from '../../modules/integrations/routes';

/** Permissions that make at least one item in the Administration section visible. */
export const ADMIN_NAVIGATION_PERMISSIONS = [
  'members.manage',
  // Opens Clearance to Staff on its own: the chief officers who confirm it
  // need not manage the roster.
  'members.confirm_clearance',
  'prospective_members.manage',
  'events.manage',
  'training.manage',
  'inventory.manage',
  // The equipment-check console is administered from inside the Inventory
  // Administration hub and this is the grant that runs it. Without it here the
  // section never renders, so the officer's row inside it is never built --
  // a child gate cannot admit anyone its parent has already turned away.
  'inventory.check_manage',
  // Scheduling Administration's own grant. Without it a scheduling officer who
  // holds nothing else administrative never sees the section open, so the row
  // inside it is never built -- the same failure the line above documents.
  'scheduling.manage',
  'storefront.manage',
  'admin_hours.manage',
  'medical_screening.view',
  'medical_screening.approve_gap',
  'positions.manage_permissions',
  'settings.manage',
  // Opens Email Templates and Member Emails & Texts on its own (MSG2-26).
  'organization.update_settings',
  'forms.manage',
  'notifications.manage',
  'suggestions.manage',
  'reports.view',
  'analytics.view',
  'audit.view',
  // Photo Use Consent's own grants: its row sits in the section, which has to
  // open for a holder of either.
  'users.view_consents',
  'users.edit',
  'system.manage_stations',
] as const;

export const hasAdministrationAccess = (checkPermission: (permission: string) => boolean): boolean =>
  ADMIN_NAVIGATION_PERMISSIONS.some(checkPermission);

/** Who may open Short Links, as its route does. */
export const LINKS_ENTRY_PERMISSIONS = ['links.view', 'links.manage'];

interface AdministrationSectionOptions {
  /** Whether the NFC ID-cards integration is connected, which is what puts the Check-In Station row in the section. */
  checkInStationOn?: boolean;
  integrationsOn?: boolean;
  /** Whether the finance module is on, which is what puts the Finance Administration row in the section. */
  financeOn?: boolean;
  /** Whether the grants module is on, which is what puts the Grants & Fundraising group in the section. */
  grantsOn?: boolean;
  /** Whether the short links module is on, which is what puts the Short Links row in the section. */
  linksOn?: boolean;
  /** Whether the training module is on, which is what puts the Training Visibility row in the section. */
  trainingOn?: boolean;
}

// users.view alone also opens the Administration section: the member ID
// scanner lives there, and validating a scanned card only needs users.view
// (see /members/scan) — but users.view is not itself an administrative grant,
// so it stays out of ADMIN_NAVIGATION_PERMISSIONS.
//
// members.check_in opens it for the same reason, but only while the
// Check-In Station row exists: that row is built only when the department has
// connected NFC ID cards, and opening the section for a holder with nothing
// inside it is an empty heading rather than a way to their page.
// members.manage_id_cards likewise: the ID Cards row is built under the same
// condition, and its route admits the card grant alone. training.configure too:
// it opens only the Training Visibility row, which the training module builds.
// Finance Administration, Grants & Fundraising and Short Links follow the same
// rule with their own modules. Legal Documents is behind no module, so its
// grants open the section always.
export const canOpenAdministrationSection = (
  checkPermission: (permission: string) => boolean,
  {
    checkInStationOn = false,
    integrationsOn = false,
    trainingOn = false,
    financeOn = false,
    grantsOn = false,
    linksOn = false,
  }: AdministrationSectionOptions = {}
): boolean =>
  checkPermission('users.view') ||
  (checkInStationOn && (checkPermission('members.check_in') || checkPermission('members.manage_id_cards'))) ||
  (trainingOn && checkPermission('training.configure')) ||
  (integrationsOn && INTEGRATIONS_ENTRY_PERMISSIONS.some(checkPermission)) ||
  (financeOn && FINANCE_ADMIN_HUB_PERMISSIONS.some(checkPermission)) ||
  (grantsOn && checkPermission('fundraising.view')) ||
  (linksOn && LINKS_ENTRY_PERMISSIONS.some(checkPermission)) ||
  LEGAL_DOCUMENTS_PERMISSIONS.some(checkPermission) ||
  hasAdministrationAccess(checkPermission);

/**
 * Pages under `/members` that have their own navigation entry. The member
 * directory's entry is not also current on them, or two entries light up at
 * once. Each covers its sub-pages (`/members/admin/waivers`).
 */
export const MEMBERS_OWNED_ELSEWHERE = [
  '/members/admin',
  '/members/scan',
  '/members/check-in-station',
  '/members/my-crew',
  '/members/leave-requests',
  '/members/hours-board',
];

/** Pages under `/scheduling` that have their own navigation entry. */
export const SCHEDULING_OWNED_ELSEWHERE = ['/scheduling/admin'];

/**
 * The Quartermaster's pages. They keep the addresses they had before the
 * Quartermaster was split out of Inventory Administration (owner decision,
 * 2026-12-26), so its menu entry lists them rather than matching one prefix.
 * The first is the page the entry opens. `inventoryAdminAreas.test.ts` holds
 * this list to the pages its tabs offer.
 */
export const QUARTERMASTER_PATH = '/inventory/admin/quartermaster';
export const QUARTERMASTER_PATHS = [
  QUARTERMASTER_PATH,
  '/inventory/admin/members',
  '/inventory/admin/requests',
  '/inventory/admin/returns',
  '/inventory/checkouts',
  '/inventory/admin/kits',
  '/inventory/admin/allowances',
  '/inventory/admin/impact-planner',
  '/inventory/admin/write-offs',
  '/inventory/admin/charges',
  '/inventory/admin/clearances',
];

/**
 * Inventory Administration's entry stands for everything under `/inventory`:
 * the catalogue, storage areas and imports sit outside `/inventory/admin` but
 * only an officer opens them (owner decision, 2026-12-30). What members and
 * crews open there, the store and the Quartermaster have entries of their own.
 */
export const INVENTORY_ADMIN_PREFIXES = ['/inventory'];
export const INVENTORY_ADMIN_OWNED_ELSEWHERE = [
  '/inventory/my-equipment',
  '/inventory/checklists',
  '/inventory/admin/store',
  ...QUARTERMASTER_PATHS,
];

/** The member directory's list for a viewer, whose own ID card is an entry too. */
export const membersOwnedElsewhere = (memberId: string | undefined): string[] =>
  memberId ? [...MEMBERS_OWNED_ELSEWHERE, `/members/${memberId}/id-card`] : MEMBERS_OWNED_ELSEWHERE;

/** Pages under `/events` that have their own navigation entry. */
export const EVENTS_OWNED_ELSEWHERE = ['/events/admin'];
