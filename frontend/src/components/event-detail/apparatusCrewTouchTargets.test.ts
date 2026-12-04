/**
 * App review B2 pass 8, AP2-29: the crew boards' seat buttons reach the 44px
 * touch minimum on a phone or touch screen.
 *
 * Take, Assign, Request, Clear and Leave on a seat are hand-rolled class
 * strings (`px-2.5 py-1.5 text-xs`), about 30px tall, and the other nights in
 * a run are badge links of about 20px. These are the controls a member taps
 * on a phone at the station. jsdom has no layout, so this reads the source for
 * the variant that produces the height, as the other touch-target tests do.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILES = [
  'components/event-detail/EventApparatusCrewCard.tsx',
  'components/event-detail/VolunteerSeatBoard.tsx',
  'pages/scheduling/CrewBoardSlot.tsx',
];

const source = (file: string): string => readFileSync(join(__dirname, '..', '..', file), 'utf8');

const handRolledSeatButtons = (text: string): string[] =>
  [...text.matchAll(/<button\b[\s\S]{0,400}?className="([^"]*)"/g)]
    .map((m) => m[1] ?? '')
    .filter((classes) => classes.includes('px-2.5 py-1.5 text-xs'));

describe('apparatus crew boards — touch targets', () => {
  it.each(FILES)('%s sizes every seat button for touch', (file) => {
    const buttons = handRolledSeatButtons(source(file));
    expect(buttons.length).toBeGreaterThan(0);
    for (const classes of buttons) {
      expect(classes).toContain('touch:min-h-11');
    }
  });

  it('sizes the other-nights links for touch', () => {
    const nav = source(FILES[0] ?? '');
    const links = nav.slice(nav.indexOf('aria-label="Other nights in this run"'), nav.indexOf('</nav>'));
    expect(links).toContain('<Link');
    expect(links).toContain('touch-target-phone');
  });
});
