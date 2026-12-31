import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderWithRouter } from '../test/utils';

const mockGetComplianceReport = vi.fn();
const withheld = vi.hoisted(() => ({ current: '' }));
const station = vi.hoisted(() => ({ current: null as { id: string } | null }));
const mockGetCallVolumeReport = vi.fn();
vi.mock('../modules/scheduling/services/api', () => ({
  schedulingService: {
    getMemberHoursReport: vi
      .fn()
      .mockResolvedValue({ members: [], period_start: '2026-09-01', period_end: '2026-09-29' }),
    getCoverageReport: vi.fn().mockResolvedValue([]),
    getCallVolumeReport: (...a: unknown[]) => mockGetCallVolumeReport(...a) as unknown,
    getAvailability: vi.fn().mockResolvedValue([]),
    getComplianceReport: (...a: unknown[]) => mockGetComplianceReport(...a) as unknown,
  },
}));

vi.mock('../hooks/useRanks', () => ({ useRanks: () => ({ formatRank: (r: string) => r, ranks: [], loading: false }) }));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { checkPermission: (permission: string) => boolean }) => unknown) => {
    const state = {
      user: { station: station.current },
      checkPermission: (permission: string) => permission !== withheld.current,
    };
    return selector ? selector(state) : state;
  },
}));
vi.mock('./scheduling/ExternalApparatusSummary', () => ({ ExternalApparatusSummary: () => null }));
vi.mock('./scheduling/ExternalShiftsReview', () => ({ ExternalShiftsReview: () => <p>Outside shifts to review</p> }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { SchedulingReportsPage } from './SchedulingReportsPage';

const requirement = (overrides: Record<string, unknown>) => ({
  requirement_id: 'req',
  requirement_name: 'Requirement',
  requirement_type: 'hours',
  required_value: 20,
  frequency: 'one_time',
  period_start: '2025-09-29',
  period_end: '2026-09-29',
  members: [],
  total_members: 0,
  compliant_count: 0,
  non_compliant_count: 0,
  compliance_rate: 0,
  ...overrides,
});

beforeEach(() => {
  withheld.current = '';
  station.current = null;
  mockGetCallVolumeReport.mockReset();
  mockGetCallVolumeReport.mockResolvedValue({ periods: [], avg_response_seconds: null });
  mockGetComplianceReport.mockReset();
  mockGetComplianceReport.mockResolvedValue({
    requirements: [
      requirement({ requirement_id: 'empty', requirement_name: 'Supervised Driving Hours' }),
      requirement({
        requirement_id: 'held',
        requirement_name: 'Annual Hazmat Hours',
        total_members: 27,
        compliant_count: 1,
        non_compliant_count: 26,
        compliance_rate: 3.7,
      }),
    ],
    reference_date: '2026-09-29',
    total_requirements: 2,
  });
});

describe('SchedulingReportsPage tabs', () => {
  it('offers Availability only with the grant its report is read with', () => {
    const { unmount } = renderWithRouter(<SchedulingReportsPage />);
    expect(screen.getByRole('tab', { name: /Availability/ })).toBeInTheDocument();
    unmount();

    withheld.current = 'scheduling.assign';
    renderWithRouter(<SchedulingReportsPage />);
    expect(screen.queryByRole('tab', { name: /Availability/ })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Coverage/ })).toBeInTheDocument();
  });
});

describe('SchedulingReportsPage shift compliance', () => {
  it('reads a requirement nobody is held to as not applicable, not as 0%', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SchedulingReportsPage />);

    await user.click(screen.getByRole('tab', { name: /Shift Compliance/ }));
    await user.click(await screen.findByRole('button', { name: 'Check Compliance' }));

    const empty = await screen.findByRole('button', { name: /Supervised Driving Hours/ });
    expect(empty).toHaveTextContent('Not applicable');
    expect(empty).not.toHaveTextContent('0/0 compliant');

    const held = screen.getByRole('button', { name: /Annual Hazmat Hours/ });
    expect(held).toHaveTextContent('1/27 compliant');
  });

  it('does not call everyone compliant when nobody is held to the requirement', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SchedulingReportsPage />);
    await user.click(screen.getByRole('tab', { name: /Shift Compliance/ }));
    await user.click(await screen.findByRole('button', { name: 'Check Compliance' }));
    await user.click(await screen.findByRole('button', { name: /Supervised Driving Hours/ }));
    await user.click(screen.getByRole('button', { name: 'Non-Compliant Only' }));

    expect(await screen.findByText('No member is held to this requirement.')).toBeInTheDocument();
    expect(screen.queryByText(/All members are compliant/)).not.toBeInTheDocument();
  });

  // Stored as "biannual" for a two-year cycle, which reads as twice a year.
  it('says how often as the requirement form does', async () => {
    mockGetComplianceReport.mockResolvedValue({
      requirements: [requirement({ requirement_name: 'Officer Shifts', frequency: 'biannual' })],
      reference_date: '2026-09-29',
      total_requirements: 1,
    });
    const user = userEvent.setup();
    renderWithRouter(<SchedulingReportsPage />);
    await user.click(screen.getByRole('tab', { name: /Shift Compliance/ }));
    await user.click(await screen.findByRole('button', { name: 'Check Compliance' }));

    const row = await screen.findByRole('button', { name: /Officer Shifts/ });
    expect(row).toHaveTextContent('Every 2 years');
    expect(row).not.toHaveTextContent(/biannual/i);
  });

  it('labels the summary totals as requirement checks, not members', async () => {
    // Each requirement grades its own cohort, so the totals sum
    // member-requirement pairs; a member under two requirements counts twice.
    mockGetComplianceReport.mockResolvedValue({
      requirements: [
        requirement({ requirement_id: 'a', total_members: 3, compliant_count: 2, non_compliant_count: 1 }),
        requirement({ requirement_id: 'b', total_members: 3, compliant_count: 3, non_compliant_count: 0 }),
      ],
      reference_date: '2026-09-29',
      total_requirements: 2,
    });
    const user = userEvent.setup();
    renderWithRouter(<SchedulingReportsPage />);

    await user.click(screen.getByRole('tab', { name: /Shift Compliance/ }));
    await user.click(await screen.findByRole('button', { name: 'Check Compliance' }));

    expect(await screen.findByText('Requirement Checks')).toBeInTheDocument();
    expect(screen.getByText('Checks Met')).toBeInTheDocument();
    expect(screen.getByText('Checks Not Met')).toBeInTheDocument();
    // 3 + 3 checks across two requirements: the pair count, labelled as such.
    expect(screen.getByText('6')).toBeInTheDocument();
    expect(screen.queryByText('Total Members')).not.toBeInTheDocument();
    expect(screen.queryByText('Non-Compliant')).not.toBeInTheDocument();
  });

  it('names an open window rather than formatting a missing date', async () => {
    // A one-time shifts requirement counts every shift on record, so the
    // report sends no window bounds; formatting them read "N/A — N/A".
    mockGetComplianceReport.mockResolvedValue({
      requirements: [
        requirement({
          requirement_id: 'lifetime',
          requirement_name: 'Probationary Shifts',
          requirement_type: 'shifts',
          period_start: null,
          period_end: null,
        }),
      ],
      reference_date: '2026-09-29',
      total_requirements: 1,
    });
    const user = userEvent.setup();
    renderWithRouter(<SchedulingReportsPage />);

    await user.click(screen.getByRole('tab', { name: /Shift Compliance/ }));
    await user.click(await screen.findByRole('button', { name: 'Check Compliance' }));

    const row = await screen.findByRole('button', { name: /Probationary Shifts/ });
    expect(row).toHaveTextContent('All shifts on record');
    expect(row).not.toHaveTextContent('N/A');
  });
});

describe('SchedulingReportsPage call volume', () => {
  it("shows the server's average over every call, not the average of the days", async () => {
    // Nine calls at 300 seconds one day and one at 900 the next is 6 minutes
    // a call; the two daily averages would come to 10.
    mockGetCallVolumeReport.mockResolvedValue({
      periods: [
        { period: '2026-09-01', total_calls: 9, by_type: {}, avg_response_seconds: 300 },
        { period: '2026-09-02', total_calls: 1, by_type: {}, avg_response_seconds: 900 },
      ],
      avg_response_seconds: 360,
    });
    const user = userEvent.setup();
    renderWithRouter(<SchedulingReportsPage />);

    await user.click(screen.getByRole('tab', { name: /Call Volume/ }));
    await user.click(await screen.findByRole('button', { name: 'Generate Report' }));

    expect(await screen.findByText('6m 0s')).toBeInTheDocument();
  });
});

describe('shifts logged with other departments', () => {
  // The server refuses everybody's outside shifts at a shared station.
  it.each([
    ['are reviewed on the officer’s own device', null, 1],
    ['are not reviewed at a shared station', { id: 's1' }, 0],
  ])('%s', async (_name, at, reviews) => {
    station.current = at;
    renderWithRouter(<SchedulingReportsPage />);
    await userEvent.click(await screen.findByRole('button', { name: /generate|run|search/i }));
    await screen.findByText(reviews ? 'Outside shifts to review' : /reviewed on your own phone or computer/);
    expect(screen.queryAllByText('Outside shifts to review')).toHaveLength(reviews);
  });
});
