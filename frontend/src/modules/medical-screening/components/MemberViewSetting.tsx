/**
 * What members see about their own screenings (owner decision 2026-12-14).
 *
 * The department chooses one of three levels; the backend enforces it on
 * every member-facing read, so this only stores the choice.
 */

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { medicalScreeningService } from '../services/api';
import { MEMBER_VIEW_OPTIONS } from '../types';
import type { MemberView } from '../types';

interface MemberViewSettingProps {
  /** Without medical_screening.manage the choice is shown but not editable. */
  canManage: boolean;
}

export const MemberViewSetting: React.FC<MemberViewSettingProps> = ({ canManage }) => {
  const [saved, setSaved] = useState<MemberView | null>(null);
  const [selected, setSelected] = useState<MemberView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    medicalScreeningService
      .getSettings()
      .then((settings) => {
        if (cancelled) return;
        setSaved(settings.member_view);
        setSelected(settings.member_view);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Could not load this setting'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      const result = await medicalScreeningService.updateSettings({ member_view: selected });
      setSaved(result.member_view);
      setSelected(result.member_view);
      toast.success('Saved what members see');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save this setting'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card mb-6 p-4 sm:p-6" aria-labelledby="member-view-heading">
      <h2 id="member-view-heading" className="text-theme-text-primary text-base font-semibold">
        What members see about their own screenings
      </h2>
      <p className="text-theme-text-muted mt-1 text-sm">
        Applies to each member's dashboard and physicals page. It never shows one member anything about another.
      </p>

      {loadError ? (
        <p role="alert" className="alert-danger text-theme-text-primary mt-4 text-sm">
          {loadError}
        </p>
      ) : !selected ? (
        <div className="mt-4" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" aria-label="Loading" />
        </div>
      ) : (
        <>
          <fieldset className="mt-4 space-y-3" disabled={!canManage || saving}>
            <legend className="sr-only">What members see</legend>
            {MEMBER_VIEW_OPTIONS.map((option) => {
              const id = `member-view-${option.value}`;
              return (
                <label key={option.value} htmlFor={id} className="flex items-start gap-3">
                  <input
                    id={id}
                    type="radio"
                    name="member-view"
                    value={option.value}
                    checked={selected === option.value}
                    onChange={() => setSelected(option.value)}
                    className="border-theme-surface-border focus:ring-theme-focus-ring mt-1 text-red-700 dark:text-red-500"
                  />
                  <span>
                    <span className="text-theme-text-primary block text-sm font-medium">{option.label}</span>
                    <span className="text-theme-text-muted block text-xs">{option.description}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {canManage && (
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving || selected === saved}
                className="btn-primary text-sm font-medium disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};
