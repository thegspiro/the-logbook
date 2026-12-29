import { describe, expect, it } from 'vitest';
import type { ComplianceSummary, RequirementDetail, TrainingRecord } from '../types/training';
import { contactAttention, expiringAttention, requirementAttention } from './memberAttention';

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

describe('requirementAttention', () => {
  it('leaves out what the server does not hold against the member', () => {
    const items = requirementAttention(
      [
        req({ id: 'unmet' }),
        req({ id: 'met', is_met: true }),
        req({ id: 'not-held', not_applicable: true }),
        req({ id: 'catching-up', catch_up_deadline: '2027-03-01' }),
      ],
      summary('red')
    );
    expect(items.map((item) => item.key)).toEqual(['requirement-unmet']);
  });

  it('keeps what is unmet, without the reason, when certificate status is withheld', () => {
    // The server sets the flag on every requirement, not only certificates.
    const items = requirementAttention(
      [
        req({ completed_hours: 8.5, certification_status_hidden: true }),
        req({ requirement_type: 'certification', certification_status_hidden: true }),
      ],
      summary('red')
    );
    expect(items.map((item) => item.detail)).toEqual(['8.5 of 24 hrs', 'Not met']);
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
  const records = [
    { id: 'old', course_name: 'CPR', expiration_date: '2027-01-10' },
    { id: 'c1', course_name: 'CPR', expiration_date: '2027-01-31' },
  ] as Partial<TrainingRecord>[] as TrainingRecord[];

  it('names, from the records, only the certificates the server counts as expiring', () => {
    const expiring = { ...summary('green'), expiring_certificate_ids: ['c1', 'not-loaded'] };
    expect(expiringAttention(records, expiring)).toEqual([
      { key: 'expiring-c1', title: 'CPR', detail: 'Expires Jan 31, 2027', target: 'training' },
    ]);
  });

  it('lists nothing when the summary could not be read', () => {
    expect(expiringAttention(records, null)).toEqual([]);
  });
});

describe('contactAttention', () => {
  it('asks for a phone only when there is neither kind', () => {
    const contacts = [{}];
    expect(contactAttention({ mobile: '555-0100', emergency_contacts: contacts })).toEqual([]);
    expect(contactAttention({ emergency_contacts: contacts }).map((item) => item.key)).toEqual(['phone']);
  });
});
