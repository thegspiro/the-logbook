import { outreachGuide } from '../../lib/outreach';
import { centre, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 11 — "Hear Back".
 *
 * Opens with no feedback form chosen, so Renee can create the starter one.
 * Marion Feld's completed email, the form a requester fills in, and then a
 * two-star answer from Birchwood School, followed up.
 */

interface Settings {
  request_pipeline: Record<string, unknown>;
}

outreachGuide(
  '20-outreach-11-feedback',
  'community outreach: hear back',
  '/events/admin?tab=settings',
  async ({ page, shot, open, inbox, top, ring, beat, type, signInAs }) => {
    const pages = page.getByRole('navigation', {
      name: 'Public Requests pages',
    });
    const section = page.getByText('Feedback From Requesters', { exact: true });
    const starter = page.getByRole('button', {
      name: /starter feedback form/i,
    });

    await shot('hook', async () => {
      await beat(5);
      await top(page.getByRole('button', { name: 'Public Requests', exact: true }), 150);
    });
    await shot('find', async () => {
      await tap(page, page.getByRole('button', { name: 'Public Requests', exact: true }));
      await settle(page);
      await tap(page, pages.getByRole('button', { name: 'Handling' }));
      await top(section, 200);
      await ring(section);
    });
    await shot(
      'create',
      async () => {
        await tap(page, starter);
        await starter.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await inbox('Marion Feld · Birchwood School', 'completed');
      }
    );
    await shot(
      'runs',
      async () => undefined,
      async () => {
        await open('/events/admin?tab=requests');
        const token = await page.evaluate(async () => {
          const answer = await fetch('/api/v1/event-requests?status=completed');
          const rows = (await answer.json()) as
            { id: string; organization_name: string }[] | { items: { id: string; organization_name: string }[] };
          const row = (Array.isArray(rows) ? rows : rows.items).find(
            (r) => r.organization_name === 'Little Acorns Preschool'
          );
          const request = await fetch(`/api/v1/event-requests/${row?.id ?? ''}`);
          return ((await request.json()) as { status_token: string }).status_token;
        });
        await signInAs(null);
        await page.goto(`/event-request/status/${token}`);
        await settle(page);
        await page
          .getByText('How did the visit go?')
          .first()
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'reminder',
      async () => undefined,
      async () => {
        await signInAs('rcastellanos');
        await open('/events/admin?tab=requests&view=feedback');
        await top(page.getByRole('heading', { name: 'Outreach Requests', level: 2 }));
      }
    );

    const low = page.getByRole('link', { name: /Birchwood School/ });
    await shot('read', async () => {
      await beat(3);
      await ring(low);
    });
    const note = page.getByRole('textbox', { name: /What was done/ });
    await shot('follow', async () => {
      await tap(page, low);
      await note.waitFor();
      await centre(page, note);
      await ring(page.getByText('Not yet followed up'));
    });
    await shot('write', async () => {
      await type(note, 'Called Marion and said sorry. We are bringing a microphone in March.');
      await beat(0.5);
      await tap(page, page.getByRole('button', { name: 'Mark followed up' }));
      await page.getByText('Not yet followed up').waitFor({ state: 'hidden' });
    });
    await shot('teacher', async () => undefined);
  },
  async (call) => {
    const past = await call<{ id: string; title: string }[]>('GET', '/events?limit=200');
    const tour = past.find((event) => event.title.includes('Little Acorns'));
    if (!tour) throw new Error('the demo department has no Little Acorns tour');
    await call('POST', `/events/${tour.id}/finalize-attendance`, {});
    const { request_pipeline } = await call<Settings>('GET', '/events/settings');
    await call('PATCH', '/events/settings', {
      request_pipeline: {
        ...request_pipeline,
        feedback_form_id: null,
        feedback_rating_field_id: null,
      },
    });
  }
);
