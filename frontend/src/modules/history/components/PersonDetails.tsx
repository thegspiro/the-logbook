/**
 * What anyone allowed to read the record sees: names, service, biography,
 * memorial details and family. The restricted fields are not part of this —
 * a member's payload does not carry them at all.
 */
import React from 'react';
import { Link } from 'react-router';
import { Medal } from 'lucide-react';
import type { HistoricalMemberView, ServicePeriod } from '../types';
import { formatPartialDate, formatPeriod } from '../utils/historyFormat';
import { formatHeldDates } from '../utils/servicePeriods';
import { ArchiveHtml } from './ArchiveHtml';

interface PartProps {
  person: HistoricalMemberView;
}

export const PersonLineOfDuty: React.FC<PartProps> = ({ person }) =>
  person.is_line_of_duty_death ? (
    <p className="alert-warning flex items-center gap-2 rounded-md p-3 text-sm font-medium">
      <Medal className="h-4 w-4 shrink-0" aria-hidden="true" />
      Died in the line of duty
    </p>
  ) : null;

/** When they served. A spell nobody has dated says so rather than "?". */
const periodDates = (period: ServicePeriod): string =>
  period.start_date || period.end_date || period.is_ongoing ? formatPeriod(period) : 'Dates not known';

/** Each position once, however often it was held. */
const positionNames = (period: ServicePeriod): string => [...new Set(period.titles.map((t) => t.name))].join(', ');

const positionsWithDates = (period: ServicePeriod): string =>
  period.titles
    .map((t) => {
      const dates = formatHeldDates(t);
      return dates ? `${t.name} (${dates})` : t.name;
    })
    .join(', ');

interface PersonServiceProps extends PartProps {
  /** Write each position's own dates beside it, where no list of them follows. */
  positionDates?: boolean;
  /** Drawn beside the heading. */
  action?: React.ReactNode;
}

export const PersonService: React.FC<PersonServiceProps> = ({ person, positionDates = false, action }) => (
  <section aria-labelledby="service-heading">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 id="service-heading" className="text-theme-text-primary text-lg font-semibold">
        Service
      </h2>
      {action}
    </div>
    {person.badge_number && <p className="text-theme-text-secondary mb-2 text-sm">Badge {person.badge_number}</p>}
    {person.service_periods.length === 0 ? (
      <p className="text-theme-text-secondary text-sm">No periods of service recorded.</p>
    ) : (
      <ul className="space-y-2">
        {person.service_periods.map((period) => (
          <li key={period.id} className="text-sm">
            <span className="text-theme-text-primary font-medium">{periodDates(period)}</span>
            {period.titles.length > 0 && (
              <span className="text-theme-text-secondary">
                {' '}
                · {positionDates ? positionsWithDates(period) : positionNames(period)}
              </span>
            )}
            {period.notes && <p className="text-theme-text-secondary">{period.notes}</p>}
          </li>
        ))}
      </ul>
    )}
  </section>
);

export const PersonBiography: React.FC<PartProps> = ({ person }) => (
  <>
    {person.biography_html && (
      <section aria-labelledby="biography-heading">
        <h2 id="biography-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
          Biography
        </h2>
        <ArchiveHtml html={person.biography_html} className="text-theme-text-primary" />
      </section>
    )}
  </>
);

export const PersonMemorial: React.FC<PartProps> = ({ person }) => {
  const deathDate = formatPartialDate(
    person.death_date ?? null,
    person.death_date_precision ?? null,
    person.death_date_circa
  );
  return (
    <>
      {person.is_memorial && (deathDate || person.death_circumstances || person.burial_location) && (
        <section aria-labelledby="memorial-heading">
          <h2 id="memorial-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
            In memoriam
          </h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-[max-content_1fr] sm:gap-x-4">
            {deathDate && (
              <>
                <dt className="text-theme-text-secondary">Died</dt>
                <dd className="text-theme-text-primary">{deathDate}</dd>
              </>
            )}
            {person.death_circumstances && (
              <>
                <dt className="text-theme-text-secondary">Circumstances</dt>
                <dd className="text-theme-text-primary whitespace-pre-wrap">{person.death_circumstances}</dd>
              </>
            )}
            {person.burial_location && (
              <>
                <dt className="text-theme-text-secondary">Resting place</dt>
                <dd className="text-theme-text-primary whitespace-pre-wrap">{person.burial_location}</dd>
              </>
            )}
          </dl>
        </section>
      )}
    </>
  );
};

export const PersonFamily: React.FC<PartProps> = ({ person }) => (
  <>
    {person.relations.length > 0 && (
      <section aria-labelledby="family-heading">
        <h2 id="family-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
          Family in the department
        </h2>
        <ul className="space-y-1 text-sm">
          {person.relations.map((r) => (
            <li key={r.id}>
              <Link
                to={`/history/people/${r.other_member_id}`}
                className="touch-target-phone link-underline inline-flex items-center"
              >
                {r.other_display_name}
              </Link>
              <span className="text-theme-text-secondary"> — {r.relationship}</span>
            </li>
          ))}
        </ul>
      </section>
    )}
  </>
);

/** The whole record on one page, as a clearance review reads it. */
export const PersonDetails: React.FC<PartProps> = ({ person }) => (
  <div className="space-y-6">
    <PersonLineOfDuty person={person} />
    <PersonService person={person} positionDates />
    <PersonBiography person={person} />
    <PersonMemorial person={person} />
    <PersonFamily person={person} />
  </div>
);
