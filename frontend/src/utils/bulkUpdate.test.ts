import { describe, expect, it, vi } from 'vitest';
import { BULK_BATCH_SIZE, updateInBatches } from './bulkUpdate';

const ids = (count: number) => Array.from({ length: count }, (_, i) => `id-${i}`);
const accept = (batch: string[]) => Promise.resolve({ updated: batch, failed: [] });

describe('updateInBatches', () => {
  it('sends a full batch as one request', async () => {
    const send = vi.fn(accept);
    const result = await updateInBatches(ids(BULK_BATCH_SIZE), send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ updated: ids(BULK_BATCH_SIZE), failed: [], error: null });
  });

  it('joins what every batch changed and refused', async () => {
    const send = vi.fn((batch: string[]) =>
      Promise.resolve({ updated: batch.slice(1), failed: [{ id: batch[0] ?? '', detail: 'Not found' }] })
    );
    const result = await updateInBatches(ids(401), send);
    expect(send.mock.calls.map(([batch]) => batch.length)).toEqual([200, 200, 1]);
    expect(result.updated).toHaveLength(398);
    expect(result.failed.map((f) => f.id)).toEqual(['id-0', 'id-200', 'id-400']);
  });

  it('stops at a batch that errors and returns what was already saved', async () => {
    const down = new Error('Server unavailable');
    const send = vi.fn(accept);
    send.mockImplementationOnce(accept);
    send.mockRejectedValueOnce(down);
    const result = await updateInBatches(ids(600), send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ updated: ids(200), failed: [], error: down });
  });
});
