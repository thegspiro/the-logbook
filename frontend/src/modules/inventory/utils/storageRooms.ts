import type { StorageAreaResponse } from '../types';

/**
 * The room an area is in: its own, or the nearest one above it. A shelf added
 * inside a rack usually carries no room of its own.
 */
export function areaRoomId(area: StorageAreaResponse, byId: ReadonlyMap<string, StorageAreaResponse>): string | null {
  const seen = new Set<string>();
  let current: StorageAreaResponse | undefined = area;
  while (current && !seen.has(current.id)) {
    if (current.location_id) return current.location_id;
    seen.add(current.id);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return null;
}
