/**
 * Finding a step's or a section's recorded result on a scorecard.
 *
 * By id first. The label or name is a fallback for results stored before ids
 * were recorded, and only for an entry that carries no id: a combined
 * `id === x || label === y` search returns whichever entry comes first, so two
 * steps sharing a label (or two sections sharing a name) both showed the first
 * one's mark, and a failed critical step could read as passed. Mirrors
 * `_find_criterion_result` / `_find_section_result` in the backend's
 * skills_testing_service, which grades the same way.
 */

import type { CriterionResult, SectionResult, SkillCriterion, SkillTemplateSection } from '../types/skillsTesting';

export function findCriterionResult(
  results: readonly CriterionResult[] | null | undefined,
  criterion: Pick<SkillCriterion, 'id' | 'label'>
): CriterionResult | undefined {
  const list = results ?? [];
  return (
    list.find((r) => r.criterion_id && r.criterion_id === criterion.id) ??
    list.find((r) => !r.criterion_id && r.criterion_label === criterion.label)
  );
}

export function findSectionResult(
  results: readonly SectionResult[] | null | undefined,
  section: Pick<SkillTemplateSection, 'id' | 'name'>
): SectionResult | undefined {
  const list = results ?? [];
  return (
    list.find((r) => r.section_id && r.section_id === section.id) ??
    list.find((r) => !r.section_id && r.section_name === section.name)
  );
}
