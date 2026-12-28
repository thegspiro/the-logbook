/**
 * What the registry actually seeds each system position with, as the position
 * editor's two checkboxes.
 *
 * GENERATED — do not edit by hand. Run:
 *
 *     cd backend && python3 scripts/generate_seeded_position_grants.py
 *
 * The editor saves whatever its boxes say, so its presented default is
 * load-bearing: a box ticked here that the backend does not seed is a grant
 * every department receives on its first Continue, and one left clear that the
 * backend does seed is a grant silently revoked. Deriving the defaults from
 * module category instead of from the registry did both — see
 * `backend/tests/test_seeded_position_grants.py`, which regenerates this file
 * and fails on any difference.
 *
 * Positions absent from this map are not seeded by the backend
 * (`DEFAULT_POSITIONS`); the editor's role-type heuristics still supply their
 * defaults, and saving one creates the position rather than updating a
 * seeded row.
 */
/**
 * Which of a module's two checkboxes the app has a permission for.
 *
 * A tier the app cannot grant is not rendered. Three rows had one, and each
 * wrote a permission no endpoint reads: Mobile App Access has no gate at all
 * (it is a PWA), Integrations has no read-only console, and Medical Supplies
 * is gated by `inventory.view_medical` / `inventory.manage_medical` rather
 * than by its own name — that last one is why an EMS supply officer given
 * "Manage" during setup could not open the module.
 */
export interface ModuleCheckboxTiers {
  view: boolean;
  manage: boolean;
}

export const MODULE_CHECKBOX_TIERS: Readonly<Record<string, ModuleCheckboxTiers>> = {
  members: { view: true, manage: true },
  events: { view: true, manage: true },
  documents: { view: true, manage: true },
  forms: { view: true, manage: true },
  training: { view: true, manage: true },
  inventory: { view: true, manage: true },
  medical_supplies: { view: true, manage: true },
  scheduling: { view: true, manage: true },
  apparatus: { view: true, manage: true },
  facilities: { view: true, manage: true },
  storefront: { view: true, manage: true },
  elections: { view: true, manage: true },
  minutes: { view: true, manage: true },
  reports: { view: true, manage: true },
  notifications: { view: true, manage: true },
  public_info: { view: false, manage: false },
  integrations: { view: false, manage: true },
  prospective_members: { view: true, manage: true },
  positions: { view: true, manage: true },
  settings: { view: true, manage: true },
};

/**
 * A checkbox tier some *other* module's checkbox also confers.
 *
 * Medical Supplies is the only one. Its routes are gated
 * `require_permission('inventory.view_medical', 'inventory.view')` — an OR — so
 * the broad Inventory grant opens the module on its own, and every seeded
 * position down to `member` carries `inventory.view`. The editor used to show
 * those positions an unticked Medical Supplies box, which was a claim they
 * could not reach the module.
 *
 * The pair names the checkbox that confers it, so the editor reads the grid it
 * is already rendering rather than a stored answer: unticking Inventory here
 * releases Medical Supplies in the same breath. Ticking is display only —
 * nothing is written, because unticking could not revoke the access without
 * taking Inventory away.
 */
export type ConferringCheckbox = readonly [module: string, action: 'view' | 'manage'];

export interface ModuleCheckboxConferredBy {
  view?: ConferringCheckbox;
  manage?: ConferringCheckbox;
}

export const MODULE_CHECKBOX_CONFERRED_BY: Readonly<Record<string, ModuleCheckboxConferredBy>> = {
  medical_supplies: { view: ['inventory', 'view'], manage: ['inventory', 'manage'] },
};

export interface SeededPositionGrant {
  view: readonly string[];
  manage: readonly string[];
}

export const SEEDED_POSITION_GRANTS: Readonly<Record<string, SeededPositionGrant>> = {
  apparatus_officer: {
    view: ['members', 'inventory', 'medical_supplies', 'apparatus', 'storefront', 'positions'],
    manage: ['inventory', 'medical_supplies', 'storefront'],
  },
  assistant_chief: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'prospective_members',
      'positions',
      'settings',
    ],
    manage: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'minutes',
      'notifications',
      'prospective_members',
    ],
  },
  assistant_membership_coordinator: {
    view: ['members', 'events', 'storefront', 'notifications', 'positions'],
    manage: ['prospective_members'],
  },
  assistant_secretary: {
    view: ['members', 'events', 'documents', 'storefront', 'minutes', 'notifications', 'positions', 'settings'],
    manage: ['members', 'documents', 'minutes'],
  },
  board_of_directors: {
    view: [
      'members',
      'documents',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'positions',
      'settings',
    ],
    manage: ['reports'],
  },
  captain: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'apparatus',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'prospective_members',
      'positions',
      'settings',
    ],
    manage: ['members', 'training', 'scheduling', 'prospective_members'],
  },
  chief_administrative_aide: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
    ],
    manage: ['events', 'documents', 'forms', 'minutes'],
  },
  communications_officer: {
    view: ['members', 'events', 'documents', 'storefront', 'notifications', 'positions'],
    manage: ['events', 'notifications'],
  },
  community_outreach_team: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  compliance_officer: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'storefront',
      'reports',
      'notifications',
      'positions',
    ],
    manage: ['documents', 'training', 'reports'],
  },
  deputy_chief: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'prospective_members',
      'positions',
      'settings',
    ],
    manage: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'notifications',
      'integrations',
      'prospective_members',
    ],
  },
  ems_supply_officer: {
    view: ['members', 'medical_supplies', 'apparatus', 'storefront', 'positions'],
    manage: ['medical_supplies'],
  },
  emt: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  engineer: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'apparatus',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  facilities_manager: {
    view: ['members', 'inventory', 'facilities', 'storefront', 'notifications', 'positions'],
    manage: ['inventory', 'facilities', 'storefront'],
  },
  fire_chief: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'prospective_members',
      'positions',
      'settings',
    ],
    manage: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'integrations',
      'prospective_members',
      'settings',
    ],
  },
  firefighter: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  fundraising_chair: {
    view: ['members', 'events', 'documents', 'storefront', 'reports', 'notifications'],
    manage: ['reports'],
  },
  fundraising_committee: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  historian: {
    view: ['members', 'events', 'documents', 'storefront', 'minutes', 'notifications'],
    manage: ['documents'],
  },
  history_committee: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  it_manager: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'prospective_members',
      'positions',
      'settings',
    ],
    manage: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'integrations',
      'prospective_members',
      'positions',
      'settings',
    ],
  },
  lieutenant: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'apparatus',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'prospective_members',
      'positions',
      'settings',
    ],
    manage: ['training', 'scheduling'],
  },
  meeting_hall_coordinator: {
    view: ['members', 'events', 'scheduling', 'storefront', 'notifications'],
    manage: ['events'],
  },
  member: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  membership_committee: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  membership_coordinator: {
    view: ['members', 'events', 'storefront', 'notifications', 'positions', 'settings'],
    manage: ['members', 'prospective_members'],
  },
  physicals_coordinator: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
  president: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'positions',
      'settings',
    ],
    manage: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'medical_supplies',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'integrations',
      'prospective_members',
      'settings',
    ],
  },
  president_administrative_aide: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
      'reports',
    ],
    manage: ['events', 'documents', 'forms', 'minutes'],
  },
  public_outreach: {
    view: ['members', 'events', 'storefront', 'positions'],
    manage: ['events'],
  },
  quartermaster: {
    view: [
      'members',
      'inventory',
      'medical_supplies',
      'apparatus',
      'facilities',
      'storefront',
      'positions',
      'settings',
    ],
    manage: ['inventory', 'medical_supplies', 'storefront'],
  },
  safety_officer: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'apparatus',
      'facilities',
      'storefront',
      'reports',
      'notifications',
      'positions',
    ],
    manage: ['documents', 'forms', 'training', 'reports'],
  },
  scheduling_officer: {
    view: ['members', 'events', 'scheduling', 'storefront', 'notifications', 'positions'],
    manage: ['scheduling'],
  },
  secretary: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'positions',
      'settings',
    ],
    manage: ['members', 'events', 'documents', 'forms', 'elections', 'minutes', 'reports', 'prospective_members'],
  },
  training_officer: {
    view: [
      'members',
      'events',
      'documents',
      'training',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'reports',
      'notifications',
      'positions',
    ],
    manage: ['events', 'training', 'reports'],
  },
  treasurer: {
    view: ['members', 'documents', 'facilities', 'storefront', 'reports', 'notifications', 'positions', 'settings'],
    manage: ['documents', 'reports'],
  },
  vice_president: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'apparatus',
      'facilities',
      'storefront',
      'elections',
      'minutes',
      'reports',
      'notifications',
      'positions',
      'settings',
    ],
    manage: ['members', 'elections', 'minutes', 'reports', 'prospective_members'],
  },
  youth_firesetter_interventionist: {
    view: [
      'members',
      'events',
      'documents',
      'forms',
      'training',
      'inventory',
      'scheduling',
      'storefront',
      'elections',
      'minutes',
    ],
    manage: [],
  },
};
