/**
 * Every requester's feedback in a period, as officers read it on the Outreach
 * Requests tab.
 *
 * The backend decides the order (low ratings not yet followed up first, then
 * those followed up, then newest) and which ratings are low — the bottom three-fifths of the rating's scale, the same
 * rule the coordinator notice flags by — so this list only presents it
 * (pitfall #29). A row opens the request, where the answers are read.
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { MessageSquare } from 'lucide-react';
import { outreachFeedbackService } from '../../services/outreachFeedbackServices';
import type { CommunityPeriod } from '../../services/communicationsServices';
import type { OutreachFeedbackList } from '../../types/event';
import { COMMUNITY_PERIODS } from '../community-engagement/communityEngagement';
import { useTimezone } from '../../hooks/useTimezone';
import { formatDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';

interface RequestFeedbackListProps {
  period: CommunityPeriod;
  onPeriodChange: (period: CommunityPeriod) => void;
}

const ratingLabel = (rating: number | null, scale: number | null): string => {
  if (rating == null) return 'No rating';
  return scale ? `Rated ${rating} of ${scale}` : `Rated ${rating}`;
};

const RequestFeedbackList: React.FC<RequestFeedbackListProps> = ({ period, onPeriodChange }) => {
  const tz = useTimezone();
  const [list, setList] = useState<OutreachFeedbackList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setList(null);
    setError(null);
    outreachFeedbackService
      .listFeedback(period)
      .then((result) => {
        if (!cancelled) setList(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'The feedback could not be loaded'));
      });
    return () => {
      cancelled = true;
    };
  }, [period]);

  const low = list ? list.responses.filter((r) => r.low_rating).length : 0;
  const open = list ? list.responses.filter((r) => r.low_rating && !r.follow_up).length : 0;
  const periodLabel = COMMUNITY_PERIODS.find((p) => p.value === period)?.label ?? '';

  return (
    <section aria-labelledby="request-feedback-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="request-feedback-heading" className="text-theme-text-primary text-base font-semibold">
            Requester feedback
          </h3>
          {list && list.responses.length > 0 && (
            <p className="text-theme-text-muted text-sm">
              {list.responses.length} {list.responses.length === 1 ? 'response' : 'responses'}
              {low > 0 &&
                `, ${low} with a low rating${open > 0 ? ` (${open} not yet followed up, listed first)` : ', all followed up'}`}
            </p>
          )}
        </div>
        <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
          Period
          <select
            value={period}
            onChange={(e) => onPeriodChange(e.target.value as CommunityPeriod)}
            className="form-input w-auto text-sm"
          >
            {COMMUNITY_PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? (
        <p className="alert-danger text-sm" role="alert">
          {error}
        </p>
      ) : list === null ? (
        <p className="text-theme-text-muted text-sm">Loading…</p>
      ) : list.responses.length === 0 ? (
        <div className="bg-theme-surface-secondary rounded-lg px-4 py-10 text-center">
          <MessageSquare className="text-theme-text-muted mx-auto mb-3 h-8 w-8" aria-hidden="true" />
          <p className="text-theme-text-muted text-sm">
            No feedback received{periodLabel ? ` (${periodLabel.toLowerCase()})` : ''}. Requesters are asked once a
            request is Completed.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {list.responses.map((r) => (
            <li key={r.request_id}>
              <Link
                to={`/events/admin/requests/${r.request_id}`}
                className="card hover:border-theme-text-muted flex flex-wrap items-start justify-between gap-x-4 gap-y-1 p-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="text-theme-text-primary font-medium break-words">
                    {r.organization_name || r.contact_name}
                  </p>
                  <p className="text-theme-text-muted text-xs">
                    {r.organization_name ? `${r.contact_name} · ` : ''}
                    {r.outreach_type}
                    {r.event_date ? ` · ${formatDate(r.event_date, tz)}` : ''}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-theme-text-primary flex items-center justify-end gap-2 font-semibold">
                    {r.low_rating &&
                      (r.follow_up ? (
                        <span className="rounded-sm bg-green-800 px-1.5 py-0.5 text-xs font-medium text-white">
                          Low rating · followed up
                        </span>
                      ) : (
                        <span className="rounded-sm bg-red-800 px-1.5 py-0.5 text-xs font-medium text-white">
                          Low rating
                        </span>
                      ))}
                    {ratingLabel(r.rating, list.rating_scale_max)}
                  </p>
                  <p className="text-theme-text-muted text-xs">Received {formatDate(r.submitted_at, tz)}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default RequestFeedbackList;
