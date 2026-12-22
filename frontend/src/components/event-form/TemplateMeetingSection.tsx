/**
 * Who a template's meetings are for and how members attend them (owner
 * decisions, 2026-12-19): a template carries the restriction and the
 * positions invited, never individual members, who belong to one date.
 * Only event managers edit templates, so the whole picker is always offered.
 */

import React from 'react';
import { Lock } from 'lucide-react';
import type { AttendanceMode } from '../../types/event';
import type { AudiencePositionsResult } from '../../hooks/useAudiencePositions';
import { FIELD_ERROR_CLASS, FormField } from '../ux/FormField';

export const TEMPLATE_RESTRICTED_ID = 'template-restricted';
export const TEMPLATE_POSITION_FIRST_ID = 'template-audience-position-first';
export const TEMPLATE_MEETING_LINK_ID = 'template-virtual-meeting-url';

const MODES: { value: AttendanceMode; label: string }[] = [
  { value: 'in_person', label: 'In person' },
  { value: 'virtual', label: 'Virtual' },
  { value: 'hybrid', label: 'Both' },
];

interface TemplateMeetingSectionProps {
  restricted: boolean;
  onRestrictedChange: (restricted: boolean) => void;
  positionIds: readonly string[];
  onPositionIdsChange: (ids: string[]) => void;
  positions: AudiencePositionsResult;
  positionError?: string | undefined;
  mode: AttendanceMode;
  onModeChange: (mode: AttendanceMode) => void;
  link: string;
  onLinkChange: (link: string) => void;
  linkError?: string | undefined;
  labelClass: string;
  inputClass: string;
  checkboxClass: string;
}

export const TemplateMeetingSection: React.FC<TemplateMeetingSectionProps> = ({
  restricted,
  onRestrictedChange,
  positionIds,
  onPositionIdsChange,
  positions,
  positionError,
  mode,
  onModeChange,
  link,
  onLinkChange,
  linkError,
  labelClass,
  inputClass,
  checkboxClass,
}) => {
  const togglePosition = (positionId: string) =>
    onPositionIdsChange(
      positionIds.includes(positionId) ? positionIds.filter((p) => p !== positionId) : [...positionIds, positionId]
    );
  const known = new Set(positions.positions.map((p) => p.id));
  const removedCount = positions.loaded ? positionIds.filter((id) => !known.has(id)).length : 0;

  return (
    <div className="space-y-4">
      <h3 className="text-theme-text-primary flex items-center gap-2 text-sm font-semibold tracking-wider uppercase">
        <Lock className="h-4 w-4 text-red-700" aria-hidden="true" />
        Who Can See It
      </h3>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          id={TEMPLATE_RESTRICTED_ID}
          className={`${checkboxClass} mt-1`}
          checked={restricted}
          aria-describedby={`${TEMPLATE_RESTRICTED_ID}-hint`}
          onChange={(e) => onRestrictedChange(e.target.checked)}
        />
        <span>
          <span className="text-theme-text-primary text-sm font-semibold">Only invited members</span>
          <span id={`${TEMPLATE_RESTRICTED_ID}-hint`} className="text-theme-text-muted block text-sm">
            Each event made from this template is seen only by the positions chosen here, its organizers and event
            managers. Members added to or left out of a meeting are chosen on the event itself.
          </span>
        </span>
      </label>

      {restricted && (
        <fieldset className="sm:pl-8" aria-describedby="template-audience-positions-hint">
          <legend className={labelClass}>Limit to these positions</legend>
          <p id="template-audience-positions-hint" className="text-theme-text-muted mb-2 text-sm">
            Whoever holds a position when the event is made is invited, and the invitation follows the position.
          </p>
          {positions.loading && <p className="text-theme-text-muted text-sm">Loading positions…</p>}
          {positions.error && (
            <p className="text-theme-text-secondary text-sm" role="status">
              {positions.error}
            </p>
          )}
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {positions.positions.map((position, index) => (
              <label key={position.id} className="touch:min-h-11 flex items-center gap-2">
                <input
                  type="checkbox"
                  id={index === 0 ? TEMPLATE_POSITION_FIRST_ID : `template-audience-position-${position.id}`}
                  className={checkboxClass}
                  checked={positionIds.includes(position.id)}
                  aria-invalid={positionError ? true : undefined}
                  onChange={() => togglePosition(position.id)}
                />
                <span className="text-theme-text-primary text-sm">{position.name}</span>
              </label>
            ))}
          </div>
          {removedCount > 0 && (
            <p className="text-theme-text-secondary mt-2 text-sm" role="status">
              {removedCount === 1
                ? 'One position saved on this template no longer exists and will be removed when you save.'
                : `${removedCount} positions saved on this template no longer exist and will be removed when you save.`}
            </p>
          )}
          {positionError && <p className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>{positionError}</p>}
        </fieldset>
      )}

      <fieldset>
        <legend className={labelClass}>How members attend</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          {MODES.map((option) => (
            <label key={option.value} className="touch:min-h-11 flex items-center gap-2">
              <input
                type="radio"
                name="template-attendance-mode"
                value={option.value}
                className={checkboxClass}
                checked={mode === option.value}
                onChange={() => onModeChange(option.value)}
              />
              <span className="text-theme-text-primary text-sm">{option.label}</span>
            </label>
          ))}
        </div>
        {mode === 'virtual' && (
          <p className="text-theme-text-muted mt-1 text-sm">A virtual meeting books no room, so it has no location.</p>
        )}
      </fieldset>

      {mode !== 'in_person' && (
        <FormField id={TEMPLATE_MEETING_LINK_ID} label="Meeting Link" error={linkError} labelClassName={labelClass}>
          {(field) => (
            <input
              {...field}
              type="url"
              inputMode="url"
              maxLength={500}
              value={link}
              onChange={(e) => onLinkChange(e.target.value)}
              className={inputClass}
              placeholder="https://"
            />
          )}
        </FormField>
      )}
    </div>
  );
};
