/**
 * "Sign in to Quartermaster's office?" on the member's phone.
 *
 * Asks for the passkey or authenticator code even though the phone is signed
 * in: a phone left unlocked, or a code sent by somebody else, must not be
 * enough to open a screen in another room. Their password only when they have
 * neither, which is the rule the server applies.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Loader2 } from 'lucide-react';
import { StepUpPasswordHelp } from '../../../components/StepUpPasswordHelp';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import {
  getPasskeyAssertion,
  passkeyPromptError,
  passkeysSupported,
  type PasskeyAssertion,
  type PasskeyRequestOptions,
} from '../../../utils/passkeys';
import { stationSignInService } from '../services/api';

interface StationApprovalProps {
  stationName: string;
  onApproved: () => void;
  /** The station's code ran out, or was cancelled at the screen. */
  onExpired: () => void;
}

export const StationApproval: React.FC<StationApprovalProps> = ({ stationName, onApproved, onExpired }) => {
  const mfaEnabled = useAuthStore((s) => Boolean(s.user?.mfa_enabled));
  const hasPasskey = useAuthStore((s) => (s.user?.passkey_count ?? 0) > 0);
  const viaProvider = useAuthStore((s) => Boolean(s.user?.sign_in_provider));
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Fetched ahead, so the tap goes straight to the browser's prompt (Safari
  // only shows it from a direct tap).
  const [passkeyOptions, setPasskeyOptions] = useState<PasskeyRequestOptions | null>(null);

  const [passkeyFailed, setPasskeyFailed] = useState(false);

  const offerPasskey = hasPasskey && passkeysSupported();
  const typed: 'code' | 'password' | null = mfaEnabled ? 'code' : hasPasskey ? null : 'password';
  const explainPassword = typed === 'password' && viaProvider;

  const loadPasskeyOptions = useCallback(async () => {
    setPasskeyFailed(false);
    try {
      setPasskeyOptions(await stationSignInService.passkeyOptions());
    } catch (err: unknown) {
      setPasskeyOptions(null);
      setPasskeyFailed(true);
      setError(getErrorMessage(err, 'Could not start the passkey check.'));
    }
  }, []);

  useEffect(() => {
    if (offerPasskey) void loadPasskeyOptions();
  }, [offerPasskey, loadPasskeyOptions]);

  const send = async (proof: { password?: string; code?: string; passkey_credential?: PasskeyAssertion }) => {
    try {
      await stationSignInService.approve(proof);
      onApproved();
    } catch (err: unknown) {
      if (toAppError(err).status === 410) {
        onExpired();
        return;
      }
      setError(getErrorMessage(err, 'That did not work. Try again.'));
      if (proof.passkey_credential) void loadPasskeyOptions();
    }
  };

  const withPasskey = async () => {
    if (!passkeyOptions || busy) return;
    setBusy(true);
    setError(null);
    try {
      let credential: PasskeyAssertion;
      try {
        credential = await getPasskeyAssertion(passkeyOptions);
      } catch (err: unknown) {
        setError(passkeyPromptError(err));
        void loadPasskeyOptions();
        return;
      }
      await send({ passkey_credential: credential });
    } finally {
      setBusy(false);
    }
  };

  const withTyped = async (event: React.FormEvent) => {
    event.preventDefault();
    const proof = value.trim();
    if (!proof || busy || typed === null) return;
    setBusy(true);
    setError(null);
    try {
      await send(typed === 'code' ? { code: proof } : { password: value });
    } finally {
      setBusy(false);
    }
  };

  const retryPasskey = () => {
    setError(null);
    void loadPasskeyOptions();
  };

  return (
    <form className="space-y-4" onSubmit={(e) => void withTyped(e)}>
      <h2 className="text-theme-text-primary text-xl font-bold break-words">Sign in to {stationName}?</h2>
      <p className="text-theme-text-secondary">
        Only if you are standing at it and its screen says &ldquo;Finish on your phone&rdquo;. Whoever is at that screen
        will be using your account.
      </p>
      {offerPasskey && (
        <button
          type="button"
          onClick={() => (passkeyFailed ? retryPasskey() : void withPasskey())}
          disabled={busy || (!passkeyOptions && !passkeyFailed)}
          className="btn-primary inline-flex min-h-12 w-full items-center justify-center gap-2 font-semibold"
        >
          <Fingerprint className="h-5 w-5" aria-hidden="true" />
          {passkeyFailed ? 'Try again' : 'Use your passkey'}
        </button>
      )}
      {hasPasskey && !offerPasskey && typed === null && (
        <p className="text-theme-text-secondary text-sm">
          This browser cannot use passkeys. Open The Logbook in a current browser on a device with your passkey.
        </p>
      )}
      {typed !== null && (
        <>
          <div>
            <label htmlFor="station-proof" className="form-label">
              {typed === 'code' ? 'Authenticator code' : 'Password'}
            </label>
            <input
              id="station-proof"
              className="form-input"
              type={typed === 'code' ? 'text' : 'password'}
              inputMode={typed === 'code' ? 'numeric' : undefined}
              autoComplete={typed === 'code' ? 'one-time-code' : 'current-password'}
              maxLength={typed === 'code' ? 6 : 1024}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={
                [error && 'station-proof-error', explainPassword && 'station-proof-help'].filter(Boolean).join(' ') ||
                undefined
              }
            />
            {explainPassword && <StepUpPasswordHelp id="station-proof-help" />}
          </div>
          <button
            type="submit"
            disabled={busy || value.trim().length === 0}
            className={`${offerPasskey ? 'btn-secondary' : 'btn-primary'} inline-flex min-h-12 w-full items-center justify-center gap-2 font-semibold`}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Sign in there
          </button>
        </>
      )}
      {error && (
        <p id="station-proof-error" role="alert" className="alert-danger text-theme-alert-danger-text text-sm">
          {error}
        </p>
      )}
    </form>
  );
};
