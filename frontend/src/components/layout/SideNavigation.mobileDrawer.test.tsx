/**
 * The phone drawer of the side navigation — app review B27 pass 6, FE2-5.
 *
 * "More" opened the drawer but could not close it (the bottom bar sits above
 * the drawer's backdrop), Escape did nothing although the focus trap kept Tab
 * inside, and a closed drawer was only moved off-screen, so its links stayed
 * in the tab order. jsdom applies no CSS, so the classes that open and hide
 * the drawer are what is asserted.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';
import { OPEN_MOBILE_NAV_EVENT } from './BottomNavigation';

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

const renderNav = () =>
  renderWithRouter(<SideNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

const drawer = () => screen.getByRole('navigation', { name: 'Main navigation' });
const isOpen = () => drawer().className.includes('translate-x-0') && !drawer().className.includes('invisible');
const pressMore = () => act(() => void window.dispatchEvent(new Event(OPEN_MOBILE_NAV_EVENT)));

describe('the phone drawer', () => {
  beforeEach(() => {
    mockScrollOverflow.mockReset();
    mockScrollOverflow.mockReturnValue({ canScrollUp: false, canScrollDown: false });
  });

  it('is hidden from the tab order while closed', () => {
    renderNav();
    expect(drawer().className).toContain('max-md:invisible');
  });

  it('opens and closes again from "More"', () => {
    renderNav();
    pressMore();
    expect(isOpen()).toBe(true);
    pressMore();
    expect(isOpen()).toBe(false);
  });

  it('closes on Escape', () => {
    renderNav();
    pressMore();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isOpen()).toBe(false);
  });
});
