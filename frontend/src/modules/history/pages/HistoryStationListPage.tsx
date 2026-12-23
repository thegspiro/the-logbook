/**
 * The department's stations, past and present, in the order set on Titles and
 * Clearance (then by name). Search covers the name, number, address, names
 * over time, description and what the building is used for today. Members see what is published; the
 * archive's keepers also see drafts.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Building2, Plus, Search } from 'lucide-react';
import { Breadcrumbs } from '../../../components/ux/Breadcrumbs';
import { EmptyState } from '../../../components/ux/EmptyState';
import { Pagination } from '../../../components/ux/Pagination';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage } from '../../../utils/errorHandling';
import { PublicationBadge } from '../components/PublicationBadge';
import { historyStationService } from '../services/api';
import { PUBLICATION_LEVEL_LABELS, STATION_FATE_LABELS, type PublicationLevel, type StationSummary } from '../types';

const PAGE_SIZE = 60;
const DECADES = Array.from({ length: 21 }, (_, i) => 1830 + i * 10).reverse();

export const HistoryStationListPage: React.FC = () => {
  const { checkPermission } = useAuthStore();
  const canManage = checkPermission('history.manage');
  const canSeeDrafts = canManage || checkPermission('history.view') || checkPermission('history.publish');

  const [items, setItems] = useState<StationSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [decade, setDecade] = useState('');
  const [level, setLevel] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(
    () => ({
      search: search.trim() || undefined,
      decade: decade ? Number(decade) : undefined,
      level: (level || undefined) as PublicationLevel | undefined,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    }),
    [search, decade, level, page]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      historyStationService
        .listStations(query)
        .then((result) => {
          if (cancelled) return;
          setItems(result.items);
          setTotal(result.total);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // The old rows would read as the answer to the new filters.
          setItems([]);
          setTotal(0);
          setError(getErrorMessage(err, 'Unable to load the stations.'));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    setPage(1);
  }, [search, decade, level]);

  const narrowed = Boolean(search || decade || level);

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <Breadcrumbs items={[{ label: 'History', path: '/history' }, { label: 'Stations' }]} />
      <div className="page-header mb-4 gap-3 sm:items-center">
        <h1 className="page-header-title text-theme-text-primary flex items-center gap-2 text-2xl font-bold">
          <Building2 className="h-6 w-6 shrink-0" aria-hidden="true" />
          Stations
        </h1>
        {canManage && (
          <div className="page-header-actions flex flex-wrap gap-2">
            <Link
              to="/history/stations/new"
              className="btn-primary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a station
            </Link>
          </div>
        )}
      </div>

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <label className="relative">
          <span className="form-label">Search</span>
          <Search
            className="text-theme-text-muted pointer-events-none absolute bottom-3 left-3 h-4 w-4"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, number, street"
            className="form-input pl-9"
          />
        </label>
        <label>
          <span className="form-label">Open during</span>
          <select value={decade} onChange={(e) => setDecade(e.target.value)} className="form-input">
            <option value="">Any decade</option>
            {DECADES.map((d) => (
              <option key={d} value={d}>
                the {d}s
              </option>
            ))}
          </select>
        </label>
        {canSeeDrafts && (
          <label>
            <span className="form-label">Publication</span>
            <select value={level} onChange={(e) => setLevel(e.target.value)} className="form-input">
              <option value="">All</option>
              {(Object.keys(PUBLICATION_LEVEL_LABELS) as PublicationLevel[]).map((l) => (
                <option key={l} value={l}>
                  {PUBLICATION_LEVEL_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {error && (
        <div role="alert" className="alert-danger mb-4 rounded-md p-3 text-sm">
          {error}
        </div>
      )}

      {!loading && items.length === 0 ? (
        !error && (
          <EmptyState
            icon={Building2}
            title={narrowed ? 'Nothing matches' : 'No stations yet'}
            description={
              narrowed
                ? 'Try a different search or filter.'
                : canManage
                  ? 'Add the department’s firehouses, past and present, or start one from a building in Facilities.'
                  : 'Nothing has been published yet.'
            }
          />
        )
      ) : (
        <ul className="card-grid" aria-busy={loading}>
          {items.map((item) => (
            <li key={item.id} className="card space-y-1 p-4">
              <Link
                to={`/history/stations/${item.id}`}
                className="touch-target-phone link-underline text-theme-text-primary inline-flex items-center font-semibold break-words"
              >
                {item.name}
              </Link>
              {item.address && <p className="text-theme-text-primary text-sm break-words">{item.address}</p>}
              <p className="text-theme-text-secondary text-sm">
                {[item.number, item.span, item.fate === 'unknown' ? null : STATION_FATE_LABELS[item.fate]]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <div className="flex flex-wrap gap-2">
                {canSeeDrafts && item.publication_level !== 'members' && (
                  <PublicationBadge level={item.publication_level} />
                )}
                {canSeeDrafts && item.is_retired && <span className="badge">Retired</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {(total > PAGE_SIZE || page > 1) && (
        <div className="mt-4">
          <Pagination currentPage={page} totalItems={total} pageSize={PAGE_SIZE} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
};

export default HistoryStationListPage;
