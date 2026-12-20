import type { Page } from '@playwright/test';

import { choose, tap } from '../../lib/recorder';
import { PREFERRED } from './reimbursement';

/** The seeded Member position's grants (`DEFAULT_POSITIONS["member"]`), which include `finance.request`. */
export const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
  'finance.request',
];

/** An invented one-page PDF, uploaded as the course outline. */
export const OUTLINE = {
  name: 'riverside-emt-course-outline.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from(
    '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
      '2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n' +
      'trailer << /Root 1 0 R >>\n%%EOF\n'
  ),
};

/**
 * Fill the EMT school request on the new-request form. `head` also fills the
 * type, budget year, title and vendor, which the guide does shot by shot.
 */
export async function fillEmtRequest(page: Page, { head }: { head: boolean }): Promise<void> {
  const main = page.getByRole('main');
  const why = 'I start on Engine 2 in the spring. The department needs two more EMTs on that crew.';
  if (head) {
    // The short has seconds for the whole form, so its fields are filled
    // rather than typed, with a tap on each so the viewer sees where.
    await choose(page, main.locator('#requestTypeId'), 'rt-emt');
    await choose(page, main.locator('#fiscalYearId'), 'fy-2027');
    await tap(page, main.locator('#title'));
    await main.locator('#title').fill('EMT-Basic course, spring term');
    await tap(page, main.locator('#vendor'));
    await main.locator('#vendor').fill(PREFERRED);
    await main.locator('#startDate').fill('2027-01-11');
    await main.locator('#endDate').fill('2027-05-07');
    await tap(page, main.locator('#cost-0'));
    await main.locator('#cost-0').fill('1150.00');
    await main.locator('#cost-1').fill('135.00');
    await tap(page, main.locator('#description'));
    await main.locator('#description').fill(why);
    return;
  }
  await main.locator('#startDate').fill('2027-01-11');
  await main.locator('#endDate').fill('2027-05-07');
  await tap(page, main.locator('#cost-0'));
  await main.locator('#cost-0').pressSequentially('1150.00', { delay: 40 });
  await tap(page, main.locator('#cost-1'));
  await main.locator('#cost-1').pressSequentially('135.00', { delay: 40 });
  await tap(page, main.locator('#description'));
  await main.locator('#description').pressSequentially(why, { delay: 18 });
}
