/**
 * A station as anyone allowed to read it sees it, the station links shown on
 * photos, documents and articles, and the station name shown on events and
 * unit numbers, which links only where the server says the reader may open
 * the station's page.
 */
import React from 'react';
import { Link } from 'react-router';
import { STATION_FATE_LABELS, type StationMemberView, type StationTag, type StationView } from '../types';
import { formatPartialDate } from '../utils/historyFormat';

/** Stations linked to a photo, document or article: only those the server
 * says the caller may read are ever sent. */
export const StationLinks: React.FC<{ stations: StationTag[]; headingId: string }> = ({ stations, headingId }) => {
  if (stations.length === 0) return null;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-theme-text-primary mb-1 text-base font-semibold">
        Stations
      </h2>
      <ul className="flex flex-wrap gap-2">
        {stations.map((station) => (
          <li key={station.station_id}>
            <Link
              to={`/history/stations/${station.station_id}`}
              className="badge touch-target-phone inline-flex items-center underline-offset-2 hover:underline"
            >
              {station.name}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** A station's name where an event or unit number names it. The name shows
 * to everyone who may read the record; the link only to a reader who may
 * open the station. */
export const StationName: React.FC<{ id: string | null; name: string | null; readable: boolean }> = ({
  id,
  name,
  readable,
}) => {
  if (!name) return null;
  if (!id || !readable) return <>{name}</>;
  return (
    <Link to={`/history/stations/${id}`} className="link-underline touch-target-phone inline-flex items-center">
      {name}
    </Link>
  );
};

export const StationDetails: React.FC<{ item: StationView | StationMemberView }> = ({ item }) => {
  const rows: [string, string | null][] = [
    ['Number', item.number],
    ['Address', item.address],
    ['Opened', formatPartialDate(item.opened_date, item.opened_precision, item.opened_circa) || null],
    ['Closed', formatPartialDate(item.closed_date, item.closed_precision, item.closed_circa) || null],
    ['What became of it', item.fate === 'unknown' ? null : STATION_FATE_LABELS[item.fate]],
    ['In use today as', item.current_use],
    ['Source or donor', item.source_name],
  ];
  return (
    <div className="space-y-4">
      {item.description && <p className="text-theme-text-primary text-sm whitespace-pre-line">{item.description}</p>}
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        {rows
          .filter(([, value]) => Boolean(value))
          .map(([label, value]) => (
            <React.Fragment key={label}>
              <dt className="text-theme-text-secondary font-medium">{label}</dt>
              <dd className="text-theme-text-primary">{value}</dd>
            </React.Fragment>
          ))}
      </dl>
      {item.names.length > 0 && (
        <section aria-labelledby="station-names-heading">
          <h2 id="station-names-heading" className="text-theme-text-primary mb-1 text-base font-semibold">
            Names over time
          </h2>
          <ol className="divide-theme-surface-border divide-y text-sm">
            {item.names.map((n) => {
              const from = formatPartialDate(n.start_date, n.start_precision, n.start_circa);
              const to = formatPartialDate(n.end_date, n.end_precision, n.end_circa);
              const span = from || to ? `${from || '?'} – ${to}` : '';
              return (
                <li key={n.id} className="flex flex-wrap gap-x-3 py-1.5">
                  <span className="text-theme-text-primary font-medium">{n.name}</span>
                  {n.number && <span className="text-theme-text-secondary">{n.number}</span>}
                  {span && <span className="text-theme-text-secondary">{span}</span>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
};
