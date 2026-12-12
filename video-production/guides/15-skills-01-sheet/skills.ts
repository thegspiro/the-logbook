/**
 * Shared data for the Skills Testing guides (Script 15). Every name, score
 * and sheet is invented; none is copied from a published NREMT sheet.
 */

export const PERMISSIONS = ['training.manage', 'training.view', 'members.view'];

export const MODULE_CONFIG = { practical_skills_method: 'skills_testing' };

const STAMP = '2027-03-02T14:00:00Z';

export const listItem = (
  id: string,
  name: string,
  category: string,
  sections: number,
  criteria: number,
  extra: Record<string, unknown> = {}
) => ({
  id,
  name,
  description: '',
  category,
  status: 'published',
  visibility: 'all_members',
  version: 1,
  section_count: sections,
  criteria_count: criteria,
  tags: [],
  created_at: STAMP,
  updated_at: STAMP,
  ...extra,
});

export const LIBRARY = [
  listItem('tpl-scba', 'SCBA Donning and Doffing', 'Fire Operations', 3, 14),
  listItem('tpl-ladder', 'Ladder Raise — 24 ft Extension', 'Fire Operations', 2, 11),
  listItem('tpl-hose', 'Hose Advance and Stretch', 'Fire Operations', 2, 9),
  listItem('tpl-bleed', 'Bleeding Control and Shock', 'EMS', 2, 10),
  listItem('tpl-medical', 'Patient Assessment — Medical', 'EMS', 4, 22),
];

export const SUMMARY = {
  total_templates: LIBRARY.length,
  published_templates: LIBRARY.length,
  total_tests: 41,
  tests_this_month: 12,
  pass_rate: 83,
  average_score: 88,
  pending_validation: 0,
};

/** A stored template, as the API returns it, from a create or update body. */
export function storedTemplate(id: string, body: Record<string, unknown>, status = 'draft') {
  const sections = (body.sections as Record<string, unknown>[] | undefined) ?? [];
  return {
    ...body,
    id,
    organization_id: 'org-demo',
    version: 1,
    status,
    created_at: STAMP,
    updated_at: STAMP,
    sections: sections.map((section, si) => ({
      ...section,
      id: `${id}-s${si}`,
      criteria: ((section.criteria as Record<string, unknown>[] | undefined) ?? []).map((c, ci) => ({
        ...c,
        id: `${id}-s${si}-c${ci}`,
      })),
    })),
  };
}
