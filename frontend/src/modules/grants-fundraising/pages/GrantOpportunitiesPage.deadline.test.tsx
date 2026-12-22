/**
 * A deadline that has passed reads Expired beside its date. The page worked
 * the label out but only ever drew the date, and the badge beside it was for
 * urgent deadlines alone, so a closed program looked like any other.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => false }),
}));

const listOpportunities = vi.fn();
vi.mock('../services/api', () => ({
  grantsService: {
    listOpportunities: (...args: unknown[]) => listOpportunities(...args) as unknown,
    updateOpportunity: vi.fn(),
  },
}));

import GrantOpportunitiesPage from './GrantOpportunitiesPage';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { GrantOpportunity } from '../types';
import { toLocalISODate } from '../../../utils/dateFormatting';

const daysFromToday = (days: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return toLocalISODate(d, 'UTC');
};

const opportunity = (overrides: Partial<GrantOpportunity>): GrantOpportunity => ({
  id: 'opp-1',
  organizationId: 'org-1',
  name: 'Lakeshore Volunteer Assistance',
  agency: null,
  description: null,
  eligibleUses: null,
  typicalAwardMin: null,
  typicalAwardMax: null,
  eligibilityCriteria: null,
  applicationUrl: null,
  programUrl: null,
  matchRequired: false,
  matchPercentage: null,
  matchDescription: null,
  deadlineType: 'fixed',
  deadlineDate: null,
  recurringSchedule: null,
  requiredDocuments: [],
  tags: [],
  category: 'equipment',
  federalProgramCode: null,
  isActive: true,
  notes: null,
  createdBy: null,
  createdAt: '2026-11-06T00:00:00Z',
  updatedAt: '2026-11-06T00:00:00Z',
  ...overrides,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <GrantOpportunitiesPage />
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('GrantOpportunitiesPage deadlines', () => {
  beforeEach(() => {
    listOpportunities.mockReset();
  });

  it('marks a passed deadline Expired', async () => {
    listOpportunities.mockResolvedValue([opportunity({ deadlineDate: daysFromToday(-9) })]);
    renderPage();
    expect(await screen.findByText('Expired')).toBeInTheDocument();
  });

  it('does not mark a deadline still ahead Expired', async () => {
    listOpportunities.mockResolvedValue([opportunity({ deadlineDate: daysFromToday(60) })]);
    renderPage();
    expect(await screen.findByText('Lakeshore Volunteer Assistance')).toBeInTheDocument();
    expect(screen.queryByText('Expired')).not.toBeInTheDocument();
  });
});
