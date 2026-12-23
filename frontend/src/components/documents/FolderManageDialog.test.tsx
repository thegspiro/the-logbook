import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DocumentFolder } from '../../services/api';

const mockUpdateFolder = vi.fn();
const mockDeleteFolder = vi.fn();
const mockGetFolders = vi.fn();
const mockGetRoleOptions = vi.fn();
const mockGetPermissions = vi.fn();
const mockGetUsers = vi.fn();
const auth = vi.hoisted(() => ({ permissions: ['documents.manage'] }));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ user: auth }),
}));

vi.mock('../../services/api', () => ({
  documentsService: {
    updateFolder: (...a: unknown[]) => mockUpdateFolder(...a) as unknown,
    deleteFolder: (...a: unknown[]) => mockDeleteFolder(...a) as unknown,
    getFolders: (...a: unknown[]) => mockGetFolders(...a) as unknown,
    getFolderRoleOptions: (...a: unknown[]) => mockGetRoleOptions(...a) as unknown,
  },
  userService: {
    getUsers: (...a: unknown[]) => mockGetUsers(...a) as unknown,
  },
  roleService: {
    getPermissionsByCategory: (...a: unknown[]) => mockGetPermissions(...a) as unknown,
  },
}));

import { ConfirmProvider } from '../../contexts/ConfirmContext';
import { FolderManageDialog } from './FolderManageDialog';

const folder = (overrides: Partial<DocumentFolder> = {}): DocumentFolder => ({
  id: 'f-1',
  organization_id: 'org-1',
  name: 'SOPs',
  description: 'Standard operating procedures',
  color: '#3B82F6',
  icon: 'folder',
  document_count: 4,
  visibility: 'organization',
  allowed_roles: null,
  is_system: false,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  ...overrides,
});

const sibling = folder({ id: 'f-2', name: 'Policies', description: '' });

const onChanged = vi.fn();

const renderDialog = (target: DocumentFolder) =>
  render(
    <ConfirmProvider>
      <FolderManageDialog folder={target} onClose={vi.fn()} onChanged={onChanged} />
    </ConfirmProvider>
  );

describe('FolderManageDialog — an owner-only folder', () => {
  const personal = folder({ name: 'Doe, Pat', visibility: 'owner', owner_user_id: 'gone' });

  beforeEach(() => {
    mockUpdateFolder.mockReset();
    mockUpdateFolder.mockResolvedValue({});
    mockGetFolders.mockReset();
    mockGetFolders.mockResolvedValue({ folders: [], total: 0, skip: 0, limit: 100 });
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([{ id: 'u-2', username: 'sreyes', first_name: 'Sam', last_name: 'Reyes' }]);
    auth.permissions = ['*'];
  });

  it('lets a full administrator give it a new owner', async () => {
    const user = userEvent.setup();
    renderDialog(personal);

    await screen.findByRole('option', { name: /Reyes/ });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Owner' }), 'u-2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith('f-1', expect.objectContaining({ owner_user_id: 'u-2' }))
    );
  });

  it('sends no owner when it was not changed', async () => {
    const user = userEvent.setup();
    renderDialog(personal);

    await screen.findByRole('option', { name: 'No current member' });
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdateFolder).toHaveBeenCalled());
    expect(mockUpdateFolder.mock.calls[0]?.[1]).not.toHaveProperty('owner_user_id');
  });

  it('offers a document manager no owner to change', () => {
    auth.permissions = ['documents.manage'];
    renderDialog(personal);

    expect(screen.queryByRole('combobox', { name: 'Owner' })).not.toBeInTheDocument();
    expect(mockGetUsers).not.toHaveBeenCalled();
  });
});

describe('FolderManageDialog', () => {
  beforeEach(() => {
    mockUpdateFolder.mockReset();
    mockDeleteFolder.mockReset();
    mockGetFolders.mockReset();
    mockGetRoleOptions.mockReset();
    mockGetPermissions.mockReset();
    onChanged.mockReset();
    mockGetPermissions.mockResolvedValue([
      {
        category: 'inventory',
        permissions: [
          { name: 'inventory.view', description: 'View inventory', category: 'inventory' },
          { name: 'inventory.manage', description: 'Manage inventory', category: 'inventory' },
        ],
      },
      {
        category: 'finance',
        permissions: [{ name: 'finance.view', description: 'View finances', category: 'finance' }],
      },
    ]);
    mockUpdateFolder.mockResolvedValue({});
    mockDeleteFolder.mockResolvedValue(undefined);
    mockGetRoleOptions.mockResolvedValue([
      { id: 'pos-captain', slug: 'captain', name: 'Captain' },
      { id: 'pos-lieutenant', slug: 'lieutenant', name: 'Lieutenant' },
    ]);
    mockGetFolders.mockImplementation((params: { parent_id?: string }) =>
      Promise.resolve(
        params.parent_id === 'f-1'
          ? { folders: [], total: 2, skip: 0, limit: 1 }
          : { folders: [folder(), sibling], total: 2, skip: 0, limit: 100 }
      )
    );
  });

  it('renames and restricts to specific roles, sending every field it owns', async () => {
    const user = userEvent.setup();
    renderDialog(folder());

    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Operating Procedures');
    await user.clear(screen.getByLabelText('Description'));
    await user.click(screen.getByRole('radio', { name: 'Specific positions' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(await screen.findByRole('checkbox', { name: 'Captain' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith('f-1', {
        name: 'Operating Procedures',
        description: null,
        visibility: 'organization',
        allowed_roles: ['pos-captain'],
        required_permissions: null,
      })
    );
    expect(onChanged).toHaveBeenCalledWith('saved');
  });

  it('clears the role list when set back to Organization, and offers Leadership', async () => {
    const user = userEvent.setup();
    renderDialog(folder({ allowed_roles: ['pos-captain'] }));

    expect(screen.getByRole('radio', { name: 'Specific positions' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Leadership' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith(
        'f-1',
        expect.objectContaining({ visibility: 'leadership', allowed_roles: null })
      )
    );
  });

  it('moves into another folder, never offering the folder itself', async () => {
    const user = userEvent.setup();
    renderDialog(folder());

    const move = screen.getByRole('region', { name: 'Move' });
    await within(move).findByRole('button', { name: 'Policies' });
    expect(within(move).queryByRole('button', { name: 'SOPs' })).not.toBeInTheDocument();
    expect(within(move).getByRole('button', { name: 'Move here' })).toBeDisabled();

    await user.click(within(move).getByRole('button', { name: 'Policies' }));
    await user.click(within(move).getByRole('button', { name: 'Move here' }));
    expect(screen.getByText(/Will move to “Policies” when you save/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith('f-1', expect.objectContaining({ parent_id: 'f-2' }))
    );
  });

  // App review B8 pass 7, DOC2-20: a failed load in the Move browser read
  // "No folders here.", so a manager thought there was nowhere to move it.
  it('says the destinations could not be loaded instead of that there are none', async () => {
    mockGetFolders.mockImplementation((params: { parent_id?: string }) =>
      params.parent_id
        ? Promise.resolve({ folders: [], total: 2, skip: 0, limit: 1 })
        : Promise.reject(new Error('down'))
    );
    renderDialog(folder());

    const move = screen.getByRole('region', { name: 'Move' });
    expect(await within(move).findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(within(move).queryByText('No folders here.')).not.toBeInTheDocument();
  });

  it('says what a delete removes, and Keep it removes nothing', async () => {
    const user = userEvent.setup();
    renderDialog(folder());

    await user.click(screen.getByRole('button', { name: 'Delete folder…' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete “SOPs”?' });
    expect(within(confirm).getByText('4 documents directly in it')).toBeInTheDocument();
    expect(within(confirm).getByText('2 subfolders, with everything inside them')).toBeInTheDocument();

    await user.click(within(confirm).getByRole('button', { name: 'Keep it' }));
    expect(mockDeleteFolder).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete folder…' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Delete “SOPs”?' })).getByRole('button', {
        name: 'Delete folder and contents',
      })
    );
    await waitFor(() => expect(mockDeleteFolder).toHaveBeenCalledWith('f-1'));
    expect(onChanged).toHaveBeenCalledWith('deleted');
  });

  it('offers a system folder no rename, move or delete', async () => {
    const user = userEvent.setup();
    renderDialog(folder({ name: 'Member Files', is_system: true }));

    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByText(/keeps its name and place, and cannot be deleted/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete folder…' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Leadership' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpdateFolder).toHaveBeenCalledTimes(1));
    const payload = mockUpdateFolder.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('name');
    expect(payload).not.toHaveProperty('parent_id');
    expect(payload).toMatchObject({ visibility: 'leadership' });
  });

  it('requires a permission on a custom folder, and clears it again', async () => {
    const user = userEvent.setup();
    renderDialog(folder({ required_permissions: ['finance.view'] }));

    await user.type(screen.getByRole('searchbox', { name: 'Filter permissions' }), 'inventory');
    expect(screen.queryByRole('checkbox', { name: /View finances/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('checkbox', { name: /Manage inventory/ }));
    await user.clear(screen.getByRole('searchbox', { name: 'Filter permissions' }));
    await user.click(screen.getByRole('checkbox', { name: /View finances/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith(
        'f-1',
        expect.objectContaining({ required_permissions: ['inventory.manage'] })
      )
    );

    mockUpdateFolder.mockClear();
    await user.click(screen.getByRole('checkbox', { name: /Manage inventory/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith('f-1', expect.objectContaining({ required_permissions: null }))
    );
  });

  it('shows a built-in folder its module rights and never sends them', async () => {
    const user = userEvent.setup();
    renderDialog(folder({ name: 'Finance', is_system: true, required_permissions: ['finance.view'] }));

    expect(await screen.findByText('View finances')).toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: 'Filter permissions' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Specific positions' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Captain' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdateFolder).toHaveBeenCalledTimes(1));
    const payload = mockUpdateFolder.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('required_permissions');
    expect(payload).toMatchObject({ allowed_roles: ['pos-captain'] });
  });

  it('describes a personal folder as fixed and sends no access fields', async () => {
    const user = userEvent.setup();
    renderDialog(folder({ name: 'Smith, John', visibility: 'owner' }));

    expect(screen.getByText(/only its owner and full administrators open it/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdateFolder).toHaveBeenCalledTimes(1));
    const payload = mockUpdateFolder.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('visibility');
    expect(payload).not.toHaveProperty('required_permissions');
  });

  it('drops a position that no longer exists, and says so', async () => {
    const user = userEvent.setup();
    renderDialog(folder({ allowed_roles: ['pos-captain', 'quartermaster'] }));

    expect(await screen.findByText(/A position this folder listed no longer exists/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdateFolder).toHaveBeenCalledWith('f-1', expect.objectContaining({ allowed_roles: ['pos-captain'] }))
    );
  });

  it('keeps every entry when the positions cannot be loaded', async () => {
    mockGetRoleOptions.mockRejectedValue(new Error('offline'));
    renderDialog(folder({ allowed_roles: ['pos-captain', 'quartermaster'] }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/positions/i);
    expect(screen.queryByText(/no longer exists/)).not.toBeInTheDocument();
  });

  describe('a folder only full administrators could open', () => {
    const adminOnly = {
      response: { status: 400, data: { detail: 'No active member could open this folder', code: 'LB-DOC-001' } },
    };

    beforeEach(() => {
      mockUpdateFolder.mockReset();
      mockUpdateFolder.mockRejectedValueOnce(adminOnly).mockResolvedValue({});
    });

    it('asks, and saves again confirmed when told to', async () => {
      const user = userEvent.setup();
      renderDialog(folder());

      await user.click(screen.getByRole('radio', { name: 'Leadership' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      const ask = await screen.findByRole('dialog', { name: 'Only full administrators could open this folder' });
      await user.click(within(ask).getByRole('button', { name: 'Save for administrators only' }));

      await waitFor(() => expect(mockUpdateFolder).toHaveBeenCalledTimes(2));
      expect(mockUpdateFolder).toHaveBeenLastCalledWith(
        'f-1',
        expect.objectContaining({ visibility: 'leadership', confirm_admin_only: true })
      );
      expect(onChanged).toHaveBeenCalledWith('saved');
    });

    it('saves nothing when sent back to change it', async () => {
      const user = userEvent.setup();
      renderDialog(folder());

      await user.click(screen.getByRole('button', { name: 'Save' }));
      await user.click(await screen.findByRole('button', { name: 'Go back and change it' }));

      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
      expect(mockUpdateFolder).toHaveBeenCalledTimes(1);
      expect(onChanged).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('shows the server’s reason when a save is refused', async () => {
    const user = userEvent.setup();
    mockUpdateFolder.mockRejectedValue(new Error('These settings would shut you out of this folder.'));
    renderDialog(folder());

    await user.click(screen.getByRole('radio', { name: 'Leadership' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('shut you out');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('lists the folders past the first hundred in Move', async () => {
    const many = Array.from({ length: 101 }, (_, i) => folder({ id: `m-${i}`, name: `Folder ${i}` }));
    mockGetFolders.mockImplementation((params: { skip?: number }) =>
      Promise.resolve({
        folders: params.skip ? many.slice(100) : many.slice(0, 100),
        total: 101,
        skip: params.skip ?? 0,
        limit: 100,
      })
    );
    const user = userEvent.setup();
    renderDialog(folder());

    await screen.findByRole('button', { name: 'Folder 99' });
    expect(screen.queryByRole('button', { name: 'Folder 100' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more folders' }));

    expect(await screen.findByRole('button', { name: 'Folder 100' })).toBeInTheDocument();
    expect(mockGetFolders).toHaveBeenLastCalledWith({ skip: 100, limit: 100 });
    expect(screen.queryByRole('button', { name: 'Show more folders' })).not.toBeInTheDocument();
  });

  it('asks before Cancel drops a change, and not when nothing changed', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <FolderManageDialog folder={folder()} onClose={onClose} onChanged={onChanged} />
      </ConfirmProvider>
    );

    await user.type(screen.getByLabelText('Description'), ' for engine crews');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));

    await user.clear(screen.getByLabelText('Description'));
    await user.type(screen.getByLabelText('Description'), 'Standard operating procedures');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
