/**
 * The drawn pages in the Physicals Coordinator guides (Script 21) that are not
 * the application: the desk the job used to live on, and a phone full of the
 * questions the Physicals page answers. No name on either can be read.
 */

const page = (style: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Physicals</title><style>
  *{box-sizing:border-box}body{margin:0;height:100vh;overflow:hidden;font:18px Inter,system-ui,sans-serif;color:#0f172a}
  ${style}</style></head><body>${body}</body></html>`;

/** A wall calendar with names crossed out, over a folder of clinic letters. */
export function desk({ folder }: { folder: boolean }): string {
  const booked = new Map([
    [4, 'crossed'],
    [9, 'crossed'],
    [10, 'crossed'],
    [16, 'crossed'],
    [18, 'due'],
    [23, 'crossed'],
    [25, 'due'],
    [30, 'due'],
  ]);
  const days = Array.from({ length: 35 }, (_, i) => {
    const kind = folder ? booked.get(i) : undefined;
    return `<div><b>${i < 31 ? i + 1 : ''}</b>${kind && i < 31 ? `<i class="${kind}"></i>` : ''}</div>`;
  }).join('');
  const letters = [
    [-7, 0],
    [3, 34],
    [-2, 70],
  ]
    .map(
      ([turn, down]) =>
        `<div class="letter" style="transform:translateY(${down}px) rotate(${turn}deg)"><h2>Clinic letter</h2>${'<p></p>'.repeat(5)}</div>`
    )
    .join('');
  return page(
    `body{background:linear-gradient(#e7e5e4 0 72%,#a16207 72% 74%,#b45309 74%)}
    .cal{position:absolute;left:90px;top:56px;width:600px;background:#fff;border-radius:10px;box-shadow:0 12px 30px #0003;overflow:hidden}
    .cal h1{margin:0;padding:18px 26px;background:#991b1b;color:#fff;font-size:28px}.grid{display:grid;grid-template-columns:repeat(7,1fr)}
    .grid div{height:78px;border:1px solid #e2e8f0;padding:7px;color:#475569;font-size:15px}
    i{display:block;margin-top:14px;height:11px;border-radius:6px;background:#64748b;position:relative}i.due{background:#d97706}
    i.crossed:after{content:"";position:absolute;left:-4px;right:-4px;top:4px;height:4px;background:#b91c1c;transform:rotate(-14deg)}
    .file{position:absolute;right:70px;bottom:44px;width:350px;height:430px;background:#fcd34d;border-radius:14px 14px 8px 8px;box-shadow:0 14px 30px #0004}
    .file:before{content:"Physicals";position:absolute;top:-36px;left:0;padding:8px 26px;background:#fcd34d;border-radius:12px 12px 0 0;font-weight:700;font-size:22px}
    .letter{position:absolute;inset:26px 40px auto;height:270px;background:#fff;border-radius:4px;padding:18px 24px;box-shadow:0 4px 12px #0003}
    h2{margin:0 0 14px;font-size:20px}p{height:9px;margin:0 0 15px;background:#cbd5e1;border-radius:5px}`,
    `<div class="cal"><h1>Physicals</h1><div class="grid">${days}</div></div>${folder ? `<div class="file">${letters}</div>` : ''}`
  );
}

/** A phone with the same five questions, one text at a time. */
export function phoneOfTexts(): string {
  const texts = [
    'where is it again?',
    'do I need to fast?',
    'is there a form?',
    'do I bring my glasses',
    'who do I call to move it?',
  ]
    .map((text, i) => `<p style="animation-delay:${(i * 0.9 + 0.3).toFixed(1)}s">${text}</p>`)
    .join('');
  return page(
    `body{display:grid;place-items:center;background:linear-gradient(135deg,#1e293b,#475569)}
    main{width:390px;height:740px;background:#f8fafc;border:14px solid #020617;border-radius:52px;overflow:hidden;box-shadow:0 24px 60px #0008}
    header{padding:26px 0 16px;text-align:center;font-weight:700;font-size:22px;border-bottom:1px solid #cbd5e1}section{padding:24px 20px}
    p{width:fit-content;margin:0 0 20px;padding:15px 20px;border-radius:22px 22px 22px 6px;background:#e2e8f0;font-size:21px;opacity:0;animation:in .35s forwards}
    @keyframes in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}`,
    `<main><header>Messages</header><section>${texts}</section></main>`
  );
}
