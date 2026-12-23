import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StockMovement, StockMovementPage } from '@/services/eventServices';
import { StockMovementsSection } from './StockMovementsSection';

vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

const fetchPage = vi.fn<(itemId: string, params: { skip: number; limit: number }) => Promise<StockMovementPage>>();

const movement = (over: Partial<StockMovement>): StockMovement => ({
  id: 'm-1',
  lot_id: 'lot-1',
  lot_number: 'GZ-11',
  reason: 'issued',
  quantity_before: 12,
  quantity_after: 9,
  member_name: 'Mia Reyes',
  actor_name: 'Olive Chen',
  detail: null,
  moved_at: '2026-12-22T15:30:00Z',
  ...over,
});

const page = (items: StockMovement[], total = items.length): StockMovementPage => ({
  items,
  total,
  skip: 0,
  limit: 25,
});

describe('StockMovementsSection', () => {
  beforeEach(() => {
    fetchPage.mockReset();
    fetchPage.mockResolvedValue(page([movement({})]));
  });

  it('asks for nothing until it is opened', async () => {
    render(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={0} />);
    expect(fetchPage).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Stock history' }));
    await waitFor(() => expect(fetchPage).toHaveBeenCalledWith('item-1', { skip: 0, limit: 25 }));
  });

  it('says what changed, by how much, from what to what, for whom and by whom', async () => {
    render(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={0} />);
    await userEvent.click(screen.getByRole('button', { name: 'Stock history' }));

    const row = await screen.findByRole('listitem');
    expect(within(row).getByText('Issued to Mia Reyes')).toBeInTheDocument();
    expect(within(row).getByText('Lot GZ-11')).toBeInTheDocument();
    expect(within(row).getByText('−3')).toBeInTheDocument();
    expect(within(row).getByText('12 to 9')).toBeInTheDocument();
    // 15:30 UTC is 10:30 in New York.
    expect(row).toHaveTextContent(/10:30 AM.*Olive Chen/);
  });

  it("names the item's own count, a delivery's order and an unnamed change", async () => {
    fetchPage.mockResolvedValue(
      page([
        movement({
          id: 'a',
          lot_id: null,
          lot_number: null,
          reason: 'corrected',
          quantity_before: 0,
          quantity_after: 4,
          member_name: null,
        }),
        movement({ id: 'b', lot_number: null, reason: 'received', detail: 'PO 4471', member_name: null }),
        movement({ id: 'c', reason: 'other', member_name: null, actor_name: null }),
      ])
    );
    render(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={0} />);
    await userEvent.click(screen.getByRole('button', { name: 'Stock history' }));

    const [corrected, received, other] = await screen.findAllByRole('listitem');
    expect(corrected).toHaveTextContent('Count corrected');
    expect(corrected).toHaveTextContent('Item count');
    expect(corrected).toHaveTextContent('+4');
    expect(received).toHaveTextContent('Delivery received');
    expect(received).toHaveTextContent('Unnumbered lot · PO 4471');
    expect(other).toHaveTextContent('Changed');
  });

  it('reloads when a stock change is saved while it is open', async () => {
    const { rerender } = render(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={0} />);
    await userEvent.click(screen.getByRole('button', { name: 'Stock history' }));
    await screen.findByText('12 to 9');

    fetchPage.mockResolvedValue(page([movement({ id: 'new', quantity_before: 9, quantity_after: 8 })]));
    rerender(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={1} />);
    expect(await screen.findByText('9 to 8')).toBeInTheDocument();
  });

  it('pages through a long history', async () => {
    fetchPage.mockResolvedValue(page([movement({})], 60));
    render(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={0} />);
    await userEvent.click(screen.getByRole('button', { name: 'Stock history' }));
    await userEvent.click(await screen.findByRole('button', { name: /next page/i }));
    await waitFor(() => expect(fetchPage).toHaveBeenLastCalledWith('item-1', { skip: 25, limit: 25 }));
  });

  it('says so when nothing is recorded, and when it cannot load', async () => {
    fetchPage.mockResolvedValue(page([]));
    const { rerender } = render(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={0} />);
    await userEvent.click(screen.getByRole('button', { name: 'Stock history' }));
    expect(await screen.findByText(/No changes recorded yet/)).toBeInTheDocument();

    fetchPage.mockRejectedValue(new Error('offline'));
    rerender(<StockMovementsSection itemId="item-1" fetchPage={fetchPage} version={1} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
  });
});
