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

/** Whether a visitor to the page would be told this at all, at the width it is drawn. */
const isUnsaid = (element: Element): boolean =>
  element.matches(UNSAID) ||
  // The menu is in the page twice, for a phone and for a computer, and the
  // stylesheet shows one of them. A phone's is closed until it is opened.
  element.ownerDocument.defaultView?.getComputedStyle(element).display === 'none' ||
  (element.parentElement?.matches('details:not([open])') === true && !element.matches('summary'));

const textOf = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (node.nodeType !== Node.ELEMENT_NODE || isUnsaid(node as Element)) return '';
  return Array.from(node.childNodes, textOf).join('');
};

export function pageWords(page: Document): PageLine[] {
  const lines: PageLine[] = [];
  const say = (text: string, level?: number) => {
    const words = text.replace(/\s+/g, ' ').trim();
    if (words) lines.push({ text: words, level });
  };

  const read = (element: Element) => {
    if (isUnsaid(element)) return;
    const heading = /^h([1-6])$/i.exec(element.tagName);
    if (heading) {
      say(textOf(element), Number(heading[1]));
    } else if (element.matches('img, svg')) {
      const alt = element.getAttribute('alt') || element.getAttribute('aria-label');
      if (alt) say(`Image: ${alt}`);
    } else if (!element.querySelector(BLOCKS)) {
      say(textOf(element));
    } else {
      element.childNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) read(node as Element);
        else say(textOf(node));
      });
    }
  };

  read(page.body);
  return lines;
}
