// The overview's picture at any moment, drawn from the clock alone: renderAt(t)
// always gives the same frame for the same t, so render.mjs can split the video
// between browsers and film each part by stepping the clock.
//
// window.OVERVIEW is { shots, marks, timing, logo } and is set by render.mjs.
(() => {
  const { shots, marks, timing, logo, brand } = window.OVERVIEW;
  const APP_W = 1920;
  const APP_H = 930; // the caption band has the last 150 px
  const RATIO = APP_H / APP_W;
  const LEAD = 0.45; // before a line starts
  const TAIL = 1.05; // after it ends

  const $ = (html) => {
    const box = document.createElement('div');
    box.innerHTML = html.trim();
    return box.firstElementChild;
  };
  const clamp = (n) => Math.min(1, Math.max(0, n));
  const ease = (n) => {
    const x = clamp(n);
    return x * x * x * (x * (x * 6 - 15) + 10);
  };
  /** 0 before `from`, 1 after `from + length`, eased between. */
  const rise = (t, from, length = 0.5) => ease((t - from) / length);
  const mix = (a, b, n) => a + (b - a) * n;

  const root = document.getElementById('stage');
  const captionBox = document.getElementById('caption');

  /** When a word of a line is said, in seconds from the start of its scene. */
  const cue = (id, word, nth = 0) => {
    const plain = (w) => w.toLowerCase().replace(/[^a-z0-9'-]/g, '');
    const hits = timing[id].words.filter(([w]) => plain(w) === word);
    if (!hits[nth]) throw new Error(`${id}: "${word}" is not said`);
    return LEAD + hits[nth][1];
  };

  // ---- app screens -------------------------------------------------------

  /**
   * A scene over filmed app screens.
   * views: [[time, shot name]…] in order, the last whose time has come shows.
   * camera: [[time, [centre x, centre y, width]]…] in page pixels; the camera
   *   leaves each keyed view so as to arrive at the next one's time.
   * taps: [[time, shot, mark]…], rings: [[from, to, shot, mark, padding]…].
   */
  function appScene({ views, camera, taps = [], rings = [] }) {
    const el = $('<div class="app"><div class="page"></div></div>');
    const page = el.firstElementChild;
    const layers = new Map();
    for (const [, name] of views) {
      if (layers.has(name)) continue;
      const { size } = marks[name];
      const img = $(
        `<img alt="" decoding="sync" src="shots/${name}.jpg" style="width:${size.width}px;height:${size.height}px">`
      );
      page.append(img);
      layers.set(name, img);
    }
    const spots = rings.map(([from, to, shot, mark, pad = 8]) => {
      const [x, y, w, h] = typeof mark === 'string' ? marks[shot].marks[mark] : mark;
      const ring = $('<div class="ring"></div>');
      Object.assign(ring.style, {
        left: `${x - pad}px`,
        top: `${y - pad}px`,
        width: `${w + pad * 2}px`,
        height: `${h + pad * 2}px`,
      });
      page.append(ring);
      return { from, to, ring };
    });
    const dots = taps.map(([at, shot, mark]) => {
      const [x, y, w, h] = marks[shot].marks[mark];
      const dot = $('<div class="tap"></div>');
      dot.style.left = `${x + w / 2}px`;
      dot.style.top = `${y + h / 2}px`;
      page.append(dot);
      return { at, dot };
    });
    return {
      el,
      draw(t) {
        // A new view fades in over the one before it, which stays put below.
        const shown = views.filter(([at]) => at <= t);
        const now = shown.length > 0 ? shown[shown.length - 1] : views[0];
        const before = shown.length > 1 ? shown[shown.length - 2] : null;
        for (const [name, img] of layers) {
          img.style.opacity = name === now[1] || (before && name === before[1]) ? '1' : '0';
          img.style.zIndex = name === now[1] ? '2' : '1';
        }
        if (before && before[1] !== now[1]) {
          layers.get(now[1]).style.opacity = String(clamp((t - now[0]) / (now[2] ?? 0.12)));
        }
        let [cx, cy, width] = camera[0][1];
        for (let n = 1; n < camera.length; n += 1) {
          const [at, to, length = 1.1] = camera[n];
          const k = ease((t - (at - length)) / length);
          cx = mix(cx, to[0], k);
          cy = mix(cy, to[1], k);
          width = mix(width, to[2], k);
        }
        // Never past the edge of the filmed page.
        const { size } = marks[now[1]];
        const height = width * RATIO;
        cx = Math.min(size.width - width / 2, Math.max(width / 2, cx));
        cy = Math.min(size.height - height / 2, Math.max(height / 2, cy));
        const scale = APP_W / width;
        page.style.transform = `scale(${scale}) translate(${width / 2 - cx}px, ${height / 2 - cy}px)`;
        page.style.setProperty('--k', String(1 / scale));
        for (const { from, to, ring } of spots) {
          ring.style.opacity = String(rise(t, from, 0.3) * (1 - rise(t, to, 0.3)));
        }
        for (const { at, dot } of dots) {
          const near = rise(t, at - 0.5, 0.35) * (1 - rise(t, at + 0.35, 0.3));
          const press = Math.max(0, 1 - Math.abs(t - at) / 0.18);
          dot.style.opacity = String(near);
          dot.style.transform = `translate(-50%, -50%) scale(${(1 - 0.28 * press) / scale})`;
        }
      },
    };
  }

  // ---- drawn scenes ------------------------------------------------------

  const drawn = (html, draw) => {
    const el = $(`<div class="drawn">${html}</div>`);
    const part = (name) => el.querySelector(`[data-part="${name}"]`);
    return { el, draw: (t) => draw(t, part, el) };
  };
  const place = (el, { x = 0, y = 0, scale = 1, opacity = 1 }) => {
    el.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    el.style.opacity = String(opacity);
  };

  const rows = (own) => [
    ['Bell, Marcus', '52.0'],
    ['Belhaj, Nadia', own],
    ['Brennan, Viktor', '38.5'],
    ['Caldwell, Esme', '61.0'],
  ];
  const RECORDS = `
    <div class="record sheet" data-part="sheet">
      <div class="record-bar"><i></i><i></i><i></i><b>Training hours.xls</b></div>
      <table><tr><th>Member</th><th>Hours</th></tr>
        ${rows('41.5')
          .map(
            ([n, h]) =>
              `<tr class="${n.startsWith('Belhaj') ? 'own' : ''}"><td>${n}</td><td><span>${h}</span></td></tr>`
          )
          .join('')}
      </table></div>
    <div class="record binder" data-part="binder">
      <div class="rings"><i></i><i></i><i></i></div>
      <h4>Drill sign-in</h4>
      ${rows('38')
        .map(
          ([n, h]) =>
            `<p class="${n.startsWith('Belhaj') ? 'own' : ''}">${n.split(', ').reverse().join(' ')}<span>${Number(h)}</span></p>`
        )
        .join('')}
    </div>
    <div class="record service" data-part="service">
      <div class="record-bar dark"><b>Paid training service</b></div>
      <div class="profile"><div class="face">NB</div><div><h4>Nadia Belhaj</h4><small>Firefighter</small></div></div>
      <div class="total own"><small>Hours this year</small><span>44</span></div>
      <div class="bill">Subscription due</div>
    </div>`;
  const RECORD_X = { sheet: 110, binder: 690, service: 1270 };

  function opening() {
    const at = {
      sheet: 0.55,
      binder: cue('s01', 'binder'),
      service: cue('s01', 'paid'),
    };
    const clash = cue('s01', 'numbers');
    return drawn(RECORDS, (t, part, el) => {
      for (const name of Object.keys(at)) {
        const k = rise(t, at[name] - 0.5, 0.55);
        place(part(name), {
          x: RECORD_X[name],
          y: mix(260, 175, k),
          opacity: k,
        });
      }
      el.style.setProperty('--clash', String(rise(t, clash - 0.2, 0.4)));
    });
  }

  function merge() {
    const together = 0.15;
    const free = cue('s02', 'free');
    return drawn(
      `${RECORDS}
       <div class="hero" data-part="hero"><img alt="" src="${logo}"><h1>The Logbook</h1></div>
       <div class="chips" data-part="chips"><span>Free</span><span>Open source</span></div>`,
      (t, part, el) => {
        el.style.setProperty('--clash', String(1 - rise(t, 0, 0.3)));
        const k = rise(t, together, 0.9);
        for (const name of Object.keys(RECORD_X)) {
          place(part(name), {
            x: mix(RECORD_X[name], 690, k),
            y: mix(175, 130, k),
            scale: mix(1, 0.3, k),
            opacity: 1 - rise(t, together + 0.55, 0.35),
          });
        }
        const h = rise(t, together + 0.55, 0.6);
        place(part('hero'), { scale: mix(0.7, 1, h), opacity: h });
        const c = rise(t, free - 0.15, 0.5);
        place(part('chips'), { y: mix(24, 0, c), opacity: c });
      }
    );
  }

  /** The code as a printed sign by the door, and a member's phone beside it. */
  function phones() {
    const tap = cue('s05', 'tap') + 0.25;
    const [cx, cy, cw, ch] = marks.qr.marks.code;
    const k = 430 / cw;
    const size = marks.qr.size;
    return drawn(
      `<div class="sign" data-part="sign"><h3>Scan to check in</h3>
         <div class="code" style="width:${cw * k}px;height:${ch * k}px"><img alt="" src="shots/qr.jpg"
           style="width:${size.width * k}px;left:${-cx * k}px;top:${-cy * k}px"></div>
         <p>Hose and Ladder Drill</p></div>
       <div class="phone" data-part="phone"><div class="screen">
         <img alt="" data-part="one" src="shots/phone-1.jpg"><img alt="" data-part="two" src="shots/phone-2.jpg">
         <div class="tap" data-part="tap"></div></div></div>`,
      (t, part) => {
        const s = rise(t, 0, 0.5);
        place(part('sign'), { x: mix(-60, 0, s), opacity: s });
        const p = rise(t, cue('s05', 'phones') - 0.75, 0.7);
        place(part('phone'), { y: mix(420, 0, p), opacity: p });
        part('two').style.opacity = String(clamp((t - tap - 0.2) / 0.15));
        const dot = part('tap');
        const [x, y, w, h] = marks['phone-1'].marks.tap;
        const zoom = 530 / 390;
        dot.style.left = `${(x + w / 2) * zoom}px`;
        dot.style.top = `${(y + h / 2) * zoom}px`;
        const press = Math.max(0, 1 - Math.abs(t - tap) / 0.18);
        dot.style.opacity = String(rise(t, tap - 0.55, 0.35) * (1 - rise(t, tap + 0.2, 0.2)));
        dot.style.transform = `translate(-50%, -50%) scale(${1 - 0.28 * press})`;
      }
    );
  }

  const SERVER = (x, y) => `<g transform="translate(${x} ${y})">
      <rect width="150" height="190" rx="12" fill="#1e293b" stroke="#94a3b8" stroke-width="4"/>
      ${[0, 1, 2]
        .map(
          (n) => `<g transform="translate(16 ${18 + n * 56})"><rect width="118" height="42" rx="6" fill="#334155"/>
        <circle cx="20" cy="21" r="6" fill="#4ade80"/><path d="M44 21h58" stroke="#94a3b8" stroke-width="5" stroke-linecap="round"/></g>`
        )
        .join('')}</g>`;
  const STATION = `<svg viewBox="0 0 700 460" width="700" height="460">
      <path d="M40 150 350 30l310 120v280H40z" fill="${brand.RED}"/>
      <path d="M20 160 350 30l330 130" fill="none" stroke="#fff" stroke-width="16" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="350" cy="118" r="34" fill="#fff"/><text x="350" y="134" text-anchor="middle" font-size="46" font-weight="800" fill="${brand.RED}">1</text>
      <rect x="86" y="200" width="270" height="230" rx="6" fill="#e2e8f0"/>
      ${[246, 292, 338, 384].map((y) => `<path d="M86 ${y}h270" stroke="#94a3b8" stroke-width="4"/>`).join('')}
      <rect x="420" y="190" width="200" height="240" rx="6" fill="#0f172a"/>${SERVER(445, 215)}
      <path d="M10 432h680" stroke="#fff" stroke-width="8" stroke-linecap="round"/></svg>`;
  const CLOUD = `<svg viewBox="0 0 620 460" width="620" height="460">
      <path d="M160 400a120 120 0 0 1-14-239A170 170 0 0 1 470 130a136 136 0 0 1 4 270z" fill="${brand.BLUE}" stroke="#fff" stroke-width="12"/>
      ${SERVER(240, 178)}</svg>`;

  function ownership() {
    const server = cue('s12', 'runs');
    const cloud = cue('s12', 'cloud');
    const fees = [cue('s12', 'fee'), cue('s12', 'per')];
    return drawn(
      `<div class="home left" data-part="station">${STATION}<h3>Your own server</h3></div>
       <div class="or" data-part="or">or</div>
       <div class="home right" data-part="cloud">${CLOUD}<h3>Your own cloud account</h3></div>
       <div class="fees"><span data-part="fee0">No software fee</span><span data-part="fee1">No fee per member</span></div>`,
      (t, part) => {
        const a = rise(t, 0.1, 0.6);
        const b = rise(t, cloud - 0.6, 0.6);
        // The station stands alone until the cloud is named.
        place(part('station'), { x: mix(480, 0, b), opacity: a });
        part('station').querySelector('h3').style.opacity = String(rise(t, server, 0.5));
        place(part('or'), { opacity: b });
        place(part('cloud'), { x: mix(80, 0, b), opacity: b });
        fees.forEach((at, n) => {
          const k = rise(t, at - 0.25, 0.45);
          place(part(`fee${n}`), { y: mix(24, 0, k), opacity: k });
        });
      }
    );
  }

  const PERSON = (x, shirt, skin, hair, flip) => `<g transform="translate(${x} 0)${flip ? ' scale(-1 1)' : ''}">
      <path d="M-120 520c0-150 40-210 120-210s120 60 120 210z" fill="${shirt}"/>
      <path d="M50 380c60 10 110 40 170 40" stroke="${shirt}" stroke-width="46" stroke-linecap="round" fill="none"/>
      <circle cx="226" cy="420" r="25" fill="${skin}"/>
      <rect x="-26" y="260" width="52" height="70" rx="22" fill="${skin}"/><circle cy="205" r="80" fill="${skin}"/>
      <path d="M-84 205c-8-76 40-106 88-104 50 2 82 36 80 72-50 6-90-8-112-32-8 34-28 54-56 64z" fill="${hair}"/>
      <circle cx="22" cy="208" r="7" fill="#1f2937"/><circle cx="60" cy="208" r="7" fill="#1f2937"/>
      <path d="M20 240q22 20 42 0" stroke="#1f2937" stroke-width="6" stroke-linecap="round" fill="none"/></g>`;
  function helping() {
    return drawn(
      `<svg class="people" data-part="people" viewBox="0 0 1300 620" width="1300" height="620">
        ${PERSON(230, brand.RED, '#e0a37e', '#3b2416', false)}${PERSON(1070, brand.BLUE, '#8d5a3b', '#111827', true)}
        <rect x="440" y="150" width="420" height="280" rx="18" fill="#0f172a" stroke="#e2e8f0" stroke-width="12"/>
        <rect x="462" y="172" width="376" height="236" rx="6" fill="#fff"/>
        <image href="${logo}" x="570" y="180" width="160" height="160"/>
        <rect x="520" y="352" width="260" height="14" rx="7" fill="#cbd5e1"/><rect x="560" y="378" width="180" height="14" rx="7" fill="#cbd5e1"/>
        <path d="M620 436h60l14 62h-88z" fill="#cbd5e1"/><rect x="570" y="494" width="160" height="16" rx="8" fill="#e2e8f0"/>
        <path d="M60 518h1180" stroke="#fff" stroke-width="20" stroke-linecap="round"/></svg>`,
      (t, part) => {
        const k = rise(t, 0, 0.6);
        place(part('people'), { y: mix(40, 0, k), opacity: k });
      }
    );
  }

  function closing() {
    const address = cue('s14', 'at');
    return drawn(
      `<div class="end" data-part="end"><img alt="" src="${logo}"><h1>thelogbook.us</h1>
        <p data-part="line">Install it free, or ask for help setting it up</p></div>`,
      (t, part) => {
        const k = rise(t, 0, 0.7);
        place(part('end'), { scale: mix(0.94, 1, k), opacity: k });
        part('line').style.opacity = String(rise(t, cue('s14', 'install') - 0.2, 0.5));
        part('end')
          .querySelector('h1')
          .style.setProperty('--glow', String(rise(t, address, 0.4)));
      }
    );
  }

  // ---- the running order -------------------------------------------------

  const full = (name) => [marks[name].size.width / 2, 0, marks[name].size.width];
  const centre = (name, mark, width, dx = 0, dy = 0) => {
    const [x, y, w, h] = marks[name].marks[mark];
    return [x + w / 2 + dx, y + h / 2 + dy, width];
  };
  const typing = (from, to) => {
    const names = Object.keys(marks)
      .filter((n) => n.startsWith('form-t'))
      .sort();
    return names.map((name, n) => [from + ((to - from) * n) / (names.length - 1), name, 0.01]);
  };

  const scenes = [
    { id: 's01', make: opening, tail: 1.2 },
    { id: 's02', make: merge, until: () => cue('s02', 'it') - 0.35 },
    {
      id: 's02',
      from: () => cue('s02', 'it') - 0.35,
      silent: true,
      tail: 1.6,
      make: () =>
        appScene({
          views: [[0, 'dashboard']],
          camera: [
            [0, full('dashboard')],
            [99, [640, 500, 960], 97],
          ],
        }),
    },
    {
      id: 's03',
      make: () => {
        const what = cue('s03', 'what');
        const when = cue('s03', 'when');
        const where = cue('s03', 'where');
        return appScene({
          views: [[0, 'form-00'], ...typing(1.5, what + 0.25), [when - 0.5, 'form-d4'], [where + 1, 'form-l1']],
          camera: [
            [0, [760, 300, 980]],
            [1.7, [680, 263, 760]],
            [when, [680, 790, 760], 0.75],
            [where + 0.95, [680, 1140, 760], 0.7],
          ],
          rings: [[where + 1.2, 99, 'form-l1', 'location', 6]],
        });
      },
      tail: 2.6,
    },
    {
      id: 's04',
      make: () =>
        appScene({
          views: [[0, 'qr']],
          camera: [
            [0, [760, 330, 1000]],
            [2.4, centre('qr', 'code', 980, 0, -12), 2],
          ],
        }),
      tail: 1.2,
    },
    { id: 's05', make: phones, tail: 1.9 },
    {
      id: 's06',
      tail: 1.2,
      make: () => {
        const close = cue('s06', 'closes');
        const everyone = cue('s06', 'everyone');
        const record = cue('s06', 'hours');
        return appScene({
          views: [
            [0, 'finalize-1'],
            [close - 0.35, 'finalize-2'],
            [everyone - 0.35, 'finalize-3'],
            [record - 0.2, 'records-after', 0.3],
          ],
          camera: [
            [0, [760, 230, 1000]],
            [close - 0.5, [760, 200, 940], 1],
            [close + 0.4, [736, 505, 1060], 0.7],
            [everyone - 0.1, [770, 180, 970], 0.6],
            [record - 0.15, [760, 180, 940], 0.05],
          ],
          taps: [
            [close - 0.4, 'finalize-1', 'button'],
            [everyone - 0.45, 'finalize-2', 'confirm'],
          ],
          rings: [[record + 0.35, 99, 'records-after', 'row', 2]],
        });
      },
    },
    {
      id: 's07',
      tail: 1.2,
      make: () => {
        const now = cue('s07', 'now');
        const spot = [760, 130, 940];
        return appScene({
          views: [
            [0, 'requirements-before'],
            [now - 0.1, 'requirements-after', 0.3],
          ],
          camera: [
            [0, [760, 250, 1000]],
            [2.6, spot, 2],
          ],
          rings: [[now + 0.2, 99, 'requirements-after', [310, 66, 901, 166], 0]],
        });
      },
    },
    {
      id: 's08',
      tail: 1.5,
      make: () => {
        const people = cue('s08', 'schedule');
        const finds = cue('s08', 'finds');
        const takes = cue('s08', 'takes') + 0.1;
        return appScene({
          views: [
            [0, 'schedule-1'],
            [finds - 0.3, 'schedule-2'],
            [takes + 0.15, 'schedule-3'],
          ],
          camera: [
            [0, full('schedule-1')],
            [people + 0.6, [745, 200, 880], 1.2],
            [finds + 0.5, centre('schedule-2', 'seat', 720, -60, -110), 0.9],
          ],
          taps: [[takes, 'schedule-2', 'seat']],
          rings: [[takes + 0.4, 99, 'schedule-3', [1218, 467, 366, 40], 4]],
        });
      },
    },
    {
      id: 's09',
      tail: 1.2,
      make: () => {
        const coat = cue('s09', 'coat');
        const repairs = cue('s09', 'repairs');
        return appScene({
          views: [
            [0, 'coat-1'],
            [coat - 0.45, 'coat-2', 0.35],
          ],
          camera: [
            [0, [660, 230, 920]],
            [coat - 0.3, [620, 430, 760], 0.05],
            [repairs + 0.3, [760, 648, 960], 0.9],
          ],
          rings: [[coat, repairs - 0.3, 'coat-2', [292, 372, 112, 54], 0]],
        });
      },
    },
    {
      id: 's10',
      tail: 1.9,
      make: () => {
        const done = cue('s10', 'what');
        const due = cue('s10', 'due');
        return appScene({
          views: [[0, 'engine']],
          camera: [
            [0, [740, 260, 1060]],
            [done + 0.2, [752, 490, 970], 1.3],
          ],
          rings: [
            [done, due - 0.45, 'engine', [306, 516, 910, 126], 0],
            [due - 0.25, 99, 'engine', [306, 401, 910, 108], 0],
          ],
        });
      },
    },
    {
      id: 's11',
      tail: 1.6,
      make: () => {
        const members = cue('s11', 'members');
        const pick = cue('s11', 'name');
        const see = cue('s11', 'missing');
        return appScene({
          views: [
            [0, 'matrix-1'],
            [pick + 0.1, 'matrix-2'],
          ],
          camera: [
            [0, full('matrix-1')],
            [cue('s11', 'one') + 0.4, [760, 260, 1010], 3],
            [members + 0.3, [560, 340, 620], 1],
            [see, [800, 415, 930], 1],
          ],
          taps: [[pick, 'matrix-1', 'next']],
          rings: [
            [members + 0.4, pick - 0.5, 'matrix-1', [289, 252, 351, 218], 0],
            [see - 0.1, 99, 'matrix-2', [666, 460, 540, 170], 0],
          ],
        });
      },
    },
    { id: 's12', make: ownership, tail: 1.6 },
    { id: 's13', make: helping, tail: 1.1 },
    { id: 's14', make: closing, tail: 4.2 },
  ];

  let clock = 0;
  const audio = [];
  const captions = [];
  for (const scene of scenes) {
    const line = timing[scene.id];
    const from = scene.from ? scene.from() : 0;
    const to = scene.until ? scene.until() : LEAD + line.duration + (scene.tail ?? TAIL);
    scene.start = clock;
    scene.end = clock + to - from;
    if (!scene.silent) {
      const base = clock;
      audio.push({ id: scene.id, at: base + LEAD });
      line.captions.forEach((caption, n) => {
        const next = line.captions[n + 1];
        captions.push({
          text: caption.text,
          start: base + LEAD + caption.start - 0.1,
          end: next ? base + LEAD + next.start - 0.1 : scene.end - 0.1,
        });
      });
    }
    // The last line stays up through the pause after it.
    if (scene.silent) captions[captions.length - 1].end = scene.end - 0.1;
    const view = scene.make();
    view.el.classList.add('scene');
    root.append(view.el);
    scene.view = view;
    clock = scene.end;
  }
  window.PLAN = {
    duration: clock,
    audio,
    captions,
    scenes: scenes.map(({ id, start, end }) => ({ id, start, end })),
  };

  const FADE = 0.3;
  window.renderAt = (t) => {
    scenes.forEach((scene, n) => {
      // The next scene fades in over this one, which holds its last moment.
      const visible = t >= scene.start && t < scene.end + (n < scenes.length - 1 ? FADE : 1);
      scene.view.el.style.display = visible ? 'block' : 'none';
      if (!visible) return;
      scene.view.el.style.opacity = n === 0 ? '1' : String(clamp((t - scene.start) / FADE));
      scene.view.draw(t - scene.start);
    });
    const line = captions.find((c) => t >= c.start && t < c.end);
    const text = line ? line.text : '';
    if (captionBox.textContent !== text) captionBox.textContent = text;
  };
})();
