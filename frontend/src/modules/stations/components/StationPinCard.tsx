/**
 * The member's own station PIN, on their account's security page. Shows
 * nothing in a department with no station that would ask for one.
 *
 * Setting one asks the member to confirm it is them; the API client shows that
 * prompt and sends the request again.
 */
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FormField } from '../../../components/ux/FormField';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { stationSignInService } from '../services/api';
import type { MyStationPin } from '../types';

const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 6);

export const StationPinCard: React.FC = () => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const [mine, setMine] = useState<MyStationPin | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    stationSignInService
      .pin()
      .then((found) => current && setMine(found))
      .catch((err: unknown) => {
        if (current) toast.error(getErrorMessage(err, 'Could not load your station PIN'));
      });
    return () => {
      current = false;
    };
  }, []);

  const stop = () => {
    setChoosing(false);
    setPin('');
    setAgain('');
    setError(null);
  };

  const save = async () => {
    if (pin.length !== 6) {
      setError('A PIN is six digits.');
      return;
    }
    if (pin !== again) {
      setError('The two PINs are not the same.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      setMine(await stationSignInService.setPin(pin));
      stop();
      toast.success('Station PIN saved');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Your PIN could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: 'Remove station PIN',
      message: 'Your ID card will stop working at shared stations. You can still sign in there with your phone.',
      confirmLabel: 'Remove PIN',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await stationSignInService.removePin();
      setMine((was) => was && { ...was, state: 'none', set_at: null });
      toast.success('Station PIN removed');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your PIN could not be removed'));
    } finally {
      setSaving(false);
    }
  };

  if (!mine || (mine.state === 'none' && !mine.stations_take_cards)) return null;

  return (
    <section aria-labelledby="station-pin-heading" className="space-y-4">
      <div>
        <h2 id="station-pin-heading" className="text-theme-text-primary mb-1 text-xl font-semibold">
          Station PIN
        </h2>
        <p className="text-theme-text-secondary text-sm">
          At a shared station you can sign in with your ID card and this PIN when you do not have your phone. The PIN
          works nowhere else.
        </p>
      </div>
      {mine.state === 'off' && (
        <p role="status" className="alert-warning text-theme-alert-warning-text text-sm">
          Your PIN was turned off after five wrong tries at a station. Choose a new one to use your card again. If those
          tries were not you, tell your IT Manager and check where your ID card is.
        </p>
      )}
      {mine.state === 'on' && mine.set_at && (
        <p className="text-theme-text-primary text-sm">Your PIN is on. Set {formatDate(mine.set_at, tz)}.</p>
      )}
      {choosing ? (
        <form
          noValidate
          className="max-w-sm space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {error && (
            <p role="alert" className="alert-danger text-theme-alert-danger-text text-sm">
              {error}
            </p>
          )}
          <FormField label="New PIN" required hint="Six digits that nobody would guess.">
            {(field) => (
              <input
                {...field}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className="form-input"
                value={pin}
                onChange={(e) => setPin(digitsOnly(e.target.value))}
              />
            )}
          </FormField>
          <FormField label="New PIN again" required>
            {(field) => (
              <input
                {...field}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className="form-input"
                value={again}
                onChange={(e) => setAgain(digitsOnly(e.target.value))}
              />
            )}
          </FormField>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className="btn-primary text-sm">
              {saving ? 'Saving…' : 'Save PIN'}
            </button>
            <button type="button" onClick={stop} disabled={saving} className="btn-secondary text-sm">
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setChoosing(true)}
            disabled={saving}
            className={`${mine.state === 'on' ? 'btn-secondary' : 'btn-primary'} text-sm`}
          >
            {mine.state === 'none' ? 'Set a PIN' : 'Choose a new PIN'}
          </button>
          {mine.state !== 'none' && (
            <button type="button" onClick={() => void remove()} disabled={saving} className="btn-secondary text-sm">
              Remove PIN
            </button>
          )}
        </div>
      )}
    </section>
  );
};
