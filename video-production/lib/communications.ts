import type { Locator } from '@playwright/test';

import mail from './communications-mail.json';
import { settle } from './recorder';
import { recordedGuide, type Call, type Email, type Recorded } from './recorded';
import { menuEntry } from './sideMenu';

/**
 * What the Communications guides (Script 26) share: the invented Oakville
 * department from demo/seed_communications.py and the people who run its
 * messages, forms and email.
 */

/** Maya Lindgren, whose position is Communications Officer / PIO. */
export const OFFICER = 'mlindgren';
/** Owen Barrett, the Secretary, who builds the forms and reads a suggestion box. */
export const SECRETARY = 'obarrett';
/** Dana Ruiz, the Chief and IT Manager, who can open every page. */
export const CHIEF = 'chief';
/** Ben Harlow, a firefighter with no office. */
export const MEMBER = 'bharlow';

/** Emails the demo department sent while it was set up and recorded. */
export const emails: Record<keyof typeof mail, Email> = mail;

/** The department's website as its editors see it before it is published. */
export const WEBSITE = '/api/v1/public-site/preview/';

export interface Communications extends Recorded {
  /** Load `path` as somebody else. Off camera. */
  as: (username: string, path: string) => Promise<void>;
  /** Load the dashboard with the side menu open at Forms & Comms, and return the menu. Off camera. */
  menu: () => Promise<Locator>;
}

/** One Communications guide, filmed as `username` until it signs in as somebody else. */
export function communicationsGuide(
  id: string,
  title: string,
  username: string,
  start: string,
  film: (on: Communications) => Promise<void>,
  before?: (call: Call) => Promise<unknown>
): void {
  recordedGuide(
    id,
    `communications: ${title}`,
    username,
    start,
    async (on) => {
      const { page, open, signInAs } = on;
      await film({
        ...on,
        as: async (who, path) => {
          await signInAs(who);
          await open(path);
        },
        menu: async () => {
          await page.goto('/dashboard');
          await settle(page);
          const unfold = page.getByRole('button', { name: 'Expand navigation' });
          if (await unfold.isVisible()) await unfold.click();
          const side = page.getByRole('navigation', { name: 'Side navigation' });
          const group = menuEntry(side, { name: 'Forms & Comms' });
          await group.waitFor();
          await group.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await page.waitForTimeout(600);
          return side;
        },
      });
    },
    before
  );
}
