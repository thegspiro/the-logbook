/**
 * Member Scan Page
 *
 * Provides a camera-based QR / barcode scanner so that users (e.g., the
 * quartermaster) can scan a member's digital ID card and instantly navigate
 * to their profile.
 *
 * Whatever the scanner reads is sent to POST /member-badges/resolve, which
 * decides on the server, within the caller's department, who it names: a
 * badge code (QR or Code128), or — while the department still accepts old
 * badges — a membership number, short id or old digital-card QR. Matching
 * in the browser meant downloading the roster and trusting the member id
 * inside a QR code that anyone could make.
 *
 * Accessible at /members/scan. Requires users.view or members.manage — the
 * quartermaster's position grants users.view, so gear checks can validate a
 * member from their card. This gate is deliberately narrower than the
 * directory (members.view): the scanner is a validation tool for positions
 * that check people in, not a general member-lookup surface.
 */

import React, { useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { Camera, CameraOff, AlertCircle, Flashlight, FlashlightOff } from 'lucide-react';
import { memberBadgeService } from '../services/memberBadgeService';
import { getErrorMessage } from '../utils/errorHandling';
import { useHtml5Scanner } from '../hooks/useHtml5Scanner';
import { useScanFeedback } from '../hooks/useScanFeedback';
import { ScanSuccessFlash } from '../components/ux/ScanSuccessFlash';
import { describeCameraError, QR_SCAN_CONFIG } from '../constants/camera';
import AdminPageHeader from '../components/admin/AdminPageHeader';

export const MemberScanPage: React.FC = () => {
  const navigate = useNavigate();

  const [error, setError] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const handledRef = useRef(false);
  const { flashing, signalScanSuccess } = useScanFeedback();

  const lookupMember = useCallback(
    async (code: string, scanned: boolean) => {
      if (handledRef.current) return;
      handledRef.current = true;
      if (scanned) signalScanSuccess();

      setLastScan(scanned ? code : null);
      setLookingUp(true);
      setError(null);

      try {
        const match = await memberBadgeService.resolve(code);
        if (match) {
          void navigate(`/members/${match.user_id}`);
        } else {
          setError(`No member found for "${code}"`);
          handledRef.current = false;
        }
      } catch (err: unknown) {
        setError(getErrorMessage(err, 'Unable to look up this member. Try again.'));
        handledRef.current = false;
      } finally {
        setLookingUp(false);
      }
    },
    [navigate, signalScanSuccess]
  );

  const onScan = useCallback(
    (decodedText: string) => {
      void lookupMember(decodedText, true);
    },
    [lookupMember]
  );

  const { scanning, startScanner, stopScanner, flashlightSupported, flashlightOn, toggleFlashlight } = useHtml5Scanner({
    viewportId: 'scanner-viewport',
    scanConfig: QR_SCAN_CONFIG,
    onScan,
  });

  const tryStartScanner = useCallback(async () => {
    try {
      setError(null);
      await startScanner();
    } catch (err: unknown) {
      setError(describeCameraError(err));
    }
  }, [startScanner]);

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 py-8">
      <AdminPageHeader
        title="Scan Member ID"
        description="Point your camera at a member’s QR code or barcode to look them up."
        underHub="/members/admin"
        className="mb-6"
      />

      {/* Scanner Viewport */}
      <div className="card mb-6 overflow-hidden">
        <div className="relative">
          <div id="scanner-viewport" data-testid="scanner-viewport" className="aspect-square w-full bg-black/90" />
          <ScanSuccessFlash active={flashing} />
        </div>
      </div>

      {/* Controls */}
      <div className="mb-6 flex justify-center gap-3">
        {!scanning ? (
          <button
            onClick={() => {
              void tryStartScanner();
            }}
            disabled={lookingUp}
            className="btn-info inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium transition"
          >
            <Camera className="h-4 w-4" />
            Start Scanning
          </button>
        ) : (
          <>
            <button
              onClick={() => {
                void stopScanner();
              }}
              className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium transition"
            >
              <CameraOff className="h-4 w-4" />
              Stop Scanning
            </button>
            {flashlightSupported && (
              <button
                onClick={() => {
                  void toggleFlashlight();
                }}
                aria-pressed={flashlightOn}
                className={`inline-flex items-center gap-2 rounded-lg border px-5 py-2.5 text-sm font-medium transition ${
                  flashlightOn
                    ? 'border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-500 dark:bg-amber-500/20 dark:text-amber-300'
                    : 'border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-secondary'
                }`}
              >
                {flashlightOn ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}
                {flashlightOn ? 'Flashlight Off' : 'Flashlight'}
              </button>
            )}
          </>
        )}
      </div>

      <form
        className="mb-6"
        onSubmit={(event) => {
          event.preventDefault();
          const code = manualCode.trim();
          if (code) void lookupMember(code, false);
        }}
      >
        <label htmlFor="member-id-code" className="form-label">
          Member ID code
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="member-id-code"
            type="text"
            value={manualCode}
            onChange={(event) => setManualCode(event.target.value)}
            className="form-input min-w-0 flex-1 font-mono"
            autoComplete="off"
            spellCheck={false}
            disabled={lookingUp}
          />
          <button type="submit" className="btn-secondary btn-auto" disabled={lookingUp || !manualCode.trim()}>
            Look up member
          </button>
        </div>
      </form>

      {/* Status Messages */}
      {lookingUp && (
        <div role="status" className="mb-4 rounded-lg border border-blue-500/30 bg-blue-500/10 p-4 text-center">
          <p className="text-sm text-blue-700 dark:text-blue-400">Looking up member...</p>
        </div>
      )}

      {error && (
        <div role="alert" className="mb-4 flex items-start gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700 dark:text-red-400" />
          <div>
            <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
            {lastScan && <p className="mt-1 text-xs text-red-700 dark:text-red-400/70">Scanned: {lastScan}</p>}
          </div>
        </div>
      )}

      {/* Instructions */}
      <div className="card p-4">
        <h3 className="text-theme-text-primary mb-2 text-sm font-semibold">How to use</h3>
        <ol className="text-theme-text-secondary list-inside list-decimal space-y-1 text-sm">
          <li>Tap &ldquo;Start Scanning&rdquo; and allow camera access</li>
          <li>Point the camera at the QR code or barcode on the member&apos;s ID card</li>
          <li>Their profile opens as soon as the code is recognized</li>
        </ol>
      </div>
    </div>
  );
};

export default MemberScanPage;
