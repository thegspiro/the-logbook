import { describe, it, expect } from 'vitest';
import {
  CellTone,
  Standing,
  cellFor,
  daysUntilExpiry,
  evaluateCell,
  evaluateMatrix,
  evaluateMember,
  isGradedTone,
  isMetTone,
  rankMembers,
  requirementMeta,
  requirementStanding,
  rollUpRequirements,
  toneOf,
} from './complianceMatrixModel';
import type { RequirementRollup } from './complianceMatrixModel';
import type {
  ComplianceMatrixCell,
  ComplianceMatrixMember,
  ComplianceMatrixRequirement,
} from '@/services/communicationsServices';

/**
 * The day expiry is measured from: the department's today. The cases that pin
 * a calendar pass an explicit date.
 */
const AS_OF = new Date().toISOString().slice(0, 10);

/** A calendar date `days` from today, as the backend would send it. */
const dateOffset = (days: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const cell = (overrides: Partial<ComplianceMatrixCell> = {}): ComplianceMatrixCell => ({
  requirement_id: 'r1',
  requirement_name: 'Company Training Hours',
  status: 'completed',
  ...overrides,
});

const requirement = (overrides: Partial<ComplianceMatrixRequirement> = {}): ComplianceMatrixRequirement => ({
  id: 'r1',
  name: 'Company Training Hours',
  requirement_type: 'hours',
  frequency: 'annual',
  target: 24,
  target_unit: 'hours',
  ...overrides,
});

const member = (overrides: Partial<ComplianceMatrixMember> = {}): ComplianceMatrixMember => ({
  user_id: 'u1',
  member_name: 'Boyle, Devon',
  requirements: [cell()],
  completion_pct: 100,
  ...overrides,
});

describe('toneOf', () => {
  it('reads a completed requirement with no expiry as met', () => {
    expect(toneOf(cell({ status: 'completed' }), AS_OF)).toBe(CellTone.MET);
  });

  // Met is read from the value reached, which the grader reports as
  // `completed` (owner decision 2026-12-15). `verified` is a program-progress
  // status the matrix grader never sends; a cell carrying it with 0 of 6 hours
  // must not count toward the member's tally.
  it('counts a cell met only when the grader reports its target reached', () => {
    const short = cell({ status: 'verified', progress_current: 0, progress_required: 6, progress_unit: 'hours' });
    expect(isMetTone(toneOf(short, AS_OF))).toBe(false);
    const reached = cell({ status: 'completed', progress_current: 6, progress_required: 6, progress_unit: 'hours' });
    expect(toneOf(reached, AS_OF)).toBe(CellTone.MET);
  });

  it('flags a certification expiring inside the renewal window as due soon', () => {
    expect(toneOf(cell({ status: 'completed', expiry_date: dateOffset(30) }), AS_OF)).toBe(CellTone.SOON);
  });

  it('leaves a certification outside the renewal window as met', () => {
    expect(toneOf(cell({ status: 'completed', expiry_date: dateOffset(200) }), AS_OF)).toBe(CellTone.MET);
  });

  it('keeps a backend-completed cell met when the expiry it carries has passed', () => {
    // The backend decides lapsed (it reports `expired`). On an hours or
    // courses cell the expiry is the latest counted record's, which never
    // lapses the requirement; demoting it put an open item beside a
    // standing the backend called compliant (CLAUDE.md pitfall #29).
    expect(toneOf(cell({ status: 'completed', expiry_date: dateOffset(-5) }), AS_OF)).toBe(CellTone.MET);
  });

  it('maps expired, in_progress and not_started', () => {
    expect(toneOf(cell({ status: 'expired' }), AS_OF)).toBe(CellTone.LAPSED);
    expect(toneOf(cell({ status: 'in_progress' }), AS_OF)).toBe(CellTone.SHORT);
    expect(toneOf(cell({ status: 'not_started' }), AS_OF)).toBe(CellTone.MISSING);
  });
});

describe('daysUntilExpiry', () => {
  it('is null when there is no expiry date', () => {
    expect(daysUntilExpiry(cell(), AS_OF)).toBeNull();
  });

  it('is negative once the date has passed', () => {
    expect(daysUntilExpiry(cell({ expiry_date: dateOffset(-10) }), AS_OF)).toBe(-10);
  });
});

describe('evaluateCell', () => {
  it('states countable progress against the target', () => {
    const result = evaluateCell(
      cell({
        status: 'in_progress',
        progress_current: 18,
        progress_required: 24,
        progress_unit: 'hours',
      }),
      requirement(),
      AS_OF
    );
    expect(result.progressLabel).toBe('18 of 24 hours');
    expect(result.pct).toBe(75);
    expect(result.tone).toBe(CellTone.SHORT);
  });

  it('does not invent a partial bar for a pass/fail requirement', () => {
    const met = evaluateCell(cell({ status: 'completed' }), requirement({ target: null }), AS_OF);
    const missing = evaluateCell(cell({ status: 'not_started' }), requirement({ target: null }), AS_OF);
    expect(met.pct).toBe(100);
    expect(missing.pct).toBe(0);
  });

  it('describes a certification by its remaining life', () => {
    const soon = evaluateCell(cell({ expiry_date: dateOffset(30) }), requirement(), AS_OF);
    const healthy = evaluateCell(cell({ expiry_date: dateOffset(300) }), requirement(), AS_OF);
    expect(soon.progressLabel).toBe('Expires in 30 days');
    expect(healthy.progressLabel).toBe('Valid for 300 more days');
  });

  it('says how long ago a lapsed certification expired', () => {
    const result = evaluateCell(cell({ status: 'expired', expiry_date: dateOffset(-41) }), requirement(), AS_OF);
    expect(result.progressLabel).toBe('Lapsed 41 days ago');
  });

  it.each([
    [-1, 'expired', 'Lapsed 1 day ago'],
    [0, 'completed', 'Expires today'],
    [1, 'completed', 'Expires tomorrow'],
    [2, 'completed', 'Expires in 2 days'],
  ])('reads as a sentence %s days from expiry', (days, status, label) => {
    const result = evaluateCell(cell({ status, expiry_date: dateOffset(days) }), requirement(), AS_OF);
    expect(result.progressLabel).toBe(label);
  });

  it('falls back to "Nothing recorded" when there is neither a count nor a date', () => {
    const result = evaluateCell(cell({ status: 'not_started' }), requirement({ target: null }), AS_OF);
    expect(result.progressLabel).toBe('Nothing recorded');
  });

  it('accounts for a reduced target rather than showing an unexplained number', () => {
    const result = evaluateCell(
      cell({
        status: 'in_progress',
        progress_current: 18,
        progress_required: 20,
        base_required: 24,
        progress_unit: 'hours',
        waived_months: 2,
      }),
      requirement(),
      AS_OF
    );
    expect(result.waiverNote).toBe('Target reduced 24 → 20 hours for 2 waived months');
  });

  it('says "on leave" only for the months a leave of absence covered', () => {
    const reduced = {
      status: 'in_progress',
      progress_current: 3,
      progress_required: 6,
      base_required: 72,
      progress_unit: 'hours',
      waived_months: 11,
    } as const;
    expect(evaluateCell(cell({ ...reduced, leave_months: 11 }), requirement(), AS_OF).waiverNote).toBe(
      'Target reduced 72 → 6 hours for 11 months on leave'
    );
    expect(evaluateCell(cell({ ...reduced, waiver_months: 11 }), requirement(), AS_OF).waiverNote).toBe(
      'Target reduced 72 → 6 hours for 11 waived months'
    );
    expect(evaluateCell(cell({ ...reduced, leave_months: 9, waiver_months: 2 }), requirement(), AS_OF).waiverNote).toBe(
      'Target reduced 72 → 6 hours for 9 months on leave and 2 waived months'
    );
  });

  it('adds no waiver note when no months were waived', () => {
    expect(evaluateCell(cell(), requirement(), AS_OF).waiverNote).toBeNull();
  });

  it('labels the row with the date that decides it', () => {
    // A fixed cutoff, not AS_OF: whether the date reads "Expires" or "Lapsed"
    // turns on the cutoff, so measured from today this case flipped to
    // "Lapsed" the day after its expiry date passed.
    const asOf = '2026-11-01';
    const expiring = evaluateCell(cell({ expiry_date: '2026-11-12' }), requirement(), asOf);
    const windowed = evaluateCell(
      cell({ status: 'not_started', window_start: '2026-01-01', window_end: '2026-12-31' }),
      requirement(),
      asOf
    );
    expect(expiring.dateLabel).toBe('Expires Nov 12, 2026');
    // The year prints once when both ends share it.
    expect(windowed.dateLabel).toBe('Window Jan 1 – Dec 31, 2026');
  });

  it('keeps both years on a window that crosses one', () => {
    const crossing = evaluateCell(
      cell({ status: 'not_started', window_start: '2026-11-01', window_end: '2027-01-31' }),
      requirement(),
      AS_OF
    );
    expect(crossing.dateLabel).toBe('Window Nov 1, 2026 – Jan 31, 2027');
  });

  it('survives a payload with none of the added fields', () => {
    // An older backend sends only the original four keys.
    const result = evaluateCell(
      { requirement_id: 'r1', requirement_name: 'Old', status: 'not_started' },
      undefined,
      AS_OF
    );
    expect(result.tone).toBe(CellTone.MISSING);
    expect(result.pct).toBe(0);
    expect(result.progressLabel).toBe('Nothing recorded');
    expect(result.dateLabel).toBe('No date on record');
  });
});

describe('evaluateMember', () => {
  const reqs = new Map([['r1', requirement()]]);

  it('counts met cells and open items', () => {
    const result = evaluateMember(
      member({
        requirements: [
          cell({ requirement_id: 'r1', status: 'completed' }),
          cell({ requirement_id: 'r2', status: 'expired' }),
          cell({ requirement_id: 'r3', status: 'not_started' }),
        ],
        standing: 'non_compliant',
      }),
      reqs,
      AS_OF
    );
    expect(result.met).toBe(1);
    expect(result.total).toBe(3);
    expect(result.open).toBe(2);
    expect(result.pct).toBe(33);
  });

  it("prefers the backend's standing, which knows the org thresholds", () => {
    const result = evaluateMember(member({ standing: 'at_risk' }), reqs, AS_OF);
    expect(result.standing).toBe(Standing.AT_RISK);
  });

  it('falls back to a derived standing when the server omits it', () => {
    const behind = evaluateMember(
      member({
        requirements: [cell({ status: 'not_started' })],
        completion_pct: 0,
      }),
      reqs,
      AS_OF
    );
    expect(behind.standing).toBe(Standing.NON_COMPLIANT);

    const clear = evaluateMember(member({ requirements: [cell()] }), reqs, AS_OF);
    expect(clear.standing).toBe(Standing.COMPLIANT);
  });
});

describe('a member nothing grades', () => {
  const reqs = new Map([['r1', requirement()]]);

  it('reports no percentage rather than 100%, and reads not applicable', () => {
    // Same rule as the by-requirement rollup: an empty denominator is not
    // success. The backend's classify_standing() says not_applicable too.
    const result = evaluateMember(
      member({ requirements: [], completion_pct: null, standing: 'not_applicable' }),
      reqs,
      AS_OF
    );
    expect(result.total).toBe(0);
    expect(result.pct).toBeNull();
    expect(result.open).toBe(0);
    expect(result.standing).toBe(Standing.NOT_APPLICABLE);
  });

  it('derives not applicable when the server omits the standing', () => {
    const result = evaluateMember(member({ requirements: [], completion_pct: null }), reqs, AS_OF);
    expect(result.standing).toBe(Standing.NOT_APPLICABLE);
  });

  it('counts a member whose every requirement is in catch-up as not applicable', () => {
    const result = evaluateMember(
      member({ requirements: [cell({ status: 'catch_up' })], completion_pct: null }),
      reqs,
      AS_OF
    );
    expect(result.cells).toHaveLength(1);
    expect(result.pct).toBeNull();
    expect(result.standing).toBe(Standing.NOT_APPLICABLE);
  });

  it('ranks after every graded member, including a fully compliant one', () => {
    const graded = evaluateMember(member({ user_id: 'a', member_name: 'Zeller' }), reqs, AS_OF);
    const notApplicable = evaluateMember(
      member({ user_id: 'b', member_name: 'Abbott', requirements: [], completion_pct: null }),
      reqs,
      AS_OF
    );
    expect(rankMembers([notApplicable, graded]).map((m) => m.member.member_name)).toEqual(['Zeller', 'Abbott']);
  });
});

describe('a certification expiring soon', () => {
  const reqs = new Map([['r1', requirement()]]);

  it('still counts as met, so the tally cannot contradict the standing', () => {
    // Found on screen, not in a test: a member sat under "Compliant" reading
    // "1 of 2 met · 1 open item". A cert valid for another 26 days is met
    // today; the tone is a renewal warning, not a failure.
    const result = evaluateMember(
      member({
        standing: 'compliant',
        completion_pct: 100,
        requirements: [
          cell({ requirement_id: 'r1', status: 'completed' }),
          cell({ requirement_id: 'r2', status: 'completed', expiry_date: dateOffset(26) }),
        ],
      }),
      reqs,
      AS_OF
    );

    expect(result.met).toBe(2);
    expect(result.open).toBe(0);
    expect(result.pct).toBe(100);
    expect(result.standing).toBe(Standing.COMPLIANT);
    // The warning survives where it belongs — on the row.
    expect(result.cells[1]?.tone).toBe(CellTone.SOON);
  });

  it('agrees with the backend tally for a partially compliant member', () => {
    const result = evaluateMember(
      member({
        standing: 'non_compliant',
        completion_pct: 50,
        requirements: [
          cell({ requirement_id: 'r1', status: 'in_progress', progress_current: 18, progress_required: 24 }),
          cell({ requirement_id: 'r2', status: 'completed', expiry_date: dateOffset(30) }),
        ],
      }),
      reqs,
      AS_OF
    );
    expect(result.met).toBe(1);
    expect(result.open).toBe(1);
  });

  it('counts met what the backend graded met, whatever expiry the cell carries', () => {
    // The finding's case: an annual 24-hour requirement met with 28 hours,
    // one of whose records carries an expiry that has since passed.
    const result = evaluateMember(
      member({
        standing: 'compliant',
        requirements_met: 1,
        requirements: [
          cell({ status: 'completed', progress_current: 28, progress_required: 24, expiry_date: dateOffset(-143) }),
        ],
      }),
      reqs,
      AS_OF
    );
    expect(result.met).toBe(1);
    expect(result.open).toBe(0);
  });

  it('does not count a certification the backend reports expired', () => {
    const result = evaluateMember(
      member({ requirements: [cell({ status: 'expired', expiry_date: dateOffset(-5) })] }),
      reqs,
      AS_OF
    );
    expect(result.met).toBe(0);
    expect(result.open).toBe(1);
  });

  it('leaves a member with an expiring cert off the requirement behind-list', () => {
    const soon = evaluateMember(
      member({ requirements: [cell({ status: 'completed', expiry_date: dateOffset(26) })] }),
      reqs,
      AS_OF
    );
    const [rollup] = rollUpRequirements([soon], [requirement()]);
    expect(rollup?.met).toBe(1);
    expect(rollup?.behind).toEqual([]);
  });
});

describe('labels that must not contradict the row beside them', () => {
  it('names the record behind an in-progress pass/fail cell', () => {
    // The tone is amber "Short" because a matching record exists but is
    // unfinished; saying "Nothing recorded" denied that record.
    const result = evaluateCell(
      cell({ status: 'in_progress' }),
      requirement({ requirement_type: 'skills_evaluation', target: null, target_unit: null }),
      AS_OF
    );
    expect(result.tone).toBe(CellTone.SHORT);
    expect(result.progressLabel).toBe('Started, not yet complete');
  });

  it('dates a completed certification by its completion, not the frequency window', () => {
    // Certification matching is not restricted to the frequency window, so
    // showing the window implied the credential was earned inside it.
    const result = evaluateCell(
      cell({
        status: 'completed',
        completion_date: '2024-03-15',
        window_start: '2026-01-01',
        window_end: '2026-12-31',
      }),
      requirement({ requirement_type: 'certification', target: null, target_unit: null }),
      AS_OF
    );
    expect(result.dateLabel).toBe('Completed Mar 15, 2024');
  });

  it('still shows the window for a countable requirement', () => {
    const result = evaluateCell(
      cell({
        status: 'in_progress',
        progress_current: 6,
        progress_required: 24,
        progress_unit: 'hours',
        window_start: '2026-01-01',
        window_end: '2026-12-31',
      }),
      requirement(),
      AS_OF
    );
    expect(result.dateLabel).toBe('Window Jan 1 – Dec 31, 2026');
  });

  it('does not claim a waiver was leave', () => {
    // fetch_org_waivers merges leave with new_member / administrative / other
    // waivers, and the cell reports only a month count — the source is not
    // knowable here, so the note must not assert one.
    const result = evaluateCell(
      cell({
        status: 'in_progress',
        progress_current: 18,
        progress_required: 20,
        base_required: 24,
        progress_unit: 'hours',
        waived_months: 2,
      }),
      requirement(),
      AS_OF
    );
    expect(result.waiverNote).toBe('Target reduced 24 → 20 hours for 2 waived months');
    expect(result.waiverNote).not.toContain('leave');
  });
});

describe('expiry against the real day', () => {
  const reqs = new Map([['r1', requirement()]]);

  it('measures expiry from today, not from the cut-off the counts are graded through', () => {
    // With the current month excluded the backend grades counts through the
    // previous month-end and reports it as as_of. Expiry is a calendar fact
    // read against today (owner decision 2026-12-14), so a cell's own as_of
    // does not move its renewal warning.
    const own = cell({ status: 'completed', expiry_date: '2026-10-05', as_of: '2026-08-31' });
    const result = evaluateCell(own, requirement(), '2026-09-05');
    expect(result.tone).toBe(CellTone.SOON);
    expect(result.progressLabel).toBe('Expires in 30 days');
  });

  it('counts remaining days from today', () => {
    const result = evaluateCell(cell({ status: 'completed', expiry_date: '2026-09-30' }), requirement(), '2026-08-31');
    expect(daysUntilExpiry(result.cell, '2026-08-31')).toBe(30);
    expect(result.progressLabel).toBe('Expires in 30 days');
  });

  it("reads a lapse from the backend's status, not from a passed date", () => {
    // Met is the backend's decision; only `expired` reads lapsed.
    const met = cell({ status: 'completed', expiry_date: '2026-09-03' });
    expect(toneOf(met, '2026-09-30')).toBe(CellTone.MET);
    expect(toneOf(cell({ status: 'expired', expiry_date: '2026-09-03' }), '2026-09-30')).toBe(CellTone.LAPSED);
  });

  it('keeps the member tally consistent with the backend standing', () => {
    const evaluated = evaluateMember(
      member({
        standing: 'non_compliant',
        completion_pct: 0,
        requirements: [cell({ status: 'expired', expiry_date: '2026-09-03', as_of: '2026-08-31' })],
      }),
      reqs,
      '2026-09-14'
    );
    expect(evaluated.open).toBe(1);
    expect(evaluated.met).toBe(0);
  });

  it("measures the whole matrix from the department's today", () => {
    const [evaluated] = evaluateMatrix(
      {
        generated_at: '2026-09-14T09:00:00Z',
        as_of: '2000-01-31',
        requirements: [requirement()],
        members: [member({ requirements: [cell({ status: 'completed', expiry_date: dateOffset(10) })] })],
      },
      'UTC'
    );
    expect(evaluated?.cells[0]?.tone).toBe(CellTone.SOON);
    expect(evaluated?.cells[0]?.progressLabel).toBe('Expires in 10 days');
  });
});

describe('a requirement nobody is graded against', () => {
  it('reports no percentage rather than 100%', () => {
    // An empty denominator is not success. A probationary-only requirement in
    // a department with no probationary members would otherwise read "100% of
    // 0 members met" in green.
    const [rollup] = rollUpRequirements([], [requirement()]);
    expect(rollup?.total).toBe(0);
    expect(rollup?.pct).toBeNull();
    expect(rollup?.behind).toEqual([]);
  });

  it('still scores a requirement that does apply to somebody', () => {
    const reqs = new Map([['r1', requirement()]]);
    const behind = evaluateMember(member({ requirements: [cell({ status: 'not_started' })] }), reqs, AS_OF);
    const [rollup] = rollUpRequirements([behind], [requirement()]);
    expect(rollup?.total).toBe(1);
    expect(rollup?.pct).toBe(0);
  });
});

describe('isMetTone', () => {
  it('accepts met and due-soon, rejects the rest', () => {
    expect(isMetTone(CellTone.MET)).toBe(true);
    expect(isMetTone(CellTone.SOON)).toBe(true);
    expect(isMetTone(CellTone.SHORT)).toBe(false);
    expect(isMetTone(CellTone.LAPSED)).toBe(false);
    expect(isMetTone(CellTone.MISSING)).toBe(false);
  });
});

describe('rankMembers', () => {
  it('puts the most open items first, then the lowest percentage, then name', () => {
    const reqs = new Map<string, ComplianceMatrixRequirement>();
    const build = (name: string, statuses: string[]) =>
      evaluateMember(
        member({
          user_id: name,
          member_name: name,
          requirements: statuses.map((status, i) => cell({ requirement_id: `r${i}`, status })),
          completion_pct: 0,
        }),
        reqs,
        AS_OF
      );

    const ranked = rankMembers([
      build('Alvarez', ['completed', 'completed']),
      build('Doherty', ['expired', 'not_started']),
      build('Boyle', ['completed', 'expired']),
    ]);
    expect(ranked.map((m) => m.member.member_name)).toEqual(['Doherty', 'Boyle', 'Alvarez']);
  });

  it('is stable for members with identical standing', () => {
    const reqs = new Map<string, ComplianceMatrixRequirement>();
    const build = (name: string) =>
      evaluateMember(
        member({ user_id: name, member_name: name, requirements: [cell({ status: 'expired' })] }),
        reqs,
        AS_OF
      );
    const names = ['Zeller', 'Abbott', 'Mbeki'];
    const first = rankMembers(names.map(build)).map((m) => m.member.member_name);
    const second = rankMembers([...names].reverse().map(build)).map((m) => m.member.member_name);
    expect(first).toEqual(second);
  });
});

describe('rollUpRequirements', () => {
  const reqs = new Map<string, ComplianceMatrixRequirement>([['r1', requirement()]]);

  // Owner decision 2026-12-15: an exempt member is graded and shown, and
  // counted in no department figure.
  it("leaves an exempt member out of a requirement's percentage and behind-list", () => {
    const graded = evaluateMember(
      member({ user_id: 'u1', member_name: 'Boyle', requirements: [cell({ status: 'completed' })] }),
      reqs,
      AS_OF
    );
    const exempt = evaluateMember(
      member({
        user_id: 'u2',
        member_name: 'Grady',
        standing: Standing.EXEMPT,
        requirements: [cell({ status: 'in_progress', progress_current: 2, progress_required: 6 })],
      }),
      reqs,
      AS_OF
    );

    expect(exempt.standing).toBe(Standing.EXEMPT);
    expect(exempt.open).toBe(1);
    const [rollup] = rollUpRequirements([graded, exempt], [requirement()]);
    expect(rollup?.total).toBe(1);
    expect(rollup?.met).toBe(1);
    expect(rollup?.behind).toEqual([]);
  });

  it('scores a requirement against the members it actually applies to', () => {
    const applies = evaluateMember(
      member({ user_id: 'u1', member_name: 'Boyle', requirements: [cell({ status: 'expired' })] }),
      reqs,
      AS_OF
    );
    // This member's row omits r1 entirely — their membership type exempts them.
    const exempt = evaluateMember(
      member({
        user_id: 'u2',
        member_name: 'Grady',
        requirements: [cell({ requirement_id: 'r9', status: 'completed' })],
      }),
      reqs,
      AS_OF
    );

    const [rollup] = rollUpRequirements([applies, exempt], [requirement()]);
    expect(rollup?.total).toBe(1);
    expect(rollup?.met).toBe(0);
    expect(rollup?.pct).toBe(0);
    expect(rollup?.behind.map((m) => m.member.member_name)).toEqual(['Boyle']);
  });

  it('counts members whose target was waived', () => {
    const waived = evaluateMember(
      member({ requirements: [cell({ status: 'in_progress', waived_months: 2 })] }),
      reqs,
      AS_OF
    );
    const [rollup] = rollUpRequirements([waived], [requirement()]);
    expect(rollup?.waived).toBe(1);
  });
});

describe('requirementStanding', () => {
  const rollup = (over: Partial<RequirementRollup>): RequirementRollup => ({
    requirement: requirement(),
    met: 0,
    total: 0,
    pct: null,
    behind: [],
    waived: 0,
    ...over,
  });

  const behindMembers = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      evaluateMember(member({ user_id: `u${i}`, requirements: [cell({ status: 'not_started' })] }), new Map(), AS_OF)
    );

  it('flags a requirement 9 of 10 members have met', () => {
    // The case that separates the dashboard's predicate from the 85% cutoff
    // this screen used to apply: 90% is comfortably "holding" on a percentage
    // rule, and still leaves one member unaccounted for.
    const nineOfTen = rollup({ met: 9, total: 10, pct: 90, behind: behindMembers(1) });
    expect(requirementStanding(nineOfTen)).toBe(Standing.AT_RISK);
  });

  it('clears a requirement only when nobody is behind', () => {
    expect(requirementStanding(rollup({ met: 10, total: 10, pct: 100 }))).toBe(Standing.COMPLIANT);
  });

  it('calls a requirement nobody is graded against not applicable, not compliant', () => {
    expect(requirementStanding(rollup({ met: 0, total: 0, pct: null }))).toBe(Standing.NOT_APPLICABLE);
  });
});

describe('cellFor', () => {
  it('finds a member cell by requirement id', () => {
    const evaluated = evaluateMember(member(), new Map(), AS_OF);
    expect(cellFor(evaluated, 'r1')?.cell.requirement_id).toBe('r1');
    expect(cellFor(evaluated, 'nope')).toBeUndefined();
  });
});

describe('requirementMeta', () => {
  it('names the one seat whose time counts', () => {
    expect(
      requirementMeta(
        requirement({
          requirement_type: 'shifts',
          target: 12,
          target_unit: 'shifts',
          credited_seat_label: 'Driver/Operator',
        })
      )
    ).toBe('Annual · 12 shifts · as Driver/Operator');
  });

  it('states the frequency and the countable target', () => {
    expect(requirementMeta(requirement())).toBe('Annual · 24 hours');
  });

  it('states the type when there is no countable target', () => {
    expect(requirementMeta(requirement({ requirement_type: 'certification', target: null, target_unit: null }))).toBe(
      'Annual · certification'
    );
  });

  it('states an attendance share as a percentage of sessions', () => {
    expect(
      requirementMeta(
        requirement({ requirement_type: 'session_attendance', target: 60, target_unit: 'percent_of_sessions' })
      )
    ).toBe('Annual · 60% of sessions');
  });

  it('is empty for an unknown requirement', () => {
    expect(requirementMeta(undefined)).toBe('');
  });

  // Stored as "biannual" for a two-year cycle, which reads as twice a year.
  it('says a two-year cycle in words', () => {
    expect(requirementMeta(requirement({ frequency: 'biannual' }))).toBe('Every 2 years · 24 hours');
  });

  it('keeps a quarter hour of the target', () => {
    expect(requirementMeta(requirement({ target: 2.25 }))).toBe('Annual · 2.25 hours');
  });

  it('counts one shift as a shift', () => {
    expect(requirementMeta(requirement({ requirement_type: 'shifts', target: 1, target_unit: 'shifts' }))).toBe(
      'Annual · 1 shift'
    );
  });
});

describe('attendance progress', () => {
  it('counts sessions, singular for one', () => {
    const one = evaluateCell(
      cell({ status: 'completed', progress_current: 1, progress_required: 1, progress_unit: 'sessions' }),
      requirement({ requirement_type: 'session_attendance', target: 60, target_unit: 'percent_of_sessions' }),
      AS_OF
    );
    const several = evaluateCell(
      cell({ status: 'in_progress', progress_current: 2, progress_required: 3, progress_unit: 'sessions' }),
      requirement({ requirement_type: 'session_attendance', target: 60, target_unit: 'percent_of_sessions' }),
      AS_OF
    );
    expect(one.progressLabel).toBe('1 of 1 session');
    expect(several.progressLabel).toBe('2 of 3 sessions');
  });
});

describe('an existing member inside a catch-up period', () => {
  const reqs = new Map([['r1', requirement()]]);
  const catchUp = cell({ requirement_id: 'r2', status: 'catch_up', catch_up_deadline: '2026-12-31' });

  it('reads as catching up with the deadline, not as missing', () => {
    const evaluated = evaluateCell(catchUp, undefined, AS_OF);
    expect(evaluated.tone).toBe(CellTone.CATCH_UP);
    expect(evaluated.dateLabel).toBe('Due by Dec 31, 2026');
    expect(isMetTone(evaluated.tone)).toBe(false);
    expect(isGradedTone(evaluated.tone)).toBe(false);
  });

  it('counts neither met nor open, matching the backend tally', () => {
    const result = evaluateMember(
      member({ requirements: [cell({ requirement_id: 'r1', status: 'completed' }), catchUp] }),
      reqs,
      AS_OF
    );
    expect(result.met).toBe(1);
    expect(result.total).toBe(1);
    expect(result.open).toBe(0);
    expect(result.pct).toBe(100);
  });

  it('keeps the member off the requirement’s behind list and out of its denominator', () => {
    const veteran = evaluateMember(member({ user_id: 'u1', requirements: [catchUp] }), reqs, AS_OF);
    const recruit = evaluateMember(
      member({
        user_id: 'u2',
        member_name: 'Recruit, Ada',
        requirements: [cell({ requirement_id: 'r2', status: 'not_started' })],
      }),
      reqs,
      AS_OF
    );
    const [rollup] = rollUpRequirements([veteran, recruit], [requirement({ id: 'r2' })]);
    expect(rollup?.total).toBe(1);
    expect(rollup?.behind.map((m) => m.member.user_id)).toEqual(['u2']);
  });
});

// Owner decision 2026-12-01: excused from every session or month of the
// period counts as met, but is shown as "Excused", never as met.
describe('a requirement excused for the whole period', () => {
  const excused = cell({
    requirement_id: 'r3',
    status: 'completed',
    excused: true,
    progress_current: 0,
    progress_required: 2,
    progress_unit: 'hours',
  });

  it('reads excused, not met, and counts as met', () => {
    const evaluated = evaluateCell(excused, undefined, AS_OF);
    expect(evaluated.tone).toBe(CellTone.EXCUSED);
    expect(evaluated.progressLabel).toBe('Excused for the whole period');
    expect(isMetTone(evaluated.tone)).toBe(true);
    expect(isGradedTone(evaluated.tone)).toBe(true);
  });

  it('a met cell without the flag stays met', () => {
    expect(evaluateCell({ ...excused, excused: false }, undefined, AS_OF).tone).toBe(CellTone.MET);
  });
});

// Workflow review W80-9: the backend reports "not_applicable" for a
// session-attendance requirement no session of which has been held yet.
describe('a session-attendance requirement with no session held yet', () => {
  const reqs = new Map([['r1', requirement()]]);
  const notYetHeld = cell({
    requirement_id: 'r2',
    status: 'not_applicable',
    progress_current: 0,
    progress_required: 0,
    progress_unit: 'sessions',
  });

  it('says no session has been held, not met and not missing', () => {
    const evaluated = evaluateCell(notYetHeld, undefined, AS_OF);
    expect(evaluated.tone).toBe(CellTone.NOT_YET_HELD);
    expect(evaluated.progressLabel).toBe('No sessions held yet');
    expect(isMetTone(evaluated.tone)).toBe(false);
    expect(isGradedTone(evaluated.tone)).toBe(false);
  });

  it('counts neither met nor open, matching the backend tally', () => {
    const result = evaluateMember(
      member({ requirements: [cell({ requirement_id: 'r1', status: 'completed' }), notYetHeld] }),
      reqs,
      AS_OF
    );
    expect(result.met).toBe(1);
    expect(result.total).toBe(1);
    expect(result.open).toBe(0);
  });
});

describe('a Chief override', () => {
  it('says the override, not the count, met the requirement', () => {
    const overridden = evaluateCell(
      cell({
        status: 'completed',
        overridden: true,
        progress_current: 1,
        progress_required: 3,
        progress_unit: 'sessions',
      }),
      requirement({ requirement_type: 'session_attendance', target: 60, target_unit: 'percent_of_sessions' }),
      AS_OF
    );
    const counted = evaluateCell(cell({ status: 'completed' }), requirement(), AS_OF);
    expect(overridden.overrideNote).toBe("Met by the Chief's override");
    expect(overridden.progressLabel).toBe('1 of 3 sessions');
    expect(counted.overrideNote).toBeNull();
  });
});

describe('an hours total graded on the quarter hour', () => {
  // The backend grades an hours total on its quarter-hour rounding (owner
  // decision 2026-12-12), so the cell must print that figure: two members
  // reading "7.9 of 8" with opposite results is the contradiction it avoids.
  it('prints the rounded total a met cell was graded on, with a full bar', () => {
    const result = evaluateCell(
      cell({ status: 'completed', progress_current: 7.9, progress_required: 8, progress_unit: 'hours' }),
      requirement({ target: 8 }),
      AS_OF
    );
    expect(result.progressLabel).toBe('8 of 8 hours');
    expect(result.pct).toBe(100);
  });

  it('prints the rounded total a short cell fell short on', () => {
    const result = evaluateCell(
      cell({ status: 'in_progress', progress_current: 7.85, progress_required: 8, progress_unit: 'hours' }),
      requirement({ target: 8 }),
      AS_OF
    );
    expect(result.progressLabel).toBe('7.75 of 8 hours');
    expect(result.pct).toBe(97);
  });

  it('keeps a met total beside an off-quarter prorated target', () => {
    const exact = evaluateCell(
      cell({ status: 'completed', progress_current: 2.25, progress_required: 2.25, progress_unit: 'hours' }),
      requirement({ target: 3 }),
      AS_OF
    );
    expect(exact.progressLabel).toBe('2.25 of 2.25 hours');
    const recorded = evaluateCell(
      cell({ status: 'completed', progress_current: 1.83, progress_required: 1.83, progress_unit: 'hours' }),
      requirement({ target: 2 }),
      AS_OF
    );
    expect(recorded.progressLabel).toBe('1.83 of 1.83 hours');
    expect(recorded.pct).toBe(100);
  });

  it('leaves a count that is not hours as it is', () => {
    const result = evaluateCell(
      cell({ status: 'in_progress', progress_current: 3, progress_required: 4, progress_unit: 'shifts' }),
      requirement({ requirement_type: 'shifts', target: 4, target_unit: 'shifts' }),
      AS_OF
    );
    expect(result.progressLabel).toBe('3 of 4 shifts');
    expect(result.pct).toBe(75);
  });
});

describe('an hours requirement with a monthly average', () => {
  const hours = (overrides: Partial<ComplianceMatrixCell> = {}) =>
    cell({
      status: 'completed',
      progress_current: 108.5,
      progress_required: 72,
      progress_unit: 'hours',
      monthly_average: 9.04,
      monthly_needed: 6,
      ...overrides,
    });

  it('leads with the average and keeps the total underneath', () => {
    const result = evaluateCell(hours(), requirement(), AS_OF);
    expect(result.progressLabel).toBe('9/6 hrs/mo avg');
    expect(result.progressSpoken).toBe('Averaging 9 hours a month of 6 needed');
    expect(result.totalLabel).toBe('108.5 of 72 hours total');
  });

  it('still takes the tone and the bar from the total', () => {
    // Behind pace, but the total is met: the server graded it completed.
    const result = evaluateCell(hours({ monthly_average: 2.5 }), requirement(), AS_OF);
    expect(result.tone).toBe(CellTone.MET);
    expect(result.pct).toBe(100);
    expect(result.progressLabel).toBe('2.5/6 hrs/mo avg');
  });

  it('keeps the total as the label when the server sends no average', () => {
    const result = evaluateCell(hours({ monthly_average: null }), requirement(), AS_OF);
    expect(result.progressLabel).toBe('108.5 of 72 hours');
    expect(result.progressSpoken).toBeNull();
    expect(result.totalLabel).toBeNull();
  });
});

describe('a certification requirement', () => {
  const certification = requirement({ requirement_type: 'certification', target: null, target_unit: null });

  it('reads as on file with its expiry, as My Training does', () => {
    const result = evaluateCell(cell({ expiry_date: dateOffset(300) }), certification, AS_OF);
    expect(result.progressLabel).toBe('On file');
    expect(result.dateLabel).toMatch(/^\(Expires [A-Z][a-z]{2} \d{1,2}, \d{4}\)$/);
    expect(result.tone).toBe(CellTone.MET);
  });

  it('keeps the renewal warning tone while reading as on file', () => {
    const result = evaluateCell(cell({ expiry_date: dateOffset(20) }), certification, AS_OF);
    expect(result.progressLabel).toBe('On file');
    expect(result.tone).toBe(CellTone.SOON);
  });

  it('says when a lapsed certificate expired', () => {
    const result = evaluateCell(cell({ status: 'expired', expiry_date: '2026-03-14' }), certification, AS_OF);
    expect(result.progressLabel).toBe('Expired');
    expect(result.dateLabel).toBe('(Mar 14, 2026)');
  });

  it('reads as not recorded with no date, not the frequency window', () => {
    const result = evaluateCell(
      cell({ status: 'not_started', window_start: '2024-12-01', window_end: '2026-11-20' }),
      certification,
      AS_OF
    );
    expect(result.progressLabel).toBe('Not recorded');
    expect(result.dateLabel).toBe('');
  });

  it('leaves a catch-up cell its deadline', () => {
    const result = evaluateCell(cell({ status: 'catch_up', catch_up_deadline: '2027-01-31' }), certification, AS_OF);
    expect(result.dateLabel).toBe('Due by Jan 31, 2027');
  });

  it('leaves other pass/fail requirements their existing wording', () => {
    const result = evaluateCell(
      cell({ status: 'not_started' }),
      requirement({ requirement_type: 'skills_evaluation', target: null }),
      AS_OF
    );
    expect(result.progressLabel).toBe('Nothing recorded');
  });
});
