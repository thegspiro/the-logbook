import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { scene } from './history-art.cjs';
import { VIDEO_ROOT, centre, choose, settle, tap } from './recorder';
import { recordedGuide, type Call, type Recorded } from './recorded';
import { WEBSITE } from './replay';

/**
 * What the Historian's Guide (Script 18) shares: the invented Oakville archive
 * from demo/seed_history.py, seen by its historian, and the desk the old
 * photographs and papers come from (history-art.cjs).
 */

/** June Abernathy, the historian. */
export const HISTORIAN = 'jabernathy';
/** Gloria Banks and Omar Vega, the two on the clearance list. */
export const CHIEF = 'gbanks';
export const PRESIDENT = 'ovega';
/** Priya Shah, who runs the department's settings. */
export const ADMINISTRATOR = 'pshah';
/** Cody Ferris, an ordinary member. */
export const MEMBER = 'cferris';

/** What each list calls the text of its records, for finding one by it. */
interface Listed {
  id: string;
  display_name?: string;
  title?: string;
  name?: string;
}

export interface Archive extends Recorded {
  /** Show something on the historian's desk: a scene from history-art.cjs. Off camera. */
  desk: (name: string) => Promise<void>;
  /** Open the record called `name` from its list, as a viewer would find it. Off camera. */
  record: (list: string, name: string | RegExp) => Promise<void>;
  /** Fill the year boxes of a date that is known only to the year. */
  year: (scope: Locator | Page, label: string, value: string) => Promise<void>;
  /** Find somebody or something in a picker by typing, and choose it. */
  pick: (box: Locator, words: string, choice: string | RegExp) => Promise<void>;
  /** Load a page of the department's website, as a visitor. Off camera. */
  visit: (path: string) => Promise<void>;
  /** Hand files to the page's file button. */
  attach: (button: Locator, files: Attachment[]) => Promise<void>;
}

export type Attachment = string | { name: string; mimeType: string; buffer: Buffer };

/** The drawn photographs and papers, made once for every guide. */
export function paper(name: string): string {
  const folder = join(VIDEO_ROOT, 'build', 'history-art');
  if (!existsSync(join(folder, name))) {
    execFileSync(process.execPath, [join(VIDEO_ROOT, 'lib', 'history-art.cjs'), folder], { stdio: 'inherit' });
  }
  return join(folder, name);
}

/** The archive's record called `name`, for work done behind the scenes. */
export async function find(call: Call, list: string, name: string): Promise<string> {
  const found = await call<{ items: Listed[] }>('GET', `/history/${list}?limit=100`);
  const match = found.items.find((r) => (r.display_name ?? r.title ?? r.name) === name);
  if (!match) throw new Error(`nothing called "${name}" in ${list}`);
  return match.id;
}

export function historianGuide(
  id: string,
  title: string,
  start: string,
  film: (on: Archive) => Promise<void>,
  before?: (call: Call) => Promise<unknown>
): void {
  recordedGuide(
    id,
    `historian: ${title}`,
    HISTORIAN,
    start,
    async (on) => {
      const { page, open, type } = on;
      await film({
        ...on,
        desk: async (name) => {
          await page.route('**/demo-desk', (route) => route.fulfill({ contentType: 'text/html', body: scene(name) }));
          await page.goto('/demo-desk');
          await page.waitForTimeout(600);
          await page.unroute('**/demo-desk');
        },
        record: async (list, name) => {
          await open(`/history/${list}`);
          await page.getByRole('main').getByRole('link', { name }).first().click();
          await page.getByRole('main').getByRole('heading', { level: 1, name }).waitFor();
          await settle(page);
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(300);
        },
        year: async (scope, label, value) => {
          const precision = scope.getByRole('combobox', { name: `${label}: how much is known` });
          if ((await precision.inputValue()) !== 'year') await choose(page, precision, { label: 'Year only' });
          const box = scope.getByRole('textbox', { name: label, exact: true });
          await type(box, value);
          // The box keeps its year when it is left, and is drawn again then.
          await box.blur();
          await page.waitForTimeout(150);
        },
        pick: async (box, words, choice) => {
          await centre(page, box);
          await type(box, words);
          const found = page.getByRole('main').getByRole('button', { name: choice }).first();
          await found.waitFor();
          await tap(page, found);
          await settle(page);
        },
        visit: async (path) => {
          await page.goto(`${WEBSITE}${path}`);
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(500);
        },
        attach: async (button, files) => {
          const chooser = page.waitForEvent('filechooser');
          await tap(page, button);
          await (
            await chooser
          ).setFiles(
            files.map((file) =>
              typeof file === 'string'
                ? {
                    name: basename(file),
                    mimeType: file.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
                    buffer: readFileSync(paper(file)),
                  }
                : file
            )
          );
          await settle(page);
        },
      });
    },
    before
  );
}
