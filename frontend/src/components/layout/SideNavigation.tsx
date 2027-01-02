import React, { useState, useEffect, useRef } from 'react';
import { useLocation, Link } from 'react-router';
import {
  Home,
  Users,
  UserPlus,
  UserCheck,
  Calendar,
  Eye,
  FileText,
  Settings,
  LogOut,
  ChevronRight,
  ChevronDown,
  Shield,
  Building2,
  Camera,
  UserCog,
  Globe,
  GraduationCap,
  Package,
  Shirt,
  Clock,
  CalendarClock,
  Vote,
  BookOpen,
  AlertTriangle,
  BarChart3,
  Bell,
  FormInput,
  ListChecks,
  Mail,
  Megaphone,
  Lightbulb,
  Plug,
  MapPin,
  Rocket,
  ShieldCheck,
  Award,
  Network,
  ShieldAlert,
  MonitorSmartphone,
  ClipboardCheck,
  Activity,
  CreditCard,
  ScanLine,
  Nfc,
  Stethoscope,
  Store,
  HandCoins,
  Landmark,
  Link2,
  BadgeCheck,
  Scale,
  Wallet,
} from 'lucide-react';
import { Sun, Moon, Monitor, Contrast, WifiOff, RefreshCw, Loader2, CalendarOff, Trophy } from 'lucide-react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useScrollOverflow } from '../../hooks/useScrollOverflow';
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
import { INTEGRATIONS_ENTRY_PERMISSIONS } from '../../modules/integrations/routes';
import { prefetchRoute } from '../../utils/routePrefetch';
import { useNotificationCountStore } from '../../hooks/useNotificationCount';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { OFFLINE_EXPLANATION, OFFLINE_LABEL } from './offlineStatusText';
import { usePendingSyncStore } from '../../stores/pendingSyncStore';
import { triggerAllOfflineDrains } from '../../hooks/useOfflineSyncEngine';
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

interface SideNavigationProps {
  departmentName: string;
  logoPreview: string | null;
  onLogout: () => void;
  /** Reports the icon-rail state so the layout can size the content column to
   *  the rail. Optional: the navigation keeps its own state either way. */
  onCollapsedChange?: ((collapsed: boolean) => void) | undefined;
}

interface SubNavItem {
  label: string;
  path: string;
  icon: React.ElementType;
  permission?: string;
  /** Any one of these permissions grants access (OR logic). */
  anyPermission?: string[];
  /**
   * Prefixes under this entry's URL that belong to another entry, so the two
   * are never marked current together: `/medical-screening/info` is the
   * members' Physicals page, not the officers' Medical Screening.
   */
  excludePrefixes?: string[];
}

interface NavItem {
  label: string;
  path: string;
  icon: React.ElementType;
  permission?: string;
  /** Any one of these permissions grants access (OR logic). */
  anyPermission?: string[];
  subItems?: SubNavItem[];
  /** If true, this item is a visual section divider label */
  isSectionLabel?: boolean;
  /**
   * The URL prefix the entry stands for, when it is broader than the page the
   * entry opens: Evaluations opens My evaluations but is current on every
   * evaluation page.
   */
  activePrefix?: string;
  /** As `activePrefix`, for an entry whose pages share no single prefix. */
  activePrefixes?: string[];
  /**
   * Prefixes under this entry's URL that belong to another entry, so the two
   * are never marked current together: `/reports/evaluations` is Evaluations,
   * not Reports.
   */
  excludePrefixes?: string[];
}

/** What deciding whether an entry is current reads from it. */
interface ActiveMatch {
  path: string;
  activePrefix?: string | undefined;
  activePrefixes?: string[] | undefined;
  excludePrefixes?: string[] | undefined;
}

/**
 * A DOM id for a nav item's submenu, safe to name from `aria-controls`.
 *
 * `aria-controls` takes an ID *list*, so a raw label went in as several
 * whitespace-separated tokens: "submenu-Organization Settings" asked for two
 * elements, `submenu-Organization` and `Settings`, neither of which exists.
 * axe reports it as an invalid attribute value, and the practical effect is
 * that a screen reader is told the button controls nothing — the one thing the
 * attribute is there to say.
 */
const submenuId = (label: string) => `submenu-${label.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

export const SideNavigation: React.FC<SideNavigationProps> = ({
  departmentName,
  logoPreview,
  onLogout,
  onCollapsedChange,
}) => {
  const location = useLocation();
  const { theme, setTheme } = useTheme();
  const { user: currentUser, checkPermission } = useAuthStore();
  const notifUnreadCount = useNotificationCountStore((s) => s.unreadCount);
  const isOnline = useOnlineStatus();
  const pendingSyncCount = usePendingSyncStore((s) => s.count);
  const pendingSyncStatus = usePendingSyncStore((s) => s.status);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState<string[]>(['Settings']);
  // Set when the drawer closes because a page was chosen, so focus is not
  // handed back to "More": RouteAnnouncer then moves it to the new page.
  const choseDestination = useRef(false);
  const sideNavRef = useFocusTrap<HTMLElement>(mobileMenuOpen, {
    shouldRestoreFocus: () => !choseDestination.current,
  });
  const navListRef = useRef<HTMLElement>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  const collapseButtonRef = useRef<HTMLButtonElement>(null);
  // The collapse and expand toggles are different buttons, so pressing one
  // unmounts it and focus fell to <body>. Hand focus to the one that replaces it.
  const toggleFocusPending = useRef(false);
  const { canScrollUp, canScrollDown } = useScrollOverflow(navListRef);
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const practicalSkillsMethod = usePracticalSkillsMethod(!modulesLoading && isModuleOn('training'));
  const { isConnected } = useConnectedIntegrations({ enabled: !modulesLoading && isModuleOn('integrations') });
  const isNfcCardsOn = isConnected(NFC_ID_CARDS_INTEGRATION);
  const ownsBudgets = useOwnsBudgets(currentUser?.id, !modulesLoading && isModuleOn('finance'));
  const plansNextYear = usePlansNextYear(currentUser?.id, !modulesLoading && isModuleOn('finance'));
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

  // The mobile bottom bar's "More" button opens the drawer, and a second tap
  // closes it: the bar sits above the drawer's backdrop, so an open-only
  // listener left "More" dead while the drawer was up (as TopNavigation found).
  useEffect(() => {
    const toggle = () => {
      choseDestination.current = false;
      setMobileMenuOpen((open) => !open);
    };
    window.addEventListener(OPEN_MOBILE_NAV_EVENT, toggle);
    return () => window.removeEventListener(OPEN_MOBILE_NAV_EVENT, toggle);
  }, []);

  // Escape closes the drawer. Its focus trap keeps Tab inside, so without
  // this a keyboard user could leave only by choosing a page.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  // Lock body scroll while the mobile drawer is open. `overscroll-contain` on
  // the drawer only stops scroll *chaining* once the drawer itself scrolls; it
  // does nothing for touches that begin on the backdrop, which would otherwise
  // scroll the page behind the menu. Mirrors the lock in Modal.tsx.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileMenuOpen]);

  const cycleTheme = () => {
    const order = ['light', 'dark', 'system', 'high-contrast'] as const;
    const currentIndex = order.indexOf(theme);
    const nextIndex = (currentIndex + 1) % order.length;
    setTheme(order[nextIndex] ?? 'system');
  };

  // Quick toggle for high-contrast mode — one tap, restorable.
  const toggleHighContrast = () => {
    if (theme === 'high-contrast') {
      const previous = (localStorage.getItem('preHighContrastTheme') as 'light' | 'dark' | 'system' | null) || 'system';
      setTheme(previous);
    } else {
      localStorage.setItem('preHighContrastTheme', theme);
      setTheme('high-contrast');
    }
  };

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : theme === 'high-contrast' ? Contrast : Monitor;
  const themeLabel =
    theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : theme === 'high-contrast' ? 'High Contrast' : 'System';

  // Determine if user has any admin permission (to show/hide the
  // Administration section). The shared helper's list mirrors the
  // section items' gates — extend it there, never inline, so Side/Top
  // navigation cannot drift apart.
  const hasAnyAdminPermission = canOpenAdministrationSection(checkPermission, {
    checkInStationOn: isNfcCardsOn,
    integrationsOn: isModuleOn('integrations'),
    trainingOn: isModuleOn('training'),
    financeOn: isModuleOn('finance'),
    grantsOn: isModuleOn('grants'),
    linksOn: isModuleOn('links'),
  });

  const navItems: NavItem[] = [
    // ── Member-facing pages ──
    { label: 'Dashboard', path: '/dashboard', icon: Home },
    { label: 'Learning Center', path: '/learning', icon: BookOpen },
    // The administration and personal pages listed below live under these
    // two URLs, and each has its own entry; only that entry is current there.
    { label: 'Members', path: '/members', icon: Users, excludePrefixes: membersOwnedElsewhere(currentUser?.id) },
    { label: 'Events', path: '/events', icon: Calendar, excludePrefixes: EVENTS_OWNED_ELSEWHERE },
    { label: 'Documents', path: '/documents', icon: FileText },
    // Offered only to a member assigned to an applicant: the assignment, not a
    // permission, is what opens the page (modules/prospective-members).
    ...(hasAssignedApplicants
      ? [{ label: 'My Applicants', path: '/prospective-members/my-applicants', icon: UserCheck } as NavItem]
      : []),
    // Offered only to a member who supervises someone today: the Reports To
    // assignment, not a permission, opens the page (pages/MyCrewPage).
    ...(hasCrew ? [{ label: 'My Crew', path: '/members/my-crew', icon: Users } as NavItem] : []),
    // Offered when the department takes leave requests or one waits on this
    // member: who decides is the department's approver positions, not a
    // permission, so the backend answers (hooks/useLeaveRequestNav).
    ...(leaveRequestNav.show
      ? [
          {
            label: leaveRequestNavLabel(leaveRequestNav.waiting),
            path: '/members/leave-requests',
            icon: CalendarOff,
          } as NavItem,
        ]
      : []),
    // Offered when the department has switched the board on: a setting, not
    // a permission, so the backend answers (hooks/useHoursBoardNav).
    ...(hoursBoardOn ? [{ label: 'Hours Board', path: '/members/hours-board', icon: Trophy } as NavItem] : []),
    // The route requires `storefront.view` (modules/storefront/routes.tsx), so
    // the module toggle alone is not the gate: a member whose department was
    // seeded before the storefront module shipped holds no storefront grant
    // and got Access Denied from an entry the navigation was still
    // advertising. A nav gate has to be a subset of its route's gate.
    ...(isModuleOn('storefront')
      ? [{ label: 'Department Store', path: '/store', icon: Store, permission: 'storefront.view' } as NavItem]
      : []),
    ...(isModuleOn('training')
      ? [
          {
            label: 'Training',
            path: '#',
            icon: GraduationCap,
            // One list with TopNavigation and the section strip on every
            // Training page; see trainingNavigation.ts.
            subItems: trainingNavItems(offersSkillsTesting(practicalSkillsMethod), waivers.training),
          } as NavItem,
        ]
      : []),
    {
      label: 'My Admin Hours',
      path: '/admin-hours',
      icon: ClipboardCheck,
      excludePrefixes: ['/admin-hours/manage'],
    },
    ...(isModuleOn('scheduling')
      ? [
          {
            label: 'Shift Scheduling',
            path: '/scheduling',
            icon: Clock,
            excludePrefixes: SCHEDULING_OWNED_ELSEWHERE,
          } as NavItem,
        ]
      : []),
    {
      label: 'Operations',
      path: '#',
      icon: Package,
      // One list with TopNavigation and the section strip on every Operations
      // page; the reasoning behind each row's gate lives there.
      subItems: operationsNavItems(isModuleOn, isAdministrativeMember(undefined, currentUser?.membership_type)),
    },
    // When Facilities module is off, show a lightweight Locations page
    ...(isModuleOn('facilities') ? [] : [{ label: 'Locations', path: '/locations', icon: MapPin } as NavItem]),
    // The org chart is behind no module flag: it is the one governance screen
    // written for the general membership, so the group is unconditional rather
    // than following elections or minutes.
    {
      label: 'Governance',
      path: '/governance/org-chart',
      icon: Vote,
      // One list with TopNavigation and the section strip on every Governance
      // page; see governanceNavigation.ts.
      subItems: governanceNavItems(isModuleOn, waivers.meetings),
    },
    // Every member holds finance.request, so the group is how they reach their
    // own purchase requests, expense reports and check requests.
    ...(isModuleOn('finance')
      ? [
          {
            label: 'Finance',
            path: '#',
            icon: Wallet,
            anyPermission: [...FINANCE_NAV_PERMISSIONS],
            subItems: financeNavItems(checkPermission, { ownsBudgets, plansNextYear }).map((item) => ({
              ...item,
              icon: Wallet,
            })),
          } as NavItem,
        ]
      : []),
    // Published history is read by every signed-in member, so the entry has no
    // permission of its own; the module switch is the gate.
    ...(isModuleOn('history')
      ? [
          {
            label: 'History',
            path: '/history',
            icon: Landmark,
            subItems: [
              { label: 'Overview', path: '/history', icon: Landmark },
              { label: 'Member Records', path: '/history/people', icon: Landmark },
              { label: 'Honor Roll', path: '/history/honor-roll', icon: Landmark },
            ],
          } as NavItem,
        ]
      : []),
    ...(isModuleOn('notifications')
      ? [{ label: 'Notifications', path: '/notifications?tab=inbox', icon: Bell } as NavItem]
      : []),
    { label: 'Messages', path: '/messages', icon: Megaphone },
    { label: 'Suggestions', path: '/suggestions', icon: Lightbulb },
    // Every member's reference for physicals: the office, how to book, what to
    // bring. Ungated beyond the module, like the page itself.
    ...(isModuleOn('medical_screening')
      ? [{ label: 'Physicals', path: SCREENING_INFO_PATH, icon: Stethoscope } as NavItem]
      : []),

    // ── Personal settings (always visible) ──
    { label: 'My Account', path: '/account', icon: UserCog },
    ...(currentUser?.id
      ? [
          {
            label: 'My ID Card',
            path: `/members/${currentUser.id}/id-card`,
            icon: CreditCard,
          } as NavItem,
        ]
      : []),
    // One entry for the whole area, ungated because a member's own
    // evaluations need no grant. Conducting and setup are reached from the
    // strip at the top of the evaluation pages, gated there like their routes.
    ...(isModuleOn('reports')
      ? [
          {
            label: 'Evaluations',
            path: EVALUATIONS_HOME_PATH,
            icon: ClipboardCheck,
            activePrefix: EVALUATIONS_AREA_PREFIX,
          } as NavItem,
        ]
      : []),

    // ── Administration section (only shown to users with admin perms) ──
    ...(hasAnyAdminPermission
      ? [
          {
            label: 'Administration',
            path: '#',
            icon: Shield,
            isSectionLabel: true,
          } as NavItem,
          {
            label: 'Department Setup',
            path: '/setup',
            icon: Rocket,
            permission: 'settings.manage',
          } as NavItem,
          {
            label: 'Members',
            path: '#',
            icon: Users,
            // users.view holders (e.g. the quartermaster) get this group for
            // the ID scanner, and members.check_in holders for the Check-In
            // Station, and members.manage_id_cards holders for ID Cards; the
            // manage-only entries below stay gated, and the group still hides
            // when none of its rows is visible. Every row's own permission
            // belongs here, or its holder never sees the group: the Physicals
            // Coordinator holds medical_screening.view and nothing else on it.
            anyPermission: [
              'users.view',
              'members.manage',
              'members.check_in',
              'members.manage_id_cards',
              'members.confirm_clearance',
              'prospective_members.manage',
              'medical_screening.view',
              'medical_screening.approve_gap',
            ],
            subItems: [
              ...(isModuleOn('prospective_members')
                ? [
                    {
                      label: 'Prospective Members',
                      path: '/prospective-members',
                      icon: UserPlus,
                      permission: 'prospective_members.manage',
                    },
                    {
                      label: 'Pipeline Settings',
                      path: '/prospective-members/settings',
                      icon: Settings,
                      permission: 'prospective_members.manage',
                    },
                  ]
                : []),
              {
                label: 'Members Administration',
                path: '/members/admin',
                icon: UserCog,
                permission: 'members.manage',
              },
              {
                label: 'Scan Member ID',
                path: '/members/scan',
                icon: ScanLine,
                // Scanning resolves a card to a member profile, which the
                // backend serves to users.view or members.manage holders.
                anyPermission: ['users.view', 'members.manage'],
              },
              // Only where the department actually issues cards. The route
              // and the endpoints behind it refuse independently; this keeps a
              // dead entry out of the menu for everyone else.
              ...(isNfcCardsOn
                ? [
                    {
                      label: 'Check-In Station',
                      path: '/members/check-in-station',
                      icon: Nfc,
                      permission: 'members.check_in',
                    },
                    {
                      label: 'ID Cards',
                      path: '/members/admin/id-cards',
                      icon: CreditCard,
                      permission: 'members.manage_id_cards',
                    },
                  ]
                : []),
              {
                label: 'Waivers',
                path: '/members/admin/waivers',
                icon: ShieldCheck,
                permission: 'members.manage',
              },
              {
                label: 'Clearance to Staff',
                path: '/members/admin/clearance',
                icon: BadgeCheck,
                permission: 'members.confirm_clearance',
              },
              {
                label: 'Reporting Lines',
                path: '/members/admin/reporting-lines',
                icon: Network,
                permission: 'members.manage',
              },
              {
                label: 'Tier Confirmations',
                path: '/members/admin/advancements',
                icon: Award,
                permission: 'members.manage',
              },
              ...(isModuleOn('medical_screening')
                ? [
                    {
                      label: 'Medical Screening',
                      path: '/medical-screening',
                      icon: Stethoscope,
                      permission: 'medical_screening.view',
                      excludePrefixes: [SCREENING_INFO_PATH, FIRST_ANNUALS_PATH],
                    },
                    {
                      label: 'First Annual Approvals',
                      path: '/medical-screening/first-annuals',
                      icon: CalendarClock,
                      permission: 'medical_screening.approve_gap',
                    },
                  ]
                : []),
            ],
          } as NavItem,
          {
            label: 'Events Administration',
            path: '/events/admin',
            icon: Calendar,
            permission: 'events.manage',
          } as NavItem,
          ...(isModuleOn('training')
            ? [
                {
                  label: 'Training Administration',
                  path: '/training/admin',
                  icon: GraduationCap,
                  permission: 'training.manage',
                } as NavItem,
                // The hub holds these settings, so the row is only for
                // someone who may change them and cannot open the hub.
                ...(checkPermission('training.manage')
                  ? []
                  : [
                      {
                        label: 'Training Visibility',
                        path: MEMBER_VISIBILITY_PAGE_PATH,
                        icon: Eye,
                        permission: 'training.configure',
                      } as NavItem,
                    ]),
              ]
            : []),
          ...(isModuleOn('scheduling')
            ? [
                {
                  label: 'Scheduling Administration',
                  path: '/scheduling/admin',
                  icon: CalendarClock,
                  // Mirrors the hub's own route. Both were briefly wider, to
                  // admit the training grants the position roster accepted;
                  // narrowing the roster narrowed these with it, which is the
                  // order that keeps a row from ever leading somewhere its
                  // holder is refused.
                  permission: 'scheduling.manage',
                } as NavItem,
              ]
            : []),
          ...(isModuleOn('inventory')
            ? [
                {
                  label: 'Quartermaster',
                  path: QUARTERMASTER_PATH,
                  icon: Shirt,
                  permission: 'inventory.manage',
                  activePrefixes: QUARTERMASTER_PATHS,
                } as NavItem,
                {
                  label: 'Inventory Administration',
                  // The hub holds the only link to the checklist console, and
                  // the checklist grant appears nowhere else in this file --
                  // the seeded officer holding it and nothing else could reach
                  // their own console by typed URL and no other way.
                  //
                  // The store grant is deliberately absent even though the
                  // route accepts it: a store manager already has the Store
                  // Admin row below, which lands on the console rather than on
                  // a page of cards they cannot open. Narrower than the route
                  // is allowed and is the safe direction; wider is the bug.
                  path: '/inventory/admin',
                  icon: Package,
                  anyPermission: ['inventory.manage', 'inventory.check_manage'],
                  activePrefixes: INVENTORY_ADMIN_PREFIXES,
                  excludePrefixes: INVENTORY_ADMIN_OWNED_ELSEWHERE,
                } as NavItem,
              ]
            : []),
          ...(isModuleOn('storefront')
            ? [
                {
                  label: 'Department Store',
                  path: '/inventory/admin/store',
                  icon: Store,
                  permission: 'storefront.manage',
                } as NavItem,
              ]
            : []),
          ...(isModuleOn('finance') ? [{ ...financeAdminNavEntry(checkPermission), icon: Wallet } as NavItem] : []),
          // Every grants route requires `fundraising.view` as well as the module,
          // so the group carries the same gate.
          ...(isModuleOn('grants')
            ? [
                {
                  label: 'Grants & Fundraising',
                  path: '#',
                  icon: HandCoins,
                  permission: 'fundraising.view',
                  subItems: GRANTS_NAV_ITEMS.map(({ label, path }) => ({
                    label,
                    path,
                    icon: HandCoins,
                    permission: 'fundraising.view',
                  })),
                } as NavItem,
              ]
            : []),
          {
            label: 'Admin Hours',
            path: '/admin-hours/manage',
            icon: ClipboardCheck,
            permission: 'admin_hours.manage',
          } as NavItem,
          {
            label: 'Forms & Comms',
            path: '#',
            icon: FormInput,
            subItems: [
              {
                label: 'Email Templates',
                path: '/communications/email-templates',
                icon: Mail,
                anyPermission: ['settings.manage', 'organization.update_settings'],
              },
              {
                label: 'Member Emails & Texts',
                path: '/communications/member-emails',
                icon: ListChecks,
                anyPermission: ['settings.manage', 'organization.update_settings', 'notifications.manage'],
              },
              {
                // Not "Messages": the member inbox above already carries that
                // name, and two rows reading the same lead to different pages.
                label: 'Department Messages',
                path: '/communications/messages',
                icon: Megaphone,
                permission: 'notifications.manage',
              },
              {
                label: 'Suggestion Boxes',
                path: '/communications/suggestion-boxes',
                icon: Lightbulb,
                permission: 'suggestions.manage',
              },
              {
                label: 'Photo Use Consent',
                path: '/communications/photo-use-consent',
                icon: Camera,
                anyPermission: ['users.view_consents', 'notifications.manage', 'members.manage', 'users.edit'],
              },
              ...(isModuleOn('forms')
                ? [{ label: 'Forms', path: '/forms', icon: FormInput, permission: 'forms.manage' }]
                : []),
              // The public redirect needs no sign-in; this is the screen that
              // manages the links.
              ...(isModuleOn('links')
                ? [{ label: 'Short Links', path: '/links', icon: Link2, anyPermission: [...LINKS_ENTRY_PERMISSIONS] }]
                : []),
            ],
          } as NavItem,
          ...(isModuleOn('reports')
            ? [
                {
                  label: 'Reports',
                  path: '/reports',
                  icon: BarChart3,
                  permission: 'reports.view',
                  excludePrefixes: [EVALUATIONS_AREA_PREFIX],
                } as NavItem,
              ]
            : []),
          {
            label: 'Organization Settings',
            path: '/settings',
            icon: Settings,
            // No group-level gate: each row carries its own. Audit Log,
            // Security Alerts, QR Code Analytics and Role Management open to
            // grants other than settings.manage, and a gate here hid them from
            // exactly those officers while the top layout listed them. The
            // group still hides when none of its rows is visible.
            subItems: [
              { label: 'Organization', path: '/settings', icon: Building2, permission: 'settings.manage' },
              {
                label: 'Role Management',
                path: '/settings/roles',
                icon: Shield,
                permission: 'positions.manage_permissions',
              },
              ...(isModuleOn('integrations')
                ? [
                    {
                      label: 'Integrations',
                      path: '/integrations',
                      icon: Plug,
                      anyPermission: [...INTEGRATIONS_ENTRY_PERMISSIONS],
                    },
                  ]
                : []),
              // Behind no module: every deployment publishes /privacy and /terms.
              {
                label: 'Legal Documents',
                path: '/governance/legal',
                icon: Scale,
                anyPermission: [...LEGAL_DOCUMENTS_PERMISSIONS],
              },
              ...(isModuleOn('public_info')
                ? [
                    {
                      label: 'Public Portal',
                      path: '/admin/public-portal',
                      icon: Globe,
                      permission: 'settings.manage',
                    },
                    {
                      label: 'Public Website',
                      path: '/admin/public-website',
                      icon: Globe,
                      permission: 'settings.manage',
                    },
                  ]
                : []),
              {
                label: 'Platform Analytics',
                path: '/admin/platform-analytics',
                icon: Activity,
                permission: 'settings.manage',
              },
              {
                label: 'QR Code Analytics',
                path: '/admin/analytics',
                icon: BarChart3,
                permission: 'analytics.view',
              },
              {
                label: 'Audit Log',
                path: '/admin/audit-log',
                icon: ShieldCheck,
                permission: 'audit.view',
              },
              {
                label: 'Security Alerts',
                path: '/admin/security-alerts',
                icon: ShieldAlert,
                permission: 'audit.view',
              },
              {
                label: 'Error Monitor',
                path: '/admin/errors',
                icon: AlertTriangle,
                permission: 'audit.view',
              },
              {
                label: 'Shared Stations',
                path: '/admin/stations',
                icon: MonitorSmartphone,
                permission: 'system.manage_stations',
              },
              ...(isModuleOn('testing')
                ? [
                    {
                      label: 'Testing Home',
                      path: '/testing',
                      icon: ClipboardCheck,
                    },
                  ]
                : []),
            ],
          } as NavItem,
        ]
      : []),
    // Testing Home needs no permission: testers sign in as a firefighter, a
    // lieutenant and a chief in turn. Whoever has no Administration section to
    // hold it gets the link by itself.
    ...(!hasAnyAdminPermission && isModuleOn('testing')
      ? [{ label: 'Testing Home', path: '/testing', icon: ClipboardCheck }]
      : []),
  ];

  const isActive = (path: string) => {
    if (path === '#') return false;
    const pathOnly = path.split('?')[0] ?? path;
    return location.pathname === pathOnly || location.pathname.startsWith(pathOnly + '/');
  };

  const isExcluded = (entry: { excludePrefixes?: string[] | undefined }) =>
    (entry.excludePrefixes ?? []).some((prefix) => isActive(prefix));

  const isSubItemActive = (subItem: SubNavItem, siblings: { path: string }[]) => {
    const { path } = subItem;
    if (path === '#' || isExcluded(subItem)) return false;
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

  const matchedPaths = (item: ActiveMatch) => item.activePrefixes ?? [item.activePrefix ?? item.path];
  const isItemActive = (item: ActiveMatch) =>
    isEntryCurrent(
      location.pathname,
      matchedPaths(item).map((path) => path.split('?')[0] ?? path),
      item.excludePrefixes
    );

  /** How specific the match is: the longest of the entry's paths that covers this page. */
  const matchLength = (item: ActiveMatch) =>
    Math.max(...matchedPaths(item).map((path) => (isActive(path) ? path.length : 0)));

  const isParentActive = (item: NavItem) => {
    if (item.subItems) {
      return item.subItems.some((sub) => isActive(sub.path) && !isExcluded(sub));
    }
    return isItemActive(item);
  };

  // Open the group that holds this page. The label is a dependency because some
  // rows, such as a budget owner's, only appear once a request has answered.
  const activeParentLabel = navItems.find((item) =>
    item.subItems?.some((sub) => location.pathname === sub.path || location.pathname.startsWith(sub.path + '/'))
  )?.label;
  useEffect(() => {
    if (!activeParentLabel) return;
    setExpandedMenus((prev) => (prev.includes(activeParentLabel) ? prev : [...prev, activeParentLabel]));
  }, [location.pathname, activeParentLabel]);

  const toggleMenu = (label: string) => {
    setExpandedMenus((prev) => (prev.includes(label) ? prev.filter((m) => m !== label) : [...prev, label]));
  };

  const setCollapsedFromToggle = (next: boolean) => {
    toggleFocusPending.current = true;
    setCollapsed(next);
  };

  useEffect(() => {
    onCollapsedChange?.(collapsed);
  }, [collapsed, onCollapsedChange]);

  useEffect(() => {
    if (!toggleFocusPending.current) return;
    toggleFocusPending.current = false;
    (collapsed ? expandButtonRef : collapseButtonRef).current?.focus();
  }, [collapsed]);

  const handleGroupPress = (label: string) => {
    // In the icon-only rail a group has nowhere to unfold, so opening the rail
    // and the group together keeps its pages one press away.
    if (collapsed) {
      setCollapsed(false);
      setExpandedMenus((prev) => (prev.includes(label) ? prev : [...prev, label]));
    } else {
      toggleMenu(label);
    }
  };

  // The router does the navigating; this only tidies the drawer behind it.
  const handleDestinationClick = (path: string, e: React.MouseEvent) => {
    // Ctrl, Cmd, Shift or Alt leaves this page where it is, so the drawer stays.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    // RouteAnnouncer moves focus to the new page only when the path changes,
    // so for the page already open the drawer must still hand focus back.
    choseDestination.current = mobileMenuOpen && (path.split(/[?#]/)[0] ?? path) !== location.pathname;
    setMobileMenuOpen(false);
  };

  const activeDestination = navItems
    .flatMap((item) => (item.subItems?.length ? item.subItems : [item]))
    .filter(isItemActive)
    .sort((a, b) => matchLength(b) - matchLength(a))[0];

  return (
    <>
      {/* Mobile Header */}
      <header
        className="bg-theme-nav-bg border-theme-surface-border safe-top fixed top-0 right-0 left-0 z-50 border-b md:hidden"
        role="banner"
      >
        <div className="flex h-(--mobile-header-height) items-center px-4">
          <Link
            to="/dashboard"
            className="focus:ring-theme-focus-ring flex min-h-[44px] min-w-0 flex-1 items-center rounded-lg focus:ring-2 focus:outline-hidden"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg">
              <img
                src={logoPreview || '/logo-128.png'}
                alt={`${departmentName} logo`}
                className="max-h-full max-w-full object-contain"
              />
            </div>
            <div className="ml-3 min-w-0 flex-1">
              <span className="text-theme-text-primary block truncate text-base leading-tight font-semibold sm:text-lg">
                {departmentName}
              </span>
            </div>
          </Link>
        </div>
      </header>

      {/* Mobile Menu Overlay */}
      {mobileMenuOpen && (
        <div
          className="mobile-header-inset fixed right-0 bottom-0 left-0 z-40 bg-black/50 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Side Navigation.

          `<nav>`, not `<aside role="navigation">`: an `aside` already carries
          the `complementary` role, and overriding it with a different landmark
          role is the kind of contradiction axe flags as `aria-allowed-role`.
          It fired on every route in the application, this being the one element
          it came from. The element that means "navigation" is `nav`. */}
      <nav
        ref={sideNavRef}
        id="side-navigation"
        aria-label="Main navigation"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={`mobile-navigation-drawer safe-top bg-theme-nav-bg border-theme-surface-border fixed left-0 z-40 overscroll-contain border-r transition-[width,translate,visibility] duration-300 md:top-0 md:h-full ${
          collapsed ? 'w-20' : 'w-64'
        } ${
          // Closed on a phone, the drawer is also invisible, not only moved
          // off-screen: translated away, its links stayed in the tab order and
          // were read out by screen readers.
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full max-md:invisible'
        } md:translate-x-0`}
      >
        <div className="flex h-full flex-col" data-nav-column>
          {/* Logo Section */}
          <div className="border-theme-surface-border hidden border-b p-4 md:block">
            {collapsed ? (
              <>
                <div className="flex items-center justify-center">
                  <Link
                    to="/dashboard"
                    className="focus:ring-theme-focus-ring flex min-h-[44px] items-center overflow-hidden rounded-lg focus:ring-2 focus:outline-hidden"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                      <img
                        src={logoPreview || '/logo-128.png'}
                        alt={`${departmentName} logo`}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                  </Link>
                </div>
                <button
                  ref={expandButtonRef}
                  type="button"
                  aria-expanded={false}
                  onClick={() => setCollapsedFromToggle(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary focus:ring-theme-focus-ring mt-2 hidden w-full rounded-sm p-2 transition-colors focus:ring-2 focus:outline-hidden md:block"
                  aria-label="Expand navigation"
                >
                  <ChevronRight className="mx-auto h-5 w-5" aria-hidden="true" />
                </button>
              </>
            ) : (
              <div className="flex items-center justify-between">
                <Link
                  to="/dashboard"
                  className="focus:ring-theme-focus-ring flex min-h-[44px] items-center overflow-hidden rounded-lg focus:ring-2 focus:outline-hidden"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                    <img
                      src={logoPreview || '/logo-128.png'}
                      alt={`${departmentName} logo`}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div className="ml-3 min-w-0">
                    <span className="text-theme-text-primary block text-sm leading-tight font-semibold wrap-break-word">
                      {departmentName}
                    </span>
                    <p className="text-theme-text-muted text-xs">Dashboard</p>
                  </div>
                </Link>
                <button
                  ref={collapseButtonRef}
                  type="button"
                  aria-expanded={true}
                  onClick={() => setCollapsedFromToggle(true)}
                  className="text-theme-text-secondary hover:text-theme-text-primary focus:ring-theme-focus-ring flex hidden min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-sm p-2 transition-colors focus:ring-2 focus:outline-hidden md:block"
                  aria-label="Collapse navigation"
                >
                  <ChevronRight className="h-5 w-5 rotate-180" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* Navigation Items.

              Wrapped so the scroll cues can sit over the list's edges without
              scrolling with it. Phones draw no scrollbar until a scroll is
              already under way, so a list cut off on an item boundary looked
              complete and members never found the items below the fold. */}
          <div className="relative flex min-h-0 flex-1 flex-col" data-nav-region>
            <nav
              ref={navListRef}
              data-nav-list
              className="-webkit-overflow-scrolling-touch flex-1 space-y-1 overflow-y-auto overscroll-contain p-4"
              aria-label="Side navigation"
            >
              {mobileMenuOpen && activeDestination && (
                <div className="bg-theme-surface-hover text-theme-text-primary mb-3 rounded-lg px-4 py-3 md:hidden">
                  <span className="text-theme-text-muted block text-[10px] font-bold tracking-widest uppercase">
                    Current
                  </span>
                  <span className="text-sm font-semibold">{activeDestination.label}</span>
                </div>
              )}
              <ul role="list" className="space-y-1">
                {navItems.map((item, idx) => {
                  // Render section label dividers
                  if (item.isSectionLabel) {
                    return (
                      <li key={`section-${item.label}`} aria-hidden="true">
                        {!collapsed ? (
                          <div className="px-4 pt-3 pb-2 md:pt-5">
                            <div className="border-theme-surface-border border-t" />
                            <span className="text-theme-text-muted mt-3 block text-[10px] font-bold tracking-widest uppercase">
                              {item.label}
                            </span>
                          </div>
                        ) : (
                          <div className="px-3 pt-3 pb-1">
                            <div className="border-theme-surface-border border-t" />
                          </div>
                        )}
                      </li>
                    );
                  }

                  // Filter sub-items by permission
                  const visibleSubItems = item.subItems?.filter(
                    (sub) =>
                      (!sub.permission || checkPermission(sub.permission)) &&
                      (!sub.anyPermission || sub.anyPermission.some((p) => checkPermission(p)))
                  );

                  // Skip top-level permission-gated items
                  if (item.permission && !checkPermission(item.permission)) return null;
                  if (item.anyPermission && !item.anyPermission.some((p) => checkPermission(p))) return null;

                  // Skip parent groups where all sub-items are hidden
                  if (item.subItems && visibleSubItems && visibleSubItems.length === 0) return null;

                  const Icon = item.icon;
                  const hasSubItems = !!visibleSubItems && visibleSubItems.length > 0;
                  const isExpanded = expandedMenus.includes(item.label);
                  const parentActive = isParentActive(item);

                  // Use unique key that accounts for duplicate labels across sections
                  const itemKey = `${item.label}-${item.path}-${idx}`;

                  const rowProps = {
                    className: `focus:ring-theme-focus-ring flex w-full items-center rounded-lg transition duration-150 focus:ring-2 focus:outline-hidden ${
                      collapsed ? 'justify-center p-3' : 'px-4 py-3'
                    } ${
                      parentActive && !hasSubItems
                        ? 'bg-red-800 text-white shadow-sm'
                        : parentActive && hasSubItems
                          ? 'bg-theme-surface-secondary text-theme-text-primary'
                          : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary active:scale-[0.98]'
                    }`,
                    title: collapsed ? item.label : undefined,
                    'aria-label': collapsed
                      ? item.label === 'Notifications' && notifUnreadCount > 0
                        ? `Notifications (${notifUnreadCount} unread)`
                        : item.label
                      : undefined,
                  };
                  const rowContent = (
                    <>
                      <span className="relative">
                        <Icon className={`h-5 w-5 shrink-0 ${collapsed ? '' : 'mr-3'}`} aria-hidden="true" />
                        {collapsed && item.label === 'Notifications' && notifUnreadCount > 0 && (
                          <span className="border-theme-nav-bg absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border-2 bg-red-500" />
                        )}
                      </span>
                      {!collapsed && (
                        <>
                          <span className="flex-1 text-left text-sm font-medium">{item.label}</span>
                          {item.label === 'Notifications' && notifUnreadCount > 0 && !parentActive && (
                            <span className="mr-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-800 px-1 text-[10px] font-bold text-white">
                              {notifUnreadCount > 99 ? '99+' : notifUnreadCount}
                            </span>
                          )}
                          {hasSubItems && (
                            <ChevronDown
                              className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                              aria-hidden="true"
                            />
                          )}
                        </>
                      )}
                    </>
                  );

                  return (
                    <li key={itemKey}>
                      {hasSubItems ? (
                        <button
                          {...rowProps}
                          type="button"
                          onClick={() => handleGroupPress(item.label)}
                          onMouseEnter={() => visibleSubItems.forEach((sub) => prefetchRoute(sub.path))}
                          aria-expanded={isExpanded && !collapsed}
                          aria-controls={submenuId(item.label)}
                        >
                          {rowContent}
                        </button>
                      ) : (
                        <Link
                          {...rowProps}
                          to={item.path}
                          onClick={(e) => handleDestinationClick(item.path, e)}
                          onMouseEnter={() => prefetchRoute(item.path)}
                          onFocus={() => prefetchRoute(item.path)}
                          aria-current={parentActive ? 'page' : undefined}
                        >
                          {rowContent}
                        </Link>
                      )}

                      {/* Sub Items */}
                      {hasSubItems && isExpanded && !collapsed && (
                        <ul id={submenuId(item.label)} className="mt-1 ml-4 space-y-1" role="list">
                          {visibleSubItems.map((subItem) => {
                            const SubIcon = subItem.icon;
                            const subActive = isSubItemActive(subItem, item.subItems || []);
                            return (
                              <li key={subItem.path}>
                                <Link
                                  to={subItem.path}
                                  onClick={(e) => handleDestinationClick(subItem.path, e)}
                                  onMouseEnter={() => prefetchRoute(subItem.path)}
                                  onFocus={() => prefetchRoute(subItem.path)}
                                  aria-current={subActive ? 'page' : undefined}
                                  className={`focus:ring-theme-focus-ring touch:min-h-[44px] flex w-full items-center rounded-lg px-4 py-2 transition duration-150 focus:ring-2 focus:outline-hidden ${
                                    subActive
                                      ? 'bg-red-800 text-white shadow-sm'
                                      : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary active:scale-[0.98]'
                                  }`}
                                >
                                  <SubIcon className="mr-3 h-4 w-4 shrink-0" aria-hidden="true" />
                                  <span className="text-left text-sm">{subItem.label}</span>
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </nav>
            <div
              aria-hidden="true"
              className={`from-theme-nav-bg pointer-events-none absolute inset-x-0 top-0 h-8 bg-linear-to-b to-transparent transition-opacity duration-200 ${
                canScrollUp ? 'opacity-100' : 'opacity-0'
              }`}
            />
            {/* Phones only. Mobile browsers draw overlay scrollbars that stay
                hidden until a scroll starts, so without this a long drawer gives
                no sign that anything sits below the fold. A desktop sidebar
                already shows a permanent scrollbar, and the pill floating over
                the last rows there only covers them. `md` is the same breakpoint
                at which this panel stops being the mobile drawer. */}
            <div
              data-testid="side-nav-scroll-hint"
              className={`from-theme-nav-bg via-theme-nav-bg/80 pointer-events-none absolute inset-x-0 bottom-0 flex h-16 items-end justify-center bg-linear-to-t to-transparent pb-1 transition-opacity duration-200 md:hidden ${
                canScrollDown ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {/* Out of the tab order and the accessibility tree: keyboard and
                  screen-reader users already move through every item in the
                  list, so this only duplicates what they reach anyway. */}
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                disabled={!canScrollDown}
                onClick={() => {
                  const el = navListRef.current;
                  if (!el) return;
                  el.scrollBy({
                    top: el.clientHeight * 0.75,
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                  });
                }}
                className={`bg-theme-surface-secondary text-theme-text-primary border-theme-surface-border flex min-h-[44px] items-center gap-1 rounded-full border px-4 text-xs font-medium shadow-md ${
                  canScrollDown ? 'pointer-events-auto' : ''
                }`}
              >
                {!collapsed && <span>More</span>}
                <ChevronDown className="h-4 w-4 motion-safe:animate-bounce" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Theme Toggle & Logout */}
          <div className="border-theme-surface-border space-y-1 border-t p-4">
            {!isOnline && (
              <div
                className={`flex items-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 ${
                  collapsed ? 'justify-center p-2' : 'px-3 py-2'
                }`}
                role="status"
                aria-live="polite"
                title={
                  pendingSyncCount > 0
                    ? `Offline · ${pendingSyncCount} pending. Will sync when reconnected.`
                    : OFFLINE_EXPLANATION
                }
              >
                <WifiOff className={`h-4 w-4 shrink-0 ${collapsed ? '' : 'mr-2'}`} aria-hidden="true" />
                {!collapsed && (
                  <span className="text-xs font-medium">
                    {pendingSyncCount > 0 ? `Offline · ${pendingSyncCount} pending` : OFFLINE_LABEL}
                  </span>
                )}
              </div>
            )}
            {isOnline && pendingSyncCount > 0 && (
              <button
                onClick={() => {
                  void triggerAllOfflineDrains();
                }}
                className={`focus:ring-theme-focus-ring touch:min-h-[44px] flex w-full items-center rounded-lg bg-blue-500/15 text-blue-700 transition-colors hover:bg-blue-500/25 focus:ring-2 focus:outline-hidden dark:text-blue-300 ${
                  collapsed ? 'justify-center p-2' : 'px-3 py-2'
                }`}
                title={collapsed ? `${pendingSyncCount} pending sync — click to retry` : undefined}
                aria-label={`${pendingSyncCount} pending sync. Click to retry now.`}
              >
                {pendingSyncStatus === 'syncing' ? (
                  <Loader2 className={`h-4 w-4 shrink-0 animate-spin ${collapsed ? '' : 'mr-2'}`} aria-hidden="true" />
                ) : (
                  <RefreshCw className={`h-4 w-4 shrink-0 ${collapsed ? '' : 'mr-2'}`} aria-hidden="true" />
                )}
                {!collapsed && <span className="text-xs font-medium">{pendingSyncCount} pending sync — retry</span>}
              </button>
            )}
            <button
              onClick={cycleTheme}
              className={`text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary focus:ring-theme-focus-ring flex w-full items-center rounded-lg transition focus:ring-2 focus:outline-hidden ${
                collapsed ? 'justify-center p-3' : 'px-4 py-3'
              }`}
              title={collapsed ? `Theme: ${themeLabel}` : undefined}
              aria-label={`Current theme: ${themeLabel}. Click to cycle theme.`}
            >
              <ThemeIcon className={`h-5 w-5 shrink-0 ${collapsed ? '' : 'mr-3'}`} aria-hidden="true" />
              {!collapsed && <span className="text-sm font-medium">Theme: {themeLabel}</span>}
            </button>
            <button
              onClick={toggleHighContrast}
              aria-pressed={theme === 'high-contrast'}
              className={`focus:ring-theme-focus-ring flex w-full items-center rounded-lg transition focus:ring-2 focus:outline-hidden ${
                theme === 'high-contrast'
                  ? 'bg-amber-500/10 text-amber-800 dark:text-amber-400'
                  : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
              } ${collapsed ? 'justify-center p-3' : 'px-4 py-3'}`}
              title={
                collapsed
                  ? theme === 'high-contrast'
                    ? 'High contrast on — click to restore'
                    : 'Turn on high contrast'
                  : undefined
              }
              aria-label={
                theme === 'high-contrast'
                  ? 'High contrast on — click to restore previous theme'
                  : 'Turn on high contrast'
              }
            >
              <Contrast className={`h-5 w-5 shrink-0 ${collapsed ? '' : 'mr-3'}`} aria-hidden="true" />
              {!collapsed && (
                <span className="text-sm font-medium">
                  {theme === 'high-contrast' ? 'High contrast on' : 'High contrast'}
                </span>
              )}
            </button>
            <button
              onClick={onLogout}
              className={`text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary focus:ring-theme-focus-ring flex w-full items-center rounded-lg transition focus:ring-2 focus:outline-hidden ${
                collapsed ? 'justify-center p-3' : 'px-4 py-3'
              }`}
              title={collapsed ? 'Logout' : undefined}
              aria-label={collapsed ? 'Logout' : undefined}
            >
              <LogOut className={`h-5 w-5 shrink-0 ${collapsed ? '' : 'mr-3'}`} aria-hidden="true" />
              {!collapsed && <span className="text-sm font-medium">Logout</span>}
            </button>
          </div>
        </div>
      </nav>
    </>
  );
};
