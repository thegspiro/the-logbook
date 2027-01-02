/**
 * The paper setup checklist is a static file, so nothing else notices when the
 * setup wizard gains or renames a step, or when the file stops being served.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETUP_CHECKLIST_PDF_PATH } from './constants/config';
import { ONBOARDING_STEPS } from './modules/onboarding/config/steps';

const frontend = resolve(__dirname, '..');

describe('the paper setup checklist', () => {
  it('is in public/ at the path the app links to', () => {
    expect(existsSync(resolve(frontend, 'public', SETUP_CHECKLIST_PDF_PATH.slice(1)))).toBe(true);
  });

  it('lists the setup wizard steps by name, in order', () => {
    const html = readFileSync(resolve(frontend, '../docs/print/department-setup-checklist.html'), 'utf8');
    const part = html.split('<span>Part 3</span>')[1]?.split('</section>')[0] ?? '';
    const steps = [...part.matchAll(/<b>(.*?)<\/b>/g)].map((match) => (match[1] ?? '').replace('&amp;', '&'));

    expect(steps).toEqual(ONBOARDING_STEPS.map((step) => step.name));
  });

  it('is never answered with the app shell by the service worker', () => {
    const config = readFileSync(resolve(frontend, 'vite.config.ts'), 'utf8');
    const denylist = /navigateFallbackDenylist:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? '';

    expect(denylist).toContain('/\\.pdf$/');
  });
});
