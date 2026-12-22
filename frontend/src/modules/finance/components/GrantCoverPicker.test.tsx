/**
 * The second account on a request charged to a short grant line: asked only
 * once a grant line and a positive amount are in, and cleared when the line
 * turns out to cover the amount.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { isShort, coverLines } = vi.hoisted(() => ({ isShort: vi.fn(), coverLines: vi.fn() }));
vi.mock('../services/api', () => ({
  grantCoverService: {
    isShort: (...args: unknown[]) => isShort(...args) as unknown,
    coverLines: (...args: unknown[]) => coverLines(...args) as unknown,
  },
}));
vi.mock('@/constants/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/constants/config')>()),
  GRANT_SHORTFALL_DEBOUNCE_MS: 0,
}));

import { GrantCoverPicker } from './GrantCoverPicker';

const COPY = 'This request is more than this grant line has left. Add a second account to cover the difference.';
const onChange = vi.fn();

const renderPicker = (props: { grantLineId?: string; amount?: string; value?: string } = {}) =>
  render(
    <GrantCoverPicker
      id="cover"
      fiscalYearId="fy-1"
      grantLineId={props.grantLineId ?? 'l-scba'}
      amount={props.amount ?? '500.00'}
      value={props.value ?? ''}
      onChange={onChange}
    />
  );

describe('GrantCoverPicker', () => {
  beforeEach(() => {
    isShort.mockReset();
    coverLines.mockReset();
    onChange.mockReset();
    coverLines.mockResolvedValue([{ id: 'b-1', name: 'Operations › Supplies', categoryName: 'Supplies' }]);
  });

  it('shows the copy and the cover lines when the grant line is short', async () => {
    isShort.mockResolvedValue(true);
    renderPicker();
    expect(await screen.findByText(COPY)).toBeInTheDocument();
    expect(isShort).toHaveBeenCalledWith('l-scba', 500);
    // coverLines fires from a second effect gated on `short`, which only
    // becomes true in the same render that shows COPY -- but the effect
    // itself runs as a separate passive-effect pass, not necessarily before
    // findByText's own DOM-mutation-driven resolution. waitFor (rather than
    // a bare assertion) closes that race instead of relying on React having
    // already flushed it by this point.
    await waitFor(() => expect(coverLines).toHaveBeenCalledWith('fy-1'));
    expect(await screen.findByRole('option', { name: 'Operations › Supplies' })).toBeInTheDocument();
  });

  it('reports the line the member picks', async () => {
    isShort.mockResolvedValue(true);
    renderPicker();
    await screen.findByRole('option', { name: 'Operations › Supplies' });
    await userEvent.selectOptions(screen.getByLabelText('Cover the difference from'), 'b-1');
    expect(onChange).toHaveBeenCalledWith('b-1');
  });

  it('names each line as the server labels it, without repeating its category', async () => {
    // The server's label already carries the category path and any station
    // (list_budget_options), so appending the category again doubled it.
    coverLines.mockResolvedValue([
      { id: 'b-2', name: 'Apparatus (Station 2)', categoryName: 'Apparatus' },
      { id: 'b-3', name: 'Operations › Radios', categoryName: 'Radios' },
    ]);
    isShort.mockResolvedValue(true);
    renderPicker();
    expect(await screen.findByRole('option', { name: 'Apparatus (Station 2)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Operations › Radios' })).toBeInTheDocument();
  });

  it('shows nothing and clears the value when the line covers the amount', async () => {
    isShort.mockResolvedValue(false);
    renderPicker({ value: 'b-1' });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(''));
    expect(screen.queryByText(COPY)).not.toBeInTheDocument();
    expect(coverLines).not.toHaveBeenCalled();
  });

  it('asks nothing without a grant line or a positive amount', () => {
    renderPicker({ grantLineId: '' });
    renderPicker({ amount: '0' });
    renderPicker({ amount: '' });
    expect(isShort).not.toHaveBeenCalled();
    expect(screen.queryByText(COPY)).not.toBeInTheDocument();
  });

  it('shows nothing, and keeps the value, when the check fails', async () => {
    isShort.mockRejectedValue(new Error('offline'));
    renderPicker({ value: 'b-1' });
    await waitFor(() => expect(isShort).toHaveBeenCalled());
    expect(screen.queryByText(COPY)).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  describe("when the day's checks on the line are spent", () => {
    const LIMIT = 'Too many checks on this grant line today. Save the request and Finance will review the amount.';
    const tooMany = () =>
      Object.assign(new Error('Request failed'), { response: { status: 429, data: { detail: LIMIT } } });

    it('shows the server message once, no warning, and keeps the cover', async () => {
      isShort.mockRejectedValue(tooMany());
      renderPicker({ value: 'b-1' });
      expect(await screen.findByText(LIMIT)).toBeInTheDocument();
      expect(screen.getAllByText(LIMIT)).toHaveLength(1);
      expect(screen.queryByText(COPY)).not.toBeInTheDocument();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('drops the message once a check is answered again', async () => {
      isShort.mockRejectedValueOnce(tooMany()).mockResolvedValueOnce(true);
      const Host = () => {
        const [amount, setAmount] = useState('500.00');
        return (
          <>
            <button type="button" onClick={() => setAmount('600.00')}>
              larger
            </button>
            <GrantCoverPicker
              id="cover"
              fiscalYearId="fy-1"
              grantLineId="l-scba"
              amount={amount}
              value=""
              onChange={onChange}
            />
          </>
        );
      };
      render(<Host />);
      expect(await screen.findByText(LIMIT)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'larger' }));
      expect(await screen.findByText(COPY)).toBeInTheDocument();
      expect(screen.queryByText(LIMIT)).not.toBeInTheDocument();
    });

    it('shows no message for a failure that is not the limit', async () => {
      isShort.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 500, data: { detail: 'Boom' } } }));
      renderPicker();
      await waitFor(() => expect(isShort).toHaveBeenCalled());
      expect(screen.queryByText('Boom')).not.toBeInTheDocument();
    });
  });

  it('checks again when the amount changes', async () => {
    isShort.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const Host = () => {
      const [amount, setAmount] = useState('500.00');
      return (
        <>
          <button type="button" onClick={() => setAmount('10.00')}>
            smaller
          </button>
          <GrantCoverPicker
            id="cover"
            fiscalYearId="fy-1"
            grantLineId="l-scba"
            amount={amount}
            value=""
            onChange={onChange}
          />
        </>
      );
    };
    render(<Host />);
    expect(await screen.findByText(COPY)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'smaller' }));
    await waitFor(() => expect(screen.queryByText(COPY)).not.toBeInTheDocument());
    expect(isShort).toHaveBeenLastCalledWith('l-scba', 10);
    expect(onChange).toHaveBeenCalledWith('');
  });
});
