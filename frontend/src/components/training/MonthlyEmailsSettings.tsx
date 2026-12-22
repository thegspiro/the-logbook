/**
 * The monthly training emails: the member summary, the training officer's
 * report and the chief's escalation, each sent on the 1st for the month
 * before (backend/app/services/monthly_training_emails.py).
 *
 * The section edits the `monthly_emails` setting, which the page saves with
 * the rest of the configuration. The "Required" checkbox is the member email
 * policy, a different setting with its own endpoint, but it is a draft like
 * everything else on the card: the page writes it on Save, so a box ticked
 * and then abandoned changes nothing.
 */

import React, { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import toast from 'react-hot-toast';
import { Send } from 'lucide-react';

import { complianceConfigService } from '../../services/trainingServices';
import type { MonthlyEmailsSettings as Settings, PositionEmailSettings } from '../../types/training';
import { getErrorMessage } from '../../utils/errorHandling';
import { reachesNobody } from './monthlyEmailsRecipients';
import type { PositionOption } from './monthlyEmailsRecipients';

const EXPIRING_MIN_DAYS = 1;
const EXPIRING_MAX_DAYS = 365;
const NOT_YOURS_TO_CHANGE = 'Changed on Member Emails & Texts by an administrator';
const NEEDS_TRAINING_MANAGE = 'Previewing this email needs training management access';

type CardKey = 'memberSummary' | 'officerReport' | 'chiefEscalation';

interface CardSpec {
  key: CardKey;
  title: string;
  description: string;
  /** The member email policy kind (EmailKind) this card's Required box sets. */
  emailKind: string;
  /** What the preview endpoint calls this email. */
  previewKind: 'member_summary' | 'officer_report' | 'chief_escalation';
  /** Lists members' compliance by name, so its preview needs training.manage. */
  namesMembers: boolean;
}

const CARDS: CardSpec[] = [
  {
    key: 'memberSummary',
    title: 'Member summary',
    description: 'Every member: their own requirements, progress, and anything lapsed or expiring soon.',
    emailKind: 'monthly_training_summary',
    previewKind: 'member_summary',
    namesMembers: false,
  },
  {
    key: 'officerReport',
    title: 'Training officer report',
    description:
      'Every member out of compliance at month end, how long they have been out, what expires before the next report, and who came back into compliance.',
    emailKind: 'training_officer_monthly_report',
    previewKind: 'officer_report',
    namesMembers: true,
  },
  {
    key: 'chiefEscalation',
    title: "Chief's escalation",
    description:
      "Members out of compliance on a requirement longer than that requirement's limit, and those who will pass it before the next email. Not sent in a month where nobody qualifies.",
    emailKind: 'chief_training_escalation',
    previewKind: 'chief_escalation',
    namesMembers: true,
  },
];

const CHIEF_KIND = 'chief_training_escalation';

export type { PositionOption } from './monthlyEmailsRecipients';

interface MonthlyEmailsSettingsProps {
  value: Settings;
  onChange: (next: Settings) => void;
  canEditRequired: boolean;
  /** training.manage: the backend refuses the officer and chief previews without it. */
  canPreviewNamedReports: boolean;
  /** The draft: which emails will be required once the page is saved. */
  requiredKinds: string[];
  onRequiredChange: (kind: string, required: boolean) => void;
  positions: PositionOption[];
  escalatingRequirements: { name: string; days: number }[];
}

/** "training_officer" -> "Training officer", for a stored key the list does not name. */
const labelForKey = (key: string): string => {
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
};

const PositionPicker: React.FC<{
  label: string;
  selected: string[];
  options: PositionOption[];
  onChange: (next: string[]) => void;
}> = ({ label, selected, options, onChange }) => {
  // A stored key that is not one of the department's positions (an office
  // key such as "chief", which the backend expands to every chief position)
  // is still shown, so it can be seen and removed.
  const known = new Set(options.map((o) => o.key));
  const all: PositionOption[] = [
    ...selected.filter((key) => !known.has(key)).map((key) => ({ key, label: labelForKey(key) })),
    ...options,
  ];
  return (
    <fieldset aria-label={label} className="mt-3">
      <legend className="text-theme-text-secondary text-xs font-medium">Send to positions</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {all.map((option) => {
          const checked = selected.includes(option.key);
          // An empty list is stored as the default, so the last one stays.
          const isLast = checked && selected.length === 1;
          return (
            <label key={option.key} className="touch-target-phone flex items-center justify-start gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox"
                checked={checked}
                disabled={isLast}
                title={isLast ? 'At least one position receives this email' : undefined}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  onChange(e.target.checked ? [...selected, option.key] : selected.filter((key) => key !== option.key))
                }
              />
              <span className="text-theme-text-primary">{option.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};

const MonthlyEmailsSettings: React.FC<MonthlyEmailsSettingsProps> = ({
  value,
  onChange,
  canEditRequired,
  canPreviewNamedReports,
  requiredKinds,
  onRequiredChange,
  positions,
  escalatingRequirements,
}) => {
  const [expiringDraft, setExpiringDraft] = useState(String(value.memberSummary.expiringWithinDays));
  const [previewing, setPreviewing] = useState<string | null>(null);

  useEffect(() => {
    setExpiringDraft(String(value.memberSummary.expiringWithinDays));
  }, [value.memberSummary.expiringWithinDays]);

  const expiringValue = Number(expiringDraft);
  const expiringValid =
    /^\d+$/.test(expiringDraft.trim()) && expiringValue >= EXPIRING_MIN_DAYS && expiringValue <= EXPIRING_MAX_DAYS;

  const setEnabled = (key: CardKey, enabled: boolean) => {
    onChange({ ...value, [key]: { ...value[key], enabled } });
    // An escalation the chief can opt out of is not an escalation: switching
    // it on makes it required, where the caller may change that.
    if (key === 'chiefEscalation' && enabled && canEditRequired && !requiredKinds.includes(CHIEF_KIND)) {
      onRequiredChange(CHIEF_KIND, true);
    }
  };

  const setPositions = (key: 'officerReport' | 'chiefEscalation', next: string[]) => {
    const section: PositionEmailSettings = { ...value[key], positions: next };
    onChange({ ...value, [key]: section });
  };

  const sendPreview = async (kind: CardSpec['previewKind']) => {
    setPreviewing(kind);
    try {
      const result = await complianceConfigService.previewMonthlyEmail(kind);
      if (result.sent) {
        toast.success(result.detail);
      } else {
        toast.error(result.detail);
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to send the preview'));
    } finally {
      setPreviewing(null);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-theme-text-secondary text-xs">
        Sent by email in the first days of each month, with compliance as of the last day of the month before, in the
        department&apos;s timezone. A preview uses the saved settings and goes only to you.
      </p>
      {CARDS.map((card) => {
        const section = value[card.key];
        const titleId = `monthly-email-${card.key}-title`;
        const required = requiredKinds.includes(card.emailKind);
        return (
          <section key={card.key} className="card-secondary p-4" aria-labelledby={titleId}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h4 id={titleId} className="text-theme-text-primary text-sm font-semibold">
                  {card.title}
                </h4>
                <p className="text-theme-text-secondary mt-1 text-xs">{card.description}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={section.enabled}
                aria-labelledby={titleId}
                onClick={() => setEnabled(card.key, !section.enabled)}
                className={`toggle-track-sm shrink-0 ${section.enabled ? 'bg-red-800' : 'bg-theme-surface-border'}`}
              >
                <span className={`toggle-knob-sm ${section.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>

            <label
              className="touch-target-phone mt-3 flex items-center justify-start gap-2 text-sm"
              title={canEditRequired ? undefined : NOT_YOURS_TO_CHANGE}
            >
              <input
                type="checkbox"
                className="form-checkbox"
                checked={required}
                disabled={!canEditRequired}
                onChange={(e: ChangeEvent<HTMLInputElement>) => onRequiredChange(card.emailKind, e.target.checked)}
              />
              <span className="text-theme-text-primary">Required — recipients cannot turn this off</span>
            </label>
            {!canEditRequired && <p className="text-theme-text-secondary ml-6 text-xs">{NOT_YOURS_TO_CHANGE}</p>}

            {card.key === 'memberSummary' && (
              <div className="mt-3">
                <label className="form-label" htmlFor="monthly-email-expiring-days">
                  &ldquo;Expiring soon&rdquo; looks ahead (days)
                </label>
                <input
                  id="monthly-email-expiring-days"
                  type="text"
                  inputMode="numeric"
                  className="form-input w-28"
                  value={expiringDraft}
                  aria-invalid={!expiringValid}
                  aria-describedby="monthly-email-expiring-days-hint"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    const draft = e.target.value;
                    setExpiringDraft(draft);
                    const days = Number(draft);
                    if (/^\d+$/.test(draft.trim()) && days >= EXPIRING_MIN_DAYS && days <= EXPIRING_MAX_DAYS) {
                      onChange({ ...value, memberSummary: { ...value.memberSummary, expiringWithinDays: days } });
                    }
                  }}
                />
                <p
                  id="monthly-email-expiring-days-hint"
                  className={`mt-1 text-xs ${expiringValid ? 'text-theme-text-secondary' : 'text-red-700 dark:text-red-300'}`}
                >
                  {expiringValid
                    ? 'Certificates expiring within this many days of month end are listed.'
                    : `Enter a whole number of days from ${EXPIRING_MIN_DAYS} to ${EXPIRING_MAX_DAYS}.`}
                </p>
              </div>
            )}

            {(card.key === 'officerReport' || card.key === 'chiefEscalation') && (
              <>
                <PositionPicker
                  label={`${card.title} positions`}
                  selected={value[card.key].positions}
                  options={positions}
                  onChange={(next) => setPositions(card.key as 'officerReport' | 'chiefEscalation', next)}
                />
                {reachesNobody(value[card.key].positions, positions) && (
                  <p className="alert-warning mt-2 text-xs" role="status">
                    Nobody holds the selected positions, so this email would reach no one. Choose a position a current
                    member holds.
                  </p>
                )}
              </>
            )}

            {card.key === 'chiefEscalation' && (
              <div className="mt-3">
                <p className="text-theme-text-secondary text-xs font-medium">Requirements that escalate</p>
                {escalatingRequirements.length === 0 ? (
                  <p className="text-theme-text-secondary mt-1 text-sm">None yet — set a limit on a requirement</p>
                ) : (
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {/* Requirement names are not unique, so the position keys the badge. */}
                    {escalatingRequirements.map((req, index) => (
                      <li key={`${index}-${req.name}`} className="badge text-theme-text-primary">
                        {`${req.name} (${req.days} ${req.days === 1 ? 'day' : 'days'})`}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-theme-text-secondary mt-1 text-xs">
                  Set on each requirement&apos;s edit form, under &ldquo;Tell the chief after this many days out of
                  compliance&rdquo;.
                </p>
              </div>
            )}

            <div className="mt-3 flex flex-col items-end gap-1">
              <button
                type="button"
                className="btn-secondary flex items-center gap-2 text-sm"
                disabled={previewing !== null || (card.namesMembers && !canPreviewNamedReports)}
                onClick={() => void sendPreview(card.previewKind)}
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                Send me a preview
              </button>
              {card.namesMembers && !canPreviewNamedReports && (
                <p className="text-theme-text-secondary text-xs">{NEEDS_TRAINING_MANAGE}</p>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
};

export default MonthlyEmailsSettings;
