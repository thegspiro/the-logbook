/**
 * Suspension — what a suspension stops a member from doing.
 *
 * Three switches, each off by default, and off is what a suspension has always
 * meant here: no sign-in, no training or events, no shifts. A department turns
 * one on to let a suspended member keep that part of their membership.
 *
 * Signing in does not restore an officer's powers. While suspended, a member
 * who may sign in sees their own profile, training, schedule, documents and
 * finance requests, and nothing their positions or rank would otherwise grant — the description
 * below says so, because an officer turning the switch on is deciding exactly
 * that.
 *
 * Writes its own endpoint (`PATCH /organization/settings/suspension`) with all
 * three switches every time, for the same reason Contact Visibility does: two
 * screens showing the section cannot revert each other's other keys.
 */

import React, { useEffect, useRef, useState } from 'react';
import { organizationService } from '../../../../services/userServices';
import type { SuspensionSettings } from '../../../../types/user';
import { SettingsPanelHead } from '../../../../components/settings/SettingsPanelHead';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';

const DEFAULTS: SuspensionSettings = {
  may_sign_in: false,
  may_attend_events: false,
  may_work_shifts: false,
};

const SWITCHES: { key: keyof SuspensionSettings; label: string; description: string }[] = [
  {
    key: 'may_sign_in',
    label: 'Suspended members may sign in',
    description:
      'They can see their own profile, training, schedule, documents and finance requests. Permissions from their positions and rank do not apply until the suspension ends.',
  },
  {
    key: 'may_attend_events',
    label: 'Suspended members may attend training and events',
    description: 'They can RSVP, be added by an officer and check in. When off, they can still decline.',
  },
  {
    key: 'may_work_shifts',
    label: 'Suspended members may be scheduled for shifts',
    description: 'They can sign up for, be assigned to and trade shifts as any member can.',
  },
];

interface Props {
  /** The page's autosave; see ContactVisibilitySection for why it is not our own. */
  save: (saver: () => Promise<unknown>) => void;
}

const SuspensionSection: React.FC<Props> = ({ save }) => {
  const [settings, setSettings] = useState<SuspensionSettings>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  // Every switch reads off before the load lands, which is also what a
  // department that never changed them sees, so a failed load is said aloud.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ref = useRef<SuspensionSettings>(DEFAULTS);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const data = await organizationService.getSettings();
        if (cancelled) return;
        const loaded = { ...DEFAULTS, ...(data.suspension ?? {}) };
        setSettings(loaded);
        ref.current = loaded;
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const toggle = (key: keyof SuspensionSettings) => {
    const next = { ...ref.current, [key]: !ref.current[key] };
    ref.current = next;
    setSettings(next);
    // `ref.current`, not `next`: the page's retry re-runs every failed saver,
    // and one holding this click's values would undo any later change.
    save(() => organizationService.updateSuspensionSettings(ref.current));
  };

  const head = (
    <SettingsPanelHead
      title="Suspension"
      description="What a suspended member may still do. Everything is blocked unless you allow it here."
    />
  );

  if (failed) {
    return (
      <div>
        {head}
        <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span className="min-w-0 flex-1">
            These settings did not load. Retry to see what your department has chosen.
          </span>
          <button
            type="button"
            className="mobile-touch-target px-2 font-semibold underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {head}
      <div className="space-y-3" aria-busy={loading}>
        {SWITCHES.map((entry) => (
          <div
            key={entry.key}
            className="border-theme-surface-border flex items-center justify-between gap-4 border-b py-3 last:border-b-0"
          >
            <div className="min-w-0">
              <p className="text-theme-text-primary text-sm font-medium">{entry.label}</p>
              <p className="text-theme-text-muted text-xs">{entry.description}</p>
            </div>
            <Toggle
              label={entry.label}
              checked={settings[entry.key]}
              disabled={loading}
              onChange={() => toggle(entry.key)}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

export default SuspensionSection;
