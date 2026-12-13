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

/** The trauma sheet as published at the end of Chapter 2, filled out with the
 *  steps an evaluation needs: a checklist and a timed step. */
export const TRAUMA = storedTemplate(
  'tpl-trauma',
  {
    name: 'Patient Assessment — Trauma',
    category: 'EMS',
    time_limit_seconds: 600,
    passing_percentage: 70,
    require_all_critical: true,
    visibility: 'all_members',
    sections: [
      {
        name: 'Scene Size-Up',
        sort_order: 0,
        criteria: [
          { label: 'Takes body substance isolation precautions', type: 'pass_fail', required: true, sort_order: 0 },
          { label: 'Determines the mechanism of injury', type: 'pass_fail', required: false, sort_order: 1 },
        ],
      },
      {
        name: 'Primary Survey',
        sort_order: 1,
        criteria: [
          {
            label: 'Assesses the airway',
            type: 'score',
            required: true,
            sort_order: 0,
            max_score: 3,
            passing_score: 2,
          },
          {
            label: 'Checks for major bleeding',
            type: 'checklist',
            required: false,
            sort_order: 1,
            checklist_items: ['Head and neck', 'Chest and abdomen', 'Extremities'],
          },
          {
            label: 'Controls major bleeding within 60 seconds',
            type: 'time_limit',
            required: true,
            sort_order: 2,
            time_limit_seconds: 60,
          },
        ],
      },
    ],
  },
  'published'
);

export const TRAUMA_ITEM = listItem('tpl-trauma', 'Patient Assessment — Trauma', 'EMS', 2, 5);

export const CANDIDATES = [
  { id: 'u-jsmith', name: 'John Smith' },
  { id: 'u-ksmithers', name: 'Kara Smithers' },
  { id: 'u-dsmiley', name: 'Dana Smiley' },
  { id: 'u-jsmall', name: 'Jordan Small' },
];

/** The lookup the start screen calls: first name, last name or both, and at
 *  most fifteen. */
export function searchCandidates(q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return CANDIDATES.filter((c) => {
    const parts = c.name.toLowerCase().split(' ');
    return words.every((w) => parts.some((p) => p.startsWith(w)));
  }).slice(0, 15);
}
