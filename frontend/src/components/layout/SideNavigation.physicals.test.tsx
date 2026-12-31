/**
 * Physicals — the members' information page — sits under the officers'
 * Medical Screening URL, and the two entries must never be marked current
 * together: on `/medical-screening/info` a member is on Physicals, not inside
 * the Members administration group.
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

describe('side navigation — Physicals', () => {
  beforeEach(() => {
    mockScrollOverflow.mockReset();
    mockScrollOverflow.mockReturnValue({ canScrollUp: false, canScrollDown: false });
  });

  it('lists Physicals for every member and marks it current on its page', () => {
    renderAt('/medical-screening/info');

    expect(screen.getByRole('link', { name: 'Physicals' })).toHaveAttribute('aria-current', 'page');
  });

  it('does not mark the officers\u2019 Members group or Medical Screening entry current there', () => {
    renderAt('/medical-screening/info');

    // The member directory and the administration group share the label.
    for (const members of [
      ...screen.getAllByRole('link', { name: 'Members' }),
      ...screen.getAllByRole('button', { name: 'Members' }),
    ]) {
      expect(members).not.toHaveAttribute('aria-current', 'page');
    }
    // The group is collapsed while nothing in it is current, so the entry may
    // not be drawn at all; whichever copies are drawn must not be current.
    const current = screen
      .queryAllByRole('link', { name: 'Medical Screening' })
      .filter((entry) => entry.getAttribute('aria-current') === 'page');
    expect(current).toEqual([]);
  });

  it('still marks Medical Screening current on the officers\u2019 page, and not Physicals', () => {
    renderAt('/medical-screening');

    expect(screen.getByRole('link', { name: 'Physicals' })).not.toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Medical Screening' })).toHaveAttribute('aria-current', 'page');
  });
});
