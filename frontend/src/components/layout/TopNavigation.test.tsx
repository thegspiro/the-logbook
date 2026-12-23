import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { screen, act, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { TopNavigation } from './TopNavigation';
import { OPEN_MOBILE_NAV_EVENT } from './BottomNavigation';

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: () => false }),
}));

vi.mock('../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isModuleOn: () => true }),
}));

vi.mock('../../hooks/useNotificationCount', () => ({
  useNotificationCountStore: (selector: (s: { unreadCount: number }) => unknown) => selector({ unreadCount: 0 }),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../../stores/pendingSyncStore', () => ({
  usePendingSyncStore: (selector: (s: { count: number; status: string }) => unknown) =>
    selector({ count: 0, status: 'idle' }),
}));

vi.mock('../../hooks/useOfflineSyncEngine', () => ({
  triggerOfflineDrain: vi.fn(),
}));

const fireMoreEvent = () => {
  act(() => {
    window.dispatchEvent(new CustomEvent(OPEN_MOBILE_NAV_EVENT));
  });
};

const renderNav = () =>
  renderWithRouter(<TopNavigation departmentName="Test FD" logoPreview={null} onLogout={vi.fn()} />);

const mobileMenu = () => screen.queryByRole('navigation', { name: 'Mobile navigation' });

describe('TopNavigation mobile menu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stays closed until the bottom bar asks for it', () => {
    renderNav();
    expect(mobileMenu()).not.toBeInTheDocument();
  });

  // The bar's "More" button stays visible above the backdrop, so a second tap
  // must close the menu — with open-only semantics the menu could previously
  // only be dismissed by navigating somewhere.
  it('toggles open and closed on the bottom bar "More" event', () => {
    renderNav();

    fireMoreEvent();
    expect(mobileMenu()).toBeInTheDocument();

    fireMoreEvent();
    expect(mobileMenu()).not.toBeInTheDocument();
  });

  it('closes when the backdrop is clicked', () => {
    renderNav();
    fireMoreEvent();
    expect(mobileMenu()).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mobile-menu-backdrop'));

    expect(mobileMenu()).not.toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    renderNav();
    fireMoreEvent();
    expect(mobileMenu()).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(mobileMenu()).not.toBeInTheDocument();
  });

  it('renders no backdrop while closed', () => {
    renderNav();
    expect(screen.queryByTestId('mobile-menu-backdrop')).not.toBeInTheDocument();
  });

  // Workflow review W02-9: the controls at the foot of the phone menu were
  // 36px tall, under the 44px touch minimum the menu's own entries meet, and
  // Logout is the one a member reaches for on a shared station phone.
  it('gives the account and sign-out controls at its foot a touch-size target', () => {
    renderNav();
    fireMoreEvent();
    const menu = within(mobileMenu() as HTMLElement);

    const footer = [
      menu.getByRole('link', { name: /My Account/ }),
      menu.getByRole('link', { name: /Evaluations/ }),
      menu.getByRole('button', { name: /^Theme:/ }),
      menu.getByRole('button', { name: /High contrast/ }),
      menu.getByRole('button', { name: 'Logout' }),
    ];
    for (const control of footer) {
      expect(control).toHaveClass('touch:min-h-11');
    }
  });
});

describe('TopNavigation overflow into More', () => {
  // jsdom has no layout, so the widths the bar measures are set here. Every
  // trigger is 100px wide and the region beside the logo 350px: More (100) and
  // two groups (+4 +100 each) fit, a third would not.
  let offsetWidth: MockInstance<() => number>;
  let clientWidth: MockInstance<() => number>;

  beforeEach(() => {
    offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    clientWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(350);
  });

  afterEach(() => {
    offsetWidth.mockRestore();
    clientWidth.mockRestore();
  });

  const mainNav = () => screen.getByRole('navigation', { name: 'Main navigation' });

  it('keeps the leading groups in the bar and moves the rest behind More', () => {
    renderNav();
    const nav = within(mainNav());

    expect(nav.getByRole('link', { name: 'Members' })).toBeInTheDocument();
    expect(nav.getByRole('link', { name: 'Events' })).toBeInTheDocument();
    expect(nav.queryByRole('link', { name: 'Documents' })).not.toBeInTheDocument();
    expect(nav.getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes More on Escape and returns focus to it', async () => {
    const user = userEvent.setup();
    renderNav();
    const nav = within(mainNav());
    const more = nav.getByRole('button', { name: 'More' });

    await user.click(more);
    await user.tab();
    await user.keyboard('{Escape}');

    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(more).toHaveFocus();
    expect(nav.queryByRole('link', { name: 'Documents' })).not.toBeInTheDocument();
  });

  it('opens More onto the groups that did not fit, in order, each under its own name', async () => {
    const user = userEvent.setup();
    renderNav();
    const nav = within(mainNav());

    await user.click(nav.getByRole('button', { name: 'More' }));

    expect(nav.getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'true');
    expect(nav.getByRole('link', { name: 'Documents' })).toHaveAttribute('href', '/documents');
    // A group keeps its pages together under its name, not flattened into a
    // list where they could be mistaken for somebody else's.
    const training = nav.getByRole('group', { name: 'Training' });
    expect(within(training).getByRole('link', { name: 'My Training' })).toHaveAttribute(
      'href',
      '/training/my-training'
    );
  });

  it('divides every group from its neighbours, including a link that follows one', async () => {
    const user = userEvent.setup();
    renderNav();
    const nav = within(mainNav());

    await user.click(nav.getByRole('button', { name: 'More' }));

    // More holds Documents, Learning Center, [Training], Admin Hours, Shift
    // Scheduling, [Operations], [Governance], [History]. The boundaries are
    // before Training, after it (before Admin Hours, which is not a Training
    // page), before Operations, before Governance, before History, and after
    // it (before Testing Home, which a member with no Admin menu gets as a
    // link of its own): six.
    // Without the one after a group, Admin Hours sat directly under My
    // Training and read as its page.
    expect(nav.getAllByRole('separator')).toHaveLength(6);
    expect(
      within(nav.getByRole('group', { name: 'Training' })).queryByRole('link', { name: 'My Admin Hours' })
    ).toBeNull();
  });

  it('shows no More when every group fits', () => {
    clientWidth.mockReturnValue(2000);
    renderNav();

    expect(within(mainNav()).queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    expect(within(mainNav()).getByRole('link', { name: 'Documents' })).toBeInTheDocument();
  });

  it('never offers the measuring copy to assistive technology or the keyboard', () => {
    renderNav();

    // The bar shows two groups; a stray focusable copy would be a third
    // "Members" reachable by Tab.
    expect(within(mainNav()).getAllByRole('link', { name: 'Members' })).toHaveLength(1);
  });
});

// The member directory's URL is a prefix of the administration pages; on one
// of those only the administration entry is current, not the directory too.
describe('TopNavigation — the directory entry on administration pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const membersLinks = () => screen.getAllByRole('link', { name: 'Members' });

  it('does not mark Members current on Members Administration, in the bar or the menu', () => {
    window.history.pushState({}, '', '/members/admin');
    renderNav();
    fireMoreEvent();

    expect(membersLinks().length).toBeGreaterThanOrEqual(2);
    for (const link of membersLinks()) expect(link).not.toHaveAttribute('aria-current', 'page');
  });

  it('still marks Members current on a member profile', () => {
    window.history.pushState({}, '', '/members/u-123');
    renderNav();
    fireMoreEvent();

    for (const link of membersLinks()) expect(link).toHaveAttribute('aria-current', 'page');
  });
});

describe('TopNavigation — opening a link in a new tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }])(
    'leaves a click with %o to the browser',
    (keys) => {
      window.history.pushState({}, '', '/dashboard');
      renderNav();

      // fireEvent returns false when the click was cancelled, which is what stopped the new tab.
      const link = screen.getAllByRole('link', { name: 'Documents' })[0] as HTMLElement;
      expect(fireEvent.click(link, keys)).toBe(true);
      expect(window.location.pathname).toBe('/dashboard');
    }
  );

  it('opens the dashboard from the logo without reloading the app', () => {
    window.history.pushState({}, '', '/members');
    renderNav();

    fireEvent.click(screen.getByRole('link', { name: /Dashboard/ }));

    expect(window.location.pathname).toBe('/dashboard');
  });
});
