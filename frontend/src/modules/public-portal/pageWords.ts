/**
 * A drawn page as a list of what it says, for a screen reader: the picture of
 * it takes no focus and is hidden from one.
 */

export interface PageLine {
  text: string;
  /** Set on a heading: 1 to 6. */
  level?: number | undefined;
}

const BLOCKS =
  'h1, h2, h3, h4, h5, h6, p, ul, ol, li, dl, dt, dd, div, section, article, header, footer, nav, main, form, table, tr, figure, figcaption, address, details, summary, img, svg';
const UNSAID = 'script, style, template, noscript, [hidden], [aria-hidden="true"]';

export function pageWords(page: Document): PageLine[] {
  const lines: PageLine[] = [];
  const say = (text: string | null | undefined, level?: number) => {
    const words = (text ?? '').replace(/\s+/g, ' ').trim();
    if (words) lines.push({ text: words, level });
  };

  const read = (element: Element) => {
    if (element.matches(UNSAID)) return;
    const heading = /^h([1-6])$/i.exec(element.tagName);
    if (heading) {
      say(element.textContent, Number(heading[1]));
    } else if (element.matches('img, svg')) {
      const alt = element.getAttribute('alt') || element.getAttribute('aria-label');
      if (alt) say(`Image: ${alt}`);
    } else if (!element.querySelector(BLOCKS)) {
      say(element.textContent);
    } else {
      element.childNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) say(node.textContent);
        else if (node.nodeType === Node.ELEMENT_NODE) read(node as Element);
      });
    }
  };

  read(page.body);
  return lines;
}
