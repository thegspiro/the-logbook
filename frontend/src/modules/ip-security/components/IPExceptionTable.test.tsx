/**
 * IP exception table — an approval whose window has ended.
 *
 * The daily sweep is what stores EXPIRED, so for up to a day after its
 * `validUntil` an approval still says APPROVED. The table read "Approved" and
 * offered Revoke on it, and showed no expiry date at all. The backend now sends
 * `effectiveStatus`, which is what the table reports.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { IPExceptionTable } from './IPExceptionTable';
import { formatDateTime } from '../../../utils/dateFormatting';
import type { IPException } from '../types';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

const exception = (overrides: Partial<IPException> = {}): IPException => ({
  id: 'e-1',
  ipAddress: '203.0.113.50',
  exceptionType: 'allowlist',
  reason: 'At a conference in Denver',
  userId: 'u-1',
  organizationId: 'org-1',
  requestedDurationDays: 7,
  validUntil: '2026-10-27T15:47:00Z',
  approvalStatus: 'approved',
  requestedBy: 'u-1',
  requestedAt: '2026-10-20T15:47:00Z',
  useCase: 'travel',
  userName: 'Pat Doe',
  ...overrides,
});

describe('IPExceptionTable expiry', () => {
  it('reads a lapsed approval as Expired, with its date, and offers no Revoke', () => {
    render(
      <IPExceptionTable exceptions={[exception({ effectiveStatus: 'expired' })]} showActions onRevoke={vi.fn()} />
    );

    const status = screen.getByText('Expired', { exact: true });
    expect(status).toBeInTheDocument();
    expect(screen.queryByText('Approved')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Revoke/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(`Expired ${formatDateTime('2026-10-27T15:47:00Z', 'America/Chicago')}`)
    ).toBeInTheDocument();
  });

  it('keeps a live approval Approved, with Revoke and the date it expires', () => {
    render(
      <IPExceptionTable
        exceptions={[exception({ validUntil: '2027-01-05T15:47:00Z', effectiveStatus: 'approved' })]}
        showActions
        onRevoke={vi.fn()}
      />
    );

    const row = screen.getByRole('row', { name: /203\.0\.113\.50/ });
    expect(within(row).getByText('Approved')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Revoke 203.0.113.50 for Pat Doe' })).toBeInTheDocument();
    expect(
      within(row).getByText(`Expires ${formatDateTime('2027-01-05T15:47:00Z', 'America/Chicago')}`)
    ).toBeInTheDocument();
  });

  it('falls back to the stored status when the response carries no effective one', () => {
    render(<IPExceptionTable exceptions={[exception()]} showActions onRevoke={vi.fn()} />);

    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke 203.0.113.50 for Pat Doe' })).toBeInTheDocument();
  });
});
