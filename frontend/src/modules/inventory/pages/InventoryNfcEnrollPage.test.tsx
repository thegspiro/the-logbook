import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import { InventoryNfcEnrollPage } from './InventoryNfcEnrollPage';

type Tag = { serialNumber: string; payload: string | null };

const { service, scanner, writer } = vi.hoisted(() => ({
  service: { getNfcSettings: vi.fn(), getUntaggedItems: vi.fn(), linkItemNfcTag: vi.fn() },
  scanner: { onTag: null as ((tag: Tag) => void) | null, start: vi.fn(), stop: vi.fn() },
  writer: { supported: true, writeUrl: vi.fn(), cancel: vi.fn() },
}));

vi.mock('../../../services/api', () => ({ inventoryService: service }));
vi.mock('../../../components/ux', () => ({ Breadcrumbs: () => null }));
vi.mock('../../../hooks/useNfcScanner', () => ({
  useNfcScanner: (options: { onTag?: (tag: Tag) => void }) => {
    scanner.onTag = options.onTag ?? null;
    return {
      supported: true,
      unavailableReason: null,
      scanning: true,
      error: null,
      start: scanner.start,
      stop: scanner.stop,
    };
  },
}));
vi.mock('../../../hooks/useNfcWriter', () => ({
  useNfcWriter: () => ({
    supported: writer.supported,
    unavailableReason: null,
    status: 'idle',
    error: null,
    writeUrl: writer.writeUrl,
    writeText: vi.fn(),
    cancel: writer.cancel,
    reset: vi.fn(),
  }),
}));

const ITEMS = [
  {
    id: 'item-1',
    name: 'Helmet',
    serial_number: 'H-1',
    asset_tag: null,
    category_name: 'PPE',
    storage_area_name: null,
  },
  {
    id: 'item-2',
    name: 'Radio',
    serial_number: null,
    asset_tag: 'A-2',
    category_name: null,
    storage_area_name: 'Shelf A',
  },
];

async function tap(serial: string) {
  await act(async () => {
    scanner.onTag?.({ serialNumber: serial, payload: null });
    await Promise.resolve();
  });
}

describe('InventoryNfcEnrollPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writer.supported = true;
    service.getNfcSettings.mockReset();
    service.getNfcSettings.mockResolvedValue({ enabled: true });
    service.getUntaggedItems.mockReset();
    service.getUntaggedItems.mockResolvedValue({ items: ITEMS, total: 2 });
    service.linkItemNfcTag.mockReset();
    service.linkItemNfcTag.mockResolvedValue({});
    writer.writeUrl.mockReset();
    writer.writeUrl.mockResolvedValue(true);
    scanner.onTag = null;
  });

  // The switch needs the department-settings grant, so a quartermaster told
  // to "turn it on" followed the link to Access Denied.
  it('says who can turn NFC on when it is off', async () => {
    service.getNfcSettings.mockResolvedValue({ enabled: false });
    renderWithRouter(<InventoryNfcEnrollPage />);

    const notice = await screen.findByText(/NFC tag tracking is turned off/);
    expect(notice).toHaveTextContent(/An administrator can turn it on under NFC Tags/);
    expect(screen.getByRole('link', { name: 'NFC Tags' })).toHaveAttribute('href', '/inventory/admin/nfc');
  });

  it('writes a link to the current item, then moves to the next', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: 'Write a tag for Helmet' }));
    await waitFor(() => expect(service.linkItemNfcTag).toHaveBeenCalledTimes(1));
    const [itemId, payload] = service.linkItemNfcTag.mock.calls[0] as [
      string,
      { tag_uid: string; credential_type: string },
    ];
    expect(itemId).toBe('item-1');
    expect(payload.credential_type).toBe('written');
    // The code written is the code linked.
    expect(writer.writeUrl).toHaveBeenCalledWith(expect.stringContaining(`/inventory/tag/${payload.tag_uid}`));
    expect(await screen.findByRole('button', { name: 'Write a tag for Radio' })).toBeInTheDocument();
    expect(screen.getByText(/1 tagged this session/)).toBeInTheDocument();
  });

  it('does not link when the write did not land', async () => {
    const user = userEvent.setup();
    writer.writeUrl.mockResolvedValue(false);
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: 'Write a tag for Helmet' }));
    await waitFor(() => expect(writer.writeUrl).toHaveBeenCalled());
    expect(service.linkItemNfcTag).not.toHaveBeenCalled();
  });

  it('reads serials in turn, ignoring the same tag read twice', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: /Read serials/ }));
    await tap('04:A2:24:5B');
    await waitFor(() => expect(service.linkItemNfcTag).toHaveBeenCalledTimes(1));
    await tap('04:A2:24:5B');
    await tap('04:99:88:77');
    await waitFor(() => expect(service.linkItemNfcTag).toHaveBeenCalledTimes(2));
    expect(service.linkItemNfcTag).toHaveBeenNthCalledWith(1, 'item-1', {
      tag_uid: '04A2245B',
      credential_type: 'serial',
    });
    expect(service.linkItemNfcTag).toHaveBeenNthCalledWith(2, 'item-2', {
      tag_uid: '04998877',
      credential_type: 'serial',
    });
    expect(await screen.findByText('End of the list.')).toBeInTheDocument();
  });

  // App review B3 pass 7, INV2-25: the serial was recorded as seen before the
  // link ran, so the same tag tapped again after a failed or dropped link was
  // discarded as a repeat read, silently and for good.
  it('takes the same tag again after its link failed', async () => {
    const user = userEvent.setup();
    service.linkItemNfcTag.mockRejectedValueOnce(new Error('Network Error'));
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: /Read serials/ }));

    await tap('04:A2:24:5B');
    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    await tap('04:A2:24:5B');

    await waitFor(() => expect(service.linkItemNfcTag).toHaveBeenCalledTimes(2));
    expect(service.linkItemNfcTag).toHaveBeenNthCalledWith(2, 'item-1', {
      tag_uid: '04A2245B',
      credential_type: 'serial',
    });
  });

  it('takes a tag read while the previous link was saving when it is tapped again', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    service.linkItemNfcTag.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: /Read serials/ }));

    await tap('04:A2:24:5B');
    await tap('04:99:88:77');
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await tap('04:99:88:77');

    await waitFor(() => expect(service.linkItemNfcTag).toHaveBeenCalledTimes(2));
    expect(service.linkItemNfcTag).toHaveBeenNthCalledWith(2, 'item-2', {
      tag_uid: '04998877',
      credential_type: 'serial',
    });
  });

  it('stays on the item when the link is refused, and says why', async () => {
    const user = userEvent.setup();
    service.linkItemNfcTag.mockRejectedValue(new Error('This tag is already linked to "Radio".'));
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.type(await screen.findByLabelText('Tag serial number'), '04A2245B');
    await user.click(screen.getByRole('button', { name: 'Link serial' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already linked/);
    expect(screen.getByText('Helmet')).toBeInTheDocument();
  });

  it('ends the refusal as a sentence when a written tag could not be linked', async () => {
    const user = userEvent.setup();
    // Server refusals carry no full stop, and the message goes on after them.
    service.linkItemNfcTag.mockRejectedValue(new Error('Tag already linked'));
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: 'Write a tag for Helmet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be saved: Tag already linked. Writing again overwrites it.'
    );
  });

  it('can skip an item', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryNfcEnrollPage />);
    await user.click(await screen.findByRole('button', { name: /Skip this item/ }));
    expect(await screen.findByText('Radio')).toBeInTheDocument();
    expect(service.linkItemNfcTag).not.toHaveBeenCalled();
  });

  it('searches the untagged list', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryNfcEnrollPage />);
    await screen.findByText('Helmet');
    await user.type(screen.getByLabelText('Which items'), 'rad');
    await user.click(screen.getByRole('button', { name: /Find items/ }));
    await waitFor(() => expect(service.getUntaggedItems).toHaveBeenLastCalledWith({ search: 'rad', limit: 200 }));
  });

  // A failed load read "Every matching item already has a working tag." — an
  // all-done message about a list that never arrived.
  it('shows a failed load as a failure, not as every item tagged, and retries', async () => {
    const user = userEvent.setup();
    service.getUntaggedItems.mockRejectedValueOnce(new Error('Network Error'));
    renderWithRouter(<InventoryNfcEnrollPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText('Every matching item already has a working tag.')).not.toBeInTheDocument();
    expect(screen.queryByText(/of 0 left/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Helmet')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // W44-3: two items sharing a name and neither serial nor asset tag read
  // identically while tagging; every item's barcode tells them apart.
  it('shows each item’s barcode, and nothing for an item without one', async () => {
    const user = userEvent.setup();
    const twin = { serial_number: null, asset_tag: null, category_name: 'Medical', storage_area_name: null };
    service.getUntaggedItems.mockResolvedValue({
      total: 3,
      items: [
        { ...twin, id: 'a', name: 'Shears', barcode: 'INV-000101' },
        { ...twin, id: 'b', name: 'Shears', barcode: 'INV-000102' },
        { ...twin, id: 'c', name: 'Shears', barcode: null },
      ],
    });
    renderWithRouter(<InventoryNfcEnrollPage />);
    expect(await screen.findByText('Barcode INV-000101 · Medical')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Skip this item/ }));
    expect(await screen.findByText('Barcode INV-000102 · Medical')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Skip this item/ }));
    expect(await screen.findByText('Medical')).toBeInTheDocument();
    expect(screen.queryByText(/Barcode/)).not.toBeInTheDocument();
  });

  it('does not call a full batch the end of the list', async () => {
    service.getUntaggedItems.mockResolvedValue({
      items: Array.from({ length: 200 }, (_, i) => ({ ...ITEMS[0], id: `item-${i}`, name: `Helmet ${i}` })),
      total: 200,
    });
    const user = userEvent.setup();
    renderWithRouter(<InventoryNfcEnrollPage />);
    // Found once: 200 role queries take most of the test's time limit.
    const skip = await screen.findByRole('button', { name: /Skip/ });
    for (let i = 0; i < 200; i += 1) {
      fireEvent.click(skip);
    }

    expect(await screen.findByText(/first 200 items/)).toBeInTheDocument();
    expect(screen.queryByText('End of the list.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more items' }));
    expect(service.getUntaggedItems).toHaveBeenCalledTimes(2);
  });
});
