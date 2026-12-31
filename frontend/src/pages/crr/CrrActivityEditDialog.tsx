/**
 * Change a recorded CRR activity: its counts, tags and place, and — for those
 * who can see them — its resident details and notes.
 *
 * The type, the event, the time and the members are shown but fixed: Admin
 * Hours were credited from them, so changing one means deleting the activity
 * (which removes those hours) and recording it again. A retired count is
 * shown as recorded and kept; a retired tag still on the activity can be
 * removed but not added back (owner decision, 2026-11-26).
 *
 * Changing the street address or ZIP code checks the new address against the
 * department's other visits, as the log form does, for those who can see
 * resident details (owner decisions, 2026-11-29). This activity is left out of
 * the count, and an address left as it was is not looked up.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import GeoNamesCredit from '../../components/GeoNamesCredit';
import { Modal } from '../../components/Modal';
import { crrService } from '../../services/crrServices';
import type { CrrActivity, CrrFormOptions, CrrRepeatVisits } from '../../types/crr';
import { CrrTagKind } from '../../types/crr';
import { formatDateTime } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { buildUpdatePayload, editValues, minutesText, type CrrActivityEditValues } from './crrActivityForm';
import { useZipPlace } from './useZipPlace';
import { CrrRepeatVisitNotice } from './CrrRepeatVisits';

interface CrrActivityEditDialogProps {
  /** The activity being changed; the dialog is closed while this is null. */
  activity: CrrActivity | null;
  onClose: () => void;
  onSaved: (activity: CrrActivity) => void;
  options: CrrFormOptions;
  timezone: string;
}

const EMPTY: CrrActivityEditValues = {
  counts: {},
  tagIds: [],
  zipCode: '',
  city: '',
  state: '',
  streetAddress: '',
  residentName: '',
  residentPhone: '',
  residentEmail: '',
  notes: '',
};

const CrrActivityEditDialog: React.FC<CrrActivityEditDialogProps> = ({
  activity,
  onClose,
  onSaved,
  options,
  timezone,
}) => {
  const activityType = useMemo(
    // A retired type too: its counts are as editable as they were, and the
    // server drops an active count the save leaves out.
    () =>
      activity
        ? [...options.activity_types, ...options.retired_activity_types].find((t) => t.id === activity.activity_type_id)
        : undefined,
    [activity, options.activity_types, options.retired_activity_types]
  );
  // The form options carry only active measures, so anything else counted on
  // this activity is a retired count.
  const activeMeasures = useMemo(() => activityType?.measures ?? [], [activityType]);
  const activeMeasureIds = useMemo(() => new Set(activeMeasures.map((m) => m.id)), [activeMeasures]);
  const retiredCounts = (activity?.counts ?? []).filter((c) => !activeMeasureIds.has(c.measure_id));
  const offeredTagIds = useMemo(() => new Set(options.tags.map((t) => t.id)), [options.tags]);

  const [values, setValues] = useState<CrrActivityEditValues>(EMPTY);
  const { reset: resetPlace, lookUp: lookUpPlace, settled } = useZipPlace(setValues);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the latest check's answer is shown.
  const [repeat, setRepeat] = useState<CrrRepeatVisits | 'failed' | null>(null);
  const latestCheck = useRef(0);

  // Seeded afresh from each activity opened, so one activity's details never
  // carry into the next.
  useEffect(() => {
    if (activity) {
      setValues(editValues(activity, activeMeasureIds));
      resetPlace({ city: activity.city ?? '', state: activity.state ?? '' });
      setError(null);
      setRepeat(null);
      latestCheck.current += 1;
    }
  }, [activity, activeMeasureIds, resetPlace]);

  // Retired tags the activity carried when it was opened: shown so they can
  // be unticked, and gone from the list once they are.
  const retiredTags = useMemo(
    () => (activity?.tags ?? []).filter((t) => !offeredTagIds.has(t.id)),
    [activity, offeredTagIds]
  );

  if (!activity) return null;

  const canEditDetails = options.can_view_contact;
  const detailsCleared = activity.resident_details_cleared;

  const set = <K extends keyof CrrActivityEditValues>(key: K, value: CrrActivityEditValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const toggleTag = (tagId: string, on: boolean) =>
    set('tagIds', on ? [...values.tagIds, tagId] : values.tagIds.filter((id) => id !== tagId));

  // A new ZIP brings its own place, unless the city or state was typed over
  // since opening: the one recorded described the old ZIP, and comes back
  // with it.
  const lookUpZip = () => {
    if (!options.zip_lookup_enabled) return;
    const recorded = values.zipCode.trim() === (activity.zip_code ?? '');
    lookUpPlace(values.zipCode, recorded ? { city: activity.city ?? '', state: activity.state ?? '' } : undefined);
  };

  const checkRepeat = async () => {
    const ticket = ++latestCheck.current;
    const street = values.streetAddress.trim();
    const zip = values.zipCode.trim();
    const unchanged = street === (activity.street_address ?? '').trim() && zip === (activity.zip_code ?? '').trim();
    if (!canEditDetails || detailsCleared || unchanged || !street || !/^\d{5}(-\d{4})?$/.test(zip)) {
      setRepeat(null);
      return;
    }
    try {
      const found = await crrService.findRepeatVisits(street, zip, activity.id);
      if (ticket === latestCheck.current) setRepeat(found.earlier_visits > 0 ? found : null);
    } catch {
      // Advisory only: say the check could not be made rather than imply
      // the address is new.
      if (ticket === latestCheck.current) setRepeat('failed');
    }
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const { payload, error: invalid } = buildUpdatePayload(await settled(values), { canEditDetails, detailsCleared });
      if (!payload) {
        setError(invalid);
        return;
      }
      const saved = await crrService.updateActivity(activity.id, payload);
      toast.success(`Saved ${saved.activity_type_name}.`);
      onSaved(saved);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The activity could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const tagGroups = [
    { kind: CrrTagKind.RISK, title: 'Risks' },
    { kind: CrrTagKind.POPULATION, title: 'Priority populations' },
  ];

  const fixed = [
    ['Activity type', activity.activity_type_name],
    ['When', formatDateTime(activity.occurred_at, timezone)],
    ...(activity.event_id ? [['Event', activity.event_title ?? 'An outreach event']] : []),
    ...(activity.members.length
      ? [['Who took part', activity.members.map((m) => `${m.name} (${minutesText(m.minutes)})`).join(', ')]]
      : []),
  ] as const;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Edit ${activity.activity_type_name}`}
      size="lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={() => void submit()} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {error && (
          <p className="alert-danger text-sm" role="alert">
            {error}
          </p>
        )}

        <div className="card-secondary p-3 text-sm">
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
            {fixed.map(([label, value]) => (
              <React.Fragment key={label}>
                <dt className="text-theme-text-muted">{label}</dt>
                <dd className="text-theme-text-primary break-words">{value}</dd>
              </React.Fragment>
            ))}
          </dl>
          <p className="text-theme-text-muted mt-2 text-xs">
            These are fixed because Admin Hours were credited from them. To change one, delete the activity and record
            it again.
          </p>
        </div>

        {(activeMeasures.length > 0 || retiredCounts.length > 0) && (
          <fieldset>
            <legend className="form-label">Counts</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {activeMeasures.map((measure) => (
                <div key={measure.id}>
                  <label htmlFor={`crr-edit-count-${measure.id}`} className="text-theme-text-secondary text-sm">
                    {measure.label}
                  </label>
                  <input
                    id={`crr-edit-count-${measure.id}`}
                    type="number"
                    min={0}
                    inputMode="numeric"
                    className="form-input"
                    value={values.counts[measure.id] ?? ''}
                    onChange={(e) => set('counts', { ...values.counts, [measure.id]: e.target.value })}
                  />
                </div>
              ))}
            </div>
            {retiredCounts.length > 0 && (
              <p className="text-theme-text-muted mt-2 text-sm">
                Kept as recorded (retired counts): {retiredCounts.map((c) => `${c.label}: ${c.quantity}`).join(', ')}
              </p>
            )}
          </fieldset>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {tagGroups.map((group) => (
            <fieldset key={group.kind}>
              <legend className="form-label">{group.title}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {options.tags
                  .filter((tag) => tag.kind === group.kind)
                  .map((tag) => (
                    <label
                      key={tag.id}
                      className="text-theme-text-secondary touch:min-h-11 inline-flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="form-checkbox"
                        checked={values.tagIds.includes(tag.id)}
                        onChange={(e) => toggleTag(tag.id, e.target.checked)}
                      />
                      {tag.label}
                    </label>
                  ))}
              </div>
            </fieldset>
          ))}
        </div>
        {retiredTags.some((t) => values.tagIds.includes(t.id)) && (
          <fieldset>
            <legend className="form-label">Retired tags</legend>
            <p className="text-theme-text-muted mb-1 text-xs">
              Still on this activity. Untick to remove; they cannot be added back.
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {retiredTags
                .filter((t) => values.tagIds.includes(t.id))
                .map((tag) => (
                  <label
                    key={tag.id}
                    className="text-theme-text-secondary touch:min-h-11 inline-flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked
                      onChange={(e) => toggleTag(tag.id, e.target.checked)}
                    />
                    {`${tag.label} (retired)`}
                  </label>
                ))}
            </div>
          </fieldset>
        )}

        <fieldset>
          <legend className="form-label">Where</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="crr-edit-zip" className="text-theme-text-secondary text-sm">
                ZIP code
              </label>
              <input
                spellCheck={false}
                id="crr-edit-zip"
                className="form-input"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                aria-describedby={options.zip_lookup_enabled ? 'crr-edit-zip-credit' : undefined}
                value={values.zipCode}
                onChange={(e) => set('zipCode', e.target.value)}
                onBlur={() => {
                  lookUpZip();
                  void checkRepeat();
                }}
              />
            </div>
            <div>
              <label htmlFor="crr-edit-city" className="text-theme-text-secondary text-sm">
                City
              </label>
              <input
                id="crr-edit-city"
                className="form-input"
                maxLength={100}
                value={values.city}
                onChange={(e) => set('city', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="crr-edit-state" className="text-theme-text-secondary text-sm">
                State
              </label>
              <input
                id="crr-edit-state"
                className="form-input"
                maxLength={50}
                value={values.state}
                onChange={(e) => set('state', e.target.value)}
              />
            </div>
          </div>
          {options.zip_lookup_enabled && (
            <p id="crr-edit-zip-credit" className="text-theme-text-muted mt-1 text-xs">
              City and state fill in from the ZIP code, using <GeoNamesCredit /> ZIP code data.
            </p>
          )}
        </fieldset>

        {!canEditDetails ? (
          <p className="text-theme-text-muted text-sm">
            Resident details and notes can be seen and changed only by the Community Outreach Manager, the chiefs, the
            president and system administrators, and not at a shared station.
          </p>
        ) : detailsCleared ? (
          <p className="text-theme-text-muted text-sm">
            This activity&apos;s resident details and notes were cleared after the retention period and cannot be added
            back.
          </p>
        ) : (
          <>
            <fieldset>
              <legend className="form-label">Resident details</legend>
              <p id="crr-edit-details-hint" className="text-theme-text-muted mb-2 text-xs">
                Encrypted, and cleared after {options.retention_months} months. Empty every box to remove them.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['streetAddress', 'Street address', 'street-address'],
                    ['residentName', 'Resident name', 'name'],
                    ['residentPhone', 'Phone', 'tel'],
                    ['residentEmail', 'Email', 'email'],
                  ] as const
                ).map(([key, label, autoComplete]) => (
                  <div key={key}>
                    <label htmlFor={`crr-edit-${key}`} className="text-theme-text-secondary text-sm">
                      {label}
                    </label>
                    <input
                      id={`crr-edit-${key}`}
                      className="form-input"
                      autoComplete={autoComplete}
                      maxLength={key === 'residentPhone' ? 40 : 255}
                      value={values[key]}
                      onChange={(e) => set(key, e.target.value)}
                      onBlur={key === 'streetAddress' ? () => void checkRepeat() : undefined}
                      aria-describedby="crr-edit-details-hint"
                    />
                  </div>
                ))}
              </div>
              <CrrRepeatVisitNotice repeat={repeat} timezone={timezone} editing />
            </fieldset>
            <div>
              <label htmlFor="crr-edit-notes" className="form-label">
                Notes
              </label>
              <textarea
                id="crr-edit-notes"
                className="form-input"
                rows={3}
                maxLength={2000}
                value={values.notes}
                onChange={(e) => set('notes', e.target.value)}
              />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

export default CrrActivityEditDialog;
