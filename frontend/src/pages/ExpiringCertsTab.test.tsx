import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockExpiring = vi.fn();
let manager = true;
let station: object | null = null;

vi.mock('../services/api', () => ({
  trainingService: {
    getExpiringCertificationsDetailed: (...a: unknown[]) => mockExpiring(...a) as unknown,
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (select: (state: { user: object; checkPermission: (p: string) => boolean }) => unknown) =>
    select({ user: { station }, checkPermission: (p: string) => manager && p === 'training.manage' }),
}));

vi.mock('../components/training/CertAlertSettingsPanel', () => ({
  default: () => <div>alert settings panel</div>,
}));

import ExpiringCertsTab from './ExpiringCertsTab';

describe('ExpiringCertsTab alert settings', () => {
  beforeEach(() => {
    mockExpiring.mockReset();
    mockExpiring.mockResolvedValue([]);
    manager = true;
    station = null;
  });

  it('offers the alert settings to someone who manages training', async () => {
    render(<ExpiringCertsTab />);

    expect(await screen.findByText('alert settings panel')).toBeInTheDocument();
  });

  it('leaves them out at a shared station, which cannot save them', async () => {
    station = { id: 's1', name: 'Bay desk', areas: ['training'] };
    render(<ExpiringCertsTab />);

    await screen.findByText(/No certifications have expired or expire within/);
    expect(screen.queryByText('alert settings panel')).not.toBeInTheDocument();
  });

  it('does not show them to anyone else', async () => {
    manager = false;
    render(<ExpiringCertsTab />);

    await screen.findByText(/No certifications have expired or expire within/);
    expect(screen.queryByText('alert settings panel')).not.toBeInTheDocument();
  });
});

describe('ExpiringCertsTab summary cards', () => {
  const cert = (days: number) => ({
    user_id: `u${days}`,
    member_name: `Member ${days}`,
    requirement_id: `r${days}`,
    requirement_name: 'CPR',
    expiry_date: '2027-06-01',
    days_until_expiry: days,
    status: days < 0 ? 'expired' : 'expiring',
  });

  beforeEach(() => {
    mockExpiring.mockReset();
    manager = false;
  });

  // The list runs to the chosen window, so every row it shows is counted on a
  // card: a year's window listed cards 91-365 days out under no card at all.
  it('counts every listed certificate past thirty days as a warning, out to the window', async () => {
    mockExpiring.mockResolvedValue([cert(-3), cert(12), cert(45), cert(200)]);
    const user = userEvent.setup();
    render(<ExpiringCertsTab />);
    await screen.findByText('Member 200');

    await user.selectOptions(screen.getByLabelText('Expiring within'), '365');
    await screen.findByText('Member 200');

    expect(screen.getByRole('group', { name: 'Warning' })).toHaveTextContent('Warning (31–365d)2');
    expect(screen.getByRole('group', { name: 'Expired' })).toHaveTextContent('Expired1');
    expect(screen.getByRole('group', { name: 'Critical' })).toHaveTextContent('Critical (≤30d)1');
  });

  it('names the default ninety-day window on the warning card', async () => {
    mockExpiring.mockResolvedValue([cert(45)]);
    render(<ExpiringCertsTab />);
    await screen.findByText('Member 45');

    expect(screen.getByText(/^Warning/)).toHaveTextContent('Warning (31–90d)');
  });
});

describe('ExpiringCertsTab after a failed load', () => {
  beforeEach(() => {
    mockExpiring.mockReset();
    manager = false;
  });

  it('shows the list once a later load succeeds, not the earlier error', async () => {
    mockExpiring.mockRejectedValueOnce(new Error('Server error')).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<ExpiringCertsTab />);

    expect(await screen.findByText('Failed to load expiring certifications')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Expiring within'), '180');

    expect(await screen.findByText(/No certifications have expired or expire within/)).toBeInTheDocument();
    expect(screen.queryByText('Failed to load expiring certifications')).not.toBeInTheDocument();
    expect(mockExpiring).toHaveBeenLastCalledWith(180);
  });

  it('says that certificates already expired are listed too', async () => {
    mockExpiring.mockResolvedValue([]);
    render(<ExpiringCertsTab />);

    expect(await screen.findByText('No certifications have expired or expire within 90 days')).toBeInTheDocument();
    expect(screen.getByText('Certifications that have expired or expire within the next 90 days')).toBeInTheDocument();
  });
});
