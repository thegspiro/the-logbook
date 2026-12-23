import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryScanModal } from './InventoryScanModal';

const { lookupByCode, distributeItems, transferItem, getNfcSettings, resolveNfcTag, nfcScanner } = vi.hoisted(() => ({
  lookupByCode: vi.fn(),
  distributeItems: vi.fn(),
  transferItem: vi.fn(),
  getNfcSettings: vi.fn(),
  resolveNfcTag: vi.fn(),
  // What the modal handed useNfcScanner, so a test can play a tap through it.
  nfcScanner: {
    onTag: null as ((tag: { serialNumber: string; payload: string | null }) => void) | null,
    supported: true,
    start: vi.fn(),
    stop: vi.fn(),
  },
}));
vi.mock('../services/api', () => ({
  inventoryService: { lookupByCode, distributeItems, transferItem, getNfcSettings, resolveNfcTag },
}));
vi.mock('../hooks/useNfcScanner', () => ({
  useNfcScanner: (options: { onTag?: (tag: { serialNumber: string; payload: string | null }) => void }) => {
    nfcScanner.onTag = options.onTag ?? null;
    return {
      supported: nfcScanner.supported,
      unavailableReason: null,
      scanning: false,
      error: null,
      start: nfcScanner.start,
      stop: nfcScanner.stop,
    };
  },
}));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: object) => unknown) => selector({ checkPermission: () => true }),
}));

/** First element of a query result, asserted present. Keeps the guard out of
 *  the test body (vitest/no-conditional-in-test) and avoids indexing into a
 *  possibly-undefined slot (noUncheckedIndexedAccess). */
function firstOf(elements: HTMLElement[]): HTMLElement {
  const [head] = elements;
  if (!head) throw new Error('expected at least one matching element');
  return head;
}

describe('InventoryScanModal custody conflicts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getNfcSettings.mockReset();
    getNfcSettings.mockResolvedValue({ enabled: false });
  });

  it('blocks silent reassignment and requires explicit transfer confirmation', async () => {
    lookupByCode.mockResolvedValue({
      total: 1,
      results: [
        {
          matched_field: 'barcode',
          matched_value: 'HELMET-1',
          item: { id: 'item-1', name: 'Helmet', status: 'assigned', tracking_type: 'individual' },
        },
      ],
    });
    distributeItems.mockResolvedValue({
      user_id: 'new-member',
      total_scanned: 1,
      successful: 0,
      failed: 1,
      results: [
        {
          code: 'HELMET-1',
          item_id: 'item-1',
          item_name: 'Helmet',
          action: 'none',
          success: false,
          error: 'Item is not available',
          conflict: {
            holder_id: 'old-member',
            holder_name: 'Alex Holder',
            holding_type: 'assignment',
            record_id: 'holding-1',
            held_since: '2026-08-01T12:00:00Z',
          },
        },
      ],
    });
    const user = userEvent.setup();
    render(
      <InventoryScanModal isOpen onClose={vi.fn()} mode="distribute" userId="new-member" memberName="New Member" />
    );
    const input = screen.getByPlaceholderText(/Search by name/);
    await user.type(input, 'HELMET-1');
    await waitFor(() => expect(lookupByCode).toHaveBeenCalled());
    await user.click(await screen.findByText('Helmet'));
    // #1885 made the operation explicit; the review step stays disabled until
    // one is chosen, so the conflict path is unreachable without it.
    await user.click(screen.getByRole('radio', { name: 'Ongoing assignment' }));
    await user.click(screen.getByRole('button', { name: /Review 1 Item/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText(/standard assignment was blocked/)).toBeInTheDocument();
    expect(screen.getByText(/Alex Holder/)).toBeInTheDocument();
    expect(transferItem).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Transfer item' }));
    expect(screen.getByRole('button', { name: 'Confirm transfer' })).toBeDisabled();
  });

  it('clears the holder attestation between two conflicting items', async () => {
    const conflictResult = (id: string, name: string, holder: string) => ({
      code: id,
      item_id: id,
      item_name: name,
      action: 'none',
      success: false,
      error: 'Item is not available',
      conflict: {
        holder_id: `${id}-holder`,
        holder_name: holder,
        holding_type: 'assignment',
        record_id: `holding-${id}`,
        held_since: '2026-08-01T12:00:00Z',
      },
    });
    lookupByCode.mockResolvedValue({
      total: 2,
      results: [
        {
          matched_field: 'barcode',
          matched_value: 'HELMET-1',
          item: { id: 'item-1', name: 'Helmet', status: 'assigned', tracking_type: 'individual' },
        },
        {
          matched_field: 'barcode',
          matched_value: 'HELMET-2',
          item: { id: 'item-2', name: 'Spare Helmet', status: 'assigned', tracking_type: 'individual' },
        },
      ],
    });
    distributeItems.mockResolvedValue({
      user_id: 'new-member',
      total_scanned: 2,
      successful: 0,
      failed: 2,
      results: [
        conflictResult('item-1', 'Helmet', 'Dana Reyes'),
        conflictResult('item-2', 'Spare Helmet', 'Chris Baker'),
      ],
    });
    transferItem.mockResolvedValue({ quarantined: false });

    const user = userEvent.setup();
    render(
      <InventoryScanModal isOpen onClose={vi.fn()} mode="distribute" userId="new-member" memberName="New Member" />
    );
    await user.type(screen.getByPlaceholderText(/Search by name/), 'HELMET');
    await waitFor(() => expect(lookupByCode).toHaveBeenCalled());
    await user.click(await screen.findByText('Helmet'));
    await user.click(screen.getByRole('radio', { name: 'Ongoing assignment' }));
    await user.click(screen.getByRole('button', { name: /Review/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    // Transfer the first conflicting item, attesting to ITS holder.
    await user.click(firstOf(await screen.findAllByRole('button', { name: 'Transfer item' })));
    // Scoped to the checkbox's own label: the holder name also appears in the
    // results list behind the dialog.
    await user.click(screen.getByRole('checkbox', { name: /Dana Reyes/ }));
    await user.type(screen.getByRole('textbox', { name: /Transfer reason/ }), 'Reassigned to new member');
    await user.click(screen.getByRole('button', { name: 'Confirm transfer' }));
    await waitFor(() => expect(transferItem).toHaveBeenCalledTimes(1));

    // Now the SECOND item, whose holder the quartermaster has not yet seen.
    // Carrying the tick and reason over would present an attestation about
    // Chris Baker already agreed to, one click from being filed.
    // The transferred row loses its conflict, so only the second item's button
    // remains.
    await user.click(firstOf(await screen.findAllByRole('button', { name: 'Transfer item' })));
    expect(screen.getByRole('checkbox', { name: /Chris Baker/ })).not.toBeChecked();
    expect(screen.getByRole('textbox', { name: /Transfer reason/ })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Confirm transfer' })).toBeDisabled();

    // INV2-27: a damaged item is returned and quarantined, not handed on, and
    // a green "transferred" would tell the quartermaster to give it out.
    transferItem.mockResolvedValue({ quarantined: true, new_record_id: null });
    await user.click(screen.getByRole('checkbox', { name: /Chris Baker/ }));
    await user.type(screen.getByRole('textbox', { name: /Transfer reason/ }), 'Cracked shell');
    await user.click(screen.getByRole('button', { name: 'Confirm transfer' }));
    expect(await screen.findByText(/sent to maintenance.*It was not given to New Member/)).toBeInTheDocument();
    expect(screen.getAllByText('transferred')).toHaveLength(1);
  });
});

describe('InventoryScanModal distributing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getNfcSettings.mockReset();
    getNfcSettings.mockResolvedValue({ enabled: false });
    lookupByCode.mockReset();
    lookupByCode.mockResolvedValue({
      total: 1,
      results: [
        {
          matched_field: 'name',
          matched_value: 'Nitrile Gloves',
          item: { id: 'gloves-1', name: 'Nitrile Gloves', status: 'available', tracking_type: 'pool' },
        },
      ],
    });
    distributeItems.mockReset();
    distributeItems.mockResolvedValue({ user_id: 'm-1', total_scanned: 1, successful: 1, failed: 0, results: [] });
  });

  const addGloves = async (user: ReturnType<typeof userEvent.setup>) => {
    render(<InventoryScanModal isOpen onClose={vi.fn()} mode="distribute" userId="m-1" memberName="Jordan Avery" />);
    await user.type(screen.getByRole('textbox', { name: /Item to add/ }), 'Nitrile');
    await waitFor(() => expect(lookupByCode).toHaveBeenCalled());
    await user.click(await screen.findByText('Nitrile Gloves'));
  };

  it('names the search box and each pool quantity', async () => {
    const user = userEvent.setup();
    await addGloves(user);

    expect(screen.getByRole('spinbutton', { name: 'Quantity of Nitrile Gloves' })).toHaveValue(1);
  });

  // The review button used to wait silently on the duration choice, which a
  // new quartermaster read as the dialog being broken.
  it('says what is still needed while the review step is blocked', async () => {
    const user = userEvent.setup();
    await addGloves(user);

    expect(screen.getByRole('button', { name: /Review 1 Item/ })).toBeDisabled();
    expect(
      screen.getByText('Choose Ongoing assignment, Temporary assignment or Temporary loan above to continue.')
    ).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Temporary loan' }));
    expect(screen.queryByText(/Choose Ongoing assignment/)).not.toBeInTheDocument();
    expect(screen.getByText('Set the expected return date to continue.')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Ongoing assignment' }));
    expect(screen.queryByText(/to continue\./)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review 1 Item/ })).toBeEnabled();
  });

  it('describes each duration option without folding the hint into its name', async () => {
    const user = userEvent.setup();
    await addGloves(user);

    expect(screen.getByRole('radio', { name: 'Ongoing assignment' })).toHaveAccessibleDescription(
      /Theirs until they return it or leave/
    );
    expect(screen.getByRole('radio', { name: 'Temporary loan' })).toHaveAccessibleDescription(
      /due back on a date you choose/
    );
  });

  // The return time was typed in the department's clock but read in the
  // browser's, and its minimum was UTC: in Central time the earliest return
  // a quartermaster could pick was five hours away.
  it("sends a temporary loan's return time from the department's timezone", async () => {
    const user = userEvent.setup();
    await addGloves(user);

    await user.click(screen.getByRole('radio', { name: 'Temporary loan' }));
    const returnAt = screen.getByLabelText('Expected return');
    expect(returnAt.getAttribute('min')).not.toBe(new Date().toISOString().slice(0, 16));
    await user.type(returnAt, '2026-10-01T10:00');
    await user.click(screen.getByRole('button', { name: /Review 1 Item/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(distributeItems).toHaveBeenCalledTimes(1));
    expect(distributeItems.mock.calls[0]?.[0]).toMatchObject({
      items: [{ item_id: 'gloves-1', operation: 'temporary_loan', expected_return_at: '2026-10-01T15:00:00.000Z' }],
    });
  });

  // A temporary assignment used to be unreachable: distribute assigned every
  // individually tracked item permanently.
  it('sends a temporary assignment with its return date', async () => {
    const user = userEvent.setup();
    await addGloves(user);

    await user.click(screen.getByRole('radio', { name: 'Temporary assignment' }));
    expect(screen.getByText('Set the expected return date to continue.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review 1 Item/ })).toBeDisabled();
    await user.type(screen.getByLabelText('Expected return'), '2026-10-01T10:00');
    await user.click(screen.getByRole('button', { name: /Review 1 Item/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(distributeItems).toHaveBeenCalledTimes(1));
    expect(distributeItems.mock.calls[0]?.[0]).toMatchObject({
      items: [
        { item_id: 'gloves-1', operation: 'temporary_assignment', expected_return_at: '2026-10-01T15:00:00.000Z' },
      ],
    });
  });
});

describe('InventoryScanModal NFC tags', () => {
  const helmet = {
    matched_field: 'nfc_tag',
    matched_value: 'NFC tag …1180',
    item: { id: 'item-1', name: 'Helmet', status: 'available', tracking_type: 'individual' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    getNfcSettings.mockReset();
    getNfcSettings.mockResolvedValue({ enabled: true });
    resolveNfcTag.mockReset();
    resolveNfcTag.mockResolvedValue(helmet);
    nfcScanner.supported = true;
    nfcScanner.onTag = null;
  });

  const renderModal = () =>
    render(<InventoryScanModal isOpen onClose={vi.fn()} mode="distribute" userId="m-1" memberName="Member One" />);

  it('offers Tap NFC only once the organization has it switched on', async () => {
    getNfcSettings.mockResolvedValue({ enabled: false });
    renderModal();
    await waitFor(() => expect(getNfcSettings).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Tap NFC/ })).not.toBeInTheDocument();
  });

  it('hides Tap NFC on a browser without Web NFC even when switched on', async () => {
    nfcScanner.supported = false;
    renderModal();
    await waitFor(() => expect(getNfcSettings).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Tap NFC/ })).not.toBeInTheDocument();
  });

  it('starts the reader from the click', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(await screen.findByRole('button', { name: /Tap NFC/ }));
    expect(nfcScanner.start).toHaveBeenCalled();
  });

  it('adds the tapped item, resolving the written code before the serial', async () => {
    renderModal();
    await screen.findByRole('button', { name: /Tap NFC/ });
    nfcScanner.onTag?.({
      serialNumber: '04:a2:24:5b:7c:11:80',
      payload: `${window.location.origin}/inventory/tag/INVTABC123`,
    });
    expect(await screen.findByText('Helmet')).toBeInTheDocument();
    // Separators stripped; case is left to the server, which normalizes it.
    expect(resolveNfcTag).toHaveBeenCalledWith({ code: 'INVTABC123', serial_number: '04a2245b7c1180' });
    // Exact match only — never the partial barcode search.
    expect(lookupByCode).not.toHaveBeenCalled();
  });

  it("sends only the serial for a tag carrying someone else's link", async () => {
    renderModal();
    await screen.findByRole('button', { name: /Tap NFC/ });
    nfcScanner.onTag?.({ serialNumber: '04a2245b', payload: 'https://evil.example.com/inventory/tag/INVTABC123' });
    await waitFor(() => expect(resolveNfcTag).toHaveBeenCalledWith({ code: undefined, serial_number: '04a2245b' }));
  });

  it('shows why a tag found nothing', async () => {
    resolveNfcTag.mockRejectedValue(
      Object.assign(new Error('Request failed'), {
        isAxiosError: true,
        response: { status: 404, data: { detail: 'This tag is not linked to any item.' } },
      })
    );
    renderModal();
    await screen.findByRole('button', { name: /Tap NFC/ });
    nfcScanner.onTag?.({ serialNumber: '04a2245b', payload: null });
    expect(await screen.findByText('This tag is not linked to any item.')).toBeInTheDocument();
  });

  it('disarms the reader when the dialog closes', async () => {
    const { rerender } = renderModal();
    await screen.findByRole('button', { name: /Tap NFC/ });
    nfcScanner.stop.mockClear();
    rerender(
      <InventoryScanModal isOpen={false} onClose={vi.fn()} mode="distribute" userId="m-1" memberName="Member One" />
    );
    expect(nfcScanner.stop).toHaveBeenCalled();
  });
});

/**
 * INV-8: storage areas are assigned SA-… barcodes "so they can be scanned",
 * but the lookup searched items only and a shelf label read as "No item found".
 */
describe('InventoryScanModal scanning a shelf label', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getNfcSettings.mockReset();
    getNfcSettings.mockResolvedValue({ enabled: false });
    lookupByCode.mockReset();
    lookupByCode.mockResolvedValue({
      total: 0,
      results: [],
      storage_areas: [{ id: 'sa-7', name: 'Glove shelf', barcode: 'SA-0007', storage_type: 'shelf' }],
    });
  });

  it('names the storage area and links to it instead of adding an item', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <InventoryScanModal isOpen onClose={vi.fn()} mode="distribute" userId="m-1" memberName="Jordan Avery" />
      </MemoryRouter>
    );

    await user.type(screen.getByRole('textbox', { name: /Item to add/ }), 'SA-0007');
    await waitFor(() => expect(lookupByCode).toHaveBeenCalled());

    expect(await screen.findByText(/is the label for the storage area/)).toBeInTheDocument();
    expect(screen.getByText('Glove shelf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open storage area' })).toHaveAttribute(
      'href',
      '/inventory/storage-areas?area=sa-7'
    );
    expect(screen.queryByRole('button', { name: /Review 1 Item/ })).not.toBeInTheDocument();
  });

  it('clears the notice once a code finds items again', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <InventoryScanModal isOpen onClose={vi.fn()} mode="distribute" userId="m-1" memberName="Jordan Avery" />
      </MemoryRouter>
    );
    const box = screen.getByRole('textbox', { name: /Item to add/ });
    await user.type(box, 'SA-0007');
    expect(await screen.findByText(/is the label for the storage area/)).toBeInTheDocument();

    lookupByCode.mockResolvedValue({
      total: 1,
      results: [
        {
          matched_field: 'name',
          matched_value: 'Nitrile Gloves',
          item: { id: 'gloves-1', name: 'Nitrile Gloves', status: 'available', tracking_type: 'pool' },
        },
      ],
      storage_areas: [],
    });
    await user.clear(box);
    await user.type(box, 'Nitrile');

    expect(await screen.findByText('Nitrile Gloves')).toBeInTheDocument();
    expect(screen.queryByText(/is the label for the storage area/)).not.toBeInTheDocument();
  });
});

describe('InventoryScanModal scans and failures', () => {
  const hit = (id: string, name: string, barcode: string, extra: object = {}) => ({
    matched_field: 'barcode',
    matched_value: barcode,
    item: { id, name, barcode, status: 'in_maintenance', tracking_type: 'individual', ...extra },
  });
  const modal = (props: object = {}) => (
    <InventoryScanModal
      isOpen
      onClose={vi.fn()}
      mode="distribute"
      userId="new-member"
      memberName="New Member"
      {...props}
    />
  );
  const tapTag = async (serialNumber: string) => {
    await act(async () => {
      nfcScanner.onTag?.({ serialNumber, payload: null });
      await Promise.resolve();
    });
  };

  beforeEach(() => {
    for (const m of [lookupByCode, distributeItems, transferItem, getNfcSettings, resolveNfcTag]) m.mockReset();
    getNfcSettings.mockResolvedValue({ enabled: true });
  });

  it('adds the item whose own barcode was scanned, not one that contains it', async () => {
    lookupByCode.mockResolvedValue({
      total: 2,
      results: [hit('i-1234', 'Ladder', '1234'), hit('i-123', 'Radio', '123')],
    });
    const user = userEvent.setup();
    render(modal());
    await user.type(screen.getByPlaceholderText(/Search by name/), '123{Enter}');

    expect(await screen.findByRole('button', { name: 'Remove item Radio' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove item Ladder' })).not.toBeInTheDocument();
  });

  it('offers the matches rather than picking one when typed text fits several', async () => {
    lookupByCode.mockResolvedValue({
      total: 2,
      results: [hit('i-1', 'Ladder', '1234', { size: 'one_size' }), hit('i-2', 'Radio', '1235')],
    });
    const user = userEvent.setup();
    render(modal());
    await user.type(screen.getByPlaceholderText(/Search by name/), '123{Enter}');

    expect((await screen.findAllByText('In maintenance'))[0]).toBeInTheDocument();
    expect(screen.queryByText('one_size')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove item/ })).not.toBeInTheDocument();
  });

  it('lists an item once when two quick taps read it twice', async () => {
    resolveNfcTag.mockResolvedValue({ ...hit('i-1', 'Radio', 'R-1'), matched_field: 'nfc_tag' });
    render(modal());
    await act(async () => {
      nfcScanner.onTag?.({ serialNumber: '04:a2:24', payload: null });
      nfcScanner.onTag?.({ serialNumber: '04:a2:24', payload: null });
      await Promise.resolve();
    });

    expect(await screen.findByText('Scanned Items (1)')).toBeInTheDocument();
  });

  it('does not add an item to the next list when its lookup outlives the dialog', async () => {
    let answer: (value: unknown) => void = () => undefined;
    resolveNfcTag.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const { rerender } = render(modal());
    await tapTag('04:a2:24');
    rerender(modal({ isOpen: false }));
    rerender(modal({ userId: 'other', memberName: 'Other Member' }));
    await act(async () => {
      answer({ ...hit('i-1', 'Radio', 'R-1'), matched_field: 'nfc_tag' });
      await Promise.resolve();
    });

    expect(screen.getByText('Scanned Items (0)')).toBeInTheDocument();
  });

  const submitRadio = async (user: ReturnType<typeof userEvent.setup>) => {
    lookupByCode.mockResolvedValue({ total: 1, results: [hit('i-1', 'Radio', 'R-1')] });
    render(modal());
    await user.type(screen.getByPlaceholderText(/Search by name/), 'R-1{Enter}');
    await screen.findByRole('button', { name: 'Remove item Radio' });
    await user.click(screen.getByRole('radio', { name: 'Ongoing assignment' }));
    await user.click(screen.getByRole('button', { name: /Review 1 Item/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
  };

  it('gives the reason a batch was refused', async () => {
    distributeItems.mockRejectedValue(new Error('That member has left the department'));
    const user = userEvent.setup();
    await submitRadio(user);

    expect(await screen.findByText('That member has left the department')).toBeInTheDocument();
  });

  it('says in the transfer dialog why a transfer failed', async () => {
    distributeItems.mockResolvedValue({
      results: [
        {
          code: 'R-1',
          item_id: 'i-1',
          item_name: 'Radio',
          action: 'none',
          success: false,
          error: 'Item is not available',
          conflict: {
            holder_id: 'old',
            holder_name: 'Alex Holder',
            holding_type: 'checkout',
            record_id: 'c-1',
            held_since: '2026-08-01T12:00:00Z',
          },
        },
      ],
    });
    transferItem.mockRejectedValue(new Error('Custody changed since the scan'));
    const user = userEvent.setup();
    await submitRadio(user);
    expect(await screen.findByText(/^On loan since/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Transfer item' }));
    await user.click(screen.getByRole('checkbox', { name: /Alex Holder/ }));
    await user.type(screen.getByRole('textbox', { name: /Transfer reason/ }), 'Swap');
    await user.click(screen.getByRole('button', { name: 'Confirm transfer' }));

    expect(await screen.findByText('Custody changed since the scan')).toBeInTheDocument();
  });
});
