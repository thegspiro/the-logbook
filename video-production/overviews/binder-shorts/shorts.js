// The Binder's everyday problems: the drawn scenes of the eight shorts. Runs after
// ../ad-60-seconds/story.js, whose Binder, places and props these are drawn with, and
// adds its scenes to that file's. Tall only: the words stand above the picture, clear
// of the title and buttons the Shorts feed lays over the bottom of the screen.
(() => {
  const story = window.AD_MAKERS;
  window.AD_MAKERS = (kit) => {
    const theirs = story(kit);
    const { clamp, mix, out, spring, decay, scatter, W, H, BEAT } = kit;
    const { INK, MIDDLE, SIZE, at, rect, text, inkline, blink, eyes, binder, helmet, shell, push, chair, linda } =
      window.AD_STORY;
    const CX = W / 2;
    const FLOOR = 1430;
    const BIG = SIZE * 1.02;
    const told = (shot, art, options = {}) => shell(shot, art, { above: true, late: 0, size: 108, ...options });
    const line = `stroke="${INK}" stroke-width="7" stroke-linejoin="round"`;
    const thin = `stroke="${INK}" stroke-width="5" stroke-linejoin="round"`;
    const beats = (t) => t / BEAT;
    /** 0 before `from`, 1 after `to`, both in beats. */
    const between = (t, from, to) => clamp((beats(t) - from) / (to - from));

    const wall = (paint, floor, edge) =>
      rect(-60, -60, W + 120, H + 120, paint) +
      rect(-60, FLOOR, W + 120, H, floor) +
      rect(-60, FLOOR, W + 120, 14, edge);
    const poster = (x, y, w, h, words, fill = '#fffbeb') =>
      rect(x, y, w, h, fill, `${thin} rx="6"`) +
      words.map(([size, colour, one, dy]) => text(x + w / 2, y + dy, size, colour, one, MIDDLE)).join('');
    const scribble = (x, y, w, rows, seed, gap = 34) =>
      Array.from({ length: rows }, (_, n) =>
        rect(x, y + n * gap, w * (0.5 + scatter(n, seed) * 0.5), 10, '#94a3b8', 'rx="5"')
      ).join('');
    /** A pointing hand on a uniform sleeve, its fingertip on (0, 0), reaching in from the right. */
    const finger = (stripes = 3) =>
      `<path d="M190 -74 L620 -120 V110 L190 66Z" fill="#1e293b" ${line}/>` +
      Array.from({ length: stripes }, (_, n) => rect(236 + n * 44, -84, 20, 158, '#facc15')).join('') +
      rect(168, -72, 40, 140, '#f8fafc', `rx="8" ${thin}`) +
      `<path d="M8 -20 H104 Q120 -62 172 -58 V56 Q120 66 92 44 L84 22 H8 Q-16 0 8 -20Z" fill="#e0ac7e" ${line}/>` +
      inkline('M100 -16 q22 4 20 26 M96 22 q26 0 30 18', 5);

    /** A member from the chest up, standing on (0, 0). */
    function person({ skin = '#e0ac7e', hair = '#44403c', cap, face = {}, coat = '#1e293b', open = 0 }) {
      return (
        `<path d="M-150 0 Q-146 -140 -52 -156 H52 Q146 -140 150 0Z" fill="${coat}" ${line}/>` +
        `<path d="M-34 -160 L0 -96 L34 -160Z" fill="#f8fafc" ${thin}/><path d="M-11 -124 h22 l8 70 l-19 24 l-19 -24z" fill="#0f172a"/>` +
        `<circle cx="78" cy="-84" r="17" fill="#facc15" ${thin}/>` +
        `<rect x="-86" y="-370" width="172" height="216" rx="80" fill="${skin}" ${line}/>` +
        (cap
          ? `<path d="M-104 -330 Q-110 -420 0 -424 Q110 -420 104 -330Z" fill="#f8fafc" ${line}/><path d="M-112 -330 Q0 -372 112 -330 Q60 -300 0 -304 Q-60 -300 -112 -330Z" fill="${INK}"/><circle cx="0" cy="-376" r="18" fill="#facc15" ${thin}/>`
          : `<path d="M-92 -286 Q-104 -404 0 -404 Q104 -404 92 -286 Q60 -350 0 -346 Q-60 -350 -92 -286Z" fill="${hair}" ${line}/>`) +
        `<g transform="translate(0 -92) scale(0.8)">${eyes({ gap: 84, y: -218, wide: 0.72, ...face }).replaceAll('#b91c1c', skin)}</g>` +
        (open > 0
          ? `<ellipse cx="0" cy="-198" rx="22" ry="${6 + open * 16}" fill="#450a0a" ${thin}/>`
          : inkline('M-22 -198 H22', 6))
      );
    }

    // ---- 1. How many hours? ----------------------------------------------------

    const OFFICE =
      wall('#b6c2cf', '#6b4f3a', '#4a3728') +
      rect(-60, 1180, W + 120, 250, '#93a3b3') +
      rect(CX - 370, 486, 740, 132, '#fffbeb', `${thin} rx="8"`) +
      text(CX - 336, 574, 54, INK, 'DAYS SINCE LAST KEVIN:') +
      text(CX + 268, 594, 110, '#b91c1c', '0');

    function asked(shot) {
      return told(
        shot,
        (t, length) => {
          const tap = [0.6, 1.6, 2.6].map((at) => decay(t - at * BEAT, 8)).reduce((a, b) => a + b, 0);
          const near = 1 - out(t / 0.22);
          const awake = beats(t) > 1.6;
          const him = binder({
            lids: awake ? blink(t, 1.7, 1) : 1,
            look: [0.8, -0.4],
            wide: awake ? 1.12 : 1,
            brow: awake ? 0.7 : 0,
            mouth: awake ? -0.2 : 0.2,
          });
          return push(
            t,
            length,
            OFFICE +
              at(CX - 60 - tap * 14, FLOOR + 16, him, { scale: BIG, turn: -tap * 3 }) +
              at(CX + 210 + near * 700 + (1 - clamp(tap)) * 46, 1020, finger(), { scale: 1.05, turn: -6 }),
            { y: 1000, to: 1.06 }
          );
        },
        { size: 100 }
      );
    }

    const HEADINGS = ['MENU', '1994', 'KEVIN?', 'RAFFLE', 'PAGE 46', 'BYLAWS', 'CHILI', 'KEYS??'];
    function flipping(shot) {
      return told(shot, (t, length) => {
        const speed = 1 + beats(t) / 5;
        const shake = Math.sin(t * 46) * 5 * speed;
        let flying = '';
        for (let n = 0; n < 34; n += 1) {
          // Each page leaves a little sooner after the one before it.
          const since = t - length * (1 - (1 - n / 34) ** 0.62);
          if (since < 0 || since > 1.5) continue;
          const side = n % 2 ? 1 : -1;
          const vx = side * (160 + scatter(n, 3) * 620);
          const x = CX + vx * since;
          const y = FLOOR - 430 * BIG - (760 + scatter(n, 4) * 420) * since + 900 * since * since;
          flying += at(
            x,
            y,
            rect(-95, -125, 190, 250, '#fffef5', `${thin} rx="4"`) +
              text(0, -72, 42, INK, HEADINGS[n % HEADINGS.length], MIDDLE) +
              scribble(-70, -44, 140, 4, n),
            { turn: side * since * (180 + scatter(n, 5) * 260), scale: 1.1 }
          );
        }
        const whirl = Array.from({ length: 5 }, (_, n) => {
          const turn = ((t * 520 * speed + n * 36) % 180) - 90;
          return at(CX + shake + 10, FLOOR - 420 * BIG, rect(-6, -300, 250, 300, '#f8fafc', `${thin} rx="4"`), {
            turn: turn * 0.55,
            scale: 0.9,
          });
        }).join('');
        const him = binder({
          look: [Math.sin(t * 13 * speed), 0.3],
          wide: 1.14,
          brow: 0.9,
          open: 0.5 + Math.sin(t * 19) * 0.4,
          left: [-250, -320 + Math.sin(t * 22) * 60],
          right: [250, -320 - Math.sin(t * 22) * 60],
        });
        return push(t, length, OFFICE + whirl + at(CX + shake, FLOOR + 16, him, { scale: BIG }) + flying, {
          y: 1000,
          to: 1.08,
        });
      });
    }

    const heldUp = (t, inside, face, { w = 330, h = 290 } = {}) => {
      const up = spring(t / 0.35);
      const him = binder({ left: [-190, -150], right: [205, -150], ...face });
      return (
        at(CX, FLOOR + 16, him, { scale: BIG }) +
        at(
          CX,
          mix(FLOOR + 260, FLOOR - 62, up),
          rect(-w, -h / 2 - 60, w * 2, h, '#fffef5', `${line} rx="6"`) +
            inside +
            [-1, 1]
              .map((side) => `<circle cx="${side * w}" cy="-20" r="30" fill="#fff" stroke="${INK}" stroke-width="9"/>`)
              .join(''),
          { turn: -3 }
        )
      );
    };

    function between4(shot) {
      return told(shot, (t, length) => {
        const page =
          text(-290, -130, 60, INK, 'KEVIN') +
          text(-290, -20, 78, INK, 'HOURS:') +
          text(0, 0, 150, '#1d4ed8', '40') +
          // One digit wide, so it reads as a number in the forties, and off centre,
          // so a little of the pen shows at its edge.
          `<ellipse cx="115" cy="-65" rx="50" ry="54" fill="#7f4a1c"/><circle cx="115" cy="-65" r="57" fill="none" stroke="#78350f" stroke-width="7" opacity="0.45"/><circle cx="212" cy="-4" r="9" fill="#78350f"/><circle cx="196" cy="-142" r="6" fill="#78350f"/>`;
        const face = { look: [Math.sin(t * 3) * 0.7, -0.6], brow: 0.8, mouth: 0.5, lids: blink(t, 1.1, 0.7) };
        return push(t, length, OFFICE + heldUp(t, page, face), { y: 1000, to: 1.06 });
      });
    }

    // ---- 2. Anyone free tonight? -------------------------------------------------

    const TABLE = (() => {
      let planks = rect(-60, -60, W + 120, H + 120, '#7c4a21');
      for (let n = 0; n < 12; n += 1)
        planks +=
          rect(-60, n * 178, W + 120, 9, '#4a2a10') +
          rect(scatter(n, 2) * 700, n * 178 + 60, 260, 6, '#5f3817', 'rx="3"') +
          rect(scatter(n, 3) * 700, n * 178 + 118, 180, 6, '#5f3817', 'rx="3"');
      return planks;
    })();

    const emoji = (x, y, size, one) =>
      `<text x="${x}" y="${y}" font-size="${size}" style="font-family:'Noto Color Emoji'">${one}</text>`;
    // [who, words, or a picture's height]
    const REPLIES = [
      ['Mike', '👍'],
      ['Tony', 'which night'],
      ['555-0142', 'who is this'],
      ['Sue', 'tonight TONIGHT??'],
      ['Big Al', null, 330],
      ['Tony', 'nice bark on that'],
      ['Mike', '👍'],
      ['Jen', 'cant, sorry'],
      ['Kevin', 'who has my boots'],
      ['Big Al', 'low and slow baby'],
      ['555-0142', 'please stop texting me'],
      ['Mike', '👍'],
      ['Tony', 'so which night'],
      ['Kevin', 'found my boots'],
      ['Sue', 'wrong chat lol'],
    ];
    const brisket =
      `<clipPath id="plate"><rect x="0" y="0" width="470" height="300" rx="34"/></clipPath><g clip-path="url(#plate)">${rect(0, 0, 470, 300, '#d6b88a')}` +
      `<ellipse cx="235" cy="176" rx="205" ry="96" fill="#f8fafc" ${thin}/><path d="M80 170 Q90 84 230 88 Q380 90 392 168 Q390 226 236 226 Q86 226 80 170Z" fill="#3b1a0b" ${line}/>` +
      [0, 1, 2, 3]
        .map((n) => `<path d="M${270 + n * 28} 100 q-24 60 0 120" fill="none" stroke="#b45309" stroke-width="9"/>`)
        .join('') +
      `<path d="M170 66 q16 -20 0 -40 M230 60 q16 -20 0 -40 M290 66 q16 -20 0 -40" fill="none" stroke="#fff" stroke-width="7" opacity="0.8"/></g>`;

    /** The group text, its latest message at the bottom; `shown` replies have come in. */
    function chat(id, shown, fresh) {
      const w = 700;
      const h = 1080;
      let y = h - 60;
      const bubbles = [];
      const all = [['Captain', ['Need a driver', 'tonight. Anyone?']], ...REPLIES];
      for (let n = Math.min(shown, all.length - 1); n >= 0 && y > 60; n -= 1) {
        const [who, words, picture] = all[n];
        const rows = Array.isArray(words) ? words : [words];
        const tall = picture ? 300 : rows.length * 62 + 38;
        const wide = picture
          ? 470
          : Math.max(...rows.map((row) => (row === '👍' ? 120 : Math.min(600, row.length * 28 + 66))));
        y -= tall;
        const pop = n === shown && fresh < 1 ? spring(fresh) : 1;
        const inside = picture
          ? brisket
          : rect(0, 0, wide, tall, n ? '#e2e8f0' : '#2563eb', 'rx="38"') +
            rows
              .map((row, r) =>
                row === '👍'
                  ? emoji(26, 76, 60, row)
                  : text(
                      32,
                      66 + r * 62,
                      50,
                      n ? INK : '#fff',
                      row,
                      'textLength="' + (wide - 64) + '" lengthAdjust="spacingAndGlyphs"'
                    )
              )
              .join('');
        bubbles.push(at(-w / 2 + 40, y, `<g transform="scale(${pop})">${inside}</g>`));
        bubbles.push(text(-w / 2 + 56, y - 14, 30, '#64748b', who));
        y -= 66;
      }
      return (
        rect(-w / 2 - 26, -120, w + 52, h + 170, '#0f172a', `rx="84" stroke="#475569" stroke-width="8"`) +
        `<clipPath id="${id}"><rect x="${-w / 2}" y="-96" width="${w}" height="${h + 122}" rx="62"/></clipPath><g clip-path="url(#${id})">` +
        rect(-w / 2, -96, w, h + 122, '#ffffff') +
        bubbles.join('') +
        rect(-w / 2, -96, w, 132, '#f1f5f9') +
        rect(-w / 2, 34, w, 4, '#cbd5e1') +
        text(0, -14, 46, INK, 'STATION 2', MIDDLE) +
        text(0, 20, 28, '#64748b', '47 people', MIDDLE) +
        '</g>'
      );
    }

    function buzz(shot) {
      return told(
        shot,
        (t, length) => {
          const ring = [0, 1.6, 3.2].reduce((most, n) => Math.max(most, t >= n * BEAT ? decay(t - n * BEAT, 5) : 0), 0);
          const x = CX + Math.sin(t * 120) * 16 * ring;
          return push(
            t,
            length,
            TABLE + at(x, 720, chat('asking', 0, spring(t / 0.25)), { turn: -4 + ring * Math.sin(t * 90) }),
            {
              y: 1150,
              to: 1.05,
            }
          );
        },
        { size: 104 }
      );
    }

    function replies(shot) {
      const made = told(
        shot,
        (t, length) => {
          const pace = length / (REPLIES.length + 1.5);
          const shown = Math.min(REPLIES.length, 1 + Math.floor(t / pace));
          const fresh = (t - (shown - 1) * pace) / 0.14;
          const hit = decay(t - (shown - 1) * pace, 16);
          return push(
            t,
            length,
            TABLE + at(CX + Math.sin(t * 130) * 9 * hit, 720, chat('answers', shown, fresh), { turn: 2 }),
            {
              y: 1150,
              to: 1.07,
            }
          );
        },
        { size: 150 }
      );
      // The count runs up with them.
      const words = made.el.querySelector('.told span');
      const draw = made.draw;
      const length = shot.beats * BEAT;
      made.draw = (t) => {
        draw(t);
        words.textContent = `${Math.max(1, Math.round(46 * clamp(t / (length - 0.7)) ** 1.4))} replies.`;
      };
      return made;
    }

    function noDrivers(shot) {
      return told(
        shot,
        (t, length) => {
          const him = binder({
            look: [0.55, 1],
            lids: Math.max(0.35, blink(t, 1.2, 0.8)),
            brow: 0.9,
            mouth: -0.9,
            left: [-205, -100],
            right: [205, -100],
          });
          const phone = at(
            CX + 330,
            FLOOR + 40,
            `<g transform="rotate(8)">${rect(-105, -330, 210, 350, '#0f172a', `rx="30" stroke="#475569" stroke-width="6"`)}${rect(-90, -312, 180, 314, '#fff', 'rx="20"')}` +
              [0, 1, 2, 3, 4]
                .map((n) => rect(-76, -290 + n * 58, 70 + scatter(n, 9) * 80, 40, n ? '#e2e8f0' : '#2563eb', 'rx="16"'))
                .join('') +
              '</g>'
          );
          return push(
            t,
            length,
            wall('#94a3b8', '#7c4a21', '#4a2a10') +
              rect(-60, 1200, W + 120, 230, '#7f8ea1') +
              at(CX - 110, FLOOR + 16, him, { scale: BIG * 0.96 }) +
              phone,
            { y: 1000, to: 1.1 }
          );
        },
        { size: 140 }
      );
    }

    // ---- 3. Linda would know -------------------------------------------------------

    const coat = (number) =>
      `<path d="M-40 -8 Q0 -40 40 -8" fill="none" stroke="#475569" stroke-width="12"/>` +
      `<path d="M-62 0 H62 L142 74 L176 420 L106 430 L96 220 V500 H-96 V220 L-106 430 L-176 420 L-142 74Z" fill="#c2965a" ${line}/>` +
      `<path d="M0 6 V500" stroke="${INK}" stroke-width="5"/><path d="M-62 0 L-20 60 L0 14 L20 60 L62 0Z" fill="#8a6231" ${thin}/>` +
      rect(-96, 380, 192, 26, '#d9f99d', thin) +
      rect(-96, 190, 192, 26, '#d9f99d', thin) +
      `<path d="M-172 350 L-102 360 M102 360 L172 350" stroke="#d9f99d" stroke-width="24"/>` +
      text(-48, 310, 64, INK, number, MIDDLE);

    function rack(shot) {
      return told(
        shot,
        (t, length) => {
          const swing = Math.sin(t * 5) * 9 * Math.exp(-t * 0.5);
          const hooks = [-1, 0, 1]
            .map((n) => {
              const x = CX + n * 375;
              return (
                rect(x - 82, 700, 164, 92, '#fffbeb', `rx="8" ${thin}`) +
                text(x, 768, 72, n ? INK : '#b91c1c', String(14 + n), MIDDLE) +
                inkline(`M${x} 792 V838 q0 32 30 32`, 16) +
                (n
                  ? at(x, 876, coat(String(14 + n)), { scale: 1.08 })
                  : at(x, 850, inkline('M0 0 q22 -26 0 -40 M0 4 L-130 92 H130 L0 4', 10), { turn: swing }))
              );
            })
            .join('');
          const web = inkline(`M${CX + 20} 868 q52 36 96 26 M${CX + 40} 850 q40 30 60 70`, 2, 'opacity="0.5"');
          const dust = `<path d="M${CX - 96} 1440 q8 -30 40 -24 q18 -26 48 -8 q34 -14 48 10 q34 0 28 22z" fill="#a8a29e" stroke="#57534e" stroke-width="5"/>`;
          return push(
            t,
            length,
            wall('#7f1d1d', '#57534e', '#292524') +
              rect(-60, 820, W + 120, 26, '#44403c', thin) +
              `<rect x="${CX - 178}" y="860" width="356" height="570" fill="#5f1414"/>` +
              hooks +
              web +
              dust,
            { y: 1060, from: 1, to: 1.16 }
          );
        },
        { size: 128 }
      );
    }

    const sticky = (x, y, words, { turn = -6, scale = 1, fill = '#fde047', w = 250, h = 120, size = 54 } = {}) =>
      at(
        x,
        y,
        rect(-w / 2, -h / 2, w, h, fill, thin) +
          words
            .map((one, n) =>
              text(0, (n - (words.length - 1) / 2) * size * 1.05 + size * 0.34, size, '#b91c1c', one, MIDDLE)
            )
            .join(''),
        { turn, scale }
      );

    const HOLDERS = [
      ['COAT 12', 'Kevin'],
      ['COAT 13', 'Rosa Diaz'],
      ['COAT 14', 'Jim Smith'],
      ['COAT 15', 'Dave P.'],
    ];
    const NOTE_AT = 8.5;
    /** The inventory list, held overhead, `t` seconds after it comes out; coffee got the one name that matters. */
    function inventory(t, length, camera) {
      const up = spring(t / 0.35);
      const slap = spring((t - NOTE_AT * BEAT) / 0.2);
      const rows = HOLDERS.map(([item, who], n) => {
        const y = -122 + n * 104;
        return (
          rect(-390, y + 28, 780, 5, '#cbd5e1') +
          text(-372, y, 66, INK, item) +
          text(-70, y, 74, '#1d4ed8', who, 'textLength="' + who.length * 34 + '"')
        );
      }).join('');
      // Over the middle of the name, so only its first and last letters are left.
      const stain =
        `<path d="M-34 58 C-40 24 -8 8 28 14 C52 -10 96 -6 118 12 C154 2 178 28 172 58 C182 92 158 116 132 108 C112 132 62 134 40 112 C4 122 -30 96 -34 58Z" fill="#7f4a1c" stroke="#78350f" stroke-width="7" stroke-opacity="0.45"/>` +
        `<circle cx="214" cy="-2" r="8" fill="#78350f"/><circle cx="-34" cy="136" r="6" fill="#78350f"/>`;
      const page =
        rect(-420, -290, 840, 560, '#fffef5', `${line} rx="6"`) +
        text(0, -212, 72, INK, 'INVENTORY', MIDDLE) +
        rows +
        stain +
        (slap > 0 ? sticky(350, 66, ['ask', 'Linda'], { turn: 7, scale: slap, w: 190, h: 156, size: 66 }) : '');
      const him = binder({
        look: [Math.sin(t * 2.4) * 0.3, -1],
        lids: blink(t, 1.7, 0.8),
        brow: 0.7,
        mouth: -0.1,
        left: [-262, -408],
        right: [262, -408],
      });
      return push(
        t,
        length,
        wall('#7f1d1d', '#57534e', '#292524') +
          at(CX, FLOOR + 16, him, { scale: BIG * 0.72 }) +
          at(CX, mix(FLOOR + 50, 790, up), page, { turn: -2 }) +
          [-1, 1]
            .map((side) => {
              const y = mix(FLOOR + 50, 1050, up) - side * 9;
              return `<circle cx="${CX + side * 262 * BIG * 0.72}" cy="${y}" r="26" fill="#fff" stroke="${INK}" stroke-width="8"/>`;
            })
            .join(''),
        camera
      );
    }
    const list = (shot) => told(shot, (t, length) => inventory(t, length, { y: 800, to: 1.05 }), { size: 128 });
    const smudged = (shot) =>
      told(shot, (t, length) => inventory(t + 6 * BEAT, length + 6 * BEAT, { y: 800, from: 1.05, to: 1.12 }), {
        size: 128,
      });

    function shrug(shot) {
      return told(
        shot,
        (t, length) => {
          const up = spring((t - 0.8 * BEAT) / 0.3) - 0.35 * between(t, 6, 6.5);
          const him =
            binder({
              look: [Math.sin(t * 2.2) * 0.7, -0.3],
              lids: blink(t, 1.6, 0.9),
              brow: 0.9 * up,
              mouth: 0.05,
              left: [mix(-215, -262, up), mix(-120, -318, up)],
              right: [mix(215, 262, up), mix(-120, -318, up)],
            }) + sticky(10, -376, ['ask Linda'], { scale: 0.94, w: 270, h: 88 });
          return push(
            t,
            length,
            wall('#7f1d1d', '#57534e', '#292524') +
              at(110, 876, coat('13'), { scale: 1.05 }) +
              at(W - 90, 876, coat('15'), { scale: 1.05 }) +
              rect(-60, 820, W + 120, 26, '#44403c', thin) +
              at(CX, FLOOR + 16 - 12 * up, him, { scale: BIG }),
            { y: 1000, to: 1.08 }
          );
        },
        { size: 128 }
      );
    }

    function retired(shot) {
      return told(
        shot,
        (t, length) => {
          const ring = Math.sin(t * 60) * (beats(t) % 2 < 1.1 ? 1 : 0);
          const waves = [0, 1, 2]
            .map(
              (n) =>
                `<path d="M-160 ${1010 + n * 58} ${Array.from({ length: 20 }, () => 'q40 -20 80 0 q40 20 80 0').join(' ')}" transform="translate(${Math.sin(t * 1.4 + n) * 40} 0)" fill="none" stroke="#fff" stroke-width="7" opacity="0.5"/>`
            )
            .join('');
          const phone = at(
            270 + ring * 5,
            1420,
            rect(-150, 0, 300, 26, '#f8fafc', `rx="12" ${thin}`) +
              inkline('M-90 26 L-120 190 M90 26 L120 190', 14) +
              at(
                0,
                0,
                rect(-66, -216, 132, 216, '#0f172a', `rx="20" ${thin}`) +
                  rect(-54, -202, 108, 188, '#22c55e', 'rx="12"') +
                  text(0, -136, 27, '#fff', 'STATION', MIDDLE) +
                  text(0, -98, 38, '#fff', '2', MIDDLE) +
                  text(0, -46, 24, '#fff', 'calling', MIDDLE),
                { turn: ring * 5 }
              ) +
              [1, 2]
                .map((n) =>
                  inkline(
                    `M${66 + n * 26} -200 q${20 + n * 6} 90 0 180 M${-66 - n * 26} -200 q${-20 - n * 6} 90 0 180`,
                    7,
                    `opacity="${ring ? 0.85 : 0}"`
                  )
                )
                .join(''),
            { scale: 1.25 }
          );
          return push(
            t,
            length,
            rect(-60, -60, W + 120, 1100, 'url(#dusk)') +
              '<circle cx="860" cy="680" r="110" fill="#fde047"/>' +
              rect(-60, 950, W + 120, 400, 'url(#sea)') +
              waves +
              `<path d="M-60 1230 Q${CX} 1150 ${W + 60} 1240 V${H + 60} H-60Z" fill="#fcd34d"/>` +
              window.AD_STORY.palm(90, 1330, 1.42, Math.sin(t * 1.5) * 3) +
              at(130, 60, chair(620, linda(t), '#38bdf8')) +
              phone,
            { y: 1200, from: 1.12, to: 1 }
          );
        },
        { size: 128 }
      );
    }

    // ---- 4. It was on the sheet ------------------------------------------------------

    function deadTorch(shot) {
      return told(
        shot,
        (t, length) => {
          const clicks = [0.5, 1.5, 2.25, 2.75, 3.25, 4.5];
          const last = clicks.filter((n) => beats(t) >= n).pop();
          const since = last === undefined ? 9 : t - last * BEAT;
          const press = decay(since, 14);
          const click =
            since < 0.3
              ? at(
                  CX + 40 + (scatter(last * 4, 3) - 0.5) * 260,
                  890 + (scatter(last * 4, 6) - 0.5) * 80,
                  text(
                    0,
                    0,
                    92,
                    '#facc15',
                    'click',
                    `${MIDDLE} stroke="${INK}" stroke-width="14" paint-order="stroke"`
                  ),
                  {
                    turn: (scatter(last * 4, 8) - 0.5) * 30,
                  }
                )
              : '';
          const torch =
            rect(-330, -78, 470, 156, '#dc2626', `rx="22" ${line}`) +
            [0, 1, 2, 3, 4].map((n) => rect(-300 + n * 36, -78, 12, 156, '#7f1d1d')).join('') +
            `<path d="M140 -78 L262 -136 H336 V136 H262 L140 78Z" fill="#b91c1c" ${line}/>` +
            `<ellipse cx="336" cy="0" rx="40" ry="136" fill="#334155" ${line}/><ellipse cx="340" cy="0" rx="20" ry="82" fill="#1e293b"/>` +
            rect(-60, -108 + press * 16, 96, 36, '#0f172a', `rx="14" ${thin}`) +
            text(-60, 34, 60, '#fff', 'ENGINE 2', MIDDLE);
          const grip = `M-318 130 Q-350 -146 -190 -152 L-76 ${-140 + press * 18}`;
          const thumb =
            `<path d="${grip}" fill="none" stroke="${INK}" stroke-width="96" stroke-linecap="round"/>` +
            `<path d="${grip}" fill="none" stroke="#e0ac7e" stroke-width="82" stroke-linecap="round"/>`;
          const hand = `<path d="M-300 74 q40 90 330 78 q40 -10 26 -46 q40 -14 14 -52 h-370z" fill="#e0ac7e" ${line}/>${inkline('M-160 146 q8 -40 0 -66 M-60 152 q8 -40 0 -76', 5)}`;
          return push(
            t,
            length,
            rect(-60, -60, W + 120, H + 120, '#111827') +
              Array.from({ length: 5 }, (_, n) => rect(-60, 700 + n * 210, W + 120, 10, '#1f2937')).join('') +
              `<circle cx="${CX}" cy="1130" r="560" fill="#334155" opacity="0.5"/>` +
              at(CX - 10, 1130 + press * 8, torch + thumb + hand, { turn: -10 + press * 2, scale: 1.12 }) +
              click,
            { y: 1130, to: 1.08 }
          );
        },
        { size: 104 }
      );
    }

    const MONTHS = [
      ['MARCH', 'dead'],
      ['APRIL', 'still dead'],
      ['MAY', 'STILL dead'],
      ['JUNE', 'hello??'],
    ];
    function sheets(shot) {
      const turnAt = [0, 2.5, 5, 7.5];
      return told(
        shot,
        (t, length) => {
          const sheet = ([month, note]) =>
            rect(-350, 0, 700, 800, '#fffef5', `${thin} rx="4"`) +
            text(0, 100, 62, INK, `TRUCK CHECK`, MIDDLE) +
            text(0, 172, 54, '#1d4ed8', month, MIDDLE) +
            ['Radio', 'Hose', 'Ladders']
              .map(
                (one, n) =>
                  text(-290, 280 + n * 84, 52, INK, one) +
                  inkline(`M250 ${262 + n * 84} l20 22 l42 -52`, 11).replace(INK, '#15803d')
              )
              .join('') +
            text(-290, 540, 56, INK, 'Flashlight') +
            inkline('M252 500 l52 52 M304 500 l-52 52', 13).replaceAll(INK, '#b91c1c') +
            at(0, 650, text(0, 20, 96, '#b91c1c', note, MIDDLE), { turn: -5 });
          let n = 0;
          turnAt.forEach((beat, i) => {
            if (beats(t) >= beat) n = i;
          });
          const k = clamp((t - turnAt[n] * BEAT) / 0.24);
          // The month before is lifted over the top of the board.
          const leaf =
            n > 0 && k < 1
              ? `<g transform="translate(0 0) scale(1 ${Math.cos(k * Math.PI).toFixed(3)})">${k < 0.5 ? sheet(MONTHS[n - 1]) : rect(-350, 0, 700, 800, '#f5f0dc', thin)}</g>`
              : '';
          const over = n > 0 ? rect(-346, -52, 692, 60, '#f5f0dc', thin) : '';
          return push(
            t,
            length,
            rect(-60, -60, W + 120, H + 120, '#334155') +
              at(
                CX,
                680,
                rect(-400, -70, 800, 920, '#92400e', `rx="26" ${line}`) +
                  sheet(MONTHS[n]) +
                  over +
                  leaf +
                  rect(-170, -112, 340, 86, '#cbd5e1', `rx="20" ${line}`) +
                  `<circle cx="0" cy="-70" r="18" fill="#475569"/>`,
                { turn: -2 }
              ),
            { y: 1100, to: 1.07 }
          );
        },
        { size: 104, reveal: turnAt }
      );
    }

    function stuffed(shot) {
      return told(
        shot,
        (t, length) => {
          const paper = Array.from({ length: 13 }, (_, n) =>
            at(
              -150 + n * 27,
              -418,
              rect(-54, -190 - scatter(n, 5) * 70, 108, 250, n % 3 ? '#fffef5' : '#fef9c3', thin) +
                scribble(-38, -160 - scatter(n, 5) * 70, 76, 3, n, 26),
              {
                turn: -42 + n * 7 + Math.sin(t * 6 + n) * 1.5,
              }
            )
          ).join('');
          const notes =
            beats(t) > 1
              ? [0, 1]
                  .map((n) => {
                    const s = (t * 0.9 + n * 0.5) % 1;
                    return text(
                      CX + 180 + s * 170,
                      FLOOR - 330 - s * 260,
                      84,
                      '#fff',
                      '♪',
                      `opacity="${(1 - s).toFixed(2)}"`
                    );
                  })
                  .join('')
              : '';
          const aside = between(t, 0.8, 1.2);
          const him = binder({
            look: [aside * 1, -0.6 * aside],
            brow: 0.2 + aside * 0.5,
            open: aside > 0.5 ? 0.12 : 0,
            mouth: 0,
            lids: blink(t, 1.2, 1.1),
          });
          return push(
            t,
            length,
            wall('#7f1d1d', '#57534e', '#292524') + at(CX - 60, FLOOR + 16, paper + him, { scale: BIG }) + notes,
            { y: 1000, to: 1.08 }
          );
        },
        { size: 124 }
      );
    }

    // ---- 5. What's the catch? ----------------------------------------------------------

    const PEOPLE = [
      { x: 150, y: 1240, scale: 1.02, who: { cap: true, skin: '#e0ac7e' } },
      { x: 930, y: 1240, scale: 1.02, who: { hair: '#94a3b8', skin: '#8d5a3a' } },
      { x: 80, y: 1500, scale: 1.34, who: { hair: '#7c2d12', skin: '#f1c9a5' } },
      { x: 1000, y: 1500, scale: 1.34, who: { hair: INK, skin: '#c68a5e' } },
    ];
    /** The Logbook open on a laptop, the front edge of its keys centred on (0, 0). */
    const LAPTOP =
      rect(-192, -330, 384, 264, INK, 'rx="18"') +
      rect(-174, -312, 348, 228, '#0f172a', 'rx="6"') +
      rect(-174, -312, 348, 34, '#991b1b') +
      rect(-174, -278, 76, 194, '#334155') +
      [0, 1, 2, 3, 4].map((n) => rect(-162, -262 + n * 34, 50 - (n % 2) * 12, 10, '#94a3b8', 'rx="5"')).join('') +
      `<image href="${window.AD.logo}" x="-68" y="-274" width="212" height="186" preserveAspectRatio="xMidYMid meet"/>` +
      `<path d="M-192 -66 H192 L232 0 H-232Z" fill="#cbd5e1" ${line}/><path d="M-160 -52 H160 L176 -24 H-176Z" fill="#475569"/>` +
      rect(-232, 0, 464, 14, '#94a3b8', `rx="6" ${thin}`);
    // The committee is weighing up the laptop, and so is the Binder, from behind it.
    function meeting(t, squint, speaker) {
      const seat = ({ x, y, scale, who }, n) => {
        const inward = x < CX ? 1 : -1;
        const talking = speaker === n;
        return at(
          x + squint * inward * 34,
          y - squint * 10,
          person({
            ...who,
            open: talking ? Math.max(0, Math.sin(t * 17)) : 0,
            face: {
              look: [inward * 0.8, y < 1300 ? 0.6 : -0.1],
              lids: Math.max(squint * 0.58, blink(t + n * 0.4, 2.3, 0.8)),
              brow: -squint * 0.9,
            },
          }),
          { scale }
        );
      };
      const him = binder({
        look: [Math.sin(t * 2.2) * 0.25, 0.9],
        brow: -squint * 0.9,
        lids: Math.max(squint * 0.5, blink(t, 1.5, 0.1)),
        mouth: squint ? -0.4 : 0.1,
        left: [-190, -60],
        right: [205, -60],
      });
      const table =
        `<path d="M330 1200 H750 L1000 ${H + 60} H80Z" fill="#7c4a21" ${line}/><path d="M330 1200 H750 L756 1222 H324Z" fill="#a16207"/>` +
        at(440, 1450, rect(-80, -50, 160, 90, '#fffef5', thin) + scribble(-60, -30, 120, 3, 4, 22), { turn: -8 }) +
        at(
          650,
          1560,
          rect(-110, -70, 220, 130, '#fffef5', thin) +
            text(0, -20, 40, INK, 'BUDGET', MIDDLE) +
            scribble(-86, 6, 170, 2, 5, 26),
          { turn: 6 }
        );
      return (
        rect(-60, -60, W + 120, H + 120, '#475569') +
        rect(-60, 1130, W + 120, H, '#334155') +
        poster(CX - 210, 556, 420, 130, [[58, '#fff', 'STATION 2', 84]], '#1e3a8a') +
        at(CX, 1222, him, { scale: 1.12 }) +
        seat(PEOPLE[0], 0) +
        seat(PEOPLE[1], 1) +
        table +
        at(CX, 1330, LAPTOP) +
        seat(PEOPLE[2], 2) +
        seat(PEOPLE[3], 3)
      );
    }
    const cost = (shot) =>
      told(shot, (t, length) => push(t, length, meeting(t, 0, 0), { y: 1150, to: 1.05 }), { size: 124 });
    const squinting = (shot) =>
      told(
        shot,
        (t, length) => push(t, length, meeting(t, out((t - 0.3 * BEAT) / 0.35), 1), { y: 1150, from: 1.03, to: 1.2 }),
        {
          size: 124,
        }
      );

    // ---- 6. Budget's due -----------------------------------------------------------------

    const HALL = (() => {
      const door = (x, name) =>
        rect(x - 130, 850, 260, 580, '#78350f', line) +
        rect(x - 100, 884, 200, 180, '#fde68a', thin) +
        `<circle cx="${x + 92}" cy="1170" r="14" fill="#facc15" ${thin}/>` +
        rect(x - 96, 780, 192, 52, '#fffbeb', `rx="6" ${thin}`) +
        text(x, 818, 34, INK, name, MIDDLE);
      return (
        wall('#a3b18a', '#57534e', '#292524') +
        rect(-60, 1290, W + 120, 140, '#869a6b') +
        [door(180, 'TRAINING'), door(540, 'TRUCKS'), door(900, 'GEAR')].join('')
      );
    })();
    const treasurer = (t, more = {}) =>
      person({ hair: '#7c2d12', skin: '#f1c9a5', coat: '#334155', ...more }) +
      at(
        30,
        -40,
        rect(-86, -120, 172, 210, '#92400e', `rx="12" ${thin}`) +
          rect(-70, -96, 140, 172, '#fffef5', thin) +
          rect(-34, -130, 68, 28, '#cbd5e1', `rx="8" ${thin}`) +
          text(0, -56, 28, '#b91c1c', 'BUDGET', MIDDLE) +
          scribble(-54, -34, 108, 3, 7, 28),
        {
          turn: -5 + Math.sin(t * 3) * 2,
        }
      );

    function hallway(shot) {
      return told(
        shot,
        (t, length) => {
          const look = Math.sin(t * 2.4);
          return push(
            t,
            length,
            HALL +
              at(
                CX,
                H + 10,
                treasurer(t, {
                  open: beats(t) < 4 ? Math.max(0, Math.sin(t * 15)) : 0,
                  face: { look: [look, 0], brow: 0.6, lids: blink(t, 1.6, 0.9) },
                }),
                {
                  scale: 2.35,
                }
              ),
            { y: 1100, to: 1.07 }
          );
        },
        { size: 112 }
      );
    }

    function ducking(shot) {
      const spots = [
        [180, 1.4, '#dc2626'],
        [900, 4, '#facc15'],
        [540, 6.6, '#2563eb'],
      ];
      return told(shot, (t, length) => {
        const heads = spots
          .map(([x, beat, fill], n) => {
            const down = between(t, beat, beat + 0.5);
            const peek = between(t, beat - 1.3, beat - 0.9);
            const y = mix(1220, 1500, down * down) - Math.sin(clamp(peek) * Math.PI) * 26;
            const face = eyes({ gap: 78, y: 40, wide: 0.72, look: [x < CX ? 0.8 : -0.8, 0.5], brow: 0.9 }).replaceAll(
              '#b91c1c',
              '#e0ac7e'
            );
            return (
              `<clipPath id="door${n}"><rect x="${x - 130}" y="850" width="260" height="580"/></clipPath><g clip-path="url(#door${n})">` +
              rect(x - 130, 850, 260, 580, '#1c1917') +
              at(
                x,
                y,
                `<rect x="-70" y="-6" width="140" height="150" rx="60" fill="#e0ac7e" ${line}/>` +
                  face +
                  helmet(fill, '', 0.82, 0),
                { scale: 0.98 }
              ) +
              `<path d="M-120 560 V170 Q0 120 120 170 V560Z" transform="translate(${x} ${y - 20})" fill="#1f2937" ${line}/>` +
              '</g>' +
              rect(x - 130, 850, 260, 580, 'none', line) +
              // The door swings shut on him.
              `<g transform="translate(${x - 130} 0) scale(${out((beats(t) - beat - 0.35) / 0.4).toFixed(3)} 1)">${rect(0, 850, 260, 580, '#78350f', line)}${rect(30, 884, 200, 180, '#fde68a', thin)}</g>`
            );
          })
          .join('');
        let turned = 0;
        for (const [x, beat] of spots)
          if (beats(t) > beat - 0.6) turned = clamp(Math.abs(x - CX)) ? Math.sign(x - CX) : 0;
        return push(
          t,
          length,
          HALL +
            heads +
            at(CX, FLOOR + 420, treasurer(t, { face: { look: [turned, -0.6], brow: 0.8, lids: blink(t, 1.7, 0.6) } }), {
              scale: 1.3,
            }),
          { y: 1100, to: 1.06 }
        );
      });
    }

    function lastTime(shot) {
      return told(
        shot,
        (t, length) => {
          const page =
            text(0, -120, 66, INK, 'BUDGET 2019', MIDDLE) +
            text(-280, -40, 46, INK, 'Hose') +
            text(280, -40, 46, INK, '$400', 'text-anchor="end"') +
            text(-280, 26, 46, INK, 'Fax machine') +
            text(280, 26, 46, INK, '$90', 'text-anchor="end"') +
            '<path d="M-330 -205 l60 0 l-60 60z" fill="#d6d3d1"/>' +
            `<circle cx="214" cy="-150" r="52" fill="none" stroke="#78350f" stroke-width="10" opacity="0.5"/>`;
          const face = { look: [0, 0], brow: 0.6, mouth: 1, lids: blink(t, 0.9, 0.8) };
          return push(t, length, HALL + heldUp(t, page, face), { y: 1000, to: 1.06 });
        },
        { size: 112 }
      );
    }

    // ---- 7. Can you bring the truck? ---------------------------------------------------------

    const DESK =
      rect(-60, -60, W + 120, H + 120, '#a16207') +
      Array.from({ length: 11 }, (_, n) => rect(-60, n * 190, W + 120, 7, '#854d0e')).join('');

    const crayon = (d, colour, width = 16) =>
      `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    const DRAWING =
      rect(-400, -330, 800, 700, '#fffef5', thin) +
      crayon('M-300 150 V-20 L-120 -28 L-110 -130 L60 -124 L70 -30 L300 -34 L306 150 Z', '#dc2626', 20) +
      Array.from({ length: 13 }, (_, n) =>
        crayon(`M${-270 + n * 44} 130 L${-232 + n * 42} ${n > 3 && n < 8 ? -90 : -6}`, '#ef4444', 15)
      ).join('') +
      crayon('M-196 196 a44 44 0 1 0 1 1 M200 200 a46 44 0 1 0 1 1', INK, 18) +
      crayon(
        'M-280 -80 L280 -196 M-268 -40 L292 -152 M-200 -96 l12 40 M-90 -120 l12 40 M130 -166 l12 40 M230 -186 l10 38',
        '#ca8a04',
        13
      ) +
      crayon('M-90 -110 h60 v60 h-60z', '#38bdf8', 13) +
      crayon('M250 -270 a40 40 0 1 0 1 1 M290 -230 l40 20 M210 -300 l-24 -20', '#facc15', 14) +
      crayon('M-370 250 q90 -20 180 0 t180 0 t180 0 t180 0', '#16a34a', 18) +
      text(-330, 334, 60, '#7c3aed', 'love, Mrs. Ortiz&#39;s class');

    function letter(shot) {
      return told(
        shot,
        (t, length) => {
          const land = spring(t / 0.3);
          return push(
            t,
            length,
            DESK +
              at(CX + 20, 1150, rect(-420, -420, 840, 900, '#f8fafc', thin) + scribble(-360, 400, 620, 2, 4), {
                turn: 5,
              }) +
              at(CX, mix(1700, 1090, land), DRAWING + rect(-90, -362, 180, 60, '#e2e8f0', 'opacity="0.85"'), {
                turn: -3,
                scale: 1.12,
              }),
            { y: 1120, to: 1.08 }
          );
        },
        { size: 112 }
      );
    }

    const SCRAPS = [
      ['call school?', '#fde047'],
      ['VOICEMAIL|Mrs. Ortiz', '#fbcfe8'],
      ['truck visit|TUESDAY', '#fde047'],
      ['which|Tuesday', '#86efac'],
      ['library|too??', '#7dd3fc'],
      ['2nd grade|LOVES trucks', '#fdba74'],
      ['call back!!', '#fde047'],
      ['scouts|Sat?', '#86efac'],
      ['bring|stickers', '#fbcfe8'],
      ['WHO SAID|YES', '#fde047'],
      ['Ortiz AGAIN', '#fdba74'],
    ];
    const napkin = (x, y, scale) =>
      at(
        x,
        y,
        `<path d="M-190 -170 L184 -184 L196 176 L-178 190Z" fill="#f8fafc" ${thin}/><path d="M-190 -170 L196 176" stroke="#cbd5e1" stroke-width="5"/>` +
          `<circle cx="84" cy="92" r="62" fill="none" stroke="#78350f" stroke-width="11" opacity="0.5"/>` +
          text(-20, -50, 56, '#1d4ed8', 'fire truck', MIDDLE) +
          text(-20, 16, 56, '#1d4ed8', '→ school', MIDDLE),
        { turn: 9, scale }
      );
    function buried(shot) {
      return told(shot, (t, length) => {
        const him = binder({
          look: [Math.sin(t * 7), -0.3 + Math.sin(t * 5) * 0.4],
          wide: 1.1,
          brow: 0.9,
          mouth: -0.4,
          left: [-250, -330],
          right: [250, -330],
          lids: blink(t, 1.3, 0.6),
        });
        const gap = (length - 0.9) / SCRAPS.length;
        const stuck = SCRAPS.map(([words, fill], n) => {
          const since = t - 0.15 - n * gap;
          if (since < 0) return '';
          const x = 205 + ((n * 5) % 4) * 224 + (scatter(n, 2) - 0.5) * 80;
          const y = 1370 - Math.floor(n / 4) * 210 + (scatter(n, 6) - 0.5) * 60;
          return sticky(x, y, words.split('|'), {
            fill,
            turn: (scatter(n, 4) - 0.5) * 26,
            scale: mix(2.2, 1.12, out(since / 0.15)),
            w: 270,
            h: 180,
            size: 44,
          });
        }).join('');
        const last = t - (length - 0.75);
        return push(
          t,
          length,
          wall('#94a3b8', '#a16207', '#713f12') +
            at(CX, FLOOR + 16, him, { scale: BIG }) +
            stuck +
            (last > 0 ? napkin(CX + 10, 1080, mix(2.6, 1.35, out(last / 0.16))) : ''),
          { y: 1050, to: 1.06 }
        );
      });
    }

    function dave(shot) {
      return told(
        shot,
        (t, length) =>
          push(
            t,
            length,
            DESK +
              sticky(CX, 1080, ['told Dave'], { turn: -5, w: 560, h: 480, size: 122 }) +
              at(
                CX + 210,
                1480,
                rect(-160, -110, 320, 220, '#fff', thin) +
                  rect(-140, -90, 280, 180, 'url(#dusk)') +
                  rect(-140, 30, 280, 60, 'url(#sea)') +
                  text(0, 6, 50, '#fff', 'ALOHA', `${MIDDLE} stroke="${INK}" stroke-width="9" paint-order="stroke"`),
                {
                  turn: 9,
                  scale: spring((t - 1.6 * BEAT) / 0.25) * 1.25,
                }
              ),
            { y: 1150, from: 1.12, to: 1 }
          ),
        { size: 128 }
      );
    }

    // ---- 8. How many smoke alarms? --------------------------------------------------------------

    function alarm(shot) {
      return told(
        shot,
        (t, length) => {
          const on = beats(t) % 2 < 0.35;
          const slots = Array.from({ length: 24 }, (_, n) =>
            at(0, 0, rect(-7, -214, 14, 60, '#94a3b8', 'rx="7"'), { turn: n * 15 })
          ).join('');
          const ripples = on
            ? ''
            : [0, 1]
                .map((n) => {
                  const s = ((beats(t) % 2) - 0.35) / 1.4 - n * 0.2;
                  return s > 0 && s < 1
                    ? `<circle cx="${CX}" cy="1090" r="${330 + s * 240}" fill="none" stroke="#dc2626" stroke-width="9" opacity="${((1 - s) * 0.6).toFixed(2)}"/>`
                    : '';
                })
                .join('');
          return push(
            t,
            length,
            rect(-60, -60, W + 120, H + 120, '#cbd5e1') +
              Array.from({ length: 8 }, (_, n) => rect(-60, 520 + n * 190, W + 120, 5, '#b6c2cf')).join('') +
              ripples +
              at(
                CX,
                1090,
                `<circle r="316" cx="14" cy="22" fill="#64748b" opacity="0.5"/><circle r="310" fill="#f8fafc" ${line}/><circle r="232" fill="#e2e8f0" ${thin}/>${slots}<circle r="112" fill="#f8fafc" ${thin}/>` +
                  text(0, 18, 50, '#64748b', 'TEST', MIDDLE) +
                  `<circle cx="0" cy="-268" r="${on ? 24 : 17}" fill="${on ? '#ef4444' : '#7f1d1d'}" ${thin}/>` +
                  (on ? '<circle cx="0" cy="-268" r="70" fill="#ef4444" opacity="0.35"/>' : ''),
                { scale: 1.12 }
              ),
            { y: 1090, to: 1.1 }
          );
        },
        { size: 108 }
      );
    }

    function tally(shot) {
      return told(
        shot,
        (t, length) => {
          // He gets so far, loses his place and starts again, faster.
          const b = beats(t);
          const lost = b > 4.6 && b < 5.6;
          const count = b < 4.6 ? (b / 4.6) * 23 : b < 5.6 ? 23 : Math.min(41, ((b - 5.6) / 4) * 41);
          const marks = Array.from({ length: 45 }, (_, n) => {
            const five = Math.floor(n / 5);
            const x = 130 + (five % 3) * 285;
            const y = 716 + Math.floor(five / 3) * 128;
            const seen = n < count;
            const d =
              n % 5 === 4
                ? `M${x - 20} ${y + 74} L${x + 178} ${y + 12}`
                : `M${x + (n % 5) * 44} ${y} l${(scatter(n, 3) - 0.5) * 12} 86`;
            return `<path d="${d}" fill="none" stroke="${seen ? '#b91c1c' : INK}" stroke-width="${seen ? 15 : 11}" stroke-linecap="round"/>`;
          }).join('');
          const five = Math.min(8, Math.floor(count / 5));
          const px = lost ? CX : 130 + (five % 3) * 285 + (count % 5) * 44;
          const py = lost ? 980 : 716 + Math.floor(five / 3) * 128;
          const him = binder({
            look: lost ? [Math.sin(t * 20), -0.3] : [clamp((px - 100) / 880) * 2 - 1, -1],
            wide: lost ? 1.2 : 1,
            brow: lost ? 1 : 0.1,
            mouth: lost ? -0.8 : 0.1,
            open: lost ? 0 : Math.max(0, Math.sin(count * 3.1)) * 0.4,
          });
          const scale = 0.98;
          return push(
            t,
            length,
            rect(-60, -60, W + 120, H + 120, '#a8a29e') +
              rect(50, 620, W - 100, 480, '#fffef5', `rx="8" ${line}`) +
              text(CX, 676, 36, '#64748b', 'ALARMS (approx.)', MIDDLE) +
              marks +
              rect(-60, 1560, W + 120, H, '#78716c') +
              at(CX, 1580, him, { scale }) +
              (lost
                ? text(CX + 210, 1190, 130, '#fff', '?!', `stroke="${INK}" stroke-width="14" paint-order="stroke"`)
                : at(px + 10, py + 96, inkline('M0 0 L46 92', 16) + '<circle cx="0" cy="0" r="12" fill="#facc15"/>')),
            { y: 1100, to: 1.05 }
          );
        },
        { size: 170, reveal: [6, 6] }
      );
    }

    function grantForm(shot) {
      return told(
        shot,
        (t, length) => {
          const beat = decay(t % BEAT, 5);
          const typed = beats(t) > 1.5 && beats(t) < 2.75 ? 'a lot' : '';
          const stamp = spring((t - 2.75 * BEAT) / 0.16);
          return push(
            t,
            length,
            DESK +
              at(
                CX,
                1120,
                rect(-420, -420, 840, 920, '#fff', `rx="6" ${thin}`) +
                  text(0, -320, 66, INK, 'GRANT APPLICATION', MIDDLE) +
                  scribble(-350, -260, 640, 3, 6) +
                  text(-350, -70, 52, INK, 'Smoke alarms installed:') +
                  rect(-350, -36, 700, 170, '#fef2f2', `stroke="#dc2626" stroke-width="${9 + beat * 8}" rx="10"`) +
                  text(-310, 80, 96, '#1d4ed8', typed) +
                  (stamp > 0 && beats(t) > 2.75
                    ? at(
                        0,
                        48,
                        rect(-310, -62, 620, 124, '#fff', 'rx="12" stroke="#b91c1c" stroke-width="12"') +
                          text(0, 30, 80, '#b91c1c', 'NUMBERS ONLY', MIDDLE),
                        {
                          turn: -5,
                          scale: stamp,
                        }
                      )
                    : '') +
                  scribble(-350, 200, 640, 5, 8, 50),
                { turn: -2 }
              ),
            { y: 1120, from: 1, to: 1.1 }
          );
        },
        { size: 116 }
      );
    }

    return {
      ...theirs,
      ...{
        asked,
        flipping,
        between4,
        buzz,
        replies,
        noDrivers,
        rack,
        list,
        smudged,
        shrug,
        retired,
        deadTorch,
        sheets,
        stuffed,
      },
      ...{ cost, squinting, hallway, ducking, lastTime, letter, buried, dave, alarm, tally, grantForm },
    };
  };
})();
