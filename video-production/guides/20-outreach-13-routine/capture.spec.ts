import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 13 — "Your Weekly, Monthly and Yearly Routine".
 *
 * A walk back over the screens of the series, in the order somebody would open
 * them, ending with last year's open house and a new default coordinator.
 */

outreachGuide(
  '20-outreach-13-routine',
  'community outreach: your weekly, monthly and yearly routine',
  '/events/admin?tab=overview',
  async ({ page, shot, open, top, ring, beat }) => {
    const pages = page.getByRole('navigation', {
      name: 'Public Requests pages',
    });
    const publicRequests = async (name: string) => {
      await open('/events/admin?tab=settings');
      await page.getByRole('button', { name: 'Public Requests', exact: true }).click();
      await settle(page);
      await pages.getByRole('button', { name }).click();
      await settle(page);
      await top(pages);
    };

    await shot('hook', () => top(page.getByRole('heading', { name: 'Overview', level: 2 })));
    await shot('weekly', () => top(page.getByRole('heading', { name: 'Needs attention', level: 2 }).last()));
    await shot('cards', async () => {
      for (const name of ['Waiting for a reply', 'Short of people', 'Waiting to be closed out']) {
        await ring(page.getByRole('region', { name }));
        await beat(1.6);
      }
    });
    await shot(
      'fifteen',
      async () => undefined,
      async () => {
        await open('/events/admin?tab=requests&view=feedback');
        await top(page.getByRole('heading', { name: 'Outreach Requests', level: 2 }));
      }
    );

    await shot(
      'monthly',
      async () => {
        await beat(3);
        await ring(page.getByRole('link', { name: /Birchwood School/ }));
      },
      async () => {
        await open('/events/admin?tab=crr_activities');
        await top(page.getByRole('heading', { name: 'CRR Activities', level: 2 }));
      }
    );
    await shot(
      'logged',
      async () => undefined,
      async () => {
        await open('/events/admin?tab=community');
        await page
          .getByRole('region', { name: 'Goals for 2026' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'goals',
      async () => {
        await ring(page.getByRole('region', { name: 'Goals for 2026' }));
        await beat(2);
        await ring(null);
        const print = page.getByRole('link', { name: /Print summary/ });
        await centre(page, print);
        await ring(print);
      },
      async () => {
        await open('/events/admin?tab=settings');
        await page.getByRole('button', { name: 'Outreach Goals' }).click();
        await settle(page);
        await top(page.getByRole('heading', { name: 'Outreach goals' }));
      }
    );

    await shot(
      'yearly',
      () => tap(page, page.getByRole('group', { name: 'Year' }).getByRole('button', { name: '2027' })),
      () => publicRequests('Types & roles')
    );
    await shot(
      'offer',
      async () => undefined,
      () => publicRequests('Emails')
    );
    await shot(
      'emails',
      async () => {
        const template = page.getByText('A few questions before we visit', {
          exact: true,
        });
        await centre(page, template);
        await ring(template);
      },
      async () => {
        await open('/events/admin?tab=past_events');
        await page.getByText('Fire Safety Demo — Oakville Elementary').first().scrollIntoViewIfNeeded();
      }
    );
    await shot(
      'october',
      async () => undefined,
      async () => {
        await page.getByText('Open house', { exact: true }).first().click();
        await settle(page);
        await page.getByRole('tab', { name: 'Staffing & outreach' }).click();
        await settle(page);
        await page
          .getByRole('region', { name: 'How it went' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );

    await shot(
      'handover',
      async () => undefined,
      () => publicRequests('Handling')
    );
    await shot('coordinator', async () => {
      const select = page.getByRole('combobox').filter({ hasText: 'No default (manually assign)' });
      await choose(page, select, { label: 'Joanna Pruitt — Firefighter' });
    });
    await shot('thanks', async () => undefined);
  }
);
