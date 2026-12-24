import React from 'react';
import { Lock, X } from 'lucide-react';
import { FIELD_ERROR_CLASS } from '../../ux/FormField';
import { checkboxClass, labelClass, selectClass } from '../eventFormConstants';
import type { EventFormModel } from '../useEventFormModel';
import type { OrganizerOption } from '../../../hooks/useOrganizerOptions';
import { useAudienceChoices } from '../../../hooks/useAudiencePositions';
import { MinutesPublishTargetField } from '../MinutesPublishTargetField';

interface AudienceSectionProps {
  model: Pick<
    EventFormModel,
    'formData' | 'update' | 'fieldErrors' | 'canChangeAudience' | 'audiencePositions' | 'audienceMembers'
  >;
  /** Where its rule goes: after it on the single-page form, before it at the end of a step. */
  rule?: 'after' | 'before' | undefined;
}

type MemberListKey = 'audience_added_member_ids' | 'audience_removed_member_ids';

interface MemberListProps {
  id: string;
  label: string;
  hint: string;
  chosen: readonly string[];
  /** Members on the other list, who cannot be on this one too. */
  excluded: readonly string[];
  options: readonly OrganizerOption[];
  onChange: (ids: string[]) => void;
}

/** A picker that adds one member at a time, with the chosen listed under it. */
const MemberList: React.FC<MemberListProps> = ({ id, label, hint, chosen, excluded, options, onChange }) => {
  const names = new Map(options.map((o) => [o.id, o.name]));
  const offered = options.filter((o) => !chosen.includes(o.id) && !excluded.includes(o.id));
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <p id={`${id}-hint`} className="text-theme-text-muted mb-2 text-sm">
        {hint}
      </p>
      <select
        id={id}
        value=""
        aria-describedby={`${id}-hint`}
        onChange={(e) => {
          if (e.target.value) onChange([...chosen, e.target.value]);
        }}
        className={selectClass}
      >
        <option value="">Choose a member…</option>
        {offered.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {chosen.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label={label}>
          {chosen.map((memberId) => {
            // A saved member who has since left the roster is still listed,
            // so a save does not drop them unseen.
            const name = names.get(memberId) || 'A member no longer on the roster';
            return (
              <li
                key={memberId}
                className="bg-theme-surface-secondary text-theme-text-primary inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-sm"
              >
                <span>{name}</span>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Remove ${name}`}
                  onClick={() => onChange(chosen.filter((c) => c !== memberId))}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

/**
 * Who a restricted event is for (owner decisions, 2026-12-19): positions,
 * which are live, plus members added to or left out of the dates this save
 * reaches. Everyone else sees only that the room is busy.
 */
export const AudienceSection: React.FC<AudienceSectionProps> = ({ model, rule = 'after' }) => {
  const { formData, update, fieldErrors, canChangeAudience, audiencePositions, audienceMembers } = model;
  const restricted = Boolean(formData.is_restricted);
  const offeredPositions = useAudienceChoices(audiencePositions.positions, formData.audience_position_ids ?? []);

  if (!canChangeAudience) {
    if (!restricted) return null;
    return (
      <>
        {rule === 'before' && <hr className="border-theme-surface-border" />}
        <section className="space-y-2" aria-labelledby="event-form-audience-heading">
          <h2
            id="event-form-audience-heading"
            className="text-theme-text-primary flex items-center space-x-2 text-lg font-bold"
          >
            <Lock className="h-5 w-5 text-red-700" aria-hidden="true" />
            <span>Who Can See It</span>
          </h2>
          <p className="text-theme-text-secondary text-sm">
            Only this meeting&apos;s audience, its organizers and event managers can see it. An event manager changes
            who is invited; saving here leaves that as it is.
          </p>
        </section>
        {rule === 'after' && <hr className="border-theme-surface-border" />}
      </>
    );
  }

  const positionIds = formData.audience_position_ids ?? [];
  const added = formData.audience_added_member_ids ?? [];
  const removed = formData.audience_removed_member_ids ?? [];
  const setMembers = (key: MemberListKey) => (ids: string[]) => update({ [key]: ids });
  const togglePosition = (positionId: string) =>
    update({
      audience_position_ids: positionIds.includes(positionId)
        ? positionIds.filter((p) => p !== positionId)
        : [...positionIds, positionId],
    });
  const positionError = fieldErrors.audience_position_ids;

  return (
    <>
      {rule === 'before' && <hr className="border-theme-surface-border" />}
      <section className="space-y-4" aria-labelledby="event-form-audience-heading">
        <h2
          id="event-form-audience-heading"
          className="text-theme-text-primary flex items-center space-x-2 text-lg font-bold"
        >
          <Lock className="h-5 w-5 text-red-700" aria-hidden="true" />
          <span>Who Can See It</span>
        </h2>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            id="event-restricted"
            className={`${checkboxClass} mt-1`}
            checked={restricted}
            aria-describedby="event-restricted-hint"
            onChange={(e) => update({ is_restricted: e.target.checked })}
          />
          <span>
            <span className="text-theme-text-primary font-semibold">Only invited members</span>
            <span id="event-restricted-hint" className="text-theme-text-muted block text-sm">
              For a meeting such as a board or committee session. Members outside it see only that the room is busy, and
              nothing at all for a virtual meeting. Its organizers and event managers always see it.
            </span>
          </span>
        </label>

        {restricted && (
          <div className="space-y-5 pl-0 sm:pl-8">
            <fieldset aria-describedby="audience-positions-hint">
              <legend className={labelClass}>Limit to these positions</legend>
              <p id="audience-positions-hint" className="text-theme-text-muted mb-2 text-sm">
                Whoever holds a position sees the meeting, so a newly elected officer gains it and the one they replace
                loses it.
              </p>
              {audiencePositions.loading && <p className="text-theme-text-muted text-sm">Loading positions…</p>}
              {audiencePositions.error && (
                <p className="text-theme-text-secondary text-sm" role="status">
                  {audiencePositions.error}
                </p>
              )}
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {offeredPositions.map((position, index) => (
                  <label key={position.id} className="touch:min-h-11 flex items-center gap-2">
                    <input
                      type="checkbox"
                      id={index === 0 ? 'audience-position-first' : `audience-position-${position.id}`}
                      className={checkboxClass}
                      checked={positionIds.includes(position.id)}
                      aria-invalid={positionError ? true : undefined}
                      onChange={() => togglePosition(position.id)}
                    />
                    <span className="text-theme-text-primary text-sm">{position.name}</span>
                  </label>
                ))}
              </div>
              {positionError && <p className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>{positionError}</p>}
            </fieldset>

            {audienceMembers.error && (
              <p className="text-theme-text-secondary text-sm" role="status">
                {audienceMembers.error}
              </p>
            )}
            <MemberList
              id="audience-added-member"
              label="Also invite"
              hint="Someone outside those positions, such as a member giving a program update. They see only the dates this save reaches."
              chosen={added}
              excluded={removed}
              options={audienceMembers.options}
              onChange={setMembers('audience_added_member_ids')}
            />
            <MemberList
              id="audience-removed-member"
              label="Leave out"
              hint="Someone who holds an invited position but should not see the dates this save reaches, such as for a recusal."
              chosen={removed}
              excluded={added}
              options={audienceMembers.options}
              onChange={setMembers('audience_removed_member_ids')}
            />
            {positionIds.length === 0 && added.length === 0 && (
              <p className="alert-warning rounded-lg p-3 text-sm" role="status">
                No one is invited yet, so only the organizers and event managers will see this meeting.
              </p>
            )}
            <MinutesPublishTargetField
              id="event-minutes-publish-target"
              value={formData.minutes_publish_target ?? 'none'}
              onChange={(target) => update({ minutes_publish_target: target })}
            />
          </div>
        )}
      </section>
      {rule === 'after' && <hr className="border-theme-surface-border" />}
    </>
  );
};
