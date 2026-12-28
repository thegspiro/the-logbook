import { expect, type Page } from '@playwright/test';

import { tap } from './recorder';

/** The button that ends an administration hub's line of figures, such as "3 need attention". */
export const attentionButton = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: /^\d+ needs? attention$/ });

/** An administration hub's work list, which stays shut until `attentionButton` is pressed. */
export const attentionQueue = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Needs attention' });

/** Press the button on camera, once, and hand back the list it opens. */
export async function openAttention(page: Page) {
  const button = attentionButton(page);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await tap(page, button);
  const queue = attentionQueue(page);
  await expect(queue).toBeVisible();
  return queue;
}
