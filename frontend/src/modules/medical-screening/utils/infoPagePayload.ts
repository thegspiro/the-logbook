/**
 * Building the physicals information page's save payload.
 *
 * A replace: every field is present on every save and a blank one is `null`,
 * so clearing a box clears the page (CLAUDE.md pitfall #1, update half). FAQ
 * rows left wholly empty are dropped, as the backend would drop them.
 */

import { blankToNull } from '../../../utils/formValues';
import {
  SCREENING_INFO_TEXT_FIELDS,
  type ScreeningFaqEntry,
  type ScreeningInfoPage,
  type ScreeningInfoPageUpdate,
  type ScreeningInfoTextField,
} from '../types';

export type InfoPageTextValues = Record<ScreeningInfoTextField, string>;

/** The page's text fields as form values, `''` for anything unset. */
export function infoPageTextValues(page: ScreeningInfoPage | null): InfoPageTextValues {
  const values = {} as InfoPageTextValues;
  for (const field of SCREENING_INFO_TEXT_FIELDS) values[field] = page?.[field] ?? '';
  return values;
}

export function buildInfoPagePayload(values: InfoPageTextValues, faq: ScreeningFaqEntry[]): ScreeningInfoPageUpdate {
  const payload = {} as ScreeningInfoPageUpdate;
  for (const field of SCREENING_INFO_TEXT_FIELDS) payload[field] = blankToNull(values[field]);
  payload.faq_entries = faq
    .map((entry) => ({ question: entry.question.trim(), answer: entry.answer.trim() }))
    .filter((entry) => entry.question !== '' || entry.answer !== '');
  return payload;
}
