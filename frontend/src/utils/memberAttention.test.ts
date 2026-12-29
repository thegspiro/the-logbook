import { describe, expect, it } from 'vitest';
import type { ComplianceSummary, RequirementDetail, TrainingRecord } from '../types/training';
import { addCalendarDays, getTodayLocalDate } from './dateFormatting';
import { contactAttention, expiringAttention, requirementAttention } from './memberAttention';

const TZ = 'America/New_York';

const summary = (status: ComplianceSummary['compliance_status']) =>
  ({ compliance_status: status }) as Partial<ComplianceSummary> as ComplianceSummary;

const req = (over: Partial<RequirementDetail>) =>
  ({
    id: 'r',
    name: 'Drills',
    requirement_type: 'hours',
    is_met: false,
    completed_hours: 0,
    required_hours: 24,
    ...over,
  }) as Partial<RequirementDetail> as RequirementDetail;

const record = (over: Partial<TrainingRecord>) =>
  ({ id: 't', course_name: 'CPR', status: 'completed', ...over }) as Partial<TrainingRecord> as TrainingRecord;

describe('requirementAttention', () => {
  it('leaves out what the server does not hold against the member', () => {
    const items = requirementAttention(
      [
        req({ id: 'unmet' }),
        req({ id: 'met', is_met: true }),
        req({ id: 'not-held', not_applicable: true }),
        req({ id: 'catching-up', catch_up_deadline: '2027-03-01' }),
        req({ id: 'withheld', requirement_type: 'certification', certification_status_hidden: true }),
      ],
      summary('red')
    );
    expect(items.map((item) => item.key)).toEqual(['requirement-unmet']);
  });

  it.each(['exempt', 'not_applicable', 'not_current_member'] as const)('lists nothing for a member who is %s', (s) => {
    expect(requirementAttention([req({})], summary(s))).toEqual([]);
  });

  it('lists nothing when the standing could not be read', () => {
    expect(requirementAttention([req({})], null)).toEqual([]);
  });

  it('says how far along each one is', () => {
    const details = requirementAttention(
      [
        req({ completed_hours: 8.5, due_date: '2026-12-31' }),
        req({ requirement_type: 'courses', completed_hours: 1, required_hours: 4 }),
        req({ requirement_type: 'certification' }),
        req({ requirement_type: 'certification', expiry_date: '2026-03-14' }),
        req({ requirement_type: 'checklist' }),
      ],
      summary('red')
    ).map((item) => item.detail);
    expect(details).toEqual([
      '8.5 of 24 hrs, due Dec 31, 2026',
      '1 of 4 courses',
      'Not recorded',
      'Expired Mar 14, 2026',
      'Not met',
    ]);
  });
});

describe('expiringAttention', () => {
  const soon = addCalendarDays(getTodayLocalDate(TZ), 10);
  const later = addCalendarDays(getTodayLocalDate(TZ), 700);

  it('lists a certificate about to run out', () => {
    expect(expiringAttention([record({ expiration_date: soon })], TZ).map((item) => item.title)).toEqual(['CPR']);
  });

  it('leaves out one that has been renewed', () => {
    const records = [record({ id: 'new', expiration_date: later }), record({ id: 'old', expiration_date: soon })];
    expect(expiringAttention(records, TZ)).toEqual([]);
  });
});

describe('contactAttention', () => {
  it('asks for a phone only when there is neither kind', () => {
    const contacts = [{}];
    expect(contactAttention({ mobile: '555-0100', emergency_contacts: contacts })).toEqual([]);
    expect(contactAttention({ emergency_contacts: contacts }).map((item) => item.key)).toEqual(['phone']);
  });
});
