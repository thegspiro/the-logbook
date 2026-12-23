/**
 * IP Security admin page — app review B23 pass 8.
 *
 * The Pending tab and its badge stopped at the 50 oldest requests without
 * saying so, and Unblock stayed live while a removal was in flight.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CountryBlockRule, IPException } from '../types';
import { renderWithRouter } from '../../../test/utils';

const mockGetPending = vi.fn();
const mockGetCountries = vi.fn();
const mockGetManagement = vi.fn();
const mockRemoveCountry = vi.fn();

vi.mock('../services/api', () => ({
  ipSecurityService: {
    getPendingExceptions: (...a: unknown[]) => mockGetPending(...a) as unknown,
    getBlockedCountries: (...a: unknown[]) => mockGetCountries(...a) as unknown,
    getCountryRuleManagement: (...a: unknown[]) => mockGetManagement(...a) as unknown,
    removeBlockedCountry: (...a: unknown[]) => mockRemoveCountry(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { error: vi.fn(), success: vi.fn() },
}));

import IPSecurityAdminPage from './IPSecurityAdminPage';
import { useIPSecurityStore } from '../store/ipSecurityStore';

const request = (n: number): IPException => ({
  id: `r-${n}`,
  ipAddress: `203.0.113.${n}`,
  exceptionType: 'country_block',
  reason: 'Travelling',
  userId: `u-${n}`,
  organizationId: 'org-1',
  requestedDurationDays: 7,
  validUntil: '2026-12-24T00:00:00Z',
  approvalStatus: 'pending',
  requestedBy: `u-${n}`,
});

const countryRule = (code: string): CountryBlockRule => ({
  id: `c-${code}`,
  countryCode: code,
  countryName: code,
  reason: 'test',
  riskLevel: 'high',
  isBlocked: true,
  createdBy: 'admin-1',
});

describe('IPSecurityAdminPage (pass 8)', () => {
  beforeEach(() => {
    mockGetPending.mockReset();
    mockGetCountries.mockReset();
    mockGetManagement.mockReset();
    mockGetManagement.mockResolvedValue(true);
    mockRemoveCountry.mockReset();
    mockGetPending.mockResolvedValue([]);
    mockGetCountries.mockResolvedValue([]);
    useIPSecurityStore.getState().reset();
  });

  it('says the Pending tab shows only the first 50 when more are waiting', async () => {
    mockGetPending.mockResolvedValue(Array.from({ length: 51 }, (_, i) => request(i + 1)));
    renderWithRouter(<IPSecurityAdminPage />);

    expect(await screen.findByText(/Showing the 50 oldest requests/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pending Requests/ })).toHaveTextContent('50+');
    expect(screen.queryByText('203.0.113.51')).not.toBeInTheDocument();
    expect(screen.getAllByText('203.0.113.50').length).toBeGreaterThan(0);
  });

  it('shows no cap notice when the whole queue fits', async () => {
    mockGetPending.mockResolvedValue([request(1), request(2)]);
    renderWithRouter(<IPSecurityAdminPage />);

    expect((await screen.findAllByText('203.0.113.1')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Showing the 50 oldest requests/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pending Requests/ })).toHaveTextContent('2');
  });

  it('offers no way to change the list on a server that refuses it, and says so', async () => {
    mockGetCountries.mockResolvedValue([countryRule('CN')]);
    mockGetManagement.mockResolvedValue(false);
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    await user.click(screen.getByRole('button', { name: 'Blocked Countries' }));

    expect(await screen.findByText(/only be changed by whoever runs the server/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Country' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unblock CN' })).not.toBeInTheDocument();
  });

  it('offers Add Country on a server that allows it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    await user.click(screen.getByRole('button', { name: 'Blocked Countries' }));

    expect(await screen.findByRole('button', { name: 'Add Country' })).toBeInTheDocument();
    expect(screen.queryByText(/only be changed by whoever runs the server/)).not.toBeInTheDocument();
  });

  it('holds Unblock while a removal is in flight', async () => {
    mockGetCountries.mockResolvedValue([countryRule('CN')]);
    mockRemoveCountry.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    await user.click(screen.getByRole('button', { name: 'Blocked Countries' }));
    const unblock = await screen.findByRole('button', { name: 'Unblock CN' });
    await user.click(unblock);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Unblock' }));

    await waitFor(() => expect(mockRemoveCountry).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Unblock CN' })).toBeDisabled();
  });
});
