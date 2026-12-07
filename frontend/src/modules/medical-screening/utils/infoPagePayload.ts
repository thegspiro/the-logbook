/**
 * Building the physicals information page's save payload.
 *
 * A replace: every field is present on every save and a blank one is `null`,
 * so clearing a box clears the page (CLAUDE.md pitfall #1, update half). FAQ
 * rows left wholly empty are dropped, as the backend would drop them.
 *
 * The three instruction fields and the FAQ answers are edited as rich text
 * (the minutes editor's subset), so the editor always saves
 * `content_format: 'html'`. A page saved before formatting existed is plain
 * text; it is converted once, as it is loaded, into the paragraphs the editor
 * opens with.
 */

import { blankToNull } from '../../../utils/formValues';
import { plainTextToHtml, richTextToPlain } from '../../../utils/richText';
import {
  SCREENING_INFO_TEXT_FIELDS,
  type ScreeningFaqEntry,
  type ScreeningInfoPage,
  type ScreeningInfoPageUpdate,
  type ScreeningInfoTextField,
} from '../types';

export type InfoPageTextValues = Record<ScreeningInfoTextField, string>;

/** The fields written with the rich-text editor. Mirrors RICH_INFO_FIELDS. */
export const RICH_INFO_FIELDS = ['scheduling_instructions', 'preparation_instructions', 'general_information'] as const;
type RichField = (typeof RICH_INFO_FIELDS)[number];

const isRichField = (field: ScreeningInfoTextField): field is RichField =>
  (RICH_INFO_FIELDS as readonly string[]).includes(field);

/** One FAQ row in the editor; `key` keeps each row's editor with its row. */
export interface FaqDraft extends ScreeningFaqEntry {
  key: string;
}

let draftCounter = 0;
/** A key for a new FAQ row, unique for the life of the page. */
export const newFaqKey = (): string => {
  draftCounter += 1;
  return `faq-${draftCounter}`;
};

/** Stored text as the rich editor should open it. */
const asEditorHtml = (value: string | null, page: ScreeningInfoPage | null): string => {
  if (!value) return '';
  return page?.content_format === 'html' ? value : plainTextToHtml(value);
};

/** The page's text fields as form values, `''` for anything unset. */
export function infoPageTextValues(page: ScreeningInfoPage | null): InfoPageTextValues {
  const values = {} as InfoPageTextValues;
  for (const field of SCREENING_INFO_TEXT_FIELDS) {
    const stored = page?.[field] ?? null;
    values[field] = isRichField(field) ? asEditorHtml(stored, page) : (stored ?? '');
  }
  return values;
}

/** The page's FAQ as editor rows, answers converted as the fields are. */
export function infoPageFaqDrafts(page: ScreeningInfoPage | null): FaqDraft[] {
  return (page?.faq_entries ?? []).map((entry) => ({
    key: newFaqKey(),
    question: entry.question,
    answer: asEditorHtml(entry.answer, page),
  }));
}

/** Whether a rich-text value holds any words (an empty `<p></p>` does not). */
export const hasWords = (html: string): boolean => richTextToPlain(html) !== '';

export function buildInfoPagePayload(
  values: InfoPageTextValues,
  faq: ScreeningFaqEntry[],
  hoursCategoryId: string
): ScreeningInfoPageUpdate {
  const payload = {} as ScreeningInfoPageUpdate;
  for (const field of SCREENING_INFO_TEXT_FIELDS) {
    payload[field] = isRichField(field) ? (hasWords(values[field]) ? values[field] : null) : blankToNull(values[field]);
  }
  payload.faq_entries = faq
    .map((entry) => ({ question: entry.question.trim(), answer: hasWords(entry.answer) ? entry.answer : '' }))
    .filter((entry) => entry.question !== '' || entry.answer !== '');
  payload.content_format = 'html';
  payload.admin_hours_category_id = blankToNull(hoursCategoryId);
  return payload;
}
