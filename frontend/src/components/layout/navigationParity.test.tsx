/**
 * The side and top navigation reach the same destinations.
 *
 * The two layouts are separate components that each build their own menus, so
 * an entry added to one is easily missed in the other. W55-1 found the inbox,
 * the suggestion box and the whole Forms & Comms admin group present only in
 * the side layout; a later pass found Medical Screening and My ID Card the same
 * way. A department using the top layout simply could not reach them.
 *
 * Both are rendered with every permission granted and every module on, every
 * group opened, and their destinations compared: the side bar's by the path
 * each row navigates to, the top bar's by each link's href.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, act, fireEvent, within } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';

const navigated: string[] = [];
/** null grants everything; a set grants only what it holds. */
let granted: Set<string> | null = null;

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => (path: string) => {
    navigated.push(path);
  },
}));
vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: unknown) => unknown) => {
    const state = {
      checkPermission: (permission: string) => granted === null || granted.has(permission),
      user: { id: 'member-1', organization_id: 'org-1', membership_type: 'active' },
    };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));
vi.mock('../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ enabledModules: null, isModuleOn: () => true, isLoading: false }),
}));
vi.mock('../../hooks/useNotificationCount', () => ({
  useNotificationCountStore: (selector: (s: { unreadCount: number }) => unknown) => selector({ unreadCount: 0 }),
}));
vi.mock('../../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }));
vi.mock('../../stores/pendingSyncStore', () => ({
  usePendingSyncStore: (selector: (s: { count: number; status: string }) => unknown) =>
    selector({ count: 0, status: 'idle' }),
}));
vi.mock('../../hooks/useOfflineSyncEngine', () => ({ triggerOfflineDrain: vi.fn() }));
vi.mock('../../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({ connected: new Set<string>(), loading: false, isConnected: () => false }),
}));
vi.mock('../../stores/practicalSkillsStore', () => ({
  usePracticalSkillsMethod: () => null,
  offersSkillsTesting: () => true,
}));
vi.mock('../../modules/finance/hooks/useOwnsBudgets', () => ({
  useOwnsBudgets: () => true,
  usePlansNextYear: () => true,
}));

import { SideNavigation } from './SideNavigation';
import { TopNavigation } from './TopNavigation';
import { OPEN_MOBILE_NAV_EVENT } from './BottomNavigation';

/** Open every collapsed group, including groups nested in groups. */
const openEveryGroup = () => {
  for (let pass = 0; pass < 6; pass++) {
    const closed = screen.queryAllByRole('button', { expanded: false });
    if (closed.length === 0) return;
    for (const button of closed) fireEvent.click(button);
  }
};

const sideDestinations = (): Set<string> => {
  navigated.length = 0;
  const { unmount } = renderWithRouter(
    <SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
  );
  openEveryGroup();
  // Group headers carry aria-expanded and navigate nowhere; every other row
  // in a navigation landmark is a destination.
  for (const landmark of screen.getAllByRole('navigation')) {
    for (const row of within(landmark).queryAllByRole('button')) {
      if (!row.hasAttribute('aria-expanded')) fireEvent.click(row);
    }
  }
  const found = new Set(navigated.filter((path) => path.startsWith('/')));
  unmount();
  return found;
};

const topDestinations = (): Set<string> => {
  const { unmount } = renderWithRouter(
    <TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
  );
  act(() => {
    window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
  });
  openEveryGroup();
  const found = new Set(
    screen
      .queryAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.startsWith('/'))
  );
  unmount();
  return found;
};

/** The rows marked current in one layout's full menu, every group open. */
const currentRows = (layout: 'side' | 'top', path: string): string[] => {
  window.history.pushState({}, '', path);
  const { unmount } = renderWithRouter(
    layout === 'side' ? (
      <SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
    ) : (
      <TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
    )
  );
  if (layout === 'top') {
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });
  }
  openEveryGroup();
  const menus =
    layout === 'top'
      ? [screen.getByRole('navigation', { name: 'Mobile navigation' })]
      : screen.getAllByRole('navigation');
  const rows = menus.flatMap((menu) =>
    [...within(menu).queryAllByRole('button'), ...within(menu).queryAllByRole('link')]
      .filter((row) => row.getAttribute('aria-current') === 'page')
      .map((row) => row.textContent ?? '')
  );
  unmount();
  window.history.pushState({}, '', '/');
  return [...new Set(rows)];
};

describe('one current entry per page', () => {
  beforeEach(() => {
    granted = null;
  });

  // Each of these sits under another entry's address, and both were marked:
  // two highlighted rows, and two "current page"s to a screen reader.
  it.each([
    ['/members/member-1/id-card', 'My ID Card'],
    ['/scheduling/admin', 'Scheduling Administration'],
    ['/scheduling/admin/settings/general', 'Scheduling Administration'],
    ['/inventory/admin', 'Inventory Administration'],
    ['/inventory/admin/store', 'Department Store'],
    ['/inventory/admin/quartermaster', 'Quartermaster'],
    ['/inventory/admin/members', 'Quartermaster'],
    ['/inventory/checkouts', 'Quartermaster'],
    ['/inventory/admin/items', 'Inventory Administration'],
    ['/inventory', 'Inventory Administration'],
    ['/inventory/storage-areas', 'Inventory Administration'],
    ['/inventory/my-equipment', 'My Issued Gear'],
    ['/finance', 'Finance Administration'],
    ['/finance/budgets', 'Finance Administration'],
    ['/finance/budget-requests/review', 'Finance Administration'],
    ['/finance/approvals', 'Finance Administration'],
    ['/finance/my-dues', 'My Dues'],
    ['/finance/budget-requests', "Next year's budget"],
    ['/governance/legal', 'Legal Documents'],
    ['/links', 'Short Links'],
    ['/scheduling', 'Shift Scheduling'],
    // Both full menus again, so the same room as the parity walk below.
  ])('%s marks only %s', { timeout: 20_000 }, (path, label) => {
    expect({ side: currentRows('side', path), top: currentRows('top', path) }).toEqual({ side: [label], top: [label] });
  });
});

describe('side and top navigation parity', () => {
  beforeEach(() => {
    navigated.length = 0;
    granted = null;
  });

  // Clicking every row of both full menus is CPU-bound: about 2.6s on an idle
  // machine, so the 5s default failed whenever the host was busy (a pre-commit
  // run beside a video render). Nothing here waits on timing; it just needs room.
  it('offers every destination in both layouts', { timeout: 20_000 }, () => {
    const side = sideDestinations();
    const top = topDestinations();

    // A walk that found nothing would compare two empty sets and pass.
    expect(side.size).toBeGreaterThan(50);
    expect({
      onlyInSide: [...side].filter((path) => !top.has(path)).sort(),
      onlyInTop: [...top].filter((path) => !side.has(path)).sort(),
    }).toEqual({ onlyInSide: [], onlyInTop: [] });
  });

  // Granting everything cannot see a group-level gate stricter than its rows:
  // the side layout once hid its whole Organization Settings group behind
  // settings.manage, so an officer holding only audit.view, analytics.view or
  // positions.manage_permissions found their page in the top layout and not in
  // the side one.
  it.each([
    ['audit.view', ['/admin/audit-log', '/admin/security-alerts']],
    ['analytics.view', ['/admin/analytics']],
    ['positions.manage_permissions', ['/settings/roles']],
    // The Members group had the same fault: the built-in Physicals Coordinator
    // holds no member permission, so the one page the position exists for was
    // missing from their side menu.
    ['medical_screening.view', ['/medical-screening']],
    ['medical_screening.approve_gap', ['/medical-screening/first-annuals']],
    ['prospective_members.manage', ['/prospective-members', '/prospective-members/settings']],
    // Each opens the section by itself (owner decision, 2026-12-30: officer
    // pages are listed under Administration).
    ['finance.view', ['/finance']],
    ['finance.budget_review', ['/finance/budget-requests/review']],
    ['finance.approve', ['/finance/approvals']],
    ['finance.configure_approvals', ['/finance/settings/approval-chains']],
    ['fundraising.view', ['/grants', '/grants/reports']],
    ['links.view', ['/links']],
    ['legal.propose', ['/governance/legal']],
  ])('offers the %s holder their page in both layouts', (permission, paths) => {
    granted = new Set([permission]);
    const side = sideDestinations();
    const top = topDestinations();
    for (const path of paths) {
      expect({ path, side: side.has(path), top: top.has(path) }).toEqual({ path, side: true, top: true });
    }
    expect(side.has('/settings')).toBe(false);
  });
});
