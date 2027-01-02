/** What a pull would bring over, before anything is stored. */

import React from 'react';
import type { HoursPreview } from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { kindLine, leftOut } from './hoursMapping';

interface HoursPreviewPanelProps {
  preview: HoursPreview;
  /** The button that acts on it. */
  children: React.ReactNode;
}

export const HoursPreviewPanel: React.FC<HoursPreviewPanelProps> = ({ preview, children }) => {
  const { counts, examples } = preview;
  const unanswered = Object.entries(counts.new_activities);
  const skipped = leftOut(counts);
  return (
    <section className="card-secondary space-y-4 p-4" aria-labelledby="hours-preview-heading">
      <div role="status">
        <h3 id="hours-preview-heading" className="text-theme-text-primary text-base font-semibold">
          {counts.new_rows === 0 ? 'Nothing new to bring over' : `${countOf(counts.new_rows, 'row')} to bring over`}
        </h3>
        <ul className="text-theme-text-secondary mt-1 text-sm">
          {counts.by_kind.map((entry) => (
            <li key={entry.kind}>{kindLine(entry)}</li>
          ))}
        </ul>
      </div>

      {unanswered.length > 0 && (
        <div className="alert-warning">
          <p>These activities have no answer above, so their rows stay behind:</p>
          <ul className="mt-1 list-disc pl-5">
            {unanswered.map(([activity, rows]) => (
              <li key={activity} className="wrap-anywhere">
                {activity}, {countOf(rows, 'row')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {counts.unreadable > 0 && (
        <div className="alert-warning">
          <p>{countOf(counts.unreadable, 'row')} could not be read. The first are:</p>
          <ul className="mt-1 list-disc pl-5">
            {counts.unreadable_examples.map((example) => (
              <li key={example} className="wrap-anywhere">
                {example}
              </li>
            ))}
          </ul>
        </div>
      )}
      {skipped.length > 0 && (
        <div className="text-theme-text-secondary text-sm">
          <p>Left out:</p>
          <ul className="mt-1 list-disc pl-5">
            {skipped.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {examples.length > 0 && (
        <div>
          <p className="text-theme-text-primary text-sm font-medium">
            The latest rows, as The Logbook reads them. Check the names, dates and times.
          </p>
          <ul className="divide-theme-surface-border mt-1 divide-y">
            {examples.map((example, index) => (
              <li key={index} className="py-2">
                <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {Object.entries(example).map(([name, value]) => (
                    <div key={name} className="min-w-0">
                      <dt className="text-theme-text-secondary inline">{name}: </dt>
                      <dd className="text-theme-text-primary inline wrap-anywhere">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}

      {counts.new_rows > 0 && (
        <p className="text-theme-text-secondary text-sm">
          Bringing them over makes an import to review. Members' records change only when you commit it there.
        </p>
      )}
      <div>{children}</div>
    </section>
  );
};
