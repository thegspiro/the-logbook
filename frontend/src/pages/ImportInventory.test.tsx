import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import ImportInventory from './ImportInventory';

// Mock the api module
const mockImportItemsCsv = vi.fn();
const mockDownloadImportTemplate = vi.fn();

vi.mock('../services/api', () => ({
  // Read by the Operations section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  inventoryService: {
    importItemsCsv: (...args: unknown[]) => mockImportItemsCsv(...args) as unknown,
    downloadImportTemplate: (...args: unknown[]) => mockDownloadImportTemplate(...args) as unknown,
  },
}));

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('ImportInventory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the page header and instructions', () => {
    renderWithRouter(<ImportInventory />);

    expect(screen.getByText('Import Inventory from CSV')).toBeInTheDocument();
    expect(screen.getByText('How to Import Inventory')).toBeInTheDocument();
    expect(screen.getByText('Download CSV Template')).toBeInTheDocument();
  });

  it('renders the file upload area', () => {
    renderWithRouter(<ImportInventory />);

    expect(screen.getByText('Choose a CSV file')).toBeInTheDocument();
    expect(screen.getByText('Only .csv files are accepted')).toBeInTheDocument();
  });

  it('carries no back link of its own', () => {
    renderWithRouter(<ImportInventory />);

    // The Operations section strip and trail replaced the header's
    // "Back to Inventory"; a second way back would only repeat them.
    expect(screen.queryByText('← Back to Inventory')).not.toBeInTheDocument();
  });

  it('renders the step instructions in order', () => {
    renderWithRouter(<ImportInventory />);

    expect(screen.getByText('Download the CSV template below')).toBeInTheDocument();
    expect(screen.getByText(/Categories are matched by name/)).toBeInTheDocument();
    expect(screen.getByText(/Leave out barcodes — each item gets one automatically/)).toBeInTheDocument();
  });

  it('renders file input with csv accept', () => {
    renderWithRouter(<ImportInventory />);

    const input = screen.getByTestId<HTMLInputElement>('csv-file-input') ?? screen.getByLabelText(/upload/i);
    expect(input).toBeInTheDocument();
  });

  // The file input was display:none and the zone around it a plain div, so
  // no keyboard could reach the one control that starts an import.
  it('keeps the file chooser named and in the tab order', () => {
    renderWithRouter(<ImportInventory />);

    const input = screen.getByLabelText('Choose a CSV file');
    expect(input).toBe(screen.getByTestId('csv-file-input'));
    expect(input).not.toHaveClass('hidden');
    expect(input).toHaveClass('sr-only');
  });

  it('calls downloadImportTemplate when template button clicked', async () => {
    const user = userEvent.setup();
    const mockBlob = new Blob(['csv data'], { type: 'text/csv' });
    mockDownloadImportTemplate.mockResolvedValue(mockBlob);

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();

    renderWithRouter(<ImportInventory />);

    const templateButton = screen.getByText('Download CSV Template');
    await user.click(templateButton);

    // Wait for the async call
    await vi.waitFor(() => {
      expect(mockDownloadImportTemplate).toHaveBeenCalledTimes(1);
    });

    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('shows file name and remove button after selecting a file', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    const csvContent = 'Name,Category,Status\nTest Item,Tools,available\n';
    const file = new File([csvContent], 'test-import.csv', { type: 'text/csv' });

    const input = screen.getByTestId<HTMLInputElement>('csv-file-input');
    await user.upload(input, file);

    await vi.waitFor(() => {
      expect(screen.getByText('test-import.csv')).toBeInTheDocument();
      expect(screen.getByText('Remove file')).toBeInTheDocument();
    });
  });

  it('clears file when remove button is clicked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    const csvContent = 'Name\nItem\n';
    const file = new File([csvContent], 'items.csv', { type: 'text/csv' });

    const input = screen.getByTestId<HTMLInputElement>('csv-file-input');
    await user.upload(input, file);

    await vi.waitFor(() => {
      expect(screen.getByText('items.csv')).toBeInTheDocument();
    });

    await user.click(screen.getByText('Remove file'));

    await vi.waitFor(() => {
      expect(screen.getByText('Choose a CSV file')).toBeInTheDocument();
    });
  });
});

// W43-5: the preview listed a nameless row, an unknown category and a negative
// quantity without comment; the problems appeared only after Import.
describe('ImportInventory — checking the rows before import', () => {
  const sheet = 'Name,Category,Quantity\nTurnout coat,Turnout Gear,1\n,Turnout Gear,1\nGloves,Headgear,-3\n';
  const file = () => new File([sheet], 'items.csv', { type: 'text/csv' });
  const report = {
    imported: 1,
    failed: 2,
    total_rows: 3,
    errors: [
      { row: 3, error: "Missing required 'Name' column value" },
      { row: 4, error: "Quantity cannot be negative: '-3'" },
    ],
    warnings: ["Row 4: Category 'Headgear' not found — item imported without category"],
    dry_run: true,
  };

  beforeEach(() => {
    mockImportItemsCsv.mockReset();
    mockImportItemsCsv.mockResolvedValue(report);
  });

  it('asks the server for a dry run and lists the rows it will skip', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    const chosen = file();
    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), chosen);

    expect(await screen.findByText('1 of 3 rows will import. 2 will be skipped:')).toBeInTheDocument();
    expect(mockImportItemsCsv).toHaveBeenCalledWith(chosen, { dryRun: true });
    expect(screen.getByText("Row 3: Missing required 'Name' column value")).toBeInTheDocument();
    expect(screen.getByText("Row 4: Quantity cannot be negative: '-3'")).toBeInTheDocument();
    expect(screen.getByText(/Category 'Headgear' not found/)).toBeInTheDocument();
  });

  it('counts a file of one row as one row', async () => {
    mockImportItemsCsv.mockResolvedValue({ ...report, imported: 0, failed: 1, total_rows: 1 });
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file());

    expect(await screen.findByText('0 of 1 row will import. 1 will be skipped:')).toBeInTheDocument();
  });

  it('counts only the rows that will import on the Import button', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file());

    expect(await screen.findByText('1 of 3 rows will import. 2 will be skipped:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 1 Item' })).toBeInTheDocument();
  });

  it('does not announce rows as importable before they are checked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file());

    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith('Found 3 items in the file'));
  });

  it('says so when every row passes', async () => {
    mockImportItemsCsv.mockResolvedValue({ ...report, imported: 3, failed: 0, errors: [], warnings: [] });
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file());

    expect(await screen.findByText('All 3 rows passed the checks.')).toBeInTheDocument();
    expect(screen.queryByText('Rows that will be skipped')).not.toBeInTheDocument();
  });

  // The e2e harness answers an unmocked call with {}; the page read
  // rowCheck.errors.length off it and took the preview down with it.
  it('treats a response without the report shape as a failed check, not a crash', async () => {
    mockImportItemsCsv.mockResolvedValueOnce({});
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file());

    expect(await screen.findByText(/could not be checked before import/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 3 Items/ })).toBeInTheDocument();
  });

  it('has nothing to import when every row is refused', async () => {
    mockImportItemsCsv.mockResolvedValue({ ...report, imported: 0, failed: 3 });
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);
    await user.upload(
      screen.getByTestId<HTMLInputElement>('csv-file-input'),
      new File([await file().text()], 'ITEMS.CSV', { type: 'text/csv' })
    );
    expect(await screen.findByRole('button', { name: 'Import 0 Items' })).toBeDisabled();
    expect(screen.getByRole('columnheader', { name: 'Condition' })).toBeInTheDocument();
  });

  it('does not call an import that added nothing complete', async () => {
    mockImportItemsCsv.mockRejectedValueOnce(new Error('offline'));
    mockImportItemsCsv.mockResolvedValue({ ...report, imported: 0, failed: 3 });
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);
    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file());
    await user.click(await screen.findByRole('button', { name: /Import 3 Items/ }));
    expect(await screen.findByText('Nothing Was Imported')).toBeInTheDocument();
    expect(screen.queryByText('Import Complete')).not.toBeInTheDocument();
  });

  it('still lets the officer import when the check could not run', async () => {
    mockImportItemsCsv.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);

    const chosen = file();
    await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), chosen);

    expect(await screen.findByText(/could not be checked before import/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Import 3 Items/ }));
    // The import itself is not a dry run.
    expect(mockImportItemsCsv).toHaveBeenLastCalledWith(chosen);
  });
});

// A browser fires no change event for the file a file input already holds, so
// with the input left holding it, choosing the same sheet again after "Remove
// file" did nothing at all.
describe('ImportInventory — removing the chosen file', () => {
  beforeEach(() => {
    mockImportItemsCsv.mockReset();
    mockImportItemsCsv.mockResolvedValue({ imported: 0, failed: 0, total_rows: 1, errors: [], dry_run: true });
  });

  it('empties the file input so the same file can be chosen again', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportInventory />);
    const input = screen.getByTestId<HTMLInputElement>('csv-file-input');
    await user.upload(input, new File(['Name\nItem\n'], 'items.csv', { type: 'text/csv' }));
    await screen.findByText('items.csv');
    expect(input.files).toHaveLength(1);

    await user.click(screen.getByText('Remove file'));
    expect(input.value).toBe('');
    expect(input.files).toHaveLength(0);
  });
});
