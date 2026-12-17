import { expect, type Page } from '@playwright/test';

/**
 * Title cards for the installation and operations guides: facts cited from
 * the repository, drawn as a card rather than as a terminal so nothing on
 * screen pretends to be a session that ran.
 */

export interface Row {
  /** A short label in the left column, when the row has one. */
  label?: string;
  text: string;
}

export interface Card {
  /** The section the card belongs to, above its title. */
  kicker: string;
  title: string;
  rows?: Row[];
  /** Exact text for a monospace block, one entry per line. */
  code?: string[];
  /** A short line under the rows. */
  note?: string;
}

const esc = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Inline `code` spans in a row's text, written with backticks. */
const inline = (text: string) => esc(text).replace(/`([^`]+)`/g, '<code class="inline">$1</code>');

export function cardHtml(card: Card): string {
  const rows = (card.rows ?? [])
    .map(
      (r) =>
        `<li>${r.label ? `<span class="label">${esc(r.label)}</span>` : '<span class="dot"></span>'}` +
        `<span class="text">${inline(r.text)}</span></li>`
    )
    .join('');
  const code = card.code ? `<pre class="code">${card.code.map(esc).join('\n')}</pre>` : '';
  const note = card.note ? `<p class="note">${inline(card.note)}</p>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(card.title)}</title>
<style>
  :root {
    --bg-from: #f1f5f9; --bg-via: #fef2f2; --bg-to: #f1f5f9;
    --surface: #ffffff; --surface-2: #f8fafc; --border: #e2e8f0;
    --text: #0f172a; --text-2: #334155; --muted: #475569; --accent: #991b1b;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body {
    font-family: Inter, 'DejaVu Sans', system-ui, sans-serif;
    background: linear-gradient(135deg, var(--bg-from), var(--bg-via), var(--bg-to));
    color: var(--text);
    display: flex; align-items: center; justify-content: center;
    padding: 40px;
  }
  .card {
    width: 100%; max-width: 1100px;
    background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    padding: 44px 48px;
    animation: rise 0.45s ease-out both;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
  .kicker {
    color: var(--accent); font-size: 17px; font-weight: 700; letter-spacing: 0.08em;
    text-transform: uppercase; margin-bottom: 10px;
  }
  h1 { font-size: 42px; font-weight: 700; line-height: 1.15; margin-bottom: 26px; }
  ul { list-style: none; display: grid; gap: 14px; }
  li { display: flex; gap: 18px; align-items: baseline; font-size: 23px; line-height: 1.4; color: var(--text-2); }
  .label { flex: 0 0 190px; font-weight: 700; color: var(--text); }
  .dot { flex: 0 0 10px; height: 10px; border-radius: 50%; background: var(--accent); transform: translateY(-3px); }
  .text { flex: 1; }
  .code {
    margin-top: 24px; padding: 20px 24px;
    background: var(--surface-2); border: 1px solid var(--border); border-left: 5px solid var(--accent);
    border-radius: 10px;
    font-family: 'DejaVu Sans Mono', 'Liberation Mono', monospace; font-size: 16px; line-height: 1.6;
    color: var(--text); white-space: pre; overflow: hidden;
  }
  ul + .code { margin-top: 28px; }
  h1 + .code { margin-top: 0; }
  code.inline {
    font-family: 'DejaVu Sans Mono', 'Liberation Mono', monospace; font-size: 0.86em;
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 6px; padding: 1px 7px;
    color: var(--text); white-space: nowrap;
  }
  .note { margin-top: 24px; font-size: 19px; color: var(--muted); }
</style>
</head>
<body>
  <main class="card">
    <p class="kicker">${esc(card.kicker)}</p>
    <h1>${esc(card.title)}</h1>
    ${rows ? `<ul>${rows}</ul>` : ''}
    ${code}
    ${note}
  </main>
</body>
</html>`;
}

/** Put a card on screen and wait for its entry animation to finish. */
export async function showCard(page: Page, card: Card) {
  await page.setContent(cardHtml(card));
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { name: card.title, level: 1, exact: true })).toBeVisible();
  // A command cut off at the card's edge would show the viewer a wrong one.
  const clipped = await page
    .locator('pre.code')
    .evaluateAll((blocks) => blocks.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent ?? ''));
  expect(clipped).toEqual([]);
  // A card taller than the screen would hide its last rows.
  const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(overflow).toBe(false);
  await page.waitForTimeout(600);
}
