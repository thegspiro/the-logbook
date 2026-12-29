import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 3 — "What the Requester Hears".
 *
 * Colin Mercer's inbox at Fairview School, with the emails the application
 * sent him; then the automatic emails, a new template with the contact and
 * date fields, its days-before trigger, and the status page a requester opens.
 */

outreachGuide(
  '20-outreach-03-emails',
  'community outreach: what the requester hears',
  {
    inbox: ['Colin Mercer · Fairview School', 'scheduled', 'started', 'received'],
  },
  async ({ page, shot, open, top, ring, beat, type, signInAs }) => {
    const pages = page.getByRole('navigation', {
      name: 'Public Requests pages',
    });
    const toEmails = async () => {
      await open('/events/admin?tab=settings');
      await page.getByRole('button', { name: 'Public Requests', exact: true }).click();
      await settle(page);
    };

    await shot('hook', async () => {
      await beat(5);
      await tap(page, page.getByRole('button', { name: /Submitted/ }));
    });
    await shot(
      'posted',
      async () => {
        await tap(page, page.getByRole('button', { name: /In Progress/ }));
        await beat(2);
        await tap(page, page.getByRole('button', { name: /Scheduled/ }));
      },
      async () => {
        await toEmails();
        await top(pages);
      }
    );

    await shot('automatic', async () => {
      await tap(page, pages.getByRole('button', { name: 'Emails' }));
      await top(pages);
      await beat(1.5);
      await ring(page.getByRole('switch', { name: 'New request submitted' }));
      await beat(1.5);
      await ring(page.getByRole('switch', { name: 'Request work started' }));
    });
    await shot('stages', async () => {
      for (const name of [
        'Request scheduled',
        'Request postponed',
        'Request declined',
        'Request cancelled',
        'Event completed',
      ]) {
        await ring(page.getByRole('switch', { name }));
        await beat(0.6);
      }
      const reminder = page.getByRole('switch', {
        name: 'Days before event reminder',
      });
      await centre(page, reminder);
      await ring(reminder);
    });
    await shot('off', async () => undefined);
    await shot('gap', () => ring(page.getByRole('switch', { name: 'Request scheduled' })));

    const name = page.getByPlaceholder(/Template name/);
    const body = page.getByPlaceholder(/Email body/);
    const when = page.getByRole('combobox', { name: 'Send automatically' });
    await shot('template', async () => {
      await tap(page, page.getByRole('button', { name: 'New Template' }));
      await centre(page, name);
      await type(name, 'What to expect on your station tour');
      await type(page.getByPlaceholder(/Email subject/), 'Your station tour on {{event_date}}');
      await ring(when);
    });
    await shot('fields', async () => {
      await type(
        body,
        'Hello {{contact_name}}, we will see you on {{event_date}}. Please park on Birch Lane and come to the red side door.'
      );
      await ring(body);
    });
    await shot('days', async () => {
      await choose(page, when, { label: 'Days before event reminder' });
      await page.locator('#template-days-before').fill('3');
    });
    await shot('three', async () => {
      await tap(page, page.getByRole('button', { name: 'Save Template' }));
      const saved = page.getByText('What to expect on your station tour', {
        exact: true,
      });
      await saved.waitFor();
      await centre(page, saved);
    });
    await shot(
      'stage',
      async () => {
        await tap(page, page.getByRole('button', { name: 'New Template' }));
        await centre(page, when);
        await beat(1);
        await choose(page, when, { label: 'Request scheduled' });
      },
      async () => {
        await open('/events/admin?tab=requests');
        await page.getByText('Fairview School').click();
        await settle(page);
        await page.getByRole('button', { name: 'Email status link' }).scrollIntoViewIfNeeded();
      }
    );

    let link = '';
    await shot(
      'status',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Email status link' }));
        await page.getByRole('dialog').waitFor();
      },
      async () => {
        const id = page.url().split('/').pop() ?? '';
        link = await page.evaluate(async (request) => {
          const answer = await fetch(`/api/v1/event-requests/${request}`);
          return ((await answer.json()) as { status_token: string }).status_token;
        }, id);
        await signInAs(null);
        await page.goto(`/event-request/status/${link}`);
        await settle(page);
      }
    );
    await shot('page', async () => {
      await beat(1);
      const cancel = page.getByRole('button', { name: /cancel/i }).first();
      await cancel.scrollIntoViewIfNeeded();
      await ring(cancel);
    });
  }
);
