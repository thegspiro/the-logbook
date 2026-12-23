import mail from './outreach-mail.json';
import { recordedGuide, type Call, type OnCamera } from './recorded-guide';

/**
 * What the Community Outreach guides (Script 20) share: the invented Oakville
 * department from demo/seed_outreach.py, and Renee Castellanos signed in with
 * the Community Outreach Manager position exactly as a new department gets it.
 */

export const MANAGER = 'rcastellanos';

export type { Call };
export type MailKey = keyof typeof mail;
export type Outreach = OnCamera<MailKey>;

export function outreachGuide(
  id: string,
  title: string,
  start: string | { inbox: [string, ...MailKey[]] },
  film: (on: Outreach) => Promise<void>,
  /** Puts the department in the state the episode opens on. Runs only when recording. */
  before?: (call: Call) => Promise<unknown>
): void {
  recordedGuide({ id, title, who: MANAGER, start, mail, film, before });
}
