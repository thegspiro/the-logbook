/**
 * One table of the other database: its columns, each with what it holds in the
 * first few rows. Columns run down the page rather than across it, since
 * another application's table can have any number of them.
 */

import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type {
  OutsideColumn,
  OutsideTable,
  OutsideTableSample,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { formatNumber } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';

const examplesOf = (column: OutsideColumn, sample: OutsideTableSample): string => {
  if (!column.readable) return 'Not read (picture or file)';
  const values = sample.rows.map((row) => row[column.name]).filter((value): value is string => Boolean(value));
  if (values.length === 0) return 'Empty';
  if (column.sample_hidden) return 'Filled in, hidden here because of its name';
  return [...new Set(values)].join(' · ');
};

const rowCountOf = (sample: OutsideTableSample): string =>
  sample.row_count_capped ? `More than ${formatNumber(sample.row_count)} rows` : countOf(sample.row_count, 'row');

export const OutsideTableCard: React.FC<{ table: OutsideTable }> = ({ table }) => {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [sample, setSample] = useState<OutsideTableSample | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setSample(await outsideDatabaseService.lookAtTable(table.name));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not read that table'));
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    setOpen(!open);
    if (!open && !sample && !loading) void load();
  };

  return (
    <li>
      <button
        type="button"
        className="hover:bg-theme-surface-hover flex w-full items-start gap-2 p-4 text-left"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {open ? (
          <ChevronDown className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronRight className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        )}
        <span className="min-w-0">
          <span className="text-theme-text-primary block font-medium break-all">{table.name}</span>
          <span className="text-theme-text-secondary block text-sm">
            {table.is_view
              ? 'View'
              : sample
                ? rowCountOf(sample)
                : table.estimated_rows === null
                  ? 'Table'
                  : `About ${countOf(table.estimated_rows, 'row')}`}{' '}
            · {countOf(table.columns.length, 'column')}
            {table.comment && ` · ${table.comment}`}
          </span>
        </span>
      </button>
      <div id={panelId} hidden={!open} className="px-4 pb-4">
        {loading && (
          <p className="text-theme-text-secondary flex items-center gap-2 text-sm" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Reading the first rows
          </p>
        )}
        {error && (
          <div className="alert-danger" role="alert">
            <p>{error}</p>
            <button type="button" className="btn-secondary btn-sm mt-2" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {sample && (
          <dl className="divide-theme-surface-border divide-y">
            {sample.table.columns.map((column) => (
              <div key={column.name} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <dt className="min-w-0">
                  <span className="text-theme-text-primary text-sm font-medium break-all">{column.name}</span>
                  <span className="text-theme-text-secondary block text-xs break-all">
                    {column.column_type}
                    {column.primary_key && ' · identifies the row'}
                  </span>
                </dt>
                <dd className="text-theme-text-secondary min-w-0 text-sm wrap-anywhere">
                  {examplesOf(column, sample)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </li>
  );
};
