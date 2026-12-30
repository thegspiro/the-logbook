// Draws one of the shorts; ../../lib/ad.mjs lists the commands. The first argument is
// the short's folder: node render.mjs binder-1-hours frames tall
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAd } from '../../lib/ad.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STORY = path.join(HERE, '..', 'ad-60-seconds');
const [short, ...command] = process.argv.slice(2);
if (!short || command[1] === 'wide') throw new Error('usage: node render.mjs <short> still|frames tall …');

await renderAd(
  {
    ad: path.join(HERE, short),
    thumbnailAt: 0,
    scripts: [path.join(STORY, 'story.js'), path.join(HERE, 'shorts.js')],
    styles: [path.join(STORY, 'story.css')],
  },
  command
);
