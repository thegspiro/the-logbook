/**
 * MySQL Database
 *
 * A look inside another application's database, for a department running both
 * at once: how to prepare that server, which tables it has, what each column
 * holds, and the hours and sign-ups brought over from it. Looking stores nothing. The
 * connection is set up on the Integrations page; IT administrator only.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Database, Search } from 'lucide-react';
import { Link } from 'react-router';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
import { EmptyState, SkeletonPage } from '../../../components/ux';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type {
  OutsideDatabaseOverview,
  OutsideDatabaseStatus,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { getErrorMessage } from '../../../utils/errorHandling';
import { ConflictsSection } from './ConflictsSection';
import { HoursSection } from './HoursSection';
import { OutsideTableCard } from './OutsideTableCard';
import { ServerInstructions } from './ServerInstructions';
import { SignupsSection } from './SignupsSection';

const WRITE_ACCESS_NOTE: Record<OutsideDatabaseOverview['write_access'], string | null> = {
  none: null,
  can_write:
    'This login can also change the other database. The Logbook only reads, and that server refuses changes over this connection, but a login that can only read is safer. The steps above have the command that makes one.',
  unknown: 'The other server did not say what this login is allowed to do. The Logbook only reads, whatever it allows.',
};

const OutsideDatabasePage: React.FC = () => {
  const [status, setStatus] = useState<OutsideDatabaseStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [overview, setOverview] = useState<OutsideDatabaseOverview | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookError, setLookError] = useState<string | null>(null);
  const [pulls, setPulls] = useState(0);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setStatus(await outsideDatabaseService.getStatus());
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const look = async () => {
    setLooking(true);
    setLookError(null);
    try {
      setOverview(await outsideDatabaseService.look());
    } catch (err: unknown) {
      setLookError(getErrorMessage(err, 'Could not read the other database'));
    } finally {
      setLooking(false);
    }
  };

  const pulled = () => setPulls((count) => count + 1);
  const note = overview && WRITE_ACCESS_NOTE[overview.write_access];

  return (
    <div className="min-h-screen max-w-5xl p-4 sm:p-6">
      <AdminPageHeader
        title="MySQL Database"
        description="Bring hours and event sign-ups over from another application while the department runs both. The Logbook only reads its database."
        className="mb-6"
      />

      {loadFailed ? (
        <LoadFailedNotice message="The connection could not be loaded." onRetry={() => void load()} />
      ) : !status ? (
        <SkeletonPage rows={3} showStats={false} />
      ) : (
        <div className="space-y-6">
          <ServerInstructions
            database={status.database}
            seenAs={overview?.seen_as ?? null}
            defaultOpen={!status.connected}
          />

          {!status.connected ? (
            <EmptyState
              icon={Database}
              title="Not connected yet"
              description="Enter the server address and login on the Integrations page, under MySQL Database."
            >
              <Link to="/integrations" className="btn-primary">
                Go to Integrations
              </Link>
            </EmptyState>
          ) : (
            <>
              <section className="card p-4 sm:p-6" aria-labelledby="outside-look-heading">
                <h2 id="outside-look-heading" className="text-theme-text-primary text-lg font-semibold">
                  What the other database holds
                </h2>
                <p className="text-theme-text-secondary mt-1 text-sm break-words">
                  {status.database} on {status.host}, as {status.username}. Looking lists the tables. Opening one shows
                  a few example values. None of it is saved in The Logbook.
                </p>
                <button
                  type="button"
                  className="btn-primary mt-4 inline-flex items-center gap-2"
                  disabled={looking}
                  onClick={() => void look()}
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  {looking ? 'Looking…' : overview ? 'Look again' : 'Look inside'}
                </button>

                {lookError && (
                  <p className="alert-danger mt-4" role="alert">
                    {lookError}
                  </p>
                )}
                {note && <p className="alert-warning mt-4">{note}</p>}

                {overview && (
                  <>
                    <p className="text-theme-text-secondary mt-4 text-sm" role="status">
                      {overview.tables_truncated
                        ? `The first ${countOf(overview.tables.length, 'table')}`
                        : countOf(overview.tables.length, 'table')}{' '}
                      found. Server version {overview.server_version}.
                    </p>
                    {overview.tables.length === 0 ? (
                      <p className="text-theme-text-secondary mt-2 text-sm">
                        This login can open the database but may not read any table in it. Grant it SELECT, then look
                        again.
                      </p>
                    ) : (
                      <ul className="divide-theme-surface-border border-theme-surface-border mt-3 divide-y rounded-md border">
                        {overview.tables.map((table) => (
                          <OutsideTableCard key={table.name} table={table} />
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </section>
              <ConflictsSection pulled={pulls} />
              <HoursSection overview={overview} looking={looking} onLook={() => void look()} onPulled={pulled} />
              <SignupsSection overview={overview} looking={looking} onLook={() => void look()} onPulled={pulled} />
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default OutsideDatabasePage;
