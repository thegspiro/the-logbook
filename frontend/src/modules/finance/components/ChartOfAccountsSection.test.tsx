/**
 * App review B20 pass 8 (FIN2-50): the chart of accounts section loads the
 * stored chart when it mounts. An upload finished before that load answered
 * was then overwritten by it: the section read "No chart of accounts
 * uploaded" over a chart the server had just accepted, and offered no way
 * to remove it.
 *
 * Pass 9 (FIN2-54): a failed load showed its alert and nothing else, with no
 * way to ask again short of leaving the page.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { QuickBooksChart } from '../types';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const chart = vi.fn<() => Promise<QuickBooksChart>>();
const uploadChart = vi.fn<(file: File) => Promise<QuickBooksChart>>();
vi.mock('../services/api', () => ({
  exportMappingService: {
    chart: () => chart(),
    uploadChart: (file: File) => uploadChart(file),
    clearChart: vi.fn(),
  },
}));

import { ChartOfAccountsSection } from './ChartOfAccountsSection';

const NO_CHART: QuickBooksChart = { uploadedAt: null, uploadedByName: null, accounts: [] };
const UPLOADED: QuickBooksChart = {
  uploadedAt: '2026-12-05T15:00:00Z',
  uploadedByName: 'Pat Treasurer',
  accounts: [
    { name: 'Operating Checking', accountType: 'Bank' },
    { name: 'Vehicle Expense:Fuel', accountType: 'Expense' },
  ],
};

describe('the chart of accounts section', () => {
  beforeEach(() => {
    chart.mockReset();
    uploadChart.mockReset();
  });

  it('keeps a chart uploaded before the first load answered', async () => {
    let answerLoad: (value: QuickBooksChart) => void = () => undefined;
    chart.mockReturnValue(
      new Promise<QuickBooksChart>((resolve) => {
        answerLoad = resolve;
      })
    );
    uploadChart.mockResolvedValue(UPLOADED);
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ChartOfAccountsSection onChanged={vi.fn()} />
      </ConfirmProvider>
    );

    await user.upload(
      screen.getByLabelText('Upload chart of accounts'),
      new File(['Account,Type'], 'accounts.csv', { type: 'text/csv' })
    );
    expect(await screen.findByText(/^2 accounts, uploaded/)).toBeInTheDocument();

    await act(async () => {
      answerLoad(NO_CHART);
      await Promise.resolve();
    });

    expect(screen.getByText(/^2 accounts, uploaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No chart of accounts uploaded/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove chart' })).toBeInTheDocument();
  });
  it('offers Try again when the chart cannot be loaded', async () => {
    chart.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue(UPLOADED);
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ChartOfAccountsSection onChanged={vi.fn()} />
      </ConfirmProvider>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/^2 accounts, uploaded/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(chart).toHaveBeenCalledTimes(2);
  });

  it('does not offer Try again for a refused upload', async () => {
    chart.mockResolvedValue(NO_CHART);
    uploadChart.mockRejectedValue(new Error('Not an account list'));
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ChartOfAccountsSection onChanged={vi.fn()} />
      </ConfirmProvider>
    );
    await screen.findByText(/No chart of accounts uploaded/);

    await user.upload(
      screen.getByLabelText('Upload chart of accounts'),
      new File(['x'], 'accounts.csv', { type: 'text/csv' })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Not an account list');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});
