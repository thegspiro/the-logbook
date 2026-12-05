import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetRoleOptions = vi.fn();
const mockGetPermissions = vi.fn();

vi.mock('../../services/api', () => ({
  documentsService: {
    getFolderRoleOptions: (...a: unknown[]) => mockGetRoleOptions(...a) as unknown,
  },
  roleService: {
    getPermissionsByCategory: (...a: unknown[]) => mockGetPermissions(...a) as unknown,
  },
}));

import { FolderAccessFields } from './FolderAccessFields';
import { EMPTY_FOLDER_ACCESS } from './folderAccess';

const categories = [
  {
    category: 'inventory',
    permissions: [{ name: 'inventory.manage', description: 'Manage inventory', category: 'inventory' }],
  },
];

const renderFields = () =>
  render(<FolderAccessFields value={EMPTY_FOLDER_ACCESS} onChange={vi.fn()} idPrefix="test" />);

describe('FolderAccessFields permissions list', () => {
  beforeEach(() => {
    mockGetRoleOptions.mockReset();
    mockGetPermissions.mockReset();
    mockGetRoleOptions.mockResolvedValue([]);
    mockGetPermissions.mockResolvedValue(categories);
  });

  it('lists the permissions it loaded', async () => {
    renderFields();

    expect(await screen.findByText('Manage inventory')).toBeInTheDocument();
  });

  it('reports a failed load with a way to try again, not as an empty filter result', async () => {
    const user = userEvent.setup();
    mockGetPermissions.mockRejectedValueOnce(new Error('Network Error'));
    renderFields();

    expect(await screen.findByRole('alert')).toHaveTextContent(/permissions/i);
    expect(screen.queryByText('No permissions match.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Manage inventory')).toBeInTheDocument();
    expect(mockGetPermissions).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
