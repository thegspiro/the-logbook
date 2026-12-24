import { COORDINATOR, IT_MANAGER, TAB, checkMorgansOwn, physicalsGuide, recordLine } from '../../lib/physicals';
import { desk } from '../../lib/physicals-scenes';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 12 — "Your Weekly, Monthly and Yearly
 * Routine".
 *
 * The screens from the rest of the series, in the order the year asks for
 * them, and the desk from Episode 1 with the folder gone.
 */

physicalsGuide(
  '21-physicals-12-routine',
  'physicals coordinator: your weekly, monthly and yearly routine',
  `${TAB}records`,
  async ({ page, shot, open, scene, top, ring, beat, signInAs, meanwhile }) => {
    await shot('hook', () => beat(0.1));
    await shot('badge', async () => {
      await beat(1.5);
      await ring(page.getByText('Self-recorded').first());
    });
    await shot(
      'visits',
      async () => {
        await beat(1.5);
        await ring(recordLine(page, 'Sam Reyes'));
        await beat(2);
        await ring(recordLine(page, 'Frank Dubois'));
        await beat(2);
        await ring(recordLine(page, 'Erin Walsh'));
      },
      async () => {
        await open(`${TAB}compliance`);
        await top(page.getByRole('heading', { name: 'Department compliance' }), 90);
      }
    );
    await shot('overdue', async () => {
      await beat(1);
      await choose(page, page.getByRole('combobox', { name: 'Show' }), 'not_compliant');
      await settle(page);
    });
    await shot(
      'sixty',
      () =>
        top(
          page.getByRole('heading', {
            name: 'Screenings Expiring Within 60 Days',
          }),
          60
        ),
      () => open(`${TAB}requirements`)
    );
    await shot(
      'rules',
      async () => {
        await beat(3.5);
        await tap(page, page.getByRole('button', { name: 'Edit Annual Physical' }));
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        const grace = dialog.getByRole('spinbutton', { name: /^Grace Period/ });
        await centre(page, grace);
        await ring(grace);
        await beat(1.2);
        await ring();
        const required = dialog.getByRole('checkbox', {
          name: 'Required for duty',
        });
        await centre(page, required);
        await ring(required.locator('xpath=ancestor::label'));
      },
      async () => {
        await checkMorgansOwn(meanwhile);
        await open('/medical-screening/info');
      }
    );
    await shot(
      'page',
      async () => {
        await beat(1.5);
        await ring(page.getByRole('link', { name: '(203) 555-0177' }));
      },
      async () => {
        await signInAs(IT_MANAGER);
        await open('/settings/roles');
        await centre(
          page,
          page.getByRole('heading', {
            name: 'Physicals Coordinator',
            exact: true,
            level: 2,
          })
        );
      }
    );
    await shot(
      'holders',
      async () => {
        await beat(1);
        await ring(
          page.getByRole('heading', {
            name: 'Physicals Coordinator',
            exact: true,
            level: 2,
          })
        );
      },
      () => scene(desk({ folder: false }))
    );
    await shot(
      'handover',
      () => beat(0.1),
      async () => {
        await signInAs(COORDINATOR);
        await open(`${TAB}compliance`);
      }
    );
    await shot('thanks', () => beat(0.1));
  }
);
