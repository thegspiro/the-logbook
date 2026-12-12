import { zoned } from '../../lib/recorder';
import { LOCATIONS, RECRUIT_SCHOOL, RS_ID, SYLLABUS } from '../14-cohorts-01-syllabus/course';

/**
 * The fall intake the Script 14 guides generate and then run: Recruit School
 * from Monday, October 4, 2027, on Tuesdays and Thursdays, in the Station 1
 * Classroom. The preview below mirrors the backend's rules closely enough to
 * show them honestly: a blackout date rolls to the next weekday, a room is the
 * class's own, the syllabus's or the cohort's, and one night clashes with a
 * booking already in the classroom.
 */

export const COHORT_ID = 'coh-fall27';
export const COHORT_NAME = 'Recruit School — Fall 2027';
export const START = '2027-10-04';
export const COHORT_ROOM = 'loc-classroom';
export const HOLIDAYS = ['2027-10-11', '2027-11-11'];
/** Fire Behavior, on Thursday, October 14, meets the officers' meeting already in the classroom. */
export const CLASH_CLASS = 'cls-5';
export const CLASH_TITLE = 'Company Officers Meeting';

export const MEMBERS = [
  ['u-ava', 'Ava', 'Lindqvist'],
  ['u-ben', 'Ben', 'Castillo'],
  ['u-cora', 'Cora', 'Nakamura'],
  ['u-dev', 'Dev', 'Patel'],
  ['u-eli', 'Eli', 'Brennan'],
  ['u-fay', 'Fay', 'Okonkwo'],
  ['u-gus', 'Gus', 'Moreau'],
  ['u-hana', 'Hana', 'Ito'],
].map(([id, first, last]) => ({
  id: id ?? '',
  first_name: first ?? '',
  last_name: last ?? '',
  preferred_name: null,
  email: `${(first ?? '').toLowerCase()}.${(last ?? '').toLowerCase()}@example.org`,
  status: 'active',
  username: (first ?? '').toLowerCase(),
  rank: 'probationary',
  station: 'Station 1',
}));
export const RECRUIT_IDS = ['u-ava', 'u-ben', 'u-cora', 'u-dev'];

export interface Override {
  course_class_id: string;
  scheduled_start?: string;
  scheduled_end?: string;
  location_id?: string | null;
  skip?: boolean;
}

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay();

export const at = (key: string, hour: number, minute = 0) =>
  zoned(new Date(`${key}T00:00:00Z`), hour, minute).toISOString();

const roomName = (id: string | null | undefined) => LOCATIONS.find((l) => l.id === id)?.name ?? null;

/** One preview request's answer, built the way the backend builds it. */
export function preview(body: {
  start_date: string;
  blackout_dates?: string[];
  location_id?: string | null;
  classes?: Override[];
}) {
  const blackout = new Set(body.blackout_dates ?? []);
  const overrides = new Map((body.classes ?? []).map((o) => [o.course_class_id, o]));
  const classes = SYLLABUS.filter((c) => !overrides.get(c.id)?.skip).map((c) => {
    const o = overrides.get(c.id);
    const warnings: string[] = [];
    let day = addDays(body.start_date, c.day_offset);
    if (blackout.has(day)) {
      let moved = addDays(day, 1);
      while (blackout.has(moved) || weekday(moved) === 0 || weekday(moved) === 6) moved = addDays(moved, 1);
      warnings.push(`Moved from ${day} to ${moved} — ${day} is a blackout date.`);
      day = moved;
    }
    const start = o?.scheduled_start ?? at(day, 19);
    const end = o?.scheduled_end ?? new Date(new Date(start).getTime() + c.duration_minutes * 60_000).toISOString();
    const [locationId, source] =
      o?.location_id != null
        ? [o.location_id, 'class']
        : c.location_id
          ? [c.location_id, 'syllabus']
          : [body.location_id ?? null, body.location_id ? 'cohort' : null];
    if (c.id === CLASH_CLASS && locationId === COHORT_ROOM) warnings.push(`Location already booked: "${CLASH_TITLE}"`);
    return {
      course_class_id: c.id,
      sequence: c.sequence,
      title: c.class_course_name,
      class_course_name: c.class_course_name,
      section_name: c.section_name,
      scheduled_start: start,
      scheduled_end: end,
      credit_hours: null,
      instructor: null,
      location_id: locationId,
      location_name: roomName(locationId),
      location_source: source,
      warnings,
    };
  });
  return {
    course_id: RS_ID,
    course_name: RECRUIT_SCHOOL.name,
    start_date: body.start_date,
    timezone: 'America/Chicago',
    classes,
    suggested_blackout_dates: HOLIDAYS.filter((h) => h >= body.start_date && h <= addDays(body.start_date, 60)),
    warnings: [],
  };
}

/** The generated cohort's classes, as the detail page lists them. */
export function cohortClasses(
  rows: ReturnType<typeof preview>['classes'],
  extra: (i: number) => Record<string, unknown> = () => ({})
) {
  return rows.map((r, i) => ({
    id: `cc-${i + 1}`,
    organization_id: 'org-1',
    cohort_id: COHORT_ID,
    course_class_id: r.course_class_id,
    sequence: i + 1,
    title: r.title,
    description: null,
    scheduled_start: r.scheduled_start,
    scheduled_end: r.scheduled_end,
    event_id: `ev-cc-${i + 1}`,
    training_session_id: `ts-cc-${i + 1}`,
    status: 'scheduled',
    class_course_id: null,
    credit_hours: 3,
    instructor_id: null,
    instructor: null,
    location_id: r.location_id,
    location: r.location_name,
    category_id: null,
    requirement_id: null,
    phase_id: null,
    counts_toward_certification: true,
    cancellation_reason: null,
    created_at: '2027-09-13T14:00:00Z',
    updated_at: null,
    class_course_name: r.class_course_name,
    rsvp_count: 4,
    checked_in_count: 0,
    ...extra(i),
  }));
}

export function cohortMember(userId: string, extra: Record<string, unknown> = {}) {
  const m = MEMBERS.find((x) => x.id === userId) ?? MEMBERS[0]!;
  return {
    id: `cm-${userId}`,
    organization_id: 'org-1',
    cohort_id: COHORT_ID,
    user_id: userId,
    enrollment_id: `enr-${userId}`,
    status: 'active',
    notes: null,
    withdrawn_at: null,
    added_at: '2027-09-13T14:00:00Z',
    full_name: `${m.first_name} ${m.last_name}`,
    display_name: `${m.first_name} ${m.last_name}`,
    email: m.email,
    progress_percentage: 0,
    missed_classes_pending: 0,
    ...extra,
  };
}

export function cohortRecord(classes: unknown[], members: unknown[], extra: Record<string, unknown> = {}) {
  return {
    id: COHORT_ID,
    organization_id: 'org-1',
    course_id: RS_ID,
    name: COHORT_NAME,
    code: null,
    description: null,
    start_date: START,
    status: 'scheduled',
    program_id: 'prog-rs-fall27',
    meeting_days: [1, 3],
    default_start_time: null,
    default_duration_minutes: null,
    date_roll_policy: 'next_business_day',
    blackout_dates: ['2027-11-11'],
    location_id: COHORT_ROOM,
    location: 'Station 1 Classroom',
    requires_rsvp: true,
    auto_create_records: true,
    generated_at: '2027-09-13T14:00:00Z',
    generated_by: 'user-1',
    notes: null,
    created_at: '2027-09-13T14:00:00Z',
    updated_at: null,
    created_by: 'user-1',
    course_name: RECRUIT_SCHOOL.name,
    program_name: 'Recruit School',
    class_count: classes.length,
    member_count: members.length,
    end_date: '2027-11-23',
    classes,
    members,
    ...extra,
  };
}
