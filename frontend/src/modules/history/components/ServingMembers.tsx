/**
 * The members on the roster now, each with their history record or a button to
 * start one. The list itself is the membership's, so nothing here edits it.
 */
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Search, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { EmptyState } from '../../../components/ux/EmptyState';
import { Pagination } from '../../../components/ux/Pagination';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import type { ServingMember } from '../types';
import { PublicationBadge } from './PublicationBadge';

const PAGE_SIZE = 50;

export const ServingMembers: React.FC = () => {
  const navigate = useNavigate();
  const [members, setMembers] = useState<ServingMember[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      historyService
        .listServingMembers({
          search: search.trim() || undefined,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        })
        .then((result) => {
          if (cancelled) return;
          setMembers(result.items);
          setTotal(result.total);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setMembers([]);
          setTotal(0);
          setError(getErrorMessage(err, 'Unable to load the members.'));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, page]);

  const start = async (member: ServingMember) => {
    setStarting(member.user_id);
    try {
      const person = await historyService.createFromMember(member.user_id);
      toast.success(`Record started for ${member.name}`);
      void navigate(`/history/people/${person.id}`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not start this record'));
      setStarting(null);
    }
  };

  return (
    <>
      <div className="card mb-4 p-4">
        <label className="relative block">
          <span className="form-label">Search</span>
          <Search
            className="text-theme-text-muted pointer-events-none absolute bottom-3 left-3 h-4 w-4"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Name"
            className="form-input pl-9"
          />
        </label>
      </div>

      {error && (
        <div role="alert" className="alert-danger mb-4 rounded-md p-3 text-sm">
          {error}
        </div>
      )}

      {!loading && members.length === 0 ? (
        !error && <EmptyState icon={Users} title="No one matches" description="Try a different name." />
      ) : (
        <ul className="card divide-theme-surface-border divide-y" aria-busy={loading}>
          {members.map((member) => (
            <li key={member.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
              <div className="min-w-0 flex-[1_1_10rem]">
                {member.person_id ? (
                  <Link
                    to={`/history/people/${member.person_id}`}
                    className="touch-target-phone link-underline inline-flex items-center font-medium"
                  >
                    {member.name}
                  </Link>
                ) : (
                  <p className="text-theme-text-primary font-medium">{member.name}</p>
                )}
                <p className="text-theme-text-secondary text-sm">
                  {[member.service_years, member.positions.join(', ')].filter(Boolean).join(' · ')}
                </p>
              </div>
              {member.publication_level ? (
                <PublicationBadge level={member.publication_level} />
              ) : (
                <button
                  type="button"
                  className="btn-secondary btn-sm rounded-md"
                  aria-label={`Start record for ${member.name}`}
                  disabled={starting !== null}
                  onClick={() => void start(member)}
                >
                  Start record
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {(total > PAGE_SIZE || page > 1) && (
        <div className="mt-4">
          <Pagination currentPage={page} totalItems={total} pageSize={PAGE_SIZE} onPageChange={setPage} />
        </div>
      )}
    </>
  );
};
