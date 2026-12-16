/**
 * Turns the flat reporting-lines response into the chart's tree.
 *
 * The server decides who reports to whom today, which supervisors no longer
 * count and who sits on a loop (`MemberSupervisorService.reporting_lines`);
 * this only arranges that answer for display and decides nothing itself
 * (CLAUDE.md pitfall #29).
 */

import type { ReportingLineMember } from '../../../types/user';

export interface ReportingNode {
  member: ReportingLineMember;
  reports: ReportingNode[];
  /** Everyone below this member, at any depth. */
  teamSize: number;
}

export interface ReportingTree {
  /** The top of each line: no supervisor today, at least one report. */
  lines: ReportingNode[];
  /**
   * Members on a loop recorded before loops were refused. A loop has no top,
   * so each of its members heads a branch of their own here, holding the
   * reports who are not on the loop with them.
   */
  loops: ReportingNode[];
  /** No supervisor today and nobody reporting to them. */
  outside: ReportingLineMember[];
  /** Today's assignment names someone who is no longer a current member. */
  formerSupervisor: ReportingLineMember[];
}

export const buildReportingTree = (members: ReportingLineMember[]): ReportingTree => {
  const reportsOf = new Map<string, ReportingLineMember[]>();
  for (const member of members) {
    if (!member.supervisor_id) continue;
    const list = reportsOf.get(member.supervisor_id) ?? [];
    list.push(member);
    reportsOf.set(member.supervisor_id, list);
  }

  // `seen` guards the walk: the server already lifts loop members out, so a
  // repeat would mean an unexpected cycle, and drawing it once beats hanging.
  const build = (member: ReportingLineMember, seen: Set<string>): ReportingNode => {
    seen.add(member.id);
    const reports = (reportsOf.get(member.id) ?? [])
      .filter((report) => !report.in_loop && !seen.has(report.id))
      .map((report) => build(report, seen));
    const teamSize = reports.reduce((total, node) => total + 1 + node.teamSize, 0);
    return { member, reports, teamSize };
  };

  const lines: ReportingNode[] = [];
  const loops: ReportingNode[] = [];
  const outside: ReportingLineMember[] = [];
  for (const member of members) {
    if (member.in_loop) {
      loops.push(build(member, new Set()));
    } else if (!member.supervisor_id) {
      if (reportsOf.has(member.id)) lines.push(build(member, new Set()));
      else outside.push(member);
    }
  }

  return {
    lines,
    loops,
    outside,
    formerSupervisor: members.filter((member) => member.supervisor_not_current),
  };
};
