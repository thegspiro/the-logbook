import { describe, it, expect } from 'vitest';
import type { TierAdvancement } from '../types/user';
import { describeTierCriteria, describeTierProgress } from './tierCriteria';

const waiting = (extra: Partial<TierAdvancement> = {}): TierAdvancement => ({
  user_id: 'u1',
  name: 'Pat Doe',
  membership_number: null,
  current_tier: 'Active',
  tier_id: 'senior',
  tier_name: 'Senior',
  years_required: 10,
  credited_years: 11,
  hire_date: null,
  deferral: null,
  ...extra,
});

describe('describeTierCriteria', () => {
  it.each([
    [{ years_required: 0 }, 'Nothing more is asked of a member to reach this tier.'],
    [{ years_required: 1 }, 'Reached with 1 year of service.'],
    [
      { years_required: 10, hours_required: 2000, calls_required: 1 },
      'Reached with 10 years of service, 2,000 hours and 1 call.',
    ],
    // No years asked is not a way in when hours are.
    [{ years_required: 0, hours_required: 500, criteria_match: 'any' as const }, 'Reached with 500 hours.'],
  ])('%o', (tier, sentence) => {
    expect(describeTierCriteria(tier)).toBe(sentence);
  });
});

describe('describeTierProgress', () => {
  it('shows the years alone when that is all the tier asks', () => {
    expect(describeTierProgress(waiting())).toBe('11 of 10 years');
  });

  it('shows each figure and how many are needed', () => {
    const member = waiting({ credited_years: 3, hours_required: 20, credited_hours: 24.5, criteria_match: 'any' });
    expect(describeTierProgress(member)).toBe('3 of 10 years · 24.5 of 20 hours (any one is enough)');
    expect(describeTierProgress({ ...member, credited_years: 12, criteria_match: 'all' })).toBe(
      '12 of 10 years · 24.5 of 20 hours (all are needed)'
    );
  });

  it('leaves out years a tier does not ask for', () => {
    const member = waiting({ years_required: 0, calls_required: 100, credited_calls: 120 });
    expect(describeTierProgress(member)).toBe('120 of 100 calls');
  });
});
