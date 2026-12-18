/**
 * The member directory (`/members`) and the events calendar (`/events`) own
 * URL prefixes that the administration pages live under. On an administration
 * page only its own entry is current: marking the directory or the calendar
 * as well lit two entries red at once and told a screen reader the user was on
 * two pages.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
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

import { SideNavigation } from './SideNavigation';

const renderAt = (path: string) => {
  window.history.pushState({}, '', path);
  return renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);
};

describe('side navigation — administration pages under /members and /events', () => {
  beforeEach(() => {
    mockScrollOverflow.mockReset();
    mockScrollOverflow.mockReturnValue({ canScrollUp: false, canScrollDown: false });
  });

  const currentLabels = () =>
    screen
      .getAllByRole('button')
      .filter((entry) => entry.getAttribute('aria-current') === 'page')
      .map((entry) => entry.textContent?.trim() ?? '');

  it('marks only Members Administration current on its page', () => {
    renderAt('/members/admin');

    expect(currentLabels()).toEqual(['Members Administration']);
  });

  it('marks only Events Administration current on its page', () => {
    renderAt('/events/admin');

    expect(currentLabels()).toEqual(['Events Administration']);
  });

  it.each([
    ['/training/admin', 'Training Administration'],
    ['/admin-hours', 'My Admin Hours'],
    ['/admin-hours/manage', 'Admin Hours'],
  ])('marks %s current under its page title', (path, title) => {
    renderAt(path);

    expect(currentLabels()).toEqual([title]);
  });

  it('still marks the directory and the calendar current on their own pages', () => {
    renderAt('/members/u-123');
    expect(currentLabels()).toEqual(['Members']);
  });

  it('still marks the calendar current on an event', () => {
    renderAt('/events/evt-1');
    expect(currentLabels()).toEqual(['Events']);
  });
});
