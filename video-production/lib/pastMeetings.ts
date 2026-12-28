import type { Page, Route } from '@playwright/test';

/**
 * Elections › Past Meetings for the mocked guides: imported meetings waiting
 * for a secretary to confirm who was there (backend/app/api/v1/endpoints/past_meetings.py).
 * `/api/v1/past-meetings/pending-count` drives the yellow notice on every
 * Elections page.
 */

export interface PastMember {
  id: string;
  name: string;
  /** What the import found on this member's rows. */
  present: boolean;
}

export interface PastMeetings {
  /** Calendar dates still to confirm, newest first. */
  pending: string[];
  members: PastMember[];
  /** How the minutes write a member whose name no account carries exactly. */
  unclear?: { text: string; id: string };
  confirmed: { date: string; roll: unknown }[];
}

/** The second Monday of each of the last `count` whole months, newest first. */
export function businessMeetingDates(today: string, count: number): string[] {
  const [year = 0, month = 0] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const first = new Date(Date.UTC(year, month - 2 - i, 1));
    const monday = 1 + ((8 - first.getUTCDay()) % 7);
    first.setUTCDate(monday + 7);
    return first.toISOString().slice(0, 10);
  });
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Answer the past-meeting endpoints from `past`. Anything else asked of them is left to the guide's own routes. */
export async function mockPastMeetings(page: Page, past: PastMeetings): Promise<void> {
  const summary = (date: string, state = 'pending') => ({
    id: `past-${date}`,
    title: 'Business Meeting',
    meeting_type: 'business',
    meeting_date: date,
    state,
    present: past.members.filter((m) => m.present).length,
    recorded: past.members.length,
    imported: true,
    confirmed_by_name: null,
    confirmed_at: null,
  });
  await page.route(
    (url) => url.pathname === '/api/v1/past-meetings' || url.pathname.startsWith('/api/v1/past-meetings/'),
    (route) => {
      const request = route.request();
      const method = request.method();
      const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/past-meetings\/?/, '');
      const [id = '', action] = path.split('/');
      const date = past.pending.find((d) => `past-${d}` === id);
      if (method === 'GET' && path === 'pending-count') return json(route, { pending: past.pending.length });
      if (method === 'GET' && path === '') {
        return json(route, {
          meetings: past.pending.map((d) => summary(d)),
          total: past.pending.length,
          counts: { pending: past.pending.length, confirmed: past.confirmed.length, dismissed: 0 },
        });
      }
      if (!date) return route.fallback();
      if (method === 'GET' && !action) {
        return json(route, {
          ...summary(date),
          members: past.members.map((m) => ({
            user_id: m.id,
            name: m.name,
            present: m.present,
            excused: false,
            excused_reason: null,
            joined_after: false,
            excused_by_request: false,
          })),
          may_excuse_self: false,
          approved: false,
        });
      }
      if (method === 'POST' && action === 'match-names') {
        const { text } = request.postDataJSON() as { text: string };
        const names = text
          .split('\n')
          .map((n) => n.trim())
          .filter(Boolean);
        return json(route, {
          names: names.map((name) => {
            const found = past.members.find((m) => m.name === name);
            const close = past.members.find((m) => name === past.unclear?.text && m.id === past.unclear.id);
            return {
              text: name,
              match: found ? { user_id: found.id, name: found.name } : null,
              candidates: close ? [{ user_id: close.id, name: close.name }] : [],
            };
          }),
        });
      }
      if (method === 'POST' && action === 'confirm') {
        past.confirmed.push({ date, roll: request.postDataJSON() });
        past.pending.splice(past.pending.indexOf(date), 1);
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    }
  );
}
