import { expect, type Locator, type Page } from '@playwright/test';

import { settle, tap } from './recorder';
import { recordedGuide, type Call, type Recorded } from './recorded';

/**
 * What the Knowledge and Skills Tests guides (Script 27) share: the invented
 * Oakville training program from demo/seed_testing.py, and the few moves its
 * test screens need.
 */

/** Captain Renee Castillo, the training officer. */
export const OFFICER = 'rcastillo';
/** Theo Marsh, the recruit whose program the tests belong to. */
export const RECRUIT = 'tmarsh';
/** Engineer Walt Brennan, an ordinary member who examines on a phone. */
export const EXAMINER = 'wbrennan';

export interface Testing extends Recorded {
  /** Load a page of Training Administration scrolled past its area cards, to `heading`. Off camera. */
  hub: (tab: string, heading: Locator) => Promise<void>;
  /** The recruit's own progress through the program, reached from My Training. Off camera. */
  program: () => Promise<void>;
  /** Let the stopwatch of the step called `label` run on, so a tap right after stops it at `seconds`. Off camera. */
  runTo: (label: string, seconds: number) => Promise<void>;
  /** Press a mark on the scoring screen for the step called `label`. */
  mark: (label: string, button: string) => Promise<void>;
}

/** The scoring screen's card for the step called `label`. */
export function step(page: Page, label: string): Locator {
  return page.locator('main div.border-b.pb-4, div.border-b.pb-4').filter({ hasText: label }).last();
}

/** The multiple-choice answer called `text`, on the test being taken. */
export async function pickAnswer(page: Page, question: Locator, text: string): Promise<void> {
  await tap(page, question.locator('label').filter({ hasText: text }).first());
}

/** Tick the box in the rules a member sees before a knowledge test. The button it returns starts the test. */
export async function agreeToRules(page: Page): Promise<Locator> {
  const rules = page.getByRole('dialog', { name: /^Before you start/ });
  await rules.waitFor();
  await page.waitForTimeout(2500);
  await tap(page, rules.getByRole('checkbox', { name: /one sitting/ }));
  return rules.getByRole('button', { name: 'Start the test' });
}

/**
 * The builder's select called `name`. Its label wraps it, so the label's own
 * text runs on into the options and cannot be matched whole.
 */
export function builderSelect(page: Page, scope: Locator, name: string): Locator {
  return scope
    .locator('label')
    .filter({ has: page.locator('span.form-label').getByText(name, { exact: true }) })
    .locator('select');
}

export function testingGuide(
  id: string,
  title: string,
  username: string,
  start: string,
  film: (on: Testing) => Promise<void>,
  options: { before?: (call: Call) => Promise<unknown>; screen?: { width: number; height: number } } = {}
): void {
  recordedGuide(
    id,
    `tests: ${title}`,
    username,
    start,
    async (on) => {
      const { page, open, top } = on;
      await film({
        ...on,
        hub: async (tab, heading) => {
          await open(`/training/admin?page=evaluations&tab=${tab}`);
          await heading.waitFor();
          await settle(page);
          await top(heading);
        },
        program: async () => {
          await open('/training/my-training');
          await page.getByRole('button', { name: /^View full progress/ }).click();
          await page.getByText('Phase 1: Ground Ladders').waitFor();
          await settle(page);
        },
        runTo: async (label, seconds) => {
          const reading = async () => {
            const [, minutes = '0', rest = '0'] = /(\d+):(\d\d)/.exec(await step(page, label).innerText()) ?? [];
            return Number(minutes) * 60 + Number(rest);
          };
          await on.later(seconds - 2 - (await reading()));
          // A jump leaves the stopwatch anywhere within its second, and the tap
          // that stops it takes about one second to land. Half a second after a
          // tick, that is the middle of the second wanted, not its edge.
          await expect.poll(reading, { intervals: [50] }).toBe(seconds - 1);
          await page.waitForTimeout(500);
        },
        mark: (label, button) => tap(page, step(page, label).getByRole('button', { name: button, exact: true })),
      });
    },
    options.before,
    options.screen
  );
}
