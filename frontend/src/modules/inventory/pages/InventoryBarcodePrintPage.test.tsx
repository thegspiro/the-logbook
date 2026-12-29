import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { InventoryItem } from '../types';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const mockGetItem = vi.fn();
const mockGenerateLabels = vi.fn();
const mockGetLabelPreset = vi.fn();
const mockSetLabelPreset = vi.fn();
const mockPrefersPdf = vi.fn(() => false);
const mockGetItems = vi.fn();
const mockGetCategories = vi.fn();
const mockGetStorageAreas = vi.fn();
const mockGetLocations = vi.fn();
const mockMarkLabelsPrinted = vi.fn();
const mockListPrinters = vi.fn();
const mockPrintToPrinter = vi.fn();
const mockGetLabelSetups = vi.fn();
const mockSaveLabelSetup = vi.fn();
const mockDeleteLabelSetup = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getItem: (...a: unknown[]) => mockGetItem(...a) as unknown,
    generateBarcodeLabels: (...a: unknown[]) => mockGenerateLabels(...a) as unknown,
    getLabelPreset: (...a: unknown[]) => mockGetLabelPreset(...a) as unknown,
    setLabelPreset: (...a: unknown[]) => mockSetLabelPreset(...a) as unknown,
    getItems: (...a: unknown[]) => mockGetItems(...a) as unknown,
    getCategories: (...a: unknown[]) => mockGetCategories(...a) as unknown,
    getStorageAreas: (...a: unknown[]) => mockGetStorageAreas(...a) as unknown,
    markLabelsPrinted: (...a: unknown[]) => mockMarkLabelsPrinted(...a) as unknown,
    getLabelSetups: (...a: unknown[]) => mockGetLabelSetups(...a) as unknown,
    saveLabelSetup: (...a: unknown[]) => mockSaveLabelSetup(...a) as unknown,
    deleteLabelSetup: (...a: unknown[]) => mockDeleteLabelSetup(...a) as unknown,
  },
  locationsService: {
    getLocations: (...a: unknown[]) => mockGetLocations(...a) as unknown,
  },
}));

vi.mock('../../../services/labelService', () => ({
  PrinterLanguage: { ZPL: 'zpl', ESCPOS: 'escpos' },
  Symbology: { CODE128: 'code128', QR: 'qr' },
  labelPrinterService: {
    list: (...a: unknown[]) => mockListPrinters(...a) as unknown,
    print: (...a: unknown[]) => mockPrintToPrinter(...a) as unknown,
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../utils/printEnvironment', () => ({ prefersPdfOverBrowserPrint: () => mockPrefersPdf() }));
vi.mock('jsbarcode', () => ({ default: vi.fn() }));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => <div data-testid="qr-code">{value}</div>,
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import InventoryBarcodePrintPage from './InventoryBarcodePrintPage';
import JsBarcode from 'jsbarcode';
import toast from 'react-hot-toast';
import { withoutKeys } from '../../../test/withoutKeys';

const makeItem = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'it-1',
  organization_id: 'org-1',
  name: 'Thermal Camera',
  condition: 'good',
  status: 'available',
  tracking_type: 'individual',
  quantity: 1,
  quantity_issued: 0,
  barcode: 'INV-0001',
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

const renderPage = (query: string) =>
  render(
    <MemoryRouter initialEntries={[`/inventory/print-labels${query}`]}>
      <ConfirmProvider>
        <InventoryBarcodePrintPage />
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('InventoryBarcodePrintPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetItem.mockResolvedValue(makeItem());
    mockGenerateLabels.mockResolvedValue({ blob: new Blob(['pdf']), autoPopulated: 0 });
    mockGetLabelPreset.mockResolvedValue({ preset: null });
    mockSetLabelPreset.mockResolvedValue({ preset: null });
    mockPrefersPdf.mockReturnValue(false);
    for (const m of [mockGetItems, mockGetCategories, mockGetStorageAreas, mockGetLocations, mockMarkLabelsPrinted])
      m.mockReset();
    mockMarkLabelsPrinted.mockResolvedValue({ marked: 1 });
    mockListPrinters.mockReset();
    mockPrintToPrinter.mockReset();
    // No network printer by default: the page must look exactly as it did.
    mockListPrinters.mockResolvedValue([]);
    // No saved setups by default, and none saved or deleted.
    for (const m of [mockGetLabelSetups, mockSaveLabelSetup, mockDeleteLabelSetup]) m.mockReset();
    mockGetLabelSetups.mockResolvedValue([]);
    mockGetItems.mockResolvedValue({ items: [makeItem()], total: 1, skip: 0, limit: 500 });
    mockGetCategories.mockResolvedValue([{ id: 'cat-1', name: 'Radios' }]);
    mockGetStorageAreas.mockResolvedValue([]);
    mockGetLocations.mockResolvedValue([{ id: 'loc-1', name: 'Station 1' }]);
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:test');
    globalThis.URL.revokeObjectURL = vi.fn();
    // The PDF download clicks a temporary <a download> — stub it so jsdom
    // doesn't emit a "navigation not implemented" warning.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('offers a filter picker instead of an error when nothing is selected', async () => {
    mockGetItems.mockResolvedValue({ items: [], total: 12, skip: 0, limit: 1 });
    renderPage('');

    expect(await screen.findByRole('heading', { name: 'Print barcode labels' })).toBeInTheDocument();
    expect(await screen.findByText('12 items match.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prepare 12 labels' })).toBeEnabled();
    expect(mockGetItem).not.toHaveBeenCalled();
  });

  it('loads the batch the picker chose, by filter, in one request', async () => {
    const user = userEvent.setup();
    mockGetItems.mockImplementation((params: { limit?: number }) =>
      Promise.resolve(
        params.limit === 1
          ? { items: [], total: 2, skip: 0, limit: 1 }
          : {
              items: [makeItem({ id: 'it-1' }), makeItem({ id: 'it-2', name: 'Spare Radio' })],
              total: 2,
              skip: 0,
              limit: 500,
            }
      )
    );
    renderPage('');
    await screen.findByRole('option', { name: 'Radios' });

    await user.selectOptions(screen.getByLabelText('Category'), 'cat-1');
    await waitFor(() => expect(mockGetItems).toHaveBeenLastCalledWith({ category_id: 'cat-1', skip: 0, limit: 1 }));
    await user.click(await screen.findByRole('button', { name: 'Prepare 2 labels' }));

    expect((await screen.findAllByText('Spare Radio')).length).toBeGreaterThan(0);
    expect(mockGetItems).toHaveBeenLastCalledWith({ category_id: 'cat-1', skip: 0, limit: 500 });
    expect(mockGetItem).not.toHaveBeenCalled();
  });

  it('narrows the picker to items that still need a label', async () => {
    const user = userEvent.setup();
    renderPage('');
    await screen.findByRole('heading', { name: 'Print barcode labels' });

    await user.click(screen.getByRole('checkbox', { name: /Only items that still need a label/ }));

    await waitFor(() => expect(mockGetItems).toHaveBeenLastCalledWith({ label_printed: false, skip: 0, limit: 1 }));
    await user.click(await screen.findByRole('button', { name: 'Prepare 1 label' }));
    await waitFor(() => expect(mockGetItems).toHaveBeenLastCalledWith({ label_printed: false, skip: 0, limit: 500 }));
  });

  it('tells the picker a run over one job will print in parts', async () => {
    mockGetItems.mockResolvedValue({ items: [], total: 1200, skip: 0, limit: 1 });
    renderPage('');

    expect(await screen.findByText(/1,200 items match. They print in 3 parts of up to 500 labels/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prepare 1,200 labels' })).toBeEnabled();
  });

  it('blocks the picker above what one print run can hold', async () => {
    mockGetItems.mockResolvedValue({ items: [], total: 5001, skip: 0, limit: 1 });
    renderPage('');

    expect(await screen.findByText(/5,001 items match. One print run holds at most 5,000/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prepare labels' })).toBeDisabled();
  });

  it('prints every item matching the filters in the URL', async () => {
    mockGetItems.mockResolvedValue({
      items: [makeItem({ id: 'it-9', name: 'Hose Adapter' })],
      total: 1,
      skip: 0,
      limit: 500,
    });
    renderPage('?all=1&location_id=loc-1&sort_by=name&sort_order=asc');

    expect((await screen.findAllByText('Hose Adapter')).length).toBeGreaterThan(0);
    expect(mockGetItems).toHaveBeenCalledWith({
      location_id: 'loc-1',
      sort_by: 'name',
      sort_order: 'asc',
      skip: 0,
      limit: 500,
    });
  });

  it('previews retired items when the print URL includes inactive matches', async () => {
    mockGetItems.mockImplementation(({ active_only }: { active_only?: boolean }) =>
      Promise.resolve(
        active_only === false
          ? { items: [makeItem({ name: 'Retired Hose', active: false, status: 'retired' })], total: 1 }
          : { items: [], total: 0 }
      )
    );
    renderPage('?all=1&status=retired&active_only=false');

    expect((await screen.findAllByText('Retired Hose')).length).toBeGreaterThan(0);
    expect(mockGetItems).toHaveBeenCalledWith({ active_only: false, status: 'retired', skip: 0, limit: 500 });
  });

  it('refuses a filter run larger than one print page holds, before fetching the rest', async () => {
    mockGetItems.mockResolvedValue({ items: [makeItem()], total: 5001, skip: 0, limit: 500 });
    renderPage('?all=1');

    expect(await screen.findByText(/5,001 items match. One print run can hold up to 5,000/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Choose different items/ })).toBeInTheDocument();
    expect(mockGetItems).toHaveBeenCalledTimes(1);
  });

  // An explicit budget because each test here renders a 500-label part of a
  // 1,200-item run: ~2-3s standalone, so the 5s default timed them out
  // whenever the runner was loaded (it did, beside a concurrent Playwright
  // pass) with no assertion having failed.
  describe('a run larger than one print job', { timeout: 30_000 }, () => {
    // 1,200 items across three list pages: 500, 500, 200.
    const all = Array.from({ length: 1200 }, (_, i) =>
      makeItem({ id: `it-${i + 1}`, name: `Tool ${i + 1}`, barcode: `INV-${i + 1}` })
    );

    beforeEach(() => {
      mockGetItems.mockImplementation((params: { skip?: number; limit?: number }) => {
        const skip = params.skip ?? 0;
        return Promise.resolve({ items: all.slice(skip, skip + 500), total: all.length, skip, limit: 500 });
      });
    });

    it('fetches every page and prints the first part of 500 labels', async () => {
      const user = userEvent.setup();
      renderPage('?all=1');

      expect(await screen.findByText('Part 1 of 3')).toBeInTheDocument();
      expect(mockGetItems.mock.calls.map((c) => (c[0] as { skip: number }).skip)).toEqual([0, 500, 1000]);

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      const ids = mockGenerateLabels.mock.calls[0]?.[0] as string[];
      expect(ids).toHaveLength(500);
      expect(ids[0]).toBe('it-1');
      expect(ids[499]).toBe('it-500');
    });

    it('moves to the next part after confirming this one, marking only this part', async () => {
      mockMarkLabelsPrinted.mockResolvedValue({ marked: 500 });
      const user = userEvent.setup();
      renderPage('?all=1');
      await screen.findByText('Part 1 of 3');

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await user.click(await screen.findByRole('button', { name: 'Mark 500 items as labelled' }));
      expect((mockMarkLabelsPrinted.mock.calls[0]?.[0] as string[]).length).toBe(500);

      await user.click(await screen.findByRole('button', { name: 'Next part (2 of 3)' }));

      expect(await screen.findByText('Part 2 of 3')).toBeInTheDocument();
      // A new part is a new print run: nothing is waiting to be confirmed.
      expect(screen.queryByText(/marked as labelled/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(2));
      expect((mockGenerateLabels.mock.calls[1]?.[0] as string[])[0]).toBe('it-501');
    });

    it('starts the next part from the top of a sheet', async () => {
      localStorage.setItem('inventory:labelPreset', 'letter');
      const user = userEvent.setup();
      renderPage('?all=1');
      await screen.findByText('Part 1 of 3');
      fireEvent.change(screen.getByLabelText('Start at label'), { target: { value: '12' } });

      await user.click(screen.getByRole('button', { name: 'Next part' }));

      expect(await screen.findByText('Part 2 of 3')).toBeInTheDocument();
      expect(screen.getByLabelText('Start at label')).toHaveValue(1);
    });

    it('re-cuts the parts by label count when copies go up', async () => {
      const user = userEvent.setup();
      renderPage('?all=1');
      await screen.findByText('Part 1 of 3');

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      fireEvent.change(screen.getByLabelText(/Copies per item/), { target: { value: '2' } });

      // 250 items × 2 copies = 500 labels per part.
      expect(await screen.findByText('Part 1 of 5')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      expect(mockGenerateLabels.mock.calls[0]?.[0] as string[]).toHaveLength(500);
    });
  });

  it('says so when no items match the filters', async () => {
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 500 });
    renderPage('?all=1&category_id=cat-1');

    expect(await screen.findByText('No active items match these filters.')).toBeInTheDocument();
  });

  it('fetches and renders labels for the provided ids', async () => {
    mockGetItem.mockImplementation((id: string) =>
      Promise.resolve(makeItem({ id, name: id === 'it-2' ? 'Spare Radio' : 'Thermal Camera' }))
    );
    renderPage('?ids=it-1,it-2');

    await waitFor(() => expect(mockGetItem).toHaveBeenCalledTimes(2));
    expect((await screen.findAllByText('Thermal Camera')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Spare Radio').length).toBeGreaterThan(0);
  });

  it('leaves out an item deleted since it was selected, and says so', async () => {
    const gone = Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: { status: 404, data: { detail: 'Item not found' } },
    });
    mockGetItem.mockImplementation((id: string) =>
      id === 'it-2' ? Promise.reject(gone) : Promise.resolve(makeItem())
    );
    renderPage('?ids=it-1,it-2');

    expect((await screen.findAllByText('Thermal Camera')).length).toBeGreaterThan(0);
    expect(screen.getByText('1 selected item no longer exists and has no label here.')).toBeInTheDocument();
  });

  it('falls back without truncating a partially unencodable legacy barcode', async () => {
    mockGetItem.mockResolvedValue(makeItem({ barcode: 'INV-12火', asset_tag: 'ASSET-42' }));
    renderPage('?ids=it-1');

    await screen.findAllByText('Thermal Camera');
    await waitFor(() =>
      expect(JsBarcode).toHaveBeenCalledWith(
        expect.any(SVGSVGElement),
        'ASSET-42',
        expect.objectContaining({ format: 'CODE128' })
      )
    );
  });

  it('shows an error state when item loading fails', async () => {
    mockGetItem.mockRejectedValue(new Error('boom'));
    renderPage('?ids=it-1');
    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to Inventory/ })).toBeInTheDocument();
  });

  it('rejects batches larger than the label API limit before loading items', async () => {
    renderPage(`?ids=${Array.from({ length: 501 }, (_, index) => `it-${index}`).join(',')}`);

    expect(await screen.findByText(/maximum of 500 inventory items/)).toBeInTheDocument();
    expect(mockGetItem).not.toHaveBeenCalled();
  });

  it('generates a PDF at the entered custom label size', async () => {
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /Custom size/ }));

    const width = screen.getByLabelText(/Width \(in\)/);
    const height = screen.getByLabelText(/Height \(in\)/);
    await user.clear(width);
    await user.type(width, '1.5');
    await user.clear(height);
    await user.type(height, '0.5');

    await user.click(screen.getByRole('button', { name: 'PDF' }));

    await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
    const args = mockGenerateLabels.mock.calls[0];
    expect(args?.[0]).toEqual(['it-1']); // item ids
    expect(args?.[1]).toBe('custom'); // backend format key
    expect(args?.[2]).toBe(1.5); // custom width
    expect(args?.[3]).toBe(0.5); // custom height
  });

  it('includes the selected number of copies in the PDF batch', async () => {
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    const copies = screen.getByLabelText(/Copies per item/);
    fireEvent.change(copies, { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: 'PDF' }));

    await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
    expect(mockGenerateLabels.mock.calls[0]?.[0]).toEqual(['it-1', 'it-1', 'it-1']);
  });

  it('disables the PDF button when custom dimensions are out of range', async () => {
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /Custom size/ }));

    const width = screen.getByLabelText(/Width \(in\)/);
    await user.clear(width);
    await user.type(width, '99'); // exceeds the 8" max

    expect(screen.getByText(/Enter a width of 0.5/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled();
  });

  it('remembers the selected Rollo preset across visits', async () => {
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /Rollo 4/ }));

    // Persisted so the next visit defaults to the same printer.
    expect(localStorage.getItem('inventory:labelPreset')).toBe('rollo_4x6');
  });

  it('defaults to the stored preset on a fresh visit', async () => {
    localStorage.setItem('inventory:labelPreset', 'rollo_2x1');
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    // Without touching Settings, generating uses the remembered Rollo preset.
    await user.click(screen.getByRole('button', { name: 'PDF' }));

    await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
    expect(mockGenerateLabels.mock.calls[0]?.[1]).toBe('rollo_2x1');
  });

  it('applies the preset saved for the position over the local default', async () => {
    // Local default is Dymo, but the position remembers Rollo 4x6.
    localStorage.setItem('inventory:labelPreset', 'dymo_30252');
    mockGetLabelPreset.mockResolvedValue({ preset: 'rollo_4x6' });
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');
    await waitFor(() => expect(mockGetLabelPreset).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
    expect(mockGenerateLabels.mock.calls[0]?.[1]).toBe('rollo_4x6');
  });

  it('saves a changed preset to the position', async () => {
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /Rollo 4/ }));

    // The change is debounced (~500ms) then saved to the position.
    await waitFor(
      () =>
        expect(mockSetLabelPreset).toHaveBeenCalledWith({ preset: 'rollo_4x6', symbology: 'code128', extra_lines: [] }),
      { timeout: 2000 }
    );
  });

  it('downloads a one-item PDF for a test label with the selected printer settings', async () => {
    const user = userEvent.setup();
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /Download Test Label/ }));

    await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
    expect(mockGenerateLabels).toHaveBeenCalledWith(['it-1'], 'dymo_30252', undefined, undefined, false, [], {
      symbology: 'code128',
    });
  });

  it('puts the preview straight under the controls, not a screen-height below', async () => {
    renderPage('?ids=it-1');
    await screen.findAllByText('Thermal Camera');

    // The preview is a sibling after the controls; a full-viewport minimum
    // height on the controls pushed it below the fold on a desktop screen.
    const controls = screen.getByTestId('label-print-controls');
    expect(controls).not.toHaveClass('min-h-screen');
    expect(within(controls).queryByRole('heading', { name: 'Preview' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Preview' })).toBeInTheDocument();
  });

  it('prints a long name on up to two lines in a sans-serif font', async () => {
    const longName = 'Golf Shirt — XXL — Unisex Short Sleeve Polo';
    mockGetItem.mockResolvedValue(makeItem({ name: longName }));
    renderPage('?ids=it-1');

    const name = await screen.findByText(longName, { selector: '.barcode-label > div' });
    expect(name.style.webkitLineClamp).toBe('2');
    expect(name.style.whiteSpace).not.toBe('nowrap');
    expect(name.parentElement?.style.fontFamily).toMatch(/^Arial/);
  });

  describe('QR codes', () => {
    beforeEach(() => {
      mockGetLabelPreset.mockReset();
      mockGetLabelPreset.mockResolvedValue({ preset: null });
    });

    it('draws a QR code instead of a barcode, and the PDF and preset follow', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: /QR code/ }));

      expect(screen.getByRole('button', { name: /QR code/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('qr-code')).toHaveTextContent('INV-0001');
      expect(localStorage.getItem('inventory:labelSymbology')).toBe('qr');

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      expect(mockGenerateLabels.mock.calls[0]?.[6]).toEqual({ symbology: 'qr' });
      await waitFor(
        () =>
          expect(mockSetLabelPreset).toHaveBeenCalledWith({ preset: 'dymo_30252', symbology: 'qr', extra_lines: [] }),
        {
          timeout: 2000,
        }
      );
    });

    it('takes the barcode style saved for the position', async () => {
      mockGetLabelPreset.mockResolvedValue({ preset: 'thermal_1x1', symbology: 'qr' });
      renderPage('?ids=it-1');

      expect(await screen.findByTestId('qr-code')).toHaveTextContent('INV-0001');
    });

    it('sends the QR choice to a network printer', async () => {
      mockListPrinters.mockResolvedValue([
        {
          id: 'pr-1',
          name: 'Station Zebra',
          host: '10.0.0.5',
          port: 9100,
          language: 'zpl',
          dpi: 203,
          label_format: 'dymo_30252',
          is_default: true,
          is_active: true,
        },
      ]);
      mockPrintToPrinter.mockResolvedValue({
        printer_id: 'pr-1',
        printer_name: 'Station Zebra',
        labels_sent: 1,
        auto_populated: 0,
        printer_errors: [],
        printer_warnings: [],
        status_known: true,
      });
      localStorage.setItem('inventory:labelSymbology', 'qr');
      const user = userEvent.setup();
      renderPage('?ids=it-1');

      await user.click(await screen.findByRole('button', { name: 'Print to Station Zebra' }));

      expect(mockPrintToPrinter).toHaveBeenCalledWith(
        'inventory',
        ['it-1'],
        expect.objectContaining({ symbology: 'qr' })
      );
    });
  });

  describe('starting partway down a sheet', () => {
    beforeEach(() => {
      mockGetLabelPreset.mockReset();
      mockGetLabelPreset.mockResolvedValue({ preset: null });
      localStorage.setItem('inventory:labelPreset', 'letter');
    });

    it('lays the sheet out on Avery 5160 columns, gutters and margins', async () => {
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');

      // Centred columns laid edge to edge printed the outer two 1/8" off
      // their labels; Avery's sheet has a 0.125" gutter from 0.1875" sides.
      const grid = screen.getByTestId('label-sheet-grid');
      expect(grid.style.gridTemplateColumns).toBe('repeat(3, 2.625in)');
      expect(grid.style.columnGap).toBe('0.125in');
      expect(grid.style.rowGap).toMatch(/^0(px)?$/);
      expect(grid.style.justifyContent).toBe('');
      const pageRule = screen.getByTestId('label-page-css').textContent;
      expect(pageRule).toMatch(/margin:\s*0\.5in 0\.1875in/);
    });

    it('leaves the used positions blank in the preview and the PDF', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      expect(screen.queryAllByTestId('skipped-label-position')).toHaveLength(0);

      fireEvent.change(screen.getByLabelText('Start at label'), { target: { value: '8' } });

      expect(screen.getAllByTestId('skipped-label-position')).toHaveLength(7);
      expect(screen.getByText(/Labels 1–7 are left blank/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      expect(mockGenerateLabels.mock.calls[0]?.[6]).toEqual({ symbology: 'code128', startPosition: 8 });
    });

    it('keeps the position on the sheet', async () => {
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      const start = screen.getByLabelText('Start at label');

      fireEvent.change(start, { target: { value: '45' } });
      expect(start).toHaveValue(30);
      fireEvent.change(start, { target: { value: '0' } });
      expect(start).toHaveValue(1);
    });

    it('is not offered for a roll, and a roll PDF carries no position', async () => {
      localStorage.setItem('inventory:labelPreset', 'rollo_2x1');
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');

      expect(screen.queryByLabelText('Start at label')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      expect(mockGenerateLabels.mock.calls[0]?.[6]).toEqual({ symbology: 'code128' });
    });
  });

  describe('choosing what prints on the label', () => {
    const detailed = makeItem({
      barcode: 'INV-0001',
      asset_tag: 'AT-77',
      serial_number: 'SN-123',
      size: 'Large',
      category_id: 'cat-1',
      storage_area_id: 'shelf-2',
    });

    beforeEach(() => {
      mockGetLabelPreset.mockReset();
      mockGetLabelPreset.mockResolvedValue({ preset: null });
      mockGetItem.mockReset();
      mockGetItem.mockResolvedValue(detailed);
      mockGetStorageAreas.mockReset();
      mockGetStorageAreas.mockResolvedValue([
        { id: 'rack-a', name: 'Rack A', parent_id: null },
        { id: 'shelf-2', name: 'Shelf 2', parent_id: 'rack-a' },
      ]);
    });

    it('previews both identifiers by default, as the PDF prints them', async () => {
      renderPage('?ids=it-1');

      expect(await screen.findByText('Asset: AT-77 | S/N: SN-123')).toBeInTheDocument();
    });

    it('adds the chosen details in order, drops an identifier, and sends the same to the PDF', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByText('Asset: AT-77 | S/N: SN-123');

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: 'Serial number' }));
      await user.click(screen.getByRole('button', { name: 'Storage area' }));
      await user.click(screen.getByRole('button', { name: 'Size' }));
      await user.click(screen.getByRole('button', { name: 'Category' }));

      expect(screen.getByRole('button', { name: 'Serial number' })).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByText('Asset: AT-77')).toBeInTheDocument();
      expect(screen.getByText('Rack A > Shelf 2 | Large | Radios')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      expect(mockGenerateLabels.mock.calls[0]?.[5]).toEqual(['no_serial_number', 'storage_area', 'size', 'category']);
    });

    it('can leave the item name off, in the preview and the PDF', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      const before = (await screen.findAllByText('Thermal Camera')).length;

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: 'Item name' }));

      // The label preview drops its name line; anything else naming the item stays.
      expect(screen.queryAllByText('Thermal Camera')).toHaveLength(before - 1);

      expect(screen.getByRole('button', { name: 'Item name' })).toHaveAttribute('aria-pressed', 'false');
      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      expect(mockGenerateLabels.mock.calls[0]?.[5]).toEqual(['no_name']);
      expect(screen.getByText('Asset: AT-77 | S/N: SN-123')).toBeInTheDocument();
    });

    it('remembers the choice here and on the position', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByText('Asset: AT-77 | S/N: SN-123');

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: 'Size' }));

      expect(JSON.parse(localStorage.getItem('inventory:labelLines') ?? '[]')).toEqual(['size']);
      await waitFor(
        () =>
          expect(mockSetLabelPreset).toHaveBeenCalledWith({
            preset: 'dymo_30252',
            symbology: 'code128',
            extra_lines: ['size'],
          }),
        { timeout: 2000 }
      );
    });

    it('takes the lines saved for the position, ignoring keys it does not know', async () => {
      mockGetLabelPreset.mockResolvedValue({ preset: 'dymo_30252', extra_lines: ['size', 'no_asset_tag', 'bogus'] });
      renderPage('?ids=it-1');

      expect(await screen.findByText('Large')).toBeInTheDocument();
      expect(screen.getByText('S/N: SN-123')).toBeInTheDocument();
    });
  });

  describe('saved print setups', () => {
    const stationRollo = {
      id: 'setup-1',
      name: 'Station Rollo',
      preset: 'rollo_2x1',
      custom_width: null,
      custom_height: null,
      symbology: 'qr',
      extra_lines: ['size', 'bogus'],
      copies: 2,
      printer_id: null,
    };

    beforeEach(() => {
      mockGetLabelPreset.mockReset();
      mockGetLabelPreset.mockResolvedValue({ preset: null });
      for (const m of [mockGetLabelSetups, mockSaveLabelSetup, mockDeleteLabelSetup]) m.mockReset();
      mockGetLabelSetups.mockResolvedValue([]);
      mockSaveLabelSetup.mockImplementation((body: { name: string }) =>
        Promise.resolve([{ ...stationRollo, ...body, id: 'setup-1' }])
      );
      mockDeleteLabelSetup.mockResolvedValue([]);
    });

    it('saves the current settings for the department', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: /Rollo \/ Thermal 2/ }));
      await user.click(screen.getByRole('button', { name: /QR code/ }));
      fireEvent.change(screen.getByLabelText(/Copies per item/), { target: { value: '2' } });
      await user.click(screen.getByRole('button', { name: 'Save setup…' }));
      await user.type(screen.getByLabelText(/Setup name/), 'Station Rollo');
      await user.click(screen.getByRole('button', { name: 'Save setup' }));

      await waitFor(() =>
        expect(mockSaveLabelSetup).toHaveBeenCalledWith({
          name: 'Station Rollo',
          preset: 'rollo_2x1',
          symbology: 'qr',
          extra_lines: [],
          copies: 2,
        })
      );
      expect(await screen.findByRole('option', { name: 'Station Rollo' })).toBeInTheDocument();
    });

    it('applies a department setup, dropping line keys this page does not offer', async () => {
      mockGetLabelSetups.mockResolvedValue([stationRollo]);
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByRole('option', { name: 'Station Rollo' });

      await user.selectOptions(screen.getByLabelText('Saved setup'), 'setup-1');

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
      const call = mockGenerateLabels.mock.calls[0];
      expect(call?.[0]).toEqual(['it-1', 'it-1']);
      expect(call?.[1]).toBe('rollo_2x1');
      expect(call?.[5]).toEqual(['size']);
      expect(call?.[6]).toEqual({ symbology: 'qr' });
    });

    it('selects the saved network printer when the organization still has it', async () => {
      mockListPrinters.mockResolvedValue([
        {
          id: 'pr-1',
          name: 'Front Desk',
          language: 'zpl',
          label_format: 'rollo_2x1',
          is_default: true,
          is_active: true,
        },
        {
          id: 'pr-2',
          name: 'Supply Room',
          language: 'zpl',
          label_format: 'rollo_2x1',
          is_default: false,
          is_active: true,
        },
      ]);
      mockGetLabelSetups.mockResolvedValue([{ ...stationRollo, name: 'Supply', printer_id: 'pr-2' }]);
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByRole('option', { name: 'Supply Room' });
      await screen.findByRole('option', { name: 'Supply' });

      await user.selectOptions(screen.getByLabelText('Saved setup'), 'setup-1');

      expect(screen.getByLabelText('Label printer')).toHaveValue('pr-2');
    });

    it('deletes a setup for everyone', async () => {
      mockGetLabelSetups.mockResolvedValue([stationRollo]);
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByRole('option', { name: 'Station Rollo' });

      await user.selectOptions(screen.getByLabelText('Saved setup'), 'setup-1');
      await user.click(screen.getByRole('button', { name: 'Delete setup' }));
      // The setup is shared, so one press must not take it from everyone.
      const dialog = await screen.findByRole('dialog');
      expect(mockDeleteLabelSetup).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

      expect(mockDeleteLabelSetup).toHaveBeenCalledWith('setup-1');
      await waitFor(() => expect(screen.queryByLabelText('Saved setup')).not.toBeInTheDocument());
    });

    it('says when the settings no longer match the chosen setup, and puts them back', async () => {
      mockGetLabelSetups.mockResolvedValue([stationRollo]);
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByRole('option', { name: 'Station Rollo' });
      await user.selectOptions(screen.getByLabelText('Saved setup'), 'setup-1');
      expect(screen.queryByText(/no longer match this setup/)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      fireEvent.change(screen.getByLabelText(/Copies per item/), { target: { value: '5' } });
      expect(screen.getByText(/no longer match this setup/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Use the setup again' }));
      expect(screen.getByLabelText(/Copies per item/)).toHaveValue(2);
      expect(screen.queryByText(/no longer match this setup/)).not.toBeInTheDocument();
    });

    it('keeps the page working when setups cannot be loaded', async () => {
      mockGetLabelSetups.mockRejectedValue(new Error('offline'));
      renderPage('?ids=it-1');

      expect((await screen.findAllByText('Thermal Camera')).length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Save setup…' })).toBeInTheDocument();
    });
  });

  describe('confirming the labels printed', () => {
    const downloadPdf = async (user: ReturnType<typeof userEvent.setup>) => {
      await screen.findAllByText('Thermal Camera');
      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));
    };

    it('asks after a print and marks each item once, whatever the copy count', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      await user.click(screen.getByRole('button', { name: /Settings/ }));
      fireEvent.change(screen.getByLabelText(/Copies per item/), { target: { value: '3' } });
      await downloadPdf(user);

      expect(await screen.findByText(/Did the labels print correctly/)).toBeInTheDocument();
      expect(mockMarkLabelsPrinted).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Mark 1 item as labelled' }));

      expect(mockMarkLabelsPrinted).toHaveBeenCalledWith(['it-1']);
      expect(await screen.findByText('1 item marked as labelled.')).toBeInTheDocument();
    });

    it('marks nothing when the member says the labels did not print', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await downloadPdf(user);

      await user.click(await screen.findByRole('button', { name: 'Not yet' }));

      expect(screen.queryByText(/Did the labels print correctly/)).not.toBeInTheDocument();
      expect(mockMarkLabelsPrinted).not.toHaveBeenCalled();
    });

    it('keeps asking when recording the confirmation fails', async () => {
      mockMarkLabelsPrinted.mockRejectedValue(new Error('offline'));
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await downloadPdf(user);

      await user.click(await screen.findByRole('button', { name: 'Mark 1 item as labelled' }));

      expect(await screen.findByRole('button', { name: 'Mark 1 item as labelled' })).toBeEnabled();
      expect(screen.queryByText(/marked as labelled\./)).not.toBeInTheDocument();
    });

    it('records only the labels scanned when the member confirms by scanning', async () => {
      mockGetItem.mockImplementation((id: string) =>
        Promise.resolve(makeItem({ id, name: id === 'it-2' ? 'Spare Radio' : 'Thermal Camera', barcode: `INV-${id}` }))
      );
      const user = userEvent.setup();
      renderPage('?ids=it-1,it-2');
      await downloadPdf(user);

      await user.click(await screen.findByRole('button', { name: /Scan labels to confirm/ }));
      await user.type(screen.getByLabelText(/Scan or type a label/), 'INV-it-2{Enter}');
      expect(await screen.findByText('Spare Radio — confirmed')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Mark 1 scanned item as labelled' }));

      expect(mockMarkLabelsPrinted).toHaveBeenCalledWith(['it-2']);
      expect(await screen.findByText('1 item marked as labelled.')).toBeInTheDocument();
    });

    it('does not ask after a test label', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: /Download Test Label/ }));
      await waitFor(() => expect(mockGenerateLabels).toHaveBeenCalledTimes(1));

      expect(screen.queryByText(/Did the labels print correctly/)).not.toBeInTheDocument();
    });
  });

  describe('printing to a network label printer', () => {
    const zebra = {
      id: 'pr-1',
      name: 'Station Zebra',
      location: 'Supply room',
      host: '10.0.0.5',
      port: 9100,
      language: 'zpl',
      dpi: 203,
      // Matches the page's default preset, so nothing blocks the send.
      label_format: 'dymo_30252',
      custom_width: null,
      custom_height: null,
      darkness: null,
      is_default: true,
      is_active: true,
    };
    const sent = {
      printer_id: 'pr-1',
      printer_name: 'Station Zebra',
      labels_sent: 1,
      auto_populated: 0,
      printer_errors: [] as string[],
      printer_warnings: [] as string[],
      status_known: true,
    };

    beforeEach(() => {
      mockListPrinters.mockResolvedValue([zebra]);
      mockPrintToPrinter.mockResolvedValue(sent);
    });

    it('offers nothing new when no printer is registered', async () => {
      mockListPrinters.mockResolvedValue([]);
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      await waitFor(() => expect(mockListPrinters).toHaveBeenCalledTimes(1));
      expect(screen.queryByLabelText('Label printer')).not.toBeInTheDocument();
    });

    it('sends the batch to the printer and then asks whether it printed', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await user.click(await screen.findByRole('button', { name: 'Print to Station Zebra' }));

      expect(mockPrintToPrinter).toHaveBeenCalledWith('inventory', ['it-1'], {
        printer_id: 'pr-1',
        label_format: 'dymo_30252',
        copies: 1,
        symbology: 'code128',
      });
      expect(await screen.findByText('The printer reported no faults.')).toBeInTheDocument();
      expect(screen.getByText(/Did the labels print correctly/)).toBeInTheDocument();
      expect(mockMarkLabelsPrinted).not.toHaveBeenCalled();
    });

    it('reports a fault the printer raised after accepting the job', async () => {
      mockPrintToPrinter.mockResolvedValue({ ...sent, printer_errors: ['Media out'] });
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await user.click(await screen.findByRole('button', { name: 'Print to Station Zebra' }));

      expect(await screen.findByText('Printer fault: Media out')).toBeInTheDocument();
    });

    it('refuses to send when the printer holds different stock', async () => {
      mockListPrinters.mockResolvedValue([{ ...zebra, label_format: 'rollo_4x6' }]);
      renderPage('?ids=it-1');

      expect(await screen.findByText(/set up for different label stock/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Print to Station Zebra' })).toBeDisabled();
    });

    it('sends an item without a barcode to the PDF path first', async () => {
      mockGetItem.mockResolvedValue(withoutKeys(makeItem(), 'barcode', 'asset_tag', 'serial_number'));
      renderPage('?ids=it-1');

      expect(await screen.findByText(/download the PDF once to assign them/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Print to Station Zebra' })).toBeDisabled();
    });
  });

  describe('printing from the browser', () => {
    const PRINT_FRAME_TITLE = 'Label print job';

    beforeEach(() => {
      // The page refuses to print a barcode SVG that drew nothing, so the
      // stand-in draws something the way JsBarcode would.
      vi.mocked(JsBarcode).mockReset();
      vi.mocked(JsBarcode).mockImplementation((el: SVGSVGElement) => {
        el.innerHTML = '<rect width="100" height="40" fill="#ffffff"></rect><g><rect width="2" height="40"></rect></g>';
      });
    });

    afterEach(() => {
      screen.queryAllByTitle(PRINT_FRAME_TITLE).forEach((frame) => frame.remove());
    });

    const clickPrint = async (user: ReturnType<typeof userEvent.setup>) => {
      await screen.findAllByText('Thermal Camera');
      const button = screen.getByRole('button', { name: /Labels$/ });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
    };

    it('lets you print again after changing the copy count', async () => {
      // Raising copies keeps the labels already drawn (same keys, same
      // barcode) and adds new ones; the ready count has to cover both.
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      const print = screen.getByRole('button', { name: /Labels$/ });
      await waitFor(() => expect(print).toBeEnabled());

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      fireEvent.change(screen.getByLabelText(/Copies per item/), { target: { value: '2' } });

      await waitFor(() => expect(screen.getAllByText('Thermal Camera')).toHaveLength(2));
      await waitFor(() => expect(print).toBeEnabled());
    });

    it('names the paper size to pick before the print dialog opens', async () => {
      localStorage.setItem('inventory:labelPreset', 'rollo_2x1');
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await clickPrint(user);

      const dialog = await screen.findByRole('dialog', { name: 'Before you print' });
      expect(within(dialog).getByText(/^: 2" x 1"/)).toBeInTheDocument();
      expect(within(dialog).getByRole('link', { name: /Label Printers/ })).toHaveAttribute(
        'href',
        '/settings?tab=labelPrinters'
      );
      expect(screen.queryByTitle(PRINT_FRAME_TITLE)).not.toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: 'Open print dialog' }));

      const frame = screen.getByTitle<HTMLIFrameElement>(PRINT_FRAME_TITLE);
      const printCss = frame.contentDocument?.head.innerHTML ?? '';
      expect(printCss).toContain('size: 2in 1in');
      // The background rect stays white: forcing it black printed every
      // Code 128 label as a solid black box.
      expect(printCss).toContain('.barcode-label svg > rect');
      expect(await screen.findByText(/Did the labels print correctly/)).toBeInTheDocument();
    });

    it('goes straight to the print dialog once told not to ask again for that size', async () => {
      localStorage.setItem('inventory:labelPreset', 'rollo_2x1');
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await clickPrint(user);
      const dialog = await screen.findByRole('dialog', { name: 'Before you print' });
      await user.click(within(dialog).getByRole('checkbox'));
      await user.click(within(dialog).getByRole('button', { name: 'Open print dialog' }));
      screen.queryAllByTitle(PRINT_FRAME_TITLE).forEach((frame) => frame.remove());

      await clickPrint(user);

      expect(screen.queryByRole('dialog', { name: 'Before you print' })).not.toBeInTheDocument();
      expect(screen.getByTitle(PRINT_FRAME_TITLE)).toBeInTheDocument();
    });

    it('assigns a missing barcode, then opens the print step instead of downloading a PDF', async () => {
      const bare = withoutKeys(makeItem({ id: 'it-2', name: 'Jacket' }), 'barcode', 'asset_tag', 'serial_number');
      let assigned = false;
      mockGenerateLabels.mockImplementation(() => {
        assigned = true;
        return Promise.resolve({ blob: new Blob(['pdf']), autoPopulated: 1 });
      });
      mockGetItem.mockImplementation((id: string) =>
        Promise.resolve(id === 'it-1' ? makeItem() : assigned ? { ...bare, barcode: 'INV-0002' } : bare)
      );
      const user = userEvent.setup();
      renderPage('?ids=it-1,it-2');
      await clickPrint(user);

      const dialog = await screen.findByRole('dialog', { name: 'Before you print' });
      expect(mockGenerateLabels).toHaveBeenCalledTimes(1);
      expect(mockGenerateLabels.mock.calls[0]?.[0]).toEqual(['it-2']);
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(JsBarcode).toHaveBeenCalledWith(expect.any(SVGSVGElement), 'INV-0002', expect.anything());

      await user.click(within(dialog).getByRole('button', { name: 'Open print dialog' }));
      expect(screen.getByTitle(PRINT_FRAME_TITLE)).toBeInTheDocument();
    });

    it('says so and prints nothing when the missing barcode cannot be assigned', async () => {
      mockGetItem.mockResolvedValue(withoutKeys(makeItem(), 'barcode', 'asset_tag', 'serial_number'));
      mockGenerateLabels.mockRejectedValueOnce(new Error('Label is too small'));
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await clickPrint(user);

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Label is too small'));
      expect(screen.queryByRole('dialog', { name: 'Before you print' })).not.toBeInTheDocument();
      expect(screen.queryByTitle(PRINT_FRAME_TITLE)).not.toBeInTheDocument();
    });

    it('still asks for a different label size', async () => {
      localStorage.setItem('inventory:labelPrintChecklistSkip', JSON.stringify(['rollo_2x1']));
      localStorage.setItem('inventory:labelPreset', 'dymo_30252');
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await clickPrint(user);

      expect(await screen.findByRole('dialog', { name: 'Before you print' })).toBeInTheDocument();
    });

    it('does not point at network printing when a printer is already registered', async () => {
      mockListPrinters.mockResolvedValue([
        { id: 'p-1', name: 'Station Zebra', language: 'zpl', label_format: 'rollo_2x1', is_default: true },
      ]);
      localStorage.setItem('inventory:labelPreset', 'rollo_2x1');
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findByRole('button', { name: 'Print to Station Zebra' });
      await clickPrint(user);

      const dialog = await screen.findByRole('dialog', { name: 'Before you print' });
      expect(within(dialog).queryByRole('link', { name: /Label Printers/ })).not.toBeInTheDocument();
    });
  });

  describe('printer resolution', () => {
    beforeEach(() => {
      // Draws a 165-unit-wide symbol so the page can size it for the printer.
      vi.mocked(JsBarcode).mockReset();
      vi.mocked(JsBarcode).mockImplementation((el: SVGSVGElement) => {
        el.setAttribute('width', '165px');
        el.setAttribute('height', '42px');
        el.innerHTML = '<rect width="165" height="42" fill="#ffffff"></rect><g><rect width="2" height="32"></rect></g>';
      });
      localStorage.setItem('inventory:labelPreset', 'rollo_2x1');
    });

    // The bar height the page asks JsBarcode for on its second, printer-sized
    // pass: the preset's 32 px divided by the CSS px each drawing unit fills
    // once a 1 px module is rounded to whole dots.
    const barHeightFor = (dots: number, dpi: number) => 32 / ((dots / dpi) * 96);
    const lastHeight = () => {
      const calls = vi.mocked(JsBarcode).mock.calls;
      const options = calls[calls.length - 1]?.[2] as { height?: number } | undefined;
      return options?.height ?? NaN;
    };

    it('sizes a 2" x 1" roll for 203 dpi until told otherwise', async () => {
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');

      await waitFor(() => expect(lastHeight()).toBeCloseTo(barHeightFor(2, 203), 6));
    });

    it('redraws for the resolution chosen, and remembers it for this label size', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      await user.click(screen.getByRole('button', { name: /Settings/ }));

      await user.selectOptions(screen.getByLabelText('Printer resolution'), '300');

      await waitFor(() => expect(lastHeight()).toBeCloseTo(barHeightFor(3, 300), 6));
      expect(JSON.parse(localStorage.getItem('labels:printerDpi') ?? '{}')).toEqual({ rollo_2x1: 300 });
    });

    it('offers the setting only for Code 128, which is what it sizes', async () => {
      const user = userEvent.setup();
      renderPage('?ids=it-1');
      await screen.findAllByText('Thermal Camera');
      await user.click(screen.getByRole('button', { name: /Settings/ }));
      expect(screen.getByLabelText('Printer resolution')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /QR code/ }));

      expect(screen.queryByLabelText('Printer resolution')).not.toBeInTheDocument();
    });
  });
});
