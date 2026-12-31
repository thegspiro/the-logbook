import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { organizationService } from '../../services/api';
import api from '../../services/apiClient';
import { renderWithRouter } from '../../test/utils';
import { SideNavigation } from './SideNavigation';
import { TopNavigation } from './TopNavigation';

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: () => false }),
}));

vi.mock('../../hooks/useNotificationCount', () => ({
  useNotificationCountStore: (selector: (s: { unreadCount: number }) => unknown) => selector({ unreadCount: 0 }),
}));

const sideMenu = () => within(screen.getByRole('navigation', { name: 'Side navigation' }));
// Both layouts name their landmark "Main navigation"; the side one is drawn first.
const topBar = () => within(screen.getAllByRole('navigation', { name: 'Main navigation' })[1] ?? document.body);

describe('Notifications navigation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('removes the sidebar entry and top bar link as soon as the module is saved off', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { configured: true, enabled_modules: ['members', 'notifications'] },
    });
    vi.spyOn(api, 'patch').mockResolvedValue({
      data: { configured: true, enabled_modules: ['members'] },
    });
    renderWithRouter(
      <>
        <SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
        <TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />
      </>
    );

    await waitFor(() => expect(sideMenu().queryByRole('link', { name: 'Shift Scheduling' })).not.toBeInTheDocument());
    expect(sideMenu().getByRole('link', { name: 'Notifications' })).toBeInTheDocument();
    expect(topBar().getByRole('link', { name: 'Notifications' })).toHaveAttribute('href', '/notifications?tab=inbox');

    await act(async () => {
      await organizationService.updateModuleSettings({ notifications: false });
    });

    expect(screen.queryByRole('link', { name: 'Notifications' })).not.toBeInTheDocument();
  });
});
