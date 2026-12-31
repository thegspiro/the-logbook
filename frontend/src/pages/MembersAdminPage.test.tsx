import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { roleService, userService } from '../services/api';

vi.mock('../services/api', () => ({
  userService: {
    getUsersWithRoles: vi.fn(),
    assignUserRoles: vi.fn(),
    adminResetPassword: vi.fn(),
    adminUnlockAccount: vi.fn(),
    adminResetProviderLink: vi.fn(),
    adminListPasskeys: vi.fn(),
    adminRemovePasskey: vi.fn(),
  },
  roleService: {
    getRoles: vi.fn(),
  },
  memberStatusService: {
    getOverduePropertyReturns: () => Promise.resolve({ overdue_count: 0, members: [] }),
  },
  locationsService: {
    getLocations: vi.fn(),
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({
    checkPermission: () => true,
    user: { id: 'coordinator-1' },
  }),
}));

const mockToastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { success: (...args: unknown[]) => mockToastSuccess(...args) as unknown, error: vi.fn() },
}));

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    rankOptions: [{ value: 'firefighter', label: 'Firefighter' }],
    formatRank: (code: string | null | undefined) => (code === 'firefighter' ? 'Firefighter' : (code ?? '')),
  }),
}));

// The auth-store mock above ignores selectors, which is what useTimezone reads.
vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'UTC',
}));

import { locationsService } from '../services/api';
import MembersAdminPage from './MembersAdminPage';

/** The row's less frequent actions sit behind its "⋯" menu. */
async function rowMenuItem(user: ReturnType<typeof userEvent.setup>, memberName: string, itemName: string) {
  await user.click(await screen.findByRole('button', { name: `More actions for ${memberName}` }));
  return screen.findByRole('menuitem', { name: itemName });
}

const memberRole = {
  id: 'role-member',
  organization_id: 'org-1',
  name: 'Member',
  slug: 'member',
  description: 'Regular department member',
  permissions: ['events.view'],
  is_system: true,
  priority: 10,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const chiefRole = {
  ...memberRole,
  id: 'role-chief',
  name: 'Chief',
  slug: 'fire_chief',
  description: 'Highest-ranking officer',
  permissions: ['*'],
  priority: 95,
};

const member = {
  id: 'user-1',
  organization_id: 'org-1',
  username: 'review_member',
  first_name: 'Jordan',
  last_name: 'Avery',
  full_name: 'Jordan Avery',
  email: 'member@example.org',
  status: 'active',
  roles: [memberRole],
};

describe('MembersAdminPage — the roster names rank, member class and status, and positions apart', () => {
  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
  });

  // A probationary member with no office showed one chip, "Member", and
  // nothing else: rank and membership type were not on the roster at all, so
  // "Roles" read as the place probation should appear and never did.
  it('shows rank and membership type beside the positions', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      {
        ...member,
        rank: 'firefighter',
        membership_type: 'probationary',
        member_class: 'operational',
        member_status: 'probationary',
      },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(row).getByText('Firefighter')).toBeInTheDocument();
    // Class and status are two facts, shown as one cell.
    expect(within(row).getByText('Operational · Probationary member')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Positions' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Membership' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Roles' })).not.toBeInTheDocument();
  });

  // The explainer above the roster described one "membership type" after the
  // record had split it into a member class and a membership status — the
  // two facts the Membership column shows.
  it('explains the member class and membership status the column shows', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    renderWithRouter(<MembersAdminPage />);
    await screen.findByRole('row', { name: /Jordan Avery/ });

    const explainer = screen.getByText(
      (_, el) => el?.tagName === 'P' && (el.textContent ?? '').startsWith('Each member has a')
    );
    expect(explainer).toHaveTextContent(/member class \(operational, administrative or social\)/);
    expect(explainer).toHaveTextContent(/membership status \(their standing: probationary, regular, life/);
    expect(explainer).not.toHaveTextContent(/membership type/);
  });

  it('marks a committee apart from an office on the roster chips', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      {
        ...member,
        roles: [
          { ...memberRole, id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer', kind: 'office' },
          { ...memberRole, id: 'r-history', name: 'History Committee', slug: 'history_committee', kind: 'committee' },
        ],
      },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    // The chip is the element whose own text is the name.
    expect(within(row).getByText('Treasurer')).toHaveAttribute('data-kind', 'office');
    expect(within(row).getByText('History Committee')).toHaveAttribute('data-kind', 'committee');
  });
});

describe('MembersAdminPage — Manage Positions refusals (workflow review W05)', () => {
  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, chiefRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.assignUserRoles).mockReset();
  });

  // A coordinator may assign positions, just not one that carries more than
  // they hold. The page replaced the server's reason with "You do not have
  // permission to assign roles" and rendered it behind the dialog, so the
  // save looked like it did nothing.
  it("shows the server's reason for a refused position inside the dialog", async () => {
    const user = userEvent.setup();
    vi.mocked(userService.assignUserRoles).mockRejectedValueOnce({
      response: {
        status: 403,
        data: { detail: 'You cannot assign a role that grants permissions beyond your own.' },
      },
    });
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Manage positions for Jordan Avery' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Chief/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'You cannot assign a role that grants permissions beyond your own.'
    );
    expect(screen.getAllByText(/beyond your own/)).toHaveLength(1);
    expect(userService.assignUserRoles).toHaveBeenCalledWith('user-1', ['role-member', 'role-chief']);
  });
});

describe('MembersAdminPage — Reset Password (workflow review W11)', () => {
  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.adminResetPassword).mockReset();
    vi.mocked(userService.adminResetPassword).mockResolvedValue({ message: 'ok' });
    mockToastSuccess.mockReset();
  });

  // The refusal said only "does not meet strength requirements", with no word
  // on which rule, and the two fields had no accessible name.
  it('lists the rules a refused password breaks, and sends nothing', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Reset password for Jordan Avery'));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('New Password'), 'Abcdefgh1234!');
    await user.type(within(dialog).getByLabelText('Confirm Password'), 'Abcdefgh1234!');
    await user.click(within(dialog).getByRole('button', { name: 'Reset Password' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Password does not meet every rule listed below'
    );
    // W11-12: each rule says in text whether it is met; the ✓/○ is hidden.
    const rules = within(within(dialog).getByRole('list', { name: 'Password rules' })).getAllByRole('listitem');
    const rule = (name: string) => rules.find((li) => li.textContent?.endsWith(name));
    expect(rule('No runs like 123, abc or qwerty')).toHaveTextContent('Not met: No runs like 123, abc or qwerty');
    expect(rule('At least 12 characters')).toHaveTextContent('Met: At least 12 characters');
    expect(userService.adminResetPassword).not.toHaveBeenCalled();
  });

  // Success closed the dialog and said nothing, which reads the same as a
  // dismissed dialog.
  it('confirms a reset that went through', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Reset password for Jordan Avery'));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('New Password'), 'Tanker$Maple947');
    await user.type(within(dialog).getByLabelText('Confirm Password'), 'Tanker$Maple947');
    await user.click(within(dialog).getByRole('button', { name: 'Reset Password' }));

    await vi.waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Password reset for Jordan Avery'));
    expect(userService.adminResetPassword).toHaveBeenCalledWith('user-1', 'Tanker$Maple947', true);
  });
});

describe('MembersAdminPage — Manage Members for a position (workflow review W11)', () => {
  const member2 = {
    ...member,
    id: 'user-2',
    username: 'review_member2',
    first_name: 'Imogen',
    last_name: 'One',
    full_name: 'Imogen One',
    roles: [],
  };
  const member3 = {
    ...member,
    id: 'user-3',
    username: 'review_member3',
    first_name: 'Ian',
    last_name: 'Two',
    full_name: 'Ian Two',
    roles: [],
  };

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member, member2, member3] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, chiefRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.assignUserRoles).mockReset();
  });

  // Under `Promise.all`, one refusal rejected the save while the other
  // request still landed; the page showed only the refusal, did not reload,
  // and did not say that anything had been saved.
  it('saves one member at a time, reloads, and names the one that was refused', async () => {
    const user = userEvent.setup();
    let inFlight = 0;
    let maxInFlight = 0;
    vi.mocked(userService.assignUserRoles).mockImplementation(async (userId: string) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      if (userId === 'user-3') {
        throw Object.assign(new Error('refused'), {
          response: { status: 400, data: { detail: 'Member is archived.' } },
        });
      }
      return {} as never;
    });
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: /view by position/i }));
    const chiefCard = (await screen.findAllByRole('button', { name: 'Manage Members' }))[1] ?? document.body;
    await user.click(chiefCard);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Imogen One/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Ian Two/ }));
    const loadsBefore = vi.mocked(userService.getUsersWithRoles).mock.calls.length;
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '1 of 2 changes saved. Not saved — Ian Two: Member is archived.'
    );
    expect(maxInFlight).toBe(1);
    expect(userService.assignUserRoles).toHaveBeenCalledWith('user-2', ['role-chief']);
    expect(vi.mocked(userService.getUsersWithRoles).mock.calls.length).toBeGreaterThan(loadsBefore);
  });
});

describe('MembersAdminPage — quick-removing a position (workflow review W11)', () => {
  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.assignUserRoles).mockReset();
  });

  // The confirmation read "Remove this role from Jordan Avery?", and a refusal
  // — such as the last administrator's — was reported as a connection fault.
  it("names the position, and shows the server's reason for a refusal", async () => {
    const user = userEvent.setup();
    vi.mocked(userService.assignUserRoles).mockRejectedValueOnce({
      response: { status: 400, data: { detail: 'Cannot remove the only remaining administrator.' } },
    });
    // The Chief position, not Member: Member carries no remove control on a
    // current member (W11-9).
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole, chiefRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Remove Chief position from Jordan Avery' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Remove Chief from Jordan Avery?');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect(await screen.findByText('Cannot remove the only remaining administrator.')).toBeInTheDocument();
    expect(screen.queryByText(/check your connection/)).not.toBeInTheDocument();
  });
});

describe('MembersAdminPage — sign-in lockout (workflow review W02-4)', () => {
  const locked = { ...member, locked_until: '2027-03-01T18:15:00Z' };

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([locked] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.adminUnlockAccount).mockReset();
    vi.mocked(userService.adminUnlockAccount).mockResolvedValue({ message: 'ok' });
    mockToastSuccess.mockReset();
  });

  // A locked account answered the correct password with "Incorrect username
  // or password", and the administrator the member called saw nothing wrong.
  it('shows the lock and lifts it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    expect(await screen.findByText(/Sign-in locked until 6:15/)).toBeInTheDocument();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Unlock Jordan Avery'));

    expect(userService.adminUnlockAccount).toHaveBeenCalledWith('user-1');
    await vi.waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Jordan Avery can sign in again'));
    await vi.waitFor(() => expect(screen.queryByText(/Sign-in locked until/)).not.toBeInTheDocument());
  });

  it('offers no Unlock for an account that is not locked', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    renderWithRouter(<MembersAdminPage />);

    expect(await rowMenuItem(user, 'Jordan Avery', 'Reset password for Jordan Avery')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^Unlock/ })).not.toBeInTheDocument();
  });
});

describe('MembersAdminPage — resetting a provider sign-in', () => {
  const linked = { ...member, oauth_provider: 'google' };

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([linked] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.adminResetProviderLink).mockReset();
    vi.mocked(userService.adminResetProviderLink).mockResolvedValue({ message: 'ok' });
    mockToastSuccess.mockReset();
  });

  it('resets the link once the administrator confirms', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Reset Google sign-in for Jordan Avery'));
    const dialog = await screen.findByRole('dialog', { name: 'Reset Google sign-in for Jordan Avery' });
    expect(dialog).toHaveTextContent('They will be signed out everywhere.');
    expect(userService.adminResetProviderLink).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Reset Google sign-in' }));

    await vi.waitFor(() => expect(userService.adminResetProviderLink).toHaveBeenCalledWith('user-1'));
    await vi.waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Google sign-in reset for Jordan Avery'));
  });

  it('changes nothing when the administrator backs out', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Reset Google sign-in for Jordan Avery'));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));

    expect(userService.adminResetProviderLink).not.toHaveBeenCalled();
  });

  it('says why a reset was refused', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.adminResetProviderLink).mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 403,
        data: { detail: 'You cannot reset the account of a user with privileges beyond your own.' },
      },
    });
    renderWithRouter(<MembersAdminPage />);

    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Reset Google sign-in for Jordan Avery'));
    await user.click(await screen.findByRole('button', { name: 'Reset Google sign-in' }));

    expect(await screen.findByText(/privileges beyond your own/)).toBeInTheDocument();
  });

  it('is not offered for a member with no provider sign-in', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    renderWithRouter(<MembersAdminPage />);

    expect(await rowMenuItem(user, 'Jordan Avery', 'Reset password for Jordan Avery')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /sign-in for/ })).not.toBeInTheDocument();
  });
});

// W11-9: the server refuses to remove the base Member position from anyone
// still a member, so the screen does not offer it.
describe('MembersAdminPage — the base Member position (workflow review W11-9)', () => {
  const driverRole = { ...memberRole, id: 'role-driver', name: 'Driver', slug: 'driver', is_system: false };

  beforeEach(() => {
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, driverRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.assignUserRoles).mockReset();
  });

  it('offers no remove control for an active member, but does for other positions', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole, driverRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    expect(await screen.findByRole('button', { name: 'Remove Driver position from Jordan Avery' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Member position from Jordan Avery' })).not.toBeInTheDocument();
  });

  it('keeps the Member box ticked and locked in Manage Positions', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Manage positions for Jordan Avery' }));
    const dialog = screen.getByRole('dialog');
    const box = within(dialog).getByRole('checkbox', { name: /Member/ });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: /Driver/ })).toBeEnabled();
  });

  it('still offers removal from an archived member', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([{ ...member, status: 'archived' }] as never);
    // An archived member is listed on the Former Members page.
    renderWithRouter(<MembersAdminPage population="former" />);

    expect(await screen.findByRole('button', { name: 'Remove Member position from Jordan Avery' })).toBeInTheDocument();
  });
});

describe('MembersAdminPage — positions the officer cannot give', () => {
  const treasurerRole = {
    ...memberRole,
    id: 'role-treasurer',
    name: 'Treasurer',
    slug: 'treasurer',
    can_assign: false,
  };
  const holder = {
    ...member,
    id: 'user-2',
    username: 'holder',
    first_name: 'Robin',
    last_name: 'Quill',
    full_name: 'Robin Quill',
    roles: [memberRole, treasurerRole],
  };

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member, holder] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, treasurerRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
  });

  it('cannot be ticked for a member without it, and says why', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);
    await user.click(await screen.findByRole('button', { name: 'Manage positions for Jordan Avery' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: /Treasurer/ })).toBeDisabled();
    expect(within(dialog).getByText('You cannot give this: it grants access you do not have.')).toBeInTheDocument();
  });

  it('can still be taken off a member who holds it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);
    await user.click(await screen.findByRole('button', { name: 'Manage positions for Robin Quill' }));

    const box = within(await screen.findByRole('dialog')).getByRole('checkbox', { name: /Treasurer/ });
    expect(box).toBeEnabled();
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
  });

  it('lets the position be emptied from View by Position, but not filled', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);
    await user.click(await screen.findByRole('button', { name: 'View by Position' }));
    const buttons = await screen.findAllByRole('button', { name: 'Manage Members' });
    await user.click(buttons[1] as HTMLElement);

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/You can take members out of this position but not add anyone/)
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /Jordan Avery/ })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: /Robin Quill/ })).toBeEnabled();
  });
});

describe('MembersAdminPage — positions that mirror a rank', () => {
  // The seeded Firefighter *position* beside the Firefighter *rank*: the
  // same word in two columns, and offered in two pickers.
  const firefighterRole = {
    ...memberRole,
    id: 'role-firefighter',
    name: 'Firefighter',
    slug: 'firefighter',
    description: 'Standard operational access',
    priority: 15,
    mirrors_rank: true,
  };
  const driverRole = { ...memberRole, id: 'role-driver', name: 'Driver', slug: 'driver', is_system: false };

  beforeEach(() => {
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, firefighterRole, driverRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.assignUserRoles).mockReset();
    vi.mocked(userService.assignUserRoles).mockResolvedValue({} as never);
  });

  it('keeps the mirror off the roster chips, so the word appears once, as a rank', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, rank: 'firefighter', roles: [memberRole, firefighterRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(row).getAllByText('Firefighter')).toHaveLength(1);
    // The base Member chip is left off the row too; what remains says so.
    expect(within(row).getByText('No other positions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove Firefighter position/ })).not.toBeInTheDocument();
  });

  it('reads "No positions" when the mirror is all a member holds', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([{ ...member, roles: [firefighterRole] }] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(row).getByText('No positions')).toBeInTheDocument();
  });

  it('does not offer the mirror in Manage Positions to a member who lacks it', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Manage positions for Jordan Avery' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: /Driver/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: /Firefighter/ })).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent('A rank is set from the member’s profile, not here.');
  });

  it('lists a held mirror as a rank so it can be taken off, and keeps it when it is not', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole, firefighterRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Manage positions for Jordan Avery' }));
    const dialog = screen.getByRole('dialog');
    const box = within(dialog).getByRole('checkbox', { name: /Firefighter/ });
    expect(box).toBeChecked();
    expect(dialog).toHaveTextContent('Duplicates the Firefighter rank');

    // Adding Driver leaves the held mirror exactly as it was.
    await user.click(within(dialog).getByRole('checkbox', { name: /Driver/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(userService.assignUserRoles).toHaveBeenCalledWith('user-1', [
      'role-member',
      'role-firefighter',
      'role-driver',
    ]);
  });

  it('can take a held mirror off', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole, firefighterRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Manage positions for Jordan Avery' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Firefighter/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(userService.assignUserRoles).toHaveBeenCalledWith('user-1', ['role-member']);
  });

  it('has no card for the mirror under View by Position', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole, firefighterRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    await screen.findByRole('row', { name: /Jordan Avery/ });
    await user.click(screen.getByRole('button', { name: 'View by Position' }));
    expect(screen.getByRole('heading', { name: 'Driver' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Firefighter' })).not.toBeInTheDocument();
  });
});

// Members review A/C: the roster gave a coordinator no way from a row to the
// member's profile, and a screen reader heard "Edit, Manage Positions, Delete"
// repeated down the list with nothing saying whose.
describe('MembersAdminPage — reaching and naming a member (members review)', () => {
  beforeEach(() => {
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole], mfa_enabled: true, locked_until: '2027-03-01T18:15:00Z' },
    ] as never);
  });

  it("links the member's name to their profile", async () => {
    renderWithRouter(<MembersAdminPage />);

    expect(await screen.findByRole('link', { name: 'Jordan Avery' })).toHaveAttribute('href', '/members/user-1');
  });

  it('links the name from the by-position view too', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: /View by Position/ }));
    expect(screen.getByRole('link', { name: 'Jordan Avery' })).toHaveAttribute('href', '/members/user-1');
  });

  it('names every row action after the member it acts on', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    expect(await screen.findByRole('link', { name: 'Edit Jordan Avery' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage positions for Jordan Avery' })).toBeInTheDocument();
    expect(await rowMenuItem(user, 'Jordan Avery', 'Reset password for Jordan Avery')).toBeInTheDocument();
    for (const name of ['Unlock Jordan Avery', 'Reset MFA for Jordan Avery', 'Delete Jordan Avery']) {
      expect(screen.getByRole('menuitem', { name })).toBeInTheDocument();
    }
  });
});

describe("MembersAdminPage — removing a lost phone's passkey", () => {
  const lostPhone = {
    id: 'pk-1',
    name: 'Lost phone',
    created_at: '2026-10-01T12:00:00Z',
    last_used_at: null,
    backed_up: true,
  };

  beforeEach(() => {
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.getUsersWithRoles).mockReset();
    // Passkey only: no authenticator app, so mfa_enabled alone would have
    // hidden the action.
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole], mfa_enabled: false, has_passkey: true },
    ] as never);
    vi.mocked(userService.adminListPasskeys).mockReset();
    vi.mocked(userService.adminListPasskeys).mockResolvedValue([lostPhone] as never);
    vi.mocked(userService.adminRemovePasskey).mockReset();
    vi.mocked(userService.adminRemovePasskey).mockResolvedValue({ message: 'Passkey removed' });
  });

  it('offers the two-factor action for a member whose only factor is a passkey', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);
    expect(await rowMenuItem(user, 'Jordan Avery', 'Reset MFA for Jordan Avery')).toBeInTheDocument();
  });

  it('removes just the one passkey after confirmation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await rowMenuItem(user, 'Jordan Avery', 'Reset MFA for Jordan Avery'));
    expect(userService.adminListPasskeys).toHaveBeenCalledWith('user-1');
    await user.click(await screen.findByRole('button', { name: 'Remove passkey Lost phone' }));
    await user.click(await screen.findByRole('button', { name: 'Remove passkey' }));

    expect(userService.adminRemovePasskey).toHaveBeenCalledWith('user-1', 'pk-1');
    expect(await screen.findByText(/removes the member's authenticator, every passkey/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove passkey Lost phone' })).not.toBeInTheDocument();
  });
});

describe('MembersAdminPage — Member Management and Former Members split the roster', () => {
  const current = [
    member,
    {
      ...member,
      id: 'user-prob',
      first_name: 'Pia',
      last_name: 'Probie',
      full_name: 'Pia Probie',
      status: 'probationary',
    },
    {
      ...member,
      id: 'user-retired',
      first_name: 'Rex',
      last_name: 'Retired',
      full_name: 'Rex Retired',
      status: 'active',
      retired_on: '2026-03-01',
    },
    { ...member, id: 'user-leave', first_name: 'Lee', last_name: 'Leave', full_name: 'Lee Leave', status: 'suspended' },
  ];
  const former = [
    {
      ...member,
      id: 'user-arch',
      first_name: 'Former',
      last_name: 'Archived',
      full_name: 'Former Archived',
      status: 'archived',
    },
    {
      ...member,
      id: 'user-dv',
      first_name: 'Dana',
      last_name: 'Quit',
      full_name: 'Dana Quit',
      status: 'dropped_voluntary',
    },
    {
      ...member,
      id: 'user-di',
      first_name: 'Drew',
      last_name: 'Removed',
      full_name: 'Drew Removed',
      status: 'dropped_involuntary',
    },
  ];
  const currentNames = [/Jordan Avery/, /Pia Probie/, /Rex Retired/, /Lee Leave/];
  const formerNames = [/Former Archived/, /Dana Quit/, /Drew Removed/];

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([...current, ...former] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, chiefRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.assignUserRoles).mockReset();
  });

  it('lists current, retired and suspended members on Member Management, and no former ones', async () => {
    renderWithRouter(<MembersAdminPage />);

    await screen.findByRole('row', { name: /Jordan Avery/ });
    for (const name of currentNames) expect(screen.getByRole('row', { name })).toBeInTheDocument();
    for (const name of formerNames) expect(screen.queryByRole('row', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /former members/i })).not.toBeInTheDocument();
  });

  it('lists only archived and dropped members on Former Members', async () => {
    renderWithRouter(<MembersAdminPage population="former" />);

    await screen.findByRole('row', { name: /Former Archived/ });
    for (const name of formerNames) expect(screen.getByRole('row', { name })).toBeInTheDocument();
    for (const name of currentNames) expect(screen.queryByRole('row', { name })).not.toBeInTheDocument();
    // The same actions as Member Management.
    const row = screen.getByRole('row', { name: /Dana Quit/ });
    expect(within(row).getByRole('button', { name: /Manage positions for Dana Quit/ })).toBeInTheDocument();
  });

  it('says so when there are no former members', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue(current as never);
    renderWithRouter(<MembersAdminPage population="former" />);

    expect(await screen.findByText('No archived or dropped members.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps each population to its own page in View by Position and the member picker', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: /view by position/i }));
    expect(screen.queryByRole('link', { name: 'Former Archived' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Jordan Avery' })).toBeInTheDocument();

    await user.click((await screen.findAllByRole('button', { name: 'Manage Members' }))[0] ?? document.body);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('checkbox', { name: /Former Archived/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /Jordan Avery/ })).toBeInTheDocument();
  });

  // The picker lists one page's members, but the save diffs against the whole
  // roster: a member on the other page who holds the position must keep it.
  it('does not take a position from a former member when it is saved from Member Management', async () => {
    const user = userEvent.setup();
    const chiefHolder = { ...current[1], roles: [memberRole] };
    const formerChief = { ...former[0], roles: [memberRole, chiefRole] };
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member, chiefHolder, formerChief] as never);
    vi.mocked(userService.assignUserRoles).mockResolvedValue({} as never);
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: /view by position/i }));
    await user.click((await screen.findAllByRole('button', { name: 'Manage Members' }))[1] ?? document.body);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: /Pia Probie/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await vi.waitFor(() => expect(userService.assignUserRoles).toHaveBeenCalledTimes(1));
    expect(userService.assignUserRoles).toHaveBeenCalledWith('user-prob', ['role-member', 'role-chief']);
  });
});

describe('MembersAdminPage — a row says each thing once', () => {
  const officeRole = {
    ...memberRole,
    id: 'role-to',
    name: 'Training Officer',
    slug: 'training_officer',
    is_system: false,
  };
  const lifeRole = { ...memberRole, id: 'role-life', name: 'Life Member', slug: 'life_member', is_system: false };
  const probRole = {
    ...memberRole,
    id: 'role-prob',
    name: 'Probationary Member',
    slug: 'probationary_member',
    is_system: false,
  };

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, officeRole, lifeRole, probRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
  });

  it('leaves the base Member chip and a chip naming the membership status off the row', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, member_class: 'administrative', member_status: 'life', roles: [memberRole, lifeRole, officeRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(row).getByText('Training Officer')).toBeInTheDocument();
    expect(within(row).queryByText('Member')).not.toBeInTheDocument();
    expect(within(row).queryByText('Life Member')).not.toBeInTheDocument();
    expect(within(row).getByText('Administrative · Life member')).toBeInTheDocument();
  });

  it('leaves off a chip naming the member class, and keeps it on a member of another class', async () => {
    const adminRole = {
      ...memberRole,
      id: 'role-admin-member',
      name: 'Administrative Member',
      slug: 'administrative_member',
      is_system: false,
    };
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      {
        ...member,
        member_class: 'administrative',
        member_status: 'regular',
        roles: [memberRole, adminRole, officeRole],
      },
      {
        ...member,
        id: 'u-op',
        first_name: 'Opal',
        last_name: 'Ops',
        full_name: 'Opal Ops',
        member_class: 'operational',
        member_status: 'regular',
        roles: [memberRole, adminRole],
      },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const admin = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(admin).queryByText('Administrative Member')).not.toBeInTheDocument();
    expect(within(admin).getByText('Training Officer')).toBeInTheDocument();
    expect(within(admin).getByText('Administrative · Regular member')).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /Opal Ops/ })).getByText('Administrative Member')
    ).toBeInTheDocument();
  });

  it('still shows a status-named chip on a member whose status differs', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, member_class: 'operational', member_status: 'regular', roles: [memberRole, lifeRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(row).getByText('Life Member')).toBeInTheDocument();
  });

  it('reads "No other positions" when the hidden chips are all a member holds', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, member_status: 'probationary', status: 'probationary', roles: [memberRole, probRole] },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    const row = await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(within(row).getByText('No other positions')).toBeInTheDocument();
  });

  it('folds the account status into Membership, shown only when it is news', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, member_class: 'operational', member_status: 'regular', status: 'active' },
      {
        ...member,
        id: 'u-leave',
        first_name: 'Lee',
        last_name: 'Leave',
        full_name: 'Lee Leave',
        member_status: 'regular',
        status: 'suspended',
      },
      {
        ...member,
        id: 'u-prob',
        first_name: 'Pia',
        last_name: 'Probie',
        full_name: 'Pia Probie',
        member_status: 'probationary',
        status: 'probationary',
      },
      {
        ...member,
        id: 'u-prob-reg',
        first_name: 'Rae',
        last_name: 'Regular',
        full_name: 'Rae Regular',
        member_status: 'regular',
        status: 'probationary',
      },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(screen.queryByRole('columnheader', { name: 'Status' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Jordan Avery/ })).queryByText('Active')).not.toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /Lee Leave/ })).getByText('Suspended')).toBeInTheDocument();
    // "Probationary" beside "Probationary member" would say it twice.
    const probie = screen.getByRole('row', { name: /Pia Probie/ });
    expect(within(probie).getAllByText(/Probationary/)).toHaveLength(1);
    expect(within(screen.getByRole('row', { name: /Rae Regular/ })).getByText('Probationary')).toBeInTheDocument();
  });

  it('keeps Edit and Manage Positions on the row and offers no menu on the caller’s own row', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      member,
      { ...member, id: 'coordinator-1', first_name: 'Cory', last_name: 'Self', full_name: 'Cory Self' },
    ] as never);
    renderWithRouter(<MembersAdminPage />);

    await screen.findByRole('row', { name: /Jordan Avery/ });
    expect(screen.getByRole('button', { name: 'More actions for Jordan Avery' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset password for Jordan Avery' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit Cory Self' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More actions for Cory Self' })).not.toBeInTheDocument();
  });
});

describe('MembersAdminPage — says why the roster did not load', () => {
  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
  });

  // The server answered 500 for days because of one stored record, and the
  // page told the officer to check their connection.
  it('reports a server fault as one, with the support code', async () => {
    vi.mocked(userService.getUsersWithRoles).mockRejectedValue({
      response: { status: 500, data: { detail: 'Internal server error', code: 'LB-SYS-001' } },
    });
    renderWithRouter(<MembersAdminPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('the server hit a problem on its end');
    expect(alert).toHaveTextContent('LB-SYS-001');
    expect(alert).not.toHaveTextContent(/connection/i);
  });

  it('reports a refused positions list as a permission problem', async () => {
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([member] as never);
    vi.mocked(roleService.getRoles).mockRejectedValue({ response: { status: 403, data: { detail: 'Forbidden' } } });
    renderWithRouter(<MembersAdminPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You do not have permission to see members and positions.'
    );
  });

  it('still points at the connection when nothing came back', async () => {
    vi.mocked(userService.getUsersWithRoles).mockRejectedValue({
      request: {},
      code: 'ERR_NETWORK',
      message: 'Network Error',
    });
    renderWithRouter(<MembersAdminPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load members and positions. Check your connection and refresh the page.'
    );
  });
});

describe('MembersAdminPage — says why a position was not removed', () => {
  const driverRole = { ...memberRole, id: 'role-driver', name: 'Driver', slug: 'driver', is_system: false };

  beforeEach(() => {
    vi.mocked(userService.getUsersWithRoles).mockReset();
    vi.mocked(userService.getUsersWithRoles).mockResolvedValue([
      { ...member, roles: [memberRole, driverRole] },
    ] as never);
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole, driverRole] as never);
    vi.mocked(locationsService.getLocations).mockReset();
    vi.mocked(locationsService.getLocations).mockResolvedValue([] as never);
    vi.mocked(userService.assignUserRoles).mockReset();
  });

  it('reports a server fault as one when removing a position', async () => {
    vi.mocked(userService.assignUserRoles).mockRejectedValue({
      response: { status: 500, data: { detail: 'Internal server error', code: 'LB-SYS-001' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Remove Driver position from Jordan Avery' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Remove/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not remove the position: the server hit a problem on its end.');
    expect(alert).not.toHaveTextContent(/connection/i);
  });

  // App-review ORU6-F2: a refused row action replaced the whole page with the
  // error, roster gone and no way back short of a reload.
  it('keeps the roster on screen beside a refused row action', async () => {
    vi.mocked(userService.assignUserRoles).mockRejectedValue({
      response: { status: 400, data: { detail: 'The last administrator cannot lose the Admin position' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<MembersAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Remove Driver position from Jordan Avery' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Remove/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The last administrator cannot lose the Admin position');
    expect(screen.getByRole('button', { name: 'Remove Driver position from Jordan Avery' })).toBeInTheDocument();
  });
});
