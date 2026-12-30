// The ad's picture at any moment, drawn from the clock alone: renderAt(t) always
// gives the same frame for the same t, so render.mjs can split the video between
// browsers. Every cut falls on a beat, counted in shots.json, as music.py does.
//
// window.AD is { script, marks, logo, stills, width, height } from render.mjs.
(() => {
  const { script, marks, logo, stills, width: W, height: H } = window.AD;
  const BEAT = 60 / script.bpm;
  const TALL = H > W;
  const RED = { light: '#dc2626', deep: '#7f1d1d' };
  const BLUE = { light: '#2563eb', deep: '#172554' };

  const $ = (html) => {
    const box = document.createElement('div');
    box.innerHTML = html.trim();
    return box.firstElementChild;
  };
  const clamp = (n) => Math.min(1, Math.max(0, n));
  const mix = (a, b, n) => a + (b - a) * n;
  const out = (n) => 1 - (1 - clamp(n)) ** 4;
  /** Shoots past 1 and settles. */
  const spring = (n) => {
    const x = clamp(n) - 1;
    return 1 + 2.4 * x ** 3 + 1.4 * x ** 2;
  };
  /** 1 at a hit, gone soon after. */
  const decay = (since, speed = 6) => (since < 0 ? 0 : Math.exp(-since * speed));
  const style = (el, values) => Object.assign(el.style, values);

  // ---- the frame around every scene ---------------------------------------

  document.body.append(
    $(`<div id="world"><div id="sky"><div class="beam red"></div><div class="beam blue"></div>
      <canvas id="embers" width="${W}" height="${H}"></canvas></div></div>`),
    $('<div id="wipe"></div>'),
    $(`<img id="corner" alt="" src="${logo}">`),
    $('<div id="flash"></div>')
  );
  const world = document.getElementById('world');
  const [redBeam, blueBeam] = document.querySelectorAll('.beam');
  const embers = document.getElementById('embers').getContext('2d');
  const wipe = document.getElementById('wipe');
  const flash = document.getElementById('flash');
  const corner = document.getElementById('corner');

  // Fixed scatter, so that every browser draws the same embers.
  const scatter = (n, salt) => {
    const x = Math.sin(n * 127.1 + salt * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const EMBERS = Array.from({ length: 110 }, (_, n) => ({
    x: scatter(n, 1) * W,
    y: scatter(n, 2),
    speed: 0.1 + scatter(n, 3) * 0.28,
    size: 1.5 + scatter(n, 4) ** 3 * 7,
    sway: scatter(n, 5) * 7,
  }));
  function drawSky(t) {
    const pulse = decay((t / BEAT) % 1, 2.5);
    redBeam.style.transform = `rotate(${t * 105}deg)`;
    blueBeam.style.transform = `rotate(${t * 105}deg)`;
    redBeam.style.opacity = blueBeam.style.opacity = String(0.6 + 0.4 * pulse);
    embers.clearRect(0, 0, W, H);
    for (const e of EMBERS) {
      const rise = (e.y + t * e.speed) % 1;
      const x = e.x + Math.sin(t * 1.7 + e.sway) * 36;
      embers.fillStyle = `rgba(255, ${150 + Math.round(60 * (1 - rise))}, 80, ${0.85 * (1 - rise)})`;
      embers.beginPath();
      embers.arc(x, H * (1.04 - rise * 1.1), e.size, 0, Math.PI * 2);
      embers.fill();
    }
  }

  // ---- words ---------------------------------------------------------------

  /** Font size at which a word fills `room` pixels, up to `most`. */
  function fitted(word, room, most, letterCase = 'uppercase') {
    const probe = $(
      `<div class="word" style="position:absolute;visibility:hidden;font-size:100px;text-transform:${letterCase}">${word}</div>`
    );
    document.body.append(probe);
    const size = Math.min(most, (100 * room) / probe.offsetWidth);
    probe.remove();
    return size;
  }
  const letters = (word) => [...word].map((c) => `<span>${c === ' ' ? '&nbsp;' : c}</span>`).join('');

  /** A word that lands from in front of the camera. */
  function slammed(el, t, drift = 0.06) {
    const k = clamp(t / 0.13);
    style(el, {
      transform: `scale(${mix(3.2, 1, k ** 0.6) + drift * t}) rotate(${mix(-7, 0, k)}deg)`,
      opacity: String(clamp(t / 0.05)),
      filter: k < 1 ? `blur(${(1 - k) * 14}px)` : 'none',
    });
  }

  // ---- scenes: each is { el, draw(seconds since it began) } ------------------

  const side = W * (TALL ? 0.08 : 0.055);

  function word(shot) {
    const size = fitted(shot.word, W * (shot.kind === 'enough' ? 0.74 : 0.86), TALL ? 230 : 330);
    const el =
      $(`<div class="scene"><div class="centre"><div class="word shade" style="font-size:${size}px">${shot.word}</div>
      ${shot.line ? `<div class="line shade" style="font-size:${TALL ? 58 : 66}px;margin-top:34px;max-width:86%">${shot.line}</div>` : ''}</div></div>`);
    if (shot.behind)
      el.prepend(
        $(`<div class="behind"><img alt="" src="${stills}/${shot.behind}.jpg" style="height:${H * 1.15}px"></div>`)
      );
    const behind = el.querySelector('.behind img');
    const [big, line] = el.querySelector('.centre').children;
    const length = shot.beats * BEAT;
    return {
      el,
      draw(t) {
        if (behind) behind.style.transform = `translateX(${-t * 70}px) rotate(-7deg) scale(${1.15 + t * 0.03})`;
        slammed(big, t, shot.kind === 'claim' ? Math.min(0.05, 0.1 / length) : 0.1);
        if (shot.kind === 'problem') {
          // Thrown aside as the next one lands.
          const go = clamp((t - (length - 0.12)) / 0.12);
          if (go > 0)
            style(big, { transform: `translateX(${-go * W}px) skewX(${go * 24}deg)`, filter: `blur(${go * 12}px)` });
        }
        if (shot.kind === 'enough') {
          big.style.color = '#fff';
          big.style.letterSpacing = `${-0.03 + 0.05 * clamp(t / length)}em`;
        }
        if (line)
          style(line, {
            opacity: String(out((t - BEAT) / 0.3)),
            transform: `translateY(${(1 - out((t - BEAT) / 0.3)) * 50}px)`,
          });
      },
    };
  }

  function logoScene(shot) {
    const size = fitted(shot.word, W * 0.84, TALL ? 190 : 210);
    const el = $(`<div class="scene"><div class="shock"></div><div class="shock"></div><div class="centre">
      <img alt="" src="${logo}" style="height:${TALL ? 640 : 520}px">
      <div class="word lettered" style="font-size:${size}px;margin-top:26px">${letters(shot.word)}</div>
      <div class="line shade" style="font-size:${TALL ? 60 : 64}px;margin-top:30px;max-width:88%">${shot.line}</div></div></div>`);
    const rings = el.querySelectorAll('.shock');
    const [shield, name, line] = el.querySelector('.centre').children;
    return {
      el,
      draw(t) {
        const k = clamp(t / 0.16);
        const beat = decay((t / BEAT) % 1, 5) * 0.025;
        style(shield, {
          transform: `scale(${mix(4, 1, k ** 0.55) + beat + t * 0.012}) rotate(${mix(-14, 0, k)}deg)`,
          filter: k < 1 ? `blur(${(1 - k) * 16}px)` : 'drop-shadow(0 26px 50px rgb(0 0 0 / 0.6))',
        });
        rings.forEach((ring, n) => {
          const r = clamp((t - 0.08 - n * 0.14) / 0.8);
          style(ring, { transform: `scale(${out(r) * 5})`, opacity: String((1 - r) * (r > 0 ? 0.75 : 0)) });
        });
        [...name.children].forEach((letter, n) => {
          const at = (t - BEAT - n * 0.028) / 0.3;
          style(letter, { opacity: String(clamp(at * 4)), transform: `translateY(${(1 - spring(at)) * 120}px)` });
        });
        const late = out((t - 4 * BEAT) / 0.35);
        style(line, { opacity: String(late), transform: `scale(${mix(1.5, 1, late)})` });
      },
    };
  }

  /** The coloured room a feature is shown in, with its name repeated behind. */
  function room(shot, colour, inside) {
    const names = shot.word.split('|'); // a long name stands on two lines
    const rows = Array.from(
      { length: TALL ? 9 : 5 },
      () => `<div style="font-size:${TALL ? 210 : 230}px">${`${shot.word.replaceAll('|', ' ')} `.repeat(9)}</div>`
    );
    const el =
      $(`<div class="scene"><div class="back" style="--light:${colour.light};--deep:${colour.deep}"><div class="rows">${rows.join('')}</div></div>
      <div class="deep">${inside}</div>
      <div class="text" style="position:absolute;left:${side}px"><div class="word lettered">${names.map((one) => `<div>${letters(one)}</div>`).join('')}</div><div class="line shade"></div></div></div>`);
    const text = el.querySelector('.text');
    const [name, line] = text.children;
    line.textContent = shot.line ?? '';
    const size = Math.min(...names.map((one) => fitted(one, TALL ? W * 0.84 : W * 0.34, TALL ? 210 : 190)));
    name.style.fontSize = `${size}px`;
    style(line, { fontSize: `${TALL ? 66 : 60}px`, marginTop: '26px', width: `${TALL ? W * 0.84 : W * 0.36}px` });
    text.style.top = TALL ? `${H * 0.1}px` : `${H * 0.5 - size * 0.5 - 70}px`;
    const bands = [...el.querySelectorAll('.rows div')];
    return {
      el,
      draw(t) {
        bands.forEach((band, n) => {
          band.style.transform = `translateX(${-300 + (n % 2 ? 1 : -1) * t * 190}px)`;
        });
        name.querySelectorAll('span').forEach((letter, n) => {
          const at = (t - n * 0.018) / 0.26;
          style(letter, { opacity: String(clamp(at * 5)), transform: `translateX(${-(1 - spring(at)) * 260}px)` });
        });
        const late = (t - BEAT) / 0.24;
        style(line, { opacity: String(clamp(late * 2)), transform: `translateX(${-(1 - out(late)) * 140}px)` });
      },
    };
  }

  /** How the card or phone comes in and keeps turning. */
  function flown(el, t, length) {
    const k = spring(t / 0.42);
    const beat = decay((t / BEAT) % 1, 6) * 0.014;
    const along = t / length;
    const turn = TALL ? [mix(-10, 6, along), mix(12, 5, along)] : [mix(-24, -9, along), mix(9, 3, along)];
    el.style.transform =
      `translate3d(${(1 - k) * (TALL ? 0 : W * 0.75)}px, ${(1 - k) * (TALL ? H * 0.6 : 120)}px, 0) ` +
      `rotateY(${turn[0]}deg) rotateX(${turn[1]}deg) rotateZ(${mix(3, 0.5, along)}deg) scale(${1 + beat + along * 0.05})`;
  }

  function screenScene(shot, colour) {
    const box = TALL
      ? { w: 960, h: shot.height ?? 900, x: (W - 960) / 2, y: H * 0.4 }
      : { w: 940, h: 680, x: W - 940 - side * 1.25, y: (H - 680) / 2 };
    const [cx, cy, cw] = shot.crop;
    // The app may move the part shown between the first screen and the second.
    const moved = shot.moved ?? 0;
    const images = shot.screens
      .map(
        (name) =>
          `<img alt="" src="${stills}/${name}.jpg" style="width:${marks[name].size.width}px;height:${marks[name].size.height}px">`
      )
      .join('');
    const scene = room(
      shot,
      colour,
      `<div class="card" style="left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px">${images}</div>`
    );
    const card = scene.el.querySelector('.card');
    const pictures = [...card.children];
    const length = shot.beats * BEAT;
    const swap = (shot.swap ?? 2) * BEAT;
    return {
      el: scene.el,
      draw(t) {
        scene.draw(t);
        flown(card, t, length);
        const scale = box.w / cw;
        pictures.forEach((picture, n) => {
          style(picture, {
            transform: `scale(${scale}) translate(${-cx}px, ${-(cy + n * moved)}px)`,
            opacity: String(n === 0 ? 1 : clamp((t - swap) / 0.07)),
          });
        });
        // The change on screen gets a blow of its own.
        const pop = pictures.length > 1 ? decay(t - swap, 9) : 0;
        card.style.boxShadow = `0 50px 110px rgb(0 0 0 / 0.55), 0 0 0 ${6 + pop * 22}px rgb(255 255 255 / 0.95)`;
      },
    };
  }

  function phoneScene(shot, colour) {
    const h = TALL ? (shot.height ?? 1180) : 960;
    const w = h / 2 + 12;
    const x = TALL ? (W - w) / 2 : W * 0.6;
    const y = TALL ? H * 0.37 : (H - h) / 2 + 20;
    const inner = w - 32;
    const [tx, ty, tw, th] = marks[shot.screens[0]].marks.tap ?? [0, 0, 0, 0];
    const k = inner / marks[shot.screens[0]].size.width;
    const scene = room(
      shot,
      colour,
      `<div class="phone" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><div>
        ${shot.screens.map((name) => `<img alt="" src="${stills}/${name}.jpg">`).join('')}
        <div class="touch" style="left:${(tx + tw / 2) * k}px;top:${(ty + th / 2) * k}px"></div></div></div>`
    );
    const phone = scene.el.querySelector('.phone');
    const after = scene.el.querySelectorAll('.phone img')[1];
    const touch = scene.el.querySelector('.touch');
    const tap = (shot.swap ?? 2) * BEAT;
    return {
      el: scene.el,
      draw(t) {
        scene.draw(t);
        flown(phone, t, shot.beats * BEAT);
        if (after) after.style.opacity = String(clamp((t - tap) / 0.07));
        const near = out((t - tap + 0.4) / 0.25);
        style(touch, {
          opacity: String(!after ? 0 : t < tap ? near : decay(t - tap, 7)),
          transform: `scale(${t < tap ? mix(2.4, 0.8, near) : 0.8 + (t - tap) * 7})`,
        });
      },
    };
  }

  function wallScene(shot) {
    const across = 3;
    const cw = TALL ? 700 : 820;
    const ch = cw * 0.66; // stops above the app's page footer
    const gap = 46;
    const cards = shot.screens
      .map((name, n) => {
        const x = ((n % across) - 1) * (cw + gap) - cw / 2;
        const y = (Math.floor(n / across) - 1) * (ch + gap) - ch / 2;
        return `<div class="card" style="left:${x}px;top:${y}px;width:${cw}px;height:${ch}px"><img alt="" style="width:${cw}px" src="${stills}/${name}.jpg"></div>`;
      })
      .join('');
    const size = fitted(shot.word, W * 0.84, TALL ? 230 : 300);
    const el = $(`<div class="scene"><div class="deep"><div class="wall">${cards}</div></div><div class="veil"></div>
      <div class="centre"><div class="word shade" style="font-size:${size}px">${shot.word}</div>
      <div class="word shade" style="font-size:${size * 0.62}px;margin-top:22px">${shot.line}</div></div></div>`);
    const wall = el.querySelector('.wall');
    const veil = el.querySelector('.veil');
    const all = [...wall.children];
    const [first, second] = el.querySelector('.centre').children;
    const length = shot.beats * BEAT;
    return {
      el,
      draw(t) {
        const k = t / length;
        wall.style.transform = `translateZ(${mix(700, -900, out(k * 1.1))}px) rotateX(${mix(38, 14, k)}deg) rotateZ(${mix(-26, -7, k)}deg) rotateY(${mix(14, -8, k)}deg)`;
        all.forEach((card, n) => {
          const at = (t - (n % 5) * 0.05) / 0.4;
          card.style.transform = `translateZ(${(1 - out(at)) * 900}px)`;
          card.style.opacity = String(clamp(at * 3));
        });
        const words = t - 2 * BEAT;
        veil.style.opacity = String(clamp(words / 0.15));
        slammed(first, words, 0.03);
        slammed(second, words - 2 * BEAT, 0.03);
      },
    };
  }

  function closeScene(shot) {
    const size = fitted(shot.word, W * 0.88, TALL ? 190 : 220, 'none');
    const el = $(`<div class="scene"><div class="shock"></div><div class="centre">
      <img alt="" src="${logo}" style="height:${TALL ? 620 : 430}px">
      <div style="position:relative;margin-top:${TALL ? 60 : 30}px"><div class="word shade" style="font-size:${size}px;text-transform:none">${shot.word}</div></div>
      <div class="line" style="font-size:${TALL ? 58 : 54}px;margin-top:40px;padding:${TALL ? '26px 44px' : '22px 48px'};border-radius:${TALL ? 40 : 999}px;background:#991b1b;max-width:88%">${shot.line}</div></div>
      <div class="glint"></div></div>`);
    const ring = el.querySelector('.shock');
    const glint = el.querySelector('.glint');
    const [shield, address, line] = el.querySelector('.centre').children;
    return {
      el,
      draw(t) {
        const k = clamp(t / 0.16);
        style(shield, {
          transform: `scale(${mix(3.4, 1, k ** 0.55) + t * 0.01}) rotate(${mix(12, 0, k)}deg)`,
          filter: k < 1 ? `blur(${(1 - k) * 14}px)` : 'drop-shadow(0 22px 44px rgb(0 0 0 / 0.6))',
        });
        const r = clamp((t - 0.08) / 0.8);
        style(ring, { transform: `scale(${out(r) * 5})`, opacity: String((1 - r) * (r > 0 ? 0.75 : 0)) });
        slammed(address, t - BEAT, 0);
        const late = spring((t - 2 * BEAT) / 0.4);
        style(line, { opacity: String(clamp((t - 2 * BEAT) / 0.1)), transform: `scale(${late})` });
        glint.style.transform = `translateX(${mix(-70, 70, clamp((t - 4 * BEAT) / 0.8))}%)`;
        glint.style.opacity = t > 4 * BEAT && t < 4 * BEAT + 0.8 ? '1' : '0';
      },
    };
  }

  // ---- the ad ----------------------------------------------------------------

  // An ad with scenes of its own defines window.AD_MAKERS before this runs. Its scenes
  // shake the picture as they land only if they say so, with `blow`.
  const own = window.AD_MAKERS?.({ $, clamp, mix, out, spring, decay, scatter, W, H, TALL, BEAT }) ?? {};
  const MAKERS = {
    logo: logoScene,
    phone: phoneScene,
    screen: screenScene,
    wall: wallScene,
    close: closeScene,
    ...own,
  };
  let rooms = 0;
  const scenes = script.shots.map((shot) => {
    const make = MAKERS[shot.kind] ?? word;
    const colour = shot.kind === 'phone' || shot.kind === 'screen' ? [RED, BLUE][rooms++ % 2] : undefined;
    const scene = make(shot, colour);
    world.append(scene.el);
    return { ...scene, shot, colour, from: shot.beat * BEAT, to: (shot.beat + shot.beats) * BEAT };
  });
  // Few enough, and dim enough, to be safe for photosensitive viewers.
  const flashes = scenes.filter(({ shot }) => ['logo', 'close'].includes(shot.kind));
  const blows = scenes.filter(({ shot, blow }) => blow ?? !['phone', 'screen', 'wall'].includes(shot.kind));
  const wipes = scenes.filter(({ shot }) => ['phone', 'screen', 'wall'].includes(shot.kind));

  window.renderAt = (t) => {
    drawSky(t);
    for (const scene of scenes) {
      const on = t >= scene.from && t < scene.to;
      scene.el.style.display = on ? 'block' : 'none';
      if (on) scene.draw(t - scene.from);
    }
    // A small logo throughout, for an ad that asks for it, until the big one lands.
    corner.style.display = script.corner && !flashes.some(({ from, to }) => t >= from && t < to) ? 'block' : 'none';
    const shake = blows.reduce((most, { from }) => Math.max(most, decay(t - from - 0.1, 9)), 0);
    world.style.transform = `translate(${Math.sin(t * 95) * 22 * shake}px, ${Math.cos(t * 83) * 18 * shake}px) scale(${1 + 0.035 * shake})`;
    flash.style.opacity = String(
      0.85 * flashes.reduce((most, { from }) => Math.max(most, decay(t - from - 0.1, 13)), 0)
    );
    // A slab of the next room's colour crosses the screen over each cut.
    const crossing = wipes.find(({ from }) => Math.abs(t - from) < 0.17);
    wipe.style.display = crossing ? 'block' : 'none';
    if (crossing) {
      const k = (t - crossing.from + 0.17) / 0.34;
      style(wipe, {
        background: crossing.colour ? crossing.colour.light : '#1e3a8a',
        transform: `translateX(${mix(-150, 150, k) * (TALL ? 1.1 : 1)}%) skewX(-18deg)`,
      });
    }
  };
  window.LENGTH = script.bars * 4 * BEAT;
  window.renderAt(0);
})();
