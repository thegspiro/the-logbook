/**
 * The member's own physicals follow the department's member view (owner
 * decision 2026-12-14): the determination only, their standing, or the full
 * record with results.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MyScreeningItem, MyScreenings, ScreeningRecord } from '../types';
import { useAuthStore } from '../../../stores/authStore';

const getMyScreenings = vi.fn();
const getMyRecords = vi.fn();
const setMyAppointment = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getMyScreenings: (...a: unknown[]) => getMyScreenings(...a) as unknown,
    getMyRecords: (...a: unknown[]) => getMyRecords(...a) as unknown,
    setMyAppointment: (...a: unknown[]) => setMyAppointment(...a) as unknown,
    completeMyScreening: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { MyPhysicalsPanel } from './MyPhysicalsPanel';

const ITEM: MyScreeningItem = {
  requirement_id: 'req-1',
  requirement_name: 'Annual Physical',
  is_compliant: true,
  expiring_soon: false,
  due_date: '2027-11-30',
  in_grace_period: false,
  last_done: '2026-11-30',
  self_recorded: false,
  appointment: null,
};

const RECORD: ScreeningRecord = {
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'me',
  requirement_id: 'req-1',
  requirement_name: 'Annual Physical',
  screening_type: 'physical_exam',
  status: 'passed',
  completed_date: '2026-11-30',
  provider_name: 'Dr. Example',
  result_summary: 'Fit for full duty',
  self_recorded: false,
  created_at: '2026-11-30T00:00:00Z',
  updated_at: '2026-11-30T00:00:00Z',
};

const mine = (overrides: Partial<MyScreenings>): MyScreenings => ({
  member_view: 'standing',
  duty_clearance: 'not_applicable',
  items: [ITEM],
  claims_admin_hours: false,
  ...overrides,
});

describe('MyPhysicalsPanel — what the department shows', () => {
  beforeEach(() => {
    getMyScreenings.mockReset();
    getMyRecords.mockReset();
    setMyAppointment.mockReset();
    getMyRecords.mockResolvedValue([RECORD]);
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'member',
        email: 'member@example.com',
        organization_id: 'org-1',
        timezone: 'America/New_York',
        roles: [],
        positions: [],
        rank: null,
        membership_type: 'active',
        permissions: [],
        is_active: true,
        email_verified: true,
        mfa_enabled: false,
        password_expired: false,
        must_change_password: false,
        bottom_nav_slots: null,
      },
    });
  });

  it('under determination shows only whether they are cleared', async () => {
    getMyScreenings.mockResolvedValue(mine({ member_view: 'determination', duty_clearance: 'not_cleared', items: [] }));
    render(<MyPhysicalsPanel />);

    expect(await screen.findByText(/You are not cleared for duty/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(getMyRecords).not.toHaveBeenCalled();
  });

  it('under determination renders nothing when no duty requirement applies', async () => {
    getMyScreenings.mockResolvedValue(
      mine({ member_view: 'determination', duty_clearance: 'not_applicable', items: [] })
    );
    const { container } = render(<MyPhysicalsPanel />);

    await vi.waitFor(() => expect(getMyScreenings).toHaveBeenCalled());
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('under standing lists requirements and the determination, but no records', async () => {
    getMyScreenings.mockResolvedValue(mine({ duty_clearance: 'cleared' }));
    render(<MyPhysicalsPanel />);

    expect(await screen.findByText('Annual Physical')).toBeInTheDocument();
    expect(screen.getByText('You are cleared for duty.')).toBeInTheDocument();
    expect(screen.queryByText('Your records')).not.toBeInTheDocument();
    expect(getMyRecords).not.toHaveBeenCalled();
  });

  it('under full also shows their own records with results', async () => {
    getMyScreenings.mockResolvedValue(mine({ member_view: 'full', duty_clearance: 'cleared' }));
    render(<MyPhysicalsPanel />);

    expect(await screen.findByText('Your records')).toBeInTheDocument();
    expect(screen.getByText('Fit for full duty')).toBeInTheDocument();
    expect(screen.getByText(/Dr\. Example/)).toBeInTheDocument();
  });

  it('under full still shows their records when no requirement applies any more', async () => {
    getMyScreenings.mockResolvedValue(mine({ member_view: 'full', items: [] }));
    render(<MyPhysicalsPanel />);

    expect(await screen.findByText('Your records')).toBeInTheDocument();
    expect(screen.getByText('Fit for full duty')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Set date/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Add your appointment here/)).not.toBeInTheDocument();
  });

  it('says so, and offers a retry, when the records cannot be refreshed after a booking', async () => {
    const user = userEvent.setup();
    getMyScreenings.mockResolvedValue(mine({ member_view: 'full' }));
    setMyAppointment.mockResolvedValue(mine({ member_view: 'full' }));
    render(<MyPhysicalsPanel />);
    await screen.findByText('Your records');

    getMyRecords.mockRejectedValueOnce(new Error('Network Error'));
    await user.click(screen.getByRole('button', { name: 'Set date for Annual Physical' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Date/), '2030-01-15');
    await user.click(within(dialog).getByRole('button', { name: 'Save appointment' }));

    expect(await screen.findByText(/could not refresh your records/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refresh your records' }));
    await vi.waitFor(() => expect(screen.queryByText(/could not refresh your records/i)).not.toBeInTheDocument());
    expect(getMyRecords).toHaveBeenCalledTimes(3);
  });
});
