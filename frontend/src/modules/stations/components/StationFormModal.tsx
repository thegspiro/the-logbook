import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { FormField } from '../../../components/ux/FormField';
import { locationsService } from '../../../services/facilitiesServices';
import type { Location } from '../../../services/communicationsServices';
import { blankToNull } from '../../../utils/formValues';
import { getErrorMessage } from '../../../utils/errorHandling';
import { stationService } from '../services/api';
import type { Station, StationArea } from '../types';

interface StationFormModalProps {
  /** The station being changed; null registers a new one. */
  station: Station | null;
  areas: StationArea[];
  setupCode: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Mounted when opened and unmounted when closed, so its fields start fresh. */
export const StationFormModal: React.FC<StationFormModalProps> = ({
  station,
  areas,
  setupCode: initialCode,
  onClose,
  onSaved,
}) => {
  const [code, setCode] = useState(initialCode);
  // A code runs out in minutes, so the manager may scan a new one part-way
  // through: only the code changes, and what they have filled in stays.
  const [scannedCode, setScannedCode] = useState(initialCode);
  if (initialCode !== scannedCode) {
    setScannedCode(initialCode);
    setCode(initialCode);
  }
  const [name, setName] = useState(station?.name ?? '');
  const [chosen, setChosen] = useState<string[]>(station?.areas ?? []);
  const [locationId, setLocationId] = useState(station?.location_id ?? '');
  const [cardSignIn, setCardSignIn] = useState(station?.card_sign_in ?? true);
  const [showCheckIn, setShowCheckIn] = useState(station?.show_check_in ?? false);
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationsFailed, setLocationsFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    locationsService
      .getLocations({ is_active: true })
      .then((found) => current && setLocations(found))
      .catch(() => current && setLocationsFailed(true));
    return () => {
      current = false;
    };
  }, []);

  const toggle = (key: string) =>
    setChosen((keys) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]));

  const save = async () => {
    setError(null);
    if (!station && !code.trim()) {
      setError('Enter the setup code shown on the station’s screen.');
      return;
    }
    if (!name.trim()) {
      setError('Give the station a name.');
      return;
    }
    if (chosen.length === 0) {
      setError('Choose at least one area.');
      return;
    }
    setSaving(true);
    try {
      if (station) {
        await stationService.update(station.id, {
          name: name.trim(),
          areas: chosen,
          location_id: blankToNull(locationId),
          card_sign_in: cardSignIn,
          show_check_in: showCheckIn && locationId !== '',
        });
        toast.success('Station saved');
      } else {
        await stationService.register({
          setup_code: code.trim(),
          name: name.trim(),
          areas: chosen,
          location_id: locationId || undefined,
          card_sign_in: cardSignIn,
          show_check_in: showCheckIn && locationId !== '',
        });
        toast.success('Station added. Its screen will show its sign-in code in a moment.');
      }
      onSaved();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The station could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  // The linked room may have been archived since; it still has to show.
  const linkedMissing = station?.location_id && !locations.some((l) => l.id === station.location_id);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={station ? `Edit ${station.name}` : 'Add a station'}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary w-full sm:w-auto">
            {saving ? 'Saving' : station ? 'Save' : 'Add station'}
          </button>
          <button type="button" onClick={onClose} className="btn-secondary w-full sm:w-auto">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {error && (
          <p role="alert" className="alert-danger text-theme-alert-danger-text text-sm">
            {error}
          </p>
        )}
        {!station && (
          <FormField label="Setup code" required hint="Shown on the station's own screen.">
            {(field) => (
              <input
                {...field}
                className="form-input font-mono uppercase"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={12}
              />
            )}
          </FormField>
        )}
        <FormField label="Name" required hint="Members see this on the station and on their phone." maxLength={100}>
          {(field) => (
            <input
              {...field}
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Quartermaster's office"
            />
          )}
        </FormField>
        <FormField
          label="Room"
          optional
          hint={locationsFailed ? 'The list of rooms could not be loaded.' : 'The room the station is in.'}
        >
          {(field) => (
            <select
              {...field}
              className="form-input"
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              <option value="">Not linked to a room</option>
              {linkedMissing && <option value={station.location_id ?? ''}>{station.location_name}</option>}
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <fieldset>
          <legend className="form-label">What it opens</legend>
          <p className="text-theme-text-secondary mb-2 text-sm">
            A member never gets more here than their own access allows.
          </p>
          <div className="space-y-1">
            {areas.map((area) => (
              <label key={area.key} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                <input
                  type="checkbox"
                  className="form-checkbox mt-0.5"
                  checked={chosen.includes(area.key)}
                  onChange={() => toggle(area.key)}
                />
                <span>
                  <span className="text-theme-text-primary block font-medium">{area.label}</span>
                  <span className="text-theme-text-secondary block text-sm">
                    {area.description}
                    {!area.available && ' This part of The Logbook is switched off for your department.'}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="form-label">How members sign in</legend>
          <p className="text-theme-text-secondary mb-2 text-sm">
            Scanning the station&apos;s code with their phone always works.
          </p>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
            <input
              type="checkbox"
              className="form-checkbox mt-0.5"
              checked={cardSignIn}
              onChange={(e) => setCardSignIn(e.target.checked)}
            />
            <span>
              <span className="text-theme-text-primary block font-medium">Also take an ID card and PIN</span>
              <span className="text-theme-text-secondary block text-sm">
                For members without their phone. The station needs a barcode or NFC reader.
              </span>
            </span>
          </label>
        </fieldset>
        <fieldset>
          <legend className="form-label">While nobody is signed in</legend>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
            <input
              type="checkbox"
              className="form-checkbox mt-0.5"
              checked={showCheckIn && locationId !== ''}
              disabled={locationId === ''}
              onChange={(e) => setShowCheckIn(e.target.checked)}
            />
            <span>
              <span className="text-theme-text-primary block font-medium">Show the room&apos;s event check-in</span>
              <span className="text-theme-text-secondary block text-sm">
                {locationId === ''
                  ? 'Choose a room first.'
                  : 'While check-in is open for an event in the room, its code is on the screen beside the sign-in code.'}
              </span>
            </span>
          </label>
        </fieldset>
      </div>
    </Modal>
  );
};
