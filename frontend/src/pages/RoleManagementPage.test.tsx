import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { roleService } from '../services/api';
import { RoleManagementPage } from './RoleManagementPage';

vi.mock('../services/api', () => ({
  roleService: {
    getRoles: vi.fn(),
    getPermissionsByCategory: vi.fn(),
    updateRole: vi.fn(),
    createRole: vi.fn(),
    deleteRole: vi.fn(),
  },
}));

const role = {
  id: 'role-1',
  organization_id: 'org-1',
  name: 'Operations Officer',
  slug: 'operations-officer',
  description: 'Manages operations',
  permissions: ['events.view'],
  is_system: false,
  priority: 50,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const memberRole = {
  ...role,
  id: 'member-role',
  name: 'Member',
  slug: 'member',
  is_system: true,
  priority: 10,
};

const fixedSystemRole = {
  ...role,
  id: 'chief-role',
  name: 'Chief',
  slug: 'chief',
  is_system: true,
  priority: 90,
};

describe('RoleManagementPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A queued mockRejectedValueOnce survives clearAllMocks (pitfall #28), so a
    // refusal one test sets up and never consumes cannot reach the next.
    vi.mocked(roleService.createRole).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([role]);
    vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue([
      {
        category: 'events',
        permissions: [{ name: 'events.view', description: 'View events', category: 'events' }],
      },
    ]);
  });

  // W05-10: every card's buttons were named only "Edit" and "Delete", so a
  // screen reader heard thirty identical "Edit"s with no clue which position
  // each opened. The position's name is now part of each button's name.
  it("names each card's buttons after the position they act on", async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([role, memberRole]);
    renderWithRouter(<RoleManagementPage />);

    expect(await screen.findByRole('button', { name: 'Edit Operations Officer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Operations Officer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Member' })).toBeInTheDocument();
  });

  it('keeps actions outside the independently scrollable role form', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RoleManagementPage />);

    await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));

    const scrollArea = screen.getByTestId('role-modal-scroll-area');
    const actions = screen.getByTestId('role-modal-actions');
    expect(scrollArea).toHaveClass('overflow-y-auto', 'overscroll-contain');
    expect(actions).toHaveClass('shrink-0');
    expect(scrollArea).not.toContainElement(screen.getByRole('button', { name: 'Cancel' }));
    expect(scrollArea).not.toContainElement(screen.getByRole('button', { name: 'Save Changes' }));
  });

  it('moves focus into the modal and returns it to the Edit trigger when closed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RoleManagementPage />);

    const editButton = await screen.findByRole('button', { name: /^Edit\b/ });
    await user.click(editButton);

    await waitFor(() => expect(screen.getByLabelText(/^Role Name/)).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(editButton).toHaveFocus();
  });

  // Every save re-reads the list. That re-read set the page-wide loading
  // flag, so the whole list was swapped for "Loading..." and the scroll
  // position was lost each time a position was saved.
  it('keeps the list on screen while it re-reads after a save', async () => {
    const user = userEvent.setup();
    vi.mocked(roleService.createRole).mockResolvedValue({ ...role, id: 'role-2', name: 'Records Clerk' });
    renderWithRouter(<RoleManagementPage />);
    await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));

    let release: (roles: (typeof role)[]) => void = () => undefined;
    vi.mocked(roleService.getRoles).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    await user.type(screen.getByRole('textbox', { name: 'Role Name' }), 'Records Clerk');
    await user.click(screen.getByRole('button', { name: 'Create Role' }));

    await waitFor(() => expect(roleService.getRoles).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    expect(screen.getByText('Operations Officer')).toBeInTheDocument();

    release([role, { ...role, id: 'role-2', name: 'Records Clerk' }]);
    expect(await screen.findByText('Records Clerk')).toBeInTheDocument();
  });

  it('edits the regular-member display name without submitting its slug', async () => {
    const user = userEvent.setup();
    vi.mocked(roleService.getRoles).mockResolvedValue([memberRole]);
    vi.mocked(roleService.updateRole).mockResolvedValue({ ...memberRole, name: 'Volunteer' });
    renderWithRouter(<RoleManagementPage />);

    await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));
    const name = screen.getByLabelText(/^Role Name/);
    expect(name).toBeEnabled();
    expect(screen.getByText(/display name may be customized/i)).toHaveTextContent(
      'internal “member” slug remains unchanged'
    );

    await user.clear(name);
    await user.type(name, 'Volunteer');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(roleService.updateRole).toHaveBeenCalledWith('member-role', expect.objectContaining({ name: 'Volunteer' }))
    );
    expect(vi.mocked(roleService.updateRole).mock.calls[0]?.[1]).not.toHaveProperty('slug');
  });

  it('keeps other system-position names fixed', async () => {
    const user = userEvent.setup();
    vi.mocked(roleService.getRoles).mockResolvedValue([fixedSystemRole]);
    renderWithRouter(<RoleManagementPage />);

    await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));

    expect(screen.getByLabelText(/^Role Name/)).toBeDisabled();
    expect(screen.getByText(/only the description and permissions/i)).toBeInTheDocument();
  });

  // W05-5: a new name may not repeat another position's, but pairs that already
  // did are left and marked so an administrator can tell them apart.
  it('marks positions that share a name, and only those', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([
      { ...role, id: 'a', name: 'Report Reader', slug: 'report_reader' },
      { ...role, id: 'b', name: 'report reader ', slug: 'report_reader_2' },
      { ...role, id: 'c', name: 'Driver', slug: 'driver' },
    ]);
    renderWithRouter(<RoleManagementPage />);

    expect(await screen.findAllByText('Same name as another position')).toHaveLength(2);
    expect(screen.getByText('report_reader_2')).toBeInTheDocument();
    expect(screen.queryByText('driver')).not.toBeInTheDocument();
  });

  describe('position grant review', () => {
    const coordinator = {
      ...fixedSystemRole,
      id: 'coordinator-role',
      name: 'Membership Coordinator',
      slug: 'membership_coordinator',
    };
    const retiredChair = {
      ...fixedSystemRole,
      id: 'chair-role',
      name: 'Membership Committee Chair',
      slug: 'membership_committee_chair',
    };

    it.each([
      { permissions: ['inventory.check_submit'], missing: 'storefront.view, storefront.order' },
      { permissions: ['inventory.check_submit', 'storefront.view'], missing: 'storefront.order' },
    ])('lists only the member grants not held: $missing', async ({ permissions, missing }) => {
      vi.mocked(roleService.getRoles).mockResolvedValue([{ ...memberRole, name: 'Volunteer', permissions }]);
      renderWithRouter(<RoleManagementPage />);

      const notice = await screen.findByRole('region', { name: 'Review position permissions' });
      expect(notice).toHaveTextContent('The omissions may be intentional.');
      expect(within(notice).getByRole('listitem')).toHaveTextContent(`Volunteer: ${missing}`);
      expect(notice.textContent?.match(/(?:storefront|inventory)\.[a-z_]+/g)).toEqual(missing.split(', '));
    });

    it('shows missing system coordinator grants and opens the editor without writing', async () => {
      const user = userEvent.setup();
      vi.mocked(roleService.getRoles).mockResolvedValue([coordinator]);
      renderWithRouter(<RoleManagementPage />);

      const notice = await screen.findByRole('region', { name: 'Review position permissions' });
      expect(notice).toHaveTextContent('Membership Coordinator: storefront.view, storefront.order, training.configure');
      await user.click(within(notice).getByRole('button', { name: 'Review permissions for Membership Coordinator' }));

      expect(screen.getByRole('dialog', { name: 'Edit Role: Membership Coordinator' })).toBeInTheDocument();
      expect(roleService.updateRole).not.toHaveBeenCalled();
    });

    it('restores focus to the position edit button when saving removes the review notice', async () => {
      const user = userEvent.setup();
      const existingGrants = ['storefront.view', 'storefront.order'];
      const updatedCoordinator = { ...coordinator, permissions: [...existingGrants, 'training.configure'] };
      vi.mocked(roleService.getRoles)
        .mockResolvedValueOnce([{ ...coordinator, permissions: existingGrants }])
        .mockResolvedValue([updatedCoordinator]);
      vi.mocked(roleService.updateRole).mockResolvedValueOnce(updatedCoordinator);
      vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue([
        {
          category: 'training',
          permissions: [{ name: 'training.configure', description: 'Configure training', category: 'training' }],
        },
      ]);
      renderWithRouter(<RoleManagementPage />);

      const review = await screen.findByRole('button', { name: 'Review permissions for Membership Coordinator' });
      review.focus();
      await user.keyboard('{Enter}');
      const dialog = screen.getByRole('dialog', { name: 'Edit Role: Membership Coordinator' });
      await user.click(within(dialog).getByRole('checkbox', { name: /^training\.configure/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

      await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Membership Coordinator' })).toHaveFocus());
      expect(dialog).not.toBeInTheDocument();
      expect(review).not.toBeInTheDocument();
    });

    it.each([
      { memberGrants: ['storefront.*'], coordinatorGrants: ['*'] },
      {
        memberGrants: ['storefront.view', 'storefront.order'],
        coordinatorGrants: ['storefront.*', 'training.*'],
      },
    ])(
      'does not warn when exact grants or wildcards cover the defaults',
      async ({ memberGrants, coordinatorGrants }) => {
        vi.mocked(roleService.getRoles).mockResolvedValue([
          { ...memberRole, permissions: memberGrants },
          { ...coordinator, permissions: coordinatorGrants },
        ]);
        renderWithRouter(<RoleManagementPage />);

        expect(await screen.findByRole('button', { name: 'Edit Membership Coordinator' })).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Review position permissions' })).not.toBeInTheDocument();
      }
    );

    it('does not warn about grants on unrelated or department-created positions', async () => {
      vi.mocked(roleService.getRoles).mockResolvedValue([
        fixedSystemRole,
        { ...memberRole, is_system: false },
        { ...coordinator, is_system: false },
      ]);
      renderWithRouter(<RoleManagementPage />);

      expect(await screen.findByRole('button', { name: 'Edit Membership Coordinator' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Review position permissions' })).not.toBeInTheDocument();
    });

    it('identifies the retired system chair and the existing coordinator with their holder counts', async () => {
      vi.mocked(roleService.getRoles).mockResolvedValue([
        { ...retiredChair, user_count: 1 },
        { ...coordinator, is_system: false, user_count: 3 },
      ]);
      renderWithRouter(<RoleManagementPage />);

      const notice = await screen.findByRole('region', { name: 'Review two membership positions' });
      expect(notice).toHaveTextContent('Membership Committee Chair (membership_committee_chair): 1 member');
      expect(notice).toHaveTextContent('Membership Coordinator (membership_coordinator): 3 members');
      expect(notice).toHaveTextContent('Review both positions’ permissions and member assignments');
    });

    it.each([
      [retiredChair, { ...coordinator, slug: 'membership_coordinator_2' }],
      [{ ...retiredChair, is_system: false }, coordinator],
    ])('does not warn about a collision without both exact slugs and a system chair', async (chair, otherPosition) => {
      vi.mocked(roleService.getRoles).mockResolvedValue([chair, otherPosition]);
      renderWithRouter(<RoleManagementPage />);

      expect(await screen.findByRole('button', { name: 'Edit Membership Committee Chair' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Review two membership positions' })).not.toBeInTheDocument();
    });
  });

  // ORU-7c: the member position is held by everyone, so changing its grants
  // asks first and names how many members it reaches.
  describe('changing the baseline member position', () => {
    const permissionCategories = [
      {
        category: 'events',
        permissions: [
          { name: 'events.view', description: 'View events', category: 'events' },
          { name: 'events.manage', description: 'Manage events', category: 'events' },
        ],
      },
    ];

    beforeEach(() => {
      vi.mocked(roleService.getRoles).mockReset();
      vi.mocked(roleService.getRoles).mockResolvedValue([{ ...memberRole, user_count: 42 }]);
      vi.mocked(roleService.getPermissionsByCategory).mockReset();
      vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue(permissionCategories);
      vi.mocked(roleService.updateRole).mockReset();
      vi.mocked(roleService.updateRole).mockResolvedValue(memberRole);
    });

    it('names the member count before granting, and saves only on confirm', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));
      await user.click(screen.getByRole('checkbox', { name: /Manage events/ }));
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      const confirmDialog = await screen.findByRole('dialog', { name: /Change permissions for every member/ });
      expect(confirmDialog).toHaveTextContent('every member (42 members)');
      expect(confirmDialog).toHaveTextContent('grants events.manage');
      expect(roleService.updateRole).not.toHaveBeenCalled();

      await user.click(within(confirmDialog).getByRole('button', { name: 'Apply to 42 members' }));
      await waitFor(() =>
        expect(roleService.updateRole).toHaveBeenCalledWith(
          'member-role',
          expect.objectContaining({ permissions: ['events.view', 'events.manage'] })
        )
      );
    });

    it('says "1 member" when one person holds the position', async () => {
      vi.mocked(roleService.getRoles).mockResolvedValue([{ ...memberRole, user_count: 1 }]);
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));
      await user.click(screen.getByRole('checkbox', { name: /Manage events/ }));
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      expect(await screen.findByRole('button', { name: 'Apply to 1 member' })).toBeInTheDocument();
    });

    it('does not save when the officer keeps editing', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));
      await user.click(screen.getByRole('checkbox', { name: /View events/ }));
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      const confirmDialog = await screen.findByRole('dialog', { name: /Change permissions for every member/ });
      expect(confirmDialog).toHaveTextContent('removes events.view');
      await user.click(within(confirmDialog).getByRole('button', { name: 'Keep editing' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: /Change permissions for every member/ })).not.toBeInTheDocument()
      );
      expect(roleService.updateRole).not.toHaveBeenCalled();
    });

    it('does not ask when the change is not a permission change', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));
      await user.type(screen.getByLabelText('Description'), ' updated');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      await waitFor(() => expect(roleService.updateRole).toHaveBeenCalled());
      expect(screen.queryByRole('dialog', { name: /Change permissions for every member/ })).not.toBeInTheDocument();
    });
  });

  // W05: the save error was rendered on the page behind the dialog, so a
  // refused save looked like a button that did nothing.
  describe('errors while the dialog is open', () => {
    beforeEach(() => {
      vi.mocked(roleService.createRole).mockReset();
      vi.mocked(roleService.createRole).mockResolvedValue({ ...role, id: 'role-2', name: 'Report Reader' });
    });

    // Forms review F-3: the refusal now sits under the name field and takes
    // focus there, rather than in an alert at the top of a long dialog.
    it('refuses an empty name under the field without calling the server', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));
      await user.click(screen.getByRole('button', { name: 'Create Role' }));

      const name = screen.getByRole('textbox', { name: 'Role Name' });
      expect(name).toHaveAccessibleDescription('Give the role a name.');
      expect(name).toHaveAttribute('aria-invalid', 'true');
      expect(name).toHaveAttribute('aria-required', 'true');
      await waitFor(() => expect(name).toHaveFocus());
      expect(roleService.createRole).not.toHaveBeenCalled();
    });

    it('puts a 422 on the field it names and creates nothing', async () => {
      const user = userEvent.setup();
      vi.mocked(roleService.createRole).mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
      });
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));
      // Enter submits: the dialog is a real form (forms review F-7).
      await user.type(screen.getByLabelText(/^Role Name/), 'Report Reader{Enter}');

      const name = await screen.findByRole('textbox', { description: 'Value is too long.' });
      expect(name).toHaveAccessibleName('Role Name');
      expect(name).toHaveAttribute('aria-invalid', 'true');
      expect(name).toHaveAttribute('maxLength', '100');
      expect(screen.getByRole('dialog', { name: 'Create New Role' })).toBeInTheDocument();
      expect(screen.queryByText(/name: Value/)).not.toBeInTheDocument();
    });

    it('asks before Escape discards a half-filled role', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));
      await user.type(screen.getByLabelText(/^Role Name/), 'Report Reader');
      await user.keyboard('{Escape}');

      await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
      expect(screen.getByLabelText(/^Role Name/)).toHaveValue('Report Reader');
    });

    it('shows a refused save inside the dialog, once', async () => {
      const user = userEvent.setup();
      vi.mocked(roleService.createRole).mockRejectedValueOnce(
        new Error('You cannot grant a role permissions beyond your own (offending permission: *).')
      );
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));
      await user.type(screen.getByLabelText(/^Role Name/), 'Report Reader');
      await user.click(screen.getByRole('button', { name: 'Create Role' }));

      const dialog = screen.getByRole('dialog');
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(/beyond your own/);
      expect(screen.getAllByText(/beyond your own/)).toHaveLength(1);
    });
  });

  describe('the name sent', () => {
    beforeEach(() => {
      vi.mocked(roleService.createRole).mockReset();
      vi.mocked(roleService.createRole).mockResolvedValue({ ...role, id: 'role-2', name: 'Report Reader' });
      vi.mocked(roleService.updateRole).mockReset();
      vi.mocked(roleService.updateRole).mockResolvedValue(role);
    });

    it('trims the name of a new role', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));
      await user.type(screen.getByLabelText(/^Role Name/), '  Report Reader  ');
      await user.click(screen.getByRole('button', { name: 'Create Role' }));

      await waitFor(() => expect(roleService.createRole).toHaveBeenCalledTimes(1));
      expect(roleService.createRole).toHaveBeenCalledWith(expect.objectContaining({ name: 'Report Reader' }));
    });

    it('creates an office by default, and a committee when asked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));
      await user.type(screen.getByLabelText(/^Role Name/), 'Bingo Night Crew');
      expect(screen.getByRole('radio', { name: /^Office/ })).toBeChecked();
      await user.click(screen.getByRole('radio', { name: /^Committee/ }));
      await user.click(screen.getByRole('button', { name: 'Create Role' }));

      await waitFor(() => expect(roleService.createRole).toHaveBeenCalledTimes(1));
      expect(roleService.createRole).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Bingo Night Crew', kind: 'committee' })
      );
    });

    it('does not resend an unchanged name that only gained surrounding spaces', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RoleManagementPage />);

      await user.click(await screen.findByRole('button', { name: /^Edit\b/ }));
      await user.type(screen.getByLabelText(/^Role Name/), '  ');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      await waitFor(() => expect(roleService.updateRole).toHaveBeenCalledTimes(1));
      expect(vi.mocked(roleService.updateRole).mock.calls[0]?.[1]).toMatchObject({ name: undefined });
    });
  });

  it('does not describe priority as authority', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RoleManagementPage />);

    await user.click(await screen.findByRole('button', { name: 'Create Custom Role' }));

    expect(screen.getByText(/It grants no permissions/)).toBeInTheDocument();
    expect(screen.queryByText(/more authority/)).not.toBeInTheDocument();
  });

  it('shows each permission by its full name, not its last segment', async () => {
    renderWithRouter(<RoleManagementPage />);

    expect(await screen.findByText('events.view')).toBeInTheDocument();
  });
});

describe('RoleManagementPage deleting a role', () => {
  beforeEach(() => {
    vi.mocked(roleService.getRoles).mockReset();
    vi.mocked(roleService.getRoles).mockResolvedValue([{ ...role, user_count: 4 }]);
    vi.mocked(roleService.getPermissionsByCategory).mockReset();
    vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue([]);
    vi.mocked(roleService.deleteRole).mockReset();
  });

  it('says how many members hold the role, and deletes nothing when kept', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RoleManagementPage />);

    await user.click(await screen.findByRole('button', { name: /^Delete\b/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('4 members hold it and will lose its permissions.');
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(roleService.deleteRole).not.toHaveBeenCalled();
  });

  it('sends one delete while the first is in flight', async () => {
    vi.mocked(roleService.deleteRole).mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderWithRouter(<RoleManagementPage />);

    const remove = await screen.findByRole('button', { name: /^Delete\b/ });
    await user.click(remove);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await user.click(remove);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(roleService.deleteRole).toHaveBeenCalledTimes(1);
  });
});

describe('RoleManagementPage — positions that mirror a rank', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue([]);
  });

  // The member screens leave these positions out, so this page — where their
  // stored grants are edited — is where an administrator learns why.
  it('marks the mirror, and only the mirror', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([
      memberRole,
      { ...fixedSystemRole, id: 'captain-role', name: 'Captain', slug: 'captain', mirrors_rank: true },
    ]);
    renderWithRouter(<RoleManagementPage />);

    expect(await screen.findByText('Mirrors a rank')).toBeInTheDocument();
    expect(screen.getAllByText('Mirrors a rank')).toHaveLength(1);
    expect(screen.getByText(/Members get the Captain rank’s access from their Rank field/)).toBeInTheDocument();
  });
});

// Setup's Manage box stores a module wildcard (`events.*`), and the IT Manager
// holds `*`. The editor ticked a box only for an exact name, so such a
// position opened with its boxes empty, and unticking them left the wildcard
// — and the access — in place.
describe('RoleManagementPage — wildcard grants', () => {
  const eventsCategory = {
    category: 'events',
    permissions: [
      { name: 'events.view', description: 'View events', category: 'events' },
      { name: 'events.manage', description: 'Manage events', category: 'events' },
      { name: 'events.check_in', description: 'Check members in', category: 'events' },
    ],
  };
  const lieutenant = {
    ...role,
    id: 'lieutenant-role',
    name: 'Lieutenant',
    slug: 'lieutenant',
    permissions: ['events.*', 'training.view'],
  };
  const itManager = {
    ...role,
    id: 'it-role',
    name: 'IT Manager',
    slug: 'it_manager',
    is_system: true,
    permissions: ['*'],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(roleService.updateRole).mockReset();
    vi.mocked(roleService.updateRole).mockResolvedValue(lieutenant);
    vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue([eventsCategory]);
  });

  const openEditor = async (name: string) => {
    const user = userEvent.setup();
    renderWithRouter(<RoleManagementPage />);
    await user.click(await screen.findByRole('button', { name: `Edit ${name}` }));
    return user;
  };

  it('shows a module wildcard as every box in that module ticked', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([lieutenant]);
    await openEditor('Lieutenant');

    for (const name of ['events.view', 'events.manage', 'events.check_in']) {
      expect(screen.getByRole('checkbox', { name: new RegExp(`^${name.replace('.', '\\.')}`) })).toBeChecked();
    }
  });

  it('replaces the wildcard with the rest of the module when one box is unticked', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([lieutenant]);
    const user = await openEditor('Lieutenant');

    await user.click(screen.getByRole('checkbox', { name: /^events\.manage/ }));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(roleService.updateRole).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(roleService.updateRole).mock.calls[0]?.[1] as { permissions: string[] };
    expect([...sent.permissions].sort()).toEqual(['events.check_in', 'events.view', 'training.view']);
  });

  it('removes the wildcard when the whole module is unticked', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([lieutenant]);
    const user = await openEditor('Lieutenant');

    await user.click(screen.getByRole('checkbox', { name: /^events$/i }));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(roleService.updateRole).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(roleService.updateRole).mock.calls[0]?.[1] as { permissions: string[] };
    expect(sent.permissions).toEqual(['training.view']);
  });

  it('shows every permission held, and locked, for a position holding all of them', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([itManager]);
    await openEditor('IT Manager');

    expect(screen.getByText(/holds every permission/i)).toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: /^events\.manage/ });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
  });
});

describe('RoleManagementPage — what editing a rank mirror changes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(roleService.getPermissionsByCategory).mockResolvedValue([]);
  });

  // A member's rank access comes from the built-in rank list
  // (get_rank_default_permissions), not from this stored position, so
  // "edit its permissions here" promised a change that never reached them.
  it('does not say that editing the position changes what the rank grants', async () => {
    vi.mocked(roleService.getRoles).mockResolvedValue([
      { ...fixedSystemRole, id: 'captain-role', name: 'Captain', slug: 'captain', mirrors_rank: true },
    ]);
    renderWithRouter(<RoleManagementPage />);

    expect(await screen.findByText('Mirrors a rank')).toBeInTheDocument();
    expect(screen.queryByText(/edit its permissions here/)).not.toBeInTheDocument();
    expect(screen.getByText(/Editing it here does not change what the Captain rank grants/)).toBeInTheDocument();
  });
});
