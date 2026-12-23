// Draws the ad; ../../lib/ad.mjs lists the commands.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAd } from '../../lib/ad.mjs';

// The thumbnail is the logo scene settled, with its line showing, between two beats.
await renderAd({ ad: path.dirname(fileURLToPath(import.meta.url)), thumbnailAt: 14.6 }, process.argv.slice(2));
