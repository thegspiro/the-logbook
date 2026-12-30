/**
 * Leaving Members — who gets the property return email when a member is dropped.
 *
 * The member always gets it. This section sets who is copied: the holders of
 * chosen positions, looked up when the email is sent so the copy follows the
 * post when it changes hands, and any fixed addresses.
 *
 * Positions are stored by slug, which is what the sender matches. A stored one
 * the department no longer has is left in place rather than dropped by an
 * unrelated save: the built-in defaults name every spelling of an office, and
 * a department holds one of them.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { roleService } from '../../../../services/api';
import { organizationService } from '../../../../services/userServices';
import type { Role } from '../../../../types/role';
import type { MemberDropNotificationSettings } from '../../../../types/user';
import { SettingsPanelHead } from '../../../../components/settings/SettingsPanelHead';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';

const PERSONAL_LABEL = 'Also send to the member’s personal email';

interface Props {
  /** The page's autosave; see ContactVisibilitySection for why it is not our own. */
  save: (saver: () => Promise<unknown>) => void;
}

const LeavingSection: React.FC<Props> = ({ save }) => {
  const [settings, setSettings] = useState<MemberDropNotificationSettings | null>(null);
  const [positions, setPositions] = useState<Role[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [newEmail, setNewEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const ref = useRef<MemberDropNotificationSettings | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void (async () => {
      // The position list needs its own permission, so its failure must not
      // take the rest of the section with it.
      const [stored, roles] = await Promise.allSettled([
        organizationService.getMemberDropNotifications(),
        roleService.getRoles(),
      ]);
      if (cancelled) return;
      if (stored.status === 'rejected') {
        setFailed(true);
        return;
      }
      ref.current = stored.value;
      setSettings(stored.value);
      setPositions(roles.status === 'fulfilled' ? [...roles.value].sort((a, b) => a.name.localeCompare(b.name)) : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const change = (patch: Partial<MemberDropNotificationSettings>) => {
    if (!ref.current) return;
    const next = { ...ref.current, ...patch };
    ref.current = next;
    setSettings(next);
    // Read when the save runs, not now: the page's retry re-runs every failed
    // saver, and one holding this change's values would undo a later one.
    save(() => organizationService.updateMemberDropNotifications(ref.current ?? next));
  };

  const togglePosition = (slug: string) => {
    const chosen = ref.current?.cc_roles ?? [];
    change({ cc_roles: chosen.includes(slug) ? chosen.filter((s) => s !== slug) : [...chosen, slug] });
  };

  const addEmail = (event: React.FormEvent) => {
    event.preventDefault();
    const address = newEmail.trim();
    const current = ref.current?.cc_emails ?? [];
    // Not a full check -- the server does that -- but enough that a name or a
    // half-typed address is caught beside the box rather than as a failed save.
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address)) {
      setEmailError('Enter one email address, such as records@example.com.');
      return;
    }
    if (current.some((e) => e.toLowerCase() === address.toLowerCase())) {
      setEmailError('That address is already on the list.');
      return;
    }
    setEmailError(null);
    setNewEmail('');
    change({ cc_emails: [...current, address] });
  };

  const head = (
    <SettingsPanelHead
      title="Leaving Members"
      description="Who receives the property return email when a member is dropped. The member always gets it at their account email."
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

  if (!settings) {
    return (
      <div>
        {head}
        <p className="text-theme-text-muted text-sm" role="status">
          Loading…
        </p>
      </div>
    );
  }

  return (
    <div>
      {head}
      <div className="space-y-6">
        <fieldset aria-describedby="leaving-positions-hint">
          <legend className="form-label">Copy these positions</legend>
          <p id="leaving-positions-hint" className="text-theme-text-muted mb-2 text-xs">
            Whoever holds a chosen position when the email is sent is copied on it.
          </p>
          {positions === null ? (
            <p className="text-theme-text-muted text-sm">
              The department&apos;s positions could not be loaded, so they cannot be changed here. The ones already
              chosen will keep being copied.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {positions.map((position) => (
                <label key={position.id} className="touch:min-h-11 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={settings.cc_roles.includes(position.slug)}
                    onChange={() => togglePosition(position.slug)}
                  />
                  <span className="text-theme-text-primary min-w-0">{position.name}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <div>
          <h3 className="form-label">Copy these addresses</h3>
          {settings.cc_emails.length > 0 && (
            <ul className="mb-2">
              {settings.cc_emails.map((address) => (
                <li key={address} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-theme-text-primary min-w-0 break-all">{address}</span>
                  <button
                    type="button"
                    className="btn-icon text-theme-text-muted hover:text-theme-text-primary shrink-0"
                    aria-label={`Remove ${address}`}
                    onClick={() => change({ cc_emails: (ref.current?.cc_emails ?? []).filter((e) => e !== address) })}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form className="flex flex-wrap items-start gap-2" onSubmit={addEmail} noValidate>
            <div className="min-w-0 flex-1 basis-56">
              <input
                autoComplete="off"
                spellCheck={false}
                type="email"
                className="form-input"
                aria-label="Email address to copy"
                aria-invalid={emailError !== null}
                aria-describedby={emailError ? 'leaving-email-error' : undefined}
                placeholder="records@example.com"
                value={newEmail}
                onChange={(e) => {
                  setNewEmail(e.target.value);
                  setEmailError(null);
                }}
              />
              {emailError && (
                <p id="leaving-email-error" role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                  {emailError}
                </p>
              )}
            </div>
            <button type="submit" className="btn-secondary" disabled={!newEmail.trim()}>
              Add address
            </button>
          </form>
        </div>

        <div className="border-theme-surface-border flex items-center justify-between gap-4 border-t py-3">
          <div className="min-w-0">
            <p className="text-theme-text-primary text-sm font-medium">{PERSONAL_LABEL}</p>
            <p className="text-theme-text-muted text-xs">
              Reaches a member whose department account is closed. Used when one is on their profile.
            </p>
          </div>
          <Toggle
            label={PERSONAL_LABEL}
            checked={settings.include_personal_email}
            onChange={() => change({ include_personal_email: !(ref.current?.include_personal_email ?? true) })}
          />
        </div>
      </div>
    </div>
  );
};

export default LeavingSection;
