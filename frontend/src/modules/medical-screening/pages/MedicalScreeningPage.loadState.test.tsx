/**
 * Pass 8: each tab shows its own list's state.
 *
 * One `isLoading` and one `error` served both list tabs. The Requirements
 * load error sat beside "No screening requirements yet." — which reads as an
 * empty department, not a failed request — and a later fetch on any list
 * cleared it. Whichever list finished first lowered the shared flag, so the
 * Records tab announced "No screening records yet." while its own request was
 * still in flight.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ScreeningRecord, ScreeningRequirement } from '../types';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { useAuthStore } from '../../../stores/authStore';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';

const listRequirements = vi.fn();
const listRecords = vi.fn();
const getExpiringScreenings = vi.fn();
const getInfoPage = vi.fn();
const getComplianceRoster = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listRequirements: (...a: unknown[]) => listRequirements(...a) as unknown,
    listRecords: (...a: unknown[]) => listRecords(...a) as unknown,
    listSubjects: () => Promise.resolve({ members: [], prospects: [] }),
    getExpiringScreenings: (...a: unknown[]) => getExpiringScreenings(...a) as unknown,
    getInfoPage: (...a: unknown[]) => getInfoPage(...a) as unknown,
    getComplianceRoster: (...a: unknown[]) => getComplianceRoster(...a) as unknown,
  },
}));

import { MedicalScreeningPage } from './MedicalScreeningPage';

const requirement: ScreeningRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual physical',
  screening_type: 'physical_exam',
  due_basis: 'after_visit',
  frequency_months: 12,
  is_active: true,
  grace_period_days: 30,
  required_for_duty: false,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  position_costs: [],
  billing_cadence: 'per_visit',
};

const record: ScreeningRecord = {
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  user_name: 'Devon Ellis',
  requirement_id: 'req-1',
  requirement_name: 'Annual physical',
  screening_type: 'physical_exam',
  status: 'passed',
  completed_date: '2026-10-01',
  self_recorded: false,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
};

const signInWith = (permissions: string[]): void =>
  useAuthStore.setState({
    user: {
      id: 'me',
      username: 'officer',
      email: 'officer@example.com',
      organization_id: 'org-1',
      timezone: 'America/New_York',
      roles: [],
      positions: [],
      rank: null,
      membership_type: 'active',
      permissions,
      is_active: true,
      email_verified: true,
      mfa_enabled: false,
      password_expired: false,
      must_change_password: false,
      bottom_nav_slots: null,
    },
  });

const renderTab = (tab: 'requirements' | 'records' | 'compliance' | 'info') =>
  render(
    <MemoryRouter initialEntries={[`/medical-screening?tab=${tab}`]}>
      <ConfirmProvider>
        <MedicalScreeningPage />
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('MedicalScreeningPage — per-tab load state', () => {
  beforeEach(() => {
    listRequirements.mockReset();
    listRecords.mockReset();
    getExpiringScreenings.mockReset();
    getInfoPage.mockReset();
    getComplianceRoster.mockReset();
    getExpiringScreenings.mockResolvedValue([]);
    useMedicalScreeningStore.setState({ requirements: [], records: [], expiringScreenings: [] });
    signInWith(['medical_screening.view']);
  });

  it('shows a failed Requirements load in place of the empty list', async () => {
    listRequirements.mockRejectedValue(new Error('Requirements could not be loaded'));
    listRecords.mockResolvedValue({ records: [record], total: 1 });
    renderTab('requirements');

    expect(await screen.findByText('Requirements could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText('No screening requirements yet.')).not.toBeInTheDocument();
  });

  it('does not carry the Requirements error onto the Records tab', async () => {
    listRequirements.mockRejectedValue(new Error('Requirements could not be loaded'));
    listRecords.mockResolvedValue({ records: [record], total: 1 });
    renderTab('records');

    expect(await screen.findByText(/Devon Ellis/)).toBeInTheDocument();
    expect(screen.queryByText('Requirements could not be loaded')).not.toBeInTheDocument();
  });

  it('keeps the Records tab loading until its own request finishes', async () => {
    listRequirements.mockResolvedValue([requirement]);
    listRecords.mockReturnValue(new Promise(() => undefined));
    renderTab('records');

    await vi.waitFor(() => expect(listRequirements).toHaveBeenCalled());
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('No screening records yet.')).not.toBeInTheDocument();
  });

  it('says when the expiring check failed, rather than showing no banner', async () => {
    // Pass 9: an absent banner reads as "nothing expires in 30 days".
    listRequirements.mockResolvedValue([requirement]);
    listRecords.mockResolvedValue({ records: [record], total: 1 });
    getExpiringScreenings.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    const user = userEvent.setup();
    renderTab('records');

    const alert = await screen.findByText('Screenings expiring in the next 30 days could not be checked.');
    expect(alert).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check again' }));

    // The Compliance tab's 60-day list shares this read and its error, and the
    // banner counts only its 30 days, so a retry asks for the wider window.
    expect(getExpiringScreenings).toHaveBeenLastCalledWith(60);
    await vi.waitFor(() =>
      expect(
        screen.queryByText('Screenings expiring in the next 30 days could not be checked.')
      ).not.toBeInTheDocument()
    );
  });

  it('lists all 60 days when the Compliance tab is opened from a link', async () => {
    // The tab asks before the page does, so the page's own read is the one that
    // counts: asking for 30 days left days 31 to 60 off the list under this heading.
    const inDays = (days: number, name: string) => ({
      record_id: name,
      user_name: name,
      screening_type: 'physical_exam',
      status: 'passed',
      days_until_expiration: days,
      expiration_date: '2027-02-01',
    });
    listRequirements.mockResolvedValue([requirement]);
    listRecords.mockResolvedValue([record]);
    getComplianceRoster.mockResolvedValue({
      total_requirements: 1,
      compliant: 2,
      not_compliant: 0,
      expiring_soon: 0,
      awaiting_result: 0,
      follow_up: 0,
      missing_birthday: 0,
      rows: [],
    });
    getExpiringScreenings.mockImplementation((days: number) =>
      Promise.resolve(
        [inDays(12, 'Hugo Silva'), inDays(41, 'Frank Dubois')].filter((s) => s.days_until_expiration <= days)
      )
    );
    renderTab('compliance');

    expect(await screen.findByText('Hugo Silva')).toBeInTheDocument();
    expect(screen.getByText('Frank Dubois')).toBeInTheDocument();
    expect(screen.getByText('1 screening expiring in the next 30 days')).toBeInTheDocument();
  });
});
