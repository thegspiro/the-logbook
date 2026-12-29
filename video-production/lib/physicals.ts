import type { Locator, Page } from '@playwright/test';

import mail from './physicals-mail.json';
import { recordedGuide, type Call, type OnCamera } from './recorded-guide';
import { settle } from './recorder';

/**
 * What the Physicals Coordinator guides (Script 21) share: the invented
 * Oakville department from demo/seed_physicals.py, and Morgan Ellis signed in
 * with the built-in Physicals Coordinator position exactly as a new department
 * gets it.
 */

export const COORDINATOR = 'mellis';
/** The other coordinator, who checks Morgan's own physical. */
export const BACKUP = 'pnair';
export const IT_MANAGER = 'rkeane';
export const CHIEF = 'hmarsh';

export const TAB = '/medical-screening?tab=';

export type MailKey = keyof typeof mail;
export type Physicals = OnCamera<MailKey>;

export function physicalsGuide(
  id: string,
  title: string,
  start: string,
  film: (on: Physicals) => Promise<void>,
  /** Puts the department in the state the episode opens on. Runs only when recording. */
  before?: (call: Call) => Promise<unknown>,
  who = COORDINATOR
): void {
  recordedGuide({ id, title, who, start, mail, film, before });
}

/**
 * A day the department's calendar is `offset` days from the recording's own
 * today, as a date box takes it. With `weekday`, a weekend moves to Monday, as
 * the clinic does (`weekday` in demo/seed_physicals.py).
 */
export async function dayFrom(page: Page, offset: number, { weekday = false } = {}): Promise<string> {
  const now = await page.evaluate(() => Date.now());
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  const past = weekday ? ({ 6: 2, 0: 1 }[day.getUTCDay()] ?? 0) : 0;
  day.setUTCDate(day.getUTCDate() + past);
  return day.toISOString().slice(0, 10);
}

/** Each requirement the department has, as the API lists it. */
interface Requirement {
  id: string;
  name: string;
}

export async function requirement(call: Call, name: string): Promise<Requirement> {
  const all = await call<Requirement[]>('GET', '/medical-screening/requirements');
  const found = all.find((r) => r.name === name);
  if (!found) throw new Error(`the demo department has no requirement called ${name}`);
  return found;
}

/** Narrow the Records tab to one person, whose older visits are past the first page. */
export async function onlyRecordsOf(page: Page, person: string): Promise<void> {
  const filter = page.getByRole('combobox', { name: 'Person', exact: true });
  await filter.locator('option', { hasText: person }).waitFor({ state: 'attached' });
  await filter.selectOption({ label: person });
  await page
    .getByText(new RegExp(`^${person} — `))
    .first()
    .waitFor();
  await settle(page);
}

/** The pencil on somebody's record of `kind` on the Records tab. */
export const pencil = (page: Page, member: string, kind = 'Physical Exam'): Locator =>
  page.getByRole('button', { name: `Edit ${member} ${kind} record`, exact: true }).first();

/** The line under a record's title that says whose it is and when it was. */
export const recordLine = (page: Page, member: string, requirementName = 'Annual Physical'): Locator =>
  page.getByText(new RegExp(`^${member} — ${requirementName}`)).first();

/** Pick an appointment time of half past nine in the morning. */
export async function halfPastNine(dialog: Locator): Promise<void> {
  await dialog.getByLabel('Appointment time hour').selectOption('9');
  await dialog.getByLabel('Appointment time minute').selectOption('30');
  await dialog.getByLabel('Appointment time AM/PM').selectOption('AM');
}

/**
 * The backup coordinator checks Morgan's own physical, so a page Morgan reads
 * as a member is the everyday one and not a warning about them (which is
 * Episode 6's subject).
 */
export const checkMorgansOwn = (meanwhile: Physicals['meanwhile']): Promise<void> =>
  meanwhile(BACKUP, async (call) => {
    const records = await call<{ id: string; user_name: string | null; status: string }[]>(
      'GET',
      '/medical-screening/records?limit=100'
    );
    const own = records.find((r) => r.user_name === 'Morgan Ellis' && r.status === 'pending_review');
    if (!own) throw new Error('Morgan Ellis has no self-recorded physical');
    await call('PUT', `/medical-screening/records/${own.id}`, { status: 'passed' });
  });

/** Everybody a record can be booked for, by name. */
export interface Subjects {
  members: { id: string; name: string }[];
  prospects: { id: string; name: string }[];
}
