/**
 * Which pages a station's areas open, and what its home screen offers.
 *
 * The server decides what a station may do (backend/app/core/station_areas.py)
 * and refuses the rest whatever this file says. This keeps a member from
 * walking into a page whose every request would be refused, so the areas here
 * are keyed the same way and `stationPages.test.ts` holds the two together.
 */
import {
  Boxes,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  Clock,
  GraduationCap,
  type LucideIcon,
  PackageOpen,
  Settings2,
  Shirt,
  Stethoscope,
  Truck,
  Upload,
  Warehouse,
} from 'lucide-react';
import { APPARATUS_ENTRY_PERMISSIONS } from '../apparatus/routes';
import { MEDICAL_VIEW_PERMISSIONS } from '../medical-supplies/routes';

export const STATION_HOME_PATH = '/station/home';

export interface StationTile {
  label: string;
  description: string;
  path: string;
  icon: LucideIcon;
  /** Any one of these; everyone when absent. */
  anyPermission?: readonly string[];
}

interface StationPages {
  label: string;
  /** Organization module, when the area belongs to one. */
  module?: string;
  prefix: string;
  /** Settings and pages of other areas that live under the prefix. */
  closed: RegExp[];
  /** Pages under another prefix that work entirely within this area. */
  also?: RegExp[];
  tiles: StationTile[];
}

export const STATION_PAGES: Record<string, StationPages> = {
  inventory: {
    label: 'Inventory',
    module: 'inventory',
    prefix: '/inventory',
    closed: [
      /^\/inventory\/kiosk$/,
      /^\/inventory\/admin\/store(\/|$)/,
      /^\/inventory\/admin\/nfc(\/tags)?$/,
      /^\/inventory\/admin\/(allowances|charges|impact-planner|setup|write-offs)$/,
      /^\/inventory\/import$/,
      /^\/inventory\/admin\/checklists\/(settings|catalog-links|templates)(\/|$)/,
    ],
    tiles: [
      {
        label: 'My equipment',
        description: 'What you hold, and requests',
        path: '/inventory/my-equipment',
        icon: Shirt,
      },
      {
        label: 'My checklists',
        description: 'Checks waiting for you',
        path: '/inventory/checklists/my',
        icon: ClipboardCheck,
      },
      {
        label: 'Quartermaster',
        description: 'Issue, return and check out',
        path: '/inventory/admin/quartermaster',
        icon: PackageOpen,
        anyPermission: ['inventory.manage'],
      },
      {
        label: 'Items',
        description: 'Find or edit an item',
        path: '/inventory/admin/items',
        icon: Boxes,
        anyPermission: ['inventory.manage'],
      },
      {
        label: 'Storage areas',
        description: 'Rooms, shelves and what is on them',
        path: '/inventory/storage-areas',
        icon: Warehouse,
        anyPermission: ['inventory.manage'],
      },
    ],
  },
  medical_supplies: {
    label: 'Medical supplies',
    module: 'medical_supplies',
    prefix: '/medical-supplies',
    closed: [],
    tiles: [
      {
        label: 'Medical supplies',
        description: 'Stock, lots and expiry dates',
        path: '/medical-supplies',
        icon: Stethoscope,
        anyPermission: MEDICAL_VIEW_PERMISSIONS,
      },
    ],
  },
  events: {
    label: 'Events',
    prefix: '/events',
    closed: [
      /^\/events\/admin\/requests(\/|$)/,
      /^\/events\/attendance-requests$/,
      /^\/events\/youth-firesetter$/,
      /^\/events\/(new|templates|analytics)$/,
      /^\/events\/[^/]+\/edit$/,
      /^\/events\/[^/]+\/analytics$/,
    ],
    tiles: [
      {
        label: 'Events',
        description: 'The calendar and your replies',
        path: '/events',
        icon: CalendarDays,
      },
      {
        label: 'Manage events',
        description: 'Past events, outreach and check-ins',
        path: '/events/admin',
        icon: Settings2,
        anyPermission: ['events.manage'],
      },
    ],
  },
  scheduling: {
    label: 'Scheduling',
    module: 'scheduling',
    prefix: '/scheduling',
    closed: [
      /^\/scheduling\/admin\/(settings|history-import|platoons|reports|signup-reviews|planning\/(templates|patterns))(\/|$)/,
    ],
    tiles: [
      {
        label: 'Schedule',
        description: 'Shifts, sign-ups and time off',
        path: '/scheduling',
        icon: ClipboardList,
      },
      {
        label: 'My shifts',
        description: 'Choose a shift to sign on or off',
        path: '/scheduling?tab=my-shifts',
        icon: Clock,
      },
      {
        label: 'Manage scheduling',
        description: 'Planning and close-out',
        path: '/scheduling/admin',
        icon: Settings2,
        anyPermission: ['scheduling.manage'],
      },
    ],
  },
  apparatus: {
    label: 'Apparatus',
    module: 'apparatus',
    prefix: '/apparatus',
    closed: [],
    tiles: [
      {
        label: 'Apparatus',
        description: 'Vehicles, maintenance and fuel',
        path: '/apparatus',
        icon: Truck,
        anyPermission: APPARATUS_ENTRY_PERMISSIONS,
      },
    ],
  },
  training: {
    label: 'Training',
    module: 'training',
    prefix: '/training',
    closed: [
      /^\/training\/(compliance-config|integrations|cohorts|member-visibility)$/,
      /^\/training\/approve\//,
      /^\/training\/print\/compliance$/,
      /^\/training\/skills-testing\/templates\//,
    ],
    // Opened from Training Administration's list; it loads and saves under /training.
    also: [/^\/scheduling\/outside-shifts\/[^/]+\/evaluations\/[^/]+$/],
    tiles: [
      {
        label: 'My training',
        description: 'Your records and requirements',
        path: '/training/my-training',
        icon: GraduationCap,
      },
      {
        label: 'Submit training',
        description: 'Send in training for review',
        path: '/training/submit',
        icon: Upload,
      },
      {
        label: 'Manage training',
        description: 'Sessions, records and reviews',
        path: '/training/admin',
        icon: Settings2,
        anyPermission: ['training.manage'],
      },
    ],
  },
};

export function isStationPage(areas: readonly string[], pathname: string): boolean {
  if (pathname === STATION_HOME_PATH) return true;
  return areas.some((key) => {
    const area = STATION_PAGES[key];
    if (!area) return false;
    if (area.also?.some((page) => page.test(pathname))) return true;
    if (pathname !== area.prefix && !pathname.startsWith(`${area.prefix}/`)) return false;
    return !area.closed.some((page) => page.test(pathname));
  });
}
