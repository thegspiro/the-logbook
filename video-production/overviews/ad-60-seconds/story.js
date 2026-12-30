// The Binder's story: the drawn scenes of the ad. ../ad-30-seconds/stage.js calls
// AD_MAKERS for the kinds of shot it does not know, and draws the rest itself.
//
// Each scene redraws one SVG from the time since it began, so the same moment is
// always the same frame. Measures inside a character are its own; `at` places it.
window.AD_MAKERS = (kit) => {
  const { $, clamp, mix, out, spring, decay, scatter, W, H, TALL, BEAT } = kit;
  const FLOOR = TALL ? 1270 : 800;
  const CX = W / 2;
  const SIZE = TALL ? 1.62 : 1.42; // how large the characters stand

  const INK = '#1c1917';
  const at = (x, y, inside, { scale = 1, turn = 0, flat = 1 } = {}) =>
    `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${scale * flat} ${scale})">${inside}</g>`;
  const rect = (x, y, w, h, fill, more = '') =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
  const text = (x, y, size, fill, words, more = '') =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${words}</text>`;
  const MIDDLE = 'text-anchor="middle"';
  const inkline = (d, width = 7, more = '') =>
    `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;

  const DEFS = `<defs>
    <linearGradient id="cover" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ef4444"/><stop offset="1" stop-color="#991b1b"/></linearGradient>
    <linearGradient id="spine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7f1d1d"/><stop offset="1" stop-color="#b91c1c"/></linearGradient>
    <radialGradient id="pool"><stop offset="0" stop-color="#fff7d6" stop-opacity="0.95"/><stop offset="1" stop-color="#fff7d6" stop-opacity="0"/></radialGradient>
    <linearGradient id="cone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3c4" stop-opacity="0.6"/><stop offset="1" stop-color="#fff3c4" stop-opacity="0.1"/></linearGradient>
    <radialGradient id="edges" cx="0.5" cy="0.42" r="0.75"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.72"/></radialGradient>
    <linearGradient id="under" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.4" stop-color="#000" stop-opacity="0.6"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/></linearGradient>
    <linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0ea5e9"/><stop offset="0.6" stop-color="#7dd3fc"/><stop offset="1" stop-color="#fef3c7"/></linearGradient>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0284c7"/><stop offset="1" stop-color="#22d3ee"/></linearGradient>
    <radialGradient id="hole"><stop offset="0.7" stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <radialGradient id="torch"><stop offset="0" stop-color="#fff7d6" stop-opacity="0.75"/><stop offset="0.6" stop-color="#fff7d6" stop-opacity="0.28"/><stop offset="1" stop-color="#fff7d6" stop-opacity="0"/></radialGradient>
  </defs>`;

  // In a picture of its own: a gradient inside a hidden scene paints nothing.
  document.body.append($(`<svg width="0" height="0" style="position:absolute">${DEFS}</svg>`));
  // Clips change with every frame, so each scene's have names of their own.
  let scene = '';

  /** Shut now and then, for a moment. */
  const blink = (t, every = 2.1, first = 0.9) => {
    const since = (t - first) % every;
    return t > first && since < 0.13 ? 1 : 0;
  };

  // Two eyes: `look` is where they point (-1 to 1), `lids` how far shut they are.
  function eyes({ look = [0, 0], lids = 0, brow = 0, wide = 1, gap = 88, y = -250, tear = 0 }) {
    const one = (side) => {
      const x = (side * gap) / 2;
      const r = 39 * wide;
      const shut = clamp(lids);
      const ball =
        `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.12}" fill="#fff" stroke="${INK}" stroke-width="6"/>` +
        `<circle cx="${x + look[0] * 15}" cy="${y + look[1] * 17}" r="${17 / wide ** 0.6}" fill="${INK}"/>` +
        `<circle cx="${x + look[0] * 15 + 6}" cy="${y + look[1] * 17 - 7}" r="6" fill="#fff"/>`;
      // The lid comes down over the ball, in the cover's own red.
      const drop = y - r * 1.12 + shut * r * 2.24;
      const lid =
        shut > 0.02
          ? `<clipPath id="${scene}eye${side}"><rect x="${x - r - 8}" y="${y - r * 1.12 - 8}" width="${2 * r + 16}" height="${drop - y + r * 1.12 + 8}"/></clipPath>` +
            `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.12}" fill="#b91c1c" stroke="${INK}" stroke-width="6" clip-path="url(#${scene}eye${side})"/>` +
            inkline(`M${x - r * 0.95} ${drop} Q${x} ${drop + 7} ${x + r * 0.95} ${drop}`, 6)
          : '';
      const raise = y - r * 1.12 - 20 - Math.abs(brow) * 6;
      const brows = inkline(`M${x - 30} ${raise - side * brow * 13} L${x + 30} ${raise + side * brow * 13}`, 10);
      return ball + lid + brows;
    };
    const drop =
      tear > 0
        ? `<path transform="translate(${gap / 2 + 14} ${y + 36 + tear * 120})" d="M0 -20 Q17 6 0 17 Q-17 6 0 -20Z" fill="#7dd3fc" stroke="#0369a1" stroke-width="3" opacity="${clamp(tear * 6)}"/>`
        : '';
    return one(-1) + one(1) + drop;
  }

  const arm = (x, y, [hx, hy], bend = 30) =>
    inkline(`M${x} ${y} Q${(x + hx) / 2} ${(y + hy) / 2 + bend} ${hx} ${hy}`, 15) +
    `<circle cx="${hx}" cy="${hy}" r="17" fill="#fff" stroke="${INK}" stroke-width="6"/>`;

  /** The Binder, standing on (0, 0). */
  function binder(face = {}) {
    const { mouth = 0.6, open = 0, left = [-215, -120], right = [215, -120], hat, shades, stain = 0, walk = 0 } = face;
    const boot = (x, lift) =>
      inkline(`M${x} -62 L${x} ${-30 - lift}`, 15) +
      `<path d="M${x - 24} ${-46 - lift} h36 v18 q34 2 34 28 h-70z" fill="#facc15" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>` +
      rect(x - 24, -9 - lift, 70, 9, INK, 'rx="3"');
    const pages = [
      [12, -5, '#fef9c3'],
      [6, 3, '#e2e8f0'],
      [0, -1, '#ffffff'],
    ]
      .map(([x, turn, fill]) =>
        at(0, -250, rect(-128 + x, -214, 290, 380, fill, `stroke="${INK}" stroke-width="4" rx="4"`), { turn })
      )
      .join('');
    const tabs = ['#22c55e', '#3b82f6', '#facc15', '#f97316']
      .map((fill, n) => rect(150, -400 + n * 74, 40, 46, fill, `stroke="${INK}" stroke-width="4" rx="6"`))
      .join('');
    const smile = mouth * 34;
    const lips =
      open > 0
        ? `<ellipse cx="0" cy="-176" rx="${20 + open * 14}" ry="${10 + open * 22}" fill="#450a0a" stroke="${INK}" stroke-width="6"/>`
        : inkline(`M-38 ${-178 - smile * 0.35} Q0 ${-178 + smile} 38 ${-178 - smile * 0.35}`, 8);
    const label =
      rect(-104, -138, 218, 62, '#fffbeb', `stroke="${INK}" stroke-width="4" rx="5"`) +
      text(5, -113, 25, INK, 'EVERYTHING', MIDDLE) +
      text(5, -86, 21, '#b91c1c', '(do not lose!!)', MIDDLE);
    const tape = at(118, -372, rect(-44, -14, 88, 28, '#cbd5e1', 'opacity="0.95"'), { turn: 42 });
    const ring =
      stain > 0
        ? `<g opacity="${stain}"><circle cx="78" cy="-330" r="44" fill="none" stroke="#78350f" stroke-width="9" opacity="0.75"/>` +
          `<path d="M-140 -430 H165 V-352 q-14 44 -30 6 q-22 74 -44 0 q-26 40 -46 -8 q-20 92 -46 6 q-30 34 -52 -10 q-26 64 -46 0 q-22 20 -41 -8z" fill="#78350f" opacity="0.82"/></g>`
        : '';
    const glasses = shades
      ? inkline('M-88 -258 L88 -258', 9) +
        rect(-88, -278, 80, 58, '#0f172a', `rx="22" stroke="${INK}" stroke-width="5"`) +
        rect(10, -278, 80, 58, '#0f172a', `rx="22" stroke="${INK}" stroke-width="5"`) +
        '<path d="M-74 -264 l26 0 l-20 30z M24 -264 l26 0 l-20 30z" fill="#fff" opacity="0.4"/>'
      : '';
    const hats = {
      party: `<path d="M-62 -428 L4 -572 L74 -428Z" fill="#2563eb" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/><path d="M-41 -474 L55 -466 M-19 -520 L32 -514" stroke="#facc15" stroke-width="12"/><circle cx="4" cy="-576" r="20" fill="#facc15" stroke="${INK}" stroke-width="5"/>`,
      helmet: helmet('#dc2626', '1987', 1.02, -424),
    };
    return (
      `<ellipse cx="0" cy="4" rx="190" ry="20" fill="#000" opacity="0.32"/>` +
      boot(-62, Math.max(0, Math.sin(walk)) * 26) +
      boot(56, Math.max(0, -Math.sin(walk)) * 26) +
      arm(-150, -210, left, left[1] < -260 ? -30 : 34) +
      pages +
      tabs +
      rect(-140, -430, 305, 372, 'url(#cover)', `rx="16" stroke="${INK}" stroke-width="7"`) +
      rect(-172, -430, 48, 372, 'url(#spine)', `rx="12" stroke="${INK}" stroke-width="7"`) +
      `<circle cx="-148" cy="-110" r="11" fill="${INK}"/>` +
      '<path d="M-108 -414 H146" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity="0.28"/>' +
      tape +
      ring +
      label +
      eyes(face) +
      glasses +
      lips +
      (hat ? hats[hat] : '') +
      arm(162, -210, right, right[1] < -260 ? -30 : 34)
    );
  }

  /** A fire helmet, brim at `y`. */
  function helmet(fill, front, scale = 1, y = 0) {
    return `<g transform="translate(6 ${y}) scale(${scale})"><path d="M-108 0 Q-100 -118 0 -122 Q100 -118 108 0Z" fill="${fill}" stroke="${INK}" stroke-width="7"/>
      <path d="M0 -122 V0 M-58 -106 Q-66 -50 -62 0 M58 -106 Q66 -50 62 0" stroke="${INK}" stroke-width="5" opacity="0.4" fill="none"/>
      <path d="M-150 10 Q0 -26 150 10 Q140 30 0 20 Q-140 30 -150 10Z" fill="${fill}" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>
      ${front ? `<path d="M-38 -84 Q0 -108 38 -84 L30 -10 Q0 4 -30 -10Z" fill="#fffbeb" stroke="${INK}" stroke-width="5"/>${text(0, -40, 27, INK, front, MIDDLE)}` : ''}</g>`;
  }

  // ---- places ----------------------------------------------------------------

  const board = (fill, line, y = FLOOR) => rect(-60, y, W + 120, H, fill) + rect(-60, y, W + 120, 12, line);

  /** The engine bay, with half an engine in it. */
  const BAY = (() => {
    let bricks = rect(-60, -60, W + 120, H, '#7c2d12');
    for (let row = 0; row * 44 < FLOOR + 60; row += 1)
      for (let n = -1; n * 118 < W + 120; n += 1) {
        const shade = 0.05 + scatter(row * 57 + n, 3) * 0.16;
        bricks += rect(
          n * 118 + (row % 2) * 59,
          row * 44 - 40,
          112,
          38,
          '#fdba74',
          `opacity="${shade.toFixed(3)}" rx="3"`
        );
      }
    const doorW = TALL ? 860 : 900;
    const doorX = CX - doorW / 2;
    const top = FLOOR - (TALL ? 900 : 680);
    let door =
      rect(doorX - 26, top - 26, doorW + 52, FLOOR - top + 26, '#451a03') +
      rect(doorX, top, doorW, FLOOR - top, '#b91c1c');
    for (let y = top + 110; y < FLOOR; y += 128) door += rect(doorX, y, doorW, 8, '#7f1d1d');
    for (let n = 0; n < 5; n += 1)
      door += rect(
        doorX + 40 + n * ((doorW - 60) / 5),
        top + 134,
        (doorW - 60) / 5 - 22,
        82,
        '#fde68a',
        'stroke="#7f1d1d" stroke-width="8" rx="6"'
      );
    const sign =
      rect(CX - 250, top - (TALL ? 170 : 112), 500, 76, '#1e3a8a', `stroke="${INK}" stroke-width="6" rx="8"`) +
      text(CX, top - (TALL ? 118 : 60), 44, '#fff', 'STATION 2', MIDDLE);
    return bricks + door + sign + board('#44403c', '#292524');
  })();

  const shell = (shot, art, options = {}) => {
    const { size = TALL ? 104 : 96, late = 0.35, lineAt, above = false, reveal } = options;
    const top = above ? 236 : (window.AD.script.toldTop ?? 1455);
    const told = reveal
      ? shot.word
          .split(' ')
          .map((one) => `<span>${one}</span>`)
          .join(' ')
      : shot.word;
    const el = $(`<div class="scene story"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g></g></svg>
      <div class="told" style="font-size:${size}px;${TALL ? `top:${top}px` : 'bottom:62px'}"><span>${told}</span>${shot.line ? `<small>${shot.line}</small>` : ''}</div></div>`);
    const canvas = el.querySelector('g');
    const [word, line] = el.querySelector('.told').children;
    const length = shot.beats * BEAT;
    return {
      el,
      blow: options.blow ?? false,
      draw(t) {
        scene = shot.kind;
        canvas.innerHTML =
          art(t, length) +
          (options.bright
            ? ''
            : (above
                ? at(0, 760, rect(-60, 0, W + 120, 820, 'url(#under)'), { turn: 180, flat: -1 })
                : rect(-60, TALL ? 1290 : 780, W + 120, TALL ? 700 : 360, 'url(#under)')) +
              rect(-60, -60, W + 120, H + 120, 'url(#edges)'));
        word.style.opacity = String(reveal ? 1 : out((t - late) / 0.5));
        reveal?.forEach((beat, n) => {
          word.children[n].style.opacity = String(clamp((t - beat * BEAT) / 0.08));
        });
        if (line) line.style.opacity = String(out((t - (lineAt ?? late + 1)) / 0.5));
      },
    };
  };
  /** A slow push in on (x, y): the camera is never quite still. */
  const push = (t, length, inside, { x = CX, y = FLOOR - 260, from = 1, to = 1.07 } = {}) => {
    const k = mix(from, to, t / length);
    return `<g transform="translate(${x} ${y}) scale(${k}) translate(${-x} ${-y})">${inside}</g>`;
  };

  // ---- the story ---------------------------------------------------------------

  function shelf(shot) {
    return shell(
      shot,
      (t, length) => {
        const wake = 2 * BEAT;
        const lids = t < wake ? 1 : Math.max(1 - out((t - wake) / 0.5) * 0.98, blink(t - wake, 1.5, 1.1));
        const looking = Math.sin((t - wake) * 2.2) * clamp((t - wake - 0.6) * 2);
        let folders = '';
        for (let n = 0; n < 24; n += 1) {
          const x = CX - 1240 + n * 106;
          if (Math.abs(x + 45 - CX) < 330) continue;
          const tall = 330 + scatter(n, 8) * 170;
          const fill = ['#334155', '#3f3f46', '#1e3a5f', '#4b5563'][n % 4];
          folders +=
            rect(x, FLOOR - tall, 92, tall, fill, 'stroke="#0f172a" stroke-width="6" rx="6"') +
            rect(x + 20, FLOOR - tall + 46, 52, 104, '#94a3b8', 'opacity="0.5"');
        }
        const lit = clamp(t / 0.5);
        const place =
          rect(-60, -60, W + 120, H + 120, '#0c0a09') +
          folders +
          rect(-60, FLOOR, W + 120, 54, '#57534e') +
          rect(-60, FLOOR + 54, W + 120, H, '#1c1917') +
          `<g opacity="${lit}"><path d="M${CX - 90} -60 H${CX + 90} L${CX + 470} ${FLOOR} H${CX - 470}Z" fill="url(#cone)"/><ellipse cx="${CX}" cy="${FLOOR + 14}" rx="480" ry="46" fill="url(#pool)"/></g>`;
        const breathe = 1 + Math.sin(t * 3) * 0.008;
        const him = binder({ lids, look: [looking, 0.1], mouth: t < wake + 1 ? 0.1 : 0.7, brow: 0.2 });
        const sleep =
          t < wake
            ? text(CX + 230 * SIZE, FLOOR - 400 * SIZE - t * 40, 80, '#fff', 'z', 'opacity="0.8"') +
              text(CX + 270 * SIZE, FLOOR - 450 * SIZE - t * 60, 54, '#fff', 'z', 'opacity="0.6"')
            : '';
        return push(t, length, place + at(CX, FLOOR, him, { scale: SIZE * breathe }) + sleep, { to: 1.1 });
      },
      { late: 0.1 }
    );
  }

  function hero(shot) {
    return shell(
      shot,
      (t, length) => {
        const wave = Math.sin(t * 9) * 26;
        const waving = t > 3 * BEAT;
        const him = binder({
          lids: blink(t),
          look: [0, 0],
          mouth: 1,
          brow: 0.25,
          hat: 'helmet',
          left: [-205, -128],
          right: waving ? [238 + wave, -372] : [212, -128],
        });
        const land = spring(t / 0.4);
        return push(
          t,
          length,
          BAY + at(CX, FLOOR + (TALL ? 30 : -12) - (1 - land) * 60, him, { scale: SIZE * (TALL ? 1 : 0.8) }),
          {
            from: 1.12,
            to: 1,
          }
        );
      },
      { size: TALL ? 180 : 116, late: 0.1, lineAt: 2 * BEAT, blow: true }
    );
  }

  function classroom(shot) {
    return shell(shot, (t, length) => {
      const bw = TALL ? 960 : 1240;
      const bx = CX - bw / 2;
      const by = FLOOR - (TALL ? 960 : 720);
      const chalk = (x, y, size, words, from) =>
        text(x, y, size, '#f8fafc', words, `opacity="${clamp((t - from) * 5)}"`);
      const step = TALL ? 0.94 : 0.92;
      const tip = [(TALL ? 150 : 205) + Math.sin(t * 6) * 10, -330];
      const lesson =
        rect(bx - 22, by - 22, bw + 44, (TALL ? 520 : 470) + 44, '#78350f', `rx="8" stroke="${INK}" stroke-width="6"`) +
        rect(bx, by, bw, TALL ? 520 : 470, '#14532d') +
        chalk(bx + 50, by + 100 * step, 84 * step, 'HOSES 101', 0) +
        chalk(bx + 50, by + 200 * step, 56 * step, '1. Point the wet end away from you.', 1.5 * BEAT) +
        chalk(bx + 50, by + 285 * step, 56 * step, '2. AWAY from you.', 3 * BEAT) +
        chalk(bx + 50, by + 370 * step, 56 * step, '3. Kevin.', 4.5 * BEAT);
      const x = TALL ? CX + 210 : CX + 560;
      const him = binder({
        lids: blink(t),
        look: [-0.8, 0.5],
        mouth: 0.4,
        open: Math.max(0, Math.sin(t * 11)) * 0.6,
        left: [-250, -330 + Math.sin(t * 6) * 12],
        right: tip,
      });
      const pointer = at(
        x - 250 * SIZE * 0.86,
        FLOOR + 10 - (330 - Math.sin(t * 6) * 12) * SIZE * 0.86,
        inkline('M20 40 L-190 -120', 10)
      );
      let rookies = '';
      const seats = TALL ? [-330, 0, 330] : [-790, -500, 510, 800];
      seats.forEach((dx, n) => {
        const bob = Math.sin(t * 5 + n * 2) * 7;
        rookies += at(
          CX + dx,
          FLOOR + (TALL ? 40 : 110) + bob,
          `<rect x="-52" y="0" width="104" height="120" fill="#a16207"/><path d="M-150 260 Q-140 84 0 80 Q140 84 150 260Z" fill="#1f2937" stroke="${INK}" stroke-width="7"/>${TALL ? '' : '<path d="M-138 190 H138" stroke="#facc15" stroke-width="20"/>'}` +
            helmet(['#facc15', '#f59e0b', '#facc15', '#f59e0b'][n], '', 0.95, 10),
          { scale: TALL ? 1.02 : 0.95, turn: n === 1 ? 7 : 0 }
        );
      });
      return push(
        t,
        length,
        rect(-60, -60, W + 120, H, '#d6b88a') +
          board('#7c5a3a', '#4a3320') +
          lesson +
          at(x, FLOOR + 10, him, { scale: SIZE * 0.86 }) +
          pointer +
          rookies,
        { to: 1.06 }
      );
    });
  }

  function coffee(shot) {
    return shell(
      shot,
      (t, length) => {
        const tip = 3 * BEAT;
        const poured = clamp((t - tip - 0.12) / 0.5);
        const wet = t > tip + 0.3;
        const slide = out(t / 1.1);
        const x = CX - (TALL ? 60 : 130);
        const k = SIZE * 0.95;
        const top = FLOOR + 6 - 430 * k;
        const mugX = mix(W + 260, x + (TALL ? 330 : 480), slide);
        const lift = out((t - tip + 0.55) / 0.5);
        const mx = mix(mugX, x + 120 * k + 110, lift);
        const my = mix(FLOOR - 6, top - 70, lift);
        const tilt = t < tip ? 0 : mix(0, -112, out((t - tip) / 0.22));
        const mug = at(
          mx,
          my,
          `<path d="M66 -132 q82 -6 74 48 q-8 48 -76 44" fill="none" stroke="${INK}" stroke-width="34"/><path d="M66 -132 q82 -6 74 48 q-8 48 -76 44" fill="none" stroke="#f8fafc" stroke-width="20"/>` +
            rect(-78, -170, 156, 170, '#f8fafc', `rx="16" stroke="${INK}" stroke-width="7"`) +
            `<ellipse cx="0" cy="-166" rx="74" ry="17" fill="#451a03" stroke="${INK}" stroke-width="6"/>` +
            text(0, -88, 34, '#b91c1c', "WORLD'S", MIDDLE) +
            text(0, -52, 34, '#b91c1c', 'OKAYEST', MIDDLE) +
            text(0, -18, 30, INK, 'CHIEF', MIDDLE),
          { turn: tilt, scale: 1.15 }
        );
        const steam =
          t < tip
            ? [0, 1, 2]
                .map(
                  (n) =>
                    `<path d="M${mx - 40 + n * 40} ${my - 215 - ((t * 60 + n * 20) % 60)} q18 -24 0 -48 q-18 -24 0 -48" fill="none" stroke="#fff" stroke-width="8" opacity="0.4" stroke-linecap="round"/>`
                )
                .join('')
            : '';
        const stream =
          poured > 0 && poured < 1
            ? `<path d="M${mx - 150} ${my - 20} Q${mx - 215} ${my + 10} ${mx - 220} ${top + 60}" fill="none" stroke="#78350f" stroke-width="${46 * (1 - poured * 0.6)}" stroke-linecap="round"/>`
            : '';
        let drops = '';
        for (let n = 0; n < 26; n += 1) {
          const s = t - tip - 0.28 - scatter(n, 2) * 0.12;
          if (s < 0 || s > 1) continue;
          const vx = (scatter(n, 5) - 0.5) * 1500;
          const vy = -500 - scatter(n, 6) * 700;
          drops += `<circle cx="${x + vx * s}" cy="${top + 40 + vy * s + 2400 * s * s}" r="${8 + scatter(n, 7) * 16}" fill="#78350f"/>`;
        }
        const puddle = `<ellipse cx="${x + 20}" cy="${FLOOR + 10}" rx="${clamp((t - tip - 0.5) / 1.2) * 360}" ry="26" fill="#78350f"/>`;
        const him = binder({
          lids: wet ? (t < tip + 0.6 ? 1 : Math.max(0.42, blink(t - tip, 1.1, 0.9))) : blink(t),
          look: wet ? [0, 0.1] : [0.9, t > tip - 0.5 ? -0.7 : 0.2],
          wide: wet ? 1 : 1 + 0.18 * clamp((t - tip + 0.5) * 3),
          brow: wet ? 0 : 0.7,
          mouth: wet ? 0 : 0.5,
          open: t > tip - 0.25 && !wet ? 1 : 0,
          stain: clamp((t - tip - 0.25) / 0.35),
        });
        const wall =
          rect(-60, -60, W + 120, H, '#94a3b8') +
          rect(-60, -60, W + 120, FLOOR - 170, '#cbd5e1') +
          rect(
            TALL ? 60 : 150,
            FLOOR - (TALL ? 1010 : 690),
            330,
            262,
            '#fffbeb',
            `stroke="${INK}" stroke-width="6" rx="6"`
          ) +
          text(TALL ? 225 : 315, FLOOR - (TALL ? 940 : 620), 42, '#b91c1c', 'YOUR MOTHER', MIDDLE) +
          text(TALL ? 225 : 315, FLOOR - (TALL ? 888 : 568), 36, INK, 'does not work', MIDDLE) +
          text(TALL ? 225 : 315, FLOOR - (TALL ? 842 : 522), 36, INK, 'here. Neither', MIDDLE) +
          text(TALL ? 225 : 315, FLOOR - (TALL ? 806 : 486) + 8, 36, INK, 'does the sink.', MIDDLE);
        const shake = decay(t - tip - 0.25, 7) * 16;
        return push(
          t,
          length,
          wall +
            board('#a16207', '#713f12') +
            puddle +
            at(x + Math.sin(t * 70) * shake, FLOOR + 6, him, { scale: k }) +
            steam +
            stream +
            mug +
            drops,
          { to: 1.08 }
        );
      },
      {}
    );
  }

  // Under the seat, dark: only what a torch or a pair of eyes gives away.
  function underSeat(t, inside, torch) {
    const roof = FLOOR - (TALL ? 760 : 610);
    let springs = '';
    for (let n = 0; n < 9; n += 1) {
      const x = CX + (n - 4) * (TALL ? 128 : 210);
      springs += `<path d="M${x} ${roof} q52 14 0 28 q-52 14 0 28 q52 14 0 28 q-52 14 0 28" fill="none" stroke="#64748b" stroke-width="9"/>`;
    }
    const fry = (x, turn) =>
      at(x, FLOOR + 40, rect(-60, -11, 120, 22, '#fbbf24', 'rx="5" stroke="#92400e" stroke-width="4"'), { turn });
    const glove = at(
      CX + (TALL ? 380 : 620),
      FLOOR + 34,
      `<path d="M-70 10 V-60 q-4 -46 22 -46 q20 0 20 40 v-78 q0 -30 20 -30 q20 0 20 30 v78 v-60 q0 -28 18 -28 q18 0 18 28 v92 q0 74 -60 74z" fill="#d97706" stroke="#451a03" stroke-width="7"/>`,
      { turn: 66, scale: 1.05 }
    );
    const ball = `<circle cx="${CX - (TALL ? 390 : 640)}" cy="${FLOOR - 28}" r="62" fill="#a3e635" stroke="#3f6212" stroke-width="7"/><path d="M${CX - (TALL ? 440 : 690)} ${FLOOR - 62} q46 34 24 88" stroke="#fff" stroke-width="7" fill="none"/>`;
    return (
      rect(-60, -60, W + 120, H + 120, '#0b1120') +
      rect(-60, FLOOR, W + 120, H, '#1e293b') +
      ball +
      fry(CX - (TALL ? 270 : 440), -14) +
      fry(CX + (TALL ? 230 : 400), 24) +
      glove +
      inside +
      rect(-60, -60, W + 120, roof + 60, '#111827') +
      springs +
      // Everything but the lit part is put back in the dark.
      `<mask id="${scene}dark"><rect x="-60" y="-60" width="${W + 120}" height="${H + 120}" fill="#fff"/><circle cx="${torch.x}" cy="${torch.y}" r="${torch.r}" fill="url(#hole)" opacity="${torch.on}"/></mask>` +
      rect(-60, -60, W + 120, H + 120, '#020617', `opacity="0.86" mask="url(#${scene}dark)"`) +
      `<circle cx="${torch.x}" cy="${torch.y}" r="${torch.r}" fill="url(#torch)" opacity="${torch.on * 0.3}"/>`
    );
  }

  function seat(shot) {
    return shell(
      shot,
      (t, length) => {
        const beam = clamp((t - 3.5 * BEAT) / (3.5 * BEAT));
        const x = mix(-300, W + 500, beam);
        const near = Math.max(0, 1 - Math.abs(x - CX) / 420);
        const seen = beam > 0 && x < CX + 200;
        const passed = x > CX + 260;
        const face = {
          lids: passed ? 0.5 : Math.max(blink(t, 1.3, 0.7), near * 0.35),
          look: seen ? [clamp((CX - x) / 500) * -1, -0.1] : passed ? [0.9, 0] : [Math.sin(t * 2.4), 0],
          brow: passed ? 0.9 : 0.3,
          mouth: passed ? -0.9 : 0.1 + near,
          stain: 1,
          right: near > 0.25 ? [225, -330] : undefined,
        };
        // Turned on his side; the eyes stay bright in the dark.
        const k = SIZE * 0.84;
        const him = at(CX + (TALL ? 0 : -20), FLOOR + 12, binder(face), { scale: k });
        const glow = at(CX + (TALL ? 0 : -20), FLOOR + 12, eyes(face), { scale: k });
        const dust = at(
          CX + (TALL ? 0 : -20) + 30,
          FLOOR + 12 - 432 * k,
          `<path d="M-130 6 q-6 -40 40 -34 q18 -40 60 -16 q44 -30 70 10 q46 -6 40 40z" fill="#94a3b8" stroke="#475569" stroke-width="6"/>`
        );
        return push(
          t,
          length,
          underSeat(t, him + dust, { x, y: FLOOR - 170, r: TALL ? 430 : 470, on: beam > 0 && beam < 1 ? 1 : 0 }) + glow,
          { to: 1.09 }
        );
      },
      { size: TALL ? 96 : 84, late: 0.6 }
    );
  }

  function page(shot) {
    const numbers = [45, 46, 48, 49];
    return shell(shot, (t, length) => {
      const k = TALL ? 1 : 0.92;
      const pw = TALL ? 500 : 620;
      const ph = TALL ? 800 : 680;
      const y = FLOOR - ph + (TALL ? -40 : 30);
      const lines = (x, from, seed) =>
        Array.from({ length: 9 }, (_, n) =>
          rect(x, from + n * 48, (pw - 110) * (0.55 + scatter(n, seed) * 0.4), 12, '#94a3b8', 'rx="6"')
        ).join('');
      // 45, 46, 48; back to 46; and 48 again, faster each time.
      const turns = [
        [1, 0, 1],
        [2, 1, 2],
        [3.5, 2, 1],
        [4.25, 1, 2],
        [4.75, 2, 1],
        [5.25, 1, 2],
      ];
      let shown = 0;
      let turning;
      for (const [beat, a, b] of turns) {
        const since = t - beat * BEAT;
        if (since >= 0.2) shown = b;
        else if (since >= 0) {
          shown = a;
          turning = { a, b, k: since / 0.2 };
        }
      }
      const sheet = (n, face = '') =>
        rect(0, 0, pw, ph, '#fffef5', `stroke="${INK}" stroke-width="5"`) +
        text(58, 118, 84, INK, `PAGE ${numbers[n]}`) +
        lines(58, 170, numbers[n]) +
        face;
      const back = rect(0, 0, pw, ph, '#f5f0dc', `stroke="${INK}" stroke-width="5"`) + lines(58, 90, 9);
      const note =
        shown === 2 && !turning
          ? at(
              pw * 0.56,
              ph * 0.66,
              rect(-190, -96, 380, 200, '#fde047', `stroke="${INK}" stroke-width="5"`) +
                text(0, -20, 54, '#b91c1c', 'where is', MIDDLE) +
                text(0, 48, 66, '#b91c1c', '47 ??', MIDDLE),
              {
                turn: -6,
                scale: t > 5.45 * BEAT ? spring((t - 5.45 * BEAT) / 0.3) : 0,
              }
            )
          : '';
      const under = turning ? (turning.b > turning.a ? turning.b : turning.a) : shown;
      let leaf = '';
      if (turning) {
        const forward = turning.b > turning.a;
        const swing = Math.cos((forward ? turning.k : 1 - turning.k) * Math.PI);
        // Past halfway it is the back of the sheet that shows.
        const face = swing > 0 ? sheet(forward ? turning.a : turning.b) : back;
        leaf = `<g transform="translate(${CX} ${y}) scale(${swing.toFixed(3)} 1)">${face}</g>`;
      }
      const rings = [0.16, 0.5, 0.84]
        .map(
          (n) =>
            `<path d="M${CX - 34} ${y + ph * n} q34 -56 68 0" fill="none" stroke="#475569" stroke-width="17"/><path d="M${CX - 34} ${y + ph * n} q34 -56 68 0" fill="none" stroke="#e2e8f0" stroke-width="9"/>`
        )
        .join('');
      const spread =
        rect(CX - pw - 34, y - 34, 2 * pw + 68, ph + 68, 'url(#cover)', `rx="24" stroke="${INK}" stroke-width="8"`) +
        at(
          CX - pw,
          y,
          rect(0, 0, pw, ph, '#f5f0dc', `stroke="${INK}" stroke-width="5"`) +
            lines(50, 90, 9) +
            `<circle cx="${pw * 0.6}" cy="${ph * 0.74}" r="84" fill="none" stroke="#78350f" stroke-width="15" opacity="0.5"/>`
        ) +
        at(CX, y, sheet(under, note)) +
        leaf +
        rings;
      return push(
        t,
        length,
        rect(-60, -60, W + 120, H + 120, '#5b3a1e') +
          rect(-60, FLOOR * 0.3, W + 120, 10, '#432a15') +
          rect(-60, FLOOR * 0.72, W + 120, 10, '#432a15') +
          `<g transform="translate(${CX} ${FLOOR / 2}) scale(${k}) translate(${-CX} ${-FLOOR / 2})">${spread}</g>`,
        { to: 1.08 }
      );
    });
  }

  const NOTES = [
    ['see blue tab', '(not THAT blue)'],
    ['ask Linda', ''],
    ['14 = 41', 'on Tuesdays'],
    ['OLD', 'but still true'],
    ['NEW', 'but wrong'],
    ['Linda knows', ''],
    ['do not remove', '(removed)'],
    ['ask Linda', 'AGAIN'],
    ['??', ''],
    ['only if raining', ''],
    ['L. says no', ''],
    ['see page 47', ''],
  ];
  function notes(shot) {
    const across = TALL ? 3 : 4;
    const colours = ['#fde047', '#f9a8d4', '#86efac', '#7dd3fc', '#fdba74'];
    return shell(
      shot,
      (t, length) => {
        const k = SIZE * 0.95;
        const lost = clamp((t - 0.8) / 1.2);
        const him = binder({
          lids: blink(t, 1.6, 0.5),
          look: [Math.cos(t * 6) * lost, Math.sin(t * 6) * lost],
          mouth: -0.3,
          brow: 0.7,
          stain: 1,
          left: [-228, -330],
          right: [228, -330],
        });
        const cw = W / across;
        const ch = (FLOOR + 60) / (TALL ? 4 : 3);
        const stuck = NOTES.map(([a, b], n) => {
          const since = t - 0.12 - n * 0.13;
          if (since < 0) return '';
          const col = n % across;
          const row = Math.floor(n / across);
          const x = (TALL ? (col + 0.5) * cw : [0.1, 0.29, 0.71, 0.9][col] * W) + (scatter(n, 1) - 0.5) * 24;
          // One lands on his forehead.
          const y = (row + 0.5) * ch + (scatter(n, 2) - 0.5) * 40 - (TALL && n === 7 ? 64 : 0);
          const s = mix(2.4, 1, out(since / 0.16)) * (TALL ? 1.04 : 1.12);
          return at(
            x,
            y,
            rect(-140, -92, 280, 184, colours[n % 5], `stroke="${INK}" stroke-width="5"`) +
              text(0, b ? -8 : 14, 41, INK, a, MIDDLE) +
              text(0, 42, 32, '#b91c1c', b, MIDDLE),
            {
              turn: (scatter(n, 4) - 0.5) * 22,
              scale: s,
            }
          );
        });
        const inFront = (n) => (TALL ? n === 7 : false);
        const wall = rect(-60, -60, W + 120, H, '#a8a29e') + board('#57534e', '#292524');
        return push(
          t,
          length,
          wall +
            stuck.filter((_, n) => !inFront(n)).join('') +
            at(CX, FLOOR + 40, him, { scale: k * 0.86 }) +
            stuck.filter((_, n) => inFront(n)).join(''),
          { to: 1.07 }
        );
      },
      { late: 0.2 }
    );
  }

  const palm = (x, y, scale, sway = 0) =>
    at(
      x,
      y,
      `<path d="M-18 0 Q-46 -190 26 -390 L54 -384 Q2 -190 26 0Z" fill="#92400e" stroke="${INK}" stroke-width="6"/>` +
        [-165, -128, -78, -30, 12, 48]
          .map((turn) =>
            at(
              38,
              -388,
              `<path d="M0 0 Q90 -60 210 24 Q104 6 0 0Z" fill="#16a34a" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>`,
              { turn: turn + sway }
            )
          )
          .join(''),
      { scale }
    );

  function postcard(shot) {
    return shell(
      shot,
      (t, length) => {
        const land = clamp(t / 0.16);
        const cw = 860;
        const x = TALL ? CX : CX - 330;
        const y = TALL ? 500 : 400;
        const card = at(
          x,
          y,
          rect(-cw / 2 - 24, -304, cw + 48, 608, '#fff', `stroke="${INK}" stroke-width="6" rx="6"`) +
            `<clipPath id="${scene}view"><rect x="${-cw / 2}" y="-280" width="${cw}" height="560"/></clipPath><g clip-path="url(#${scene}view)">` +
            rect(-cw / 2, -280, cw, 560, 'url(#dusk)') +
            '<circle cx="250" cy="-120" r="82" fill="#fde047"/>' +
            rect(-cw / 2, 90, cw, 200, 'url(#sea)') +
            `<path d="M${-cw / 2} 290 V190 Q-100 120 ${cw / 2} 220 V290Z" fill="#fde68a"/>` +
            palm(-330, 250, 0.98) +
            '</g>' +
            text(
              60,
              -34,
              58,
              '#fff',
              'Greetings from',
              `${MIDDLE} stroke="${INK}" stroke-width="12" paint-order="stroke"`
            ) +
            text(60, 96, 142, '#dc2626', 'FLORIDA', `${MIDDLE} stroke="#fff" stroke-width="20" paint-order="stroke"`) +
            text(110, 236, 52, INK, 'Good luck!! — Linda', MIDDLE),
          { turn: mix(-24, -5, land), scale: mix(2.6, TALL ? 1.08 : 1, land ** 0.6) }
        );
        const him = binder({
          lids: Math.max(0.12, blink(t, 1.4, 1)),
          look: TALL ? [0, -1] : [-1, -0.6],
          mouth: -0.9 - Math.sin(t * 26) * 0.12,
          brow: 1.2,
          stain: 1,
          tear: clamp((t - 2 * BEAT) / 1.1) * (t < 2 * BEAT + 1.1 ? 1 : 0),
        });
        return push(
          t,
          length,
          rect(-60, -60, W + 120, H, '#44403c') +
            board('#292524', '#1c1917') +
            at(TALL ? CX : CX + 520, FLOOR + 20, him, { scale: SIZE * (TALL ? 0.6 : 0.88) }) +
            card,
          { to: 1.05 }
        );
      },
      { blow: true, late: 0.25 }
    );
  }

  const CONFETTI = Array.from({ length: 150 }, (_, n) => ({
    x: scatter(n, 11) * W,
    y: scatter(n, 12),
    fall: 260 + scatter(n, 13) * 330,
    fill: ['#ef4444', '#3b82f6', '#facc15', '#22c55e', '#ffffff', '#f97316'][n % 6],
    spin: 180 + scatter(n, 14) * 500,
  }));

  function party(shot) {
    const top = TALL ? 210 : 56;
    const flags = Array.from({ length: TALL ? 9 : 15 }, (_, n) => {
      const step = W / (TALL ? 9 : 15);
      const x = n * step;
      const sag = (s) => Math.sin((s / W) * Math.PI) * 46;
      return `<path d="M${x} ${top - 40 + sag(x)} L${x + step} ${top - 40 + sag(x + step)} L${x + step / 2} ${top + 50 + sag(x + step / 2)}Z" fill="${['#ef4444', '#f8fafc', '#2563eb'][n % 3]}" stroke="${INK}" stroke-width="5"/>`;
    }).join('');
    return shell(
      shot,
      (t, length) => {
        const pop = 2 * BEAT;
        const salute = t > pop;
        const k = SIZE * (TALL ? 0.98 : 0.75);
        const him = binder({
          lids: Math.max(0.1, blink(t, 1.7, 0.6)),
          look: [0, -0.35],
          mouth: salute ? 0.9 : 0.2,
          brow: 0.9,
          hat: 'party',
          stain: 0.55,
          tear: clamp((t - 4 * BEAT) / 1.3) * (t < 4 * BEAT + 1.3 ? 1 : 0),
          right: salute ? [mix(215, 118, out((t - pop) / 0.2)), mix(-120, -322, out((t - pop) / 0.2))] : [215, -120],
        });
        const by = TALL ? 300 : 132;
        const banner = at(
          CX,
          by,
          `<path d="M-470 -58 Q0 -20 470 -58 V62 Q0 100 -470 62Z" fill="#fffbeb" stroke="${INK}" stroke-width="7"/>` +
            text(0, 40, 82, '#b91c1c', 'HAPPY RETIREMENT', MIDDLE),
          { turn: Math.sin(t * 2) * 1.2, scale: TALL ? 1.02 : 1 }
        );
        const cakeX = CX + (TALL ? 380 : 560);
        const cake = at(
          cakeX,
          FLOOR + 40,
          rect(-150, -40, 300, 26, '#e2e8f0', `rx="12" stroke="${INK}" stroke-width="6"`) +
            rect(-126, -170, 252, 132, '#f9a8d4', `rx="12" stroke="${INK}" stroke-width="6"`) +
            `<path d="M-126 -150 q0 58 32 26 q24 44 48 2 q24 48 48 0 q26 44 50 -4 q30 40 74 -24 v-20 q0 -12 -12 -12 h-228 q-12 0 -12 12z" fill="#fff" stroke="${INK}" stroke-width="5"/>` +
            text(0, -64, 40, '#9d174d', '1987', MIDDLE) +
            [-60, 0, 60]
              .map(
                (x) =>
                  rect(x - 7, -232, 14, 52, '#60a5fa', `stroke="${INK}" stroke-width="4"`) +
                  `<path d="M${x} ${-268 - Math.sin(t * 17 + x) * 5} q17 24 0 36 q-17 -12 0 -36" fill="#f59e0b"/>`
              )
              .join(''),
          { scale: TALL ? 0.9 : 1.15 }
        );
        const bits = CONFETTI.map((c, n) => {
          const s = t - pop - scatter(n, 15) * 0.5;
          if (s < 0) return '';
          const y = -40 - c.y * 700 + s * (c.fall + 260);
          return `<g transform="translate(${c.x + Math.sin(s * 3 + n) * 36} ${y}) rotate(${s * c.spin}) scale(1 ${Math.cos(s * 6 + n).toFixed(2)})">${rect(-13, -8, 26, 16, c.fill)}</g>`;
        }).join('');
        return push(
          t,
          length,
          BAY + flags + banner + cake + at(CX - (TALL ? 90 : 0), FLOOR + 30, him, { scale: k }) + bits,
          { to: 1.1, y: FLOOR - 330 }
        );
      },
      { late: 0.2 }
    );
  }

  const chair = (x, inside, towel) =>
    at(
      x,
      FLOOR + 60,
      inkline('M-190 0 L-120 -130 M170 0 L120 -110 M-60 0 L-20 -100', 15) +
        `<path d="M-230 -330 L-120 -116 L210 -116 L222 -84 L-146 -84 L-262 -316Z" fill="${towel}" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>` +
        inside,
      { scale: TALL ? 0.98 : 1.18 }
    );

  /** Linda, behind her paper. */
  const linda = (t) =>
    `<path d="M-30 -120 H200 q24 0 24 22 v14 H-40z" fill="#f59e0b" stroke="${INK}" stroke-width="6"/><path d="M200 -104 q46 -8 52 -44" stroke="#fcd9b6" stroke-width="26" fill="none" stroke-linecap="round"/>` +
    `<path d="M-190 -236 Q-90 -300 20 -236 L46 -112 H-130Z" fill="#7c3aed" stroke="${INK}" stroke-width="6"/>` +
    `<path d="M-262 -330 Q-90 -430 82 -330 Q-90 -290 -262 -330Z" fill="#fde68a" stroke="${INK}" stroke-width="7"/><path d="M-172 -362 Q-90 -474 -8 -362Z" fill="#fde68a" stroke="${INK}" stroke-width="7"/><path d="M-172 -360 Q-90 -336 -8 -360" stroke="#dc2626" stroke-width="16" fill="none"/>` +
    `<g transform="rotate(${Math.sin(t * 1.6) * 2} -60 -210)"><path d="M-214 -316 L-70 -300 L74 -316 V-150 L-70 -134 L-214 -150Z" fill="#fff" stroke="${INK}" stroke-width="6"/><path d="M-70 -300 V-134" stroke="${INK}" stroke-width="4"/>${text(-142, -264, 25, INK, 'FLORIDA', MIDDLE)}${text(2, -264, 25, INK, 'NEWS', MIDDLE)}` +
    [0, 1, 2, 3]
      .map((n) => rect(-198, -244 + n * 22, 112, 8, '#94a3b8') + rect(-52, -244 + n * 22, 110, 8, '#94a3b8'))
      .join('') +
    `</g><circle cx="-214" cy="-222" r="17" fill="#fcd9b6" stroke="${INK}" stroke-width="5"/><circle cx="74" cy="-222" r="17" fill="#fcd9b6" stroke="${INK}" stroke-width="5"/>`;

  function beach(shot) {
    return shell(
      shot,
      (t, length) => {
        const horizon = FLOOR - (TALL ? 420 : 330);
        const waves = [0, 1, 2]
          .map(
            (n) =>
              `<path d="M-80 ${horizon + 70 + n * 62} ${Array.from({ length: 16 }, () => 'q40 -20 80 0 q40 20 80 0').join(' ')}" transform="translate(${Math.sin(t * 1.4 + n) * 40 - 40} 0)" fill="none" stroke="#fff" stroke-width="7" opacity="0.5"/>`
          )
          .join('');
        const drink = (x, y) =>
          at(
            x,
            y,
            `<path d="M-32 -76 H32 L20 6 H-20Z" fill="#fb923c" stroke="${INK}" stroke-width="5"/><path d="M8 -76 L30 -130" stroke="#ef4444" stroke-width="8"/><path d="M-58 -96 Q-20 -146 22 -104Z" fill="#ec4899" stroke="${INK}" stroke-width="5"/><path d="M-20 -118 L-8 -60" stroke="${INK}" stroke-width="5"/>`
          );
        const sip = Math.sin(t * 2.2) * 8;
        const him =
          at(
            -40,
            -104,
            binder({ shades: true, mouth: 1, brow: 0.1, stain: 1, right: [222, -250 + sip], left: [-205, -300] }),
            { turn: -17, scale: 0.8 }
          ) + drink(190, -262 + sip * 0.7);
        const gull = (n) => {
          const x = ((t * 130 + n * 420) % (W + 300)) - 150;
          const flap = Math.sin(t * 8 + n * 2) * 18;
          return inkline(
            `M${x - 48} ${horizon - 270 - n * 70 - flap} Q${x - 18} ${horizon - 296 - n * 70} ${x} ${horizon - 260 - n * 70} Q${x + 18} ${horizon - 296 - n * 70} ${x + 48} ${horizon - 270 - n * 70 - flap}`,
            7
          );
        };
        const gap = TALL ? 262 : 370;
        return push(
          t,
          length,
          rect(-60, -60, W + 120, horizon + 60, 'url(#dusk)') +
            `<circle cx="${W * 0.72}" cy="${horizon - 330}" r="${TALL ? 120 : 105}" fill="#fde047"/><circle cx="${W * 0.72}" cy="${horizon - 330}" r="${(TALL ? 160 : 140) + Math.sin(t * 3) * 8}" fill="#fde047" opacity="0.3"/>` +
            gull(0) +
            gull(1) +
            rect(-60, horizon, W + 120, 400, 'url(#sea)') +
            waves +
            `<path d="M-60 ${horizon + 240} Q${CX} ${horizon + 170} ${W + 60} ${horizon + 250} V${H + 60} H-60Z" fill="#fcd34d"/>` +
            palm(TALL ? 60 : 130, FLOOR + 30, TALL ? 1.9 : 1.75, Math.sin(t * 1.5) * 3) +
            chair(CX + gap, linda(t), '#38bdf8') +
            chair(CX - gap + 30, him, '#f43f5e'),
          { from: 1.08, to: 1 }
        );
      },
      { size: TALL ? 120 : 104, late: 0.15, lineAt: 2.5 * BEAT }
    );
  }

  function lost(shot) {
    return shell(
      shot,
      (t, length) => {
        const wake = 2 * BEAT;
        const face = {
          lids: t < wake ? 1 : Math.max(1 - out((t - wake) / 0.25), blink(t - wake, 1.2, 0.8)),
          look: t > 5 * BEAT ? [0, 0] : [Math.sin((t - wake) * 3.4), 0],
          brow: 0.25,
          gap: 92,
          y: -178,
        };
        const sheet =
          `<path d="M-138 6 L-150 -330 L96 -340 L150 -286 L142 0Z" fill="#fffef5" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/><path d="M96 -340 L98 -284 L150 -286Z" fill="#d6d3d1" stroke="${INK}" stroke-width="5"/>` +
          text(-6, -258, 48, INK, 'PAGE 47', MIDDLE) +
          rect(-104, -84, 200, 11, '#94a3b8', 'rx="5"') +
          rect(-104, -54, 160, 11, '#94a3b8', 'rx="5"') +
          inkline(`M-26 -112 Q-4 ${-112 + 20 * clamp((t - 5 * BEAT) * 4)} 20 -112`, 7);
        const k = SIZE * 0.95;
        const lit = 0.9 * out((t - 3 * BEAT) / 0.5) * (1 - clamp((t - (length - 0.35)) / 0.12));
        const x = CX + (TALL ? 0 : 60);
        const awake = t > length - 0.3 ? '' : at(x, FLOOR + 16, eyes(face), { scale: k, turn: -4 });
        return push(
          t,
          length,
          underSeat(
            t,
            at(x, FLOOR + 16, sheet + eyes({ ...face, lids: Math.min(face.lids, 0.99) }), { scale: k, turn: -4 }),
            {
              x,
              y: FLOOR - 200,
              r: TALL ? 470 : 480,
              on: lit,
            }
          ) + (t < wake ? '' : awake),
          { to: 1.08 }
        );
      },
      { late: 3 * BEAT }
    );
  }

  // What ../binder-shorts/shorts.js draws its own scenes with.
  window.AD_STORY = {
    INK,
    MIDDLE,
    SIZE,
    at,
    rect,
    text,
    inkline,
    blink,
    eyes,
    binder,
    helmet,
    shell,
    push,
    palm,
    chair,
    linda,
  };
  return { shelf, hero, class: classroom, coffee, seat, page, notes, postcard, party, beach, lost };
};
