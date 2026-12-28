/** One figure a page loads: its name in the "did not respond" banner, the request, and the shape its reader needs. */
export type Source = readonly [name: string, request: Promise<unknown>, isUsable: (body: unknown) => boolean];

export const isRecord = (body: unknown): body is Record<string, unknown> => typeof body === 'object' && body !== null;

/** An object carrying an array under `key`, the shape the paged inventory endpoints return. */
export const hasList = (body: unknown, key: string): body is Record<string, unknown> =>
  isRecord(body) && Array.isArray(body[key]);

/**
 * Waits for every source, and reports the ones that failed by name.
 *
 * Each source carries the shape check its reader depends on. A request can
 * succeed with a body that is not what it declares — a captive portal's HTML
 * page answers 200 — and casting that straight through let `{}` reach
 * `.clearances.filter` and take the hub down. A malformed body is a failed
 * source like any other: named in the banner, with the fallback shown, rather
 * than a crash or a silent zero.
 */
export async function settleSources(sources: readonly Source[]) {
  const results = await Promise.allSettled(sources.map(([, request]) => request));
  const usable = (index: number): boolean => {
    const result = results[index];
    const check = sources[index]?.[2];
    return result?.status === 'fulfilled' && check !== undefined && check(result.value);
  };
  return {
    failed: sources.flatMap(([name], index) => (usable(index) ? [] : [name])),
    value: <T>(index: number, fallback: T): T => {
      const result = results[index];
      return result?.status === 'fulfilled' && usable(index) ? (result.value as T) : fallback;
    },
  };
}
