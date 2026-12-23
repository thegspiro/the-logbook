/**
 * The behaviours this modal exists for, which the type-ahead it replaced got
 * wrong: browsing with nothing typed, one row per product rather than one per
 * stocked size, a size step defaulted from the member's own sizes, and an
 * out-of-stock size that still submits.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { RequestableProduct } from '../types';

const mockGetRequestableCatalog = vi.fn();
const mockCreateEquipmentRequest = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getRequestableCatalog: (...a: unknown[]) => mockGetRequestableCatalog(...a) as unknown,
    createEquipmentRequest: (...a: unknown[]) => mockCreateEquipmentRequest(...a) as unknown,
  },
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]): void => {
      mockToastSuccess(...a);
    },
    error: (...a: unknown[]): void => {
      mockToastError(...a);
    },
  },
}));

import { RequestEquipmentModal } from './RequestEquipmentModal';

const shirt: RequestableProduct = {
  key: 'vg:1',
  name: 'Long Sleeve',
  category_id: 'cat-1',
  category_name: 'Uniform Shirts',
  tracking_type: 'pool',
  has_sizes: true,
  size_field: 'shirt',
  member_size: null,
  suggested_size: null,
  total_available: 5,
  variants: [
    { item_id: 'item-s', size: 's', size_label: 'S', available: 2 },
    { item_id: 'item-l', size: 'l', size_label: 'L', available: 3 },
    { item_id: 'item-xxl', size: 'xxl', size_label: 'XXL', available: 0 },
  ],
};

const radio: RequestableProduct = {
  key: 'nm:cat-2:portable radio',
  name: 'Portable Radio',
  category_id: 'cat-2',
  category_name: 'Radios',
  tracking_type: 'individual',
  has_sizes: false,
  total_available: 2,
  variants: [{ item_id: 'radio-1', size: null, size_label: null, available: 2 }],
};

const renderModal = (onSubmitted = vi.fn()) =>
  renderWithRouter(<RequestEquipmentModal isOpen onClose={vi.fn()} onSubmitted={onSubmitted} />);

describe('RequestEquipmentModal', () => {
  beforeEach(() => {
    mockGetRequestableCatalog.mockReset();
    mockGetRequestableCatalog.mockResolvedValue({
      products: [shirt, radio],
      categories: [{ id: 'cat-1', name: 'Uniform Shirts' }],
    });
    mockCreateEquipmentRequest.mockReset();
    mockCreateEquipmentRequest.mockResolvedValue({ id: 'r1' });
    mockToastSuccess.mockReset();
    mockToastError.mockReset();
  });

  it('browses the catalog with nothing typed', async () => {
    renderModal();

    // The whole reason this call is unconditional: a member who does not know
    // what the department calls a thing has nothing to type.
    await waitFor(() => expect(mockGetRequestableCatalog).toHaveBeenCalledTimes(1));
    expect(mockGetRequestableCatalog).toHaveBeenCalledWith({ search: undefined, category_id: undefined });
    expect(await screen.findByRole('button', { name: /Long Sleeve/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Portable Radio/ })).toBeInTheDocument();
  });

  it('says the catalog is empty, not that nothing matched, when nothing was typed', async () => {
    mockGetRequestableCatalog.mockResolvedValue({ products: [], categories: [] });
    renderModal();

    expect(await screen.findByText('Your department has not listed any equipment yet')).toBeInTheDocument();
    expect(screen.queryByText('Nothing matches that')).not.toBeInTheDocument();
  });

  it('still says nothing matched when a search finds nothing', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByRole('button', { name: /Long Sleeve/ });
    mockGetRequestableCatalog.mockResolvedValue({ products: [], categories: [] });

    await user.type(screen.getByLabelText('What do you need?'), 'ladder');

    expect(await screen.findByText('Nothing matches that')).toBeInTheDocument();
    expect(screen.queryByText('Your department has not listed any equipment yet')).not.toBeInTheDocument();
  });

  it('does not call a failed load an empty catalog', async () => {
    mockGetRequestableCatalog.mockRejectedValue(new Error('offline'));
    renderModal();

    expect(await screen.findByText('The equipment list did not load')).toBeInTheDocument();
    expect(screen.queryByText('Your department has not listed any equipment yet')).not.toBeInTheDocument();
  });

  it('lists a product once, not once per stocked size', async () => {
    renderModal();

    const rows = await screen.findAllByRole('button', { name: /Long Sleeve/ });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('3 sizes');
  });

  // W41-7: a product stocked in one size read "1 sizes".
  it('counts a single stocked size in the singular', async () => {
    const coat: RequestableProduct = {
      ...shirt,
      key: 'vg:2',
      name: 'Structural Coat',
      category_name: 'Turnout Gear',
      variants: [{ item_id: 'coat-m', size: 'm', size_label: 'M', available: 0 }],
    };
    mockGetRequestableCatalog.mockResolvedValue({ products: [coat], categories: [] });
    renderModal();

    const row = await screen.findByRole('button', { name: /Structural Coat/ });
    expect(row).toHaveTextContent(/· 1 size$/);
  });

  it('sends the search term to the server rather than filtering locally', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.type(screen.getByLabelText('What do you need?'), 'shirt');

    // Server-side because the match has to reach the category name, which the
    // client never sees for products it was not sent.
    await waitFor(() =>
      expect(mockGetRequestableCatalog).toHaveBeenLastCalledWith({ search: 'shirt', category_id: undefined })
    );
  });

  it('preselects the size the member has on file', async () => {
    mockGetRequestableCatalog.mockResolvedValue({
      products: [{ ...shirt, member_size: 'Large', suggested_size: 'l' }],
      categories: [],
    });
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Long Sleeve/ }));

    expect(screen.getByRole('button', { name: 'L, 3 on hand' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Your size on file:/)).toBeInTheDocument();
  });

  it('offers the member their own size even when nothing is stocked in it', async () => {
    mockGetRequestableCatalog.mockResolvedValue({
      products: [{ ...shirt, member_size: '4XL', suggested_size: null }],
      categories: [],
    });
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Long Sleeve/ }));

    // "Not stocked", not "none on hand": the department has never carried
    // this size, which is a different fact from having run out of it.
    const own = screen.getByRole('button', { name: '4XL, not stocked' });
    expect(own).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText("The department doesn't stock this item in 4XL.")).toBeInTheDocument();
    expect(screen.getByText(/quartermaster will review it and decide whether to order it/)).toBeInTheDocument();
    expect(screen.getByText(/isn't one of the sizes the department carries/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    // No item_id: nothing in the catalog is that size, which is exactly the
    // gap the quartermaster needs the request to report.
    await waitFor(() => expect(mockCreateEquipmentRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentRequest.mock.calls[0]?.[0]).toEqual({
      item_name: 'Long Sleeve',
      item_id: undefined,
      category_id: 'cat-1',
      quantity: 1,
      requested_duration: 'temporary',
      requested_size: '4XL',
      reason: undefined,
    });
  });

  it('submits an out-of-stock size against its catalog item', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Long Sleeve/ }));
    await user.click(screen.getByRole('button', { name: 'XXL, none on hand' }));
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    await waitFor(() => expect(mockCreateEquipmentRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentRequest.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ item_id: 'item-xxl', requested_size: 'xxl' })
    );
  });

  it("says a stocked size at zero can still be asked for, at the quartermaster's discretion", async () => {
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Long Sleeve/ }));
    await user.click(screen.getByRole('button', { name: 'XXL, none on hand' }));

    expect(screen.getByText('None in XXL on hand right now.')).toBeInTheDocument();
    expect(
      screen.getByText(/quartermaster will decide whether to reorder, offer a substitute, or decline/)
    ).toBeInTheDocument();
  });

  it('says how many are on hand when the quantity asked for is more', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Long Sleeve/ }));
    await user.click(screen.getByRole('button', { name: 'L, 3 on hand' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    const quantity = screen.getByLabelText('Quantity');
    await user.clear(quantity);
    await user.type(quantity, '5');

    expect(screen.getByText('Only 3 on hand in L.')).toBeInTheDocument();
    expect(
      screen.getByText(/You can still ask for 5\. The quartermaster will decide how many to issue/)
    ).toBeInTheDocument();
  });

  it('refuses to submit a sized product with no size chosen', async () => {
    const user = userEvent.setup();
    renderModal();

    // This product has several sizes and nothing on file to default from, so
    // opening it leaves the size unset. Guessing one for the member is how a
    // request for the wrong size gets filed under their name.
    await user.click(await screen.findByRole('button', { name: /Long Sleeve/ }));
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    const sizes = screen.getByRole('group', { name: 'Size' });
    expect(sizes).toHaveAccessibleDescription('Choose a size.');
    expect(sizes).toHaveFocus();
    expect(mockCreateEquipmentRequest).not.toHaveBeenCalled();
  });

  // Forms review F-3: Submit Request stayed greyed out until something was
  // picked or typed, with nothing saying what it was waiting for.
  it('says what is missing on an empty submit, on the describe-it box', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    const describe = screen.getByRole('textbox', { name: /Describe what you need/ });
    expect(describe).toHaveAttribute('aria-invalid', 'true');
    expect(describe).toHaveAccessibleDescription(/Choose an item from the list, or describe what you need here\./);
    expect(describe).toHaveFocus();
    expect(mockCreateEquipmentRequest).not.toHaveBeenCalled();
  });

  it('puts a refused field from the server on that field', async () => {
    mockCreateEquipmentRequest.mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'item_name', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderModal();
    await user.type(await screen.findByRole('textbox', { name: /Describe what you need/ }), 'Wildland gloves');

    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    const describe = await screen.findByRole('textbox', {
      name: /Describe what you need/,
      description: /Value is too long\./,
    });
    expect(describe).toHaveFocus();
  });

  it('omits the quantity box for a serialized product', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Portable Radio/ }));

    expect(screen.queryByLabelText('Quantity')).not.toBeInTheDocument();
    expect(screen.queryByText('Size')).not.toBeInTheDocument();
  });

  it('submits a free-text request for something not in the catalog', async () => {
    const user = userEvent.setup();
    const onSubmitted = vi.fn();
    renderModal(onSubmitted);
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.type(screen.getByLabelText(/Describe what you need/), 'Wildland gloves, size L');
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    await waitFor(() => expect(mockCreateEquipmentRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentRequest.mock.calls[0]?.[0]).toEqual({
      item_name: 'Wildland gloves, size L',
      item_id: undefined,
      category_id: undefined,
      quantity: 1,
      requested_duration: 'temporary',
      requested_size: undefined,
      reason: undefined,
    });
    expect(onSubmitted).toHaveBeenCalled();
    // Says where the request went, not just that it was saved.
    expect(mockToastSuccess).toHaveBeenCalledWith('Request sent to the quartermaster for review');
  });

  it('asks how many of a described item are needed, and sends that number', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.type(screen.getByLabelText(/Describe what you need/), 'Traffic vests');
    const quantity = screen.getByLabelText('Quantity');
    await user.clear(quantity);
    await user.type(quantity, '6');
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    await waitFor(() => expect(mockCreateEquipmentRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentRequest.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ item_name: 'Traffic vests', quantity: 6 })
    );
  });

  it('lets a free-text request state an ongoing need', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.type(screen.getByLabelText(/Describe what you need/), 'Wildland gloves');
    // The duration control used to render only alongside a chosen product, so
    // gear the department does not carry — the case most likely to be an
    // ongoing need — could only ever be filed as temporary.
    await user.selectOptions(screen.getByLabelText('How long do you need it?'), 'ongoing');
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    await waitFor(() => expect(mockCreateEquipmentRequest).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentRequest.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ item_name: 'Wildland gloves', requested_duration: 'ongoing' })
    );
  });

  it('ignores a superseded catalog response', async () => {
    // The unfiltered browse load fires on open and is not debounced. If it is
    // slow, the newer filtered response can land first and then be overwritten
    // by the older one, leaving a list that contradicts the search box.
    let releaseFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    mockGetRequestableCatalog.mockReset();
    mockGetRequestableCatalog
      .mockImplementationOnce(async () => {
        await first;
        return { products: [shirt, radio], categories: [] };
      })
      .mockResolvedValue({ products: [radio], categories: [] });

    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByLabelText('What do you need?'), 'radio');
    await waitFor(() => expect(mockGetRequestableCatalog).toHaveBeenCalledTimes(2));
    await screen.findByRole('button', { name: /Portable Radio/ });

    // Release the stale browse response and let it settle before asserting.
    // Checking immediately proves nothing: the stale write has not landed yet,
    // so the assertion passes whether or not the guard exists.
    releaseFirst(null);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(screen.queryByRole('button', { name: /Long Sleeve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Portable Radio/ })).toBeInTheDocument();
  });

  it('sends the duration intent the member chose', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: /Portable Radio/ }));
    await user.selectOptions(screen.getByLabelText('How long do you need it?'), 'ongoing');
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    await waitFor(() =>
      expect(mockCreateEquipmentRequest).toHaveBeenCalledWith(
        expect.objectContaining({ requested_duration: 'ongoing', item_id: 'radio-1' })
      )
    );
  });

  it('puts a refused description on its field, announced', async () => {
    mockCreateEquipmentRequest.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'item_name', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(<RequestEquipmentModal isOpen onClose={onClose} onSubmitted={vi.fn()} />);
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.type(screen.getByLabelText(/Describe what you need/), 'Wildland gloves');
    await user.click(screen.getByRole('button', { name: /Submit Request/ }));

    const description = screen.getByLabelText(/Describe what you need/);
    await waitFor(() => expect(description).toHaveAttribute('aria-invalid', 'true'));
    expect(description).toHaveAccessibleDescription(/Value is too long\./);
    expect(description).toHaveAttribute('maxLength', '255');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before Escape or Cancel discards a request in progress', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(<RequestEquipmentModal isOpen onClose={onClose} onSubmitted={vi.fn()} />);
    await screen.findByRole('button', { name: /Long Sleeve/ });

    await user.type(screen.getByLabelText(/Describe what you need/), 'Wildland gloves');
    fireEvent.keyDown(document, { key: 'Escape' });
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes at once when nothing has been chosen or typed', async () => {
    const onClose = vi.fn();
    renderWithRouter(<RequestEquipmentModal isOpen onClose={onClose} onSubmitted={vi.fn()} />);
    await screen.findByRole('button', { name: /Long Sleeve/ });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
