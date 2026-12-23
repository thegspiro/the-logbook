/**
 * Platoon Selector
 *
 * Declares the platoons (A/B/C/D) a rotation pattern covers. The backend
 * offsets each platoon within the cycle and staffs each generated shift with
 * the members of whichever platoon is on duty.
 *
 * Membership itself is a per-member attribute (set on the member's profile),
 * not stored on the pattern — so this control only picks how many platoons the
 * rotation uses and shows how many members are currently assigned to each.
 */

import React, { useId } from 'react';
import { Users } from 'lucide-react';
import { rotationCoverage } from '../../modules/scheduling/utils/rotationCoverage';

interface MemberOption {
  id: string;
  label: string;
  platoon?: string | undefined;
}

interface PlatoonSelectorProps {
  members: MemberOption[];
  platoons: string[];
  onPlatoonsChange: (platoons: string[]) => void;
  /** The rotation being built, one entry per day: off, on, day or night. */
  cycle: readonly string[];
}

const PLATOON_NAMES = ['A', 'B', 'C', 'D'];
const PLATOON_COUNT_OPTIONS = [2, 3, 4];

const selectCls = 'form-input px-2 py-1.5 text-xs focus:ring-violet-500';

export const PlatoonSelector: React.FC<PlatoonSelectorProps> = ({ members, platoons, onPlatoonsChange, cycle }) => {
  const countId = useId();
  const coverage = rotationCoverage(cycle, platoons.length);
  const countForPlatoon = (p: string): number => members.filter((m) => m.platoon === p).length;
  const unassignedCount = members.filter((m) => !m.platoon).length;

  return (
    <div className="space-y-3 border-t border-violet-500/10 pt-4">
      <div className="flex items-center justify-between">
        <h5 className="text-theme-text-secondary flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase">
          <Users className="h-3.5 w-3.5" /> Platoons
        </h5>
        <div className="flex items-center gap-1.5">
          <label htmlFor={countId} className="text-theme-text-muted text-xs">
            Number of platoons
          </label>
          <select
            id={countId}
            value={platoons.length || 3}
            onChange={(e) => onPlatoonsChange(PLATOON_NAMES.slice(0, parseInt(e.target.value, 10)))}
            className={selectCls}
          >
            {PLATOON_COUNT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-theme-text-muted text-[11px]">
        Each platoon runs the same cycle, started a few days apart. Members are assigned to a platoon on their profile
        (Members &rarr; edit member); generated shifts are staffed from current platoon membership.
      </p>

      {coverage && coverage.fewest === 1 && coverage.most === 1 && (
        <p className="text-theme-text-muted text-[11px]">Exactly one platoon is on duty for each shift.</p>
      )}
      {coverage && (coverage.fewest !== 1 || coverage.most !== 1) && (
        <p className="alert-warning text-xs" role="status">
          {platoons.length} platoons do not divide this cycle evenly:{' '}
          {[
            coverage.fewest === 0 ? 'some shifts have no platoon on duty and are not created' : '',
            coverage.most > 1 ? `some shifts have ${coverage.most} platoons on duty together` : '',
          ]
            .filter(Boolean)
            .join(', and ')}
          . Change the number of platoons or the cycle for one platoon per shift.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {platoons.map((p) => {
          const count = countForPlatoon(p);
          return (
            <span
              key={p}
              className={`rounded-full border px-2 py-0.5 text-[11px] ${
                count > 0
                  ? 'text-theme-text-secondary border-violet-500/20 bg-violet-500/10'
                  : 'border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-400'
              }`}
            >
              Platoon {p}: {count} member{count === 1 ? '' : 's'}
            </span>
          );
        })}
        {unassignedCount > 0 && (
          <span className="border-theme-surface-border text-theme-text-muted rounded-full border px-2 py-0.5 text-[11px]">
            {unassignedCount} unassigned
          </span>
        )}
      </div>

      {platoons.every((p) => countForPlatoon(p) === 0) && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">
          No members are assigned to these platoons yet — shifts will be created but left unstaffed until members are
          given a platoon on their profile.
        </p>
      )}
    </div>
  );
};
