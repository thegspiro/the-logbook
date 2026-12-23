/**
 * The most ids the NFC card and tag bulk endpoints accept in one request
 * (`MAX_BULK_CARDS` and `MAX_BULK_TAGS` on the server). A longer list is
 * refused whole, so nothing in it changes.
 */
export const BULK_BATCH_SIZE = 200;

interface BulkResult<T> {
  updated: T[];
  failed: { id: string; detail: string }[];
}

/**
 * Sends a bulk change in requests the server accepts, and returns one result.
 *
 * Batches go one at a time and stop at the first that errors. The error is
 * returned rather than thrown because earlier batches are already saved and
 * the caller has to report them.
 */
export async function updateInBatches<T>(
  ids: string[],
  send: (batch: string[]) => Promise<BulkResult<T>>
): Promise<BulkResult<T> & { error: unknown }> {
  const updated: T[] = [];
  const failed: BulkResult<T>['failed'] = [];
  for (let start = 0; start < ids.length; start += BULK_BATCH_SIZE) {
    try {
      const result = await send(ids.slice(start, start + BULK_BATCH_SIZE));
      updated.push(...result.updated);
      failed.push(...result.failed);
    } catch (error: unknown) {
      return { updated, failed, error };
    }
  }
  return { updated, failed, error: null };
}
