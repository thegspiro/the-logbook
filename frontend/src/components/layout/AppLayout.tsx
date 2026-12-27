import React, { useEffect, useState } from 'react';
import { useNavigate, Outlet } from 'react-router';
import { TopNavigation } from './TopNavigation';
import { SideNavigation } from './SideNavigation';
import { ConfirmDialog } from '../ux/ConfirmDialog';
import { dashboardService } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { useIdleTimer } from '../../hooks/useIdleTimer';
import { TopProgressBar, CommandPalette, PageTransition } from '../ux';
import { useNavigationShortcuts } from '../../hooks/useKeyboardShortcuts';
import { useNotificationPoller } from '../../hooks/useNotificationCount';
import { useOfflineSyncEngine } from '../../hooks/useOfflineSyncEngine';
import { useSkillsLogoutGuard } from '../../hooks/useSkillsLogoutGuard';
import { useSessionCheckRetry } from '../../hooks/useSessionCheckRetry';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import { useIsFocusedTask } from '../../hooks/useFocusedTask';
import { useAnyOverlaySurface } from '../../hooks/useOverlaySurface';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { usePullToRefreshContext } from '../../contexts/PullToRefreshContext';
import { useScrollToTopOnNavigate } from '../../hooks/useScrollToTopOnNavigate';
import { PullToRefreshIndicator } from '../PullToRefreshIndicator';
import { BottomNavigation } from './BottomNavigation';
import { HeldOfflineItemsNotice } from '../HeldOfflineItemsNotice';
import { SystemNoticesBanner } from '../SystemNoticesBanner';
import { MfaGraceBanner } from '../MfaGraceBanner';
import { isValidLogoUrl } from '../../utils/logoUrl';
import type { PurgeResult } from '../../utils/purgeLocalMemberData';
import { finishSignOut } from '../../utils/signedOutReload';

interface AppLayoutProps {
  children?: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  useSessionCheckRetry();
  const navigate = useNavigate();
  const logout = useAuthStore((s) => s.logout);
  const mayLogOut = useSkillsLogoutGuard();
  const [departmentName, setDepartmentName] = useState('Fire Department');
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  // Seeded from the last known value so the shell paints in the right shape
  // immediately, then reconciled against the department's setting below.
  const [navigationLayout, setNavigationLayout] = useState<'top' | 'left'>(
    () => (localStorage.getItem('navigationLayout') as 'top' | 'left') || 'left'
  );
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);

  // Start each newly-opened page at the top. Called here rather than per-page
  // so every route gets it — react-router carries the previous page's scroll
  // offset over otherwise.
  useScrollToTopOnNavigate();

  // Session inactivity timeout (configurable, fetched from backend, with warning toast)
  useIdleTimer();

  // Keyboard shortcuts for navigation (#39)
  useNavigationShortcuts();

  // Poll for unread notification count (shared across nav components)
  useNotificationPoller();

  // Drain the offline write queue when connectivity returns
  useOfflineSyncEngine();

  // Publish the on-screen keyboard height so bottom action bars clear it
  const keyboardInset = useKeyboardInset();

  // Layout-level pull-to-refresh: pages opt in via useRegisterPullToRefresh,
  // supplying their own data-refresh handler. The gesture stays disabled until
  // a page registers one, so no spinner appears on pages that don't support it.
  const ptr = usePullToRefreshContext();
  const runRefresh = ptr?.runRefresh;
  const { pulling, refreshing, pullDistance } = usePullToRefresh({
    onRefresh: runRefresh ?? (() => Promise.resolve()),
    disabled: !ptr?.hasHandler,
  });

  useEffect(() => {
    // Load branding from localStorage first (persists across sessions/logout)
    const savedDepartmentName = localStorage.getItem('departmentName');
    const savedLogo = localStorage.getItem('logoData');

    if (savedDepartmentName) {
      setDepartmentName(savedDepartmentName);
    }
    if (savedLogo && isValidLogoUrl(savedLogo)) {
      setLogoPreview(savedLogo);
    }

    // Always reconcile against the server, not only on a first visit.
    //
    // This used to be skipped whenever a department name was already cached,
    // which was survivable for a name but not for `navigation_layout`: that is
    // a department-wide decision, so an officer changing it in Settings has to
    // reach members whose browsers already hold a value. Without this, they
    // never would. The request is deduped with the dashboard's own, so the
    // common case is still one call.
    void dashboardService
      .getBranding()
      .then(({ name, logo, navigation_layout: layout }) => {
        if (name) {
          setDepartmentName(name);
          localStorage.setItem('departmentName', name);
        }
        if (logo && isValidLogoUrl(logo)) {
          setLogoPreview(logo);
          localStorage.setItem('logoData', logo);
        } else if (name && logo === null) {
          // The department removed its logo. An answer with no name either is a
          // server with no department yet, not a removal.
          setLogoPreview(null);
          localStorage.removeItem('logoData');
        }
        if (layout === 'top' || layout === 'left') {
          setNavigationLayout(layout);
          localStorage.setItem('navigationLayout', layout);
        }
      })
      .catch(() => {
        // Branding is non-critical — keep whatever is already painted
      });

    // Listen for branding updates from the Settings page (same-tab)
    const onBrandingUpdate = (e: Event) => {
      const {
        name,
        logo,
        navigationLayout: layout,
      } = (e as CustomEvent<{ name?: string; logo?: string; navigationLayout?: 'top' | 'left' }>).detail;
      if (name) setDepartmentName(name);
      // Only an event that carries the logo changes it: the navigation-layout
      // switch sends { navigationLayout } alone, and treating the missing key
      // as "no logo" replaced the department's logo with the stock one.
      if ('logo' in (e as CustomEvent<object>).detail) setLogoPreview(logo || null);
      if (layout === 'top' || layout === 'left') {
        setNavigationLayout(layout);
        localStorage.setItem('navigationLayout', layout);
      }
    };
    window.addEventListener('branding-updated', onBrandingUpdate);
    return () => window.removeEventListener('branding-updated', onBrandingUpdate);
  }, []);

  const handleLogoutClick = () => {
    setShowLogoutModal(true);
  };

  const handleLogoutConfirm = async () => {
    setShowLogoutModal(false);
    // Unsent skills evaluations are not purged without the examiner's say.
    if (!(await mayLogOut())) return;
    let purge: PurgeResult | null = null;
    try {
      purge = await logout();
    } finally {
      finishSignOut(navigate, { purge });
    }
  };

  const handleLogoutCancel = () => {
    setShowLogoutModal(false);
  };

  // A dialog, drawer or sheet is showing. The bar is fixed at z-50 and renders
  // after the page, so left up it paints over the dialog rather than under it.
  const overlayOpen = useAnyOverlaySurface();

  // An open knowledge test: the page stands alone, with no way out but its own.
  // Each piece is dropped in place so the page itself is never remounted.
  const focused = useIsFocusedTask();

  const content = children ?? <Outlet />;

  // `no-print`: the shell's footer is chrome, not content. Printed, it put the
  // copyright and "Powered by" lines under every check-in sticker and shift
  // report. Scoped to this footer rather than `footer` in the print sheet,
  // because the printable documents carry <footer>s of their own.
  const footer = (
    <footer
      className="no-print bg-theme-input-bg/80 border-theme-surface-border mt-auto border-t backdrop-blur-sm"
      role="contentinfo"
    >
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        <p className="text-theme-text-secondary text-center text-sm">
          &copy; {new Date().getFullYear()} {departmentName}. All rights reserved.
        </p>
        <p className="text-theme-text-muted mt-1.5 hidden text-center text-xs tracking-wide sm:block">
          Powered by The Logbook
          {/* GeoNames' ZIP code data (CC BY 4.0) asks for credit with a link;
              the owner chose the footer for it. Hidden on a phone with the rest
              of this line, where a footer link on every page would be a tap
              target too small to meet the 44px rule. */}
          <span aria-hidden="true"> &middot; </span>
          ZIP code data &copy;{' '}
          <a
            href="https://www.geonames.org"
            target="_blank"
            rel="noopener noreferrer"
            className="focus-visible:ring-theme-focus-ring touch:min-h-11 inline-flex items-center underline focus-visible:ring-2 focus-visible:outline-none"
          >
            GeoNames
          </a>
        </p>
        <p className="text-theme-text-muted mt-2 hidden text-center text-[11px] sm:block">
          {/* TLS in transit and AES on sensitive columns; the server decrypts
              what it stores, so this is not end-to-end encryption. */}
          Encrypted in transit &middot; Sensitive fields encrypted at rest &middot; Self-hosted &middot; HIPAA-aware
        </p>
      </div>
    </footer>
  );

  const notices = focused ? null : (
    <>
      <MfaGraceBanner />
      <SystemNoticesBanner />
      <HeldOfflineItemsNotice />
    </>
  );

  if (navigationLayout === 'left') {
    return (
      <div
        className={`${focused ? '' : 'has-bottom-nav has-side-nav'} flex min-h-screen flex-col`}
        data-nav-collapsed={navCollapsed ? 'true' : 'false'}
        style={{
          // The first two layers repeat SideNavigation's background and right
          // border down the full height of the page, beneath the fixed nav, so
          // the sidebar reaches the footer however tall the document is. The nav
          // is `fixed` and sized to the viewport, so in a full-page screenshot
          // or PDF, or when the viewport height shifts, the column beside the
          // footer otherwise showed the page gradient. See `--side-nav-width`
          // in index.css.
          background: [
            ...(focused
              ? []
              : [
                  'linear-gradient(var(--surface-border), var(--surface-border)) calc(var(--side-nav-width) - 1px) 0 / 1px 100% no-repeat',
                  'linear-gradient(var(--nav-bg), var(--nav-bg)) 0 0 / var(--side-nav-width) 100% no-repeat',
                ]),
            'linear-gradient(to bottom right, var(--bg-gradient-from), var(--bg-gradient-via), var(--bg-gradient-to))',
          ].join(', '),
        }}
      >
        <TopProgressBar />
        <PullToRefreshIndicator pulling={pulling} refreshing={refreshing} pullDistance={pullDistance} />
        {!focused && <CommandPalette />}
        {!focused && (
          <SideNavigation
            departmentName={departmentName}
            logoPreview={logoPreview}
            onLogout={handleLogoutClick}
            onCollapsedChange={setNavCollapsed}
          />
        )}
        {/* Offset by the width the nav occupies, which narrows with the
            collapsed rail; the transition matches the nav's own 300ms. */}
        <div
          className={`flex min-h-screen flex-col ${focused ? '' : 'mobile-header-offset transition-[margin-left] duration-300 motion-reduce:transition-none md:ml-(--side-nav-width)'}`}
        >
          {/* At least a screen tall, so the footer starts below the fold. A
              page is short while its code or data loads, and with flex-1
              alone the footer sat mid-screen until the content arrived and
              pushed it away: a layout shift on every route, about 0.05-0.1
              on a phone and all of /events' 0.12. */}
          <main className={`min-h-dvh flex-1 ${focused ? 'safe-top' : ''}`} id="main-content" tabIndex={-1}>
            {notices}
            <PageTransition>{content}</PageTransition>
          </main>
          {/* Reserve room so neither the fixed bottom bar nor the home indicator covers the footer. */}
          {!focused && (
            <div className="pb-[calc(var(--bottom-nav-height,0px)+env(safe-area-inset-bottom))] md:ml-0">{footer}</div>
          )}
        </div>
        {!focused && <BottomNavigation hidden={keyboardInset > 0 || overlayOpen} />}
        <ConfirmDialog
          isOpen={showLogoutModal}
          onConfirm={() => {
            void handleLogoutConfirm();
          }}
          onClose={handleLogoutCancel}
          title="Confirm Logout"
          message="Are you sure you want to log out? Any unsaved changes may be lost."
          confirmLabel="Logout"
          variant="danger"
        />
      </div>
    );
  }

  return (
    <div
      className={`${focused ? '' : 'has-bottom-nav'} flex min-h-screen flex-col`}
      style={{
        background:
          'linear-gradient(to bottom right, var(--bg-gradient-from), var(--bg-gradient-via), var(--bg-gradient-to))',
      }}
    >
      <TopProgressBar />
      <PullToRefreshIndicator pulling={pulling} refreshing={refreshing} pullDistance={pullDistance} />
      {!focused && <CommandPalette />}
      {!focused && (
        <TopNavigation departmentName={departmentName} logoPreview={logoPreview} onLogout={handleLogoutClick} />
      )}
      {/* A screen tall for the same reason as the left-nav layout's. */}
      <main className={`min-h-dvh flex-1 ${focused ? 'safe-top' : ''}`} id="main-content" tabIndex={-1}>
        {notices}
        <PageTransition>{content}</PageTransition>
      </main>
      {/* Reserve room so neither the fixed bottom bar nor the home indicator covers the footer. */}
      {!focused && <div className="pb-[calc(var(--bottom-nav-height,0px)+env(safe-area-inset-bottom))]">{footer}</div>}
      {!focused && <BottomNavigation hidden={keyboardInset > 0 || overlayOpen} />}
      <ConfirmDialog
        isOpen={showLogoutModal}
        onConfirm={() => {
          void handleLogoutConfirm();
        }}
        onClose={handleLogoutCancel}
        title="Confirm Logout"
        message="Are you sure you want to log out? Any unsaved changes may be lost."
        confirmLabel="Logout"
        variant="danger"
      />
    </div>
  );
};
