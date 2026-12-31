/**
 * The Events administration hub's sections, kept apart from the page so the
 * command palette — part of the always-loaded shell — can offer each one
 * without pulling the hub into the main bundle.
 *
 * The hub draws them two levels deep, the way Training, Inventory and
 * Scheduling Administration do: area tabs above a strip of the chosen area's
 * pages. The URL stays `?tab=<page>` — page ids are unique across the hub, so
 * the area is derived from the page, and every existing link (the dashboard
 * widgets, the command palette, the backend's attention queue) resolves
 * unchanged.
 */

import type { LucideIcon } from 'lucide-react';
import {
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Flame,
  History,
  Inbox,
  Megaphone,
  Nfc,
  QrCode,
  ScanLine,
  Settings,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import type { AdminHubCardTab } from '../components/admin/AdminHubCardTabs';

/**
 * The hub's address and the header it draws. The outreach request page draws
 * the same header (EventRequestPage), so both read it from here.
 */
export const EVENTS_ADMIN_PATH = '/events/admin';
export const EVENTS_ADMIN_TITLE = 'Events Administration';
export const EVENTS_ADMIN_DESCRIPTION = 'Create and manage events, view analytics';

export type EventsAdminTab =
  | 'create'
  | 'past_events'
  | 'overview'
  | 'requests'
  | 'crr_activities'
  | 'youth_firesetter'
  | 'analytics'
  | 'community'
  | 'apparatus_events'
  | 'card_checkins'
  | 'signup_reviews'
  | 'settings';

/**
 * Settings is always last — the frame's rule, on every module. Every tab is
 * described, so the frame draws them as cards that say what each one holds;
 * the card type makes the line and icon required, which the command palette
 * relies on too.
 */
export const EVENTS_ADMIN_TABS: AdminHubCardTab<EventsAdminTab>[] = [
  {
    id: 'create',
    label: 'Create Event',
    description: 'A one-off or recurring event, or one from a template',
    icon: CalendarPlus,
  },
  { id: 'past_events', label: 'Past Events', description: 'Events that have already happened', icon: History },
  {
    id: 'overview',
    label: 'Overview',
    description: 'What needs you now, and the outreach calendar',
    icon: CalendarRange,
  },
  {
    id: 'requests',
    label: 'Outreach Requests',
    description: 'Requests from the community for outreach events',
    icon: Inbox,
  },
  { id: 'analytics', label: 'QR Code Analytics', description: 'Check-ins by QR code, device and error', icon: QrCode },
  {
    id: 'crr_activities',
    label: 'CRR Activities',
    description: 'Alarm installs, safety surveys, car seat checks and classes',
    icon: ShieldCheck,
  },
  {
    id: 'youth_firesetter',
    label: 'Youth Firesetter Cases',
    description: 'Juvenile firesetter intervention referrals and sessions',
    icon: Flame,
  },
  {
    id: 'community',
    label: 'Outreach Impact',
    description: 'What community outreach reached, and what it took',
    icon: Megaphone,
  },
  {
    id: 'apparatus_events',
    label: 'Apparatus Events',
    description: 'Outreach that uses an apparatus and a crew, but is not a shift',
    icon: Truck,
  },
  {
    id: 'card_checkins',
    label: 'Card Check-ins',
    description: 'Member ID card taps at stations and room kiosks',
    icon: Nfc,
  },
  {
    id: 'signup_reviews',
    label: 'Imported Sign-ups',
    description: 'People who signed up for a past event with no recorded time',
    icon: CalendarCheck,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Event types, categories, public requests and metrics',
    icon: Settings,
  },
];

export type EventsAdminAreaId = 'events' | 'outreach' | 'check_ins' | 'settings';

export interface EventsAdminArea {
  id: EventsAdminAreaId;
  label: string;
  description: string;
  icon: LucideIcon;
  /** The area's pages, in strip order. */
  destinations: AdminHubCardTab<EventsAdminTab>[];
}

const tabById = (id: EventsAdminTab): AdminHubCardTab<EventsAdminTab> => {
  const tab = EVENTS_ADMIN_TABS.find((candidate) => candidate.id === id);
  if (!tab) throw new Error(`Unknown events admin tab: ${id}`);
  return tab;
};

/**
 * Grouped by what the coordinator came to do. Every tab belongs to exactly one
 * area — `eventsAdminTabs.test.ts` holds that — so a tab added above without a
 * home here fails a test rather than disappearing from the hub.
 */
export const EVENTS_ADMIN_AREAS: EventsAdminArea[] = [
  {
    id: 'events',
    label: 'Events',
    description: 'Create events, and look back at ones that happened',
    icon: CalendarDays,
    destinations: [tabById('create'), tabById('past_events')],
  },
  {
    id: 'outreach',
    label: 'Community Outreach',
    description: 'Requests from the community, outreach events, and their impact',
    icon: Megaphone,
    destinations: [
      tabById('overview'),
      tabById('requests'),
      tabById('crr_activities'),
      tabById('youth_firesetter'),
      tabById('community'),
      tabById('apparatus_events'),
    ],
  },
  {
    id: 'check_ins',
    label: 'Check-ins',
    description: 'How members and visitors checked in, and imported sign-ups to settle',
    icon: ScanLine,
    destinations: [tabById('analytics'), tabById('card_checkins'), tabById('signup_reviews')],
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Event types, categories, public requests and metrics',
    icon: Settings,
    destinations: [tabById('settings')],
  },
];

/**
 * Pages that need more than the hub's own `events.manage`. Juvenile firesetter
 * cases concern children (owner decisions, 2026-11-29): an events manager who
 * does not hold `youth_firesetter.manage` is not offered the page at all. The
 * QR code figures are read with `analytics.view`, which few of them hold
 * (RPT2-35).
 */
export const EVENTS_ADMIN_TAB_PERMISSIONS: Readonly<Partial<Record<EventsAdminTab, string>>> = {
  youth_firesetter: 'youth_firesetter.manage',
  analytics: 'analytics.view',
};

/**
 * Pages the server refuses at a shared station
 * (backend/app/core/station_areas.py): the community's requests name the person
 * asking, with their contact details, and the overview lists those requests.
 * Settling an imported sign-up records hours for a member, beside notes that may
 * be medical. The history of card taps says who was where, and when. Events and
 * the templates they come from are set up on the officer's own device.
 */
const CLOSED_AT_STATION: readonly EventsAdminTab[] = [
  'create',
  'apparatus_events',
  'requests',
  'overview',
  'signup_reviews',
  'card_checkins',
];

/** The areas this viewer sees: each one's pages, less those it may not open. */
export const eventsAdminAreasFor = (
  checkPermission: (permission: string) => boolean,
  // A shared station cannot change department settings, so it offers none.
  atStation = false
): EventsAdminArea[] =>
  EVENTS_ADMIN_AREAS.filter((area) => !(atStation && area.id === 'settings'))
    .map((area) => ({
      ...area,
      destinations: area.destinations.filter((destination) => {
        if (atStation && CLOSED_AT_STATION.includes(destination.id)) return false;
        const needed = EVENTS_ADMIN_TAB_PERMISSIONS[destination.id];
        return needed === undefined || checkPermission(needed);
      }),
    }))
    .filter((area) => area.destinations.length > 0);

const DEFAULT_TAB: EventsAdminTab = 'create';

export interface EventsAdminLocation {
  area: EventsAdminArea;
  tab: EventsAdminTab;
}

/**
 * Resolve `?tab=` to its area and page among the areas given; a missing or
 * unknown tab, or one the viewer is not offered, opens Create Event, or the first
 * page offered where that is closed.
 */
export const resolveEventsAdminLocation = (
  tabParam: string | null,
  areas: EventsAdminArea[] = EVENTS_ADMIN_AREAS
): EventsAdminLocation => {
  const offered = (tab: string | null) =>
    areas.find((candidate) => candidate.destinations.some((destination) => destination.id === tab));
  const requested = offered(tabParam);
  const area = requested ?? offered(DEFAULT_TAB) ?? areas[0];
  const landing = offered(DEFAULT_TAB) ? DEFAULT_TAB : area?.destinations[0]?.id;
  if (!area || !landing) throw new Error('Events admin hub has no areas');
  const tab = requested ? (tabParam as EventsAdminTab) : landing;
  return { area, tab };
};

/** Element ids shared by the nav's tabs and the panels the hub renders for them. */
export const EVENTS_ADMIN_AREA_ID_PREFIX = 'events-admin-area';
export const eventsAdminTabId = (tab: string) => `events-admin-tab-${tab}`;
export const eventsAdminTabPanelId = (tab: string) => `events-admin-tabpanel-${tab}`;
