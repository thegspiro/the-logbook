import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OperationsDashboard, OperationsItem } from '../../services/api';

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

import { renderWithRouter } from '../../test/utils';
import ChiefOperationsDashboard from './ChiefOperationsDashboard';

const item = (key: string, label: string, count: number, extra: Partial<OperationsItem> = {}): OperationsItem => ({
  key,
  label,
  severity: 'info',
  count,
  href: `/${key}`,
  ...extra,
});

const board = (sections: OperationsDashboard['sections']): OperationsDashboard => ({
  generated_at: '2026-11-05T12:00:00Z',
  timezone: 'America/New_York',
  sections,
});

const quietExceptions = {
  key: 'critical_exceptions',
  title: 'Critical exceptions',
  items: [
    item('unassigned_shift_officers', 'Shifts without an officer', 0),
    item('equipment_checks', 'Failed equipment checks', 0),
  ],
};

describe('ChiefOperationsDashboard', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
  });

  it('folds a section with nothing open into one all-clear line', async () => {
    renderWithRouter(<ChiefOperationsDashboard data={board([quietExceptions])} />);

    const section = screen.getByRole('region', { name: 'Critical exceptions' });
    expect(within(section).getByText('All clear · 2 checks')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: /Shifts without an officer/ })).not.toBeVisible();

    // The rows are still one click away, so each check can be opened.
    await userEvent.setup().click(within(section).getByText('All clear · 2 checks'));
    const row = within(section).getByRole('button', { name: /Shifts without an officer/ });
    expect(row).toBeVisible();
    expect(row).toHaveTextContent('None');
  });

  it.each([
    [0, 'today'],
    [1, '1 day old'],
    [3, '3 days old'],
  ])('says how old the oldest item is after %i days', (age, wording) => {
    renderWithRouter(
      <ChiefOperationsDashboard
        data={board([
          {
            key: 'pending_approvals',
            title: 'Pending approvals',
            items: [
              item('admin_hours', 'Admin hours', 2, { most_urgent: 'Oldest pending submission', oldest_age_days: age }),
            ],
          },
        ])}
      />
    );

    expect(screen.getByRole('button', { name: /Admin hours/ })).toHaveTextContent(
      `Oldest pending submission · ${wording}2`
    );
  });

  it('keeps a section open when any of its rows has something in it', () => {
    renderWithRouter(
      <ChiefOperationsDashboard
        data={board([
          {
            ...quietExceptions,
            items: [
              item('unassigned_shift_officers', 'Shifts without an officer', 2, { most_urgent: 'Nov 6 day shift' }),
              item('equipment_checks', 'Failed equipment checks', 0),
            ],
          },
        ])}
      />
    );

    const section = screen.getByRole('region', { name: 'Critical exceptions' });
    expect(within(section).queryByText(/All clear/)).not.toBeInTheDocument();
    expect(within(section).getByRole('button', { name: /Shifts without an officer/ })).toHaveTextContent(
      'Nov 6 day shift'
    );
    // The check that found nothing folds away instead of showing a 0.
    expect(within(section).getByText('1 other check clear')).toBeInTheDocument();
  });

  it('leaves out what is listed above it, without calling the section clear', () => {
    renderWithRouter(
      <ChiefOperationsDashboard
        listed={new Set(['unassigned_shift_officers', 'admin_hours'])}
        data={board([
          {
            ...quietExceptions,
            items: [
              item('unassigned_shift_officers', 'Shifts without an officer', 2),
              item('equipment_checks', 'Failed equipment checks', 0),
            ],
          },
          { key: 'pending_approvals', title: 'Pending approvals', items: [item('admin_hours', 'Admin hours', 3)] },
        ])}
      />
    );

    const section = screen.getByRole('region', { name: 'Critical exceptions' });
    expect(within(section).queryByText('Shifts without an officer')).not.toBeInTheDocument();
    expect(within(section).getByText('1 other check clear')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Pending approvals' })).not.toBeInTheDocument();
  });

  it('opens the row it was given', async () => {
    renderWithRouter(
      <ChiefOperationsDashboard
        data={board([
          { key: 'pending_approvals', title: 'Pending approvals', items: [item('admin_hours', 'Admin hours', 3)] },
        ])}
      />
    );

    await userEvent.setup().click(screen.getByRole('button', { name: /Admin hours/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/admin_hours');
  });
});
