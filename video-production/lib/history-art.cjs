/**
 * The invented Oakville archive as pictures: old photographs, scanned papers,
 * and the desk they lie on. Everything is drawn here, so nothing in the
 * Historian's Guide (Script 18) shows a real person, firehouse or document.
 *
 *   node video-production/lib/history-art.cjs <folder>
 *
 * writes the files demo/seed_history.py uploads. The captures use `scene` for
 * the few shots that happen at a desk and not in the application.
 */
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const W = 1200;
const H = 840;
const LINE = 'stroke="#1c1c1c" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"';

/** The same "random" numbers for the same seed, so a picture never changes between renders. */
function dice(seed) {
  let s = seed;
  return (low = 0, high = 1) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return low + (s / 0x100000000) * (high - low);
  };
}
const rect = (x, y, w, h, fill, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
const at = (x, y, scale, inner) => `<g transform="translate(${x} ${y}) scale(${scale})">${inner}</g>`;

function wheel(x, y, r, spoked) {
  const spokes = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    return `<line x1="${x}" y1="${y}" x2="${x + Math.cos(a) * r * 0.76}" y2="${y + Math.sin(a) * r * 0.76}" stroke="#d9d9d9" stroke-width="5"/>`;
  }).join('');
  return spoked
    ? `<circle cx="${x}" cy="${y}" r="${r}" fill="#262626"/><circle cx="${x}" cy="${y}" r="${r * 0.76}" fill="#777"/>${spokes}<circle cx="${x}" cy="${y}" r="${r * 0.2}" fill="#eee"/>`
    : `<circle cx="${x}" cy="${y}" r="${r}" fill="#202020"/><circle cx="${x}" cy="${y}" r="${r * 0.55}" fill="#e6e6e6"/><circle cx="${x}" cy="${y}" r="${r * 0.22}" fill="#8a8a8a"/>`;
}
const ladder = (x, y, w, rungs = 16) =>
  `<g stroke="#e9e3d6" stroke-width="6"><line x1="${x}" y1="${y}" x2="${x + w}" y2="${y}"/><line x1="${x}" y1="${y + 26}" x2="${x + w}" y2="${y + 26}"/>` +
  Array.from({ length: rungs }, (_, i) => `<line x1="${x + 12 + (i * (w - 24)) / (rungs - 1)}" y1="${y}" x2="${x + 12 + (i * (w - 24)) / (rungs - 1)}" y2="${y + 26}"/>`).join('') +
  '</g>';

/** An open pumper of the 1920s, facing right. Stands on y = 0, about 560 wide. */
const pumper1924 = (number) => `
  <path d="M10 -70 H545 V-52 H10Z" fill="#3a3a3a" ${LINE}/>
  <path d="M12 -178 H250 V-70 H12Z" fill="#5d5d5d" ${LINE}/><path d="M12 -196 H250" stroke="#ddd" stroke-width="7"/>
  <g stroke="#cfc7b6" stroke-width="13" stroke-linecap="round"><path d="M30 -186 q18 -22 36 0 t36 0 t36 0 t36 0 t36 0" fill="none"/></g>
  <path d="M250 -150 h78 v80 h-78z" fill="#4a4a4a" ${LINE}/><path d="M258 -205 q-6 40 2 56 h54" fill="none" stroke="#222" stroke-width="16" stroke-linecap="round"/>
  <path d="M345 -70 V-168 H372" fill="none" stroke="#222" stroke-width="7"/><ellipse cx="350" cy="-182" rx="8" ry="26" fill="none" stroke="#111" stroke-width="6"/>
  <path d="M372 -152 H515 Q535 -150 535 -128 V-70 H372Z" fill="#686868" ${LINE}/>
  <g stroke="#333" stroke-width="4">${[0, 1, 2, 3, 4, 5].map((i) => `<line x1="${400 + i * 17}" y1="-138" x2="${400 + i * 17}" y2="-90"/>`).join('')}</g>
  <path d="M535 -148 h10 v78 h-10z" fill="#ddd" ${LINE}/>
  <circle cx="552" cy="-128" r="15" fill="#f5f5f5" ${LINE}/><path d="M500 -156 q14 -34 28 0z" fill="#e2e2e2" ${LINE}/>
  ${ladder(20, -128, 225)}<text x="292" y="-98" font-family="Liberation Serif" font-size="40" font-weight="700" fill="#f3f3f3" text-anchor="middle">${number}</text>
  ${wheel(108, -48, 48, true)}${wheel(462, -48, 48, true)}`;

/** An enclosed engine of the 1950s, facing right. Stands on y = 0, about 600 wide. */
const engine1958 = (number, top = '') => `
  <path d="M10 -196 H330 V-52 H10Z" fill="#6a6a6a" ${LINE}/><path d="M10 -120 H330" stroke="#ececec" stroke-width="8"/>
  <path d="M330 -52 V-196 Q334 -248 372 -250 H452 Q474 -248 486 -178 L566 -164 Q592 -158 592 -128 V-52Z" fill="#747474" ${LINE}/>
  <path d="M352 -186 V-226 Q354 -234 366 -234 H396 V-186Z M410 -186 V-234 H444 Q458 -232 466 -186Z" fill="#dfe3e6" ${LINE}/>
  <path d="M330 -120 H590" stroke="#ececec" stroke-width="8"/>
  <path d="M396 -180 V-60" stroke="#333" stroke-width="3"/><path d="M405 -258 h24 v-14 q-12 -18 -24 0z" fill="#efefef" ${LINE}/>
  <path d="M572 -140 h22 v52 h-22z" fill="#e9e9e9" ${LINE}/><circle cx="566" cy="-142" r="12" fill="#fff" ${LINE}/>
  <path d="M560 -58 h46 v16 h-46z" fill="#e4e4e4" ${LINE}/><path d="M150 -110 h96 v50 h-96z" fill="#444" ${LINE}/>
  ${[165, 190, 215].map((x) => `<circle cx="${x + 8}" cy="-86" r="9" fill="#ddd"/>`).join('')}
  <text x="366" y="-80" font-family="Liberation Serif" font-size="44" font-weight="700" fill="#fff" text-anchor="middle">${number}</text>
  ${ladder(18, -176, 300)}${top}${wheel(98, -46, 46)}${wheel(502, -46, 46)}`;
const ladderTruck = (number) =>
  engine1958(number, `<g transform="rotate(-3 0 -230)">${ladder(-70, -246, 620, 30)}</g><path d="M60 -196 v-24 M300 -196 v-34" stroke="#333" stroke-width="10"/>`);

/** One person standing on y = 0, 170 high. No face: nobody here is anybody. */
function person(kind, tone, r) {
  const skin = '#c9c4bb';
  const coat = `hsl(0 0% ${tone}%)`;
  const arm = kind === 'wave' ? `M18 -112 q26 -22 22 -56` : `M18 -112 q14 30 6 56`;
  const legs = kind === 'dress' ? `<path d="M-22 -72 h44 l12 46 h-68z" fill="${coat}" ${LINE}/><path d="M-10 -26 v24 M10 -26 v24" stroke="#444" stroke-width="7"/>` : `<path d="M-18 -66 h36 l-3 64 h-13 l-3 -42 l-4 42 h-13z" fill="#2c2c2c" ${LINE}/>`;
  const hat =
    kind === 'fire'
      ? `<path d="M-30 -146 q30 -12 56 2 l8 6 q-34 -8 -64 0z" fill="#1f1f1f"/><path d="M-20 -146 q0 -28 19 -28 q19 0 20 28z" fill="#2a2a2a" ${LINE}/><path d="M6 -166 h12 v16 h-12z" fill="#eee"/>`
      : kind === 'cap'
        ? `<path d="M-19 -152 q0 -20 19 -20 q21 0 22 16 l8 6 h-49z" fill="#e8e8e8" ${LINE}/>`
        : kind === 'dress'
          ? `<path d="M-19 -146 q-4 -26 19 -27 q23 1 19 27 q8 14 0 20 l-6 -24 h-26 l-6 24 q-8 -8 0 -20z" fill="#3b3b3b"/>`
          : `<path d="M-26 -152 h52 v-5 h-10 v-16 h-32 v16 h-10z" fill="#4a4a4a" ${LINE}/>`;
  return `<g transform="scale(${r(0.96, 1.05)} ${r(0.94, 1.06)})">${legs}
    <path d="M-24 -62 q-4 -46 6 -58 q18 -8 36 0 q10 12 6 58z" fill="${coat}" ${LINE}/>
    <path d="M-18 -112 q-14 30 -6 56 ${arm}" fill="none" stroke="${coat}" stroke-width="13" stroke-linecap="round"/>
    ${kind === 'fire' ? '<path d="M0 -118 v54" stroke="#ddd" stroke-width="3" stroke-dasharray="7 8"/>' : ''}
    <ellipse cx="0" cy="-138" rx="15" ry="18" fill="${skin}"/><path d="M-15 -142 a15 18 0 0 0 9 21 q-5 -18 4 -35z" fill="#000" opacity=".16"/>${hat}</g>`;
}
function row(kinds, x, y, gap, scale, seed) {
  const r = dice(seed);
  return kinds.map((kind, i) => at(x + i * gap + r(-5, 5), y + r(-4, 4), scale * (kind === 'kid' ? 0.68 : 1), person(kind === 'kid' ? 'cap' : kind, r(22, 58), r))).join('');
}
const crowd = (n, x, y, gap, scale, seed) => {
  const r = dice(seed + 7);
  const kinds = ['hat', 'dress', 'wave', 'kid', 'dress', 'cap', 'hat'];
  return row(Array.from({ length: n }, () => kinds[Math.floor(r(0, kinds.length))]), x, y, gap, scale, seed);
};

/** Shop fronts from edge to edge, standing on `base`. */
function street(base, seed, dark = 0) {
  const r = dice(seed);
  let x = -20;
  let out = '';
  while (x < W + 20) {
    const w = r(150, 235);
    const h = r(230, 360);
    const tone = Math.round(r(58, 80) - dark);
    out += rect(x, base - h, w, h, `hsl(0 0% ${tone}%)`, LINE) + rect(x - 5, base - h - 12, w + 10, 16, `hsl(0 0% ${tone - 22}%)`);
    for (let wy = base - h + 34; wy < base - 130; wy += 74)
      for (let wx = x + 22; wx < x + w - 34; wx += 52) out += rect(wx, wy, 28, 44, '#3d4043', 'stroke="#eee" stroke-width="3"');
    out += rect(x + 14, base - 92, w - 70, 74, '#44474a', 'stroke="#eee" stroke-width="4"') + rect(x + w - 44, base - 96, 30, 96, '#333');
    out += `<path d="M${x + 6} ${base - 100} h${w - 12} l10 26 h-${w + 8}z" fill="hsl(0 0% ${tone + 12}%)" ${LINE}/>`;
    x += w;
  }
  return out;
}
const bunting = (y, seed) => {
  const r = dice(seed);
  let out = `<path d="M-10 ${y} Q300 ${y + 62} 600 ${y + 8} T1210 ${y}" fill="none" stroke="#333" stroke-width="3"/>`;
  for (let i = 0; i < 24; i += 1) {
    const x = 10 + i * 51;
    const sag = y + 32 * Math.abs(Math.sin((x / 600) * Math.PI));
    out += `<path d="M${x} ${sag} h34 l-17 40z" fill="${['#f4f4f4', '#6b6b6b', '#a9a9a9'][Math.floor(r(0, 3))]}" stroke="#333"/>`;
  }
  return out;
};
/** A brick firehouse with `bays` doors and a bell tower, on `base`. */
function firehouse(x, base, bays, name) {
  const w = bays * 230 + 60;
  let out = rect(x, base - 330, w, 330, '#8b8b8b', LINE);
  for (let y = base - 316; y < base; y += 22) out += `<path d="M${x} ${y} h${w}" stroke="#7c7c7c" stroke-width="2"/>`;
  out += `<path d="M${x - 14} ${base - 330} h${w + 28} v-22 h-${w + 28}z" fill="#5a5a5a" ${LINE}/>`;
  out += rect(x + w - 118, base - 470, 92, 118, '#929292', LINE) + `<path d="M${x + w - 130} ${base - 470} h116 l-58 -62z" fill="#4b4b4b" ${LINE}/>` + rect(x + w - 96, base - 446, 48, 62, '#2d2d2d') + `<path d="M${x + w - 88} ${base - 396} q16 -44 32 0z" fill="#d8d8d8"/>`;
  for (let i = 0; i < bays; i += 1) {
    const dx = x + 40 + i * 230;
    out += `<path d="M${dx} ${base} v-176 q95 -58 190 0 v176z" fill="#303030" ${LINE}/>` + rect(dx + 30, base - 296, 34, 52, '#3a3d40', 'stroke="#eee" stroke-width="4"') + rect(dx + 126, base - 296, 34, 52, '#3a3d40', 'stroke="#eee" stroke-width="4"');
  }
  return out + rect(x + w / 2 - 225, base - 240, 450, 40, '#efece4', LINE) + `<text x="${x + w / 2}" y="${base - 211}" font-family="Liberation Serif" font-size="27" font-weight="700" fill="#222" text-anchor="middle" letter-spacing="2">${name}</text>`;
}
const smoke = (x, y, seed, n = 26) => {
  const r = dice(seed);
  return Array.from({ length: n }, (_, i) => `<circle cx="${x + r(-90, 90) + i * r(2, 13)}" cy="${y - i * 17}" r="${r(44, 98)}" fill="hsl(0 0% ${Math.round(r(20, 62))}%)" opacity="${r(0.35, 0.75)}"/>`).join('');
};
const sky = (low = '#d9d9d6', high = '#b9babb') => `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${high}"/><stop offset="1" stop-color="${low}"/></linearGradient>${rect(0, 0, W, H, 'url(#sky)')}`;
const road = (y, tone = '#9d9c98') => rect(0, y, W, H - y, tone) + `<path d="M0 ${y} h${W}" stroke="#6f6e6b" stroke-width="5"/>`;
const parade = (seed, inner, flags = true) => sky() + street(560, seed) + (flags ? bunting(110, seed) : '') + road(560) + crowd(15, 30, 610, 82, 0.92, seed + 3) + inner;
const F = (n) => Array.from({ length: n }, () => 'fire');

const PHOTOS = {
  'first-crew': { year: 1926, svg: () => sky() + road(610) + firehouse(110, 610, 2, 'OAKVILLE FIRE CO. NO. 1') + at(420, 715, 1.08, pumper1924('1')) + row(F(4), 105, 745, 84, 1.25, 21) },
  'first-station': { year: 1921, svg: () => sky('#e4e3df') + road(640) + firehouse(270, 640, 2, 'OAKVILLE FIRE CO. NO. 1') + row(['fire', 'cap', 'fire'], 120, 735, 70, 1.12, 5) + `<path d="M1040 640 v-240 M1040 420 q-90 -40 -60 -120 q60 -90 130 -10 q50 70 -70 130" fill="#777" stroke="#444" stroke-width="12"/>` },
  'mill-street-fire': { year: 1962, svg: () => sky('#8f8f8f', '#5e5e5e') + street(540, 31, 26) + smoke(690, 470, 9, 34) + `<path d="M520 540 q30 -130 80 -60 q20 -150 90 -40 q50 -120 90 10 q60 -70 70 90z" fill="#f7f4ea" opacity=".9"/>` + road(540, '#6e6d6a') + at(60, 700, 0.92, engine1958('3')) + `<path d="M700 700 Q820 520 720 440 M860 725 Q930 540 800 430" fill="none" stroke="#fff" stroke-width="9" opacity=".85"/>` + row(F(5), 690, 745, 78, 1.18, 14) + `<path d="M300 742 q190 40 380 -8 M340 770 q240 34 500 -14" fill="none" stroke="#d6d0c2" stroke-width="13"/>` },
  'chief-portrait': { year: 1964, svg: () => `<radialGradient id="p" cx=".5" cy=".42" r=".7"><stop offset="0" stop-color="#c9c7c2"/><stop offset="1" stop-color="#5f5d59"/></radialGradient>${rect(0, 0, W, H, 'url(#p)')}` + at(600, 1040, 5.1, person('cap', 24, () => 1) + '<circle cx="-11" cy="-98" r="4.4" fill="#f4f4f4" stroke="#222"/><path d="M-5 -119 l5 12 l5 -12z" fill="#f2f2f2"/><path d="M0 -107 v30" stroke="#111" stroke-width="4"/><g fill="#e6e6e6"><circle cx="8" cy="-92" r="1.8"/><circle cx="8" cy="-82" r="1.8"/></g>') },
  'station-crew': { year: 1954, svg: () => sky() + road(600) + firehouse(40, 600, 3, 'OAKVILLE FIRE DEPARTMENT') + row([...F(3), 'cap', ...F(4)], 150, 755, 128, 1.45, 44) },
  'parade-01': { year: 1962, svg: () => parade(51, at(270, 730, 1.12, engine1958('3'))) },
  'parade-02': { year: 1962, svg: () => parade(63, at(240, 735, 1.12, ladderTruck('2'))) },
  'parade-03': { year: 1962, svg: () => parade(77, row(F(8), 150, 760, 128, 1.45, 71)) },
  'parade-04': { year: 1962, svg: () => parade(82, at(330, 735, 1.12, pumper1924('1')) + row(['kid', 'kid'], 180, 760, 70, 1.4, 6)) },
  'parade-05': { year: 1962, svg: () => parade(95, crowd(8, 160, 765, 126, 1.45, 90)) },
  'parade-06': { year: 1962, svg: () => parade(104, row(['fire', 'fire', 'cap', 'fire', 'fire'], 300, 765, 150, 1.55, 33) + `<g transform="translate(600 470)"><path d="M0 0 v240" stroke="#333" stroke-width="8"/>${rect(4, 0, 150, 92, '#e4e4e4', LINE)}<path d="M4 18 h150 M4 46 h150 M4 74 h150" stroke="#777" stroke-width="11"/>${rect(4, 0, 58, 46, '#555')}</g>`) },
  'parade-07': { year: 1962, svg: () => parade(118, at(110, 715, 0.86, engine1958('1')) + at(655, 735, 0.88, pumper1924('1'))) },
  'parade-08': { year: 1962, svg: () => parade(126, row(['kid', 'kid', 'kid', 'hat', 'dress', 'kid', 'kid'], 200, 765, 134, 1.5, 12)) },
};

/** A photograph as an SVG: toned, grained, faded at the edges and printed with a white border. */
function photo(name, { border = true } = {}) {
  const { svg, year } = PHOTOS[name];
  const tone = year < 1940 ? 'sepia(.75) contrast(.92) brightness(1.06)' : year < 1960 ? 'sepia(.35) contrast(.98)' : 'sepia(.12) contrast(1.04)';
  const m = border ? 34 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-m} ${-m} ${W + 2 * m} ${H + 2 * m}" width="${W + 2 * m}" height="${H + 2 * m}">
    <defs><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 .9 -.25"/></filter>
    <filter id="soft"><feGaussianBlur stdDeviation="1.1"/></filter>
    <radialGradient id="edge" r=".78"><stop offset=".62" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#1a1206" stop-opacity=".5"/></radialGradient><clipPath id="c">${rect(0, 0, W, H, '#000')}</clipPath></defs>
    ${rect(-m, -m, W + 2 * m, H + 2 * m, '#f4f0e6')}<g clip-path="url(#c)" style="filter:${tone}"><g filter="url(#soft)">${svg()}</g></g>
    ${rect(0, 0, W, H, '#888', 'filter="url(#grain)" opacity=".35"')}${rect(0, 0, W, H, 'url(#edge)')}</svg>`;
}

const PAPER = `*{box-sizing:border-box}html,body{margin:0}body{background:#efe6d0;color:#2b2620;background-image:radial-gradient(circle at 82% 12%,rgba(120,84,30,.22),transparent 26%),radial-gradient(circle at 8% 88%,rgba(120,84,30,.2),transparent 30%)}`;
const minutesHtml = (year, lines) => `<!doctype html><meta charset="utf-8"><title>Minutes, ${year}</title><style>${PAPER}
  body{font:17px/1.75 "Courier 10 Pitch","Liberation Mono",monospace;padding:70px 80px;min-height:1056px;width:816px}h1{font-size:22px;text-align:center;letter-spacing:2px;margin:0}h2{font-size:17px;text-align:center;font-weight:400;margin:4px 0 34px}p{margin:0 0 16px}</style>
  <h1>OAKVILLE FIRE COMPANY</h1><h2>${lines[0]}</h2>${lines.slice(1).map((l) => `<p>${l}</p>`).join('')}`;

const MINUTES = {
  1948: ['Regular Meeting, March 9, 1948', 'Meeting called to order at 8:00 P.M. by President Amos Tidwell. Twenty-two members present.', 'Minutes of the February meeting were read and approved.', 'The Treasurer reported a balance of $1,204.16.', 'Bro. Kettering reported the 1924 pumper needs a new clutch. Moved and seconded to have it repaired. Carried.', 'It was voted to ask the town for a second engine before winter.', 'Meeting adjourned at 9:40 P.M.', 'Respectfully submitted, L. Pruett, Secretary.'],
  1949: ['Regular Meeting, June 14, 1949', 'Meeting called to order at 8:05 P.M. Nineteen members present.', 'A committee was named to plan the new station on Church Street.', 'Bro. Hal Dempsey, of 212 Example Lane, is home from the hospital with a bad heart and asks that nobody call before noon.', 'Bro. O. Finch owes the Company $14.50 and has promised to pay by August.', 'The strawberry supper cleared $86.20. The ladies were thanked.', 'Meeting adjourned at 9:15 P.M.', 'Respectfully submitted, L. Pruett, Secretary.'],
  1950: ['Annual Meeting, January 10, 1950', 'Meeting called to order at 8:00 P.M. Thirty-one members present.', 'Elected for the year: Amos Tidwell, President. Walter Amsel, Chief. Lester Pruett, Secretary.', 'The Company answered 61 alarms in 1949.', 'Ground will be broken for the new station in the spring.', 'Meeting adjourned at 10:00 P.M.', 'Respectfully submitted, L. Pruett, Secretary.'],
};
const LETTER = ['Dear Mr. Kettering,', 'I write to thank you and the boys of the Company for all you did the night our barn burned. Mother says to tell you the horses are well.', 'My sister Clara Wendell still talks of the big red engine coming up the lane in the snow. Please tell Mr. Amsel his scarf is here and has been washed.', 'We are baking for the Company supper and will send two pies.', 'Yours truly,', 'Edith Wendell'];
const letterHtml = () => `<!doctype html><meta charset="utf-8"><style>${PAPER}
  body{width:900px;height:1160px;padding:90px 100px;font:italic 33px/1.62 "Bitstream Charter",serif;color:#26314f}p{margin:0 0 24px;transform:rotate(-.6deg);transform-origin:0 0}.d{text-align:right}</style><p class="d">Oakville, February 3, 1931</p>${LETTER.map((l) => `<p>${l}</p>`).join('')}`;
const clippingHtml = (day) => `<!doctype html><meta charset="utf-8"><style>${PAPER}
  body{width:900px;height:1160px;padding:46px 60px;font:21px/1.5 "Liberation Serif",serif;background-color:#e8e0cb}h1{font-size:44px;text-align:center;border-bottom:4px double #333;margin:0 0 8px;padding-bottom:10px}small{display:block;text-align:center;border-bottom:2px solid #333;padding-bottom:8px}h2{font-size:52px;line-height:1.05;margin:24px 0 18px}.c{columns:2;column-gap:34px}img{width:100%;margin-bottom:14px}p{margin:0 0 12px;text-align:justify}</style>
  <h1>Oakville Example Gazette</h1><small>${day}</small><h2>Fire Levels Mill Street Lumber Yard</h2><img src="data:image/svg+xml;base64,${Buffer.from(photo('mill-street-fire', { border: false })).toString('base64')}"><div class="c"><p>Flames that could be seen for miles destroyed the lumber yard on Mill Street last night. Nobody was hurt.</p><p>Assistant Chief Raymond Hollis commanded forty volunteers, who worked until daybreak to keep the fire from the houses on Church Street.</p><p>"The boys never let up," said Hollis. Engine 3 pumped for nine hours without a stop.</p><p>Neighbors brought coffee and sandwiches through the night.</p></div>`;

const img = (name) => `<img src="data:image/svg+xml;base64,${Buffer.from(photo(name)).toString('base64')}">`;
const DESK = `*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}body{background:#5b3d26;background-image:repeating-linear-gradient(91deg,rgba(0,0,0,.13) 0 3px,transparent 3px 46px),repeating-linear-gradient(89.4deg,rgba(255,220,170,.07) 0 9px,transparent 9px 120px);font-family:Inter,sans-serif}
  .p{position:absolute;box-shadow:0 10px 26px rgba(0,0,0,.45)}.p img,.p iframe{display:block;width:100%;border:0}`;
const put = (x, y, w, turn, inner) => `<div class="p" style="left:${x}px;top:${y}px;width:${w}px;transform:rotate(${turn}deg)">${inner}</div>`;
const sheet = (html, w, h, scale) => `<div style="width:${w * scale}px;height:${h * scale}px;overflow:hidden"><iframe style="width:${w}px;height:${h}px;transform:scale(${scale});transform-origin:0 0" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe></div>`;
const page = (css, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Desk</title><style>${DESK}${css}</style><body>${body}</body></html>`;

/** The old roster as the spreadsheet somebody typed it into, with one part of it marked. */
const spreadsheet = (marked) => {
  const file = join(__dirname, '..', 'guides', '18-historian-04-import', 'old-roster.csv');
  const rows = readFileSync(file, 'utf8').trim().split('\n').map((line) => line.split(',').slice(0, 9));
  const on = (r, c) => (marked === 'columns' ? r === 0 : r > 0 && c === { dates: 6, present: 7 }[marked]);
  const cell = (text, r, c) => `<td class="${r === 0 ? 'h ' : ''}${on(r, c) ? 'm' : ''}">${text}</td>`;
  return page('body{background:#dfe5ec}.w{position:absolute;inset:36px 30px;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 18px 50px rgba(15,23,42,.35)}.t{background:#14532d;color:#fff;font:600 19px Inter;padding:15px 22px}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #cbd5e1;height:37px;padding:0 9px;font:16px Inter;color:#0f172a;white-space:nowrap;overflow:hidden}th{background:#f1f5f9;color:#475569;font-size:14px;text-align:center}th:first-child{width:46px}.h{font-weight:700;font-size:14.5px;background:#f8fafc}.m{background:#fde68a}', `<div class="w"><div class="t">old-roster.csv</div><table><tr><th></th>${[...'ABCDEFGHI'].map((l) => `<th>${l}</th>`).join('')}</tr>${rows.slice(0, 18).map((row, r) => `<tr><th>${r + 1}</th>${row.map((text, c) => cell(text, r, c)).join('')}</tr>`).join('')}</table></div>`);
};

/** What the guides show that is not in the application, at 1180 x 820. */
const SCENES = {
  spreadsheet: () => spreadsheet(),
  'spreadsheet-columns': () => spreadsheet('columns'),
  'spreadsheet-dates': () => spreadsheet('dates'),
  'spreadsheet-present': () => spreadsheet('present'),
  box: () =>
    page('.b{position:absolute;left:120px;top:90px;width:940px;height:660px;background:#b98f5c;box-shadow:inset 0 0 90px rgba(60,30,0,.55),0 20px 50px rgba(0,0,0,.5);border:16px solid #a67c4b}', `<div class="b"></div>${put(165, 130, 420, -8, img('first-crew'))}${put(640, 360, 380, 7, img('station-crew'))}${put(470, 130, 250, 5, sheet(letterHtml(), 900, 1160, 0.28))}${put(730, 130, 300, -4, img('first-station'))}${put(200, 420, 270, 4, sheet(minutesHtml(1948, MINUTES[1948]), 816, 1056, 0.33))}${put(400, 430, 330, -6, img('mill-street-fire'))}`),
  piles: () => {
    const pile = (x, y, names, label) => names.map((n, i) => put(x + i * 9, y - i * 7, 310, [-5, 3, -1.5][i], img(n))).join('') + `<div class="p" style="left:${x + 40}px;top:${y + 262}px;background:#fff7c9;padding:12px 18px;font:600 25px Inter;color:#222;transform:rotate(-2deg)">${label}</div>`;
    return page('', pile(50, 130, ['parade-05', 'parade-03', 'parade-01'], '1962 parade') + pile(430, 420, ['station-crew', 'chief-portrait'], 'Hollis family') + pile(800, 140, ['first-station', 'first-crew'], '1920s'));
  },
  roster: () =>
    page('.r{position:absolute;left:190px;top:40px;width:800px;height:900px;background:#ece2ca;padding:50px 70px;font:italic 30px/2.1 "Bitstream Charter",serif;color:#28324e;box-shadow:0 20px 50px rgba(0,0,0,.5);transform:rotate(-1.2deg)}.r h1{font:700 30px "Liberation Serif";text-align:center;letter-spacing:3px;color:#2b2620;margin:0 0 20px}.r div{display:grid;grid-template-columns:1fr 150px 170px;border-bottom:1px solid #a99c80}.r .m{background:#fff3a8}', `<div class="r"><h1>ROSTER OF MEMBERS</h1>${[['L. Pruett', "'38", 'Engine 1'], ['A. Tidwell', "'41", 'Engine 1'], ['H. Dempsey', "'44", 'Engine 3'], ['R. Hollis', "'52", 'Engine 1', 'm'], ['O. Finch', "'47", 'Engine 3'], ['J. Kettering', "'19", 'Engine 1'], ['F. Marchetti', "'55", 'Ladder 2'], ['E. Sorrell', "'56", 'Engine 3']].map(([a, b, c, m]) => `<div class="${m ?? ''}"><span>${a}</span><span>${b}</span><span>${c}</span></div>`).join('')}</div>`),
  minutes: () => page('.s{position:absolute;inset:0;background:radial-gradient(circle at 63% 58%,rgba(93,60,14,.42) 0 9%,rgba(93,60,14,.16) 9.4% 15%,transparent 24%),radial-gradient(circle at 36% 30%,rgba(93,60,14,.32) 0 6%,rgba(93,60,14,.1) 6.4% 11%,transparent 18%)}', put(70, 30, 530, -1, sheet(minutesHtml(1948, MINUTES[1948]), 816, 1056, 0.65)) + put(590, 30, 530, 1, sheet(minutesHtml(1949, MINUTES[1949]), 816, 1056, 0.65)) + '<div class="s"></div>'),
};

/** Files the seeder uploads. */
async function draw(folder) {
  const { chromium } = require('playwright');
  mkdirSync(folder, { recursive: true });
  const path = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const browser = await chromium.launch(path ? { executablePath: path } : {});
  const tab = await browser.newPage({ viewport: { width: W + 68, height: H + 68 } });
  for (const name of Object.keys(PHOTOS)) {
    await tab.setContent(`<style>body{margin:0}svg{display:block}</style>${photo(name)}`);
    writeFileSync(join(folder, `${name}.jpg`), await tab.screenshot({ type: 'jpeg', quality: 82 }));
  }
  await tab.setViewportSize({ width: 900, height: 1160 });
  const day = new Date(process.env.HISTORY_FIRE_DAY ?? `1962-12-23T12:00:00`);
  day.setDate(day.getDate() + 1);
  const printed = day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  for (const [name, html] of [['letter-1931', letterHtml()], ['gazette-1962', clippingHtml(printed)]]) {
    await tab.setContent(html);
    writeFileSync(join(folder, `${name}.jpg`), await tab.screenshot({ type: 'jpeg', quality: 82 }));
  }
  for (const [year, lines] of Object.entries(MINUTES)) {
    await tab.setContent(minutesHtml(year, lines));
    writeFileSync(join(folder, `minutes-${year}.pdf`), await tab.pdf({ width: '816px', height: '1056px', printBackground: true }));
  }
  await browser.close();
}

module.exports = { scene: (name) => SCENES[name](), PHOTOS, SCENES };
if (require.main === module) {
  if (!process.argv[2]) {
    console.error('usage: node video-production/lib/history-art.cjs <folder>');
    process.exit(1);
  }
  draw(process.argv[2]).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
