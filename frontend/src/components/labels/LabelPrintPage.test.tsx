import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const mockPreview = vi.fn();
const mockGetPreset = vi.fn();
const mockSetPreset = vi.fn();
const mockGenerate = vi.fn();
const mockListPrinters = vi.fn();
const mockPrint = vi.fn();

vi.mock('../../services/labelService', () => ({
  labelService: {
    preview: (...a: unknown[]) => mockPreview(...a) as unknown,
    getPreset: (...a: unknown[]) => mockGetPreset(...a) as unknown,
    setPreset: (...a: unknown[]) => mockSetPreset(...a) as unknown,
    generate: (...a: unknown[]) => mockGenerate(...a) as unknown,
  },
  labelPrinterService: {
    list: (...a: unknown[]) => mockListPrinters(...a) as unknown,
    print: (...a: unknown[]) => mockPrint(...a) as unknown,
  },
  // Symbology and PrinterLanguage are imported as values, not just types —
  // the mock has to carry them or the component reads undefined off them at
  // first render.
  Symbology: { CODE128: 'code128', QR: 'qr' },
  PrinterLanguage: { ZPL: 'zpl', ESCPOS: 'escpos' },
}));

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('jsbarcode', () => ({ default: vi.fn() }));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => <div data-testid="qr-code">{value}</div>,
}));
// Built inside the factory: vi.mock is hoisted above every top-level const,
// so a module-scope mock object is not initialised yet when it runs. The
// default export is callable as well as having .success/.error, because the
// page uses the bare toast() form for warnings.
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import toast from 'react-hot-toast';
import { LabelPrintPage } from './LabelPrintPage';

const renderPage = (query: string) =>
  render(
    <MemoryRouter initialEntries={[`/apparatus/print-labels${query}`]}>
      <LabelPrintPage module="apparatus" title="Print Apparatus Labels" backTo="/apparatus" />
    </MemoryRouter>
  );

describe('LabelPrintPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockPreview.mockResolvedValue({
      items: [{ id: 'a1', name: 'Engine 5', barcode_value: 'E5', subtitle: 'Unit 5' }],
    });
    mockGetPreset.mockResolvedValue({ preset: null });
    mockSetPreset.mockResolvedValue({ preset: null });
    mockGenerate.mockResolvedValue({ blob: new Blob(['pdf']), autoPopulated: 0 });
    // Most tests describe an organization with no network printer, which is
    // the state every installation starts in.
    mockListPrinters.mockResolvedValue([]);
    mockPrint.mockResolvedValue({
      printer_id: 'p1',
      printer_name: 'Quartermaster Zebra',
      labels_sent: 1,
      auto_populated: 0,
      printer_errors: [],
      printer_warnings: [],
      status_known: true,
    });
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:test');
    globalThis.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('errors when no ids are provided', async () => {
    renderPage('');
    expect(await screen.findByText(/Nothing selected to print/)).toBeInTheDocument();
  });

  it('loads the preview for the module and renders the records', async () => {
    renderPage('?ids=a1,a2');
    await waitFor(() => expect(mockPreview).toHaveBeenCalledWith('apparatus', ['a1', 'a2']));
    expect((await screen.findAllByText('Engine 5')).length).toBeGreaterThan(0);
  });

  it('generates a PDF for the module', async () => {
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');

    await user.click(screen.getByRole('button', { name: 'PDF' }));

    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(1));
    expect(mockGenerate.mock.calls[0]?.[0]).toBe('apparatus');
    expect(mockGenerate.mock.calls[0]?.[1]).toEqual(['a1']);
  });

  it('puts every copy the preview shows into the PDF, and one label into a test', async () => {
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');
    await user.click(screen.getByRole('button', { name: /Settings/ }));
    fireEvent.change(screen.getByLabelText(/Copies/), { target: { value: '3' } });

    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(1));
    expect(mockGenerate.mock.calls[0]?.[2]).toMatchObject({ copies: 3 });

    await user.click(screen.getByRole('button', { name: /test label/i }));
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(2));
    expect(mockGenerate.mock.calls[1]?.[2]).toMatchObject({ copies: 1 });
  });

  it('previews the lines under the code in the order they print', async () => {
    mockPreview.mockResolvedValue({
      items: [{ id: 'a1', name: 'Shelf 4', barcode_value: 'E5', subtitle: 'Asset: A-1', extra: 'Bay 2 > Shelf 4' }],
    });
    renderPage('?ids=a1');
    const identifiers = await screen.findByText('Asset: A-1');
    const isAfter = (el: HTMLElement, other: HTMLElement) =>
      Boolean(other.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

    expect(isAfter(identifiers, screen.getByText('Shelf 4'))).toBe(true);
    expect(isAfter(screen.getByText('Bay 2 > Shelf 4'), identifiers)).toBe(true);
  });

  it('applies and saves the module preset', async () => {
    // Position remembers Rollo for apparatus.
    mockGetPreset.mockResolvedValue({ preset: 'rollo_4x6' });
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');
    await waitFor(() => expect(mockGetPreset).toHaveBeenCalledWith('apparatus'));

    // Generating uses the remembered Rollo preset.
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() =>
      expect(mockGenerate.mock.calls[0]?.[2]).toMatchObject({
        label_format: 'rollo_4x6',
      })
    );
  });

  describe('direct printing', () => {
    const zebra = {
      id: 'p1',
      name: 'Quartermaster Zebra',
      location: 'Station 1',
      host: '192.168.1.50',
      port: 9100,
      dpi: 203,
      label_format: 'zebra_2x1',
      custom_width: null,
      custom_height: null,
      darkness: null,
      is_default: true,
      is_active: true,
    };

    it('offers no printer button when the organization has none', async () => {
      renderPage('?ids=a1');
      await screen.findAllByText('Engine 5');
      expect(screen.queryByRole('button', { name: /Print to/ })).not.toBeInTheDocument();
    });

    it('sends the labels to the default printer', async () => {
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'zebra_2x1' });
      const user = userEvent.setup();
      renderPage('?ids=a1');
      await screen.findAllByText('Engine 5');

      const button = await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' });
      await user.click(button);

      await waitFor(() => expect(mockPrint).toHaveBeenCalledTimes(1));
      expect(mockPrint.mock.calls[0]?.[0]).toBe('apparatus');
      expect(mockPrint.mock.calls[0]?.[1]).toEqual(['a1']);
      expect(mockPrint.mock.calls[0]?.[2]).toMatchObject({
        printer_id: 'p1',
        label_format: 'zebra_2x1',
        copies: 1,
      });
    });

    it('disables the printer button for a paper sheet layout', async () => {
      // An Avery grid has no meaning on a roll-fed printer, and the backend
      // rejects it — so the button says so rather than offering a failure.
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'letter' });
      renderPage('?ids=a1');
      await screen.findAllByText('Engine 5');

      const button = await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' });
      await waitFor(() => expect(button).toBeDisabled());
    });

    it('reports a fault the printer named instead of a bare success', async () => {
      // A printer that is out of stock accepts the job and prints nothing.
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'zebra_2x1' });
      mockPrint.mockResolvedValue({
        printer_id: 'p1',
        printer_name: 'Quartermaster Zebra',
        labels_sent: 1,
        auto_populated: 0,
        printer_errors: ['Out of labels'],
        printer_warnings: [],
        status_known: true,
      });
      const user = userEvent.setup();
      renderPage('?ids=a1');
      await screen.findAllByText('Engine 5');

      await user.click(await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' }));

      await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
      expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toContain('Out of labels');
      expect(screen.getByText('Printer fault: Out of labels')).toBeInTheDocument();
    });

    it('warns when a custom size is not the one the printer is loaded with', async () => {
      mockListPrinters.mockResolvedValue([
        { ...zebra, label_format: 'custom', custom_width: 2.25, custom_height: 1.25 },
      ]);
      mockGetPreset.mockResolvedValue({ preset: 'custom', custom_width: 4, custom_height: 6 });
      const user = userEvent.setup();
      renderPage('?ids=a1');
      await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' });
      await user.click(screen.getByRole('button', { name: /Settings/ }));

      expect(await screen.findByText('2.25" × 1.25" labels')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Match printer' }));
      expect(screen.queryByText(/may not match the loaded labels/)).not.toBeInTheDocument();
    });

    it('restores and persists the role’s printer destination', async () => {
      const stationTwo = { ...zebra, id: 'p2', name: 'Station 2 Zebra', location: 'Station 2', is_default: false };
      mockListPrinters.mockResolvedValue([zebra, stationTwo]);
      mockGetPreset.mockResolvedValue({ preset: 'zebra_2x1', printer_id: 'p2' });
      const user = userEvent.setup();
      renderPage('?ids=a1');

      await user.click(await screen.findByRole('button', { name: 'Print to Station 2 Zebra' }));
      await waitFor(() => expect(mockPrint).toHaveBeenCalledTimes(1));
      expect(mockPrint.mock.calls[0]?.[2]).toMatchObject({ printer_id: 'p2' });

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.selectOptions(screen.getByLabelText('Label Printer'), 'p1');
      await waitFor(() =>
        expect(mockSetPreset).toHaveBeenCalledWith('apparatus', expect.objectContaining({ printer_id: 'p1' }))
      );
    });

    it('does not pin the organization default as the role\u2019s destination', async () => {
      // The resolution effect picks a printer for the member — the position's
      // remembered one, or the org default, or whichever row sorts first.
      // Persisting that as a decision wrote it into the position's shared
      // settings with nobody touching a control, and from then on an admin
      // marking a different printer as the org default was ignored for good.
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'zebra_2x1' });
      renderPage('?ids=a1');
      await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' });

      await new Promise((resolve) => setTimeout(resolve, 600));

      expect(mockSetPreset).not.toHaveBeenCalled();
    });

    it('omits the printer from a save that is about the label size', async () => {
      // Omitted is not the same wire value as null: the backend reads absence
      // as "leave the remembered destination alone". Sending an empty printer
      // while the list was still in flight is what erased one.
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'zebra_2x1', printer_id: 'p1' });
      const user = userEvent.setup();
      renderPage('?ids=a1');
      await screen.findAllByText('Engine 5');

      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: /Rollo 4" x 6"/ }));

      await waitFor(() => expect(mockSetPreset).toHaveBeenCalled());
      const payload = mockSetPreset.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.preset).toBe('rollo_4x6');
      expect('printer_id' in payload).toBe(false);
    });

    it('blocks direct printing until selected stock matches the printer', async () => {
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'rollo_4x6' });
      const user = userEvent.setup();
      renderPage('?ids=a1');

      const button = await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' });
      expect(button).toBeDisabled();
      await user.click(screen.getByRole('button', { name: /Settings/ }));
      await user.click(screen.getByRole('button', { name: 'Match printer' }));
      await waitFor(() => expect(button).toBeEnabled());
    });

    // AP2-45: both sat under the 44px a phone or touch screen needs, beside
    // siblings that already carried it.
    it('gives the printer buttons a touch-size target', async () => {
      mockListPrinters.mockResolvedValue([zebra]);
      mockGetPreset.mockResolvedValue({ preset: 'rollo_4x6' });
      const user = userEvent.setup();
      renderPage('?ids=a1');

      const send = await screen.findByRole('button', { name: 'Print to Quartermaster Zebra' });
      expect(send).toHaveClass('touch-target-phone');
      await user.click(screen.getByRole('button', { name: /Settings/ }));
      expect(screen.getByRole('button', { name: 'Match printer' })).toHaveClass('touch-target-phone');
    });

    it('keeps working when the printer list cannot be loaded', async () => {
      // Direct printing is optional; losing it must not take the PDF path down.
      mockListPrinters.mockRejectedValue(new Error('boom'));
      const user = userEvent.setup();
      renderPage('?ids=a1');
      await screen.findAllByText('Engine 5');

      await user.click(screen.getByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(1));
    });
  });
});

// AP2-46: a link to a record that has since been deleted drew "0 records ·
// 0 labels" with every button disabled and nothing to say why.
describe('LabelPrintPage records that no longer exist', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetPreset.mockResolvedValue({ preset: null });
    mockListPrinters.mockResolvedValue([]);
    mockPreview.mockReset();
    mockPreview.mockResolvedValue({ items: [] });
  });

  it('says the records no longer exist', async () => {
    renderPage('?ids=gone-1');
    expect(await screen.findByText(/no longer exist/i)).toBeInTheDocument();
  });
});

describe('LabelPrintPage barcode style', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockPreview.mockResolvedValue({
      items: [{ id: 'a1', name: 'Engine 5', barcode_value: 'E5', subtitle: 'Unit 5' }],
    });
    mockGetPreset.mockResolvedValue({ preset: null });
    mockSetPreset.mockResolvedValue({ preset: null });
    mockGenerate.mockResolvedValue({ blob: new Blob(['pdf']), autoPopulated: 0 });
    mockListPrinters.mockResolvedValue([]);
  });

  it('previews a Code 128 barcode by default', async () => {
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');
    expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
  });

  it('restores a remembered QR choice and previews it', async () => {
    mockGetPreset.mockResolvedValue({ preset: 'zebra_2x1', symbology: 'qr' });
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');
    expect((await screen.findAllByTestId('qr-code')).length).toBeGreaterThan(0);
  });

  it('switches the preview and the payload to QR', async () => {
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /QR code/ }));

    expect((await screen.findAllByTestId('qr-code')).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(1));
    expect(mockGenerate.mock.calls[0]?.[2]).toMatchObject({ symbology: 'qr' });
  });

  it('remembers the choice against the position', async () => {
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');

    await user.click(screen.getByRole('button', { name: /Settings/ }));
    await user.click(screen.getByRole('button', { name: /QR code/ }));

    // Asserted on the call itself rather than by indexing mock.calls: the
    // save is debounced, so the count is not fixed.
    await waitFor(() =>
      expect(mockSetPreset).toHaveBeenCalledWith('apparatus', expect.objectContaining({ symbology: 'qr' }))
    );
  });
});

describe('LabelPrintPage sheet start position', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockPreview.mockReset();
    mockPreview.mockResolvedValue({
      items: [{ id: 'a1', name: 'Engine 5', barcode_value: 'E5', subtitle: 'Unit 5' }],
    });
    mockGetPreset.mockReset();
    mockGetPreset.mockResolvedValue({ preset: 'letter' });
    mockSetPreset.mockResolvedValue({ preset: null });
    mockGenerate.mockReset();
    mockGenerate.mockResolvedValue({ blob: new Blob(['pdf']), autoPopulated: 0 });
    mockListPrinters.mockResolvedValue([]);
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:test');
    globalThis.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('leaves the used positions blank in the preview and the PDF', async () => {
    const user = userEvent.setup();
    renderPage('?ids=a1');
    const start = await screen.findByLabelText('Start at label');

    fireEvent.change(start, { target: { value: '5' } });

    expect(screen.getAllByTestId('skipped-label-position')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(1));
    expect(mockGenerate.mock.calls[0]?.[2]).toMatchObject({ label_format: 'letter', start_position: 5 });
  });

  it('lays the sheet out on Avery 5160 columns, gutters and margins', async () => {
    renderPage('?ids=a1');
    await screen.findByLabelText('Start at label');

    // Equal flexible columns with a 2px gap printed the outer columns off
    // their labels and drifted a row gap down the sheet.
    const grid = screen.getByTestId('label-sheet-grid');
    expect(grid.style.gridTemplateColumns).toBe('repeat(3, 2.625in)');
    expect(grid.style.columnGap).toBe('0.125in');
    expect(grid.style.rowGap).toMatch(/^0(px)?$/);
    const pageRule = screen.getByTestId('label-page-css').textContent;
    expect(pageRule).toContain('margin: 0.5in 0.1875in');
  });

  it('is not offered for a roll, and a roll PDF carries no position', async () => {
    mockGetPreset.mockResolvedValue({ preset: 'rollo_4x6' });
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await screen.findAllByText('Engine 5');
    await waitFor(() => expect(screen.queryByLabelText('Start at label')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledTimes(1));
    expect(mockGenerate.mock.calls[0]?.[2]).not.toHaveProperty('start_position');
  });
});

describe('LabelPrintPage browser printing', () => {
  const PRINT_FRAME_TITLE = 'Label print job';
  const LONG_NAME = 'Golf Shirt — XXL — Unisex Short Sleeve Polo';

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    for (const m of [mockPreview, mockGetPreset, mockSetPreset, mockListPrinters]) m.mockReset();
    mockPreview.mockResolvedValue({ items: [{ id: 'a1', name: LONG_NAME, barcode_value: 'INV-000381' }] });
    mockGetPreset.mockResolvedValue({ preset: 'rollo_2x1' });
    mockSetPreset.mockResolvedValue({ preset: null });
    mockListPrinters.mockResolvedValue([]);
  });

  afterEach(() => {
    screen.queryAllByTitle(PRINT_FRAME_TITLE).forEach((frame) => frame.remove());
  });

  const clickPrint = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findAllByText(LONG_NAME);
    await waitFor(() => expect(mockGetPreset).toHaveBeenCalledWith('apparatus'));
    await user.click(screen.getByRole('button', { name: /Print in browser/ }));
  };

  it('prints the name in a sans-serif font, on up to two lines rather than one', async () => {
    renderPage('?ids=a1');
    const name = await screen.findByText(LONG_NAME, { selector: '.barcode-label > div' });

    expect(name.style.webkitLineClamp).toBe('2');
    expect(name.style.whiteSpace).not.toBe('nowrap');
    expect(name.parentElement?.style.fontFamily).toMatch(/^Arial/);
  });

  it('names the paper size before opening the print dialog', async () => {
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await clickPrint(user);

    const dialog = await screen.findByRole('dialog', { name: 'Before you print' });
    expect(within(dialog).getByText(/^: 2" x 1"/)).toBeInTheDocument();
    expect(screen.queryByTitle(PRINT_FRAME_TITLE)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Open print dialog' }));

    const frame = screen.getByTitle<HTMLIFrameElement>(PRINT_FRAME_TITLE);
    expect(frame.contentDocument?.head.innerHTML).toContain('size: 2in 1in');
  });

  it('shares "don’t show again" with the inventory page for the same size', async () => {
    localStorage.setItem('inventory:labelPrintChecklistSkip', JSON.stringify(['rollo_2x1']));
    const user = userEvent.setup();
    renderPage('?ids=a1');
    await clickPrint(user);

    expect(screen.queryByRole('dialog', { name: 'Before you print' })).not.toBeInTheDocument();
    expect(screen.getByTitle(PRINT_FRAME_TITLE)).toBeInTheDocument();
  });
});
