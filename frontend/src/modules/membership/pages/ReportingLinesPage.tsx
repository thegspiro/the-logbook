/**
 * Reporting Lines — the org chart drawn from each member's Reports To.
 *
 * Owner decision 2026-12-15: build an org chart from the supervisor
 * assignments before 1.0. It is a picture of today's relationship, not a
 * second place to edit it: a line changes on the member's profile, where the
 * dates and the loop refusal live, and this page links there.
 *
 * Different from Governance → Organizational Chart, which leadership draws by
 * hand from seats and titles and publishes to every member. This one is read
 * straight from the assignments and is held to `members.manage`, the
 * permission that reads anyone else's supervisor on the profile.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, ChevronDown, ChevronRight, Network } from 'lucide-react';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import { EmptyState, SkeletonCard } from '../../../components/ux';
import { useRanks } from '../../../hooks/useRanks';
import { memberStatusService } from '../../../services/api';
import type { ReportingLineMember } from '../../../types/user';
import { formatCalendarDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { buildReportingTree, type ReportingNode } from '../utils/reportingTree';

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

type FormatRank = (code: string | null | undefined) => string;

// `rank` arrives as the stored code (`fire_chief`); the department's own
// wording comes from its rank ladder, as on every other page that shows one.
const MemberLine: React.FC<{ member: ReportingLineMember; formatRank: FormatRank; showSince?: boolean }> = ({
  member,
  formatRank,
  showSince = true,
}) => {
  const details = [formatRank(member.rank), member.station].filter(Boolean).join(' · ');
  return (
    <div className="min-w-0">
      <Link
        to={`/members/${member.id}`}
        className="text-theme-text-primary touch:min-h-11 inline-flex items-center font-medium break-words hover:underline"
      >
        {member.name}
      </Link>
      {(details || (showSince && member.supervised_since)) && (
        <p className="text-theme-text-muted text-xs">
          {details}
          {details && showSince && member.supervised_since ? ' · ' : ''}
          {showSince && member.supervised_since ? `since ${formatCalendarDate(member.supervised_since)}` : ''}
        </p>
      )}
    </div>
  );
};

interface BranchProps {
  node: ReportingNode;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  formatRank: FormatRank;
}

const Branch: React.FC<BranchProps> = ({ node, collapsed, onToggle, formatRank }) => {
  const isOpen = !collapsed.has(node.member.id);
  const listId = `reports-of-${node.member.id}`;
  return (
    <li>
      <div className="flex items-start gap-2 py-1.5">
        {node.reports.length > 0 ? (
          <button
            type="button"
            className="btn-icon text-theme-text-secondary shrink-0"
            aria-expanded={isOpen}
            aria-controls={listId}
            aria-label={`${isOpen ? 'Hide' : 'Show'} the ${plural(node.teamSize, 'member', 'members')} under ${node.member.name}`}
            onClick={() => onToggle(node.member.id)}
          >
            {isOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="btn-icon shrink-0" aria-hidden="true" />
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
          <MemberLine member={node.member} formatRank={formatRank} />
          {node.reports.length > 0 && (
            <span className="text-theme-text-secondary text-xs whitespace-nowrap">
              {plural(node.reports.length, 'direct report', 'direct reports')}
              {node.teamSize > node.reports.length ? ` · ${node.teamSize} in all` : ''}
            </span>
          )}
        </div>
      </div>
      {node.reports.length > 0 && isOpen && (
        <ul id={listId} className="border-theme-surface-border ms-5 border-l ps-3">
          {node.reports.map((child) => (
            <Branch
              key={child.member.id}
              node={child}
              collapsed={collapsed}
              onToggle={onToggle}
              formatRank={formatRank}
            />
          ))}
        </ul>
      )}
    </li>
  );
};

const ReportingLinesPage: React.FC = () => {
  // Inactive ranks included: a member can still hold a rank the department has
  // since retired from its ladder.
  const { formatRank } = useRanks(false);
  const [members, setMembers] = useState<ReportingLineMember[]>([]);
  const [asOf, setAsOf] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await memberStatusService.getReportingLines();
      setMembers(result.members);
      setAsOf(result.as_of);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'The reporting lines could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const tree = useMemo(() => buildReportingTree(members), [members]);
  const reportingCount = members.filter((m) => m.supervisor_id).length;

  const toggle = useCallback((id: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const renderBody = () => {
    if (loading) {
      return (
        <div className="space-y-3" aria-busy="true">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="alert-danger flex flex-wrap items-center gap-2" role="alert">
          <span className="min-w-0 flex-1 text-sm">{loadError}</span>
          <button type="button" className="btn-secondary mobile-touch-target px-3 text-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      );
    }
    // A department whose last supervisor has left has no line, but the members
    // they supervised still need the reassignment warning below.
    if (tree.lines.length === 0 && tree.loops.length === 0 && tree.formerSupervisor.length === 0) {
      return (
        <div className="card p-4 sm:p-6">
          <EmptyState
            icon={Network}
            title="No reporting lines yet"
            description="Set who a member reports to under Reports To on their profile, and the chart fills in here."
          />
        </div>
      );
    }
    return (
      <>
        {reportingCount > 0 && (
          <p className="text-theme-text-secondary text-sm">
            As of {formatCalendarDate(asOf)}: {plural(reportingCount, 'member reports', 'members report')} to someone,
            in {plural(tree.lines.length, 'line', 'lines')}.
          </p>
        )}

        {tree.formerSupervisor.length > 0 && (
          <section className="alert-warning" aria-labelledby="former-supervisor-heading">
            <h2 id="former-supervisor-heading" className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Reporting to someone who is no longer a current member
            </h2>
            <p className="mt-1 text-sm">
              Their Reports To still names that person, so they have no supervisor today. Choose a new one on each
              profile.
            </p>
            <ul className="mt-2 space-y-1">
              {tree.formerSupervisor.map((member) => (
                <li key={member.id}>
                  <MemberLine member={member} formatRank={formatRank} showSince={false} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {tree.loops.length > 0 && (
          <section className="alert-danger" aria-labelledby="loop-heading">
            <h2 id="loop-heading" className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Supervision loop
            </h2>
            <p className="mt-1 text-sm">
              These members report to each other, recorded before loops were refused, so the loop has no top. Change or
              end one of their Reports To assignments to break it.
            </p>
            <ul className="mt-2" aria-label="Members on a supervision loop">
              {tree.loops.map((node) => (
                <Branch
                  key={node.member.id}
                  node={node}
                  collapsed={collapsed}
                  onToggle={toggle}
                  formatRank={formatRank}
                />
              ))}
            </ul>
          </section>
        )}

        {tree.lines.length > 0 && (
          <section className="card p-4 sm:p-6" aria-labelledby="lines-heading">
            <h2 id="lines-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
              Reporting lines
            </h2>
            <ul aria-label="Reporting lines">
              {tree.lines.map((node) => (
                <Branch
                  key={node.member.id}
                  node={node}
                  collapsed={collapsed}
                  onToggle={toggle}
                  formatRank={formatRank}
                />
              ))}
            </ul>
          </section>
        )}

        {tree.outside.length > 0 && (
          <section className="card p-4 sm:p-6" aria-labelledby="outside-heading">
            <h2 id="outside-heading" className="text-theme-text-primary text-lg font-semibold">
              Not in a reporting line
            </h2>
            <p className="text-theme-text-muted mt-1 mb-3 text-sm">
              {plural(tree.outside.length, 'current member has', 'current members have')} no supervisor today and nobody
              reporting to them.
            </p>
            <ul className="card-grid [--card-grid-min:18rem]">
              {tree.outside.map((member) => (
                <li key={member.id}>
                  <MemberLine member={member} formatRank={formatRank} showSince={false} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminPageHeader
        title="Reporting Lines"
        description="Who reports to whom today, from each member's Reports To. Change a line on the member's profile."
      />
      {renderBody()}
    </div>
  );
};

export default ReportingLinesPage;
