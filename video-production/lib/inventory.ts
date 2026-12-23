import type { Locator } from '@playwright/test';

import mail from './inventory-mail.json';
import { settle } from './recorder';
import { recordedGuide, type Call, type Email, type Recorded } from './recorded';

/**
 * What the Inventory Manager guides (Script 23) share: the invented Oakville
 * storeroom from demo/seed_inventory.py, seen by Nora Whitfield, who holds a
 * position the department made for the job.
 */

export const MANAGER = 'nwhitfield';

/** The daily low-stock email the demo storeroom sent to the quartermaster. */
export const lowStockEmail: Email = mail.lowStock;

export interface Storeroom extends Recorded {
  /** Load a page of the hub scrolled past its area cards, to `heading`. Off camera. */
  hub: (path: string, heading: Locator) => Promise<void>;
  /** Load the items list searched for `words`, on its first match. Off camera. */
  find: (words: string) => Promise<void>;
  /** Load the page of the item called `name`. Off camera. */
  item: (name: string) => Promise<void>;
  /** Enter a barcode the way a handheld scanner does: all at once, then Enter. */
  scan: (box: Locator, code: string) => Promise<void>;
}

/** One guide filmed in the demo storeroom, as whoever `who` is. */
export function storeroomGuide(
  who: string,
  id: string,
  title: string,
  start: string,
  film: (on: Storeroom) => Promise<void>,
  before?: (call: Call) => Promise<unknown>
): void {
  recordedGuide(
    id,
    title,
    who,
    start,
    async (on) => {
      const { page, open, top } = on;
      const find = async (words: string) => {
        await open('/inventory/admin/items');
        await page.getByRole('table').first().waitFor();
        await page.getByPlaceholder('Search items...').fill(words);
        // The list searches a moment after the typing stops.
        await page.waitForTimeout(1200);
        await settle(page);
        await top(page.getByRole('heading', { name: 'Inventory Items', exact: true }));
      };
      await film({
        ...on,
        find,
        hub: async (path, heading) => {
          await open(path);
          await heading.waitFor();
          await top(heading);
        },
        item: async (name) => {
          await find(name);
          await page.getByRole('link', { name, exact: true }).first().click();
          await page.getByRole('heading', { name, level: 1 }).waitFor();
          await settle(page);
          await page.evaluate(() => window.scrollTo(0, 0));
        },
        scan: async (box, code) => {
          await box.fill(code);
          await page.waitForTimeout(350);
          await box.press('Enter');
          await page.waitForTimeout(500);
        },
      });
    },
    before
  );
}

/** One Inventory Manager guide, filmed as Nora. */
export const inventoryGuide = (
  id: string,
  title: string,
  start: string,
  film: (on: Storeroom) => Promise<void>,
  before?: (call: Call) => Promise<unknown>
): void => storeroomGuide(MANAGER, id, `inventory manager: ${title}`, start, film, before);
