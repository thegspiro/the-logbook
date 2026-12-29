import { centre, choose, settle, tap } from '../../lib/recorder';
import { OFFICER, testingGuide } from '../../lib/testing';

/**
 * Knowledge and Skills Tests, Episode 3 — "Make a Skills Test".
 *
 * The training officer writes the 24-foot ladder raise as a score sheet, one
 * step of each kind, publishes it, and shows the two ways to try it out.
 */

testingGuide(
  '27-testing-03-make-skills-test',
  'make a skills test',
  OFFICER,
  '/training/admin?page=evaluations&tab=templates',
  async ({ page, shot, open, top, ring, beat, type, hub }) => {
    const add = page.getByRole('link', { name: 'New Template' }).or(page.getByRole('button', { name: 'New Template' }));
    const labels = page.getByLabel(/^Criterion Label/);
    const kinds = page.getByLabel('Type', { exact: true });
    const critical = page.getByRole('checkbox', { name: /^Critical/ });
    const label = async (n: number, text: string) => {
      await type(labels.nth(n), text);
    };

    await shot('hook', async () => {
      await beat(1);
      await top(add.first(), 160);
    });
    await shot('name', async () => {
      await beat(2);
      await ring(add.first());
      await beat(1);
      await tap(page, add.first());
      const name = page.getByLabel(/^Template Name/);
      await name.waitFor();
      await settle(page);
      await type(name, '24-Foot Ladder Raise');
      await type(page.getByLabel(/^Category/), 'Fire Suppression');
    });
    await shot('link', async () => {
      const link = page.getByLabel('Linked Training Requirement (optional)');
      await choose(page, link, { label: '24-Foot Ladder Raise' });
      await ring(link);
    });
    await shot('limits', async () => {
      await beat(1);
      await type(page.getByLabel(/^Global Time Limit/), '5');
      await beat(1.5);
      await type(page.getByLabel(/^Passing Percentage/), '80');
    });
    await shot('statement', async () => {
      const section = page.getByLabel('Section name');
      await top(section, 110);
      await type(section, 'Before the raise');
      await label(0, 'Read to the candidate');
      await choose(page, kinds.nth(0), { label: 'Statement' });
      await type(
        page.getByLabel(/^Statement Text/),
        'Raise this ladder to the second-floor window. Tell me what you check as you go.'
      );
    });
    await shot('critical', async () => {
      await tap(page, page.getByRole('button', { name: 'Add Criterion' }));
      await label(1, 'Checks overhead for wires');
      await beat(1.5);
      const box = critical.last();
      await tap(page, box);
      await ring(box.locator('xpath=..'));
    });
    await shot('score', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'Add Section' }));
      const section = page.getByLabel('Section name').nth(1);
      await top(section, 110);
      await type(section, 'The raise');
      await label(2, 'Keeps control of the ladder');
      await choose(page, kinds.nth(2), { label: 'Numeric Score' });
      await type(page.getByLabel(/^Max Points/), '5');
      await ring(page.getByLabel(/^Max Points/));
    });
    await shot('timed', async () => {
      await tap(page, page.getByRole('button', { name: 'Add Criterion' }).nth(1));
      await label(3, 'Ladder in place');
      await choose(page, kinds.nth(3), { label: 'Timed Task' });
      await type(page.getByLabel(/^Time Limit \(sec/), '90');
      await ring(page.getByLabel(/^Time Limit \(sec/));
    });
    await shot(
      'create',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Create Template' }));
        await page.waitForURL((url) => !url.pathname.endsWith('/new'));
        await settle(page);
        await beat(2);
        const publish = page.getByRole('button', { name: 'Publish', exact: true }).first();
        await tap(page, publish);
        const sure = page.getByRole('dialog');
        await sure.waitFor();
        await beat(1);
        await tap(page, sure.getByRole('button', { name: 'Publish', exact: true }));
        await sure.waitFor({ state: 'hidden' });
        await settle(page);
        await top(add.first(), 160);
        await ring(page.getByText('Published', { exact: true }).and(page.locator('span')).first());
      },
      async () => {
        await open('/training/skills-testing/test/new');
        await page.getByRole('button', { name: /24-Foot Ladder Raise/ }).click();
        await settle(page);
        await top(page.getByRole('heading', { name: /1\. Select Template/ }));
      }
    );
    await shot(
      'practice',
      async () => {
        await beat(3);
        const practice = page.getByRole('button', { name: /Practice Run/ });
        await tap(page, practice);
        await ring(practice);
      },
      async () => {
        await hub('templates', add.first());
      }
    );
    await shot('paper', async () => {
      const print = page.getByRole('button', { name: 'Print blank sheet' }).first();
      await centre(page, print);
      await ring(print);
    });
  }
);
