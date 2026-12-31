/**
 * Signing in at a station with an ID card and a PIN, for a member without
 * their phone. The card and the PIN go to the server together: a card alone
 * is told nothing, not even whether it is known.
 */
import React, { useEffect, useState } from 'react';
import { IdCard } from 'lucide-react';
import { getErrorMessage } from '../../../utils/errorHandling';

const PIN_LENGTH = 6;
/** Left alone this long, the station goes back to its code for the next member. */
const LEFT_ALONE_MS = 60_000;

const KEY_CLASS =
  'btn-secondary flex h-14 w-20 items-center justify-center text-2xl font-semibold disabled:opacity-60 sm:w-24';

interface CardSignInProps {
  /** What the reader last read; null until a card is shown. */
  card: string | null;
  onSubmit: (card: string, pin: string) => Promise<void>;
  onClose: () => void;
}

/** Give it a `key` that changes with each card read, so a new card starts with no PIN. */
export const CardSignIn: React.FC<CardSignInProps> = ({ card, onSubmit, onClose }) => {
  const [pin, setPin] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (checking) return;
    const timer = setTimeout(onClose, LEFT_ALONE_MS);
    return () => clearTimeout(timer);
  }, [pin, error, checking, onClose]);

  const submit = async (entered: string) => {
    if (!card) return;
    setChecking(true);
    try {
      await onSubmit(card, entered);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'That did not work. Try again, or use your phone.'));
      setPin('');
      setChecking(false);
    }
  };

  const press = (digit: string) => {
    if (checking || pin.length === PIN_LENGTH) return;
    const next = pin + digit;
    setError(null);
    setPin(next);
    if (next.length === PIN_LENGTH) void submit(next);
  };

  const usePhone = (
    <button type="button" onClick={onClose} disabled={checking} className="btn-secondary min-h-14 px-6 text-lg">
      Use my phone instead
    </button>
  );

  if (!card) {
    return (
      <>
        <IdCard className="text-theme-text-secondary h-16 w-16" aria-hidden="true" />
        <div role="status">
          <h1 className="text-theme-text-primary text-3xl font-bold">Scan or tap your ID card</h1>
        </div>
        <p className="text-theme-text-secondary max-w-xl text-lg">
          Hold the code on your card in front of the reader, or tap an NFC card on it. You need the station PIN you
          chose in your account settings.
        </p>
        {usePhone}
      </>
    );
  }

  return (
    <div className="flex flex-col items-center gap-6 landscape:flex-row landscape:gap-12">
      <div className="flex max-w-sm flex-col items-center gap-4">
        <h1 className="text-theme-text-primary text-3xl font-bold">Enter your PIN</h1>
        <p role="status" className="sr-only">
          {checking ? 'Checking…' : `${pin.length} of ${PIN_LENGTH} digits entered`}
        </p>
        <div className="flex gap-3" aria-hidden="true">
          {Array.from({ length: PIN_LENGTH }, (_, i) => (
            <span
              key={i}
              className={`h-5 w-5 rounded-full border-2 border-current ${i < pin.length ? 'bg-current' : ''}`}
            />
          ))}
        </div>
        {error && (
          <p role="alert" className="alert-danger text-theme-alert-danger-text text-base">
            {error}
          </p>
        )}
        {usePhone}
      </div>
      <div className="grid grid-cols-3 gap-3" role="group" aria-label="PIN pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <button key={digit} type="button" onClick={() => press(digit)} disabled={checking} className={KEY_CLASS}>
            {digit}
          </button>
        ))}
        <span />
        <button type="button" onClick={() => press('0')} disabled={checking} className={KEY_CLASS}>
          0
        </button>
        <button
          type="button"
          onClick={() => setPin(pin.slice(0, -1))}
          disabled={checking || !pin}
          className={KEY_CLASS}
        >
          {/* Words, not an icon: a new icon is downloaded with every page's first load. */}
          <span className="text-lg">Delete</span>
        </button>
      </div>
    </div>
  );
};
