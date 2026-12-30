/**
 * A budget owner's Finance rows appear only once the server has said they own
 * a line. Opened straight at one of those pages, the menu must still open the
 * group that holds it, or nothing in the menu shows where the member is.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';

const mockScrollOverflow = vi.fn();

vi.mock('../../hooks/useScrollOverflow', () => ({
  useScrollOverflow: () => mockScrollOverflow() as { canScrollUp: boolean; canScrollDown: boolean },
}));

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { checkPermission: (p: string) => boolean }) => unknown) => {
    const state = { checkPermission: () => true };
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

const budgets = vi.hoisted(() => ({ owns: false, setOwns: (_owns: boolean): void => undefined }));

vi.mock('../../modules/finance/hooks/useOwnsBudgets', async (importOriginal) => {
  const { useState } = await import('react');
  return {
    ...(await importOriginal<object>()),
    useOwnsBudgets: () => {
      const [owns, setOwns] = useState(budgets.owns);
      budgets.setOwns = setOwns;
      return owns;
    },
    usePlansNextYear: () => false,
  };
});

import { SideNavigation } from './SideNavigation';

describe('side navigation — a group whose rows arrive late', () => {
  beforeEach(() => {
    mockScrollOverflow.mockReset();
    mockScrollOverflow.mockReturnValue({ canScrollUp: false, canScrollDown: false });
  });

  it('opens Finance when My Budgets appears after the page did', async () => {
    window.history.pushState({}, '', '/finance/my-budgets');
    renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
    const finance = screen.getByRole('button', { name: 'Finance' });
    expect(finance).toHaveAttribute('aria-expanded', 'false');

    act(() => budgets.setOwns(true));

    await waitFor(() => expect(finance).toHaveAttribute('aria-expanded', 'true'));
    expect(screen.getByRole('button', { name: 'My Budgets' })).toBeInTheDocument();
  });
});
