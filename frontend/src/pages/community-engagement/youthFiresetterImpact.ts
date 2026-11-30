/**
 * The juvenile firesetter counts as Outreach Impact and its print page show
 * them: counts only (owner decision, 2026-11-29).
 */

import type { YouthFiresetterCounts, YouthFiresetterImpact } from '../../services/communicationsServices';

export const YOUTH_FIRESETTER_ROWS: { key: keyof YouthFiresetterCounts; label: string }[] = [
  { key: 'referrals', label: 'Children referred' },
  { key: 'sessions', label: 'Sessions held' },
  { key: 'closed', label: 'Cases closed' },
];

/**
 * Whether there is anything to show for the period or the one before it, so a
 * department that does not run the programme is not shown a row of zeros.
 */
export const hasYouthFiresetterWork = (impact: YouthFiresetterImpact | null | undefined): boolean =>
  Boolean(
    impact && YOUTH_FIRESETTER_ROWS.some(({ key }) => impact.current[key] > 0 || (impact.previous?.[key] ?? 0) > 0)
  );
