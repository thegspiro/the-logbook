/**
 * Section definitions for the Members settings screen.
 *
 * Each section is its own route under the Members Administration hub rather than
 * a `?tab=` on one page, for the reason scheduling's are: a settings screen an
 * officer is sent to — from a hub card, from another module, from their own
 * bookmarks — has to be addressable, and a query parameter only a client-side
 * `useState` reads is not. `path` is the single place those URLs are written
 * down, so the routes, the hub cards and the nav cannot drift into three
 * spellings.
 *
 * **`permission` is per section, and is the endpoint's, not the hub's.** Every
 * route under `/members/admin` stands on `members.manage`, but neither of these
 * sections saves through an endpoint that accepts it: contact visibility wants
 * `settings.manage`, `settings.manage_contact_visibility` or
 * `organization.update_settings`, and membership IDs want `settings.edit` or
 * `organization.update_settings`. Gating these on the hub's grant would put a
 * members officer on a page where every toggle 403s — which is exactly the
 * defect that took six review rounds on the scheduling close-out queue, and it
 * is cheaper to encode the endpoint's own answer here than to rediscover it.
 *
 * Ranks and EVOC arrived from the same global screen and are the clearest case
 * for why this list exists: the two sit side by side under one heading and are
 * gated on entirely different modules. Operational Ranks now accepts
 * `members.manage` because the ladder moved here and the gate moved with it.
 * EVOC does not — it is served by the apparatus API, and widening that was not
 * part of the move.
 */

import { BadgeCheck, Ban, CalendarOff, Eye, Hash, Layers, Shield, Trophy, Truck, UserMinus } from 'lucide-react';
import type { SettingsSection } from '../../../../components/settings/SettingsLayout';

export type MembersSettingsTab =
  'visibility' | 'ids' | 'ranks' | 'tiers' | 'leave' | 'clearance' | 'suspension' | 'leaving' | 'hours-board' | 'evoc';

export interface MembersSettingsSection extends SettingsSection<MembersSettingsTab> {
  /** The route this section is reached at. */
  path: string;
  /**
   * Any one of these admits an officer to the section.
   *
   * Mirrors the `require_permission(...)` on the endpoint the section writes
   * through. Read the endpoint before changing one of these.
   */
  permissions: string[];
}

export const MEMBERS_SETTINGS_SECTIONS: MembersSettingsSection[] = [
  {
    key: 'visibility',
    label: 'Contact Visibility',
    icon: Eye,
    description: 'What members see of each other',
    path: '/members/admin/settings/visibility',
    // PATCH /organization/settings/contact-info
    permissions: ['settings.manage', 'settings.manage_contact_visibility', 'organization.update_settings'],
  },
  {
    key: 'ids',
    label: 'Membership IDs',
    icon: Hash,
    description: 'Numbering and prefixes',
    path: '/members/admin/settings/ids',
    // PATCH /organization/settings/membership-id
    permissions: ['settings.edit', 'organization.update_settings'],
  },
  {
    key: 'ranks',
    label: 'Operational Ranks',
    icon: Shield,
    description: 'The ladder and who may fill which seat',
    path: '/members/admin/settings/ranks',
    // POST/PATCH/DELETE /operational-ranks, POST /operational-ranks/reorder
    permissions: ['settings.manage', 'members.manage'],
  },
  {
    key: 'tiers',
    label: 'Membership Tiers',
    icon: Layers,
    description: 'The ladder, and what each tier confers',
    path: '/members/admin/settings/tiers',
    // GET/PUT /users/membership-tiers/config — both require members.manage, so
    // unlike its neighbours this section's own grant and the hub's are the same
    // one.
    permissions: ['members.manage'],
  },
  {
    key: 'leave',
    label: 'Leave of Absence',
    icon: CalendarOff,
    description: 'Ending reminders and leave requests',
    path: '/members/admin/settings/leave',
    // GET/PUT /users/leaves-of-absence/settings — both require members.manage.
    permissions: ['members.manage'],
  },
  {
    key: 'clearance',
    label: 'Clearance to Staff',
    icon: BadgeCheck,
    description: 'What counts against clearance, how long members have, and what being not cleared stops',
    path: '/members/admin/settings/clearance',
    // PATCH /organization/settings/clearance and /settings/clearance-lapses
    permissions: ['settings.manage', 'organization.update_settings', 'members.manage'],
  },
  {
    key: 'suspension',
    label: 'Suspension',
    icon: Ban,
    description: 'What a suspended member may still do',
    path: '/members/admin/settings/suspension',
    // PATCH /organization/settings/suspension
    permissions: ['settings.manage', 'organization.update_settings', 'members.manage'],
  },
  {
    key: 'leaving',
    label: 'Leaving Members',
    icon: UserMinus,
    description: 'Who is copied when a member is dropped',
    path: '/members/admin/settings/leaving',
    // GET/PATCH /organization/settings/member-drop-notifications
    permissions: ['settings.manage', 'organization.update_settings', 'members.manage'],
  },
  {
    key: 'hours-board',
    label: 'Hours Board',
    icon: Trophy,
    description: "Each member's hours and calls, for awards",
    path: '/members/admin/settings/hours-board',
    // GET/PUT /hours-board/settings, GET /hours-board/options
    permissions: ['settings.manage', 'members.manage'],
  },
  {
    key: 'evoc',
    label: 'EVOC Levels',
    icon: Truck,
    description: 'Driver certification ladder',
    path: '/members/admin/settings/evoc',
    // POST/PATCH/DELETE /apparatus/evoc-levels. Deliberately not members.manage:
    // the levels belong to the apparatus API and widening it was a separate
    // decision from moving the page.
    permissions: ['apparatus.manage'],
  },
];

/** The first section's path, and the fallback for an unknown tab. */
const DEFAULT_SECTION_PATH = '/members/admin/settings/visibility';

export const membersSettingsPathFor = (tab: MembersSettingsTab): string =>
  MEMBERS_SETTINGS_SECTIONS.find((section) => section.key === tab)?.path ?? DEFAULT_SECTION_PATH;
