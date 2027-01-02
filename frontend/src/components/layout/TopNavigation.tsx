import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router';
import {
  LogOut,
  Sun,
  Moon,
  Monitor,
  Contrast,
  ChevronDown,
  Bell,
  ClipboardCheck,
  CreditCard,
  UserCog,
  WifiOff,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuthStore } from '../../stores/authStore';
import { isAdministrativeMember } from '../../utils/membership';
import { useEnabledModules } from '../../hooks/useEnabledModules';
import { offersSkillsTesting, usePracticalSkillsMethod } from '../../stores/practicalSkillsStore';
import { useConnectedIntegrations } from '../../hooks/useConnectedIntegrations';
import { NFC_ID_CARDS_INTEGRATION } from '../../modules/membership/constants/idCards';
import { OPEN_MOBILE_NAV_EVENT } from './BottomNavigation';
import {
  EVENTS_OWNED_ELSEWHERE,
  INVENTORY_ADMIN_OWNED_ELSEWHERE,
  INVENTORY_ADMIN_PREFIXES,
  LINKS_ENTRY_PERMISSIONS,
  QUARTERMASTER_PATH,
  QUARTERMASTER_PATHS,
  SCHEDULING_OWNED_ELSEWHERE,
  canOpenAdministrationSection,
  membersOwnedElsewhere,
} from './adminNavigation';
import { useNotificationCountStore } from '../../hooks/useNotificationCount';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { OFFLINE_EXPLANATION, OFFLINE_LABEL } from './offlineStatusText';
import { usePendingSyncStore } from '../../stores/pendingSyncStore';
import { triggerAllOfflineDrains } from '../../hooks/useOfflineSyncEngine';
import { fitNavItems } from './topNavigationOverflow';
import { GRANTS_NAV_ITEMS } from './grantsNavigation';
import { operationsNavItems } from './operationsNavigation';
import { governanceNavItems } from './governanceNavigation';
import { isEntryCurrent } from './sectionNavigation';
import { LEGAL_DOCUMENTS_PERMISSIONS } from '../../modules/governance/routes';
import { MEMBER_VISIBILITY_PAGE_PATH } from '../training/trainingAdminAreas';
import { trainingNavItems } from './trainingNavigation';
import { EVALUATIONS_AREA_PREFIX, EVALUATIONS_HOME_PATH } from './evaluationsNavigation';
import { FINANCE_NAV_PERMISSIONS, financeAdminNavEntry, financeNavItems } from './financeNavigation';
import { useOwnsBudgets, usePlansNextYear } from '../../modules/finance/hooks/useOwnsBudgets';
import { useHasAssignedApplicants } from '../../modules/prospective-members/hooks/useHasAssignedApplicants';
import { useHasCrew } from '../../hooks/useHasCrew';
import { leaveRequestNavLabel, useLeaveRequestNav } from '../../hooks/useLeaveRequestNav';
import { useHoursBoardNav } from '../../hooks/useHoursBoardNav';
import { useWaiverAttention } from '../../hooks/useWaiverAttention';
import { FIRST_ANNUALS_PATH, SCREENING_INFO_PATH } from '../../modules/medical-screening/paths';
import { INTEGRATIONS_ENTRY_PERMISSIONS } from '../../modules/integrations/routes';

interface TopNavigationProps {
  departmentName: string;
  logoPreview: string | null;
  onLogout: () => void;
}

interface SubNavItem {
  label: string;
  path: string;
  permission?: string;
  /** Any one of these permissions grants access (OR logic). */
  anyPermission?: string[];
  isDivider?: boolean;
  /**
   * Prefixes under this entry's URL that belong to another entry, so the two
   * are never marked current together: `/reports/evaluations` is Evaluations,
   * not Reports.
   */
  excludePrefixes?: string[];
  /** Every prefix the entry is current on, when its pages share no single one. */
  activePrefixes?: string[];
}

interface NavItem {
  label: string;
  path: string;
  permission?: string;
  /** Any one of these permissions grants access (OR logic). */
  anyPermission?: string[];
  subItems?: SubNavItem[];
  isSectionLabel?: boolean;
  /** As on SubNavItem: prefixes under this URL that another entry owns. */
  excludePrefixes?: string[];
}

/** A group the viewer may see, with its sub-items already filtered. */
interface VisibleNavItem {
  item: NavItem;
  /** Null for a plain link; the permitted sub-items, dividers cleaned, for a group. */
  subItems: SubNavItem[] | null;
}

/** `openDropdown` key for the overflow menu; no group label can collide with it. */
const MORE_MENU = '__more__';
/** Tailwind `space-x-1` between two groups, in px. */
const NAV_GAP_PX = 4;

export const TopNavigation: React.FC<TopNavigationProps> = ({ departmentName, logoPreview, onLogout }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { theme, setTheme } = useTheme();
  const { user: currentUser, checkPermission } = useAuthStore();
  const notifUnreadCount = useNotificationCountStore((s) => s.unreadCount);
  const isOnline = useOnlineStatus();
  const pendingSyncCount = usePendingSyncStore((s) => s.count);
  const pendingSyncStatus = usePendingSyncStore((s) => s.status);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [expandedMobileMenus, setExpandedMobileMenus] = useState<string[]>([]);
  const mobileMenuRef = useFocusTrap<HTMLDivElement>(mobileMenuOpen);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const practicalSkillsMethod = usePracticalSkillsMethod(!modulesLoading && isModuleOn('training'));
  const { isConnected } = useConnectedIntegrations({ enabled: !modulesLoading && isModuleOn('integrations') });
  const isNfcCardsOn = isConnected(NFC_ID_CARDS_INTEGRATION);
  const ownsBudgets = useOwnsBudgets(currentUser?.id, !modulesLoading && isModuleOn('finance'));
  const hasAssignedApplicants = useHasAssignedApplicants(
    currentUser?.id,
    !modulesLoading && isModuleOn('prospective_members')
  );
  const hasCrew = useHasCrew(currentUser?.id);
  const leaveRequestNav = useLeaveRequestNav(currentUser?.id);
  const hoursBoardOn = useHoursBoardNav(currentUser?.id);
  const waivers = useWaiverAttention(currentUser?.id, {
    training: !modulesLoading && isModuleOn('training'),
    meetings: !modulesLoading && isModuleOn('minutes'),
  });
  const plansNextYear = usePlansNextYear(currentUser?.id, !modulesLoading && isModuleOn('finance'));

  // The mobile bottom bar's "More" button asks us to open the menu; a second
  // tap closes it again. Toggling matters because the bar stays visible above
  // the menu backdrop — open-only left "More" a dead control while the menu
  // was up, and (before the backdrop below) navigating somewhere was the only
  // way to dismiss the menu at all.
  useEffect(() => {
    const toggle = () => setMobileMenuOpen((open) => !open);
    window.addEventListener(OPEN_MOBILE_NAV_EVENT, toggle);
    return () => window.removeEventListener(OPEN_MOBILE_NAV_EVENT, toggle);
  }, []);

  // Escape closes an open dropdown and returns focus to its trigger. These
  // closed only on an outside click or a second press of the trigger, so a
  // keyboard user who opened one could not put it away from inside it.
  useEffect(() => {
    if (!openDropdown) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const trigger = document.querySelector<HTMLElement>(`[data-dropdown-trigger="${CSS.escape(openDropdown)}"]`);
      const active = document.activeElement;
      const focusInside = active instanceof Node && trigger?.parentElement?.contains(active);
      setOpenDropdown(null);
      if (focusInside) trigger?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [openDropdown]);

  // Escape dismisses the mobile menu, matching every other overlay in the app.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const cycleTheme = () => {
    const order = ['light', 'dark', 'system', 'high-contrast'] as const;
    const currentIndex = order.indexOf(theme);
    const nextIndex = (currentIndex + 1) % order.length;
    setTheme(order[nextIndex] ?? 'system');
  };

  // Quick toggle for high-contrast mode — older volunteers and night shifts need this
  // reachable without opening the theme menu. Remembers the previous theme for restore.
  const toggleHighContrast = () => {
    if (theme === 'high-contrast') {
      const previous = (localStorage.getItem('preHighContrastTheme') as 'light' | 'dark' | 'system' | null) || 'system';
      setTheme(previous);
    } else {
      localStorage.setItem('preHighContrastTheme', theme);
      setTheme('high-contrast');
    }
  };

  const themeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : theme === 'high-contrast' ? Contrast : Monitor;
  const themeLabel =
    theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : theme === 'high-contrast' ? 'High Contrast' : 'System';
  const ThemeIcon = themeIcon;

  const hasAnyAdminPermission = canOpenAdministrationSection(checkPermission, {
    checkInStationOn: isNfcCardsOn,
    integrationsOn: isModuleOn('integrations'),
    trainingOn: isModuleOn('training'),
    financeOn: isModuleOn('finance'),
    grantsOn: isModuleOn('grants'),
    linksOn: isModuleOn('links'),
  });

  // Build the divider sentinel used between Admin sub-groups
  const DIV: SubNavItem = { label: '', path: '', isDivider: true };

  // Match the side navigation structure
  const navItems: NavItem[] = [
    // ── Member-facing pages (logo links to Dashboard) ──
    { label: 'Members', path: '/members', excludePrefixes: membersOwnedElsewhere(currentUser?.id) },
    { label: 'Events', path: '/events', excludePrefixes: EVENTS_OWNED_ELSEWHERE },
    { label: 'Documents', path: '/documents' },
    // Gate mirrors SideNavigation's My Applicants — see there.
    ...(hasAssignedApplicants
      ? [{ label: 'My Applicants', path: '/prospective-members/my-applicants' } as NavItem]
      : []),
    // Gate mirrors SideNavigation's My Crew — see there.
    ...(hasCrew ? [{ label: 'My Crew', path: '/members/my-crew' } as NavItem] : []),
    // See SideNavigation: the backend decides who sees this.
    ...(leaveRequestNav.show
      ? [{ label: leaveRequestNavLabel(leaveRequestNav.waiting), path: '/members/leave-requests' } as NavItem]
      : []),
    // See SideNavigation: the department's switch, answered by the backend.
    ...(hoursBoardOn ? [{ label: 'Hours Board', path: '/members/hours-board' } as NavItem] : []),
    // Every member's inbox for department announcements, and the suggestion
    // box. SideNavigation has always listed both; without them here a
    // department on this layout had no way to reach either screen.
    { label: 'Messages', path: '/messages' },
    { label: 'Suggestions', path: '/suggestions' },
    // Gate mirrors SideNavigation's Physicals — see there.
    ...(isModuleOn('medical_screening') ? [{ label: 'Physicals', path: SCREENING_INFO_PATH } as NavItem] : []),
    { label: 'Learning Center', path: '/learning' },
    // Gate mirrors SideNavigation's Department Store — see there.
    ...(isModuleOn('storefront')
      ? [{ label: 'Department Store', path: '/store', permission: 'storefront.view' } as NavItem]
      : []),
    ...(isModuleOn('training')
      ? [
          {
            label: 'Training',
            path: '/training/my-training',
            // One list with SideNavigation and the section strip on every
            // Training page; see trainingNavigation.ts.
            subItems: trainingNavItems(offersSkillsTesting(practicalSkillsMethod), waivers.training).map(
              ({ label, path }) => ({
                label,
                path,
              })
            ),
          } as NavItem,
        ]
      : []),
    { label: 'My Admin Hours', path: '/admin-hours', excludePrefixes: ['/admin-hours/manage'] },
    ...(isModuleOn('scheduling')
      ? [{ label: 'Shift Scheduling', path: '/scheduling', excludePrefixes: SCHEDULING_OWNED_ELSEWHERE } as NavItem]
      : []),
    {
      label: 'Operations',
      path: '#',
      // One list with SideNavigation and the section strip on every
      // Operations page; the reasoning behind each row's gate lives there.
      subItems: operationsNavItems(isModuleOn, isAdministrativeMember(undefined, currentUser?.membership_type)).map(
        ({ label, path, permission, anyPermission, excludePrefixes }) => ({
          label,
          path,
          ...(excludePrefixes ? { excludePrefixes } : {}),
          ...(permission ? { permission } : {}),
          ...(anyPermission ? { anyPermission } : {}),
        })
      ),
    },
    ...(isModuleOn('facilities') ? [] : [{ label: 'Locations', path: '/locations' } as NavItem]),
    // The org chart is behind no module flag: it is the one governance screen
    // written for the general membership, so the group is unconditional, which
    // is also why its own path cannot assume /elections exists.
    {
      label: 'Governance',
      path: '/governance/org-chart',
      // One list with SideNavigation and the section strip on every
      // Governance page; see governanceNavigation.ts.
      subItems: governanceNavItems(isModuleOn, waivers.meetings).map(({ label, path, permission, anyPermission }) => ({
        label,
        path,
        ...(permission ? { permission } : {}),
        ...(anyPermission ? { anyPermission } : {}),
      })),
    },
    // See SideNavigation: the group is every member's way to their own requests.
    ...(isModuleOn('finance')
      ? [
          {
            label: 'Finance',
            path: '#',
            anyPermission: [...FINANCE_NAV_PERMISSIONS],
            subItems: financeNavItems(checkPermission, { ownsBudgets, plansNextYear }),
          } as NavItem,
        ]
      : []),
    ...(isModuleOn('history')
      ? [
          {
            label: 'History',
            path: '/history',
            subItems: [
              { label: 'Overview', path: '/history' },
              { label: 'Member Records', path: '/history/people' },
              { label: 'Honor Roll', path: '/history/honor-roll' },
            ],
          } as NavItem,
        ]
      : []),

    // ── Administration (only for admins) ──
    ...(hasAnyAdminPermission
      ? [
          {
            label: 'Admin',
            path: '#',
            subItems: [
              { label: 'Department Setup', path: '/setup', permission: 'settings.manage' },
              DIV,
              ...(isModuleOn('prospective_members')
                ? [
                    {
                      label: 'Prospective Members',
                      path: '/prospective-members',
                      permission: 'prospective_members.manage',
                    },
                    {
                      label: 'Pipeline Settings',
                      path: '/prospective-members/settings',
                      permission: 'prospective_members.manage',
                    },
                  ]
                : []),
              { label: 'Members Administration', path: '/members/admin', permission: 'members.manage' },
              // Scanning resolves a card to a member profile, which the
              // backend serves to users.view or members.manage holders.
              { label: 'Scan Member ID', path: '/members/scan', anyPermission: ['users.view', 'members.manage'] },
              ...(isNfcCardsOn
                ? [
                    { label: 'Check-In Station', path: '/members/check-in-station', permission: 'members.check_in' },
                    { label: 'ID Cards', path: '/members/admin/id-cards', permission: 'members.manage_id_cards' },
                  ]
                : []),
              { label: 'Waivers', path: '/members/admin/waivers', permission: 'members.manage' },
              {
                label: 'Clearance to Staff',
                path: '/members/admin/clearance',
                permission: 'members.confirm_clearance',
              },
              { label: 'Reporting Lines', path: '/members/admin/reporting-lines', permission: 'members.manage' },
              { label: 'Tier Confirmations', path: '/members/admin/advancements', permission: 'members.manage' },
              ...(isModuleOn('medical_screening')
                ? [
                    {
                      label: 'Medical Screening',
                      path: '/medical-screening',
                      permission: 'medical_screening.view',
                      excludePrefixes: [SCREENING_INFO_PATH, FIRST_ANNUALS_PATH],
                    },
                    {
                      label: 'First Annual Approvals',
                      path: '/medical-screening/first-annuals',
                      permission: 'medical_screening.approve_gap',
                    },
                  ]
                : []),
              DIV,
              { label: 'Events Administration', path: '/events/admin', permission: 'events.manage' },
              ...(isModuleOn('training')
                ? [
                    { label: 'Training Administration', path: '/training/admin', permission: 'training.manage' },
                    // As in SideNavigation: only for someone who cannot open the hub.
                    ...(checkPermission('training.manage')
                      ? []
                      : [
                          {
                            label: 'Training Visibility',
                            path: MEMBER_VISIBILITY_PAGE_PATH,
                            permission: 'training.configure',
                          },
                        ]),
                  ]
                : []),
              ...(isModuleOn('scheduling')
                ? // Gate mirrors SideNavigation; the reasoning is documented there.
                  [{ label: 'Scheduling Administration', path: '/scheduling/admin', permission: 'scheduling.manage' }]
                : []),
              ...(isModuleOn('inventory')
                ? // Gate mirrors SideNavigation; the reasoning is documented there.
                  // Keep the gate adjacent to `path`: navGateIntegrity reads a
                  // 300-character window around it and otherwise picks up the
                  // neighbouring row's gate instead of this one.
                  [
                    {
                      label: 'Quartermaster',
                      path: QUARTERMASTER_PATH,
                      permission: 'inventory.manage',
                      activePrefixes: QUARTERMASTER_PATHS,
                    },
                    {
                      label: 'Inventory Administration',
                      path: '/inventory/admin',
                      anyPermission: ['inventory.manage', 'inventory.check_manage'],
                      activePrefixes: INVENTORY_ADMIN_PREFIXES,
                      excludePrefixes: INVENTORY_ADMIN_OWNED_ELSEWHERE,
                    },
                  ]
                : []),
              ...(isModuleOn('storefront')
                ? [{ label: 'Department Store', path: '/inventory/admin/store', permission: 'storefront.manage' }]
                : []),
              ...(isModuleOn('finance') ? [financeAdminNavEntry(checkPermission)] : []),
              { label: 'Admin Hours', path: '/admin-hours/manage', permission: 'admin_hours.manage' },
              ...(isModuleOn('grants')
                ? [
                    DIV,
                    ...GRANTS_NAV_ITEMS.map(({ fullLabel, path }) => ({
                      label: fullLabel,
                      path,
                      permission: 'fundraising.view',
                    })),
                  ]
                : []),
              DIV,
              // The Forms & Comms group from SideNavigation, with the same gates.
              {
                label: 'Email Templates',
                path: '/communications/email-templates',
                anyPermission: ['settings.manage', 'organization.update_settings'],
              },
              {
                label: 'Member Emails & Texts',
                path: '/communications/member-emails',
                anyPermission: ['settings.manage', 'organization.update_settings', 'notifications.manage'],
              },
              { label: 'Department Messages', path: '/communications/messages', permission: 'notifications.manage' },
              { label: 'Suggestion Boxes', path: '/communications/suggestion-boxes', permission: 'suggestions.manage' },
              {
                label: 'Photo Use Consent',
                path: '/communications/photo-use-consent',
                anyPermission: ['users.view_consents', 'notifications.manage', 'members.manage', 'users.edit'],
              },
              ...(isModuleOn('forms') ? [{ label: 'Forms', path: '/forms', permission: 'forms.manage' }] : []),
              ...(isModuleOn('links')
                ? [{ label: 'Short Links', path: '/links', anyPermission: [...LINKS_ENTRY_PERMISSIONS] }]
                : []),
              ...(isModuleOn('reports')
                ? [
                    {
                      label: 'Reports',
                      path: '/reports',
                      permission: 'reports.view',
                      excludePrefixes: [EVALUATIONS_AREA_PREFIX],
                    },
                  ]
                : []),
              DIV,
              { label: 'Organization', path: '/settings', permission: 'settings.manage' },
              { label: 'Role Management', path: '/settings/roles', permission: 'positions.manage_permissions' },
              ...(isModuleOn('integrations')
                ? [{ label: 'Integrations', path: '/integrations', anyPermission: [...INTEGRATIONS_ENTRY_PERMISSIONS] }]
                : []),
              {
                label: 'Legal Documents',
                path: '/governance/legal',
                anyPermission: [...LEGAL_DOCUMENTS_PERMISSIONS],
              },
              ...(isModuleOn('public_info')
                ? [
                    { label: 'Public Portal', path: '/admin/public-portal', permission: 'settings.manage' },
                    { label: 'Public Website', path: '/admin/public-website', permission: 'settings.manage' },
                  ]
                : []),
              { label: 'Platform Analytics', path: '/admin/platform-analytics', permission: 'settings.manage' },
              { label: 'QR Code Analytics', path: '/admin/analytics', permission: 'analytics.view' },
              { label: 'Audit Log', path: '/admin/audit-log', permission: 'audit.view' },
              { label: 'Security Alerts', path: '/admin/security-alerts', permission: 'audit.view' },
              { label: 'Error Monitor', path: '/admin/errors', permission: 'audit.view' },
              { label: 'Shared Stations', path: '/admin/stations', permission: 'system.manage_stations' },
              ...(isModuleOn('testing') ? [{ label: 'Testing Home', path: '/testing' }] : []),
            ],
          } as NavItem,
        ]
      : []),
    // Testing Home needs no permission: testers sign in as a firefighter, a
    // lieutenant and a chief in turn. Whoever has no Administration section to
    // hold it gets the link by itself.
    ...(!hasAnyAdminPermission && isModuleOn('testing') ? [{ label: 'Testing Home', path: '/testing' }] : []),
  ];

  const isActive = (path: string) => {
    return location.pathname === path || location.pathname.startsWith(path + '/');
  };

  const isExcluded = (entry: { excludePrefixes?: string[] | undefined }) =>
    (entry.excludePrefixes ?? []).some((prefix) => isActive(prefix));

  const isEntryActive = (entry: {
    path: string;
    activePrefixes?: string[] | undefined;
    excludePrefixes?: string[] | undefined;
  }) => isEntryCurrent(location.pathname, entry.activePrefixes ?? [entry.path], entry.excludePrefixes);

  const isSubItemActive = (subItem: SubNavItem, siblings: { path: string }[]) => {
    const { path } = subItem;
    if (subItem.activePrefixes) return isEntryActive(subItem);
    if (isExcluded(subItem)) return false;
    if (location.pathname === path) return true;
    if (!location.pathname.startsWith(path + '/')) return false;
    // Don't prefix-match if a sibling is a more specific match
    return !siblings.some(
      (s) =>
        s.path !== path &&
        s.path.length > path.length &&
        (location.pathname === s.path || location.pathname.startsWith(s.path + '/'))
    );
  };

  const isParentActive = (item: NavItem) => {
    if (item.subItems) {
      return item.subItems.some(isEntryActive);
    }
    return isEntryActive(item);
  };

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleNavigation = (path: string, e?: React.MouseEvent) => {
    // Ctrl, Cmd or Shift asks the browser for a new tab or window.
    if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
    e?.preventDefault();
    if (path !== '#') {
      void navigate(path);
      setMobileMenuOpen(false);
      setOpenDropdown(null);
    }
  };

  const toggleMobileMenu = (label: string) => {
    setExpandedMobileMenus((prev) => (prev.includes(label) ? prev.filter((m) => m !== label) : [...prev, label]));
  };

  const notificationsActive = isActive('/notifications');
  // The bell links to a route the module gate now refuses, and the count
  // beside it comes from an endpoint that answers 403 — so with Notifications
  // off it is an entry to a refusal that can never show a number.
  const showNotifications = isModuleOn('notifications');
  const accountActive = isActive('/account');
  const myIdCardPath = currentUser?.id ? `/members/${currentUser.id}/id-card` : null;
  const myIdCardActive = myIdCardPath !== null && isActive(myIdCardPath);
  const evaluationsActive = isActive(EVALUATIONS_AREA_PREFIX);
  const activeDestination = navItems
    .flatMap((item) => (item.subItems?.length ? item.subItems : [item]))
    .filter((item) => item.path !== '#' && isEntryActive(item))
    .sort((a, b) => b.path.length - a.path.length)[0];

  // The groups this viewer may see, filtered once so the bar, the More menu and
  // the measuring copy all agree on the list.
  const visibleNavItems: VisibleNavItem[] = navItems.flatMap((item) => {
    // Filter sub-items by permission (strip dividers whose neighbours are all hidden)
    const visibleSubItems = item.subItems?.filter(
      (sub) =>
        sub.isDivider ||
        ((!sub.permission || checkPermission(sub.permission)) &&
          (!sub.anyPermission || sub.anyPermission.some((p) => checkPermission(p))))
    );

    // Strip leading, trailing, and consecutive dividers
    const cleanedSubItems = visibleSubItems?.filter((sub, i, arr) => {
      if (!sub.isDivider) return true;
      if (i === 0 || i === arr.length - 1) return false;
      return !arr[i - 1]?.isDivider;
    });

    // Skip top-level permission-gated items
    if (item.permission && !checkPermission(item.permission)) return [];
    if (item.anyPermission && !item.anyPermission.some((p) => checkPermission(p))) return [];

    // Skip parent groups where all sub-items are hidden
    const realSubItems = cleanedSubItems?.filter((s) => !s.isDivider);
    if (item.subItems && realSubItems && realSubItems.length === 0) return [];

    const hasSubItems = !!cleanedSubItems && cleanedSubItems.length > 0;
    return [{ item, subItems: hasSubItems && cleanedSubItems ? cleanedSubItems : null }];
  });

  // How many leading groups fit in the bar; the rest go into More. Starts at
  // "all" so the first paint is the full bar, then the layout effect measures
  // before the browser paints.
  const navRegionRef = useRef<HTMLDivElement>(null);
  const navMeasureRef = useRef<HTMLDivElement>(null);
  const [shownCount, setShownCount] = useState(Number.MAX_SAFE_INTEGER);
  const navSignature = visibleNavItems.map((entry) => entry.item.label).join('|');

  useLayoutEffect(() => {
    const region = navRegionRef.current;
    const measure = navMeasureRef.current;
    if (!region || !measure) return undefined;
    const fit = () => {
      const triggers = Array.from(measure.children) as HTMLElement[];
      const more = triggers.pop();
      setShownCount(
        fitNavItems(
          triggers.map((trigger) => trigger.offsetWidth),
          more?.offsetWidth ?? 0,
          region.clientWidth,
          NAV_GAP_PX
        )
      );
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(region);
    return () => observer.disconnect();
  }, [navSignature]);

  const shownNavItems = visibleNavItems.slice(0, shownCount);
  const overflowNavItems = visibleNavItems.slice(shownCount);
  const moreActive = overflowNavItems.some((entry) => isParentActive(entry.item));

  const renderSubLinks = ({ item, subItems }: VisibleNavItem) =>
    (subItems ?? []).map((subItem, idx) => {
      if (subItem.isDivider) {
        return <div key={`div-${idx}`} className="border-theme-surface-border my-1 border-t" role="separator" />;
      }
      const subActive = isSubItemActive(
        subItem,
        (item.subItems || []).filter((s) => !s.isDivider)
      );
      return (
        <a
          key={subItem.path}
          href={subItem.path}
          onClick={(e) => handleNavigation(subItem.path, e)}
          aria-current={subActive ? 'page' : undefined}
          className={`focus:ring-theme-focus-ring block px-4 py-2 text-sm transition-colors focus:ring-2 focus:outline-hidden focus:ring-inset ${
            subActive
              ? 'bg-red-800 text-white'
              : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
          }`}
        >
          {subItem.label}
        </a>
      );
    });

  const renderNavEntry = (entry: VisibleNavItem) => {
    const { item } = entry;
    const active = isParentActive(item);

    if (entry.subItems) {
      return (
        <div key={item.label} className="relative shrink-0">
          <button
            type="button"
            data-dropdown-trigger={item.label}
            onClick={() => setOpenDropdown(openDropdown === item.label ? null : item.label)}
            aria-expanded={openDropdown === item.label}
            className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring flex items-center gap-1 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors focus:ring-2 focus:outline-hidden ${
              active ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
            }`}
          >
            {item.label}
            <ChevronDown
              className={`h-3 w-3 transition-transform ${openDropdown === item.label ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {openDropdown === item.label && (
            <div
              className={`popover-panel animate-scale-in absolute top-full z-50 mt-1 py-1 ${item.label === 'Admin' ? 'right-0 w-56' : 'left-0 w-48'}`}
            >
              {renderSubLinks(entry)}
            </div>
          )}
        </div>
      );
    }

    return (
      <a
        key={item.label}
        href={item.path}
        onClick={(e) => handleNavigation(item.path, e)}
        aria-current={active ? 'page' : undefined}
        className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring shrink-0 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors focus:ring-2 focus:outline-hidden ${
          active ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
        }`}
      >
        {item.label}
      </a>
    );
  };

  return (
    <>
      {/* Mobile menu backdrop — tap anywhere outside the menu to dismiss.
          Mirrors the side-nav drawer's overlay; without it (and before the
          Escape handler above) navigating away was the only way out. */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
          data-testid="mobile-menu-backdrop"
          aria-hidden="true"
        />
      )}
      <header
        // While the menu is open the header (which carries the menu and its
        // opaque background) is lifted above the backdrop rendered above.
        className={`safe-top border-b ${mobileMenuOpen ? 'relative z-50' : ''}`}
        style={{ backgroundColor: 'var(--nav-bg)', borderColor: 'var(--nav-border)' }}
        role="banner"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            {/* Logo and Department Name */}
            <Link
              to="/dashboard"
              onClick={() => setMobileMenuOpen(false)}
              className="focus:ring-theme-focus-ring flex min-h-[44px] items-center rounded-lg focus:ring-2 focus:ring-offset-2 focus:outline-hidden"
            >
              <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg">
                <img
                  src={logoPreview || '/logo-128.png'}
                  alt={`${departmentName} logo`}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <div className="ml-3 min-w-0">
                <span className="text-theme-text-primary text-lg leading-tight font-semibold wrap-break-word">
                  {departmentName}
                </span>
                <p className="text-theme-text-muted text-xs">Dashboard</p>
              </div>
            </Link>

            {/* Desktop Navigation */}
            <nav
              className="ml-4 hidden min-w-0 flex-1 items-center md:flex"
              ref={dropdownRef}
              aria-label="Main navigation"
            >
              {/* The groups take whatever width the logo leaves, and those that
                  do not fit move into More — see topNavigationOverflow. */}
              <div ref={navRegionRef} className="relative flex min-w-0 flex-1 items-center justify-end space-x-1">
                {shownNavItems.map((entry) => renderNavEntry(entry))}

                {overflowNavItems.length > 0 && (
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      data-dropdown-trigger={MORE_MENU}
                      onClick={() => setOpenDropdown(openDropdown === MORE_MENU ? null : MORE_MENU)}
                      aria-expanded={openDropdown === MORE_MENU}
                      className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring flex items-center gap-1 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors focus:ring-2 focus:outline-hidden ${
                        moreActive ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                      }`}
                    >
                      More
                      <ChevronDown
                        className={`h-3 w-3 transition-transform ${openDropdown === MORE_MENU ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>

                    {openDropdown === MORE_MENU && (
                      <div className="popover-panel animate-scale-in absolute top-full right-0 z-50 mt-1 max-h-[70vh] w-56 overflow-y-auto py-1">
                        {overflowNavItems.map((entry, index) => {
                          // A group is divided from its neighbours, and so is a
                          // link straight after one, or the link reads as one of
                          // that group's pages.
                          const divided = index > 0 && (!!entry.subItems || !!overflowNavItems[index - 1]?.subItems);
                          return (
                            <React.Fragment key={entry.item.label}>
                              {divided && (
                                <div className="border-theme-surface-border my-1 border-t" role="separator" />
                              )}
                              {entry.subItems ? (
                                <div role="group" aria-label={entry.item.label}>
                                  <p
                                    className="text-theme-text-muted px-4 pt-2 pb-1 text-[10px] font-bold tracking-widest uppercase"
                                    aria-hidden="true"
                                  >
                                    {entry.item.label}
                                  </p>
                                  {renderSubLinks(entry)}
                                </div>
                              ) : (
                                <a
                                  href={entry.item.path}
                                  onClick={(e) => handleNavigation(entry.item.path, e)}
                                  aria-current={isParentActive(entry.item) ? 'page' : undefined}
                                  className={`focus:ring-theme-focus-ring block px-4 py-2 text-sm transition-colors focus:ring-2 focus:outline-hidden focus:ring-inset ${
                                    isParentActive(entry.item)
                                      ? 'bg-red-800 text-white'
                                      : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
                                  }`}
                                >
                                  {entry.item.label}
                                </a>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* An invisible copy of every trigger, so each group's width is
                    known whether or not it is currently in the bar. Measured
                    bold, so a group becoming active never tips the row over.
                    Spans rather than buttons: nothing here is focusable. The
                    zero-size clip keeps the copy from widening the page, which
                    is the bug this whole mechanism exists to remove. */}
                <div className="absolute h-0 w-0 overflow-hidden" aria-hidden="true">
                  <div ref={navMeasureRef} className="flex w-max items-center space-x-1">
                    {visibleNavItems.map((entry) => (
                      <span
                        key={entry.item.label}
                        className="flex shrink-0 items-center gap-1 px-3 py-2 text-sm font-bold whitespace-nowrap"
                      >
                        {entry.item.label}
                        {entry.subItems && <ChevronDown className="h-3 w-3" />}
                      </span>
                    ))}
                    <span className="flex shrink-0 items-center gap-1 px-3 py-2 text-sm font-bold whitespace-nowrap">
                      More
                      <ChevronDown className="h-3 w-3" />
                    </span>
                  </div>
                </div>
              </div>

              {/* ── Utility icons ── */}
              <div className="border-theme-surface-border ml-1 flex shrink-0 items-center space-x-1 border-l pl-2">
                {(!isOnline || pendingSyncCount > 0) &&
                  (pendingSyncCount > 0 && isOnline ? (
                    <button
                      onClick={() => {
                        void triggerAllOfflineDrains();
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-blue-500/40 bg-blue-500/15 px-2 py-1 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/25 dark:text-blue-300"
                      title="Click to retry syncing pending submissions"
                      aria-label={`${pendingSyncCount} pending sync. Click to retry.`}
                    >
                      {pendingSyncStatus === 'syncing' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{pendingSyncCount} pending sync</span>
                    </button>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-300"
                      role="status"
                      aria-live="polite"
                      title={
                        pendingSyncCount > 0
                          ? `Offline · ${pendingSyncCount} pending. Will sync when reconnected.`
                          : OFFLINE_EXPLANATION
                      }
                    >
                      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{pendingSyncCount > 0 ? `Offline · ${pendingSyncCount} pending` : 'Offline'}</span>
                    </span>
                  ))}
                {showNotifications && (
                  <a
                    href="/notifications?tab=inbox"
                    onClick={(e) => handleNavigation('/notifications?tab=inbox', e)}
                    className={`focus:ring-theme-focus-ring relative rounded-md p-2 transition-colors focus:ring-2 focus:outline-hidden ${
                      notificationsActive
                        ? 'text-theme-text-primary'
                        : 'text-theme-text-secondary hover:bg-theme-surface-hover'
                    }`}
                    title="Notifications"
                    aria-label={notifUnreadCount > 0 ? `Notifications (${notifUnreadCount} unread)` : 'Notifications'}
                    aria-current={notificationsActive ? 'page' : undefined}
                  >
                    <Bell className="h-4 w-4" aria-hidden="true" />
                    {notifUnreadCount > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-800 px-1 text-[10px] font-bold text-white">
                        {notifUnreadCount > 99 ? '99+' : notifUnreadCount}
                      </span>
                    )}
                  </a>
                )}
                {[
                  ...(isModuleOn('reports')
                    ? [
                        {
                          label: 'Evaluations',
                          path: EVALUATIONS_HOME_PATH,
                          active: evaluationsActive,
                          Icon: ClipboardCheck,
                        },
                      ]
                    : []),
                  ...(myIdCardPath
                    ? [{ label: 'My ID Card', path: myIdCardPath, active: myIdCardActive, Icon: CreditCard }]
                    : []),
                ].map(({ label, path, active, Icon }) => (
                  <a
                    key={path}
                    href={path}
                    onClick={(e) => handleNavigation(path, e)}
                    className={`focus:ring-theme-focus-ring rounded-md p-2 transition-colors focus:ring-2 focus:outline-hidden ${
                      active ? 'text-theme-text-primary' : 'text-theme-text-secondary hover:bg-theme-surface-hover'
                    }`}
                    title={label}
                    aria-label={label}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </a>
                ))}
                <a
                  href="/account"
                  onClick={(e) => handleNavigation('/account', e)}
                  className={`focus:ring-theme-focus-ring rounded-md p-2 transition-colors focus:ring-2 focus:outline-hidden ${
                    accountActive ? 'text-theme-text-primary' : 'text-theme-text-secondary hover:bg-theme-surface-hover'
                  }`}
                  title="My Account"
                  aria-label="My Account"
                  aria-current={accountActive ? 'page' : undefined}
                >
                  <UserCog className="h-4 w-4" aria-hidden="true" />
                </a>
                <button
                  onClick={cycleTheme}
                  className="text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring rounded-md p-2 transition-colors focus:ring-2 focus:outline-hidden"
                  title={`Theme: ${themeLabel}`}
                  aria-label={`Current theme: ${themeLabel}. Click to cycle theme.`}
                >
                  <ThemeIcon className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  onClick={toggleHighContrast}
                  aria-pressed={theme === 'high-contrast'}
                  className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring rounded-md p-2 transition-colors focus:ring-2 focus:outline-hidden ${
                    theme === 'high-contrast' ? 'text-amber-700 dark:text-amber-400' : 'text-theme-text-secondary'
                  }`}
                  title={theme === 'high-contrast' ? 'High contrast on — click to restore' : 'Turn on high contrast'}
                  aria-label={
                    theme === 'high-contrast'
                      ? 'High contrast on — click to restore previous theme'
                      : 'Turn on high contrast'
                  }
                >
                  <Contrast className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  onClick={onLogout}
                  className="text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring rounded-md p-2 transition-colors focus:ring-2 focus:outline-hidden"
                  title="Logout"
                  aria-label="Logout"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </nav>
          </div>

          {/* Mobile Navigation */}
          {mobileMenuOpen && (
            <nav id="mobile-menu" className="pb-4 md:hidden" aria-label="Mobile navigation">
              <div ref={mobileMenuRef} className="flex flex-col space-y-1">
                {activeDestination && (
                  <div className="bg-theme-surface-hover text-theme-text-primary mb-2 rounded-lg px-3 py-3">
                    <span className="text-theme-text-muted block text-[10px] font-bold tracking-widest uppercase">
                      Current
                    </span>
                    <span className="text-sm font-semibold">{activeDestination.label}</span>
                  </div>
                )}
                {navItems.map((item) => {
                  // Filter sub-items by permission
                  const visibleSubItems = item.subItems?.filter(
                    (sub) =>
                      sub.isDivider ||
                      ((!sub.permission || checkPermission(sub.permission)) &&
                        (!sub.anyPermission || sub.anyPermission.some((p) => checkPermission(p))))
                  );

                  const cleanedSubItems = visibleSubItems?.filter((sub, i, arr) => {
                    if (!sub.isDivider) return true;
                    if (i === 0 || i === arr.length - 1) return false;
                    return !arr[i - 1]?.isDivider;
                  });

                  // Skip top-level permission-gated items
                  if (item.permission && !checkPermission(item.permission)) return null;
                  if (item.anyPermission && !item.anyPermission.some((p) => checkPermission(p))) return null;

                  // Skip parent groups where all sub-items are hidden
                  const realSubItems = cleanedSubItems?.filter((s) => !s.isDivider);
                  if (item.subItems && realSubItems && realSubItems.length === 0) return null;

                  const hasSubItems = !!cleanedSubItems && cleanedSubItems.length > 0;
                  const isExpanded = expandedMobileMenus.includes(item.label);

                  if (hasSubItems) {
                    return (
                      <div key={item.label}>
                        <button
                          onClick={() => toggleMobileMenu(item.label)}
                          aria-expanded={isExpanded}
                          className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring flex min-h-[44px] w-full items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                            isParentActive(item) ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                          }`}
                        >
                          {item.label}
                          <ChevronDown
                            className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                        {isExpanded && (
                          <div className="mt-1 ml-4 space-y-1">
                            {cleanedSubItems.map((subItem, idx) => {
                              if (subItem.isDivider) {
                                return (
                                  <div
                                    key={`div-${idx}`}
                                    className="border-theme-surface-border mx-3 my-1 border-t"
                                    role="separator"
                                  />
                                );
                              }
                              const subActive = isSubItemActive(
                                subItem,
                                (item.subItems || []).filter((s) => !s.isDivider)
                              );
                              return (
                                <a
                                  key={subItem.path}
                                  href={subItem.path}
                                  onClick={(e) => handleNavigation(subItem.path, e)}
                                  aria-current={subActive ? 'page' : undefined}
                                  className={`focus:ring-theme-focus-ring flex min-h-[44px] items-center rounded-md px-3 py-2 text-sm transition-colors focus:ring-2 focus:outline-hidden ${
                                    subActive
                                      ? 'bg-red-800 text-white'
                                      : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
                                  }`}
                                >
                                  {subItem.label}
                                </a>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }

                  return (
                    <a
                      key={item.label}
                      href={item.path}
                      onClick={(e) => handleNavigation(item.path, e)}
                      aria-current={isEntryActive(item) ? 'page' : undefined}
                      className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring flex min-h-[44px] items-center rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                        isEntryActive(item) ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                      }`}
                    >
                      {item.label}
                    </a>
                  );
                })}

                {/* ── Mobile utility links ── */}
                <div className="border-theme-surface-border mt-2 space-y-1 border-t pt-2">
                  {!isOnline && (
                    <div
                      className="flex items-center space-x-2 rounded-md bg-amber-500/15 px-3 py-2 text-sm font-medium text-amber-800 dark:text-amber-300"
                      role="status"
                      aria-live="polite"
                    >
                      <WifiOff className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {pendingSyncCount > 0
                          ? `Offline · ${pendingSyncCount} pending — will sync when reconnected`
                          : OFFLINE_LABEL}
                      </span>
                    </div>
                  )}
                  {isOnline && pendingSyncCount > 0 && (
                    <button
                      onClick={() => {
                        void triggerAllOfflineDrains();
                      }}
                      className="flex w-full items-center space-x-2 rounded-md bg-blue-500/15 px-3 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-500/25 dark:text-blue-300"
                    >
                      {pendingSyncStatus === 'syncing' ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>{pendingSyncCount} pending sync — tap to retry</span>
                    </button>
                  )}
                  {showNotifications && (
                    <a
                      href="/notifications?tab=inbox"
                      onClick={(e) => handleNavigation('/notifications?tab=inbox', e)}
                      aria-current={notificationsActive ? 'page' : undefined}
                      className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                        notificationsActive ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                      }`}
                    >
                      <Bell className="h-4 w-4" aria-hidden="true" />
                      <span>Notifications</span>
                      {notifUnreadCount > 0 && (
                        <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-800 px-1 text-[10px] font-bold text-white">
                          {notifUnreadCount > 99 ? '99+' : notifUnreadCount}
                        </span>
                      )}
                    </a>
                  )}
                  {/* One entry for the whole area; conducting and setup are
                      reached from the strip at the top of the evaluation pages. */}
                  {isModuleOn('reports') && (
                    <a
                      href={EVALUATIONS_HOME_PATH}
                      onClick={(e) => handleNavigation(EVALUATIONS_HOME_PATH, e)}
                      aria-current={evaluationsActive ? 'page' : undefined}
                      className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                        evaluationsActive ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                      }`}
                    >
                      <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                      <span>Evaluations</span>
                    </a>
                  )}
                  <a
                    href="/account"
                    onClick={(e) => handleNavigation('/account', e)}
                    aria-current={accountActive ? 'page' : undefined}
                    className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                      accountActive ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                    }`}
                  >
                    <UserCog className="h-4 w-4" aria-hidden="true" />
                    <span>My Account</span>
                  </a>
                  {myIdCardPath && (
                    <a
                      href={myIdCardPath}
                      onClick={(e) => handleNavigation(myIdCardPath, e)}
                      aria-current={myIdCardActive ? 'page' : undefined}
                      className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                        myIdCardActive ? 'text-theme-text-primary font-bold' : 'text-theme-text-secondary'
                      }`}
                    >
                      <CreditCard className="h-4 w-4" aria-hidden="true" />
                      <span>My ID Card</span>
                    </a>
                  )}
                  <button
                    onClick={cycleTheme}
                    className="text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden"
                  >
                    <ThemeIcon className="h-4 w-4" aria-hidden="true" />
                    <span>Theme: {themeLabel}</span>
                  </button>
                  <button
                    onClick={toggleHighContrast}
                    aria-pressed={theme === 'high-contrast'}
                    className={`hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                      theme === 'high-contrast' ? 'text-amber-700 dark:text-amber-400' : 'text-theme-text-secondary'
                    }`}
                  >
                    <Contrast className="h-4 w-4" aria-hidden="true" />
                    <span>{theme === 'high-contrast' ? 'High contrast on' : 'High contrast'}</span>
                  </button>
                  <button
                    onClick={onLogout}
                    className="text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 flex items-center space-x-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Logout</span>
                  </button>
                </div>
              </div>
            </nav>
          )}
        </div>
      </header>
    </>
  );
};
