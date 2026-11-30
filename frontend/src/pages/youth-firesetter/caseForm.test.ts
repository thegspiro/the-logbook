import { describe, it, expect } from 'vitest';
import type { YouthFiresetterCase } from '../../types/youthFiresetter';
import {
  buildClose,
  buildCreate,
  buildSession,
  buildUpdate,
  caseValues,
  childLabel,
  emptyCase,
  labelOf,
} from './caseForm';

const TODAY = '2026-11-29';

const recorded: YouthFiresetterCase = {
  id: 'c1',
  referred_on: '2026-11-01',
  referral_source: 'school',
  child_first_name: 'Sam',
  child_age: 9,
  guardian_name: 'Pat Parent',
  guardian_phone: '703-555-0100',
  guardian_email: null,
  notes: null,
  referred_on_to: 'none',
  status: 'open',
  closed_on: null,
  outcome: null,
  details_cleared: false,
  sessions: [],
  created_at: '2026-11-01T15:00:00Z',
};

describe('buildCreate', () => {
  it('omits blank details and sends the age as a number', () => {
    const { payload } = buildCreate(
      { ...emptyCase(TODAY), referralSource: 'school', childFirstName: ' Sam ', childAge: '9' },
      TODAY
    );
    expect(payload).toEqual({
      referred_on: TODAY,
      referral_source: 'school',
      child_first_name: 'Sam',
      child_age: 9,
      guardian_name: undefined,
      guardian_phone: undefined,
      guardian_email: undefined,
      notes: undefined,
      referred_on_to: 'none',
    });
  });

  it.each([
    [{ referralSource: '' }, 'Choose who referred the child.'],
    [{ referralSource: 'school', referredOn: '2026-12-01' }, 'A referral cannot be dated in the future.'],
    [{ referralSource: 'school', childAge: '18' }, "The child's age must be a whole number from 0 to 17."],
    [{ referralSource: 'school', childAge: '8.5' }, "The child's age must be a whole number from 0 to 17."],
  ])('refuses %o', (overrides, error) => {
    expect(buildCreate({ ...emptyCase(TODAY), ...overrides }, TODAY)).toEqual({ payload: null, error });
  });
});

describe('buildUpdate', () => {
  it('sends every field it owns, a cleared one as null', () => {
    const { payload } = buildUpdate({ ...caseValues(recorded), guardianPhone: '', childAge: '' }, TODAY);
    expect(payload).toEqual({
      referred_on: '2026-11-01',
      referral_source: 'school',
      child_first_name: 'Sam',
      child_age: null,
      guardian_name: 'Pat Parent',
      guardian_phone: null,
      guardian_email: null,
      notes: null,
      referred_on_to: 'none',
    });
  });
});

describe('buildClose', () => {
  it('needs a date on or after the referral, not in the future, and an outcome', () => {
    expect(buildClose('2026-11-20', 'completed', '2026-11-01', TODAY).payload).toEqual({
      status: 'closed',
      closed_on: '2026-11-20',
      outcome: 'completed',
    });
    expect(buildClose('2026-10-01', 'completed', '2026-11-01', TODAY).error).toBe(
      'A case cannot close before it was referred.'
    );
    expect(buildClose('2026-12-01', 'completed', '2026-11-01', TODAY).error).toBe('A case cannot close in the future.');
    expect(buildClose('2026-11-20', '', '2026-11-01', TODAY).error).toBe('Choose how the case ended.');
  });
});

describe('buildSession', () => {
  it('takes a date within the case, an optional length and an optional member', () => {
    expect(buildSession('2026-11-10', '45', 'm1', '2026-11-01', TODAY).payload).toEqual({
      held_on: '2026-11-10',
      minutes: 45,
      delivered_by: 'm1',
    });
    expect(buildSession('2026-11-10', '', '', '2026-11-01', TODAY).payload).toEqual({
      held_on: '2026-11-10',
      minutes: undefined,
      delivered_by: undefined,
    });
    expect(buildSession('2026-10-10', '', '', '2026-11-01', TODAY).error).toBe(
      'A session cannot come before the referral.'
    );
    expect(buildSession('2026-11-10', '2000', '', '2026-11-01', TODAY).error).toBe(
      'A session lasts between 0 and 1440 minutes.'
    );
  });
});

describe('labels', () => {
  it('names a child by first name and age, or says the details were cleared', () => {
    expect(childLabel(recorded)).toBe('Sam, 9');
    expect(childLabel({ ...recorded, child_age: null })).toBe('Sam');
    expect(childLabel({ ...recorded, details_cleared: true, child_first_name: null })).toBe('Details cleared');
  });

  it('falls back to the code for an option it does not know', () => {
    const options = [{ value: 'school', label: 'School' }];
    expect(labelOf(options, 'school')).toBe('School');
    expect(labelOf(options, 'new_source')).toBe('new_source');
  });
});
