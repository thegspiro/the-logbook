/** One titled part of a set-up form, set off by a line. */

import React from 'react';

export const FormGroup: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <fieldset className="border-theme-surface-border border-t pt-4">
    <legend className="legend-inside text-theme-text-primary text-base font-semibold">{title}</legend>
    <div className="mt-2 space-y-4">{children}</div>
  </fieldset>
);
