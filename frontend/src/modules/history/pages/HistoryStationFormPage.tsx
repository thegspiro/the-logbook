/**
 * Adding or describing a station: its name and number, address, when it
 * opened and closed, what became of it, and its names over time. A new
 * station can instead start from a building in the Facilities module, which
 * copies its name, number and address once; nothing syncs afterwards.
 *
 * A new station is created by name through the station list, then filled in,
 * so the two can never disagree about which names exist. On an edit, a change
 * to anything a reader sees is recorded as substantial whatever is chosen
 * here: the server decides.
 */
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import toast from 'react-hot-toast';
import { Breadcrumbs } from '../../../components/ux/Breadcrumbs';
import { SkeletonPage } from '../../../components/ux/Skeleton';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { EditKindChoice } from '../components/EditKindChoice';
import { PartialDateInput } from '../components/PartialDateInput';
import { StationNamesEditor } from '../components/StationNamesEditor';
import { historyListService, historyMediaService, historyStationService } from '../services/api';
import {
  STATION_FATE_LABELS,
  type EditKind,
  type HistorySource,
  type StationFacilityOption,
  type StationFate,
  type StationFullView,
} from '../types';
import { EMPTY_STATION_FORM, stationFormFrom, stationForUpdate, type StationForm } from '../utils/stationCatalogue';

type TextKey = {
  [K in keyof StationForm]: StationForm[K] extends string ? K : never;
}[keyof StationForm];

const facilityText = (option: StationFacilityOption): string =>
  [
    option.name,
    option.facility_number ? `No. ${option.facility_number}` : null,
    option.address,
    option.is_archived ? 'archived' : null,
  ]
    .filter(Boolean)
    .join(' · ');

const FromFacilities: React.FC<{ onCreated: (item: StationFullView) => void }> = ({ onCreated }) => {
  const [options, setOptions] = useState<StationFacilityOption[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    historyStationService
      .facilityOptions()
      .then(setOptions)
      .catch(() => setOptions([]));
  }, []);

  if (!options || options.length === 0) return null;

  const start = async () => {
    setSaving(true);
    try {
      onCreated(await historyStationService.createFromFacility(chosen));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not start a station from this facility'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="from-facility-heading" className="card mb-4 space-y-3 p-4">
      <h2 id="from-facility-heading" className="text-theme-text-primary text-lg font-semibold">
        Start from a Facilities record
      </h2>
      <p className="text-theme-text-secondary text-sm">
        Copies the building’s name, number and address once. Nothing syncs afterwards.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-[1_1_14rem]">
          <span className="form-label">Facility</span>
          <select value={chosen} onChange={(e) => setChosen(e.target.value)} className="form-input">
            <option value="">Choose a facility</option>
            {options.map((option) => (
              <option key={option.id} value={option.id} disabled={Boolean(option.history_station_id)}>
                {facilityText(option)}
                {option.history_station_id ? ' · already in History' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn-primary rounded-md px-3 py-2 text-sm"
          disabled={!chosen || saving}
          onClick={() => void start()}
        >
          Start record
        </button>
      </div>
    </section>
  );
};

/** Which Facilities building this station is, for the archive's keepers. A
 * link copies nothing and can be changed or removed at any time. */
const FacilityLink: React.FC<{ item: StationFullView; onChanged: (item: StationFullView) => void }> = ({
  item,
  onChanged,
}) => {
  const [options, setOptions] = useState<StationFacilityOption[] | null>(null);
  const [chosen, setChosen] = useState(item.facility_id ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    historyStationService
      .facilityOptions()
      .then(setOptions)
      .catch(() => setOptions([]));
  }, []);

  if (!options) return null;

  const save = async () => {
    setSaving(true);
    try {
      onChanged(await historyStationService.linkFacility(item.id, chosen || null));
      toast.success(chosen ? 'Linked' : 'Link removed');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not change the Facilities link'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="facility-link-heading" className="card space-y-3 p-4 sm:p-5">
      <h2 id="facility-link-heading" className="text-theme-text-primary text-lg font-semibold">
        Facilities record
      </h2>
      <p className="text-theme-text-secondary text-sm">
        Which building in the Facilities module this station is. Only the archive’s keepers see the link; nothing is
        copied or synced.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-[1_1_14rem]">
          <span className="form-label">Facility</span>
          <select value={chosen} onChange={(e) => setChosen(e.target.value)} className="form-input" disabled={saving}>
            <option value="">Not linked</option>
            {options.map((option) => (
              <option
                key={option.id}
                value={option.id}
                disabled={Boolean(option.history_station_id) && option.history_station_id !== item.id}
              >
                {facilityText(option)}
                {option.history_station_id && option.history_station_id !== item.id
                  ? ' · linked to another station'
                  : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn-secondary rounded-md px-3 py-2 text-sm"
          disabled={saving || chosen === (item.facility_id ?? '')}
          onClick={() => void save()}
        >
          Save link
        </button>
      </div>
    </section>
  );
};

export const HistoryStationFormPage: React.FC = () => {
  const { stationId } = useParams();
  const navigate = useNavigate();
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const [item, setItem] = useState<StationFullView | null>(null);
  const [form, setForm] = useState<StationForm | null>(stationId ? null : EMPTY_STATION_FORM);
  const [sources, setSources] = useState<HistorySource[]>([]);
  const [editKind, setEditKind] = useState<EditKind>('minor');
  const [editNote, setEditNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A new station is made from its name first, then given its details. When
  // the details are refused, the draft exists: the next save updates it
  // rather than adding the name again, and the form keeps what was typed.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // The form as it was opened: any change to it makes another object.
  const [opened, setOpened] = useState(form);
  const cancel = useDiscardGuard({
    isDirty: form !== opened,
    onClose: () => {
      const kept = item?.id ?? createdId;
      void navigate(kept ? `/history/stations/${kept}` : '/history/stations');
    },
  });

  useEffect(() => {
    void historyMediaService
      .listSources(true)
      .then(setSources)
      .catch(() => setSources([]));
    if (!stationId) return;
    historyStationService
      .getStation(stationId)
      .then((loaded) => {
        if (loaded.view !== 'full') {
          setError('Only the archive’s keepers can edit a station.');
          return;
        }
        setItem(loaded);
        const filled = stationFormFrom(loaded);
        setForm(filled);
        setOpened(filled);
      })
      .catch((err: unknown) => setError(getErrorMessage(err, 'Unable to load this station.')));
  }, [stationId]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <div role="alert" className="alert-danger rounded-md p-3 text-sm">
          {error}
        </div>
      </div>
    );
  }
  if (!form) return <SkeletonPage />;

  const facilitiesOn = !modulesLoading && isModuleOn('facilities');

  const set = <K extends keyof StationForm>(key: K, value: StationForm[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));

  const text = (key: TextKey, label: string, maxLength: number, wide = false) => (
    <label className={wide ? 'block sm:col-span-2' : 'block'}>
      <span className="form-label">{label}</span>
      <input
        value={form[key]}
        maxLength={maxLength}
        onChange={(e) => set(key, e.target.value)}
        className="form-input"
        disabled={saving}
      />
    </label>
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Enter a name');
      return;
    }
    setSaving(true);
    setSaveError(null);
    let id = item?.id ?? createdId;
    try {
      if (!id) {
        id = (await historyListService.create('stations', form.name.trim())).id;
        setCreatedId(id);
      }
      await historyStationService.updateStation(id, {
        ...stationForUpdate(form),
        edit_kind: editKind,
        edit_note: editNote.trim() || undefined,
      });
      toast.success(item ? 'Saved' : 'Station added as a draft');
      void navigate(`/history/stations/${id}`);
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Could not save this station');
      toast.error(message);
      setSaveError(
        id && !item
          ? `The station was added as a draft with its name, but its details were not saved: ${message}`
          : message
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <Breadcrumbs
        items={[
          { label: 'History', path: '/history' },
          { label: 'Stations', path: '/history/stations' },
          ...(item
            ? [{ label: item.name, path: `/history/stations/${item.id}` }, { label: 'Edit' }]
            : [{ label: 'New' }]),
        ]}
      />
      <h1 className="text-theme-text-primary mb-4 text-2xl font-bold">
        {item ? `Edit ${item.name}` : 'Add a station'}
      </h1>

      {!item && !createdId && facilitiesOn && (
        <FromFacilities
          onCreated={(created) => {
            toast.success('Record started as a draft');
            void navigate(`/history/stations/${created.id}`);
          }}
        />
      )}

      <form onSubmit={(e) => void save(e)} className="space-y-4">
        <section className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5" aria-label="The station">
          <label className="block">
            <span className="form-label">
              Name<span aria-hidden="true"> *</span>
            </span>
            <input
              value={form.name}
              maxLength={150}
              required
              placeholder="Central Station"
              onChange={(e) => set('name', e.target.value)}
              className="form-input"
              disabled={saving}
            />
          </label>
          {text('number', 'Number', 20)}
          {text('address', 'Address', 255, true)}
          <PartialDateInput
            label="Opened"
            value={form.opened_date}
            precision={form.opened_precision}
            circa={form.opened_circa}
            disabled={saving}
            onChange={(next) =>
              setForm({ ...form, opened_date: next.value, opened_precision: next.precision, opened_circa: next.circa })
            }
          />
          <PartialDateInput
            label="Closed"
            value={form.closed_date}
            precision={form.closed_precision}
            circa={form.closed_circa}
            disabled={saving}
            onChange={(next) =>
              setForm({ ...form, closed_date: next.value, closed_precision: next.precision, closed_circa: next.circa })
            }
          />
          <label className="block">
            <span className="form-label">What became of it</span>
            <select
              value={form.fate}
              onChange={(e) => set('fate', e.target.value as StationFate)}
              className="form-input"
              disabled={saving}
            >
              {(Object.keys(STATION_FATE_LABELS) as StationFate[]).map((key) => (
                <option key={key} value={key}>
                  {STATION_FATE_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
          {text('current_use', 'In use today as', 255)}
          <label className="block sm:col-span-2">
            <span className="form-label">Description</span>
            <textarea
              value={form.description}
              rows={4}
              maxLength={20000}
              onChange={(e) => set('description', e.target.value)}
              className="form-input"
              disabled={saving}
            />
          </label>
          <label className="block">
            <span className="form-label">Source or donor</span>
            <select
              value={form.source_id}
              onChange={(e) => set('source_id', e.target.value)}
              className="form-input"
              disabled={saving}
            >
              <option value="">Not recorded</option>
              {sources
                .filter((s) => !s.is_retired || s.id === form.source_id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block sm:col-span-2">
            <span className="form-label">Research notes (Historian only)</span>
            <textarea
              value={form.research_notes}
              rows={3}
              maxLength={20000}
              onChange={(e) => set('research_notes', e.target.value)}
              className="form-input"
              disabled={saving}
            />
          </label>
        </section>

        <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="station-form-names-heading">
          <h2 id="station-form-names-heading" className="text-theme-text-primary text-lg font-semibold">
            Names over time
          </h2>
          <p className="text-theme-text-secondary text-sm">
            Earlier and later names and numbers the station went by. Search finds the station by any of them.
          </p>
          <StationNamesEditor value={form.names} onChange={(next) => set('names', next)} disabled={saving} />
        </section>

        {item && (
          <EditKindChoice
            kind={editKind}
            onKindChange={setEditKind}
            note={editNote}
            onNoteChange={setEditNote}
            isPublic={item.publication_level === 'public'}
            changesWaiting={item.public_changes_pending}
          />
        )}
        {saveError && (
          <div role="alert" className="alert-danger rounded-md p-3 text-sm">
            {saveError}
          </div>
        )}
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className="btn-primary rounded-md px-4 py-2 text-sm font-medium">
            {saving ? 'Saving…' : item ? 'Save' : 'Add station'}
          </button>
          <button type="button" onClick={cancel} className="btn-secondary rounded-md px-4 py-2 text-sm">
            Cancel
          </button>
        </div>
      </form>

      {item && facilitiesOn && (
        <div className="mt-6">
          <FacilityLink item={item} onChanged={setItem} />
        </div>
      )}
    </div>
  );
};

export default HistoryStationFormPage;
