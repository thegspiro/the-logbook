import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Bell, Settings } from 'lucide-react';
import { SettingsLayout, type SettingsSection } from './SettingsLayout';

type Key = 'general' | 'alerts';
type Page = 'profile' | 'contact';

const SECTIONS: SettingsSection<Key, Page>[] = [
  {
    key: 'general',
    label: 'General',
    icon: Settings,
    description: 'Basics',
    subPages: [
      { key: 'profile', label: 'Profile', hint: 'Name and logo' },
      { key: 'contact', label: 'Contact', hint: 'Phone and email' },
    ],
  },
  { key: 'alerts', label: 'Alerts', icon: Bell, description: 'Who gets told' },
];

interface Overrides {
  activeSection?: Key;
  activeSubPage?: Page | null;
  onSectionChange?: (key: Key) => void;
  onSubPageChange?: (key: Page) => void;
  width?: 'standard' | 'wide';
  inHub?: boolean;
}

function renderLayout({
  activeSection = 'general',
  activeSubPage = 'profile',
  onSectionChange = vi.fn(),
  onSubPageChange = vi.fn(),
  width,
  inHub,
}: Overrides = {}): void {
  render(
    <SettingsLayout<Key, Page>
      sections={SECTIONS}
      activeSection={activeSection}
      onSectionChange={onSectionChange}
      activeSubPage={activeSubPage}
      onSubPageChange={onSubPageChange}
      navLabel="Test settings sections"
      title="Test Settings"
      {...(width ? { width } : {})}
      {...(inHub ? { inHub } : {})}
    >
      <p>Content for {activeSection}</p>
    </SettingsLayout>
  );
}

/**
 * The two elements carrying the content width caps: the column the section nav
 * sits in, and the container around it.
 *
 * Structural rather than a Testing Library query because a width cap is not
 * something a user or a screen reader can observe — there is no role, name or
 * text for "this column stops at 960px". Both walks are done here, once, so
 * the tests below read as assertions rather than as DOM traversal.
 */
const widthCaps = (): { column: HTMLElement; container: HTMLElement } => {
  // eslint-disable-next-line testing-library/no-node-access -- see above
  const column = sectionNav().parentElement;
  // eslint-disable-next-line testing-library/no-node-access -- see above
  const container = column?.parentElement;
  if (!column || !container) throw new Error('section nav is not nested as expected');
  return { column, container };
};

const sectionNav = (): HTMLElement => screen.getByRole('navigation', { name: 'Test settings sections' });

describe('SettingsLayout', () => {
  it('renders the page title and the active section content', () => {
    renderLayout();

    expect(screen.getByRole('heading', { name: 'Test Settings' })).toBeInTheDocument();
    expect(screen.getByText('Content for general')).toBeInTheDocument();
  });

  // One landmark per level at every width: the section row is a single nav that
  // scrolls below md rather than a second copy hidden by breakpoint, so a
  // screen reader is not offered the same list twice.
  it('exposes the section list as one labelled landmark', () => {
    renderLayout();

    expect(screen.getAllByRole('navigation', { name: 'Test settings sections' })).toHaveLength(1);
    expect(within(sectionNav()).getByRole('button', { name: /General/ })).toBeInTheDocument();
    expect(within(sectionNav()).getByRole('button', { name: /Alerts/ })).toBeInTheDocument();
  });

  it('falls back to the active section description for the subtitle', () => {
    renderLayout({ activeSection: 'alerts', activeSubPage: null });

    expect(screen.getByText('Who gets told')).toBeInTheDocument();
  });

  it('marks only the active section with aria-current', () => {
    renderLayout({ activeSection: 'alerts', activeSubPage: null });

    expect(within(sectionNav()).getByRole('button', { name: /Alerts/ })).toHaveAttribute('aria-current', 'page');
    expect(within(sectionNav()).getByRole('button', { name: /General/ })).not.toHaveAttribute('aria-current');
  });

  it('reports the section the user picked', async () => {
    const user = userEvent.setup();
    const onSectionChange = vi.fn();
    renderLayout({ onSectionChange });

    await user.click(within(sectionNav()).getByRole('button', { name: /Alerts/ }));

    expect(onSectionChange).toHaveBeenCalledWith('alerts');
  });

  it('renders the sub-page rail for a section that has sub-pages', () => {
    renderLayout();

    const rail = screen.getByRole('navigation', { name: 'General pages' });
    expect(within(rail).getByRole('button', { name: /Profile/ })).toHaveAttribute('aria-current', 'page');
    expect(within(rail).getByRole('button', { name: /Contact/ })).not.toHaveAttribute('aria-current');
  });

  it('reports the sub-page the user picked', async () => {
    const user = userEvent.setup();
    const onSubPageChange = vi.fn();
    renderLayout({ onSubPageChange });

    await user.click(
      within(screen.getByRole('navigation', { name: 'General pages' })).getByRole('button', { name: /Contact/ })
    );

    expect(onSubPageChange).toHaveBeenCalledWith('contact');
  });

  // A section with nothing beneath it drops the rail rather than rendering an
  // empty one, so the panel runs the full width of the column.
  describe('content width', () => {
    it('caps the column at 960px by default', () => {
      renderLayout();

      const { column } = widthCaps();
      expect(column.className).toContain('max-w-[960px]');
      expect(column.className).not.toContain('max-w-[1600px]');
    });

    it('widens both the column and its container when asked', () => {
      // Both, deliberately. The outer container's max-w-6xl is 1152px, so
      // widening only the inner column would clamp it back down to 1152 with
      // nothing in the markup saying why — a wide layout that is quietly not
      // as wide as it asked for is worse than one that never widened.
      renderLayout({ width: 'wide' });

      const { column, container } = widthCaps();
      expect(column.className).toContain('max-w-[1600px]');
      expect(container.className).toContain('max-w-[1600px]');
      expect(container.className).not.toContain('max-w-6xl');
    });
  });

  // AppLayout's gutter is the page's one side padding, and an administration
  // hub's frame adds none of its own. A side padding here was a second gutter:
  // on a phone a setting row was left 185px of a 320px screen, and nested in a
  // page or a hub it set the whole screen 32px in on a desktop.
  describe('side gutter', () => {
    const SIDE_PADDING = /(^|\s)(sm:|md:|lg:)?(px|pl|pr)-/;

    it('adds no side padding of its own on a page', () => {
      renderLayout();

      const { container } = widthCaps();
      expect(container.className).not.toMatch(SIDE_PADDING);
    });

    it('adds none inside an administration hub either', () => {
      renderLayout({ inHub: true });

      const { container } = widthCaps();
      expect(container.className).not.toMatch(SIDE_PADDING);
    });
  });

  // Both navs scroll sideways below md, so both must satisfy the contract
  // mobile-presentation.spec.ts enforces on [data-mobile-scroll-region]: the
  // attribute exempts their off-screen items from the overflow check, and
  // tabIndex is what lets a keyboard scroll to the items it hides. Asserted
  // here as well as in the e2e pass because only two of the seven screens that
  // render this shell are in that pass — a shell regression would otherwise be
  // caught on /settings and /account and nowhere else.
  it.each([
    ['section strip', 'Test settings sections'],
    ['sub-page rail', 'General pages'],
  ])('declares the %s as a keyboard-reachable scroll region', (_name, label) => {
    renderLayout();

    const nav = screen.getByRole('navigation', { name: label });
    expect(nav).toHaveAttribute('data-mobile-scroll-region');
    expect(nav).toHaveAttribute('tabindex', '0');
  });

  it('omits the rail for a section with no sub-pages', () => {
    renderLayout({ activeSection: 'alerts', activeSubPage: null });

    expect(screen.queryByRole('navigation', { name: 'Alerts pages' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
  });

  describe('pageHeader', () => {
    const renderWithHeader = (aside?: React.ReactNode) =>
      render(
        <SettingsLayout<Key, Page>
          sections={SECTIONS}
          activeSection="alerts"
          onSectionChange={vi.fn()}
          navLabel="Test settings sections"
          title="Test Settings"
          onBack={vi.fn()}
          backLabel="Back to tests"
          pageHeader={(controls) => (
            <header>
              <h1>Group header</h1>
              <div data-testid="group-actions">{controls}</div>
            </header>
          )}
          {...(aside ? { headerAside: aside } : {})}
        >
          <p>Body</p>
        </SettingsLayout>
      );

    it('replaces the shell title, subtitle and back button with the page header', () => {
      renderWithHeader();

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1, name: 'Group header' })).toBeInTheDocument();
      // On the line that describes the open section, not as a subtitle too.
      const shown = screen.getAllByText('Who gets told').filter((element) => !element.hasAttribute('hidden'));
      expect(shown).toHaveLength(1);
      // Each section button is described by its own text, open or not.
      expect(screen.getByRole('button', { name: 'Alerts' })).toHaveAccessibleDescription('Who gets told');
      expect(screen.getByTestId('admin-hub-hint')).toHaveTextContent('Who gets told');
      expect(screen.queryByRole('button', { name: 'Back to tests' })).not.toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: 'Test settings sections' })).toBeInTheDocument();
    });

    it('hands its header controls to the page header to place among its actions', () => {
      renderWithHeader(<button type="button">Help</button>);

      expect(within(screen.getByTestId('group-actions')).getByRole('button', { name: 'Help' })).toBeInTheDocument();
    });
  });
});

/**
 * On a phone both strips scroll sideways, and a section reached by a link or a
 * hub card (Members Settings → Suspension) opened with the strip scrolled to
 * its start and the active pill past the right edge, so nothing on screen said
 * which section was open.
 */
describe('SettingsLayout strips on a phone', () => {
  // jsdom lays nothing out, so geometry is supplied: a 300px strip, with the
  // active pill either past its right edge or inside it.
  const layOut = (label: string, activeLeft: number) =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const box = (left: number, width: number) => ({ left, width, right: left + width }) as DOMRect;
      if (this.tagName === 'NAV') return box(0, 300);
      if (this.tagName === 'BUTTON' && this.textContent?.startsWith(label)) return box(activeLeft, 80);
      return box(0, 0);
    });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scrolls the section strip to centre an active section that starts out of view', () => {
    layOut('Alerts', 500);
    renderLayout({ activeSection: 'alerts', activeSubPage: null });

    const strip = screen.getByRole('navigation', { name: 'Test settings sections' });
    expect(strip.scrollLeft).toBe(500 - (300 - 80) / 2);
  });

  it('leaves the section strip alone when the active section is already visible', () => {
    layOut('Alerts', 200);
    renderLayout({ activeSection: 'alerts', activeSubPage: null });

    expect(screen.getByRole('navigation', { name: 'Test settings sections' }).scrollLeft).toBe(0);
  });

  it('scrolls the sub-page strip to an active page that starts out of view', () => {
    layOut('Contact', 450);
    renderLayout({ activeSection: 'general', activeSubPage: 'contact' });

    expect(screen.getByRole('navigation', { name: 'General pages' }).scrollLeft).toBe(450 - (300 - 80) / 2);
  });
});
