import { describe, it, expect } from 'vitest';
import type { ReportingLineMember } from '../../../types/user';
import { buildReportingTree } from './reportingTree';

const m = (id: string, supervisor_id: string | null = null, extra: Partial<ReportingLineMember> = {}) =>
  ({
    id,
    name: id,
    rank: null,
    station: null,
    membership_number: null,
    supervisor_id,
    supervised_since: supervisor_id ? '2026-12-01' : null,
    supervisor_not_current: false,
    in_loop: false,
    ...extra,
  }) satisfies ReportingLineMember;

describe('buildReportingTree', () => {
  it('nests reports under their supervisor and counts the whole team', () => {
    const tree = buildReportingTree([m('captain', 'chief'), m('chief'), m('ff1', 'captain'), m('ff2', 'captain')]);
    expect(tree.lines).toHaveLength(1);
    const chief = tree.lines[0];
    expect(chief?.member.id).toBe('chief');
    expect(chief?.teamSize).toBe(3);
    expect(chief?.reports.map((n) => n.member.id)).toEqual(['captain']);
    expect(chief?.reports[0]?.reports.map((n) => n.member.id)).toEqual(['ff1', 'ff2']);
    expect(tree.outside).toEqual([]);
    expect(tree.loops).toEqual([]);
  });

  it('puts a member with neither supervisor nor reports outside every line', () => {
    const tree = buildReportingTree([m('chief'), m('ff', 'chief'), m('loner')]);
    expect(tree.lines.map((n) => n.member.id)).toEqual(['chief']);
    expect(tree.outside.map((x) => x.id)).toEqual(['loner']);
  });

  it('lists members whose supervisor is no longer current, wherever they sit', () => {
    const orphanWithCrew = m('lt', null, { supervisor_not_current: true });
    const orphanAlone = m('ff', null, { supervisor_not_current: true });
    const tree = buildReportingTree([orphanWithCrew, orphanAlone, m('ff2', 'lt')]);
    expect(tree.formerSupervisor.map((x) => x.id)).toEqual(['lt', 'ff']);
    expect(tree.lines.map((n) => n.member.id)).toEqual(['lt']);
    expect(tree.outside.map((x) => x.id)).toEqual(['ff']);
  });

  it('gives each loop member a branch of their own without its loop-mates', () => {
    const tree = buildReportingTree([
      m('a', 'b', { in_loop: true }),
      m('b', 'a', { in_loop: true }),
      m('c', 'a'),
      m('d', 'c'),
    ]);
    expect(tree.lines).toEqual([]);
    expect(tree.loops.map((n) => n.member.id)).toEqual(['a', 'b']);
    const a = tree.loops[0];
    expect(a?.reports.map((n) => n.member.id)).toEqual(['c']);
    expect(a?.teamSize).toBe(2);
    expect(tree.loops[1]?.reports).toEqual([]);
  });

  it('draws an unexpected cycle once rather than recursing forever', () => {
    // The server lifts loop members out; this proves the walk survives if it did not.
    const tree = buildReportingTree([m('top'), m('x', 'top'), m('y', 'x'), m('top2', 'y')]);
    expect(tree.lines[0]?.teamSize).toBe(3);
  });
});
