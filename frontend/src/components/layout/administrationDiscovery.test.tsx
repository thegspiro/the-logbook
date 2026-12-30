/**
 * The Administration section, rendered, for each administrator it admits.
 *
 * Separate from the source-parsing checks in `navGateIntegrity.test.ts`, and
 * deliberately so: those read one entry's gate out of the file, which cannot
 * see that the entry is never constructed because its parent section turned
 * the viewer away first. That is exactly what happened when `/inventory/admin`
 * was widened to admit the checklist officer -- the row's own gate accepted
 * them, `ADMIN_NAVIGATION_PERMISSIONS` did not, and the parsing test passed
 * while the navigation showed nothing. A gate is only reachable if every gate
 * above it also opens.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const mockCheckPermission = vi.fn();

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { checkPermission: (p: string) => boolean }) => unknown) => {
    const state = { checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));

vi.mock('../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isModuleOn: () => true, isLoading: false }),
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

// Integration types the department has connected. Cleared before every test,
// so only a block that connects one sees the rows it puts in the menu.
const connectedIntegrations = new Set<string>();

vi.mock('../../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({
    connected: connectedIntegrations,
    loading: false,
    isConnected: (type: string) => connectedIntegrations.has(type),
  }),
}));

beforeEach(() => {
  connectedIntegrations.clear();
});

import { SideNavigation } from './SideNavigation';
import { TopNavigation } from './TopNavigation';
import { OPEN_MOBILE_NAV_EVENT } from './BottomNavigation';
import { NFC_ID_CARDS_INTEGRATION } from '../../modules/membership/constants/idCards';

describe('Integrations navigation', () => {
  it.each([
    ['integrations.manage', true],
    ['integrations.mcp_keys', true],
    ['settings.manage', false],
  ] as const)('offers Integrations consistently for %s', async (grant, visible) => {
    mockCheckPermission.mockImplementation((permission: string) => permission === grant);
    const user = userEvent.setup();
    const { unmount } = renderWithRouter(
      <SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
    );
    await user.click(screen.getByRole('button', { name: 'Forms & Comms' }));
    expect(Boolean(screen.queryByRole('button', { name: 'Integrations' }))).toBe(visible);
    unmount();

    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });
    const trigger = screen.getAllByRole('button', { name: 'Admin' })[0];
    expect(trigger).toBeDefined();
    await user.click(trigger as HTMLElement);
    expect(Boolean(screen.queryByRole('link', { name: 'Integrations' }))).toBe(visible);
  });
});

describe('Testing Home is offered to every member while its module is on (FE2-10)', () => {
  it.each([
    ['no administrative access', [], [], []],
    ['only the member directory', ['users.view'], ['Organization Settings'], ['Admin']],
    ['settings access', ['settings.manage'], ['Organization Settings'], ['Admin']],
  ] as const)('lists it once in both menus for a member with %s', async (_label, grants, sideSections, topMenus) => {
    mockCheckPermission.mockImplementation((permission: string) => (grants as readonly string[]).includes(permission));
    const user = userEvent.setup();
    const { unmount } = renderWithRouter(
      <SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
    );
    // One Administration heading beside each section to open, and none for a
    // member with no section, whose Testing Home stands alone.
    expect(screen.queryAllByText('Administration')).toHaveLength(sideSections.length);
    for (const name of sideSections) await user.click(screen.getByRole('button', { name }));
    expect(screen.getAllByText('Testing Home')).toHaveLength(1);
    unmount();

    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });
    const menu = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    for (const name of topMenus) await user.click(menu.getByRole('button', { name }));
    expect(menu.getAllByRole('link', { name: 'Testing Home' })).toHaveLength(1);
  });
});

describe('the checklist officer can find the console they administer', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    // The seeded officer's whole administrative grant. `checkPermission` is
    // exact match plus module wildcard, so this implies neither
    // `inventory.manage` nor `inventory.check_view`.
    mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_manage');
  });

  it('offers Inventory Administration in the side navigation', () => {
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    // Both are needed: the section is what the parent gate withholds, and the
    // row is what the child gate withholds. Asserting only the row would pass
    // on a build where the section renders for everybody.
    expect(screen.getByText('Administration')).toBeInTheDocument();
    // A nav row is a button here, not an anchor -- it navigates through the
    // router rather than through an href.
    expect(screen.getByRole('button', { name: /Inventory Administration/ })).toBeInTheDocument();
  });

  it('offers Inventory Administration in the top navigation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });

    // The entry lives inside the Admin dropdown, which renders its contents
    // only once opened. That the trigger exists at all is the parent gate.
    const trigger = screen.getAllByRole('button', { name: 'Admin' })[0];
    expect(trigger, 'no Admin group for the checklist officer').toBeDefined();
    await user.click(trigger as HTMLElement);

    expect(screen.getByRole('link', { name: /Inventory Administration/ })).toHaveAttribute('href', '/inventory/admin');
  });

  it('still shows nothing to a member holding no administrative grant', () => {
    // The other half: a section that renders for everyone would satisfy the
    // assertions above without admitting anybody in particular.
    mockCheckPermission.mockReturnValue(false);
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.queryByText('Administration')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Inventory Administration/ })).not.toBeInTheDocument();
  });
});

describe('a chief officer who only confirms clearance can find the page for it', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((permission: string) => permission === 'members.confirm_clearance');
  });

  it('offers Clearance to Staff in the side navigation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    // The directory's own entry is a second "Members" button; the group expands.
    const group = screen.getAllByRole('button', { name: /^Members/ }).find((b) => b.hasAttribute('aria-expanded'));
    expect(group, 'no Members group in the Administration section').toBeDefined();
    await user.click(group as HTMLElement);
    expect(screen.getByRole('button', { name: 'Clearance to Staff' })).toBeInTheDocument();
  });
});

describe('the scheduling officer can find the schedule they administer', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    // A scheduling officer holding nothing else administrative. Before
    // Scheduling Administration existed, `scheduling.manage` was absent from
    // ADMIN_NAVIGATION_PERMISSIONS, so this viewer never saw the section open
    // at all — the same shape of failure the checklist officer hit above.
    mockCheckPermission.mockImplementation((permission: string) => permission === 'scheduling.manage');
  });

  it('offers Scheduling Administration in the side navigation', () => {
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.getByText('Administration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Scheduling Administration/ })).toBeInTheDocument();
  });

  it('offers Scheduling Administration in the top navigation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });

    const trigger = screen.getAllByRole('button', { name: 'Admin' })[0];
    expect(trigger, 'no Admin group for the scheduling officer').toBeDefined();
    await user.click(trigger as HTMLElement);

    expect(screen.getByRole('link', { name: /Scheduling Administration/ })).toHaveAttribute(
      'href',
      '/scheduling/admin'
    );
  });
});

describe('someone who may only change training visibility can find the settings', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((permission: string) => permission === 'training.configure');
  });

  it('offers Training Visibility in the side navigation, and not the hub they cannot open', () => {
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.getByText('Administration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Training Visibility/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Training Administration/ })).not.toBeInTheDocument();
  });

  it('offers Training Visibility in the top navigation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });
    await user.click(screen.getAllByRole('button', { name: 'Admin' })[0] as HTMLElement);

    expect(screen.getByRole('link', { name: /Training Visibility/ })).toHaveAttribute(
      'href',
      '/training/member-visibility'
    );
  });

  it('leaves the row out for a training manager, whose hub holds the settings', () => {
    mockCheckPermission.mockImplementation((permission: string) => permission.startsWith('training.'));
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.getByRole('button', { name: /Training Administration/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Training Visibility/ })).not.toBeInTheDocument();
  });
});

describe('a training officer is not an administrator of the schedule', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    // `training.view_all` reads training records. It briefly appeared in
    // ADMIN_NAVIGATION_PERMISSIONS, for a position roster that accepted it —
    // and opened the Administration section for a viewer no row inside it
    // admitted, which is an empty section rather than an extra page. Scheduling
    // administration is `scheduling.manage`, and this grant is not it.
    mockCheckPermission.mockImplementation((permission: string) => permission === 'training.view_all');
  });

  it('does not open the Administration section', () => {
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.queryByText('Administration')).not.toBeInTheDocument();
  });

  it('is not offered the Scheduling Administration row', () => {
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.queryByRole('button', { name: /Scheduling Administration/ })).not.toBeInTheDocument();
  });
});

describe('a check-in station operator can find the station', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    // The station's own grant and nothing else: no users.view, no
    // members.manage, nothing in ADMIN_NAVIGATION_PERMISSIONS.
    mockCheckPermission.mockImplementation((permission: string) => permission === 'members.check_in');
    connectedIntegrations.add(NFC_ID_CARDS_INTEGRATION);
  });

  it('offers Check-In Station in the side navigation, and nothing else in the Members group', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    // The section, the group and the row each have their own gate; all three
    // must open for the row to be reachable.
    expect(screen.getByText('Administration')).toBeInTheDocument();
    const membersGroups = screen.getAllByRole('button', { name: /^Members/ });
    // The member-facing Members directory is a button too; the group is the
    // one that expands.
    const group = membersGroups.find((b) => b.hasAttribute('aria-expanded'));
    expect(group, 'no Members group in the Administration section').toBeDefined();
    await user.click(group as HTMLElement);

    expect(screen.getByRole('button', { name: /Check-In Station/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Members Administration/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Scan Member ID/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Waivers/ })).not.toBeInTheDocument();
  });

  it('offers Check-In Station in the top navigation, and nothing else in Admin', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });

    const trigger = screen.getAllByRole('button', { name: 'Admin' })[0];
    expect(trigger, 'no Admin group for the check-in operator').toBeDefined();
    await user.click(trigger as HTMLElement);

    expect(screen.getByRole('link', { name: /Check-In Station/ })).toHaveAttribute('href', '/members/check-in-station');
    expect(screen.queryByRole('link', { name: /Members Administration/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Scan Member ID/ })).not.toBeInTheDocument();
  });

  it('does not open the Administration section where the department issues no cards', () => {
    // Without the integration the row is never built, so opening the section
    // would show an empty heading.
    connectedIntegrations.clear();
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.queryByText('Administration')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-In Station/ })).not.toBeInTheDocument();
  });
});

describe('an ID card clerk can find the ID Cards page', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    // The card grant alone: the route admits it, so the menu has to as well.
    mockCheckPermission.mockImplementation((permission: string) => permission === 'members.manage_id_cards');
    connectedIntegrations.add(NFC_ID_CARDS_INTEGRATION);
  });

  it('offers ID Cards in the side navigation, and nothing else in the Members group', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.getByText('Administration')).toBeInTheDocument();
    const group = screen.getAllByRole('button', { name: /^Members/ }).find((b) => b.hasAttribute('aria-expanded'));
    expect(group, 'no Members group in the Administration section').toBeDefined();
    await user.click(group as HTMLElement);

    expect(screen.getByRole('button', { name: /ID Cards/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check-In Station/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Members Administration/ })).not.toBeInTheDocument();
  });

  it('offers ID Cards in the top navigation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
    });

    const trigger = screen.getAllByRole('button', { name: 'Admin' })[0];
    expect(trigger, 'no Admin group for the card clerk').toBeDefined();
    await user.click(trigger as HTMLElement);

    expect(screen.getByRole('link', { name: /ID Cards/ })).toHaveAttribute('href', '/members/admin/id-cards');
  });

  it('does not open the Administration section where the department issues no cards', () => {
    connectedIntegrations.clear();
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

    expect(screen.queryByText('Administration')).not.toBeInTheDocument();
  });
});
