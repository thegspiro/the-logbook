import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { TrainingRecord } from '../types/training';

const getRecords = vi.fn();
const getUserWithRoles = vi.fn();

vi.mock('../services/api', () => ({
  trainingService: { getRecords: (...args: unknown[]) => getRecords(...args) as unknown },
  userService: { getUserWithRoles: (...args: unknown[]) => getUserWithRoles(...args) as unknown },
}));

vi.mock('../services/trainingServices', () => ({
  reportExportService: { exportReport: vi.fn() },
  documentService: {},
}));

vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return { ...actual, useParams: () => ({ userId: 'u1' }) };
});

import { MemberTrainingHistoryPage } from './MemberTrainingHistoryPage';

const record = (expiration_date: string): TrainingRecord =>
  ({
    id: `r-${expiration_date}`,
    user_id: 'u1',
    course_name: `Cert ${expiration_date}`,
    training_type: 'certification',
    status: 'completed',
    // Inside "This Year" on the faked date, so the default period lists it.
    completion_date: '2026-03-02',
    expiration_date,
    hours_completed: 8,
  }) as unknown as TrainingRecord;

describe('MemberTrainingHistoryPage certificate expiry', () => {
  beforeEach(() => {
    // Only Date is faked: the page's async loading still runs on real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    // 20:00 on 2026-09-30 in New York — already 2026-10-01 in UTC.
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    getRecords.mockReset();
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue({ id: 'u1', full_name: 'Dana Ruiz', username: 'druiz', roles: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not mark a certificate expired on its last valid day in the department timezone', async () => {
    getRecords.mockResolvedValue([record('2026-09-30')]);

    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('Cert 2026-09-30')).toBeInTheDocument();
    expect(screen.queryByText('Expired', { selector: 'li span' })).not.toBeInTheDocument();
    expect(screen.getByText('Expiring soon')).toBeInTheDocument();
  });

  it('marks a certificate expired once the department date has passed it', async () => {
    getRecords.mockResolvedValue([record('2026-09-29')]);

    renderWithRouter(<MemberTrainingHistoryPage />);

    expect(await screen.findByText('Cert 2026-09-29')).toBeInTheDocument();
    expect(screen.getByText('Expired', { selector: 'li span' })).toBeInTheDocument();
  });

  it('does not count a voided certificate as expired', async () => {
    // Voiding keeps the expiry date; the server counts expirations on
    // completed records only.
    getRecords.mockResolvedValue([{ ...record('2026-06-01'), status: 'cancelled', voided_at: '2026-07-01T00:00:00Z' }]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    renderWithRouter(<MemberTrainingHistoryPage />);
    expect(await screen.findByText('Cert 2026-06-01')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter training records by status'), 'expired');

    expect(screen.queryByText('Cert 2026-06-01')).not.toBeInTheDocument();
  });
});
