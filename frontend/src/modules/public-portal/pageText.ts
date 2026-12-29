/**
 * The text of a page on the public website, and the forms, photos and
 * buttons placed among its paragraphs.
 *
 * The text is stored as one string. An element is a paragraph of its own in
 * one of the exact shapes `backend/app/services/public_site_elements.py` reads,
 * and a paragraph that is not one of them is text, here as there.
 */

import { PHOTO_ALT_MAX_LENGTH } from './photoFile';
import type { PublicSiteFormOption, PublicSitePageName } from './types/publicSite';

export interface PlacedForm {
  kind: 'form';
  formId: string;
}

export interface PlacedPhoto {
  kind: 'photo';
  photoId: string;
  /** What it shows, for somebody who cannot see it. */
  alt: string;
}

export interface PlacedButton {
  kind: 'button';
  label: string;
  /** A page of the website, or an address starting with https:// */
  target: string;
}

export type PageElement = PlacedForm | PlacedPhoto | PlacedButton;

/** What the editor shows: a box of text, or an element as a card. */
export type PagePart = { id: string; kind: 'text'; text: string } | ({ id: string } & PageElement);

/** What can be placed. */
export interface ElementSources {
  forms: readonly PublicSiteFormOption[];
  /** False while the website cannot use any form (the Forms module is off, say). */
  formsAvailable: boolean;
  /** Whether a form can be filled in on the page itself, not only through a button. */
  formsOnThePage: boolean;
  pages: readonly { key: PublicSitePageName; label: string; on: boolean }[];
}

export const NO_ELEMENTS: ElementSources = { forms: [], formsAvailable: false, formsOnThePage: false, pages: [] };

// Mirrors the limits in public_site_elements.py.
export const BUTTON_LABEL_MAX_LENGTH = 60;
export const BUTTON_URL_MAX_LENGTH = 500;
/** The most forms, photos and buttons one text may hold. */
export const MAX_ELEMENTS = 20;

const PAGES: readonly string[] = [
  'home',
  'about',
  'history',
  'events',
  'news',
  'minutes',
  'join',
  'support',
  'contact',
] satisfies PublicSitePageName[];

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const FORM = new RegExp(`^\\[\\[form (${UUID})\\]\\]$`);
const PHOTO = new RegExp(`^\\[\\[photo (${UUID}) ([^\\r\\n[\\]]{1,${PHOTO_ALT_MAX_LENGTH}})\\]\\]$`);
const BUTTON = /^\[\[button (\S{1,500}) ([^\r\n[\]]{1,60})\]\]$/;

export const isPage = (target: string): boolean => PAGES.includes(target);

/** Whether a button can lead there: an https address with no sign-in details and no spaces. */
export const isWebAddress = (address: string): boolean => {
  if (!/^https:\/\/[^\s/]\S*$/.test(address) || address.length > BUTTON_URL_MAX_LENGTH) return false;
  try {
    const { username, password } = new URL(address);
    return !username && !password;
  } catch {
    return false;
  }
};

const elementIn = (paragraph: string): PageElement | null => {
  const formId = FORM.exec(paragraph)?.[1];
  if (formId) return { kind: 'form', formId };
  const photo = PHOTO.exec(paragraph);
  const alt = photo?.[2]?.trim();
  if (photo?.[1] && alt) return { kind: 'photo', photoId: photo[1], alt };
  const button = BUTTON.exec(paragraph);
  const target = button?.[1] ?? '';
  const label = button?.[2]?.trim();
  return label && (isPage(target) || isWebAddress(target)) ? { kind: 'button', label, target } : null;
};

const written = (part: PageElement): string => {
  switch (part.kind) {
    case 'form':
      return `[[form ${part.formId}]]`;
    case 'photo':
      return `[[photo ${part.photoId} ${part.alt}]]`;
    case 'button':
      return `[[button ${part.target} ${part.label}]]`;
  }
};

/** Words that go inside an element, whose brackets mark it out from the text around it. */
export const plainWords = (typed: string): string => typed.replace(/[[\]\s]+/g, ' ').trim();

const paragraphsOf = (text: string): string[] => text.replace(/\r\n?/g, '\n').split('\n\n');

let made = 0;
const newId = (): string => `part-${(made += 1)}`;

export const withId = (element: PageElement): PagePart => ({ id: newId(), ...element });

/**
 * Elements in order with a box of text before, between and after them, so
 * there is always somewhere to write. Boxes that end up side by side are one.
 */
const settled = (parts: PagePart[]): PagePart[] => {
  const result: PagePart[] = [];
  for (const part of parts) {
    const last = result[result.length - 1];
    if (part.kind !== 'text') {
      if (last?.kind !== 'text') result.push({ id: newId(), kind: 'text', text: '' });
      result.push(part);
    } else if (last?.kind === 'text') {
      result[result.length - 1] = { ...last, text: [last.text, part.text].filter((text) => text.trim()).join('\n\n') };
    } else {
      result.push(part);
    }
  }
  if (result[result.length - 1]?.kind !== 'text') result.push({ id: newId(), kind: 'text', text: '' });
  return result;
};

export const partsOf = (value: string): PagePart[] => {
  const paragraphs = paragraphsOf(value);
  const elements = paragraphs.map((paragraph) => elementIn(paragraph.trim()));
  // Text alone is kept to the letter: it is being typed in.
  if (elements.every((element) => element === null)) return [{ id: newId(), kind: 'text', text: value }];
  return settled(
    paragraphs.map((text, index) => {
      const element = elements[index];
      return element ? withId(element) : { id: newId(), kind: 'text', text };
    })
  );
};

export const textOf = (parts: readonly PagePart[]): string => {
  const [only] = parts;
  if (parts.length === 1 && only?.kind === 'text') return only.text;
  return parts
    .map((part) => (part.kind === 'text' ? part.text.replace(/^\s*\n|\n\s*$/g, '') : written(part)))
    .filter((text) => text.trim())
    .join('\n\n');
};

/** How long a box of text may be for the whole to stay within the limit, the blank line before or after it included. */
export const roomFor = (parts: readonly PagePart[], boxId: string, maxLength: number): number => {
  const rest = textOf(parts.map((part) => (part.id === boxId && part.kind === 'text' ? { ...part, text: '' } : part)));
  return maxLength - (rest ? rest.length + 2 : 0);
};

/** Puts an element into a box of text, after the paragraph the cursor is in. */
export const insertInto = (parts: PagePart[], boxId: string, cursor: number, element: PagePart): PagePart[] =>
  settled(
    parts.flatMap((part): PagePart[] => {
      if (part.id !== boxId || part.kind !== 'text') return [part];
      const end = cursor === 0 ? 0 : part.text.indexOf('\n\n', cursor);
      const at = end === -1 ? part.text.length : end;
      return [
        { ...part, text: part.text.slice(0, at) },
        element,
        { id: newId(), kind: 'text', text: part.text.slice(at).replace(/^\n+/, '') },
      ];
    })
  );

export const replaceElement = (parts: PagePart[], id: string, element: PageElement): PagePart[] =>
  parts.map((part) => (part.id === id ? { id, ...element } : part));

export const removeElement = (parts: PagePart[], id: string): PagePart[] =>
  settled(parts.filter((part) => part.id !== id));

/** The paragraphs and elements one by one, which is what an element moves past. */
const steps = (parts: readonly PagePart[]): PagePart[] =>
  parts.flatMap((part): PagePart[] =>
    part.kind === 'text'
      ? paragraphsOf(part.text)
          .filter((text) => text.trim())
          .map((text) => ({ id: newId(), kind: 'text', text }))
      : [part]
  );

export const canMove = (parts: readonly PagePart[], id: string, by: -1 | 1): boolean => {
  const line = steps(parts);
  return line[line.findIndex((part) => part.id === id) + by] !== undefined;
};

/** Moves an element past the paragraph, or the other element, beside it. */
export const moveElement = (parts: PagePart[], id: string, by: -1 | 1): PagePart[] => {
  const line = steps(parts);
  const from = line.findIndex((part) => part.id === id);
  const moved = line[from];
  const passed = line[from + by];
  if (!moved || !passed) return parts;
  line[from] = passed;
  line[from + by] = moved;
  return settled(line);
};
