/**
 * Blocked Countries Table
 */

import React from 'react';
import { Globe, Trash2 } from 'lucide-react';
import { COUNTRY_RISK_LEVEL_COLORS } from '../../../constants/ipSecurity';
import { formatDateTime } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import type { CountryBlockRule } from '../types';

interface BlockedCountriesTableProps {
  countries: CountryBlockRule[];
  /** Left out where the server refuses changes: no Actions column is shown. */
  onRemove?: ((countryCode: string) => void) | undefined;
  /** A removal is in flight; Unblock is held so a second tap cannot repeat it. */
  removing?: boolean;
}

export const BlockedCountriesTable: React.FC<BlockedCountriesTableProps> = ({
  countries,
  onRemove,
  removing = false,
}) => {
  const tz = useTimezone();
  if (countries.length === 0) {
    return (
      <div className="text-theme-text-muted py-12 text-center">
        <Globe className="mx-auto mb-3 h-12 w-12 opacity-50" />
        <p>No countries have been blocked here.</p>
        <p className="mt-1 text-sm">Countries blocked in the server's BLOCKED_COUNTRIES setting are not listed.</p>
      </div>
    );
  }

  return (
    <div className="rwd-table-container overflow-x-auto">
      <table className="rwd-table rwd-table-wide w-full text-sm">
        <thead>
          <tr className="border-theme-surface-border text-theme-text-muted border-b text-left">
            <th scope="col" className="px-4 py-3 font-medium">
              Country
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Code
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Risk Level
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Reason
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Blocked Attempts
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Added
            </th>
            {onRemove && (
              <th scope="col" className="px-4 py-3 font-medium">
                Actions
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {countries.map((c) => (
            <tr
              key={c.id}
              className="border-theme-surface-border/50 hover:bg-theme-surface-hover border-b transition-colors"
            >
              <td data-label="Country" className="text-theme-text-primary px-4 py-3 font-medium">
                {c.countryName ?? c.countryCode}
              </td>
              <td data-label="Code" className="text-theme-text-secondary px-4 py-3 font-mono">
                {c.countryCode}
              </td>
              <td data-label="Risk Level" className="px-4 py-3">
                {c.riskLevel && (
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${COUNTRY_RISK_LEVEL_COLORS[c.riskLevel] ?? ''}`}
                  >
                    {c.riskLevel}
                  </span>
                )}
              </td>
              <td data-label="Reason" className="text-theme-text-secondary px-4 py-3">
                <div className="max-w-xs min-w-0 break-words">{c.reason}</div>
              </td>
              <td data-label="Blocked Attempts" className="text-theme-text-muted px-4 py-3">
                {c.blockedAttemptsCount ?? 0}
              </td>
              <td data-label="Added" className="text-theme-text-muted px-4 py-3">
                {c.createdAt ? formatDateTime(c.createdAt, tz) : '—'}
              </td>
              {onRemove && (
                <td data-label="Actions" className="px-4 py-3">
                  {/* btn-icon carries the 44px touch minimum the bare p-1.5 box
                    (28px) was missing. */}
                  <button
                    type="button"
                    onClick={() => onRemove(c.countryCode)}
                    disabled={removing}
                    aria-label={`Unblock ${c.countryCode}`}
                    title={`Unblock ${c.countryCode}`}
                    className="btn-icon text-red-700 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
