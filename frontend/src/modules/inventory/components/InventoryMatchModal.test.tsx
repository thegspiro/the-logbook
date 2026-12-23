/**
 * Wiring an existing checklist to the catalog in one reviewed pass.
 *
 * The safety property under test is what is *not* pre-selected: a close match
 * that a person has to arbitrate must never be applied on their behalf.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockGetInventoryMatches = vi.fn();
const mockLinkInventoryItems = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getInventoryMatches: (...a: unknown[]) => mockGetInventoryMatches(...a) as unknown,
    linkInventoryItems: (...a: unknown[]) => mockLinkInventoryItems(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import InventoryMatchModal from './InventoryMatchModal';

const match = (over: Record<string, unknown> = {}) => ({
  templateItemId: 'ti-1',
  itemName: '4x4 Gauze',
  checkType: 'count',
  suggestions: [{ id: 'inv-1', name: '4x4 Gauze', score: 1, confidence: 'exact' }],
  ...over,
});

describe('InventoryMatchModal', () => {
  const onClose = vi.fn();
  const onLinked = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    // mockReset, not only clearAllMocks: the failure tests below queue one-shot
    // values, which clearAllMocks would leave for the next test (Pitfall #28).
    mockGetInventoryMatches.mockReset();
    mockLinkInventoryItems.mockReset();
    mockGetInventoryMatches.mockResolvedValue({
      coverage: { linkable: 10, linked: 3, unlinked: 7 },
      matches: [match()],
    });
    mockLinkInventoryItems.mockResolvedValue({
      linked: 1,
      coverage: { linkable: 10, linked: 4, unlinked: 6 },
    });
  });

  const open = () =>
    renderWithRouter(<InventoryMatchModal templateId="tmpl-1" isOpen onClose={onClose} onLinked={onLinked} />);

  it('says which alias produced a match, so an unlike-looking item is explainable', async () => {
    mockGetInventoryMatches.mockResolvedValue({
      coverage: { linkable: 1, linked: 0, unlinked: 1 },
      matches: [
        match({
          itemName: 'BVM',
          suggestions: [
            { id: 'inv-2', name: 'Bag Valve Mask', score: 0.95, confidence: 'strong', matchedAlias: 'BVM' },
            { id: 'inv-3', name: 'Bag Valve Mask Adult', score: 0.5, confidence: 'weak' },
          ],
        }),
      ],
    });
    open();

    expect(await screen.findByText(/also called/)).toHaveTextContent('also called “BVM”');
    // Only the alias match carries the note, and it is not pre-selected.
    expect(screen.getAllByText(/also called/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();
  });

  it('says how much of the checklist is tracked at all', async () => {
    open();

    expect(await screen.findByText(/3 of 10 items are linked to inventory/)).toBeInTheDocument();
  });

  it('pre-selects an exact name match', async () => {
    open();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Link 1 item/ })).toBeEnabled();
    });
  });

  it('leaves a close match for the reviewer to decide', async () => {
    mockGetInventoryMatches.mockResolvedValue({
      coverage: { linkable: 2, linked: 0, unlinked: 2 },
      matches: [
        match({
          templateItemId: 'ti-2',
          itemName: 'Oxygen Mask',
          suggestions: [
            { id: 'inv-a', name: 'Oxygen Mask Adult', score: 0.75, confidence: 'strong' },
            { id: 'inv-p', name: 'Oxygen Mask Pediatric', score: 0.75, confidence: 'strong' },
          ],
        }),
      ],
    });
    open();

    // Both score the same and only one is right; picking either on the
    // reviewer's behalf would put the wrong expiry on a truck.
    await screen.findByText('Oxygen Mask Adult');
    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();
  });

  it('writes only the links the reviewer selected', async () => {
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('button', { name: /Link 1 item/ }));

    await waitFor(() => {
      expect(mockLinkInventoryItems).toHaveBeenCalledWith('tmpl-1', { 'ti-1': 'inv-1' });
    });
    expect(onLinked).toHaveBeenCalledWith({ linkable: 10, linked: 4, unlinked: 6 });
  });

  it('lets a pre-selected match be unselected', async () => {
    const user = userEvent.setup();
    open();
    const suggestion = await screen.findByRole('button', { name: /4x4 Gauze/ });

    await user.click(suggestion);

    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();
  });

  it('names the items nothing in inventory resembles', async () => {
    mockGetInventoryMatches.mockResolvedValue({
      coverage: { linkable: 1, linked: 0, unlinked: 1 },
      matches: [match({ itemName: 'Halligan Bar', suggestions: [] })],
    });
    open();

    expect(await screen.findByText(/1 item has nothing like them in inventory/)).toBeInTheDocument();
    expect(screen.getByText('Halligan Bar')).toBeInTheDocument();
  });

  it('says so plainly when there is nothing left to link', async () => {
    mockGetInventoryMatches.mockResolvedValue({
      coverage: { linkable: 4, linked: 4, unlinked: 0 },
      matches: [],
    });
    open();

    expect(await screen.findByText(/Everything is already linked/)).toBeInTheDocument();
  });

  // A failed load read "Everything is already linked." — the all-done message
  // for a checklist whose matches were never fetched.
  it('leaves two catalog items with the same name for the reviewer', async () => {
    mockGetInventoryMatches.mockResolvedValue({
      coverage: { linkable: 1, linked: 0, unlinked: 1 },
      matches: [
        match({
          suggestions: [
            { id: 'inv-1', name: '4x4 Gauze', score: 1, confidence: 'exact' },
            { id: 'inv-2', name: '4x4 Gauze', score: 1, confidence: 'exact' },
          ],
        }),
      ],
    });
    open();

    expect((await screen.findAllByText('4x4 Gauze')).length).toBeGreaterThan(1);
    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();
  });

  it('does not call a checklist with nothing to link fully linked', async () => {
    mockGetInventoryMatches.mockResolvedValue({ coverage: { linkable: 0, linked: 0, unlinked: 0 }, matches: [] });
    open();

    expect(await screen.findByText('This checklist has no items to link.')).toBeInTheDocument();
    expect(screen.queryByText(/already linked/)).not.toBeInTheDocument();
  });

  it('asks before Cancel drops a changed choice, and not before dropping its own', async () => {
    const user = userEvent.setup();
    const view = open();
    await screen.findByRole('button', { name: /Link 1 item/ });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    onClose.mockClear();

    open();
    await screen.findByRole('button', { name: /Link 1 item/ });
    await user.click(screen.getByRole('button', { name: /4x4 Gauze/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a failed load as a failure, not as everything linked, and retries', async () => {
    const user = userEvent.setup();
    mockGetInventoryMatches.mockRejectedValueOnce(new Error('Network Error'));
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText(/Everything is already linked/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Link 1 item/ })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Closing leaves the modal mounted, so the last open's matches and choices
  // were still there on the next: a failed reload showed them as current, and
  // "Link 1 item" stayed live while the new matches were loading.
  it('does not carry an earlier open’s matches or choices into the next', async () => {
    const { rerender } = open();
    expect(await screen.findByRole('button', { name: /Link 1 item/ })).toBeEnabled();

    rerender(<InventoryMatchModal templateId="tmpl-1" isOpen={false} onClose={onClose} onLinked={onLinked} />);
    let release: () => void = () => undefined;
    mockGetInventoryMatches.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        release = () => reject(new Error('Network Error'));
      })
    );
    rerender(<InventoryMatchModal templateId="tmpl-1" isOpen onClose={onClose} onLinked={onLinked} />);

    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();
    release();
    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText('4x4 Gauze')).not.toBeInTheDocument();
    expect(screen.queryByText(/3 of 10 items are linked/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Link 0 items/ })).toBeDisabled();
  });

  it('does not fetch matches while it is closed', () => {
    renderWithRouter(<InventoryMatchModal templateId="tmpl-1" isOpen={false} onClose={onClose} onLinked={onLinked} />);

    expect(mockGetInventoryMatches).not.toHaveBeenCalled();
  });
});
