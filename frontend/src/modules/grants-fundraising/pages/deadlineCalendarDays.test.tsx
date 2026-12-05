/**
 * A grant deadline is a calendar date ("2026-10-15"), not an instant. The
 * pipeline card and the opportunity cards read it as UTC midnight and compared
 * it with the clock, so a deadline read overdue for the whole of its own day,
 * and west of UTC an evening read the next day's deadline as "0d left" and
 * today's as Expired. They now count whole days from the department's today.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { GrantApplication, GrantOpportunity } from '../types';

const { zone } = vi.hoisted(() => ({ zone: { current: 'UTC' } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => zone.current }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => false }),
}));
vi.mock('@/services/memberDirectoryService', () => ({
  memberDirectoryService: { getDirectory: () => Promise.resolve([]) },
}));

const { listApplicationsPage, listOpportunities } = vi.hoisted(() => ({
  listApplicationsPage: vi.fn(),
  listOpportunities: vi.fn(),
}));
vi.mock('../services/api', () => ({
  grantsService: {
    listApplicationsPage: (...a: unknown[]) => listApplicationsPage(...a) as unknown,
    listOpportunities: (...a: unknown[]) => listOpportunities(...a) as unknown,
    updateOpportunity: vi.fn(),
  },
}));

import GrantApplicationsPage from './GrantApplicationsPage';
import GrantOpportunitiesPage from './GrantOpportunitiesPage';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const application = (deadline: string): GrantApplication =>
  ({
    id: `app-${deadline}`,
    grantProgramName: `Program due ${deadline}`,
    grantAgency: 'FEMA',
    applicationStatus: 'submitted',
    priority: 'medium',
    applicationDeadline: deadline,
  }) as unknown as GrantApplication;

const opportunity = (deadline: string): GrantOpportunity =>
  ({
    id: `opp-${deadline}`,
    organizationId: 'org-1',
    name: `Fund due ${deadline}`,
    agency: 'FEMA',
    description: null,
    deadlineType: 'annual',
    deadlineDate: deadline,
    requiredDocuments: [],
    tags: [],
    category: 'equipment',
    isActive: true,
    matchRequired: false,
  }) as unknown as GrantOpportunity;

describe('grant deadlines count calendar days', () => {
  beforeEach(() => {
    listApplicationsPage.mockReset();
    listOpportunities.mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not read a pipeline card overdue on its deadline day', async () => {
    zone.current = 'UTC';
    vi.setSystemTime(new Date('2026-10-15T15:00:00Z'));
    listApplicationsPage.mockResolvedValue({
      items: [application('2026-10-15'), application('2026-10-14')],
      total: 2,
    });
    render(
      <MemoryRouter initialEntries={['/grants/applications?status=submitted']}>
        <GrantApplicationsPage />
      </MemoryRouter>
    );

    const today = await screen.findByText(/Deadline: 10\/15\/2026/);
    expect(today).not.toHaveClass('text-red-800');
    expect(screen.getByText(/Deadline: 10\/14\/2026/)).toHaveClass('text-red-800');
  });

  it("counts an opportunity's days from the department's today", async () => {
    // 03:00 UTC on the 15th is still the evening of the 14th in Los Angeles.
    zone.current = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-10-15T03:00:00Z'));
    listOpportunities.mockResolvedValue([opportunity('2026-10-14'), opportunity('2026-10-15')]);
    render(
      <MemoryRouter>
        <ConfirmProvider>
          <GrantOpportunitiesPage />
        </ConfirmProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('1d left')).toBeInTheDocument();
    expect(screen.getByText('Due today')).toBeInTheDocument();
    expect(screen.queryByText('Expired')).not.toBeInTheDocument();
  });
});
