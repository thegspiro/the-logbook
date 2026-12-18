/**
 * What the generated trail says, and — more importantly — what it offers.
 *
 * The component's failure mode is not a missing crumb but a crumb that looks
 * like a way back and is not one: a path no `<Route>` declares lands on the
 * dashboard, and a route the viewer cannot open lands on Access Denied. Both
 * render identically to a working link, so each case is asserted on the
 * rendered element's role rather than on its text.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router';

const mockCheckPermission = vi.fn();
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean }),
}));

import { Breadcrumbs } from './Breadcrumbs';

const grant = (...held: string[]) =>
  mockCheckPermission.mockImplementation((permission: unknown) => held.includes(permission as string));

const renderAt = (pathname: string, ui = <Breadcrumbs />) => {
  window.history.replaceState({}, '', pathname);
  return render(<BrowserRouter>{ui}</BrowserRouter>);
};

const trail = () => screen.getByRole('navigation', { name: /breadcrumb/i });

/** Crumbs announced as the page you are on. Exactly one, or none on a trimmed trail. */
const currentCrumbs = () =>
  within(trail()).queryAllByText((_content, node) => node?.getAttribute('aria-current') === 'page');
const crumbLinks = () =>
  within(trail())
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href'))
    // The home icon is chrome, not a crumb.
    .filter((href) => href !== '/dashboard');

describe('Breadcrumbs', () => {
  beforeEach(() => {
    // mockReset, not clearAllMocks: an implementation set by one block outlives
    // clearAllMocks and the next block would run on its grants.
    mockCheckPermission.mockReset();
    grant();
  });

  it('names an administration hub the way the hub names itself', () => {
    grant('scheduling.manage');
    renderAt('/scheduling/admin/templates');

    expect(within(trail()).getByRole('link', { name: 'Scheduling Administration' })).toHaveAttribute(
      'href',
      '/scheduling/admin'
    );
  });

  it('marks the page you are on, and only that one', () => {
    grant('scheduling.manage');
    renderAt('/scheduling/admin/templates');

    expect(currentCrumbs()).toHaveLength(1);
    expect(currentCrumbs()[0]).toHaveTextContent('Templates');
  });

  it('claims no current crumb when the URL ends in a record id', () => {
    // The id is skipped for display, so no crumb names the record and none may
    // claim to be it. /members/admin/edit is not a route either, so "Edit"
    // renders as plain text — it must not become a link to the dashboard.
    grant('members.manage');
    renderAt('/members/admin/edit/8f14e45f-ceea-467a-9f6b-1a2b3c4d5e6f');

    expect(currentCrumbs()).toHaveLength(0);
    expect(within(trail()).getByText('Edit')).not.toHaveAttribute('href');
    expect(crumbLinks()).not.toContain('/members/admin/edit');
  });

  it('keeps the list link on a detail route that ends in a record id', () => {
    // The crumb before a skipped id is the collection the record came from, not
    // the record. Stripping its link to mark it "current" took away the only
    // route back to the list and announced a page the viewer is not on.
    grant('fundraising.view');
    renderAt('/grants/applications/8f14e45f-ceea-467a-9f6b-1a2b3c4d5e6f');

    expect(currentCrumbs()).toHaveLength(0);
    expect(within(trail()).getByRole('link', { name: 'Applications' })).toHaveAttribute('href', '/grants/applications');
  });

  it('does not link a path no route declares', () => {
    // Only /new and /:templateId are declared under
    // /inventory/admin/checklists/templates; the bare path is not a route, so
    // App.tsx's catch-all would show "Page not found".
    grant('inventory.manage', 'inventory.check_manage');
    renderAt('/inventory/admin/checklists/templates/new');

    expect(within(trail()).getByText('Templates')).not.toHaveAttribute('href');
    expect(crumbLinks()).toEqual(['/inventory', '/inventory/admin', '/inventory/admin/checklists']);
  });

  it('does not link a route the viewer cannot open', () => {
    // A checklist manager holds inventory.check_manage, which opens
    // /inventory/admin/checklists but neither /inventory (inventory.manage) nor
    // — on its own — the hub. checkPermission is exact match plus module
    // wildcard, so ancestry grants nothing.
    grant('inventory.check_manage');
    renderAt('/inventory/admin/checklists/reports');

    expect(within(trail()).getByText('Inventory')).not.toHaveAttribute('href');
    expect(crumbLinks()).toEqual(['/inventory/admin', '/inventory/admin/checklists']);
  });

  it('links an ancestor once the viewer holds a grant it accepts', () => {
    grant('inventory.manage');
    renderAt('/inventory/admin/checklists/reports');

    expect(crumbLinks()).toContain('/inventory');
  });

  it('leaves an explicit trail to its caller', () => {
    // TrainingProgramsPage resolves its own Admin crumb against the viewer's
    // grants; re-filtering here would drop crumbs the caller meant to show.
    renderAt(
      '/training/programs',
      <Breadcrumbs items={[{ label: 'Training', path: '/training' }, { label: 'Programs' }]} />
    );

    expect(crumbLinks()).toEqual(['/training']);
    expect(within(trail()).getByText('Programs')).toHaveAttribute('aria-current', 'page');
  });

  it('renders nothing for a generated trail of one crumb', () => {
    renderAt('/members');

    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();
  });

  describe('underHub', () => {
    it('splices the hub in after the ancestor it shares with the page', () => {
      // /training/admin and /training/programs are siblings, so no amount of
      // walking the URL produces the hub crumb.
      grant('training.manage');
      renderAt('/training/programs', <Breadcrumbs underHub="/training/admin" />);

      expect(crumbLinks()).toEqual(['/training', '/training/admin']);
      expect(within(trail()).getByRole('link', { name: 'Training Administration' })).toBeInTheDocument();
      expect(currentCrumbs()[0]).toHaveTextContent('Programs');
    });

    it('omits the hub for a viewer whose grants do not open it', () => {
      // Replaces the hand-rolled `canManage ? … : []`: a member browsing the
      // programme library from the member navigation is not under Admin, and
      // offering the crumb would send them to a refusal.
      grant();
      renderAt('/training/programs', <Breadcrumbs underHub="/training/admin" />);

      expect(within(trail()).queryByText('Training Administration')).not.toBeInTheDocument();
      expect(currentCrumbs()[0]).toHaveTextContent('Programs');
    });

    it('names the hub the way the registry does, not the way a caller guessed', () => {
      // The two pages that hand-rolled this trail called the hub "Admin" while
      // the hub, the navigation and the registry called it "Training
      // Administration". One name per page.
      grant('training.manage');
      renderAt('/training/programs', <Breadcrumbs underHub="/training/admin" />);

      expect(within(trail()).queryByText('Admin')).not.toBeInTheDocument();
    });

    it('adds nothing when the hub is already an ancestor', () => {
      // /scheduling/admin/reports sits under its hub, so the generated trail
      // already carries it; splicing would repeat it.
      grant('scheduling.manage');
      renderAt('/scheduling/admin/reports', <Breadcrumbs underHub="/scheduling/admin" />);

      expect(crumbLinks()).toEqual(['/scheduling', '/scheduling/admin']);
    });

    it('adds nothing for a hub the registry does not carry', () => {
      // A typo must cost the trail its hub, never the page it decorates.
      grant('training.manage');
      renderAt('/training/programs', <Breadcrumbs underHub="/training/nope" />);

      expect(crumbLinks()).toEqual(['/training']);
    });

    it('reaches Inventory Administration from a page outside its URL space', () => {
      // Most of Inventory's admin pages sit under /inventory/admin and reach
      // the hub by the URL alone. Temporary Loans, Storage Areas and Import do
      // not, and their generated trail stopped at /inventory — the items
      // catalogue, which is a different page from the hub that links to them.
      grant('inventory.manage');
      renderAt('/inventory/checkouts', <Breadcrumbs underHub="/inventory/admin" />);

      expect(crumbLinks()).toEqual(['/inventory', '/inventory/admin']);
      expect(within(trail()).getByRole('link', { name: 'Inventory Administration' })).toBeInTheDocument();
    });

    it('names the loans page the way the hub card and its heading do', () => {
      // The segment is "checkouts" while the card and the <h1> both say
      // "Temporary Loans" — the drift the registry entry exists to close.
      grant('inventory.manage');
      renderAt('/inventory/checkouts', <Breadcrumbs underHub="/inventory/admin" />);

      expect(currentCrumbs()[0]).toHaveTextContent('Temporary Loans');
      expect(within(trail()).queryByText('Checkouts')).not.toBeInTheDocument();
    });

    it('reaches Members Administration from the scanner', () => {
      grant('members.manage');
      renderAt('/members/scan', <Breadcrumbs underHub="/members/admin" />);

      expect(crumbLinks()).toEqual(['/members', '/members/admin']);
      expect(currentCrumbs()[0]).toHaveTextContent('Scan Member ID');
    });

    it('omits the hub for a scanner user whose grant does not open it', () => {
      // The asymmetry is specific to this page and runs the opposite way to the
      // usual one: users.view opens the scanner but is deliberately NOT an
      // administrative grant, so a quartermaster reaches a page whose hub is
      // closed to them. The gate is the hub's, not the page's.
      grant('users.view');
      renderAt('/members/scan', <Breadcrumbs underHub="/members/admin" />);

      expect(within(trail()).queryByText('Members Administration')).not.toBeInTheDocument();
      expect(currentCrumbs()[0]).toHaveTextContent('Scan Member ID');
    });

    it('hyphenates the check-in station the way its heading does', () => {
      // Title-casing the segment gives "Check In Station", which is a second
      // name for one page.
      grant('members.manage');
      renderAt('/members/check-in-station', <Breadcrumbs underHub="/members/admin" />);

      expect(currentCrumbs()[0]).toHaveTextContent('Check-In Station');
    });
  });

  describe('compactOnPhone', () => {
    // The back link only replaces the trail below 640px, by class; jsdom lays
    // nothing out, so these assert which parent it names and where it goes.
    const backLink = () =>
      screen.getAllByRole('link').find((link) => !within(trail()).queryAllByRole('link').includes(link));

    it('offers the immediate parent when the viewer may open it', () => {
      grant('inventory.check_manage', 'inventory.check_view', 'inventory.manage');
      renderAt('/inventory/admin/checklists/supply', <Breadcrumbs compactOnPhone />);

      expect(backLink()).toHaveAttribute('href', '/inventory/admin/checklists');
      expect(trail()).toHaveClass('max-sm:hidden');
    });

    // A checklist officer holding only check_view reaches the supply worklist
    // but not the checklist admin above it; the link must not lead to Access
    // Denied.
    it('skips a parent the viewer cannot open', () => {
      grant('inventory.check_view');
      renderAt('/inventory/admin/checklists/supply', <Breadcrumbs compactOnPhone />);

      expect(backLink()?.getAttribute('href')).not.toBe('/inventory/admin/checklists');
    });

    it('leaves the trail alone without the option', () => {
      grant('inventory.check_manage');
      renderAt('/inventory/admin/checklists/supply');

      expect(trail()).not.toHaveClass('max-sm:hidden');
      expect(backLink()).toBeUndefined();
    });
  });

  describe('omitCurrentPage', () => {
    it('ends the trail at the parent', () => {
      grant('inventory.manage');
      renderAt('/inventory/admin/store', <Breadcrumbs omitCurrentPage />);

      expect(within(trail()).queryByText('Department Store')).not.toBeInTheDocument();
      expect(crumbLinks()).toEqual(['/inventory', '/inventory/admin']);
    });

    it('claims no crumb as the current page, and keeps the last one a link', () => {
      // The last crumb is now the parent, so marking it aria-current would tell
      // a screen reader the viewer is on a page they are not on — and making it
      // a plain span would cost them the step up the trail exists to offer.
      grant('inventory.manage');
      renderAt('/inventory/admin/store', <Breadcrumbs omitCurrentPage />);

      expect(currentCrumbs()).toHaveLength(0);
      expect(within(trail()).getByRole('link', { name: 'Inventory Administration' })).toHaveAttribute(
        'href',
        '/inventory/admin'
      );
    });

    it('still renders when trimming leaves a single parent crumb', () => {
      // The one-crumb suppression exists so a top-level page does not restate
      // its own <h1>. A trimmed crumb is the parent, not a restatement, and
      // suppressing it would leave a hub with no route up at all.
      grant('inventory.manage');
      renderAt('/inventory/admin', <Breadcrumbs omitCurrentPage />);

      expect(crumbLinks()).toEqual(['/inventory']);
      expect(within(trail()).queryByText('Inventory Administration')).not.toBeInTheDocument();
    });

    it('leaves an explicit trail whole', () => {
      // A caller passing items wrote the crumbs it wants shown; deleting the
      // last of them is a different operation from trimming a derived trail.
      renderAt(
        '/training/programs',
        <Breadcrumbs omitCurrentPage items={[{ label: 'Training', path: '/training' }, { label: 'Programs' }]} />
      );

      expect(within(trail()).getByText('Programs')).toHaveAttribute('aria-current', 'page');
    });

    it('does not call an explicit trail that ends in a link the current page', () => {
      // An admin record page's trail ends at its parent list, a link; marking
      // that link aria-current would say the viewer is on the list.
      renderAt(
        '/members/admin/edit/8f14e45f-ceea-467a-9f6b-1a2b3c4d5e6f',
        <Breadcrumbs omitCurrentPage items={[{ label: 'Members Administration', path: '/members/admin' }]} />
      );

      expect(currentCrumbs()).toHaveLength(0);
      expect(crumbLinks()).toEqual(['/members/admin']);
    });

    it('keeps the parent list when the URL ends in a record id', () => {
      // No crumb names the record, so the last crumb is already the parent.
      // Dropping it left /integrations/:id with no trail at all.
      grant('integrations.manage');
      renderAt('/integrations/8f14e45f-ceea-467a-9f6b-1a2b3c4d5e6f', <Breadcrumbs omitCurrentPage />);

      expect(crumbLinks()).toEqual(['/integrations']);
      expect(currentCrumbs()).toHaveLength(0);
    });
  });

  describe('rootCrumb', () => {
    const root = { label: 'Administration' };

    it('leads a generated trail', () => {
      grant('members.manage');
      renderAt('/members/admin/waivers', <Breadcrumbs omitCurrentPage rootCrumb={root} />);

      const labels = within(trail())
        .getAllByRole('listitem')
        .map((item) => item.textContent);
      expect(labels).toEqual(['', 'Administration', 'Members', 'Members Administration']);
    });

    it('is not repeated when the URL already starts with it', () => {
      renderAt('/admin/audit-log', <Breadcrumbs omitCurrentPage rootCrumb={root} />);

      expect(within(trail()).getAllByText('Administration')).toHaveLength(1);
    });

    it('gives a top-level page a trail, without calling the root the current page', () => {
      // /setup trims to nothing; the root alone is still the way the page is
      // placed, and it is not a page named "Administration".
      renderAt('/setup', <Breadcrumbs omitCurrentPage rootCrumb={root} />);

      expect(within(trail()).getByText('Administration')).not.toHaveAttribute('aria-current');
      expect(currentCrumbs()).toHaveLength(0);
    });

    it('leads an explicit empty trail', () => {
      renderAt('/settings', <Breadcrumbs omitCurrentPage items={[]} rootCrumb={root} />);

      expect(within(trail()).getByText('Administration')).toBeInTheDocument();
      expect(currentCrumbs()).toHaveLength(0);
    });
  });
});
