import { outreachGuide } from '../../lib/outreach';
import { centre, choose, decoyQr, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 2 — "Open the Door to Requests".
 *
 * Opens on a department that does not take public requests yet. Renee switches
 * them on, gives a station tour its roles, puts herself down as the default
 * coordinator and generates the request form. Publishing it takes a different
 * member, because her position has no Forms permission: Grace Tanaka, who
 * looks after Forms, does it from Forms.
 */

outreachGuide(
  '20-outreach-02-requests-open',
  'community outreach: open the door to requests',
  '/events/admin?tab=requests',
  async ({ page, shot, open, top, ring, beat, signInAs }) => {
    const pages = page.getByRole('navigation', {
      name: 'Public Requests pages',
    });

    await shot('hook', () => top(page.getByRole('heading', { name: 'Outreach Requests', level: 2 })));
    await shot('settings', async () => {
      await tap(page, page.getByRole('tab', { name: 'Settings', exact: true }).first());
      await settle(page);
    });

    const accept = page.getByRole('switch', {
      name: 'Accept public event requests',
    });
    await shot('accept', async () => {
      await tap(page, page.getByRole('button', { name: 'Public Requests', exact: true }));
      await settle(page);
      await top(pages);
      await tap(page, accept);
    });

    await shot('types', async () => {
      await tap(page, pages.getByRole('button', { name: 'Types & roles' }));
      await top(pages);
    });
    const tour = page.getByRole('group', {
      name: 'Roles a Station Tour usually needs',
    });
    await shot('roles', async () => {
      await tap(
        page,
        page.getByRole('button', {
          name: 'Set the roles a Station Tour usually needs',
        })
      );
      await centre(page, tour);
      await beat(2);
      await tour.getByLabel('How many for role 1').fill('2');
    });
    await shot('essential', () => ring(tour.getByText('Essential', { exact: true }).first()));
    await shot('later', async () => {
      await tap(page, tour.getByRole('button', { name: 'Save roles' }));
      await page.getByText(/Usually needs 2 × Tour Guide/).waitFor();
    });

    await shot('coordinator', async () => {
      await tap(page, pages.getByRole('button', { name: 'Handling' }));
      await top(pages);
      const select = page.getByRole('combobox').filter({ hasText: 'No default (manually assign)' });
      await choose(page, select, { label: 'Renee Castellanos — Firefighter' });
    });
    await shot('lead', async () => {
      await tap(page, pages.getByRole('button', { name: 'Overview' }));
      await top(pages);
      await ring(page.getByRole('spinbutton', { name: 'Minimum Lead Time' }));
    });

    await shot('form', async () => {
      await tap(page, pages.getByRole('button', { name: 'Request form' }));
      await top(pages);
      await tap(page, page.getByRole('button', { name: 'Generate Event Request Form' }));
      await page.getByText('Request a Public Event').waitFor();
    });
    await shot(
      'draft',
      () => ring(page.getByText('This form must be published before it can accept submissions.')),
      async () => {
        await signInAs('gtanaka');
        await open('/forms');
      }
    );
    await shot('publish', async () => {
      await beat(5);
      await tap(page, page.getByRole('button', { name: 'Publish Form' }));
      await page.getByRole('button', { name: 'Unpublish' }).first().waitFor();
    });
    await shot('share', async () => {
      await tap(page, page.getByRole('button', { name: 'Share' }).first());
      const dialog = page.getByRole('dialog');
      await decoyQr(
        dialog
          .locator('div')
          .filter({
            has: page.locator('> svg > path[shape-rendering="crispEdges"]'),
          })
          .last()
      );
      await beat(1);
      await tap(page, dialog.getByRole('button', { name: /copy/i }).first());
    });
  },
  (call) =>
    call('PATCH', '/events/settings', {
      request_pipeline: { accept_public_requests: false },
    })
);
