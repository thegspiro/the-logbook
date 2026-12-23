/**
 * Comparing two copies of a scorecard, for deciding whether one may be written
 * over the other. Imports types only: the service worker's drain uses it.
 */

import type { CriterionResult, SectionResult } from '../types/skillsTesting';

/** What one save sent, for recognising it later in what the server holds. */
export interface SentScoring {
  section_results: SectionResult[];
  elapsed_seconds?: number | undefined;
}

/** Two recordings of the same step, compared on everything that is a score. */
function sameCriterionResult(a: CriterionResult, b: CriterionResult): boolean {
  return (
    (a.passed ?? null) === (b.passed ?? null) &&
    (a.score ?? null) === (b.score ?? null) &&
    (a.time_seconds ?? null) === (b.time_seconds ?? null) &&
    (a.notes ?? '') === (b.notes ?? '') &&
    (a.waived ?? false) === (b.waived ?? false) &&
    (a.waive_reason ?? '') === (b.waive_reason ?? '') &&
    JSON.stringify(a.checklist_completed ?? []) === JSON.stringify(b.checklist_completed ?? [])
  );
}

/**
 * Does this device's scoring still contain, unchanged, every result the server
 * holds?
 *
 * Asked after a 409, before scoring is sent again against the server's newer
 * version: that is only safe when it cannot flatten whoever wrote in between.
 * Every criterion the server has recorded must be present in the local copy
 * with the same value. A mark this examiner has just made and not yet saved is
 * an addition on top of the server's set and is safe; a mark another examiner
 * recorded — or changed — is not, and there is no version number that makes
 * overwriting it acceptable.
 */
export function localScoringCoversServer(
  server: SectionResult[] | null | undefined,
  local: SectionResult[] | null | undefined
): boolean {
  const localResults = new Map<string, CriterionResult>();
  for (const section of local ?? []) {
    for (const result of section.criteria_results ?? []) {
      localResults.set(`${section.section_id}::${result.criterion_id}`, result);
    }
  }
  for (const section of server ?? []) {
    for (const result of section.criteria_results ?? []) {
      const mine = localResults.get(`${section.section_id}::${result.criterion_id}`);
      if (!mine || !sameCriterionResult(mine, result)) return false;
    }
  }
  return true;
}

/** The same results in both, whatever order or empty fields they came with. */
export function sameScoring(a: SectionResult[], b: SectionResult[]): boolean {
  return localScoringCoversServer(a, b) && localScoringCoversServer(b, a);
}
