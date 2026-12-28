import type { Locator, Page } from '@playwright/test';

import { storeroomGuide, type Storeroom } from './inventory';
import mail from './quartermaster-mail.json';
import { settle } from './recorder';
import type { Call, Email } from './recorded';

/**
 * What the Quartermaster guides (Script 22) share: the Inventory Manager's
 * storeroom with members at its counter (demo/seed_quartermaster.py), seen by
 * Luis Ortega, the quartermaster.
 */

export const QUARTERMASTER = 'lortega';

/** The morning reminder sent to the member with a late loaner radio. */
export const overdueLoanEmail: Email = mail.overdueLoan;

/** The notice sent to a member who left, copied to the quartermaster. */
export const propertyReturnEmail: Email = mail.propertyReturn;

export interface Counter extends Storeroom {
  /** Load Member Gear with `name` open beside the list, or nobody when it is empty. Off camera. */
  member: (name: string) => Promise<void>;
  /** Load Pool Items searched for `words`. Off camera. */
  pool: (words: string) => Promise<void>;
  /** The card of one size of a pool product, by its size as a capsule shows it. */
  poolCard: (product: string, size: string) => Locator;
}

/** One Quartermaster guide, filmed as Luis. */
export function quartermasterGuide(
  id: string,
  title: string,
  start: string,
  film: (on: Counter) => Promise<void>,
  before?: (call: Call) => Promise<unknown>
): void {
  storeroomGuide(
    QUARTERMASTER,
    id,
    `quartermaster: ${title}`,
    start,
    async (on) => {
      const { page, hub } = on;
      const search = async (path: string, title: string, box: RegExp, words: string) => {
        await hub(path, page.getByRole('heading', { name: title, level: 2 }));
        await page.getByPlaceholder(box).fill(words);
        // Both lists search a moment after the typing stops.
        await page.waitForTimeout(1200);
        await settle(page);
        await on.top(page.getByRole('heading', { name: title, level: 2 }));
      };
      await film({
        ...on,
        member: async (name) => {
          await hub('/inventory/admin/members', page.getByRole('heading', { name: 'Members', level: 2 }));
          if (!name) return;
          await page.getByRole('list', { name: 'Members' }).getByRole('link', { name }).click();
          await page.getByRole('heading', { name, level: 2 }).waitFor();
          await settle(page);
          await on.top(page.getByRole('heading', { name: 'Members', level: 2 }));
        },
        pool: (words) => search('/inventory/admin/pool', 'Pool Items', /Search pool items/, words),
        poolCard: (product, size) =>
          page
            .getByRole('main')
            .locator('.card-secondary')
            .filter({
              has: page.getByRole('heading', { name: product, exact: true }),
            })
            .filter({ has: page.getByText(size, { exact: true }) }),
      });
    },
    before
  );
}

/** Code 128 bars for "121", Dana Cole's member number in the demo department. */
const DANA_BARS = '11010011100101100111001110101111010011100110110010000101100011101011';

/**
 * Give the browser a camera that somebody holds Dana's ID card up to. A capture
 * machine has none, and a filmed one would show a real room. The code is a
 * plain member number of an invented member, so it leads a viewer nowhere.
 * Call off camera; it holds until the next page load.
 */
export async function danaHoldsUpCard(page: Page): Promise<void> {
  await page.evaluate((bars) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ink = canvas.getContext('2d');
    if (!ink) throw new Error('no canvas');
    let since = 0;
    const draw = () => {
      // An empty counter for half a second, then the card comes up and stays.
      const up = Math.min(1, Math.max(0, (since - 8) / 22));
      since += 1;
      ink.fillStyle = '#475569';
      ink.fillRect(0, 0, 640, 480);
      ink.fillStyle = '#334155';
      ink.fillRect(0, 380, 640, 100);
      const y = 50 + (1 - up) * 440;
      ink.fillStyle = '#ffffff';
      ink.beginPath();
      ink.roundRect(75, y, 490, 320, 22);
      ink.fill();
      ink.fillStyle = '#991b1b';
      ink.beginPath();
      ink.roundRect(75, y, 490, 56, [22, 22, 0, 0]);
      ink.fill();
      ink.fillStyle = '#ffffff';
      ink.font = '600 24px Inter, sans-serif';
      ink.fillText('Oakville Fire Department', 100, y + 37);
      ink.fillStyle = '#0f172a';
      ink.font = '700 30px Inter, sans-serif';
      ink.fillText('Dana Cole', 100, y + 96);
      ink.font = '500 20px Inter, sans-serif';
      ink.fillText('Firefighter   #121', 340, y + 96);
      ink.fillStyle = '#000000';
      const wide = 5;
      const left = 320 - (bars.length * wide) / 2;
      [...bars].forEach((bar, n) => {
        if (bar === '1' && up === 1) ink.fillRect(left + n * wide, y + 120, wide, 150);
      });
    };
    navigator.mediaDevices.getUserMedia = () => {
      since = 0;
      draw();
      const timer = setInterval(draw, 66);
      const stream = canvas.captureStream(15);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => clearInterval(timer));
      return Promise.resolve(stream);
    };
    navigator.mediaDevices.enumerateDevices = () =>
      Promise.resolve([
        {
          deviceId: 'demo',
          groupId: 'demo',
          kind: 'videoinput',
          label: 'Camera',
          toJSON: () => ({}),
        } as MediaDeviceInfo,
      ]);
  }, DANA_BARS);
}
