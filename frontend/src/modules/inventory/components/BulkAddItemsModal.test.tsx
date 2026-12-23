/**
 * Stocking a catalog from a pasted list.
 *
 * The parsing has to survive the data supply catalogs actually contain —
 * names full of commas — and the write has to be honest about what it skipped.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockCreateItemsBulk = vi.fn();
const mockToast = vi.fn();

vi.mock('@/services/inventoryService', () => ({
  inventoryService: {
    createItemsBulk: (...a: unknown[]) => mockCreateItemsBulk(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign((...a: unknown[]) => mockToast(...a) as unknown, {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

import BulkAddItemsModal from './BulkAddItemsModal';
import { parseBulkLines } from '../utils/bulkItemLines';

describe('parseBulkLines', () => {
  it('reads one item per line', () => {
    expect(parseBulkLines('Gauze\nGloves')).toEqual([{ name: 'Gauze' }, { name: 'Gloves' }]);
  });

  it('keeps a comma inside the name', () => {
    // The reason the separator is a pipe: supply names are full of commas and
    // a comma-delimited format would cut this one in half.
    expect(parseBulkLines('Gauze Pads, 4x4 Sterile')).toEqual([{ name: 'Gauze Pads, 4x4 Sterile' }]);
  });

  it('reads the optional quantity and unit', () => {
    expect(parseBulkLines('Airway Set | 2 | Set')).toEqual([{ name: 'Airway Set', quantity: 2, unitOfMeasure: 'Set' }]);
  });

  it('keeps a quantity it cannot read for the author to fix', () => {
    expect(parseBulkLines('Gauze | lots')).toEqual([{ name: 'Gauze', badQuantity: 'lots' }]);
    expect(parseBulkLines('Gauze | 2.5 | Box')).toEqual([{ name: 'Gauze', badQuantity: '2.5', unitOfMeasure: 'Box' }]);
    expect(parseBulkLines('Gauze | -3')).toEqual([{ name: 'Gauze', badQuantity: '-3' }]);
  });

  it('accepts a quantity of zero', () => {
    // Zero on hand is a real answer for something not yet received.
    expect(parseBulkLines('Gauze | 0')).toEqual([{ name: 'Gauze', quantity: 0 }]);
  });

  it('drops blank lines and trims each one', () => {
    expect(parseBulkLines('  Gauze  \n\n   \nGloves')).toEqual([{ name: 'Gauze' }, { name: 'Gloves' }]);
  });

  it('drops a line whose name is empty', () => {
    expect(parseBulkLines('| 4 | Box')).toEqual([]);
  });
});

describe('BulkAddItemsModal', () => {
  const onClose = vi.fn();
  const onCreated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateItemsBulk.mockResolvedValue({ created: 2, skipped: [], item_ids: ['a', 'b'] });
  });

  const open = () =>
    renderWithRouter(
      <BulkAddItemsModal
        isOpen
        onClose={onClose}
        onCreated={onCreated}
        categories={[{ id: 'cat-1', name: 'Medical' } as never]}
      />
    );

  it('counts what would be added before anything is written', async () => {
    const user = userEvent.setup();
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze\nGloves');

    expect(screen.getByText('2 items to add')).toBeInTheDocument();
  });

  it('sends each line as a counted item', async () => {
    const user = userEvent.setup();
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 24 | Box');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));

    await waitFor(() => {
      expect(mockCreateItemsBulk).toHaveBeenCalledWith([
        { name: 'Gauze', tracking_type: 'pool', quantity: 24, unit_of_measure: 'Box' },
      ]);
    });
    // The created ids go back so the list can offer to print their labels.
    expect(onCreated).toHaveBeenCalledWith(['a', 'b']);
  });

  // The server refuses a counted line with nothing on hand, so the whole paste
  // failed with a message about "pool items" and no line named.
  it('names the counted line that has no quantity, and sends nothing', async () => {
    const user = userEvent.setup();
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gloves | 10\nGauze');
    await user.click(screen.getByRole('button', { name: /Add 2 items/ }));

    expect(screen.getByLabelText(/One item per line/)).toHaveAccessibleDescription(
      /Item 2, Gauze: add how many are on hand/
    );
    expect(mockCreateItemsBulk).not.toHaveBeenCalled();
  });

  it('refuses a quantity on a serialized line, which would make one record holding them all', async () => {
    const user = userEvent.setup();
    open();

    const list = screen.getByLabelText(/One item per line/);
    await user.type(list, 'Radio | 24');
    await user.selectOptions(screen.getByLabelText(/Tracked as|Tracking/), 'individual');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));
    expect(list).toHaveAccessibleDescription(/Item 1, Radio: a serialized item is one record per unit/);
    expect(mockCreateItemsBulk).not.toHaveBeenCalled();

    await user.clear(list);
    await user.type(list, 'Radio');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));
    await waitFor(() =>
      expect(mockCreateItemsBulk).toHaveBeenCalledWith([{ name: 'Radio', tracking_type: 'individual', quantity: 1 }])
    );
  });

  it('omits the category rather than sending an empty one', async () => {
    const user = userEvent.setup();
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 5');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));

    await waitFor(() => {
      const entries = mockCreateItemsBulk.mock.calls[0]?.[0] as Record<string, unknown>[];
      expect(entries[0]).not.toHaveProperty('category_id');
    });
  });

  it('sends the chosen category with every line', async () => {
    const user = userEvent.setup();
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 5');
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-1');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));

    await waitFor(() => {
      expect(mockCreateItemsBulk).toHaveBeenCalledWith([expect.objectContaining({ category_id: 'cat-1' })]);
    });
  });

  it('reports the names it left alone', async () => {
    const user = userEvent.setup();
    mockCreateItemsBulk.mockResolvedValue({ created: 1, skipped: ['Gauze'], item_ids: ['a'] });
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 5\nGloves | 5');
    await user.click(screen.getByRole('button', { name: /Add 2 items/ }));

    // Re-pasting a list that grew is the normal way this is used; the officer
    // needs to see which lines were already on file.
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.stringContaining('Gauze'), expect.anything());
    });
  });

  // Forms review F-3: the button used to grey out on an empty list; pressing
  // it now says what is missing, on the box, and sends nothing.
  it('will not submit an empty list, and says so on the box', async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole('button', { name: /Add item/ }));

    const list = screen.getByLabelText(/One item per line/);
    expect(list).toHaveAttribute('aria-invalid', 'true');
    expect(list).toHaveAccessibleDescription(/Paste or type at least one item name, one per line\./);
    expect(list).toHaveFocus();
    expect(mockCreateItemsBulk).not.toHaveBeenCalled();
  });

  it('keeps the modal open when the write fails', async () => {
    const user = userEvent.setup();
    mockCreateItemsBulk.mockRejectedValue(new Error('nope'));
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 5');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));

    // The typed list is the officer's work; closing would discard it.
    await waitFor(() => {
      expect(onClose).not.toHaveBeenCalled();
    });
    expect(screen.getByLabelText(/One item per line/)).toHaveValue('Gauze | 5');
  });

  it('refuses a quantity it cannot read instead of adding the item at zero', async () => {
    const user = userEvent.setup();
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 2.5');
    await user.click(screen.getByRole('button', { name: /Add 1 item/ }));

    expect(await screen.findByText(/Item 1: “2.5” is not a whole number/)).toBeInTheDocument();
    expect(mockCreateItemsBulk).not.toHaveBeenCalled();
  });

  it('names a refused line under the list, announced, and adds nothing', async () => {
    const user = userEvent.setup();
    mockCreateItemsBulk.mockRejectedValueOnce({
      response: {
        status: 422,
        data: { detail: [{ field: 'entries.1.unit_of_measure', message: 'Value is too long.' }] },
      },
    });
    open();

    await user.type(screen.getByLabelText(/One item per line/), 'Gauze | 5\nGloves | 2 | Box');
    await user.click(screen.getByRole('button', { name: /Add 2 items/ }));

    const list = screen.getByLabelText(/One item per line/);
    await waitFor(() => expect(list).toHaveAttribute('aria-invalid', 'true'));
    expect(list).toHaveAccessibleDescription(/Item 2, unit: Value is too long\./);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before Escape or Cancel discards a pasted list', async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/One item per line/), 'Gauze');
    fireEvent.keyDown(document, { key: 'Escape' });
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Cancel/ }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
