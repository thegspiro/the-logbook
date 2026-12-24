import { expect, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { ZONE, dayKey, decoyOrigin, prepare, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * The demo department behind the event manager guides (Script 19).
 *
 * One small, stateful stand-in for the events API, shared by the fourteen
 * captures: a roster, a set of events, and the writes the videos make on
 * camera, answered the way `event_service.py` answers them (an officer's
 * check-in after the start is stored at the start, finalizing locks the
 * event, a duplicate is a draft on the same date with no RSVPs, and so on).
 * Every write is kept in `dept.writes`, so a capture asserts what the screen
 * actually sent.
 *
 * Signed in as Taylor Reed, the department's Event Manager: the ordinary
 * member grants plus `events.manage`. No seeded position has that name; see
 * the production note in the script's Episode 1. Events, templates and
 * settings serialize snake_case; the admin hub and admin hours are camelCase.
 * Every name, place and address is invented, and every email is at
 * example.com.
 */

export const VIEW = { width: 1180, height: 820 };
export const ORG = 'org-1';
export const ME = TEST_USER.id;
/** The code in the event's check-in QR code. The real one changes every minute. */
export const CHECK_IN_CODE = 'demo-check-in-code';
export const iso = (d: Date) => d.toISOString();
/** An instant `offset` days from the filming day, at a wall-clock time in the department's zone. */
export const on = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute);
const STAMP = iso(on(-60, 9));

/** The first day at or after `from` days out that falls on `weekday` (0 is Sunday). */
export function nextWeekday(weekday: number, from: number): number {
  let offset = from;
  while (zoneDay(offset).getUTCDay() !== weekday) offset += 1;
  return offset;
}
/** The nth `weekday` of a month (0 is Sunday), at or after `from` days out, in `month` (0 is January) when given. */
export function nthWeekday(n: number, weekday: number, from: number, month?: number): number {
  let offset = from;
  for (;;) {
    const d = zoneDay(offset);
    const nth = Math.ceil(d.getUTCDate() / 7) === n && d.getUTCDay() === weekday;
    if (nth && (month === undefined || d.getUTCMonth() === month)) return offset;
    offset += 1;
  }
}
export const day = (offset: number) => dayKey(zoneDay(offset));
/** "January", for a title that names the month it falls in. */
export const monthOf = (offset: number) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(zoneDay(offset));

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

// ── People ──────────────────────────────────────────────────────────────────

export interface Person {
  id: string;
  first: string;
  last: string;
  rank: string;
  type: string;
}
const person = (id: string, first: string, last: string, rank = 'firefighter', type = 'active'): Person => ({
  id,
  first,
  last,
  rank,
  type,
});
export const nameOf = (p: Person) => `${p.first} ${p.last}`;
export const emailOf = (p: Person) => `${p.first}.${p.last}@example.com`.toLowerCase();

export const TAYLOR = person(ME, 'Taylor', 'Reed');
export const CASEY = person('u-morgan', 'Casey', 'Morgan', 'captain');
export const DANA = person('u-whitfield', 'Dana', 'Whitfield', 'lieutenant');
export const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
export const RILEY = person('u-park', 'Riley', 'Park');
export const QUINN = person('u-hale', 'Quinn', 'Hale');
export const DREW = person('u-patel', 'Drew', 'Patel');
export const JAMIE = person('u-ortiz', 'Jamie', 'Ortiz');
export const SKY = person('u-larsen', 'Sky', 'Larsen', 'firefighter', 'probationary');
export const PAT = person('u-moreno', 'Pat', 'Moreno', 'lieutenant');
export const SAM = person('u-okafor', 'Sam', 'Okafor', 'engineer');
export const TERRY = person('u-vance', 'Terry', 'Vance');
export const MORGAN = person('u-ellis', 'Morgan', 'Ellis', 'firefighter', 'probationary');
export const AVERY = person('u-brooks', 'Avery', 'Brooks', 'fire_chief');
export const EVERYONE = [TAYLOR, CASEY, DANA, JORDAN, RILEY, QUINN, DREW, JAMIE, SKY, PAT, SAM, TERRY, MORGAN, AVERY];

/** The seeded Member position's grants (DEFAULT_POSITIONS["member"] in backend/app/core/permissions.py). */
export const MEMBER_GRANTS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
  'finance.request',
];
export const MANAGER_GRANTS = [...MEMBER_GRANTS, 'events.manage'];

// ── Places ──────────────────────────────────────────────────────────────────

const place = (id: string, name: string, address: string) => ({
  id,
  organization_id: ORG,
  name,
  address,
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
export const HALL = place('loc-hall', 'Station 1 Meeting Hall', '100 Example Street');
export const ROOM = place('loc-room', 'Training Room A', '100 Example Street');
export const BAY = place('loc-bay', 'Apparatus Bay', '100 Example Street');

// ── Events ──────────────────────────────────────────────────────────────────

export interface Row {
  p: Person;
  status: string | null;
  guests?: number;
  inAt?: Date | undefined;
  outAt?: Date | undefined;
  /** Edit Times' correction, which the roster and the credit read first. */
  overrideIn?: Date | undefined;
  overrideOut?: Date | undefined;
  dietary?: string;
  access?: string;
}

export interface Scene {
  id: string;
  title: string;
  type: string;
  start: Date;
  end: Date;
  where: { id: string; name: string };
  rows: Row[];
  organizer: Person;
  alternate: Person | null;
  finalizedBy: string | null;
  history: unknown[];
  petitions: Petition[];
  /** Any EventResponse field this event sets itself. */
  extra: Record<string, unknown>;
}

export interface Petition {
  id: string;
  p: Person;
  status: string;
  reason: string;
  asked: Date;
  from: Date | null;
  until: Date | null;
  note: string | null;
}

export const going = (...people: Person[]): Row[] => people.map((p) => ({ p, status: 'going' }));

export function scene(
  id: string,
  title: string,
  type: string,
  start: Date,
  hours: number,
  over: Partial<Omit<Scene, 'id' | 'title' | 'type' | 'start' | 'end'>> = {}
): Scene {
  return {
    id,
    title,
    type,
    start,
    end: new Date(start.getTime() + hours * 3_600_000),
    where: HALL,
    rows: [],
    organizer: TAYLOR,
    alternate: null,
    finalizedBy: null,
    history: [],
    petitions: [],
    extra: {},
    ...over,
  };
}

const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60_000);

/** EventService.EARLY_CHECK_IN_WARNING_MINUTES. */
const EARLY_MINUTES = 10;

type Viewer = 'manager' | 'organizer' | 'member' | 'chief';

const TYPES = [
  'business_meeting',
  'public_education',
  'training',
  'social',
  'fundraiser',
  'ceremony',
  'recruitment',
  'other',
];

export interface Write {
  call: string;
  body: unknown;
}

type Sent = Record<string, unknown>;
type Handler = (route: Route, body: unknown) => Promise<void> | void;

export class Department {
  readonly writes: Write[] = [];
  events: Scene[];
  templates: Record<string, unknown>[] = [];
  /** Admin hub's Needs attention rows. */
  attention: unknown[] = [];
  customCategories: { value: string; label: string; color: string }[] = [];
  mappings: Record<string, unknown>[] = [];
  hourCategories: Record<string, unknown>[] = [];
  /** Answer a new hour mapping as the server does for somebody without `admin_hours.manage`. */
  refuseMappings = false;
  viewer: Viewer = 'manager';
  me: Person = TAYLOR;
  /** What `me` may do, when the viewer's usual grants are not enough (a training officer, say). */
  grants: string[] | null = null;
  now: Date;
  /** Answers a write (or a read) before the stand-in does: "POST evt-1/notify". */
  readonly handlers = new Map<string, Handler>();

  constructor(now: Date, events: Scene[]) {
    this.now = now;
    this.events = events;
  }

  scene(id: string): Scene {
    const found = this.events.find((e) => e.id === id);
    if (!found) throw new Error(`no event ${id}`);
    return found;
  }

  /** The bodies of every write to `call`, in order. */
  sent(call: string): unknown[] {
    return this.writes.filter((w) => w.call === call).map((w) => w.body);
  }

  // ── Serializers ──

  private rsvp(e: Scene, r: Row) {
    const effIn = r.overrideIn ?? r.inAt;
    const effOut = r.overrideOut ?? r.outAt;
    // A tap before the start is credited from the start; a correction is not.
    const from = r.overrideIn ?? (r.inAt && r.inAt < e.start ? e.start : r.inAt);
    const early = r.inAt && r.inAt < e.start ? minutesBetween(r.inAt, e.start) : null;
    return {
      id: `rsvp-${e.id}-${r.p.id}`,
      event_id: e.id,
      user_id: r.p.id,
      user_name: nameOf(r.p),
      user_email: this.viewer === 'organizer' ? null : emailOf(r.p),
      status: r.status ?? 'going',
      guest_count: r.guests ?? 0,
      notes: null,
      dietary_restrictions: r.dietary ?? null,
      accessibility_needs: r.access ?? null,
      responded_at: iso(on(-6, 12)),
      updated_at: iso(r.inAt ?? on(-6, 12)),
      checked_in: Boolean(effIn),
      checked_in_at: r.inAt ? iso(r.inAt) : null,
      checked_out_at: r.outAt ? iso(r.outAt) : null,
      attendance_duration_minutes: null,
      early_check_in_minutes: early,
      credited_check_in_at: from ? iso(from) : null,
      credited_check_out_at: effOut ? iso(effOut) : null,
      credited_duration_minutes: from && effOut ? minutesBetween(from, effOut) : null,
      override_check_in_at: r.overrideIn ? iso(r.overrideIn) : null,
      override_check_out_at: r.overrideOut ? iso(r.overrideOut) : null,
      override_duration_minutes: null,
      excuse_request_status: null,
      source: 'logbook',
      source_label: 'The Logbook',
    };
  }

  private counts(e: Scene) {
    const n = (s: string) => e.rows.filter((r) => r.status === s).length;
    const seats = e.rows.filter((r) => r.status === 'going').reduce((sum, r) => sum + 1 + (r.guests ?? 0), 0);
    return {
      rsvp_count: e.rows.length,
      going_count: n('going'),
      not_going_count: n('not_going'),
      maybe_count: n('maybe'),
      waitlist_count: n('waitlisted'),
      occupied_seats: seats,
    };
  }

  private seatsLeft(e: Scene): number {
    const cap = e.extra.max_attendees as number | null | undefined;
    return cap ? cap - this.counts(e).occupied_seats : Number.POSITIVE_INFINITY;
  }

  /** An RSVP Activity entry; no `by` is the system's own change. */
  private log(e: Scene, p: Person, from: string | null, to: string, by: string | null) {
    e.history.unshift({
      id: `hist-${e.id}-${e.history.length + 1}`,
      rsvp_id: `rsvp-${e.id}-${p.id}`,
      event_id: e.id,
      user_id: p.id,
      user_name: nameOf(p),
      old_status: from,
      new_status: to,
      changed_at: iso(this.now),
      changed_by: by ? p.id : null,
      changer_name: by,
      is_automatic: !by,
    });
  }

  /** Somebody who was going backs out; the waitlist moves up. */
  backsOut(e: Scene, p: Person) {
    const r = e.rows.find((x) => x.p === p);
    if (!r) throw new Error(`${nameOf(p)} has no RSVP`);
    this.log(e, p, r.status, 'not_going', nameOf(p));
    r.status = 'not_going';
    r.guests = 0;
    this.promote(e);
  }

  /** Move the waitlist up into any open seats, in line order. */
  private promote(e: Scene) {
    for (const r of e.rows.filter((x) => x.status === 'waitlisted')) {
      if (this.seatsLeft(e) < 1 + (r.guests ?? 0)) return;
      r.status = 'going';
      this.log(e, r.p, 'waitlisted', 'going', null);
    }
  }

  /** The check-in window, as get_check_in_window computes it. */
  private window(e: Scene): [Date, Date] {
    const type = (e.extra.check_in_window_type as string | undefined) ?? 'flexible';
    const before = (e.extra.check_in_minutes_before as number | undefined) ?? 60;
    const after = (e.extra.check_in_minutes_after as number | undefined) ?? 15;
    if (type === 'strict') return [e.start, e.end];
    const opens = new Date(e.start.getTime() - before * 60_000);
    return [opens, type === 'window' ? new Date(e.end.getTime() + after * 60_000) : e.end];
  }

  private mine(e: Scene): Row | undefined {
    return e.rows.find((r) => r.p.id === this.me.id);
  }

  listItem(e: Scene) {
    const [opens, closes] = this.window(e);
    return {
      id: e.id,
      title: e.title,
      event_type: e.type,
      start_datetime: iso(e.start),
      end_datetime: iso(e.end),
      location_id: e.where.id,
      location_name: e.where.name,
      requires_rsvp: false,
      is_mandatory: false,
      is_cancelled: false,
      is_draft: false,
      is_recurring: false,
      allowed_rsvp_statuses: ['going', 'not_going'],
      ...this.counts(e),
      user_rsvp_status: this.mine(e)?.status ?? null,
      user_attended: Boolean(this.mine(e)?.inAt),
      user_waitlist_position:
        this.mine(e)?.status === 'waitlisted'
          ? e.rows.filter((r) => r.status === 'waitlisted').findIndex((r) => r.p.id === this.me.id) + 1
          : null,
      check_in_opens_at: iso(opens),
      check_in_closes_at: iso(closes),
      attendance_finalized_at: e.finalizedBy ? iso(this.now) : null,
      ...e.extra,
    };
  }

  detail(e: Scene) {
    const manager = this.viewer === 'manager' || this.viewer === 'chief';
    const runs = manager || this.viewer === 'organizer';
    return {
      organization_id: ORG,
      description: null,
      location: null,
      location_details: null,
      actual_start_time: null,
      actual_end_time: null,
      rsvp_deadline: null,
      max_attendees: null,
      counts_toward_attendance: false,
      allow_guests: false,
      ask_dietary_restrictions: false,
      attendee_visibility: null,
      send_reminders: true,
      reminder_target: 'going',
      reminder_schedule: [24],
      check_in_window_type: 'flexible',
      check_in_minutes_before: 60,
      check_in_minutes_after: 15,
      require_checkout: false,
      allow_guest_check_in: false,
      guest_check_in_creates_prospect: false,
      custom_fields: {},
      attachments: [],
      postponed_from_start: null,
      postponement_reason: null,
      organizer_id: e.organizer.id,
      alternate_organizer_id: e.alternate?.id ?? null,
      organizer_name: runs ? nameOf(e.organizer) : null,
      alternate_organizer_name: runs && e.alternate ? nameOf(e.alternate) : null,
      created_by_name: manager ? nameOf(TAYLOR) : null,
      can_manage_organizers: runs,
      can_review_attendance_requests: runs,
      attendance_access: manager ? 'events_manager' : runs ? 'organizer' : null,
      can_correct_attendance_times: runs,
      can_edit_event: manager,
      can_reopen_attendance: this.viewer === 'chief',
      can_view_attendees: runs || e.extra.attendee_visibility === 'members',
      can_staff_event: false,
      can_record_crr: false,
      can_record_guest_headcount: false,
      user_checked_out: false,
      attendance_finalized_by_name: e.finalizedBy,
      created_at: STAMP,
      updated_at: STAMP,
      ...this.listItem(e),
    };
  }

  private stats(e: Scene) {
    const c = this.counts(e);
    return {
      event_id: e.id,
      total_rsvps: c.rsvp_count,
      going_count: c.going_count,
      not_going_count: c.not_going_count,
      maybe_count: c.maybe_count,
      waitlisted_count: c.waitlist_count,
      checked_in_count: e.rows.filter((r) => r.inAt ?? r.overrideIn).length,
      total_guests: e.rows.reduce((sum, r) => sum + (r.guests ?? 0), 0),
    };
  }

  /** CheckInMonitoringStats, computed the way get_check_in_monitoring_stats does. */
  private monitoring(e: Scene) {
    const [opens, closes] = this.window(e);
    const checked = e.rows
      .filter((r): r is Row & { inAt: Date } => Boolean(r.inAt))
      .sort((a, b) => b.inAt.getTime() - a.inAt.getTime());
    const entries = checked.map((r) => ({
      user_id: r.p.id,
      user_name: nameOf(r.p),
      user_email: emailOf(r.p),
      checked_in_at: iso(r.inAt),
      rsvp_status: r.status,
      guest_count: r.guests ?? 0,
      early_check_in_minutes: r.inAt < e.start ? minutesBetween(r.inAt, e.start) : null,
      check_in_overridden: Boolean(r.overrideIn),
    }));
    const early = entries
      .filter((x) => (x.early_check_in_minutes ?? 0) >= EARLY_MINUTES)
      .sort((a, b) => (b.early_check_in_minutes ?? 0) - (a.early_check_in_minutes ?? 0));
    const before = checked.map((r) => (e.start.getTime() - r.inAt.getTime()) / 60_000);
    return {
      event_id: e.id,
      event_name: e.title,
      event_type: e.type,
      created_by_name: nameOf(TAYLOR),
      start_datetime: iso(e.start),
      end_datetime: iso(e.end),
      is_check_in_active: this.now >= opens && this.now <= closes,
      check_in_window_start: iso(opens),
      check_in_window_end: iso(closes),
      total_eligible_members: EVERYONE.length,
      total_rsvps: e.rows.length,
      total_checked_in: checked.length,
      check_in_rate: Math.round((checked.length / EVERYONE.length) * 10_000) / 100,
      recent_check_ins: entries.slice(0, 10),
      early_check_ins: early,
      early_check_in_count: early.length,
      early_check_in_threshold_minutes: EARLY_MINUTES,
      avg_check_in_time_minutes: before.length
        ? Math.round((before.reduce((a, b) => a + b, 0) / before.length) * 100) / 100
        : null,
      last_check_in_at: checked[0] ? iso(checked[0].inAt) : null,
    };
  }

  petition(e: Scene, q: Petition) {
    return {
      id: q.id,
      event_id: e.id,
      user_id: q.p.id,
      user_name: nameOf(q.p),
      status: q.status,
      reason: q.reason,
      requested_check_in_at: q.from ? iso(q.from) : null,
      requested_check_out_at: q.until ? iso(q.until) : null,
      reviewed_by: q.status === 'pending' ? null : this.me.id,
      reviewed_by_name: q.status === 'pending' ? null : nameOf(this.me),
      reviewed_at: q.status === 'pending' ? null : iso(this.now),
      review_note: q.note,
      created_at: iso(q.asked),
      withdrawal_count: 0,
    };
  }

  settings() {
    return {
      enabled_event_types: TYPES,
      visible_event_types: TYPES,
      event_type_labels: {},
      custom_event_categories: this.customCategories,
      visible_custom_categories: this.customCategories.map((c) => c.value),
      outreach_event_types: [],
      outreach_roles: [],
      request_pipeline: {
        min_lead_time_days: 21,
        default_assignee_id: null,
        public_progress_visible: false,
        accept_public_requests: false,
        public_daily_limit: 50,
        tasks: [],
        email_triggers: {},
      },
      defaults: {
        event_type: 'business_meeting',
        check_in_window_type: 'flexible',
        check_in_minutes_before: 60,
        check_in_minutes_after: 15,
        require_checkout: false,
        requires_rsvp: false,
        allowed_rsvp_statuses: ['going', 'not_going'],
        allow_guests: false,
        attendee_visibility: 'managers',
        is_mandatory: false,
        send_reminders: true,
        reminder_target: 'going',
        reminder_schedule: [24],
        default_reminder_time: '09:00',
        default_duration_minutes: 120,
      },
      qr_code: {
        show_event_description: true,
        show_location_details: true,
        custom_instructions: '',
      },
      cancellation: { require_reason: false, notify_attendees: true },
      attendance_request_fallback_positions: {},
      mandatory_rsvp_window_days: 60,
    };
  }

  /** Store what the create form sent: the columns a Scene keeps, and the rest as sent. */
  private create(sent: Sent): Scene {
    const {
      title,
      event_type,
      start_datetime,
      end_datetime,
      location_id,
      organizer_id,
      alternate_organizer_id,
      ...rest
    } = sent;
    const who = (id: unknown) => EVERYONE.find((p) => p.id === id);
    const made = scene(
      `evt-new-${this.events.length + 1}`,
      String(title),
      String(event_type),
      new Date(String(start_datetime)),
      0,
      {
        where: [HALL, ROOM, BAY].find((l) => l.id === location_id) ?? HALL,
        organizer: who(organizer_id) ?? this.me,
        alternate: who(alternate_organizer_id) ?? null,
        extra: rest,
      }
    );
    made.end = new Date(String(end_datetime));
    this.events.push(made);
    return made;
  }

  // ── Routes ──

  private user(p: Person) {
    return {
      id: p.id,
      organization_id: ORG,
      username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
      first_name: p.first,
      last_name: p.last,
      email: emailOf(p),
      rank: p.rank,
      membership_type: p.type,
      status: 'active',
    };
  }

  /** GET /auth/me for whoever is signed in. */
  private whoami() {
    const permissions =
      this.grants ??
      (this.viewer === 'manager'
        ? MANAGER_GRANTS
        : this.viewer === 'chief'
          ? [...MANAGER_GRANTS, 'events.reopen_attendance']
          : MEMBER_GRANTS);
    return { ...TEST_USER, ...this.user(this.me), permissions };
  }

  private async event(route: Route, e: Scene, sub: string, method: string, body: unknown) {
    const sent = (body ?? {}) as Record<string, unknown>;
    const when = (key: string) => new Date(String(sent[key]));
    const row = (userId: string) => e.rows.find((r) => r.p.id === userId);

    if (method === 'GET') {
      if (sub === '') return json(route, this.detail(e));
      if (sub === 'stats') return json(route, this.stats(e));
      if (sub === 'rsvps') {
        return json(
          route,
          e.rows.map((r) => this.rsvp(e, r))
        );
      }
      if (sub === 'rsvp-history') return json(route, e.history);
      if (sub === 'check-in-monitoring') return json(route, this.monitoring(e));
      if (sub === 'eligible-members') {
        return json(
          route,
          EVERYONE.map((p) => ({
            id: p.id,
            first_name: p.first,
            last_name: p.last,
            email: emailOf(p),
          }))
        );
      }
      if (sub === 'attendance-petitions') {
        return json(
          route,
          e.petitions.map((q) => this.petition(e, q))
        );
      }
      if (sub === 'attendance-petitions/mine') {
        const own = e.petitions.find((q) => q.p.id === this.me.id);
        const mine = this.mine(e);
        return json(route, {
          petition: own ? this.petition(e, own) : null,
          can_request: !own && !(mine?.inAt ?? mine?.overrideIn) && this.now > this.window(e)[1],
          unavailable_reason: null,
          can_withdraw: own?.status === 'pending',
        });
      }
      if (sub === 'qr-check-in-data') {
        const [opens, closes] = this.window(e);
        const open = this.now >= opens && this.now <= closes;
        return json(route, {
          event_id: e.id,
          event_name: e.title,
          event_type: e.type,
          start_datetime: iso(e.start),
          end_datetime: iso(e.end),
          check_in_start: iso(opens),
          check_in_end: iso(closes),
          is_valid: open,
          can_check_in: open,
          location: e.where.name,
          timezone: ZONE,
          user_checked_in_at: this.mine(e)?.inAt?.toISOString() ?? null,
          allow_guest_check_in: false,
          // The code is only for the people running the event; a member who
          // opens the page from a scan of it is answered with a pass.
          check_in_code: open && this.viewer !== 'member' ? CHECK_IN_CODE : null,
          check_in_pass:
            open && new URL(route.request().url()).searchParams.get('code') === CHECK_IN_CODE ? 'pass' : null,
        });
      }
      if (sub === 'attendees') {
        return json(
          route,
          e.rows
            .filter((r) => r.status === 'going')
            .map((r) => ({
              user_id: r.p.id,
              user_name: nameOf(r.p),
              status: r.status,
            }))
        );
      }
      if (['attachments', 'external-attendees'].includes(sub)) return json(route, []);
      return route.fallback();
    }

    if (sub === '' && method === 'PATCH') {
      if (typeof sent.title === 'string') e.title = sent.title;
      if (sent.start_datetime) e.start = when('start_datetime');
      if (sent.end_datetime) e.end = when('end_datetime');
      const moved = [HALL, ROOM, BAY].find((l) => l.id === sent.location_id);
      if (moved) e.where = moved;
      const { title: _t, start_datetime: _s, end_datetime: _e, location_id: _l, ...columns } = sent;
      Object.assign(e.extra, columns);
      this.promote(e);
      return json(route, this.detail(e));
    }
    if (sub === '' && method === 'DELETE') {
      this.events = this.events.filter((x) => x !== e);
      return route.fulfill({ status: 204 });
    }
    if (sub === 'rsvp') {
      let r = this.mine(e);
      const before = r?.status ?? null;
      if (!r) {
        r = { p: this.me, status: null };
        e.rows.push(r);
      }
      r.guests = Number(sent.guest_count ?? 0);
      const full = this.seatsLeft(e) < 1 + r.guests && before !== 'going';
      r.status = sent.status === 'going' && full ? 'waitlisted' : String(sent.status);
      if (typeof sent.dietary_restrictions === 'string') r.dietary = sent.dietary_restrictions;
      if (typeof sent.accessibility_needs === 'string') r.access = sent.accessibility_needs;
      this.log(e, r.p, before, r.status, nameOf(this.me));
      this.promote(e);
      return json(route, this.rsvp(e, r));
    }
    if (sub === 'notify') {
      const target = String(sent.target);
      const count =
        target === 'all'
          ? EVERYONE.length
          : target === 'going'
            ? this.counts(e).going_count
            : EVERYONE.filter((p) => !row(p.id)).length;
      return json(route, {
        message: `Announcement notification sent to ${count} recipient(s)`,
        recipients_count: count,
      });
    }
    if (sub === 'send-reminders') {
      const count = EVERYONE.filter((p) => sent.reminder_type === 'all' || !row(p.id)).length;
      return json(route, {
        message: `Reminders queued for ${count} member(s)`,
        sent_count: count,
      });
    }
    if (sub === 'update-future') {
      const root = e.extra.recurrence_parent_id ?? e.id;
      const shift = sent.start_datetime ? when('start_datetime').getTime() - e.start.getTime() : 0;
      const length = sent.end_datetime ? when('end_datetime').getTime() - when('start_datetime').getTime() : null;
      const later = this.events.filter((x) => (x.extra.recurrence_parent_id ?? x.id) === root && x.start >= e.start);
      for (const x of later) {
        const lasts = length ?? x.end.getTime() - x.start.getTime();
        x.start = new Date(x.start.getTime() + shift);
        x.end = new Date(x.start.getTime() + lasts);
      }
      return json(route, { updated_count: later.length });
    }
    if (sub === 'publish') {
      e.extra.is_draft = false;
      return json(route, this.detail(e));
    }
    if (sub === 'duplicate') {
      const { recurrence_parent_id: _parent, ...kept } = e.extra;
      const copy = scene(`${e.id}-copy`, `${e.title} (Copy)`, e.type, e.start, 0, {
        where: e.where,
        extra: { ...kept, is_draft: true, is_recurring: false },
      });
      copy.end = e.end;
      this.events.push(copy);
      return json(route, this.detail(copy), 201);
    }
    if (sub === 'check-in') {
      const p = EVERYONE.find((x) => x.id === sent.user_id);
      if (!p) return json(route, { detail: 'User not found in organization' }, 400);
      let r = row(p.id);
      if (!r) {
        r = { p, status: 'going' };
        e.rows.push(r);
      }
      // After the scheduled start an officer's check-in is stored at the start.
      r.inAt = this.now > e.start ? e.start : this.now;
      return json(route, this.rsvp(e, r));
    }
    if (sub === 'self-check-in') {
      let r = this.mine(e);
      if (!r) {
        r = { p: this.me, status: 'going' };
        e.rows.push(r);
      }
      r.status = 'going';
      r.inAt = this.now;
      return json(route, { ...this.rsvp(e, r), notice: null });
    }
    if (sub === 'add-attendee') {
      const p = EVERYONE.find((x) => x.id === sent.user_id);
      if (!p) return json(route, { detail: 'User not found in organization' }, 400);
      let r = row(p.id);
      if (!r) {
        r = { p, status: 'going' };
        e.rows.push(r);
      }
      return json(route, this.rsvp(e, r), 201);
    }
    const override = /^rsvps\/([^/]+)\/override$/.exec(sub);
    if (override) {
      const r = row(override[1] ?? '');
      if (!r) return json(route, { detail: 'RSVP not found' }, 404);
      if (sent.override_check_in_at) r.overrideIn = when('override_check_in_at');
      if (sent.override_check_out_at) r.overrideOut = when('override_check_out_at');
      return json(route, this.rsvp(e, r));
    }
    if (sub === 'finalize-attendance') {
      const present = e.rows.filter((r) => r.inAt ?? r.overrideIn);
      for (const r of present) if (!r.outAt && !r.overrideOut) r.outAt = e.end;
      e.finalizedBy = nameOf(this.me);
      return json(route, {
        updated_count: present.length,
        training_credit: false,
      });
    }
    if (sub === 'record-times') {
      if (sent.actual_end_time) {
        e.extra.actual_end_time = sent.actual_end_time;
        for (const r of e.rows) if ((r.inAt ?? r.overrideIn) && !r.overrideOut) r.outAt = when('actual_end_time');
        e.finalizedBy = nameOf(this.me);
      }
      if (sent.actual_start_time) e.extra.actual_start_time = sent.actual_start_time;
      return json(route, this.detail(e));
    }
    if (sub === 'end-event') {
      const present = e.rows.filter((r) => r.inAt && !r.outAt);
      for (const r of present) r.outAt = this.now;
      e.extra.actual_end_time = iso(this.now);
      e.finalizedBy = nameOf(this.me);
      return json(route, {
        checked_out_count: present.length,
        actual_end_time: iso(this.now),
        training_credit: false,
      });
    }
    if (sub === 'reopen-attendance') {
      e.finalizedBy = null;
      return json(route, this.detail(e));
    }
    if (sub === 'postpone') {
      e.extra.postponed_from_start = e.extra.postponed_from_start ?? iso(e.start);
      e.extra.postponement_reason = sent.reason ?? null;
      e.start = when('new_start_datetime');
      e.end = when('new_end_datetime');
      return json(route, this.detail(e));
    }
    if (sub === 'cancel') {
      e.extra.is_cancelled = true;
      e.extra.cancellation_reason = sent.cancellation_reason;
      return json(route, this.detail(e));
    }
    if (sub === 'transfer') {
      e.organizer = EVERYONE.find((p) => p.id === sent.organizer_id) ?? e.organizer;
      e.alternate = EVERYONE.find((p) => p.id === sent.alternate_organizer_id) ?? null;
      return json(route, {
        updated_count: 1,
        organizer_id: e.organizer.id,
        alternate_organizer_id: e.alternate?.id ?? null,
      });
    }
    if (sub === 'attendance-petitions') {
      const q: Petition = {
        id: `pet-${e.id}-${this.me.id}`,
        p: this.me,
        status: 'pending',
        reason: String(sent.reason),
        asked: this.now,
        from: sent.requested_check_in_at ? when('requested_check_in_at') : null,
        until: sent.requested_check_out_at ? when('requested_check_out_at') : null,
        note: null,
      };
      e.petitions.push(q);
      return json(route, this.petition(e, q), 201);
    }
    const decided = /^attendance-petitions\/([^/]+)\/(approve|reject)$/.exec(sub);
    const q = e.petitions.find((x) => x.id === decided?.[1]);
    if (decided && q) {
      q.status = decided[2] === 'approve' ? 'approved' : 'rejected';
      q.note = (sent.review_note as string | undefined) ?? null;
      if (q.status === 'approved') {
        let r = row(q.p.id);
        if (!r) {
          r = { p: q.p, status: 'going' };
          e.rows.push(r);
        }
        r.overrideIn = sent.check_in_at ? when('check_in_at') : e.start;
        r.overrideOut = sent.check_out_at ? when('check_out_at') : e.end;
      }
      return json(route, this.petition(e, q));
    }
    return route.fallback();
  }

  /** Install the stand-in. Call after signIn, so these answer before its fixtures. */
  async mock(page: Page) {
    await page.route('**/api/v1/auth/me', (route) => json(route, this.whoami()));
    await page.route('**/api/v1/organization/modules', (route) =>
      json(route, {
        configured: true,
        enabled_modules: [
          'members',
          'events',
          'documents',
          'training',
          'scheduling',
          'inventory',
          'minutes',
          'notifications',
        ],
        module_settings: {
          training: true,
          scheduling: true,
          inventory: true,
          minutes: true,
          notifications: true,
        },
      })
    );
    // ── The page frame's own reads, so the menu is the same on every run ──
    await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
    await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
    await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
    await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
    await page.route('**/api/v1/meetings/waiver-requests/**', (route) =>
      route.request().url().endsWith('/attention')
        ? json(route, { decides: false, pending: 0 })
        : json(route, { detail: 'Not found' }, 404)
    );
    await page.route('**/api/v1/training/waivers/requests/**', (route) =>
      route.request().url().endsWith('/attention')
        ? json(route, { decides: false, pending: 0 })
        : json(route, { detail: 'Not found' }, 404)
    );
    await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
    await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
    await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
    await page.route('**/api/v1/messages/inbox**', (route) =>
      json(route, route.request().url().includes('/unread-count') ? { unread_count: 0 } : [])
    );
    await page.route('**/api/v1/notifications/my?**', (route) =>
      json(route, { logs: [], total: 0, skip: 0, limit: 10 })
    );
    await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
    await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
    await page.route(
      (url) => url.pathname === '/api/v1/users',
      (route) =>
        json(
          route,
          EVERYONE.map((p) => ({ ...this.user(p), full_name: nameOf(p) }))
        )
    );
    await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
    await page.route('**/api/v1/users/leave-requests/summary', (route) =>
      json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
    );
    await page.route('**/api/v1/locations**', (route) => json(route, [HALL, ROOM, BAY]));

    // ── Events Administration ──
    await page.route('**/api/v1/admin-hub/events/summary**', (route) => {
      const soon = new Date(this.now.getTime() + 30 * 86_400_000);
      const upcoming = this.events.filter((e) => e.start > this.now && e.start < soon).length;
      const metric = (key: string, label: string, value: number, context: string, fixed = false) => ({
        key,
        label,
        value: String(value),
        context,
        fixed,
      });
      const waiting = this.attention.length;
      return json(route, {
        moduleKey: 'events',
        generatedAt: iso(this.now),
        timezone: ZONE,
        metrics: [
          metric('upcoming_events', 'Upcoming', upcoming, 'in the next 30 days'),
          metric('rsvps_this_week', 'RSVPs this week', 21, '18 going'),
          metric('check_ins_logged', 'Check-ins logged', 64, 'logged in the last 30 days'),
          metric(
            'needs_attention',
            'Needs attention',
            waiting,
            waiting ? 'oldest waiting 3 days' : 'nothing waiting',
            true
          ),
        ],
        attention: this.attention,
      });
    });
    await page.route('**/api/v1/admin-hours/categories**', (route) => json(route, this.hourCategories));
    await page.route('**/api/v1/admin-hours/event-mappings**', (route) => {
      if (route.request().method() === 'GET') return json(route, this.mappings);
      const body = route.request().postDataJSON() as Record<string, unknown>;
      this.writes.push({ call: 'POST admin-hours/event-mappings', body });
      if (this.refuseMappings) return json(route, { detail: 'Insufficient permissions' }, 403);
      const into = this.hourCategories.find((c) => c.id === body.admin_hours_category_id);
      const made = mapping(
        `map-${this.mappings.length + 1}`,
        {
          eventType: body.event_type ?? null,
          customCategory: body.custom_category ?? null,
        },
        into ?? {},
        body.percentage as number
      );
      this.mappings.push(made);
      return json(route, made, 201);
    });

    // ── Events ──
    await page.route(
      (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
      async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
        const method = req.method();
        const body: unknown = method === 'GET' || !req.postData() ? null : req.postDataJSON();
        const call = `${method} ${path}`.trim();
        if (method !== 'GET') this.writes.push({ call, body });
        const own = this.handlers.get(call);
        if (own) return own(route, body);

        if (path === '' && method === 'GET') {
          const until = url.searchParams.get('end_before');
          const from = url.searchParams.get('end_after') ?? url.searchParams.get('start_after');
          const series = url.searchParams.get('recurrence_series_id');
          const drafts = this.viewer === 'manager' || this.viewer === 'chief';
          return json(
            route,
            this.events
              .filter((e) => drafts || !e.extra.is_draft)
              .filter((e) => !series || (e.extra.recurrence_parent_id ?? e.id) === series)
              .filter((e) => (until ? iso(e.end) < until : true))
              .filter((e) => (from ? iso(e.end) >= from : true))
              .sort((a, b) => a.start.getTime() - b.start.getTime())
              .map((e) => this.listItem(e))
          );
        }
        if (path === '' && method === 'POST') return json(route, this.detail(this.create(body as Sent)), 201);
        if (path === 'recurring') {
          const { rolling_recurrence, recurrence_exceptions, ...first } = body as Sent;
          const start = new Date(String(first.start_datetime));
          const skipped = (recurrence_exceptions as string[] | undefined) ?? [];
          // A year of the pattern the videos use: the same weekday every week.
          const made: Scene[] = [];
          for (let week = 0; week < 53; week += 1) {
            // Noon in the zone keeps the wall-clock time across a daylight-saving change.
            const offset = Math.round((start.getTime() - this.now.getTime()) / 86_400_000) + week * 7;
            const shift = on(offset, 12).getTime() - on(offset - week * 7, 12).getTime();
            const at = new Date(start.getTime() + shift);
            if (skipped.includes(at.toLocaleDateString('en-CA', { timeZone: ZONE }))) continue;
            const e = this.create({
              ...first,
              start_datetime: iso(at),
              end_datetime: iso(new Date(new Date(String(first.end_datetime)).getTime() + shift)),
            });
            Object.assign(e.extra, {
              is_recurring: true,
              rolling_recurrence: made.length ? false : rolling_recurrence,
            });
            if (made[0]) e.extra.recurrence_parent_id = made[0].id;
            made.push(e);
          }
          return json(
            route,
            made.map((e) => this.detail(e)),
            201
          );
        }
        if (path === 'missed-mandatory') return json(route, []);
        if (path === 'attendance-petitions/pending') {
          const all = url.searchParams.get('scope') === 'all';
          return json(
            route,
            this.events
              .filter((e) => all || e.organizer.id === this.me.id || e.alternate?.id === this.me.id)
              .flatMap((e) =>
                e.petitions
                  .filter((q) => q.status === 'pending' && q.p.id !== this.me.id)
                  .map((q) => ({
                    ...this.petition(e, q),
                    event_title: e.title,
                    event_start_datetime: iso(e.start),
                    event_end_datetime: iso(e.end),
                    event_actual_start_time: null,
                    event_actual_end_time: null,
                    attendance_finalized: Boolean(e.finalizedBy),
                  }))
              )
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
          );
        }
        if (path === 'templates') {
          if (method === 'POST') {
            const made = template(`tpl-${this.templates.length + 1}`, body as Record<string, unknown>);
            this.templates.push(made);
            return json(route, made, 201);
          }
          return json(route, this.templates);
        }
        if (path === 'templates/starters') return json(route, []);
        if (path.startsWith('templates/')) {
          const found = this.templates.find((t) => t.id === path.replace('templates/', ''));
          if (!found) return json(route, { detail: 'Template not found' }, 404);
          if (method === 'PATCH') Object.assign(found, body);
          return json(route, found);
        }
        if (path === 'settings') {
          const cats = (
            body as {
              custom_event_categories?: Department['customCategories'];
            } | null
          )?.custom_event_categories;
          if (cats) this.customCategories = cats;
          return json(route, this.settings());
        }
        if (path === 'settings/position-options') return json(route, []);
        if (path === 'visible-event-types') {
          return json(route, {
            visible_event_types: TYPES,
            custom_event_categories: this.customCategories,
            visible_custom_categories: this.customCategories.map((c) => c.value),
            membership_types: [
              { value: 'active', label: 'Active' },
              { value: 'probationary', label: 'Probationary' },
              { value: 'life', label: 'Life Member' },
              { value: 'administrative', label: 'Administrative' },
            ],
          });
        }

        const [id = '', ...rest] = path.split('/');
        const e = this.events.find((x) => x.id === id);
        if (!e) return json(route, { detail: 'Event not found' }, 404);
        return this.event(route, e, rest.join('/'), method, body);
      }
    );
  }

  /**
   * Prepare the page, sign in and open `path`. The clock stands at the
   * department's `now` for the whole recording.
   */
  async open(page: Page, path: string) {
    page.setDefaultTimeout(15_000);
    if (process.env.VIDEO_DEBUG) {
      page.on('request', (r) => {
        if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
      });
      page.on('console', (m) => {
        if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
      });
    }
    await prepare(page);
    await decoyOrigin(page);
    await page.clock.setFixedTime(this.now);
    await signIn(page, { permissions: MANAGER_GRANTS });
    // Someone who has run events for a while has waved off the new-member card.
    await page.evaluate(
      (ids) => ids.forEach((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1')),
      EVERYONE.map((p) => p.id)
    );
    await this.mock(page);
    await page.goto(path);
  }

  /** Move the department's clock, and the browser's with it. */
  async at(page: Page, now: Date) {
    this.now = now;
    await page.clock.setFixedTime(now);
  }

  /** Become someone else. Off camera: the next page load signs them in. */
  as(viewer: Viewer, me: Person) {
    this.viewer = viewer;
    this.me = me;
  }
}

// ── Templates and hour mappings ─────────────────────────────────────────────

export function template(id: string, over: Record<string, unknown>) {
  return {
    id,
    organization_id: ORG,
    name: 'Template',
    description: null,
    event_type: 'business_meeting',
    requires_rsvp: false,
    is_mandatory: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    require_checkout: false,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    training_details: null,
    is_active: true,
    created_at: STAMP,
    updated_at: STAMP,
    ...over,
  };
}

export const hourCategory = (id: string, name: string, color: string, sortOrder: number) => ({
  id,
  organizationId: ORG,
  name,
  description: null,
  color,
  requireApproval: true,
  autoApproveUnderHours: null,
  maxHoursPerSession: null,
  isActive: true,
  sortOrder,
  createdAt: STAMP,
  updatedAt: STAMP,
});

export const mapping = (
  id: string,
  from: { eventType: unknown; customCategory: unknown },
  into: Record<string, unknown>,
  percentage = 100
) => ({
  id,
  organizationId: ORG,
  ...from,
  adminHoursCategoryId: into.id ?? null,
  adminHoursCategoryName: into.name ?? null,
  adminHoursCategoryColor: into.color ?? null,
  percentage,
  isActive: true,
  createdAt: STAMP,
  inEffect: true,
  notInEffectReason: null,
});

// ── The events page ─────────────────────────────────────────────────────────

/**
 * Switch the events page to its calendar, showing the month `offset` days out
 * falls in. The calendar opens on the filming day's month, so an event a few
 * days away is on the next page when a guide is filmed at a month end.
 */
export async function openCalendar(page: Page, offset: number): Promise<void> {
  const main = page.getByRole('main');
  await tap(page, main.getByRole('button', { name: 'Calendar view' }));
  if (monthOf(offset) !== monthOf(0)) {
    await tap(page, main.getByRole('button', { name: 'Next month' }));
  }
}

// ── The event page ──────────────────────────────────────────────────────────

/** Open an event's page and wait until it has drawn. */
export async function openEvent(page: Page, e: Scene): Promise<void> {
  await page.goto(`/events/${e.id}`);
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: e.title }).first().waitFor();
  // A member's page has no tabs, only the details.
  await main
    .getByRole('tablist', { name: 'Event sections', exact: true })
    .or(main.getByRole('heading', { name: 'Event Details' }))
    .first()
    .waitFor();
  await settle(page);
}

export const eventTab = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('main').getByRole('tablist', { name: 'Event sections', exact: true }).getByRole('tab', { name });

/** Open More and press one of its items. */
export async function more(page: Page, item: string, pause = 900): Promise<void> {
  const main = page.getByRole('main');
  await tap(page, main.getByRole('button', { name: 'More', exact: true }));
  const entry = main.getByRole('button', { name: item, exact: true });
  await expect(entry).toBeVisible();
  await page.waitForTimeout(pause);
  await tap(page, entry);
}

const toasts = (page: Page) => page.locator('[data-rht-toaster] [role="status"]');
export const toast = (page: Page, text: string | RegExp): Locator => toasts(page).filter({ hasText: text });
/** Move off any toast (a hovered one never closes) and wait for them all to go. */
export async function toastsGone(page: Page): Promise<void> {
  await page.mouse.move(VIEW.width - 8, VIEW.height - 8);
  await expect(toasts(page)).toHaveCount(0, { timeout: 12_000 });
}

/** Type into a field the way a viewer reads it. */
export async function type(page: Page, field: Locator, text: string): Promise<void> {
  await tap(page, field);
  await field.pressSequentially(text, { delay: 35 });
}
