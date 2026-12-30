/**
 * The admin hub advertises three sibling screens, and each one is gated
 * differently from the page itself.
 *
 * This page runs on `inventory.check_manage`. None of the three cards is
 * opened by that grant alone, which is the whole point: authoring a checklist,
 * reading its results, managing stock and editing department settings are
 * separate permissions. Two of the cards used to declare no requirement at all
 * and were shown to everyone who reached the page — including the seeded
 * President position, which holds `check_manage` without `check_view` and got
 * a refusal on Check reports.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';

const mockCheckPermission = vi.fn();
let mockUser: { station?: object } | null = null;
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    checkPermission: (...a: unknown[]) => mockCheckPermission(...a) as boolean,
    user: mockUser,
  }),
}));

// The template list does its own fetching; this suite is about the nav row.
vi.mock('../components/EquipmentCheckTemplateList', () => ({
  EquipmentCheckTemplateList: () => <div data-testid="template-list" />,
}));

import { ChecklistsAdminPage } from './ChecklistsAdminPage';

/** Grant exactly `held`, and nothing else. */
const grant = (...held: string[]) => {
  mockCheckPermission.mockImplementation((p: unknown) => held.includes(p as string));
};

// mockReset before installing a default, so one test's grant set cannot leak
// into the next block (CLAUDE.md pitfall #28).
beforeEach(() => {
  mockCheckPermission.mockReset();
  mockUser = null;
  grant();
});

describe('ChecklistsAdminPage related links', () => {
  it('hides every card when the viewer holds only this page’s own grant', () => {
    grant('inventory.check_manage');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.queryByRole('link', { name: /Check reports/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Expiring on apparatus/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Checklist settings/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Fleet readiness/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Check log/i })).toBeNull();
    // The page itself still renders — only the shortcuts are gated.
    expect(screen.getByTestId('template-list')).toBeInTheDocument();
  });

  it('leaves out the screens a shared station does not open', () => {
    grant('inventory.check_manage', 'inventory.check_view', 'settings.manage');
    mockUser = { station: {} };
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.getByRole('link', { name: /Check reports/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Catalog links/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Checklist settings/i })).toBeNull();
  });

  it('shows Check reports only to a holder of inventory.check_view', () => {
    grant('inventory.check_manage', 'inventory.check_view');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.getByRole('link', { name: /Check reports/i })).toHaveAttribute(
      'href',
      '/inventory/admin/checklists/reports'
    );
  });

  it('opens Expiring on apparatus for any one of its three grants', () => {
    // inventory.manage alone — neither check_view nor scheduling.manage.
    grant('inventory.check_manage', 'inventory.manage');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.getByRole('link', { name: /Expiring on apparatus/i })).toBeInTheDocument();
    // ...and that grant does not open the reports page.
    expect(screen.queryByRole('link', { name: /Check reports/i })).toBeNull();
  });

  it('shows Checklist settings to a department-settings holder', () => {
    grant('inventory.check_manage', 'organization.update_settings');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.getByRole('link', { name: /Checklist settings/i })).toBeInTheDocument();
  });

  it('is the President case: check_manage without check_view hides reports', () => {
    // The seeded President position, which is what made this a real defect
    // rather than a hypothetical one.
    grant('inventory.check_manage', 'inventory.manage', 'scheduling.manage');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.queryByRole('link', { name: /Check reports/i })).toBeNull();
    expect(screen.getByRole('link', { name: /Expiring on apparatus/i })).toBeInTheDocument();
  });

  // W46-5: the hub card promises fleet readiness and the check log, and this
  // page linked to neither.
  it('links to the fleet board and check log for the grants their routes admit', () => {
    grant('inventory.check_manage', 'inventory.check_view');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.getByRole('link', { name: /Fleet readiness/i })).toHaveAttribute('href', '/inventory/checklists');
    expect(screen.getByRole('link', { name: /Check log/i })).toHaveAttribute('href', '/inventory/checklists/log');
  });

  // The board's data needs check_view, so a schedule officer without it opened
  // a page that could only fail (EC2-36). The log has its own grants.
  it('does not offer the fleet board to a scheduling officer without check_view', () => {
    grant('inventory.check_manage', 'scheduling.manage');
    renderWithRouter(<ChecklistsAdminPage />);

    expect(screen.queryByRole('link', { name: /Fleet readiness/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Check log/i })).toBeInTheDocument();
  });

  // The row's name is announced once: the scrolling row is the landmark, not a
  // second element wrapped around it carrying the same label.
  it('names the related-screens row once, as the navigation landmark', () => {
    grant('inventory.check_manage', 'inventory.check_view');
    renderWithRouter(<ChecklistsAdminPage />);

    const row = screen.getByRole('navigation', { name: 'Related checklist screens' });
    expect(screen.getAllByLabelText('Related checklist screens')).toEqual([row]);
    expect(row).toHaveAttribute('data-mobile-scroll-region');
    expect(within(row).getByRole('link', { name: /Check reports/i })).toBeInTheDocument();
  });
});
