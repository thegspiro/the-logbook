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
import { act, fireEvent, screen, within } from '@testing-library/react';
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

  it('links to each page, so it can be opened in a new tab, and keeps a group a button', () => {
    renderNav();
    pressMore();
    expect(within(drawer()).getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
    const group = within(drawer()).getAllByRole('button', { expanded: false })[0] as HTMLElement;
    const linksBefore = within(drawer()).getAllByRole('link').length;
    fireEvent.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'true');
    expect(within(drawer()).getAllByRole('link').length).toBeGreaterThan(linksBefore);
    expect(isOpen()).toBe(true);
  });

  it.each(['ctrlKey', 'metaKey', 'shiftKey'])('stays open when a page is opened elsewhere with %s', (modifier) => {
    renderNav();
    pressMore();
    const before = window.location.pathname;
    fireEvent.click(within(drawer()).getByRole('link', { name: 'Events' }), { [modifier]: true });
    expect(isOpen()).toBe(true);
    expect(window.location.pathname).toBe(before);
  });

  describe('where focus goes when the drawer closes', () => {
    const openFromMore = () => {
      const more = document.createElement('button');
      more.textContent = 'More';
      document.body.appendChild(more);
      more.focus();
      pressMore();
      return more;
    };
    const settle = () => act(async () => await Promise.resolve());

    it('goes back to "More" when the drawer is closed without choosing a page', async () => {
      renderNav();
      const more = openFromMore();
      fireEvent.keyDown(document, { key: 'Escape' });
      await settle();
      expect(more).toHaveFocus();
      more.remove();
    });

    it('is not handed back to "More" after choosing a page', async () => {
      // RouteAnnouncer moves focus that has fallen to <body> to the new page's
      // main region. Restoring it to "More" left a screen reader on the bottom
      // bar, not at the start of the page the member asked for.
      renderNav();
      const more = openFromMore();
      const events = within(drawer()).getByRole('link', { name: 'Events' });
      events.focus();
      fireEvent.click(events);
      await settle();
      expect(isOpen()).toBe(false);
      expect(document.body).toHaveFocus();
      more.remove();
    });

    it('goes back to "More" after choosing the page already open', async () => {
      // RouteAnnouncer acts only on a change of path, so choosing the current
      // page again gives it nothing to do: the drawer has to hand focus back
      // itself, or it is left on <body>.
      window.history.pushState({}, '', '/events?tab=upcoming');
      try {
        renderNav();
        const more = openFromMore();
        const events = within(drawer()).getByRole('link', { name: 'Events' });
        events.focus();
        fireEvent.click(events);
        await settle();
        expect(isOpen()).toBe(false);
        expect(more).toHaveFocus();
        more.remove();
      } finally {
        window.history.pushState({}, '', '/');
      }
    });
  });
});
