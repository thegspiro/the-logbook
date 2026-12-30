import { centre, choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 13 — "Plan a Whole-Department Issue".
 *
 * Winter jackets for everybody: who has one, which sizes are short, the plan
 * saved, and the two buttons that must be pressed once.
 */
quartermasterGuide(
  '22-quartermaster-13-plan',
  'plan a whole-department issue',
  '/inventory/admin/impact-planner',
  async ({ page, shot, top, ring, beat, type, hub }) => {
    const pick = (name: string) => page.getByRole('combobox', { name });
    const planner = page.getByRole('heading', {
      name: 'Impact Planner',
      level: 2,
    });

    await hub('/inventory/admin/impact-planner', planner);
    await shot('hook', () => beat(1));
    await shot('who', async () => {
      await beat(1.5);
      await ring(
        page.getByRole('checkbox', { name: 'Active' }).first().locator('xpath=ancestor::*[count(.//input)>3][1]')
      );
    });
    await shot('three', async () => {
      await centre(page, pick('Already has item in category'));
      await beat(1);
      await choose(page, pick('Already has item in category'), { label: 'Jackets' });
      await ring(pick('Already has item in category'));
      await beat(3.5);
      await choose(page, pick('Size needed'), { label: 'Jacket' });
      await ring(pick('Size needed'));
      await beat(3);
      await choose(page, pick('Net against on-hand stock'), { label: 'Jackets' });
      await ring(pick('Net against on-hand stock'));
      await beat(3);
      await ring(null);
      await tap(page, page.getByRole('button', { name: 'Analyze Impact' }));
      await page.getByText('Members matched').waitFor();
      await settle(page);
    });
    await shot('answer', async () => {
      await top(page.getByText('Members matched'), 150);
      await beat(5);
      await ring(page.getByRole('heading', { name: /Sizes to purchase/ }).locator('xpath=../..'));
    });
    await shot('missing', async () => {
      const ask = page.getByRole('button', { name: 'Request sizes' });
      await centre(page, ask);
      await ring(page.getByText('Missing size info').first().locator('xpath=..'));
      await beat(3);
      await ring(null);
      await tap(page, ask);
      await settle(page);
    });
    await shot('save', async () => {
      await ring(page.getByRole('button', { name: /PDF/ }));
      await centre(page, page.getByRole('button', { name: /PDF/ }));
      await beat(2);
      await ring(null);
      await top(planner);
      await tap(page, page.getByRole('button', { name: 'Save current filters as a plan' }));
      await type(page.getByPlaceholder('Plan name'), 'Winter jackets');
      await tap(page, page.getByRole('button', { name: 'Save plan' }));
      await settle(page);
    });
    const issue = page.getByRole('button', { name: 'Issue on-hand stock' });
    const order = page.getByRole('button', { name: /Create reorder request/ });
    await shot('issue', async () => {
      await centre(page, issue);
      await ring(issue);
      await beat(3.5);
      await ring(order);
    });
    await shot('once', async () => {
      await ring(null);
      await tap(page, issue);
      await page.getByRole('dialog').last().waitFor();
    });
  }
);
