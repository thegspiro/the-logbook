/**
 * Command Palette / Global Search Component (#18)
 *
 * Application-wide search and quick navigation.
 * Activated via Cmd+K (Mac) or Ctrl+K (Windows/Linux).
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { DialogPanel } from '../../components/ux/DialogPanel';
import { useNavigate } from 'react-router';
import {
  Search,
  Calendar,
  CreditCard,
  MonitorSmartphone,
  Nfc,
  Users,
  GraduationCap,
  Package,
  Shirt,
  Clock,
  Settings,
  FileText,
  Bell,
  BarChart3,
  Building2,
  MapPin,
  QrCode,
  Vote,
  ClipboardList,
  Home,
  X,
  Flame,
  Link2,
} from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { useEnabledModules } from '../../hooks/useEnabledModules';
import { isOverlaySurfaceOpen } from '../../hooks/useOverlaySurface';
import { FACILITY_ENTRY_PERMISSIONS } from '../../modules/facilities/routes';
import { TRAINING_ADMIN_AREAS, isHiddenByPracticalSkills } from '../training/trainingAdminAreas';
import { usePracticalSkillsMethod } from '../../stores/practicalSkillsStore';
import { EVENTS_ADMIN_TAB_PERMISSIONS, EVENTS_ADMIN_TABS } from '../../pages/eventsAdminTabs';
import { MEMBERS_ADMIN_TABS } from '../../pages/membersAdminTabs';
import { STORE_ADMIN_TABS } from '../../modules/storefront/pages/storeAdminTabs';

interface CommandItem {
  id: string;
  label: string;
  description?: string;
  path: string;
  icon: React.ElementType;
  section: string;
  keywords?: string[];
  permission?: string;
  /** Any one of these permissions grants access (OR logic). */
  anyPermission?: string[];
  /**
   * Hide this command when the named module is explicitly enabled — for
   * fallback pages that a module supersedes (e.g. /locations when the
   * Facilities module owns location management). Only applies once the org's
   * module config has loaded; unconfigured orgs see everything, matching the
   * navigation's behavior.
   */
  hideWhenModuleOn?: string;
  /**
   * Hide this command unless the named module is enabled — the mirror of
   * `hideWhenModuleOn`, for a page whose route carries `requiredModule`.
   * Permissive while the config is unconfigured or still loading, matching
   * `isModuleOn` and every navigation bar.
   *
   * Now that every module's routes carry that gate, an untagged command is
   * the last surface still offering a retired module, and the offer lands on
   * the "module is not enabled" refusal rather than on a page. So a command
   * whose destination belongs to a module gets tagged here, not only the
   * ones that would also fail on a permission.
   */
  requiresModule?: string;
  /**
   * Offered only once something is typed. The administration hubs add some
   * fifty destinations, which would bury the handful of pages the empty
   * palette is for; an officer looking for one is searching by name anyway.
   */
  searchOnly?: boolean;
  /**
   * A Training Admin destination id, for the destinations one of the two
   * practical-skills systems owns: hidden when the department runs the other.
   */
  trainingDestination?: string;
}

const COMMANDS: CommandItem[] = [
  // Navigation
  { id: 'dashboard', label: 'Dashboard', path: '/dashboard', icon: Home, section: 'Navigation', keywords: ['home'] },
  {
    id: 'members',
    label: 'Members',
    path: '/members',
    icon: Users,
    section: 'Navigation',
    keywords: ['people', 'roster'],
  },
  {
    id: 'events',
    label: 'Events',
    path: '/events',
    icon: Calendar,
    section: 'Navigation',
    keywords: ['meetings', 'calendar'],
  },
  {
    id: 'training',
    requiresModule: 'training',
    label: 'My Training',
    path: '/training/my-training',
    icon: GraduationCap,
    section: 'Navigation',
    keywords: ['courses', 'certifications'],
  },
  {
    id: 'inventory',
    requiresModule: 'inventory',
    label: 'Inventory',
    path: '/inventory',
    icon: Package,
    section: 'Navigation',
    // The catalogue is manager-only; without this the palette stays the one
    // surface that still offers it to every member, and offers an Access
    // Denied. A member's own kit is reachable under 'My Issued Gear'.
    permission: 'inventory.manage',
    keywords: ['equipment', 'supplies'],
  },
  {
    id: 'quartermaster',
    requiresModule: 'inventory',
    label: 'Quartermaster',
    path: '/inventory/admin/quartermaster',
    icon: Shirt,
    section: 'Navigation',
    permission: 'inventory.manage',
    keywords: ['hand out', 'issue gear', 'returns', 'loans', 'gear requests'],
  },
  {
    id: 'store',
    label: 'Department Store',
    path: '/store',
    icon: Package,
    section: 'Navigation',
    // Same reasoning as Inventory above: the route requires
    // storefront.view, so offering it ungated makes the palette a route to
    // Access Denied. The route carries `requiredModule` too, so a department
    // with the store switched off must not be offered it either.
    permission: 'storefront.view',
    requiresModule: 'storefront',
    keywords: ['storefront', 'shop', 'merch', 'apparel', 'order'],
  },
  {
    id: 'scheduling',
    requiresModule: 'scheduling',
    label: 'Scheduling',
    path: '/scheduling',
    icon: Clock,
    section: 'Navigation',
    keywords: ['shifts', 'calendar'],
  },
  {
    id: 'scheduling-reports',
    requiresModule: 'scheduling',
    label: 'Scheduling Reports',
    description: 'Member hours, coverage, call volume and availability',
    path: '/scheduling/admin/reports',
    icon: BarChart3,
    section: 'Navigation',
    permission: 'scheduling.report',
    searchOnly: true,
  },
  {
    id: 'facilities',
    requiresModule: 'facilities',
    label: 'Facilities',
    path: '/facilities',
    icon: Building2,
    section: 'Navigation',
    anyPermission: [...FACILITY_ENTRY_PERMISSIONS],
    keywords: ['buildings', 'stations'],
  },
  {
    id: 'locations',
    label: 'Locations & Rooms',
    path: '/locations',
    icon: MapPin,
    section: 'Navigation',
    keywords: ['stations', 'rooms', 'buildings', 'addresses'],
    hideWhenModuleOn: 'facilities',
  },
  {
    id: 'room-qr-codes',
    label: 'Check-In QR Codes',
    path: '/locations/qr-codes',
    icon: QrCode,
    section: 'Navigation',
    keywords: ['qr', 'kiosk', 'display', 'check-in', 'checkin', 'print', 'rooms', 'apparatus', 'shift'],
    // Mirror the route gate — offering the page to anyone else just
    // navigates them into an Access Denied screen.
    anyPermission: [
      'locations.manage',
      'facilities.manage',
      'apparatus.view',
      'locations.manage_nfc_tags',
      'apparatus.manage_nfc_tags',
    ],
  },
  {
    id: 'card-readers',
    label: 'Card Readers',
    description: 'Rooms whose kiosk takes ID card taps, and how each is used',
    path: '/locations/card-readers',
    icon: Nfc,
    section: 'Navigation',
    keywords: ['nfc', 'badge', 'kiosk', 'reader', 'tap'],
    anyPermission: ['locations.manage', 'facilities.manage', 'locations.manage_nfc_tags'],
  },
  {
    id: 'station-sign-in',
    label: 'Scan a Station',
    description: 'Sign in at a shared station, or sign out of one from here',
    path: '/station-sign-in',
    icon: MonitorSmartphone,
    section: 'Navigation',
    keywords: ['station', 'shared', 'qr', 'kiosk', 'touchscreen'],
  },
  {
    id: 'shared-stations',
    label: 'Shared Stations',
    description: 'Touchscreens members sign in to with their phone',
    path: '/admin/stations',
    icon: MonitorSmartphone,
    section: 'Navigation',
    keywords: ['station', 'raspberry pi', 'kiosk', 'touchscreen', 'device'],
    permission: 'system.manage_stations',
  },
  {
    id: 'member-id-cards',
    label: 'ID Cards',
    description: 'Every NFC ID card, who is missing one, and the tap log',
    path: '/members/admin/id-cards',
    icon: CreditCard,
    section: 'Navigation',
    keywords: ['nfc', 'badge', 'card', 'tap', 'credential'],
    permission: 'members.manage_id_cards',
  },
  {
    id: 'documents',
    label: 'Documents',
    path: '/documents',
    icon: FileText,
    section: 'Navigation',
    keywords: ['files', 'uploads'],
  },
  {
    id: 'elections',
    requiresModule: 'elections',
    label: 'Elections',
    path: '/elections',
    icon: Vote,
    section: 'Navigation',
    keywords: ['voting', 'ballot'],
  },
  {
    id: 'minutes',
    requiresModule: 'minutes',
    label: 'Meeting Minutes',
    path: '/minutes',
    icon: ClipboardList,
    section: 'Navigation',
    keywords: ['notes', 'motions'],
  },
  {
    id: 'links',
    requiresModule: 'links',
    label: 'Short Links',
    path: '/links',
    icon: Link2,
    section: 'Navigation',
    anyPermission: ['links.view', 'links.manage'],
    keywords: ['shortener', 'qr', 'url', 'clicks'],
  },
  {
    id: 'notifications',
    requiresModule: 'notifications',
    label: 'Notifications',
    path: '/notifications',
    icon: Bell,
    section: 'Navigation',
    keywords: ['alerts'],
  },

  // Actions
  {
    id: 'create-event',
    label: 'Create Event',
    path: '/events/admin?tab=create',
    icon: Calendar,
    section: 'Actions',
    permission: 'events.manage',
  },
  {
    id: 'add-member',
    label: 'Add Member',
    path: '/members/add',
    icon: Users,
    section: 'Actions',
    permission: 'users.create',
  },
  {
    id: 'submit-training',
    requiresModule: 'training',
    label: 'Submit Training',
    path: '/training/submit',
    icon: GraduationCap,
    section: 'Actions',
  },
  {
    id: 'my-equipment',
    requiresModule: 'inventory',
    label: 'My Issued Gear',
    path: '/inventory/my-equipment',
    icon: Package,
    section: 'Actions',
  },
  {
    id: 'my-store-orders',
    label: 'My Store Orders',
    path: '/store/orders',
    icon: Package,
    section: 'Actions',
    // /store/orders carries the same route gate as /store. This entry had
    // neither, so it offered Access Denied to every member without the grant
    // and to every department with the store switched off. ('My Issued Gear'
    // above is genuinely ungated — its route has no ProtectedRoute at all.)
    permission: 'storefront.view',
    requiresModule: 'storefront',
  },

  // Admin
  {
    id: 'settings',
    label: 'Organization Settings',
    path: '/settings',
    icon: Settings,
    section: 'Admin',
    permission: 'settings.manage',
  },
  {
    id: 'reports',
    requiresModule: 'reports',
    label: 'Reports',
    path: '/reports',
    icon: BarChart3,
    section: 'Admin',
    permission: 'reports.view',
  },
  { id: 'account', label: 'My Account', path: '/account', icon: Settings, section: 'Admin' },
];

/**
 * Every section of the administration hubs, read from the definitions the hubs
 * themselves render, so a section added to a hub is searchable the day it
 * ships and a renamed one cannot be offered under its old name. Each carries
 * its hub route's own gates: a destination the member cannot open is not
 * offered.
 */
const HUB_DESTINATIONS: CommandItem[] = [
  ...TRAINING_ADMIN_AREAS.flatMap((area) =>
    area.destinations.map((destination): CommandItem => ({
      id: `training-admin-${destination.id}`,
      label: destination.label,
      description: destination.hint,
      path: `/training/admin?page=${area.id}&tab=${destination.id}`,
      icon: destination.icon,
      section: 'Training Admin',
      keywords: [area.label.toLowerCase(), ...(destination.keywords ?? [])],
      permission: 'training.manage',
      ...(destination.anyPermission ? { anyPermission: [...destination.anyPermission] } : {}),
      requiresModule: 'training',
      searchOnly: true,
      trainingDestination: destination.id,
    }))
  ),
  // A hub page needing more than events.manage is offered as its standalone
  // route below instead, which its own permission alone opens.
  ...EVENTS_ADMIN_TABS.filter((tab) => EVENTS_ADMIN_TAB_PERMISSIONS[tab.id] === undefined).map((tab): CommandItem => ({
    id: `events-admin-${tab.id}`,
    label: tab.label,
    description: tab.description,
    path: `/events/admin?tab=${tab.id}`,
    icon: tab.icon,
    section: 'Events Admin',
    permission: 'events.manage',
    searchOnly: true,
  })),
  {
    id: 'qr-code-analytics',
    label: 'QR Code Analytics',
    description: 'Check-ins by QR code, device and error',
    path: '/events/admin?tab=analytics',
    icon: QrCode,
    section: 'Events Admin',
    // Both: the hub it opens in needs events.manage, its figures analytics.view.
    permission: 'events.manage',
    anyPermission: ['analytics.view'],
    searchOnly: true,
  },
  {
    id: 'youth-firesetter-cases',
    label: 'Youth Firesetter Cases',
    description: 'Juvenile firesetter intervention referrals and sessions',
    path: '/events/youth-firesetter',
    icon: Flame,
    section: 'Events Admin',
    permission: 'youth_firesetter.manage',
    searchOnly: true,
  },
  ...MEMBERS_ADMIN_TABS.filter((tab) => tab.id !== 'add').map((tab): CommandItem => ({
    id: `members-admin-${tab.id}`,
    label: tab.label,
    description: tab.description,
    path: `/members/admin?tab=${tab.id}`,
    icon: tab.icon,
    section: 'Members Admin',
    permission: 'members.manage',
    // A tab with a grant of its own needs it as well as the hub's: a list of
    // one is that grant alone, and both checks must pass.
    ...(tab.permission ? { anyPermission: [tab.permission] } : {}),
    searchOnly: true,
  })),
  ...STORE_ADMIN_TABS.map((tab): CommandItem => ({
    id: `store-admin-${tab.id}`,
    label: tab.label,
    description: tab.description,
    path: tab.id === 'overview' ? '/inventory/admin/store' : `/inventory/admin/store?tab=${tab.id}`,
    icon: tab.icon,
    section: 'Store Admin',
    permission: 'storefront.manage',
    requiresModule: 'storefront',
    searchOnly: true,
  })),
];

/** A destination already offered above, such as Create Event, is offered once. */
const HUB_COMMANDS = HUB_DESTINATIONS.filter((hub) => !COMMANDS.some((command) => command.path === hub.path));

export const CommandPalette: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const navigate = useNavigate();
  const { checkPermission } = useAuthStore();
  const { enabledModules, isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  // The palette is mounted on every page, so asking for the Training module's
  // setting while that module is off drew a refused request on each one. With
  // Training off there is no practical-skills command to choose between anyway.
  const practicalSkillsMethod = usePracticalSkillsMethod(!modulesLoading && isModuleOn('training'));

  // Filter commands by permissions, module supersession, and search query
  const filteredCommands = useMemo(() => {
    const searching = query.trim() !== '';
    const accessible = [...COMMANDS, ...HUB_COMMANDS].filter(
      (cmd) =>
        (!cmd.permission || checkPermission(cmd.permission)) &&
        (!cmd.anyPermission || cmd.anyPermission.some(checkPermission)) &&
        // enabledModules is null while loading/unconfigured — hide nothing then
        !(cmd.hideWhenModuleOn && enabledModules?.has(cmd.hideWhenModuleOn)) &&
        // Same rule as `isModuleOn`, read off the state rather than the
        // helper: the helper is rebuilt every render, so depending on it here
        // would recompute this memo every render too.
        (!cmd.requiresModule || enabledModules === null || enabledModules.has(cmd.requiresModule)) &&
        (searching || !cmd.searchOnly) &&
        !(cmd.trainingDestination && isHiddenByPracticalSkills(cmd.trainingDestination, practicalSkillsMethod))
    );

    if (!searching) return accessible;

    const q = query.toLowerCase();
    return accessible.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.description?.toLowerCase().includes(q) ||
        cmd.keywords?.some((kw) => kw.includes(q)) ||
        cmd.section.toLowerCase().includes(q)
    );
  }, [query, checkPermission, enabledModules, practicalSkillsMethod]);

  // Group by section
  const sections = useMemo(() => {
    const map = new Map<string, CommandItem[]>();
    filteredCommands.forEach((cmd) => {
      const items = map.get(cmd.section) || [];
      items.push(cmd);
      map.set(cmd.section, items);
    });
    return map;
  }, [filteredCommands]);

  // Keyboard shortcut to open
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // Not over a dialog: choosing a page there would leave what it holds,
        // and a confirmation is drawn above the palette.
        const dialogOpen = isOverlaySurfaceOpen();
        setIsOpen((prev) => !prev && !dialogOpen);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Save previous focus and focus input when opened; restore focus on close
  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setTimeout(() => inputRef.current?.focus(), 50);
      setQuery('');
      setSelectedIndex(0);
    } else {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    }
  }, [isOpen]);

  // Scroll selected item into view
  useEffect(() => {
    if (listRef.current) {
      const selected = listRef.current.querySelector('[data-selected="true"]');
      selected?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleSelect = (item: CommandItem) => {
    void navigate(item.path);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex((prev) => Math.min(prev + 1, filteredCommands.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex((prev) => Math.max(prev - 1, 0));
        break;
      case 'Enter':
        e.preventDefault();
        if (filteredCommands[selectedIndex]) {
          handleSelect(filteredCommands[selectedIndex]);
        }
        break;
      case 'Escape':
        setIsOpen(false);
        break;
    }
  };

  if (!isOpen) return null;

  let flatIndex = -1;

  return (
    <div className="fixed inset-0 z-60 overflow-y-auto">
      <div className="modal-overlay backdrop-blur-xs" onClick={() => setIsOpen(false)} aria-hidden="true" />
      <div className="relative flex min-h-screen items-start justify-center px-4 pt-[15dvh]">
        <DialogPanel
          onClose={() => setIsOpen(false)}
          className="w-full max-w-lg overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
        >
          {/* Search input */}
          <div className="border-theme-surface-border flex items-center gap-3 border-b px-4">
            <Search className="text-theme-text-muted h-5 w-5 shrink-0" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search pages, actions..."
              className="text-theme-text-primary placeholder-theme-text-muted flex-1 bg-transparent py-3.5 text-sm focus:outline-hidden"
              aria-label="Search commands"
              role="combobox"
              aria-expanded={filteredCommands.length > 0}
              aria-autocomplete="list"
              aria-activedescendant={
                filteredCommands[selectedIndex] ? `cmd-${filteredCommands[selectedIndex].id}` : undefined
              }
              aria-controls="command-palette-listbox"
              autoComplete="off"
            />
            <button
              onClick={() => setIsOpen(false)}
              className="text-theme-text-muted hover:text-theme-text-primary p-1"
              aria-label="Close command palette"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Results */}
          <div ref={listRef} className="max-h-72 overflow-y-auto py-2" role="listbox" id="command-palette-listbox">
            {filteredCommands.length === 0 ? (
              <div className="text-theme-text-muted px-4 py-8 text-center text-sm">
                No results found for &quot;{query}&quot;
              </div>
            ) : (
              Array.from(sections.entries()).map(([section, items]) => (
                <div key={section}>
                  <div className="text-theme-text-muted px-4 py-1.5 text-xs font-medium uppercase">{section}</div>
                  {items.map((item) => {
                    flatIndex++;
                    const isSelected = flatIndex === selectedIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        id={`cmd-${item.id}`}
                        onClick={() => handleSelect(item)}
                        data-selected={isSelected}
                        className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors ${
                          isSelected
                            ? 'bg-theme-accent-red-muted text-theme-accent-red'
                            : 'text-theme-text-primary hover:bg-theme-surface-hover'
                        }`}
                        role="option"
                        aria-selected={isSelected}
                      >
                        <Icon className="h-4 w-4 shrink-0 opacity-60" />
                        <span className="min-w-0 flex-1">
                          {item.label}
                          {/* Several hubs have a "Settings"; the line says which
                              one this is and what is in it. */}
                          {item.description && (
                            <span className="text-theme-text-muted block truncate text-xs">{item.description}</span>
                          )}
                        </span>
                        {isSelected && <span className="text-theme-text-muted text-xs">Enter</span>}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {/* Footer hint */}
          <div className="border-theme-surface-border text-theme-text-muted flex items-center gap-4 border-t px-4 py-2 text-xs">
            <span>
              <kbd className="bg-theme-surface-secondary rounded-sm px-1.5 py-0.5 font-mono text-[10px]">
                &uarr;&darr;
              </kbd>{' '}
              Navigate
            </span>
            <span>
              <kbd className="bg-theme-surface-secondary rounded-sm px-1.5 py-0.5 font-mono text-[10px]">Enter</kbd>{' '}
              Select
            </span>
            <span>
              <kbd className="bg-theme-surface-secondary rounded-sm px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> Close
            </span>
          </div>
        </DialogPanel>
      </div>
    </div>
  );
};
