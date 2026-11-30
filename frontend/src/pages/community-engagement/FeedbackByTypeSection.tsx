/**
 * Requester feedback by outreach type, on the Outreach Impact tab.
 *
 * The rows and their averages are the backend's (community_engagement_service
 * and OutreachFeedbackService.rating_by_type) and add up to the headline's
 * response count; this only lays them out. Hidden until someone has answered,
 * like the headline line above it.
 */

import React from 'react';
import type { CommunityFeedbackType } from '../../services/api';
import { formatNumber } from '../../utils/dateFormatting';
import { averageRatingText } from './communityEngagement';

interface FeedbackByTypeSectionProps {
  types: CommunityFeedbackType[];
  scaleMax: number | null | undefined;
  periodLabel: string;
}

const FeedbackByTypeSection: React.FC<FeedbackByTypeSectionProps> = ({ types, scaleMax, periodLabel }) => {
  if (types.length === 0) return null;
  return (
    <section className="card rwd-table-container mb-5 overflow-hidden p-0" aria-labelledby="ce-feedback-type-heading">
      <div className="px-4 py-3">
        <h3 id="ce-feedback-type-heading" className="text-theme-text-primary text-sm font-semibold">
          Requester feedback by type
        </h3>
        <p className="text-theme-text-muted text-xs">Responses received, {periodLabel}</p>
      </div>
      <table className="rwd-table w-full text-sm" aria-labelledby="ce-feedback-type-heading">
        <thead className="bg-theme-surface-secondary text-theme-text-muted text-left text-xs">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Type
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Responses
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Average rating
            </th>
          </tr>
        </thead>
        <tbody className="divide-theme-surface-border divide-y">
          {types.map((t) => (
            <tr key={t.label}>
              <td data-label="Type" className="rwd-table-lead text-theme-text-primary px-4 py-2">
                {t.label}
              </td>
              <td data-label="Responses" className="text-theme-text-secondary px-4 py-2 text-right tabular-nums">
                {formatNumber(t.responses)}
              </td>
              <td
                data-label="Average rating"
                className="text-theme-text-secondary px-4 py-2 text-right whitespace-nowrap tabular-nums"
              >
                {averageRatingText(t.average_rating, scaleMax)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};

export default FeedbackByTypeSection;
