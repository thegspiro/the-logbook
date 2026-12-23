/**
 * Eligibility Settings Card
 *
 * Configures which membership types are excluded from self-service shift
 * signup and which positions are open to all eligible members.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Shield, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';

import { MEMBERSHIP_TYPE_LABELS, MembershipType } from '../../../constants/enums';
import { useMembershipTierOptions } from '../../../hooks/useMembershipTierOptions';
import { canonicalMemberStatus, isBuiltinStatus } from '../../../utils/membership';
import { getErrorMessage } from '../../../utils/errorHandling';
import { schedulingService } from '../services/api';
import { ensureShiftSettingsLoaded } from '../services/shiftSettingsApi';
import type { PositionOption } from '../types/shiftSettings';
import { positionLabel, rankEligibleSeatOptions } from '../utils/positionLabels';

const ALL_MEMBERSHIP_TYPES = Object.values(MembershipType);

/**
 * The seats this card can open to everyone: the same grantable set the rank
 * editor offers, the department's own seats included, plus any seat already
 * open that is no longer among them — otherwise a retired seat stays open with
 * no button to close it.
 */
const openSeatChoices = (seatOptions: PositionOption[], openPositions: string[]): PositionOption[] => {
  const choices = [...seatOptions];
  for (const held of openPositions) {
    if (!choices.some((choice) => choice.value === held)) {
      choices.push({ value: held, label: positionLabel(held) });
    }
  }
  return choices;
};

export const EligibilitySettingsCard: React.FC = () => {
  const [excludedTypes, setExcludedTypes] = useState<string[]>([]);
  const [openPositions, setOpenPositions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  // Save writes both lists whole. After a failed load they are empty here, not
  // in the department's settings, so nothing is offered to save.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Seeded with what the settings cache holds now, then refreshed once the
  // department's own seats have landed — the same pattern as useRankEditor.
  const [seatOptions, setSeatOptions] = useState<PositionOption[]>(() => rankEligibleSeatOptions());
  // The exclusion list is keyed on the legacy `membership_type`, which for an
  // operational member on a department tier is the tier id itself (`senior`).
  // So the department's own tiers are offered beside the built-in words, and a
  // stored value neither list names is still shown so it can be switched off.
  const { tiers } = useMembershipTierOptions();
  const membershipTypeOptions: { value: string; label: string }[] = [
    ...ALL_MEMBERSHIP_TYPES.map((type) => ({ value: type, label: MEMBERSHIP_TYPE_LABELS[type] ?? type })),
    ...tiers
      .filter((tier) => !isBuiltinStatus(tier.id) && !(ALL_MEMBERSHIP_TYPES as string[]).includes(tier.id))
      .map((tier) => ({ value: canonicalMemberStatus(tier.id) ?? tier.id, label: tier.name })),
    ...excludedTypes
      .filter((stored) => !(ALL_MEMBERSHIP_TYPES as string[]).includes(stored) && !tiers.some((t) => t.id === stored))
      .map((stored) => ({ value: stored, label: stored })),
  ];

  useEffect(() => {
    let cancelled = false;
    void ensureShiftSettingsLoaded()
      .then(() => {
        if (!cancelled) setSeatOptions(rankEligibleSeatOptions());
      })
      .catch(() => {
        /* keep the built-ins */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchSettings = useCallback(() => {
    setLoading(true);
    schedulingService
      .getEligibilitySettings()
      .then((data) => {
        setExcludedTypes(data.excluded_membership_types);
        setOpenPositions(data.open_positions);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        setLoadError(getErrorMessage(err, 'Failed to load eligibility settings'));
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const handleSave = () => {
    setSaving(true);
    schedulingService
      .updateEligibilitySettings({
        excluded_membership_types: excludedTypes,
        open_positions: openPositions,
      })
      .then(() => {
        toast.success('Eligibility settings saved');
      })
      .catch((err: unknown) => {
        toast.error(getErrorMessage(err, 'Failed to save settings'));
      })
      .finally(() => setSaving(false));
  };

  const toggleExcludedType = (type: string) => {
    setExcludedTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
  };

  const toggleOpenPosition = (pos: string) => {
    setOpenPositions((prev) => (prev.includes(pos) ? prev.filter((p) => p !== pos) : [...prev, pos]));
  };

  if (loading) {
    return (
      <div className="card-secondary flex items-center justify-center px-4 py-12 sm:px-5">
        <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
        <p>The position eligibility settings could not be loaded. {loadError}</p>
        <button type="button" className="btn-secondary btn-sm" onClick={fetchSettings}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="card-secondary space-y-6 p-4 sm:p-5">
      <div>
        <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
          <Shield className="h-4 w-4" /> Position Eligibility
        </h3>
        <p className="text-theme-text-muted mt-1 text-sm">
          Choose which membership types can sign themselves up for shifts, and which positions any member can fill.
        </p>
      </div>

      {/* Excluded Membership Types */}
      <div>
        <h4 id="eligibility-excluded-types" className="text-theme-text-primary mb-2 text-sm font-medium">
          Excluded from Self-Signup
        </h4>
        <p className="text-theme-text-muted mb-3 text-xs">
          Members with these membership types cannot sign themselves up for shifts, and an officer cannot assign them
          either. The exception is a shift opened to all members.
        </p>
        <div role="group" aria-labelledby="eligibility-excluded-types" className="flex flex-wrap gap-2">
          {membershipTypeOptions.map(({ value: type, label }) => {
            const isExcluded = excludedTypes.includes(type);
            return (
              <button
                key={type}
                type="button"
                aria-pressed={isExcluded}
                onClick={() => toggleExcludedType(type)}
                className={`mobile-touch-target rounded-lg border px-3 text-sm transition-colors ${
                  isExcluded
                    ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400'
                    : 'bg-theme-surface-hover/50 border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Open Positions */}
      <div>
        <h4 id="eligibility-open-positions" className="text-theme-text-primary mb-2 text-sm font-medium">
          Open Positions
        </h4>
        <p className="text-theme-text-muted mb-3 text-xs">
          Any eligible member can sign up for the positions you select here, whatever their rank or training.
        </p>
        <div role="group" aria-labelledby="eligibility-open-positions" className="flex flex-wrap gap-2">
          {openSeatChoices(seatOptions, openPositions).map(({ value: pos, label }) => {
            const isOpen = openPositions.includes(pos);
            return (
              <button
                key={pos}
                type="button"
                aria-pressed={isOpen}
                onClick={() => toggleOpenPosition(pos)}
                className={`mobile-touch-target rounded-lg border px-3 text-sm transition-colors ${
                  isOpen
                    ? 'border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-400'
                    : 'bg-theme-surface-hover/50 border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Save */}
      <div className="flex justify-end">
        <button
          onClick={handleSave}
          disabled={saving}
          className="mobile-touch-target gap-2 rounded-lg bg-violet-700 px-5 text-sm font-medium text-white transition-colors hover:bg-violet-800 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save Eligibility Settings
        </button>
      </div>
    </div>
  );
};
