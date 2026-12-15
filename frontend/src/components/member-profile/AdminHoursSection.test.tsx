import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import AdminHoursSection from './AdminHoursSection';
import type { AdminHoursComplianceItem, AdminHoursSummary } from '../../modules/admin-hours/types';

const summary: AdminHoursSummary = {
  totalHours: 1.75,
  totalEntries: 1,
  approvedHours: 1.75,
  approvedEntries: 1,
  pendingHours: 0,
  pendingEntries: 0,
  byCategory: [],
  periodStart: null,
  periodEnd: null,
};

const item = (overrides: Partial<AdminHoursComplianceItem> = {}): AdminHoursComplianceItem => ({
  categoryId: 'cat-1',
  categoryName: 'Station Duty',
  categoryColor: null,
  requiredHours: 12,
  loggedHours: 6,
  frequency: 'annual',
  status: 'non_compliant',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  ...overrides,
});

const renderSection = (req: AdminHoursComplianceItem) =>
  render(
    <MemoryRouter>
      <AdminHoursSection adminHoursSummary={summary} adminHoursCompliance={[req]} />
    </MemoryRouter>
  );

describe('AdminHoursSection', () => {
  it('shows a short requirement as logged against required', () => {
    renderSection(item());
    expect(screen.getByText('6 / 12 hrs')).toBeInTheDocument();
    expect(screen.getByText('Incomplete')).toBeInTheDocument();
  });

  it('reads met wherever the server graded it met', () => {
    // An off-quarter target met on the recorded minutes: the server sends the
    // quarter-hour 1.75 and grades it compliant against 1.83. Deciding met
    // here printed 1.58 / 1.83 beside "Complete".
    renderSection(item({ requiredHours: 1.83, loggedHours: 1.75, status: 'compliant' }));
    expect(screen.getByText('1.83 / 1.83 hrs')).toBeInTheDocument();
    expect(screen.getByText('Complete')).toBeInTheDocument();
  });
});
