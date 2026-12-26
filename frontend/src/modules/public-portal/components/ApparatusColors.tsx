/**
 * The colors the fire station look draws a department's engine and bay door
 * in, with a picture of the result as they change. Part of the Public Website
 * settings form, whose Save button saves them.
 */

import React, { useEffect, useState } from 'react';
import { FormField } from '../../../components/ux';
import { apparatusPreviewUrl } from '../services/publicSiteApi';
import type { PublicSiteApparatusPreset } from '../types/publicSite';

export type ApparatusColorField = 'door_color' | 'apparatus_color' | 'apparatus_cab_color' | 'apparatus_stripe_color';
export type ApparatusField = ApparatusColorField | 'apparatus_lettering';

const COLOR_FIELDS: readonly { name: ApparatusColorField; label: string }[] = [
  { name: 'apparatus_color', label: 'Engine body' },
  { name: 'apparatus_cab_color', label: 'Engine cab' },
  { name: 'apparatus_stripe_color', label: 'Stripe' },
  { name: 'door_color', label: 'Bay door' },
];

/** Mirrors LETTERING_MAX_LENGTH in backend/app/models/public_site.py. */
export const LETTERING_MAX_LENGTH = 16;

/** Dragging across a color picker reports every shade; the picture waits for a pause. */
const PREVIEW_DELAY_MS = 250;

interface ApparatusColorsProps {
  /** '' is the look's own color, which is the first preset's. */
  values: Record<ApparatusField, string>;
  presets: PublicSiteApparatusPreset[];
  errors: Partial<Record<ApparatusField, string>>;
  disabled: boolean;
  onChange: (changes: Partial<Record<ApparatusField, string>>) => void;
}

export const ApparatusColors: React.FC<ApparatusColorsProps> = ({ values, presets, errors, disabled, onChange }) => {
  const defaults = presets[0];
  const colorOf = (name: ApparatusColorField): string => values[name] || (defaults?.[name] ?? '#000000');

  const url = apparatusPreviewUrl(values);
  const [previewUrl, setPreviewUrl] = useState(url);
  useEffect(() => {
    const timer = window.setTimeout(() => setPreviewUrl(url), PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [url]);

  return (
    <div role="group" aria-labelledby="public-site-colors" className="border-theme-surface-border border-t pt-4">
      <h3 id="public-site-colors" className="text-theme-text-primary font-medium">
        Your apparatus colors
      </h3>
      <p className="text-theme-text-secondary mt-1 text-sm">
        The website draws an engine and bay doors in these colors. Start from a set, then change any part to match your
        own.
      </p>
      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <div>
          <img
            src={previewUrl}
            alt="Your engine under a bay door, in the colors chosen here"
            width={1000}
            height={860}
            className="h-auto w-full rounded-md"
          />
        </div>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => {
              const chosen = COLOR_FIELDS.every(({ name }) => colorOf(name) === preset[name]);
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={chosen}
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      door_color: preset.door_color,
                      apparatus_color: preset.apparatus_color,
                      apparatus_cab_color: preset.apparatus_cab_color,
                      apparatus_stripe_color: preset.apparatus_stripe_color,
                    })
                  }
                  className={`btn-secondary inline-flex items-center gap-2 ${chosen ? 'ring-theme-focus-ring ring-2' : ''}`}
                >
                  <svg viewBox="0 0 20 24" className="h-6 w-5 shrink-0" aria-hidden="true">
                    <rect width="20" height="12" fill={preset.apparatus_cab_color} />
                    <rect y="10" width="20" height="14" fill={preset.apparatus_color} />
                    <rect y="16" width="20" height="4" fill={preset.apparatus_stripe_color} />
                    <rect x="0.5" y="0.5" width="19" height="23" fill="none" stroke="currentColor" />
                  </svg>
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {COLOR_FIELDS.map(({ name, label }) => (
              <FormField key={name} id={`public-site-${name}`} label={label} error={errors[name]}>
                {(field) => (
                  <input
                    {...field}
                    type="color"
                    className="form-input h-11 cursor-pointer p-1"
                    value={colorOf(name)}
                    disabled={disabled}
                    onChange={(event) => onChange({ [name]: event.target.value })}
                  />
                )}
              </FormField>
            ))}
          </div>
          <FormField
            id="public-site-apparatus_lettering"
            label="Name on the cab"
            optional
            hint="A short name across the front of the engine, such as your town or company."
            error={errors.apparatus_lettering}
            maxLength={LETTERING_MAX_LENGTH}
            count={values.apparatus_lettering.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={values.apparatus_lettering}
                disabled={disabled}
                onChange={(event) => onChange({ apparatus_lettering: event.target.value })}
              />
            )}
          </FormField>
        </div>
      </div>
    </div>
  );
};

export default ApparatusColors;
