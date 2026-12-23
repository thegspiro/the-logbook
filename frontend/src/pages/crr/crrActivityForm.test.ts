import { describe, it, expect } from 'vitest';
import type { CrrActivity, CrrActivityType, CrrFormOptions } from '../../types/crr';
import {
  buildCreatePayload,
  buildUpdatePayload,
  editValues,
  initialValues,
  withType,
  type CrrActivityFormValues,
} from './crrActivityForm';

const TZ = 'America/New_York';

const smoke: CrrActivityType = {
  id: 't-smoke',
  code: 'smoke_alarm_install',
  name: 'Smoke alarm install',
  description: null,
  is_system: true,
  is_active: true,
  sort_order: 0,
  measures: [{ id: 'm-alarms', code: 'alarms_installed', label: 'Alarms installed', is_active: true, sort_order: 0 }],
  tag_ids: ['tag-fire'],
  admin_hours_category_id: null,
};

const options: CrrFormOptions = {
  retired_activity_types: [],
  activity_types: [smoke],
  tags: [
    { id: 'tag-fire', kind: 'risk', code: 'fire', label: 'Fire', is_system: true, is_active: true, sort_order: 0 },
  ],
  default_city: 'Falls Church',
  default_state: 'VA',
  zip_lookup_enabled: true,
  members: [{ id: 'me', name: 'Alex Rivera' }],
  retention_months: 24,
  can_view_contact: false,
};

const filled = (overrides: Partial<CrrActivityFormValues> = {}): CrrActivityFormValues => ({
  ...withType(initialValues(options, TZ, 'me', new Date('2026-11-22T17:30:00Z')), smoke, options.tags),
  ...overrides,
});

describe('initialValues', () => {
  it('starts in the department’s city, now in its timezone, with the recorder as a member', () => {
    const values = initialValues(options, TZ, 'me', new Date('2026-11-22T17:30:00Z'));
    expect(values.occurredAt).toBe('2026-11-22T12:30');
    expect([values.city, values.state]).toEqual(['Falls Church', 'VA']);
    expect(values.members).toEqual([{ userId: 'me', minutes: '60' }]);
  });

  it('lists nobody when the recorder is not among the members offered', () => {
    expect(initialValues(options, TZ, 'someone-else').members).toEqual([]);
  });
});

describe('withType', () => {
  it('takes the type’s default tags and starts its counts empty', () => {
    const values = withType({ ...initialValues(options, TZ, null), counts: { stale: '3' } }, smoke, options.tags);
    expect(values.tagIds).toEqual(['tag-fire']);
    expect(values.counts).toEqual({});
  });

  it('leaves out a default tag that is no longer offered, which would be refused', () => {
    const values = withType(
      initialValues(options, TZ, null),
      { ...smoke, tag_ids: ['tag-fire', 'tag-retired'] },
      options.tags
    );
    expect(values.tagIds).toEqual(['tag-fire']);
  });
});

describe('buildCreatePayload', () => {
  it('refuses a time that has not come yet, as the server does', () => {
    const { payload, error } = buildCreatePayload(filled({ occurredAt: '2999-01-01T09:00' }), TZ);
    expect(payload).toBeNull();
    expect(error).toBe('An activity cannot be recorded before it has happened.');
  });

  it('refuses the same member listed twice, rather than keeping one silently', () => {
    const { payload, error } = buildCreatePayload(
      filled({
        members: [
          { userId: 'me', minutes: '60' },
          { userId: 'me', minutes: '30' },
        ],
      }),
      TZ
    );
    expect(payload).toBeNull();
    expect(error).toBe('A member is listed twice. Remove one of the rows.');
  });

  it('refuses a missing type', () => {
    const { payload, error } = buildCreatePayload(filled({ activityTypeId: '' }), TZ);
    expect(payload).toBeNull();
    expect(error).toBe('Choose an activity type.');
  });

  it('sends the time as UTC and leaves blank counts out', () => {
    const { payload } = buildCreatePayload(filled({ counts: { 'm-alarms': '3', other: '' } }), TZ);
    expect(payload?.occurred_at).toBe('2026-11-22T17:30:00.000Z');
    expect(payload?.counts).toEqual({ 'm-alarms': 3 });
  });

  it('refuses a negative or fractional count', () => {
    for (const raw of ['-1', '2.5']) {
      expect(buildCreatePayload(filled({ counts: { 'm-alarms': raw } }), TZ).error).toBe(
        'Counts must be whole numbers, zero or more.'
      );
    }
  });

  it('omits blank text rather than sending empty strings', () => {
    const { payload } = buildCreatePayload(filled({ zipCode: '  ', city: '', notes: ' ' }), TZ);
    expect(payload?.zip_code).toBeUndefined();
    expect(payload?.city).toBeUndefined();
    expect(payload?.notes).toBeUndefined();
  });

  it('refuses a malformed ZIP code', () => {
    expect(buildCreatePayload(filled({ zipCode: '2204' }), TZ).error).toBe('Enter a five-digit ZIP code.');
  });

  it('drops resident details the recorder did not tick', () => {
    const { payload } = buildCreatePayload(filled({ hasResidentDetails: false, streetAddress: '12 Oak St' }), TZ);
    expect(payload?.has_resident_details).toBe(false);
    expect(payload?.street_address).toBeUndefined();
  });

  it('sends ticked resident details', () => {
    const { payload } = buildCreatePayload(filled({ hasResidentDetails: true, streetAddress: ' 12 Oak St ' }), TZ);
    expect(payload?.street_address).toBe('12 Oak St');
  });

  it('sends members with their minutes for a log entry', () => {
    const { payload } = buildCreatePayload(filled(), TZ);
    expect(payload?.members).toEqual({ me: 60 });
    expect(payload?.event_id).toBeUndefined();
  });

  it('sends no members for an activity at an event, whose attendance credits them', () => {
    const { payload } = buildCreatePayload(filled(), TZ, 'event-1');
    expect(payload?.members).toEqual({});
    expect(payload?.event_id).toBe('event-1');
  });

  it('refuses more than a day of minutes', () => {
    expect(buildCreatePayload(filled({ members: [{ userId: 'me', minutes: '2000' }] }), TZ).error).toBe(
      'Time spent must be between 0 and 1440 minutes.'
    );
  });
});

describe('editing a recorded activity', () => {
  const recorded: CrrActivity = {
    id: 'a1',
    activity_type_id: 't-smoke',
    activity_type_name: 'Smoke alarm install',
    event_id: null,
    event_title: null,
    occurred_at: '2026-11-20T15:00:00Z',
    zip_code: '22046',
    city: 'Falls Church',
    state: 'VA',
    county: null,
    counts: [
      { measure_id: 'm-alarms', label: 'Alarms installed', quantity: 3 },
      { measure_id: 'm-old', label: 'Retired count', quantity: 2 },
    ],
    tags: [{ id: 'tag-fire', label: 'Fire' }],
    members: [],
    recorded_by_name: 'Alex Rivera',
    has_resident_details: true,
    resident_details_cleared: false,
    street_address: '12 Oak St',
    resident_name: null,
    resident_phone: null,
    resident_email: null,
    notes: 'Back door',
    can_edit: true,
  };
  const active = new Set(['m-alarms']);

  it('starts from what was recorded, leaving a retired count out of the editable counts', () => {
    const values = editValues(recorded, active);
    expect(values.counts).toEqual({ 'm-alarms': '3' });
    expect(values.tagIds).toEqual(['tag-fire']);
    expect([values.zipCode, values.city, values.streetAddress, values.notes]).toEqual([
      '22046',
      'Falls Church',
      '12 Oak St',
      'Back door',
    ]);
  });

  it('sends a cleared field as null so the clear persists, and every field it owns', () => {
    const { payload } = buildUpdatePayload(
      { ...editValues(recorded, active), city: '', streetAddress: '  ', counts: { 'm-alarms': '' } },
      { canEditDetails: true, detailsCleared: false }
    );
    expect(payload).toEqual({
      counts: {},
      tag_ids: ['tag-fire'],
      zip_code: '22046',
      city: null,
      state: 'VA',
      street_address: null,
      resident_name: null,
      resident_phone: null,
      resident_email: null,
      notes: 'Back door',
    });
  });

  it('sends no resident details or notes without the right to see them, or once they were cleared', () => {
    for (const flags of [
      { canEditDetails: false, detailsCleared: false },
      { canEditDetails: true, detailsCleared: true },
    ]) {
      const { payload } = buildUpdatePayload(editValues(recorded, active), flags);
      expect(payload).not.toHaveProperty('street_address');
      expect(payload).not.toHaveProperty('notes');
    }
  });

  it('refuses a bad ZIP code or count', () => {
    const flags = { canEditDetails: true, detailsCleared: false };
    expect(buildUpdatePayload({ ...editValues(recorded, active), zipCode: '123' }, flags).error).toBe(
      'Enter a five-digit ZIP code.'
    );
    expect(buildUpdatePayload({ ...editValues(recorded, active), counts: { 'm-alarms': '-1' } }, flags).error).toBe(
      'Counts must be whole numbers, zero or more.'
    );
  });
});
