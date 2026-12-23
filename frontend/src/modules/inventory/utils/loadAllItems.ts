import { inventoryService } from '../../../services/api';
import type { InventoryItem } from '../types';

/** The most items the list endpoint returns at once. */
const PAGE = 500;

/**
 * Every item that matches, for a screen that totals or filters them itself.
 *
 * One request returns at most 500, and a screen that stopped there left the
 * rest of a larger catalog out of its counts without saying so.
 */
export async function loadAllItems(
  filters: Omit<NonNullable<Parameters<typeof inventoryService.getItems>[0]>, 'skip' | 'limit'>
): Promise<InventoryItem[]> {
  const items: InventoryItem[] = [];
  for (;;) {
    const page = await inventoryService.getItems({ ...filters, skip: items.length, limit: PAGE });
    items.push(...page.items);
    if (page.items.length < PAGE || items.length >= page.total) return items;
  }
}
