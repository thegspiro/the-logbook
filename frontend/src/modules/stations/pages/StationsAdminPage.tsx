/** Shared stations: adding, changing, switching off and removing them. */
import React, { useCallback, useEffect, useState } from 'react';
import { MonitorSmartphone, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { EmptyState } from '../../../components/ux/EmptyState';
import { PromptDialog } from '../../../components/ux/PromptDialog';
import { SkeletonCard } from '../../../components/ux/Skeleton';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { StationFormModal } from '../components/StationFormModal';
import { stationService } from '../services/api';
import type { Station, StationArea } from '../types';

const REFRESH_MS = 10_000;

type Dialog =
  { kind: 'add'; code: string } | { kind: 'edit'; station: Station } | { kind: 'connect'; station: Station };

/** The code in the link the station's own screen shows, `#setup=ABCD-EFGH`. */
function setupCodeFromLink(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('setup') ?? '';
}

function stateOf(station: Station): { label: string; badge: string } {
  if (!station.is_active)
    return { label: 'Switched off', badge: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100' };
  if (!station.device_connected)
    return { label: 'No screen connected', badge: 'bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-50' };
  if (station.signed_in_name)
    return { label: 'In use', badge: 'bg-blue-100 text-blue-900 dark:bg-blue-900 dark:text-blue-50' };
  return { label: 'Ready', badge: 'bg-green-100 text-green-900 dark:bg-green-900 dark:text-green-50' };
}

const StationsAdminPage: React.FC = () => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const [stations, setStations] = useState<Station[] | null>(null);
  const [areas, setAreas] = useState<StationArea[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  // Scanned from the station's screen: straight to the form, code filled in.
  useEffect(() => {
    const takeCode = () => {
      const code = setupCodeFromLink();
      if (!code) return;
      setDialog({ kind: 'add', code });
      // The code works once, so a reload must not offer it again.
      window.history.replaceState(window.history.state, '', window.location.pathname);
    };
    takeCode();
    // The next station's link, opened in the same tab, changes only the part of
    // the address after the #, which does not load the page again.
    window.addEventListener('hashchange', takeCode);
    return () => window.removeEventListener('hashchange', takeCode);
  }, []);

  const load = useCallback(async ({ background = false } = {}) => {
    try {
      const [found, options] = await Promise.all([
        stationService.list({ background }),
        stationService.listAreas({ background }),
      ]);
      setStations(found);
      setAreas(options);
      setError(null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load the stations.'));
    }
  }, []);

  // Kept current while open: who is signed in where is what it is read for, and
  // a screen just added connects a moment later.
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load({ background: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (station: Station, action: () => Promise<unknown>, done: string) => {
    setBusyId(station.id);
    try {
      await action();
      toast.success(done);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusyId(null);
    }
    await load();
  };

  const turnOff = async (station: Station) => {
    const agreed = await confirm({
      title: `Switch off ${station.name}?`,
      message: station.signed_in_name
        ? `${station.signed_in_name} is signed in there and will be signed out now. Nobody can sign in at it until you switch it back on.`
        : 'Nobody can sign in at it until you switch it back on.',
      confirmLabel: 'Switch off',
      cancelLabel: 'Leave it on',
    });
    if (agreed) await act(station, () => stationService.turnOff(station.id), `${station.name} is switched off`);
  };

  const remove = async (station: Station) => {
    const agreed = await confirm({
      title: `Remove ${station.name}?`,
      message:
        'Anybody signed in there is signed out now, and its screen goes back to asking to be set up. The audit log keeps its history.',
      confirmLabel: 'Remove',
      cancelLabel: 'Keep it',
    });
    if (agreed) await act(station, () => stationService.remove(station.id), `${station.name} was removed`);
  };

  const areaLabel = (key: string) => areas.find((area) => area.key === key)?.label ?? key;

  return (
    <div data-page-main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <AdminPageHeader
        title="Shared Stations"
        className="mb-6"
        description="Touchscreens that members sign in to with their phone, and that sign them out again."
        actions={
          <button
            type="button"
            onClick={() => setDialog({ kind: 'add', code: '' })}
            className="btn-primary inline-flex items-center gap-2"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add a station
          </button>
        }
      />

      {error && stations === null ? (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3">
          <p className="text-theme-alert-danger-text">{error}</p>
          <button type="button" onClick={() => void load()} className="btn-secondary">
            Try again
          </button>
        </div>
      ) : stations === null ? (
        <SkeletonCard />
      ) : stations.length === 0 ? (
        <EmptyState
          icon={MonitorSmartphone}
          title="No stations yet"
          description="Set up a Raspberry Pi or another computer with a touchscreen, then add it here with the code on its screen."
        />
      ) : (
        <ul className="card-grid">
          {stations.map((station) => {
            const state = stateOf(station);
            return (
              <li key={station.id} className="card flex flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-theme-text-primary text-lg font-bold break-words">{station.name}</h2>
                    {station.location_name && (
                      <p className="text-theme-text-secondary text-sm break-words">{station.location_name}</p>
                    )}
                  </div>
                  <span className={`badge ${state.badge} shrink-0`}>{state.label}</span>
                </div>
                <dl className="text-theme-text-secondary flex-1 space-y-1 text-sm">
                  <div>
                    <dt className="inline font-medium">Opens: </dt>
                    <dd className="inline">{station.areas.map(areaLabel).join(', ')}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">Signed in now: </dt>
                    <dd className="inline">
                      {station.signed_in_name
                        ? `${station.signed_in_name}, since ${formatDateTime(station.signed_in_since, tz)}`
                        : 'Nobody'}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">Last used: </dt>
                    <dd className="inline">
                      {station.last_used_at ? formatDateTime(station.last_used_at, tz) : 'Never'}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">Screen last seen: </dt>
                    <dd className="inline">
                      {station.last_seen_at ? formatDateTime(station.last_seen_at, tz) : 'Never'}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDialog({ kind: 'edit', station })}
                    className="btn-secondary text-sm"
                    aria-label={`Edit ${station.name}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busyId === station.id}
                    onClick={() =>
                      station.is_active
                        ? void turnOff(station)
                        : void act(station, () => stationService.turnOn(station.id), `${station.name} is switched on`)
                    }
                    className="btn-secondary text-sm"
                    aria-label={`Switch ${station.is_active ? 'off' : 'on'} ${station.name}`}
                  >
                    {station.is_active ? 'Switch off' : 'Switch on'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === station.id}
                    onClick={() => setDialog({ kind: 'connect', station })}
                    className="btn-secondary text-sm"
                    aria-label={`Replace screen of ${station.name}`}
                  >
                    Replace screen
                  </button>
                  <button
                    type="button"
                    disabled={busyId === station.id}
                    onClick={() => void remove(station)}
                    className="btn-secondary text-sm"
                    aria-label={`Remove ${station.name}`}
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <StationFormModal
          key={dialog.kind === 'edit' ? dialog.station.id : dialog.code}
          station={dialog.kind === 'edit' ? dialog.station : null}
          setupCode={dialog.kind === 'add' ? dialog.code : ''}
          areas={areas}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
      {dialog?.kind === 'connect' && (
        <PromptDialog
          isOpen
          title={`Replace the screen of ${dialog.station.name}`}
          message="Enter the setup code on the new screen. The old one stops working at once, and the station keeps its name, room and areas."
          label="Setup code"
          maxLength={12}
          confirmLabel="Use the new screen"
          onClose={() => setDialog(null)}
          onSubmit={(code) => {
            const { station } = dialog;
            setDialog(null);
            void act(
              station,
              () => stationService.connect(station.id, code),
              `${station.name} moved to its new screen`
            );
          }}
        />
      )}
    </div>
  );
};

export default StationsAdminPage;
