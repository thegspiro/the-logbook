/**
 * Adding an item and linking it to the catalog as one act.
 *
 * The point of this control is that the link happens on the way in. A test
 * that only proves an item was added would pass against the old behaviour, so
 * these assert on what reaches `onAdd`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetItems = vi.fn();
const mockGetItemLots = vi.fn();
const mockCreateItemIfAbsent = vi.fn();

vi.mock('@/services/inventoryService', () => ({
  inventoryService: {
    getItems: (...a: unknown[]) => mockGetItems(...a) as unknown,
    getItemLots: (...a: unknown[]) => mockGetItemLots(...a) as unknown,
    createItemIfAbsent: (...a: unknown[]) => mockCreateItemIfAbsent(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import CatalogQuickAdd from './CatalogQuickAdd';

const catalogItem = (over: Record<string, unknown> = {}) => ({
  id: 'inv-1',
  name: 'Gauze Pads, 4x4 Sterile',
  tracking_type: 'pool',
  category_name: 'Medical',
  unit_of_measure: 'Box',
  ...over,
});

const catalogResponse = (item: ReturnType<typeof catalogItem>) => ({ items: [item], total: 1, skip: 0, limit: 6 });

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('CatalogQuickAdd', () => {
  const onAdd = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    // mockReset, not clearAllMocks alone: clearing wipes call history and
    // leaves implementations and any unconsumed *Once queue in place, so a
    // persistent mockResolvedValue set by one test — or the queued
    // mockReturnValueOnce a test never reached — is still installed for
    // whichever test calls that mock next. It then passes on a value it never
    // asked for, and only fails when run alone. (CLAUDE.md pitfall #28.)
    mockGetItems.mockReset();
    mockGetItemLots.mockReset();
    mockCreateItemIfAbsent.mockReset();
    onAdd.mockReset();

    mockGetItems.mockResolvedValue({ items: [catalogItem()], total: 1, skip: 0, limit: 6 });
    mockGetItemLots.mockResolvedValue([]);
    mockCreateItemIfAbsent.mockResolvedValue({
      item: { id: 'inv-new', name: 'Burn Sheet', tracking_type: 'pool' },
      created: true,
    });
    onAdd.mockResolvedValue(undefined);
  });

  /**
   * The control is controlled by the builder, and its catalog search is
   * driven by typing. A static `value` prop would render the box with text in
   * it but never trigger a search, so the harness owns the state and the
   * tests type into it exactly as a person would.
   */
  const Harness: React.FC<{ canCreate?: boolean }> = ({ canCreate = true }) => {
    const [value, setValue] = useState('');
    return <CatalogQuickAdd value={value} onChange={setValue} onAdd={onAdd} canCreateInventory={canCreate} />;
  };

  const typeName = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.type(screen.getByRole('combobox'), name);
  };

  const renderWith = (canCreate = true) => render(<Harness canCreate={canCreate} />);

  it('adds what was typed when the crew presses Enter', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    renderWith();

    await typeName(user, 'Check tire pressure');
    await user.keyboard('{Enter}');

    // Plenty of checklist lines are not stock and never will be; free text
    // has to stay a first-class outcome.
    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith({ name: 'Check tire pressure' });
    });
  });

  it('submits free text only once when Enter repeats before the parent settles', async () => {
    const user = userEvent.setup();
    const pending = deferred<void>();
    onAdd.mockReturnValueOnce(pending.promise);
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    renderWith();

    await typeName(user, 'Check tire pressure');
    await user.keyboard('{Enter}{Enter}');

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.getByRole('combobox')).toHaveFocus();
    pending.resolve();
  });

  it('says what is missing when Add is pressed again right after an add', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    renderWith();
    await typeName(user, 'Check tire pressure');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: /^Add/ }));
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('cuts a long catalog name to what a checklist line holds', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [catalogItem({ name: 'G'.repeat(230) })], total: 1, skip: 0, limit: 6 });
    renderWith();
    await typeName(user, 'gauze');
    await user.click(await screen.findByRole('option'));

    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: 'G'.repeat(200) })));
  });

  it('links the catalog item when one is picked from the list', async () => {
    const user = userEvent.setup();
    renderWith();

    await typeName(user, 'gauze');
    const option = await screen.findByText('Gauze Pads, 4x4 Sterile');
    await user.click(option);

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith({
        // The catalog's name wins: two records that read differently are what
        // made the link invisible in the first place.
        name: 'Gauze Pads, 4x4 Sterile',
        inventoryItemId: 'inv-1',
        checkType: 'count',
      });
    });
  });

  it('uses the keyboard highlight when Enter is pressed', async () => {
    const user = userEvent.setup();
    renderWith();

    await typeName(user, 'gauze');
    await screen.findByRole('option', { name: /Gauze Pads/ });
    await user.keyboard('{ArrowDown}{Enter}');

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: 'inv-1' }));
    });
  });

  it('closes the list and clears its keyboard highlight on Escape', async () => {
    const user = userEvent.setup();
    renderWith();

    await typeName(user, 'gauze');
    await screen.findByRole('option', { name: /Gauze Pads/ });
    await user.keyboard('{ArrowDown}{Escape}');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith({ name: 'gauze' }));
  });

  it('shows searching feedback before reporting that there are no matches', async () => {
    const pending = deferred<{ items: never[]; total: number; skip: number; limit: number }>();
    mockGetItems.mockReturnValue(pending.promise);
    const user = userEvent.setup();
    renderWith(false);

    await typeName(user, 'missing');
    expect(screen.getByRole('status')).toHaveTextContent('Searching catalog');
    expect(screen.queryByText(/No catalog match/)).not.toBeInTheDocument();

    pending.resolve({ items: [], total: 0, skip: 0, limit: 6 });
    expect(await screen.findByText(/No catalog match/)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('ignores out-of-order results so a stale item cannot be linked', async () => {
    const first = deferred<ReturnType<typeof catalogResponse>>();
    const second = deferred<ReturnType<typeof catalogResponse>>();
    mockGetItems.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    renderWith();

    await typeName(user, 'gauze');
    await waitFor(() => expect(mockGetItems).toHaveBeenCalledTimes(1));
    await user.clear(screen.getByRole('combobox'));
    await typeName(user, 'mask');
    await waitFor(() => expect(mockGetItems).toHaveBeenCalledTimes(2));

    second.resolve(catalogResponse(catalogItem({ id: 'mask-1', name: 'N95 Mask' })));
    expect(await screen.findByRole('option', { name: /N95 Mask/ })).toBeInTheDocument();
    first.resolve(catalogResponse(catalogItem({ id: 'stale-1', name: 'Stale Gauze' })));
    await waitFor(() => expect(screen.queryByText('Stale Gauze')).not.toBeInTheDocument());

    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: 'mask-1' })));
    expect(onAdd).not.toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: 'stale-1' }));
  });

  it('turns on expiration tracking when the catalog item has dated stock', async () => {
    const user = userEvent.setup();
    mockGetItemLots.mockResolvedValue([{ id: 'lot-1', expiration_date: '2028-01-31' }]);
    renderWith();

    await typeName(user, 'gauze');
    await user.click(await screen.findByText('Gauze Pads, 4x4 Sterile'));

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ hasExpiration: true }));
    });
  });

  it('leaves a serialized catalog item as a pass/fail check', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({
      items: [catalogItem({ id: 'inv-2', name: 'Thermal Imager', tracking_type: 'individual' })],
      total: 1,
      skip: 0,
      limit: 6,
    });
    renderWith();

    await typeName(user, 'imager');
    await user.click(await screen.findByText('Thermal Imager'));

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith({ name: 'Thermal Imager', inventoryItemId: 'inv-2' });
    });
  });

  it('still adds the item when the lot lookup fails', async () => {
    const user = userEvent.setup();
    mockGetItemLots.mockRejectedValue(new Error('network'));
    renderWith();

    await typeName(user, 'gauze');
    await user.click(await screen.findByText('Gauze Pads, 4x4 Sterile'));

    // Expiration can be switched on by hand; an item that never got added
    // cannot.
    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: 'inv-1' }));
    });
  });

  it('offers to create the item in inventory when nothing matches', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    mockCreateItemIfAbsent.mockResolvedValue({
      item: { id: 'inv-new', name: 'Burn Sheet', tracking_type: 'pool' },
      created: true,
    });
    renderWith();

    await typeName(user, 'Burn Sheet');
    await user.click(await screen.findByText(/Create .Burn Sheet. in inventory/));

    await waitFor(() => {
      expect(mockCreateItemIfAbsent).toHaveBeenCalledWith({
        name: 'Burn Sheet',
        tracking_type: 'pool',
        quantity: 0,
      });
    });
    expect(onAdd).toHaveBeenCalledWith({
      name: 'Burn Sheet',
      inventoryItemId: 'inv-new',
      checkType: 'count',
    });
  });

  it('links the row already on file rather than adding a second one', async () => {
    // This bar searches six gear results and cannot see medical stock at all,
    // so "no match" here never proved the name was free. The server decides.
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    mockCreateItemIfAbsent.mockResolvedValue({
      item: { id: 'inv-existing', name: 'Burn Sheet', tracking_type: 'pool' },
      created: false,
    });
    renderWith();

    await typeName(user, 'Burn Sheet');
    await user.click(await screen.findByText(/Create .Burn Sheet. in inventory/));

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith({
        name: 'Burn Sheet',
        inventoryItemId: 'inv-existing',
        checkType: 'count',
      });
    });
  });

  it('carries expiration over from a returned row that has dated lots', async () => {
    // The row came back rather than being created, so it may already hold
    // stock with expiry dates. Adding it as a bare count would leave that
    // expiry neither shown nor checked.
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    mockCreateItemIfAbsent.mockResolvedValue({
      item: { id: 'inv-existing', name: 'Epinephrine', tracking_type: 'pool' },
      created: false,
    });
    mockGetItemLots.mockResolvedValue([{ id: 'lot-1', expiration_date: '2028-01-31' }]);
    renderWith();

    await typeName(user, 'Epinephrine');
    await user.click(await screen.findByText(/Create .Epinephrine. in inventory/));

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ hasExpiration: true }));
    });
  });

  it('leaves a returned individual asset as a function check', async () => {
    // Matching addLinked: whether a position counts or is switched on should
    // not depend on which page of results the item happened to be on.
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    mockCreateItemIfAbsent.mockResolvedValue({
      item: { id: 'inv-imager', name: 'Thermal Imager', tracking_type: 'individual' },
      created: false,
    });
    renderWith();

    await typeName(user, 'Thermal Imager');
    await user.click(await screen.findByText(/Create .Thermal Imager. in inventory/));

    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    expect(onAdd).toHaveBeenCalledWith(expect.not.objectContaining({ checkType: 'count' }));
  });

  it('does not offer creation when the catalog search failed', async () => {
    const user = userEvent.setup();
    mockGetItems.mockRejectedValue(new Error('Network Error'));
    renderWith();

    await typeName(user, 'Burn Sheet');

    expect(await screen.findByText(/Couldn’t search the catalog/)).toBeInTheDocument();
    expect(screen.queryByText(/Create .Burn Sheet. in inventory/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No catalog match/)).not.toBeInTheDocument();
  });

  it('hides the create option from someone who cannot write to the catalog', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    renderWith(false);

    await typeName(user, 'Burn Sheet');

    // Showing it would produce a 403 they have no way to act on.
    await waitFor(() => {
      expect(screen.getByText(/No catalog match/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Create .* in inventory/)).not.toBeInTheDocument();
  });

  it('does not offer to create a name the catalog already has', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({
      items: [catalogItem({ name: 'Burn Sheet' })],
      total: 1,
      skip: 0,
      limit: 6,
    });
    renderWith();

    await typeName(user, 'Burn Sheet');
    await screen.findByText('Burn Sheet');

    expect(screen.queryByText(/Create .* in inventory/)).not.toBeInTheDocument();
  });

  it('does nothing on Enter with an empty box', async () => {
    const user = userEvent.setup();
    renderWith();

    await typeName(user, '   ');
    await user.keyboard('{Enter}');

    expect(onAdd).not.toHaveBeenCalled();
  });

  // Forms review F-3: Add sat greyed out until something was typed, and never
  // said why it would not press.
  it('says what is missing when Add is pressed on an empty box', async () => {
    const user = userEvent.setup();
    renderWith();

    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox')).toHaveAccessibleDescription(
      'Type an item name, or search the catalog, to add it.'
    );
    expect(screen.getByRole('combobox')).toHaveFocus();
  });

  // Forms review F-2: a refused create cleared the box first and then said why
  // in a toast, so the name had to be typed again.
  it('keeps the typed name and says why under the bar when a create is refused', async () => {
    const user = userEvent.setup();
    mockGetItems.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 6 });
    mockCreateItemIfAbsent.mockRejectedValueOnce({
      response: { status: 403, data: { detail: 'You cannot add to the inventory catalog.' } },
    });
    renderWith();

    await typeName(user, 'Burn Sheet');
    await user.click(await screen.findByText(/Create .Burn Sheet. in inventory/));

    const box = screen.getByRole('combobox');
    await waitFor(() => expect(box).toHaveValue('Burn Sheet'));
    expect(box).toHaveAccessibleDescription('You cannot add to the inventory catalog.');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('positions the results list against the viewport, not the input', () => {
    // The compartment card this bar sits in is `overflow-hidden` so it can clip
    // its own rounded corners, and the quick-add bar is the *last* element in
    // it. An absolutely-positioned results list is clipped along with
    // everything else, so it always ran past the bottom edge of the card: a
    // user typing three letters saw a sliver of the first result and could not
    // pick any of them, on the control whose only purpose is picking one.
    //
    // Asserted on the class rather than a rendered rect, because jsdom has no
    // layout — every bounding rect it reports is zero, so a geometric assertion
    // would pass against the broken version too.
    const source = readFileSync(join(__dirname, 'CatalogQuickAdd.tsx'), 'utf8');
    const list = source.slice(source.indexOf('{open && typed.length > 0'));
    expect(list).toContain('fixed');
    expect(list).not.toMatch(/className="[^"]*\babsolute\b/);
  });
});
