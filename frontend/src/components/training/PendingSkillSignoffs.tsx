/**
 * Shift-report sign-offs waiting for one of the skill's named evaluators.
 *
 * A skill can name who may sign it off. A report filed by anyone else records
 * the skill as pending: it counts for nothing until a named evaluator answers
 * here. Renders nothing when nothing is waiting for this member, and nothing at
 * a shared station, where the server refuses the decision (station_areas.py).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useAuthStore } from '../../stores/authStore';
import { useTimezone } from '../../hooks/useTimezone';
import { skillEvaluationService } from '../../services/skillEvaluationService';
import type { PendingSkillSignoff } from '../../types/skillEvaluation';
import { formatDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';

export const PendingSkillSignoffs: React.FC = () => {
  const { confirm } = useConfirm();
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const tz = useTimezone();
  const [rows, setRows] = useState<PendingSkillSignoff[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await skillEvaluationService.listPendingSignoffs());
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Skill sign-offs waiting for an evaluator could not be loaded'));
    }
  }, []);

  useEffect(() => {
    if (!atStation) void load();
  }, [load, atStation]);

  const decide = async (row: PendingSkillSignoff, passed: boolean) => {
    if (!passed) {
      const ok = await confirm({
        title: 'Record as not met?',
        message: `${row.member_name}'s “${row.skill_name}” from this report will not count toward competency or their program. This cannot be undone.`,
        confirmLabel: 'Record not met',
        cancelLabel: 'Keep it waiting',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setDecidingId(row.id);
    try {
      await skillEvaluationService.decideSignoff(row.id, passed);
      toast.success(passed ? 'Skill signed off' : 'Recorded as not met');
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to record the sign-off'));
    } finally {
      setDecidingId(null);
    }
  };

  if (loadError) {
    return (
      <p role="alert" className="alert-warning text-sm">
        {loadError}
      </p>
    );
  }
  if (rows.length === 0) return null;

  return (
    <section className="card p-4" aria-labelledby="pending-signoffs-heading">
      <h3 id="pending-signoffs-heading" className="text-theme-text-primary font-semibold">
        Skill sign-offs waiting for an evaluator ({rows.length})
      </h3>
      <p className="text-theme-text-secondary text-sm">
        Recorded on a shift report by someone who is not one of the skill&apos;s evaluators. Each counts once an
        evaluator confirms it.
      </p>
      <ul className="divide-theme-surface-border mt-3 divide-y">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-theme-text-primary text-sm font-medium break-words">
                {row.skill_name}: {row.member_name}
              </p>
              <p className="text-theme-text-secondary text-xs">
                Recorded{row.recorded_by_name ? ` by ${row.recorded_by_name}` : ''}
                {row.recorded_at ? ` on ${formatDate(row.recorded_at, tz)}` : ''}
              </p>
              {row.notes && <p className="text-theme-text-secondary mt-1 text-sm break-words">{row.notes}</p>}
            </div>
            {row.can_sign ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary inline-flex items-center gap-2"
                  disabled={decidingId !== null}
                  onClick={() => void decide(row, false)}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  Not met
                </button>
                <button
                  type="button"
                  className="btn-primary inline-flex items-center gap-2"
                  disabled={decidingId !== null}
                  onClick={() => void decide(row, true)}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Sign off
                </button>
              </div>
            ) : (
              <span className="text-theme-text-secondary text-sm">Only a named evaluator can sign this off</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

export default PendingSkillSignoffs;
