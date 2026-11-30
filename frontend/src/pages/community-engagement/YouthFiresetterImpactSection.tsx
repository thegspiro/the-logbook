/**
 * Juvenile firesetter intervention on Outreach Impact: referrals, sessions and
 * cases closed in the page's period. Counts only, by owner decision
 * (2026-11-29) — the cases themselves sit behind youth_firesetter.manage, and
 * the link to them is offered only to a holder.
 *
 * The caller draws it only when hasYouthFiresetterWork says there is any.
 */

import React from 'react';
import { Link } from 'react-router';
import { Flame } from 'lucide-react';
import type { YouthFiresetterImpact } from '../../services/communicationsServices';
import { useAuthStore } from '../../stores/authStore';
import { formatNumber } from '../../utils/dateFormatting';
import { ChangeBadge } from './ChangeBadge';
import { describeChange } from './communityEngagement';
import { YOUTH_FIRESETTER_ROWS } from './youthFiresetterImpact';

interface YouthFiresetterImpactSectionProps {
  impact: YouthFiresetterImpact;
  against: string | null;
}

const YouthFiresetterImpactSection: React.FC<YouthFiresetterImpactSectionProps> = ({ impact, against }) => {
  const user = useAuthStore((s) => s.user);
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const canSeeCases = Boolean(user) && checkPermission('youth_firesetter.manage');
  return (
    <section className="card mb-5 p-4" aria-labelledby="ce-yfs-heading">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="ce-yfs-heading" className="text-theme-text-primary flex items-center gap-2 text-sm font-semibold">
            <Flame className="h-4 w-4 text-red-700 dark:text-red-400" aria-hidden="true" />
            Juvenile firesetter intervention
          </h3>
          <p className="text-theme-text-muted mt-0.5 text-xs">Counts only: the cases concern children.</p>
        </div>
        {canSeeCases && (
          <Link to="/events/youth-firesetter" className="btn-secondary btn-sm">
            Cases
          </Link>
        )}
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        {YOUTH_FIRESETTER_ROWS.map(({ key, label }) => (
          <div key={key} className="card-secondary p-3">
            <dt className="text-theme-text-muted text-xs font-semibold tracking-wider uppercase">{label}</dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="text-theme-text-primary text-xl font-bold tabular-nums">
                {formatNumber(impact.current[key])}
              </span>
              <ChangeBadge
                change={describeChange(impact.current[key], impact.previous ? impact.previous[key] : null)}
                against={against}
              />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

export default YouthFiresetterImpactSection;
