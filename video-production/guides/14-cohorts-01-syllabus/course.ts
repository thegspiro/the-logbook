import { inDays } from '../10-pipelines-01-progress/pipeline';

/**
 * Shared fixtures for the Script 14 guides: one container course, "Recruit
 * School", whose syllabus is fifteen classes, each pointing at a subject course
 * from the catalogue. Every name and number is invented.
 */

const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

export const PERMISSIONS = ['training.manage', 'training.view', 'events.view', 'members.view'];

export const RS_ID = 'crs-rs';

export const course = (
  id: string,
  name: string,
  code: string,
  credit: number,
  extra: Record<string, unknown> = {}
) => ({
  id,
  organization_id: 'org-1',
  name,
  code,
  description: null,
  training_type: 'certification',
  duration_hours: credit,
  credit_hours: credit,
  instructor: null,
  max_participants: null,
  materials_required: [],
  category_ids: [],
  active: true,
  created_at: stamp(-400),
  updated_at: stamp(-400),
  ...extra,
});

export const RECRUIT_SCHOOL = course(RS_ID, 'Recruit School', 'RS', 120, {
  description: 'The whole academy, from orientation to state certification.',
  training_type: 'orientation',
});

/** [id, name, code, credit hours, section] — the order the syllabus runs in. */
const SUBJECTS: [string, string, string, number, string][] = [
  ['crs-orient', 'Orientation', 'ORI', 3, 'Orientation & Safety'],
  ['crs-scba', 'SCBA Operations', 'SCBA', 3, 'Orientation & Safety'],
  ['crs-ladders', 'Ladders', 'LAD', 3, 'Fireground Basics'],
  ['crs-hose', 'Hose Evolutions', 'HOSE', 3, 'Fireground Basics'],
  ['crs-behavior', 'Fire Behavior', 'FB', 3, 'Fireground Basics'],
  ['crs-entry', 'Forcible Entry', 'FE', 3, 'Fireground Basics'],
  ['crs-ropes', 'Ropes & Knots', 'ROPE', 3, 'Fireground Basics'],
  ['crs-drill', 'Company Drill Night', 'DRL', 3, 'Fireground Basics'],
  ['crs-vent', 'Ventilation', 'VENT', 3, 'Fire Attack'],
  ['crs-search', 'Search & Rescue', 'SAR', 3, 'Fire Attack'],
  ['crs-water', 'Water Supply', 'WS', 3, 'Fire Attack'],
  ['crs-control', 'Fire Control', 'FC', 3, 'Fire Attack'],
  ['crs-live', 'Live Fire Training', 'LF', 4, 'Fire Attack'],
  ['crs-hazmat', 'Hazmat Awareness', 'HMA', 4, 'Certification'],
  ['crs-review', 'Skills Review', 'SKR', 4, 'Certification'],
];

export const SUBJECT_COURSES = SUBJECTS.map(([id, name, code, credit]) => course(id, name, code, credit));

/** Ladders is created from inside the syllabus builder in the first guide. */
export const LADDERS_ID = 'crs-ladders';

export const LOCATIONS = [
  { id: 'loc-classroom', organization_id: 'org-1', name: 'Station 1 Classroom', is_active: true },
  { id: 'loc-tower', organization_id: 'org-1', name: 'Burn Tower', is_active: true },
  { id: 'loc-bay', organization_id: 'org-1', name: 'Station 2 Apparatus Bay', is_active: true },
].map((l) => ({ ...l, description: null, address: null, created_at: stamp(-900), updated_at: stamp(-900) }));

export type CourseClassRow = ReturnType<typeof courseClass>;

export const courseClass = (index: number, dayOffset: number, extra: Record<string, unknown> = {}) => {
  const [classCourseId, name, code, credit, section] = SUBJECTS[index] ?? SUBJECTS[0]!;
  return {
    id: `cls-${index + 1}`,
    organization_id: 'org-1',
    course_id: RS_ID,
    class_course_id: classCourseId,
    sequence: index + 1,
    section_name: section,
    title: null as string | null,
    description: null,
    day_offset: dayOffset,
    start_time: '19:00',
    duration_minutes: 180,
    credit_hours: null as number | null,
    instructor_id: null,
    instructor: null as string | null,
    location_id: classCourseId === 'crs-live' ? 'loc-tower' : (null as string | null),
    location: null,
    category_id: null,
    requirement_id: null,
    phase_id: null,
    is_required: true,
    counts_toward_certification: classCourseId !== 'crs-drill',
    active: true,
    created_at: stamp(-30),
    updated_at: stamp(-30),
    created_by: 'user-1',
    class_course_name: name,
    class_course_code: code,
    class_course_active: true,
    ...extra,
  };
};

/** Mirrors backend offsets_from_meeting_pattern: walk forward from the start weekday. */
export function patternOffsets(count: number, meetingDays: number[], startWeekday = 0): number[] {
  const days = new Set(meetingDays);
  const out: number[] = [];
  for (let offset = 0, weekday = startWeekday % 7; out.length < count && offset < 400; offset += 1) {
    if (days.has(weekday)) out.push(offset);
    weekday = (weekday + 1) % 7;
  }
  return out;
}

/** The finished syllabus: fifteen classes on Tuesdays and Thursdays from a Monday start. */
export const SYLLABUS = patternOffsets(SUBJECTS.length, [1, 3]).map((offset, i) => courseClass(i, offset));

export const SUBJECT_COUNT = SUBJECTS.length;
