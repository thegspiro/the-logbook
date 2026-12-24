import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockPost = vi.fn();

vi.mock('../../../utils/createApiClient', () => ({
  createApiClient: () => ({ post: (...args: unknown[]) => mockPost(...args) as unknown }),
}));

import { storefrontService, type PlaceOrderInput } from './api';

const checkout = (memberNotes: string): PlaceOrderInput => ({
  windowId: 'w1',
  items: [{ productId: 'p1', quantity: 1 }],
  fulfillmentMethod: 'pickup',
  memberNotes,
});

const sentKeys = () => mockPost.mock.calls.map((call) => (call[1] as { clientRequestId?: string }).clientRequestId);

describe('storefrontService.placeOrder', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockPost.mockResolvedValue({ data: { id: 'o1' } });
  });

  it('sends the checkout with a key the server accepts', async () => {
    await storefrontService.placeOrder(checkout('sent once'));

    expect(mockPost).toHaveBeenCalledWith('/store/orders', {
      ...checkout('sent once'),
      clientRequestId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) as unknown,
    });
  });

  it('repeats the key when the first answer was lost', async () => {
    mockPost.mockRejectedValueOnce(new Error('Network Error'));

    await expect(storefrontService.placeOrder(checkout('lost'))).rejects.toThrow('Network Error');
    await storefrontService.placeOrder(checkout('lost'));

    const [first, second] = sentKeys();
    expect(first).toEqual(expect.any(String));
    expect(second).toBe(first);
  });

  it('gives the same checkout a new key once the first was answered', async () => {
    await storefrontService.placeOrder(checkout('again'));
    await storefrontService.placeOrder(checkout('again'));

    const [first, second] = sentKeys();
    expect(first).toEqual(expect.any(String));
    expect(second).not.toBe(first);
  });
});
