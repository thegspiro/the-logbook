import { test } from '@playwright/test';

import { SCALE, ZONE, prepare, recordShots } from '../../lib/recorder';
import { type Card, showCard } from '../01-install-04-verify/cards';

/**
 * Training Officer, Part 2 — the wrap-up, as title cards on a landscape
 * tablet: what Part 2 covered, and which series to watch next. The series
 * names are the ones the finished videos carry in their shots.json.
 */

const SCREEN = { width: 1180, height: 820 };

const DONE: Card = {
  kicker: 'Training Officer, Part 2',
  title: 'Keeping the department ready',
  rows: [
    { label: 'Tracking', text: 'Requirements, hours and certifications, per member' },
    { label: 'Reminders', text: 'Expirations and monthly emails, sent for you' },
    { label: 'Reporting', text: 'Compliance reports for the chief, an insurer or the state' },
  ],
};

const SKILLS: Card = {
  kicker: 'Watch next',
  title: 'Skills Testing',
  rows: [
    { label: 'For', text: 'Skill sheets, NREMT-style evaluations, department checkoffs' },
    { label: 'Goes deeper', text: 'Signatures, who sees a result, voiding, practice tests' },
  ],
};

const RECRUIT: Card = {
  kicker: 'Watch next',
  title: 'Running a recruit school',
  rows: [
    { label: 'The pipeline', text: 'Building a Training Pipeline' },
    { label: 'The schedule', text: 'Multi-Class Courses & Cohorts' },
  ],
};

const MEMBER: Card = {
  kicker: 'Watch next',
  title: 'The other side: the Member Guide',
  rows: [
    { label: 'Events', text: 'Replying, and checking in' },
    { label: 'Training', text: 'Their own requirements and records' },
    { label: 'Schedule', text: 'Shifts, and signing up for open ones' },
  ],
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-06-wrap-up', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await showCard(page, DONE);

  await recordShots(page, '16-training-06-wrap-up', async (shot) => {
    await shot('ready', () => page.waitForTimeout(800));
    await shot('both', () => page.waitForTimeout(600));
    await shot('skills', () => showCard(page, SKILLS));
    await shot('recruit', () => showCard(page, RECRUIT));
    await shot('member', () => showCard(page, MEMBER));
  });
});
