/**
 * The apparatus page's Deficiency badge links here with ?tab=failures and
 * ?from=<the day the deficiency began>, so a chief lands on the failure that
 * set it rather than on the compliance tab's last 30 days.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const mockGetFailureLog = vi.fn();
const mockGetCompliance = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getFailureLog: (...args: unknown[]) => mockGetFailureLog(...args) as unknown,
    getEquipmentComplianceReport: (...args: unknown[]) => mockGetCompliance(...args) as unknown,
    getEquipmentCheckTemplates: vi.fn().mockResolvedValue([]),
    getItemTrends: vi.fn().mockResolvedValue({ items: [] }),
    getReportExportUrl: vi.fn(() => ''),
    getReportPdfExportUrl: vi.fn(() => ''),
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import EquipmentCheckReportsPage from './EquipmentCheckReportsPage';

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <EquipmentCheckReportsPage />
    </MemoryRouter>
  );

describe('EquipmentCheckReportsPage deep links', () => {
  beforeEach(() => {
    mockGetFailureLog.mockReset();
    mockGetFailureLog.mockResolvedValue({ items: [], total: 0 });
    mockGetCompliance.mockReset();
    mockGetCompliance.mockResolvedValue({ apparatus: [], members: [], summary: {} });
  });

  it('opens on the tab named in ?tab=', async () => {
    renderAt('/inventory/admin/checklists/reports?tab=failures');
    await waitFor(() => expect(mockGetFailureLog).toHaveBeenCalled());
    expect(mockGetCompliance).not.toHaveBeenCalled();
  });

  it('reaches back to ?from= when it is older than the default window', async () => {
    renderAt('/inventory/admin/checklists/reports?tab=failures&from=2020-01-15');
    await waitFor(() =>
      expect(mockGetFailureLog).toHaveBeenCalledWith(expect.objectContaining({ date_from: '2020-01-15' }))
    );
  });

  it('ignores an unknown tab and a malformed date', async () => {
    renderAt('/inventory/admin/checklists/reports?tab=nope&from=yesterday');
    await waitFor(() => expect(mockGetCompliance).toHaveBeenCalled());
    expect(mockGetFailureLog).not.toHaveBeenCalled();
    expect(screen.queryByText(/yesterday/)).not.toBeInTheDocument();
  });
});

const failure = (n: number) => ({
  id: `f-${n}`,
  checkedAt: '2026-10-01T12:00:00Z',
  apparatusName: 'Engine 1',
  compartmentName: 'Cab',
  itemName: `Item ${n}`,
  checkedByName: 'A. Member',
  notes: null,
});

// A page change used to swap the table for a spinner, unmounting the
// Pagination and dropping the pressed page button's focus to <body>.
describe('EquipmentCheckReportsPage failure pagination', () => {
  beforeEach(() => {
    mockGetCompliance.mockReset();
    mockGetCompliance.mockResolvedValue({ apparatus: [], members: [], summary: {} });
    mockGetFailureLog.mockReset();
    mockGetFailureLog.mockResolvedValue({ items: [failure(1)], total: 60 });
  });

  it('keeps the list and the pressed page button mounted while the next page loads', async () => {
    const user = userEvent.setup();
    renderAt('/inventory/admin/checklists/reports?tab=failures');
    await screen.findByText('Item 1');

    let resolveNext: (value: unknown) => void = () => undefined;
    mockGetFailureLog.mockReturnValueOnce(new Promise((resolve) => (resolveNext = resolve)));

    const next = screen.getByRole('button', { name: /next/i });
    await user.click(next);

    expect(next).toBeInTheDocument();
    expect(next).toHaveFocus();
    expect(screen.getByRole('region', { name: 'Failure log' })).toHaveAttribute('aria-busy', 'true');

    resolveNext({ items: [failure(2)], total: 60 });
    expect(await screen.findByText('Item 2')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Failure log' })).toHaveAttribute('aria-busy', 'false');
  });
});

// App review B7 pass 7, EC2-32: the failure log caught a failed load and did
// nothing, so it read "No failed items found for this period".
describe('EquipmentCheckReportsPage failures that could not load', () => {
  beforeEach(() => {
    mockGetFailureLog.mockReset();
    mockGetFailureLog.mockRejectedValue(new Error('Server error'));
    mockGetCompliance.mockReset();
    mockGetCompliance.mockResolvedValue({ apparatus: [], members: [], summary: {} });
  });

  it('says the failure log could not be loaded instead of that there were no failures', async () => {
    renderAt('/inventory/admin/checklists/reports?tab=failures');

    expect(await screen.findByRole('alert')).toHaveTextContent('Server error');
    expect(screen.queryByText('No failed items found for this period.')).not.toBeInTheDocument();
  });

  // A request for the filter shown last decides what is on screen: an older
  // one failing late used to clear the current results and show its error.
  it('keeps the newer failure-log search when an older one fails late', async () => {
    let failOld: (e: Error) => void = () => undefined;
    mockGetFailureLog.mockReset();
    mockGetFailureLog
      .mockResolvedValueOnce({ items: [], total: 0 })
      .mockImplementationOnce(() => new Promise((_, reject) => (failOld = reject)))
      .mockResolvedValue({ items: [], total: 0 });
    renderAt('/inventory/admin/checklists/reports?tab=failures');
    const search = await screen.findByLabelText('Search by item name...');

    fireEvent.change(search, { target: { value: 'r' } });
    fireEvent.change(search, { target: { value: 'ra' } });
    await waitFor(() => expect(mockGetFailureLog).toHaveBeenCalledTimes(3));
    await screen.findByText(/No failed items found/);

    await act(async () => failOld(new Error('Old search failed')));

    expect(screen.queryByText('Old search failed')).not.toBeInTheDocument();
    expect(screen.getByText(/No failed items found/)).toBeInTheDocument();
  });

  it('keeps the newer compliance range when an older one fails late', async () => {
    let failOld: (e: Error) => void = () => undefined;
    mockGetCompliance.mockReset();
    mockGetCompliance
      .mockImplementationOnce(() => new Promise((_, reject) => (failOld = reject)))
      .mockResolvedValue({ apparatus: [], members: [], summary: {} });
    renderAt('/inventory/admin/checklists/reports?tab=compliance');
    await waitFor(() => expect(mockGetCompliance).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole('button', { name: /^Date range:/ }));
    const sheet = screen.getByRole('dialog', { name: 'Date range' });
    fireEvent.change(within(sheet).getByLabelText('Start date'), { target: { value: '2026-01-01' } });
    await waitFor(() => expect(mockGetCompliance).toHaveBeenCalledTimes(2));

    await act(async () => failOld(new Error('Old range failed')));

    expect(screen.queryByText('Old range failed')).not.toBeInTheDocument();
  });
});
