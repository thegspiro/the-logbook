import { describe, expect, it } from 'vitest';
import {
  canMove,
  insertInto,
  isWebAddress,
  moveElement,
  partsOf,
  removeElement,
  textOf,
  withId,
  type PagePart,
} from './pageText';

const FORM = '3f0c1a52-8f0e-4c53-9d0b-6d9a5b8b7f10';
const FORM_MARK = `[[form ${FORM}]]`;
const PHOTO_MARK = `[[photo ${FORM} Engine 2, in the bay]]`;
const BUTTON_MARK = '[[button join How to join]]';

const shape = (parts: PagePart[]) => parts.map((part) => (part.kind === 'text' ? part.text : part.kind));
const idOf = (parts: PagePart[], kind: PagePart['kind']) => parts.find((part) => part.kind === kind)?.id ?? '';

describe('reading a page’s text', () => {
  it('keeps text with nothing placed in it to the letter, blank lines and all', () => {
    const text = 'One\n\n\n  Two \n\n';
    expect(shape(partsOf(text))).toEqual([text]);
    expect(textOf(partsOf(text))).toBe(text);
  });

  it('puts a box of text before, between and after the elements', () => {
    const parts = partsOf(`${FORM_MARK}\r\n\r\nMiddle\n\nStill middle\n\n${BUTTON_MARK}\n\n${PHOTO_MARK}`);
    expect(shape(parts)).toEqual(['', 'form', 'Middle\n\nStill middle', 'button', '', 'photo', '']);
    expect(textOf(parts)).toBe(`${FORM_MARK}\n\nMiddle\n\nStill middle\n\n${BUTTON_MARK}\n\n${PHOTO_MARK}`);
  });

  it.each([
    '[[form 12]]',
    `See ${FORM_MARK} here`,
    `[[photo ${FORM}]]`,
    `[[photo ${FORM} ${'x'.repeat(201)}]]`,
    '[[button nowhere Go]]',
    '[[button http://example.org Go]]',
    '[[button https://user:pass@example.org Go]]',
    `[[button join ${'x'.repeat(61)}]]`,
  ])('reads %s as text, as the website does', (text) => {
    expect(shape(partsOf(text))).toEqual([text]);
  });

  it('accepts only a full https address with no sign-in details', () => {
    expect(isWebAddress('https://example.org/a?b=1')).toBe(true);
    expect(isWebAddress('http://example.org')).toBe(false);
    expect(isWebAddress('javascript:alert(1)')).toBe(false);
    expect(isWebAddress('https://example.org/a b')).toBe(false);
    expect(isWebAddress('https://user:pass@example.org')).toBe(false);
    expect(isWebAddress(`https://example.org/${'x'.repeat(500)}`)).toBe(false);
  });
});

describe('placing an element', () => {
  const text = 'First.\n\nSecond.\n\nThird.';
  const form = () => withId({ kind: 'form', formId: FORM });
  const insertedAt = (cursor: number) => {
    const parts = partsOf(text);
    return textOf(insertInto(parts, parts[0]?.id ?? '', cursor, form()));
  };

  it('goes after the paragraph the cursor is in, and never splits one', () => {
    expect(insertedAt(text.indexOf('cond'))).toBe(`First.\n\nSecond.\n\n${FORM_MARK}\n\nThird.`);
    expect(insertedAt(text.length)).toBe(`${text}\n\n${FORM_MARK}`);
    expect(insertedAt(0)).toBe(`${FORM_MARK}\n\n${text}`);
  });

  it('moves past one paragraph or one element at a time', () => {
    let parts = partsOf(`First.\n\nSecond.\n\n${BUTTON_MARK}\n\n${FORM_MARK}`);
    const id = idOf(parts, 'form');
    expect(canMove(parts, id, 1)).toBe(false);
    parts = moveElement(parts, id, -1);
    expect(textOf(parts)).toBe(`First.\n\nSecond.\n\n${FORM_MARK}\n\n${BUTTON_MARK}`);
    parts = moveElement(parts, id, -1);
    expect(textOf(parts)).toBe(`First.\n\n${FORM_MARK}\n\nSecond.\n\n${BUTTON_MARK}`);
    parts = moveElement(parts, id, -1);
    expect(canMove(parts, id, -1)).toBe(false);
    expect(textOf(moveElement(parts, id, -1))).toBe(textOf(parts));
  });

  it('joins the text around one that is removed', () => {
    const parts = partsOf(`Before.\n\n${FORM_MARK}\n\nAfter.`);
    expect(shape(removeElement(parts, idOf(parts, 'form')))).toEqual(['Before.\n\nAfter.']);
  });
});
