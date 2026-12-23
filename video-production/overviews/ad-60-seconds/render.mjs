// Draws the ad; ../../lib/ad.mjs lists the commands.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAd } from '../../lib/ad.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The thumbnail is The Binder at his party, saluting, with the confetti down.
await renderAd(
  { ad: HERE, thumbnailAt: 65.4, scripts: [path.join(HERE, 'story.js')], styles: [path.join(HERE, 'story.css')] },
  process.argv.slice(2)
);
