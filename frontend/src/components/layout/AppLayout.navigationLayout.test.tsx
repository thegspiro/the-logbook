/**
 * The navigation layout is the department's, not the browser's.
 *
 * The setup wizard has always asked which arrangement a department wants, but
 * the answer only ever reached the browser that gave it: the wizard wrote
 * `localStorage`, which is where this component read it, and the copy sent to
 * the server sat on the onboarding session and was read by nothing. The
 * officer who ran setup saw their choice; every other member got the default,
 * and no screen anywhere could change it. See KNOWN_LIMITATIONS ONBOARD-5.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useEffect, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const { getBranding } = vi.hoisted(() => ({ getBranding: vi.fn() }));
vi.mock('../../services/api', () => ({
  dashboardService: { getBranding: () => getBranding() as unknown },
}));

vi.mock('../../stores/authStore', () => {
  const state = { user: null, logout: vi.fn() };
  const useAuthStore = Object.assign(
    (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
    { getState: () => state }
  );
  return { useAuthStore };
});

// The shell's ambient machinery — pollers, gestures, shortcuts — is not what
// this file is about, and each would otherwise reach for a timer or the
// network.
vi.mock('../../hooks/useIdleTimer', () => ({ useIdleTimer: () => undefined }));
vi.mock('../../hooks/useKeyboardShortcuts', () => ({ useNavigationShortcuts: () => undefined }));
vi.mock('../../hooks/useNotificationCount', () => ({ useNotificationPoller: () => undefined }));
vi.mock('../../hooks/useOfflineSyncEngine', () => ({ useOfflineSyncEngine: () => undefined }));
vi.mock('../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));
vi.mock('../../hooks/useOverlaySurface', () => ({
  useAnyOverlaySurface: () => false,
  useOverlaySurface: () => undefined,
}));
vi.mock('../../hooks/useScrollToTopOnNavigate', () => ({ useScrollToTopOnNavigate: () => undefined }));
vi.mock('../../hooks/usePullToRefresh', () => ({
  usePullToRefresh: () => ({ pulling: false, refreshing: false, pullDistance: 0 }),
}));
vi.mock('../../contexts/PullToRefreshContext', () => ({ usePullToRefreshContext: () => ({ handler: null }) }));

vi.mock('./TopNavigation', () => ({
  TopNavigation: ({ logoPreview }: { logoPreview: string | null }) => (
    <nav data-testid="top-nav" data-logo={logoPreview ?? ''} />
  ),
}));
vi.mock('./SideNavigation', () => ({
  SideNavigation: ({ logoPreview }: { logoPreview: string | null }) => (
    <nav data-testid="side-nav" data-logo={logoPreview ?? ''} />
  ),
}));
vi.mock('./BottomNavigation', () => ({ BottomNavigation: () => null }));
vi.mock('../PullToRefreshIndicator', () => ({ PullToRefreshIndicator: () => null }));
vi.mock('../ux/ConfirmDialog', () => ({ ConfirmDialog: () => null }));
vi.mock('../HeldOfflineItemsNotice', () => ({ HeldOfflineItemsNotice: () => null }));
vi.mock('../ux', () => ({
  TopProgressBar: () => null,
  CommandPaletteHost: () => null,
  PageTransition: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

import { AppLayout } from './AppLayout';
import { useFocusedTask } from '../../hooks/useFocusedTask';
import { ConfirmProvider } from '../../contexts/ConfirmContext';

// ConfirmProvider sits above the router in App.tsx; the sign-out guard asks
// through it.
const renderShell = () =>
  render(
    <ConfirmProvider>
      <MemoryRouter>
        <AppLayout />
      </MemoryRouter>
    </ConfirmProvider>
  );

beforeEach(() => {
  vi.clearAllMocks();
  getBranding.mockReset();
  getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: 'left' });
  localStorage.clear();
});

afterEach(() => localStorage.clear());

describe('the shell arrangement', () => {
  it('follows the department setting when it says top', async () => {
    getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: 'top' });

    renderShell();

    expect(await screen.findByTestId('top-nav')).toBeInTheDocument();
    expect(screen.queryByTestId('side-nav')).not.toBeInTheDocument();
  });

  it('follows the department setting when it says left', async () => {
    renderShell();

    expect(await screen.findByTestId('side-nav')).toBeInTheDocument();
    expect(screen.queryByTestId('top-nav')).not.toBeInTheDocument();
  });

  it('asks the server even when branding is already cached', async () => {
    // The regression this fixes. The fetch used to be skipped whenever a
    // department name was cached, which is survivable for a name and not for a
    // department-wide setting: an officer changing it would never reach a
    // member whose browser already held a value.
    localStorage.setItem('departmentName', 'Engine Co.');
    localStorage.setItem('navigationLayout', 'left');
    getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: 'top' });

    renderShell();

    await waitFor(() => expect(getBranding).toHaveBeenCalled());
    expect(await screen.findByTestId('top-nav')).toBeInTheDocument();
  });

  it.each(['left', 'top'])(
    'drops the %s navigation while a focused task shows, without remounting it',
    async (layout) => {
      // Painted in the department's layout from the start. Switching to it when
      // the answer arrives remounts the page, which is not what this counts.
      localStorage.setItem('navigationLayout', layout);
      getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: layout });
      const mounted = vi.fn();
      const Task = () => {
        const [on, setOn] = useState(false);
        useFocusedTask(on);
        useEffect(() => {
          mounted();
        }, []);
        return <button onClick={() => setOn((was) => !was)}>toggle</button>;
      };
      render(
        <ConfirmProvider>
          <MemoryRouter>
            <AppLayout>
              <Task />
            </AppLayout>
          </MemoryRouter>
        </ConfirmProvider>
      );
      const nav = layout === 'left' ? 'side-nav' : 'top-nav';
      expect(await screen.findByTestId(nav)).toBeInTheDocument();

      fireEvent.click(screen.getByText('toggle'));
      await waitFor(() => expect(screen.queryByTestId(nav)).not.toBeInTheDocument());
      expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('toggle'));
      expect(await screen.findByTestId(nav)).toBeInTheDocument();
      expect(mounted).toHaveBeenCalledTimes(1);
    }
  );

  it('caches the answer so the next load paints in the right shape', async () => {
    getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: 'top' });

    renderShell();

    await waitFor(() => expect(localStorage.getItem('navigationLayout')).toBe('top'));
  });

  it('keeps the painted arrangement when branding cannot be reached', async () => {
    localStorage.setItem('navigationLayout', 'top');
    getBranding.mockRejectedValue(new Error('offline'));

    renderShell();

    expect(await screen.findByTestId('top-nav')).toBeInTheDocument();
  });

  it('re-arranges when Settings announces a change, without a reload', async () => {
    renderShell();
    expect(await screen.findByTestId('side-nav')).toBeInTheDocument();

    window.dispatchEvent(new CustomEvent('branding-updated', { detail: { navigationLayout: 'top' } }));

    expect(await screen.findByTestId('top-nav')).toBeInTheDocument();
    expect(screen.queryByTestId('side-nav')).not.toBeInTheDocument();
  });

  // App review B27 pass 6, FE2-2: the layout switch sends { navigationLayout }
  // alone, and the shell read the missing logo as "no logo", replacing the
  // department's logo with the stock one until a reload.
  it('keeps the logo when Settings announces only a layout change', async () => {
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    getBranding.mockResolvedValue({ name: 'Engine Co.', logo, navigation_layout: 'left' });
    renderShell();
    await waitFor(() => expect(screen.getByTestId('side-nav')).toHaveAttribute('data-logo', logo));

    window.dispatchEvent(new CustomEvent('branding-updated', { detail: { navigationLayout: 'top' } }));

    expect(await screen.findByTestId('top-nav')).toHaveAttribute('data-logo', logo);
  });

  it('drops a logo the department has removed', async () => {
    // Every browser that had seen the logo kept its own copy, and only the one
    // that removed it was told.
    localStorage.setItem('logoData', 'data:image/png;base64,iVBORw0KGgo=');
    getBranding.mockResolvedValue({ name: 'Engine Co.', logo: null, navigation_layout: 'left' });

    renderShell();

    await waitFor(() => expect(localStorage.getItem('logoData')).toBeNull());
    expect(screen.getByTestId('side-nav')).not.toHaveAttribute('data-logo', expect.stringContaining('data:'));
  });

  it('keeps the logo when the answer does not mention one', async () => {
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    localStorage.setItem('logoData', logo);

    renderShell();

    await waitFor(() => expect(getBranding).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem('departmentName')).toBe('Engine Co.'));
    expect(screen.getByTestId('side-nav')).toHaveAttribute('data-logo', logo);
  });

  it('ignores a layout value it does not recognise', async () => {
    getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: 'sideways' });

    renderShell();

    expect(await screen.findByTestId('side-nav')).toBeInTheDocument();
  });
});

describe('printing', () => {
  // The print sheet hides `.no-print`; the shell footer is chrome and must not
  // land under a check-in sticker or a shift report.
  it.each(['top', 'left'] as const)('keeps the footer off the page in the %s layout', async (layout) => {
    getBranding.mockResolvedValue({ name: 'Engine Co.', navigation_layout: layout });

    renderShell();

    expect(await screen.findByTestId(layout === 'top' ? 'top-nav' : 'side-nav')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toHaveClass('no-print');
  });
});

describe('the footer', () => {
  // Two short lines on every page (owner, 2026-12-29). GeoNames is credited on
  // the screens that show its ZIP code data, and a link here would also be 44px
  // tall on a touch screen.
  it('holds the department and the application name, and nothing else', async () => {
    getBranding.mockResolvedValue({ name: 'Engine Co', navigation_layout: 'top' });
    renderShell();

    // Queried afresh: the switch to the top layout remounts the footer.
    const year = new Date().getFullYear();
    await waitFor(() =>
      expect(screen.getByRole('contentinfo').textContent).toBe(
        `© ${year} Engine Co. All rights reserved.Powered by The Logbook`
      )
    );
  });
});
