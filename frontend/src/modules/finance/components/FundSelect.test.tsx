/**
 * The restricted-fund picker on the request forms: what each fund has left,
 * and a warning under the department's rule when the form charges more. A
 * requester is sent no balance (owner decision of 2026-12-28): the picker
 * names the funds alone and asks the server whether the amount is short.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockIsShort = vi.fn();
vi.mock('../services/api', () => ({
  fundService: {
    isShort: (...args: unknown[]) => mockIsShort(...args) as unknown,
  },
}));

import { FundSelect } from './FundSelect';
import type { FundOption, FundOverspendMode } from '../types';

const funds: FundOption[] = [
  { campaignId: 'engine', name: 'Engine fund', purpose: 'Replace Engine 2', available: '380.00' },
  { campaignId: 'gear', name: 'Gear fund', purpose: null, available: '0.00' },
];

const showFundSelect = (props: {
  value?: string;
  amount?: number;
  mode?: FundOverspendMode;
  options?: FundOption[];
}) => {
  const onChange = vi.fn();
  render(
    <FundSelect
      id="fund"
      value={props.value ?? ''}
      onChange={onChange}
      amount={props.amount ?? 0}
      funds={props.options ?? funds}
      mode={props.mode ?? 'warn'}
    />
  );
  return onChange;
};

beforeEach(() => {
  mockIsShort.mockReset();
  mockIsShort.mockResolvedValue(false);
});

describe('FundSelect', () => {
  it('is not shown while the department has no restricted funds', () => {
    showFundSelect({ options: [] });

    expect(screen.queryByLabelText('Restricted fund')).not.toBeInTheDocument();
  });

  it('lists each fund with what it has left', async () => {
    const user = userEvent.setup();
    const onChange = showFundSelect({});

    expect(screen.getByRole('option', { name: 'Engine fund — $380.00 left' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Restricted fund'), 'gear');

    expect(onChange).toHaveBeenCalledWith('gear');
  });

  it('names what the donors gave for', () => {
    showFundSelect({ value: 'engine', amount: 100 });

    expect(screen.getByText('Donors gave this for: Replace Engine 2')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('warns under "warn" that it goes over, and can still be approved', () => {
    showFundSelect({ value: 'engine', amount: 400 });

    expect(screen.getByRole('status')).toHaveTextContent(
      'This is $20.00 more than the fund has left. It can still be approved'
    );
  });

  it('says under "block" that it cannot be approved', () => {
    showFundSelect({ value: 'engine', amount: 400, mode: 'block' });

    expect(screen.getByRole('status')).toHaveTextContent('cannot be approved until the fund has enough');
  });

  it('says nothing under "off"', () => {
    showFundSelect({ value: 'engine', amount: 400, mode: 'off' });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps a fund that has since closed on a request being edited', () => {
    showFundSelect({ value: 'roof', options: funds });

    expect(screen.getByLabelText('Restricted fund')).toHaveValue('roof');
    expect(screen.getByRole('option', { name: 'A fund that is no longer open' })).toBeInTheDocument();
  });

  it('does not ask the server when it already has the balance', async () => {
    showFundSelect({ value: 'engine', amount: 400 });

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(mockIsShort).not.toHaveBeenCalled();
  });
});

const requesterFunds: FundOption[] = [
  { campaignId: 'engine', name: 'Engine fund', purpose: 'Replace Engine 2', available: null },
  { campaignId: 'gear', name: 'Gear fund', purpose: null, available: null },
];

describe('FundSelect for a requester sent no balance', () => {
  it('names each fund without what it has left', () => {
    showFundSelect({ options: requesterFunds });

    expect(screen.getByRole('option', { name: 'Engine fund' })).toBeInTheDocument();
    expect(screen.queryByText(/left/)).not.toBeInTheDocument();
  });

  it('warns that it goes over, with no amount', async () => {
    mockIsShort.mockResolvedValue(true);
    showFundSelect({ value: 'engine', amount: 400, options: requesterFunds });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'This is more than the fund has left. It can still be approved'
    );
    expect(screen.getByRole('status')).not.toHaveTextContent('$');
    expect(mockIsShort).toHaveBeenCalledWith('engine', 400);
  });

  it('says under "block" that it cannot be approved, with no amount', async () => {
    mockIsShort.mockResolvedValue(true);
    showFundSelect({ value: 'engine', amount: 400, mode: 'block', options: requesterFunds });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'This is more than the fund has left. The department does not allow a fund to be overspent'
    );
  });

  it('says nothing when the amount fits', async () => {
    showFundSelect({ value: 'engine', amount: 100, options: requesterFunds });

    await waitFor(() => expect(mockIsShort).toHaveBeenCalledWith('engine', 100));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('does not ask under "off"', async () => {
    showFundSelect({ value: 'engine', amount: 400, mode: 'off', options: requesterFunds });

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(mockIsShort).not.toHaveBeenCalled();
  });

  it("shows the server's message once the day's checks are used", async () => {
    mockIsShort.mockRejectedValue({
      response: {
        status: 429,
        data: { detail: 'Too many checks on this fund today. Save the request and Finance will review the amount.' },
      },
    });
    showFundSelect({ value: 'engine', amount: 400, options: requesterFunds });

    expect(await screen.findByText(/Too many checks on this fund today/)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows nothing when the check fails otherwise', async () => {
    mockIsShort.mockRejectedValue({ response: { status: 500, data: { detail: 'Database unavailable' } } });
    showFundSelect({ value: 'engine', amount: 400, options: requesterFunds });

    await waitFor(() => expect(mockIsShort).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText('Database unavailable')).not.toBeInTheDocument();
  });

  it('asks once when several lines charge the same total to one fund', async () => {
    // Answered after a moment, as over the network: the lines' checks start
    // together and the first is still in flight when the second asks.
    mockIsShort.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), 50)));
    render(
      <>
        <FundSelect id="a" value="engine" onChange={vi.fn()} amount={400} funds={requesterFunds} mode="warn" />
        <FundSelect id="b" value="engine" onChange={vi.fn()} amount={400} funds={requesterFunds} mode="warn" />
      </>
    );

    expect(await screen.findAllByRole('status')).toHaveLength(2);
    expect(mockIsShort).toHaveBeenCalledTimes(1);
  });
});
