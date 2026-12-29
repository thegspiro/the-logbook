import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 4 — "Answer a Request".
 *
 * Maple Grove has waited four days. Renee takes the request, starts work,
 * emails a saved template and leaves a note for the team. A phone call goes in
 * by hand with a name and a number only, and the scouts, who asked for a day
 * the department cannot do, are declined kindly.
 */

outreachGuide(
  '20-outreach-04-answer',
  'community outreach: answer a request',
  '/events/admin?tab=requests',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const heading = page.getByRole('heading', {
      name: 'Outreach Requests',
      level: 2,
    });
    const article = page.getByRole('article');
    const board = async () => {
      await open('/events/admin?tab=requests');
      await top(heading);
    };

    await top(heading);
    await shot('hook', () => ring(page.getByText('Needs a reply', { exact: true })));
    await shot('list', async () => {
      await beat(2);
      for (const group of ['Needs a reply', 'In progress', 'Scheduled', 'Postponed']) {
        const label = page.getByText(group, { exact: true });
        await centre(page, label);
        await ring(label);
        await beat(0.8);
      }
    });
    await shot('age', async () => {
      await top(heading);
      await ring(page.getByText('4 days ago'));
    });

    await shot('take', async () => {
      await tap(page, page.getByText('Maple Grove Elementary'));
      await settle(page);
      await top(article);
      await beat(0.5);
      await tap(page, article.getByRole('button', { name: 'Take it' }));
      await article.getByRole('button', { name: 'Start working' }).waitFor();
    });
    await shot('start', async () => {
      await beat(1.5);
      await tap(page, article.getByRole('button', { name: 'Start working' }));
      await article.getByRole('button', { name: 'Schedule event' }).waitFor();
    });
    await shot('checklist', () => top(article.getByRole('heading', { name: 'Checklist' })));

    await shot('email', async () => {
      await tap(page, article.getByRole('button', { name: 'Email requester' }));
      await choose(page, article.getByRole('combobox').filter({ hasText: 'Choose a template' }), {
        label: 'A few questions before we visit',
      });
      await beat(1);
      await tap(page, article.getByRole('button', { name: 'Send', exact: true }));
    });
    await shot(
      'comments',
      async () => {
        const box = article.getByRole('textbox', { name: 'Add a comment' });
        await centre(page, box);
        await type(box, 'Bring the small helmets. They have a wide drive for the engine.');
      },
      board
    );

    const dialog = page.getByRole('dialog', { name: 'New request' });
    await shot('phone', async () => {
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'New request' }));
      await dialog.waitFor();
      await ring(dialog.getByRole('combobox', { name: 'How it came in' }));
      await beat(1);
      await type(dialog.getByRole('textbox', { name: 'Requester name' }), 'Bernice Hall');
    });
    await shot('typed', async () => {
      await type(dialog.getByRole('textbox', { name: 'Phone' }), '203-555-0192');
      await choose(page, dialog.getByRole('combobox', { name: 'Type of event' }), { label: 'CPR / First Aid Class' });
      await type(dialog.getByRole('textbox', { name: 'What they asked for' }), 'A CPR class for her church group.');
    });
    await shot(
      'listed',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Add request' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await tap(page, page.getByRole('link', { name: 'Outreach Requests' }).first());
        const added = page.getByText('Bernice Hall').last();
        await added.waitFor();
        await top(heading);
        await ring(added);
      },
      async () => {
        await board();
        await page.getByText('Cub Scout Pack 212').click();
        await settle(page);
        await top(article);
      }
    );

    const decline = page.getByRole('dialog', { name: 'Decline this request?' });
    await shot('decline', async () => {
      await tap(page, article.getByRole('button', { name: 'More' }));
      await tap(page, article.getByRole('button', { name: 'Decline…' }));
      await decline.waitFor();
    });
    await shot('kind', async () => {
      await type(decline.getByRole('textbox'), "We've got a parade that day, and we'd love to have the scouts in May.");
      await beat(3);
      await tap(page, decline.getByRole('button', { name: 'Decline request' }));
      await article.getByText('Declined', { exact: true }).first().waitFor();
    });
  }
);
