/**
 * Screening invoices (owner decision 2026-12-18): a clinic's bill, the visits
 * it covers by member, date and cost, and the gap between the two.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '@/test/utils';
import type { ScreeningInvoice, ScreeningInvoiceDetail, ScreeningVisitCharge } from '../types';

const mockList = vi.fn();
const mockGet = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockSetVisits = vi.fn();
const mockRemove = vi.fn();
const mockUnbilled = vi.fn();

vi.mock('../services/screeningInvoiceApi', () => ({
  SCREENING_VISIT_LIMIT: 1000,
  SCREENING_INVOICE_LIMIT: 500,
  screeningInvoiceService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    create: (...args: unknown[]) => mockCreate(...args) as unknown,
    update: (...args: unknown[]) => mockUpdate(...args) as unknown,
    setVisits: (...args: unknown[]) => mockSetVisits(...args) as unknown,
    remove: (...args: unknown[]) => mockRemove(...args) as unknown,
    unbilledVisits: (...args: unknown[]) => mockUnbilled(...args) as unknown,
  },
}));

import ScreeningInvoicesPage from './ScreeningInvoicesPage';

const invoice: ScreeningInvoice = {
  id: 'inv-1',
  vendorName: 'Valley Occupational Health',
  invoiceNumber: 'VOH-118',
  invoiceDate: '2026-11-30',
  amount: '300.00',
  status: 'open',
  paidOn: null,
  visitCount: 1,
  matchedTotal: '150.00',
  difference: '150.00',
  unpricedVisits: 0,
  createdAt: null,
};

const jane: ScreeningVisitCharge = {
  id: 'charge-jane',
  memberId: 'u-jane',
  memberName: 'Jane Smith',
  visitDate: '2026-11-04',
  cost: '150.00',
  paidBy: 'department',
  invoiceId: 'inv-1',
};

const john: ScreeningVisitCharge = {
  id: 'charge-john',
  memberId: 'u-john',
  memberName: 'John Doe',
  visitDate: '2026-11-12',
  cost: '150.00',
  paidBy: 'department',
  invoiceId: null,
};

const detail = (overrides: Partial<ScreeningInvoiceDetail> = {}): ScreeningInvoiceDetail => ({
  ...invoice,
  notes: null,
  visits: [jane],
  ...overrides,
});

beforeEach(() => {
  for (const mock of [mockList, mockGet, mockCreate, mockUpdate, mockSetVisits, mockRemove, mockUnbilled]) {
    mock.mockReset();
  }
  mockList.mockResolvedValue([invoice]);
  mockGet.mockResolvedValue(detail());
  mockUnbilled.mockResolvedValue([john]);
});

async function openInvoice() {
  const user = userEvent.setup();
  renderWithRouter(<ScreeningInvoicesPage />);
  await user.click(await screen.findByRole('button', { name: /Open Valley Occupational Health invoice VOH-118/ }));
  const panel = await screen.findByRole('region', { name: /Valley Occupational Health/ });
  return { user, panel };
}

describe('ScreeningInvoicesPage', () => {
  it('lists each invoice with what was billed beside what the visits come to', async () => {
    renderWithRouter(<ScreeningInvoicesPage />);

    const list = await screen.findByRole('list', { name: 'Invoices' });
    expect(within(list).getByText('Valley Occupational Health')).toBeInTheDocument();
    expect(within(list).getByText('Billed $150.00 more than the visits marked')).toBeInTheDocument();
  });

  it('shows covered and unbilled visits by member, date and cost only', async () => {
    const { panel } = await openInvoice();

    const janeBox = await within(panel).findByRole('checkbox', { name: /Jane Smith/ });
    const johnBox = await within(panel).findByRole('checkbox', { name: /John Doe/ });
    expect(janeBox).toBeChecked();
    expect(johnBox).not.toBeChecked();
    expect(within(panel).getByText('Nov 12, 2026')).toBeInTheDocument();
    expect(within(panel).queryByText(/physical|passed|result/i)).not.toBeInTheDocument();
  });

  it('saves exactly the visits ticked', async () => {
    mockSetVisits.mockResolvedValue(detail({ visits: [jane, { ...john, invoiceId: 'inv-1' }], visitCount: 2 }));
    const { user, panel } = await openInvoice();

    await user.click(await within(panel).findByRole('checkbox', { name: /John Doe/ }));
    await user.click(within(panel).getByRole('button', { name: 'Save visits' }));

    expect(mockSetVisits).toHaveBeenCalledWith('inv-1', ['charge-jane', 'charge-john']);
  });

  it('shows the notes saved with the invoice', async () => {
    mockGet.mockResolvedValue(detail({ notes: 'Includes one no-show fee' }));
    const { panel } = await openInvoice();

    expect(await within(panel).findByText('Includes one no-show fee')).toBeInTheDocument();
  });

  it('keeps a ticked visit when the date range moves past it, and saves it', async () => {
    mockSetVisits.mockResolvedValue(detail());
    const { user, panel } = await openInvoice();

    await user.click(await within(panel).findByRole('checkbox', { name: /John Doe/ }));
    mockUnbilled.mockResolvedValue([]);
    await user.type(within(panel).getByLabelText('Visits from'), '2026-12-01');

    expect(mockUnbilled).toHaveBeenLastCalledWith({ start: '2026-12-01', end: undefined });
    expect(await within(panel).findByRole('checkbox', { name: /John Doe/ })).toBeChecked();
    await user.click(within(panel).getByRole('button', { name: 'Save visits' }));
    expect(mockSetVisits).toHaveBeenCalledWith('inv-1', ['charge-jane', 'charge-john']);
  });

  it('says when the visits listed are cut off at the limit', async () => {
    mockUnbilled.mockResolvedValue(
      Array.from({ length: 1000 }, (_, i) => ({ ...john, id: `charge-${i}`, memberName: `Member ${i}` }))
    );
    const { panel } = await openInvoice();

    expect(await within(panel).findByText(/Showing the newest 1000 visits still to bill/)).toBeInTheDocument();
  });

  it('lists paid invoices from the year picked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningInvoicesPage />);
    await screen.findByRole('list', { name: 'Invoices' });

    await user.selectOptions(screen.getByLabelText('Paid invoices dated in'), '2025');

    expect(mockList).toHaveBeenLastCalledWith(2025);
  });

  it('says the year is the one the invoice is dated in', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningInvoicesPage />);
    const year = await screen.findByLabelText('Paid invoices dated in');
    mockList.mockResolvedValue([]);
    const picked = within(year).getAllByRole('option')[1]?.textContent ?? '';
    await user.selectOptions(year, picked);

    expect(await screen.findByText(`No open invoices, and none paid that are dated in ${picked}`)).toBeInTheDocument();
  });

  it('says why no visits are listed', async () => {
    mockGet.mockResolvedValue(detail({ visits: [], visitCount: 0 }));
    mockUnbilled.mockResolvedValue([]);
    const { user, panel } = await openInvoice();
    expect(await within(panel).findByText('No visits are waiting to be billed.')).toBeInTheDocument();

    await user.type(within(panel).getByLabelText('Visits from'), '2026-12-01');
    expect(await within(panel).findByText('No visits in these dates are waiting to be billed.')).toBeInTheDocument();
  });

  it('says a paid invoice covers no visits', async () => {
    mockGet.mockResolvedValue(detail({ status: 'paid', paidOn: '2026-12-05', visits: [], visitCount: 0 }));
    const { panel } = await openInvoice();

    expect(await within(panel).findByText('This invoice covers no visits.')).toBeInTheDocument();
  });

  it('does not say nothing is waiting when the visits could not be read', async () => {
    mockGet.mockResolvedValue(detail({ visits: [], visitCount: 0 }));
    mockUnbilled.mockRejectedValue(new Error('down'));
    const { panel } = await openInvoice();

    expect(await within(panel).findByRole('alert')).toBeInTheDocument();
    expect(within(panel).queryByText(/waiting to be billed/)).not.toBeInTheDocument();
  });

  it('keeps the paid totals when a visit record is gone', async () => {
    mockGet.mockResolvedValue(detail({ status: 'paid', paidOn: '2026-12-10', visitCount: 2, visits: [jane] }));
    const { panel } = await openInvoice();

    expect(await within(panel).findByText(/1 of the visits paid for is no longer listed/)).toBeInTheDocument();
  });

  it('lists only the covered visits once the invoice is marked paid', async () => {
    mockUpdate.mockResolvedValue(detail({ status: 'paid', paidOn: '2026-12-10' }));
    const { user, panel } = await openInvoice();
    await within(panel).findByRole('checkbox', { name: /John Doe/ });

    await user.click(within(panel).getByRole('button', { name: 'Mark paid' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark this invoice paid?' });
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    expect(await within(panel).findByText('Visits this invoice covers')).toBeInTheDocument();
    expect(within(panel).queryByRole('checkbox', { name: /John Doe/ })).not.toBeInTheDocument();
    expect(within(panel).getByRole('checkbox', { name: /Jane Smith/ })).toBeChecked();
  });

  it('will not mark paid while ticked visits are unsaved', async () => {
    const { user, panel } = await openInvoice();

    await user.click(await within(panel).findByRole('checkbox', { name: /John Doe/ }));
    await user.click(within(panel).getByRole('button', { name: 'Mark paid' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('marks paid on the day given, after confirming', async () => {
    mockUpdate.mockResolvedValue(detail({ status: 'paid', paidOn: '2026-12-10' }));
    const { user, panel } = await openInvoice();
    await within(panel).findByRole('checkbox', { name: /John Doe/ });

    const paidOn = within(panel).getByLabelText('Paid on');
    await user.clear(paidOn);
    await user.type(paidOn, '2026-12-10');
    await user.click(within(panel).getByRole('button', { name: 'Mark paid' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark this invoice paid?' });
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));

    expect(mockUpdate).toHaveBeenCalledWith('inv-1', { status: 'paid', paidOn: '2026-12-10' });
  });

  it("locks a paid invoice's visits", async () => {
    mockGet.mockResolvedValue(detail({ status: 'paid', paidOn: '2026-12-10' }));
    const { panel } = await openInvoice();

    expect(await within(panel).findByRole('checkbox', { name: /Jane Smith/ })).toBeDisabled();
    expect(within(panel).queryByRole('button', { name: 'Save visits' })).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Mark open again' })).toBeInTheDocument();
    expect(mockUnbilled).not.toHaveBeenCalled();
  });

  it('records a new invoice from the form, leaving blanks out', async () => {
    mockList.mockResolvedValue([]);
    mockCreate.mockResolvedValue(detail({ visits: [], visitCount: 0, matchedTotal: '0.00' }));
    const user = userEvent.setup();
    renderWithRouter(<ScreeningInvoicesPage />);

    await user.click((await screen.findAllByRole('button', { name: 'Add invoice' }))[0] ?? document.body);
    const form = screen.getByRole('form', { name: 'Invoice details' });
    await user.type(within(form).getByLabelText(/Clinic/), ' Valley Occupational Health ');
    const date = within(form).getByLabelText(/Invoice date/);
    await user.clear(date);
    await user.type(date, '2026-11-30');
    await user.type(within(form).getByLabelText(/Amount billed/), '300');
    await user.click(within(form).getByRole('button', { name: 'Record invoice' }));

    expect(mockCreate).toHaveBeenCalledWith({
      vendorName: 'Valley Occupational Health',
      invoiceNumber: undefined,
      invoiceDate: '2026-11-30',
      amount: '300',
      notes: undefined,
    });
  });

  it('puts each refusal on its own field, and clears it once fixed', async () => {
    mockList.mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithRouter(<ScreeningInvoicesPage />);

    await user.click((await screen.findAllByRole('button', { name: 'Add invoice' }))[0] ?? document.body);
    const form = screen.getByRole('form', { name: 'Invoice details' });
    await user.type(within(form).getByLabelText(/Amount billed/), '12.345');
    await user.click(within(form).getByRole('button', { name: 'Record invoice' }));

    const clinic = within(form).getByLabelText(/Clinic/);
    const amount = within(form).getByLabelText(/Amount billed/);
    expect(clinic).toHaveAttribute('aria-invalid', 'true');
    expect(clinic).toHaveAccessibleDescription(/Enter the clinic's name/);
    expect(amount).toHaveAccessibleDescription(/Enter the amount billed/);

    await user.type(clinic, 'Clinic');
    expect(clinic).not.toHaveAttribute('aria-invalid');
    expect(amount).toHaveAttribute('aria-invalid', 'true');
  });

  it("shows the server's refusal on the field it names", async () => {
    mockList.mockResolvedValue([]);
    mockCreate.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 422,
        data: { detail: [{ loc: ['body', 'invoice_number'], msg: 'That number is already recorded' }] },
      },
    });
    const user = userEvent.setup();
    renderWithRouter(<ScreeningInvoicesPage />);

    await user.click((await screen.findAllByRole('button', { name: 'Add invoice' }))[0] ?? document.body);
    const form = screen.getByRole('form', { name: 'Invoice details' });
    await user.type(within(form).getByLabelText(/Clinic/), 'Clinic');
    await user.type(within(form).getByLabelText(/Amount billed/), '120');
    await user.click(within(form).getByRole('button', { name: 'Record invoice' }));

    expect(await within(form).findByLabelText(/Invoice number/)).toHaveAccessibleDescription(
      /That number is already recorded/
    );
  });

  it('refuses an amount that is not money, without calling the server', async () => {
    mockList.mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithRouter(<ScreeningInvoicesPage />);

    await user.click((await screen.findAllByRole('button', { name: 'Add invoice' }))[0] ?? document.body);
    const form = screen.getByRole('form', { name: 'Invoice details' });
    await user.type(within(form).getByLabelText(/Clinic/), 'Clinic');
    await user.type(within(form).getByLabelText(/Amount billed/), '12.345');
    await user.click(within(form).getByRole('button', { name: 'Record invoice' }));

    expect(within(form).getByRole('alert')).toHaveTextContent('Enter the amount billed');
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
