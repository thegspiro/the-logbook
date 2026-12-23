import React, { useCallback, useId, useRef, useState } from 'react';
import { Camera, CameraOff } from 'lucide-react';
import { useHtml5Scanner } from '../../hooks/useHtml5Scanner';
import { useScanFeedback } from '../../hooks/useScanFeedback';
import { ScanSuccessFlash } from '../ux/ScanSuccessFlash';
import { FlashlightToggle } from '../ux/FlashlightToggle';
import { QR_SCAN_CONFIG, describeCameraError } from '../../constants/camera';
import { parseEventCheckInCode } from '../../constants/nfc';

interface EventCodeScannerProps {
  eventId: string;
  /** Called with the code from this event's QR code. */
  onCode: (code: string) => void;
}

/**
 * Reads the event's displayed QR code from inside the app, for a member who
 * opened the check-in page from a Check In button instead of scanning.
 */
export const EventCodeScanner: React.FC<EventCodeScannerProps> = ({ eventId, onCode }) => {
  // html5-qrcode finds its container with a CSS-style id, which useId's
  // punctuation is not valid in.
  const viewportId = `event-code-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { flashing, signalScanSuccess } = useScanFeedback();
  // The camera reports the same code many times a second.
  const handledRef = useRef(false);
  const stopRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const onScan = useCallback(
    (decodedText: string) => {
      if (handledRef.current) return;
      const found = parseEventCheckInCode(decodedText);
      if (!found) {
        setError('That is not an event check-in code. Scan the code on display at this event.');
        return;
      }
      if (found.eventId !== eventId) {
        setError('That code is for a different event. Scan the code on display at this one.');
        return;
      }
      handledRef.current = true;
      signalScanSuccess();
      void stopRef.current().then(() => {
        setOpen(false);
        onCode(found.code);
      });
    },
    [eventId, onCode, signalScanSuccess]
  );

  const { startScanner, stopScanner, flashlightSupported, flashlightOn, toggleFlashlight } = useHtml5Scanner({
    viewportId,
    scanConfig: QR_SCAN_CONFIG,
    onScan,
  });
  stopRef.current = stopScanner;

  const start = async () => {
    handledRef.current = false;
    setError(null);
    setOpen(true);
    try {
      await startScanner();
    } catch (err: unknown) {
      // Stopping while the camera is still opening is the member's own choice.
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setOpen(false);
      const noCamera = typeof err === 'object' && err !== null && 'name' in err && err.name === 'NotFoundError';
      // describeCameraError's answer offers typing the code, which this one is
      // too long and short-lived for.
      setError(
        noCamera
          ? 'No camera was found on this device. Open this event on your phone to scan.'
          : describeCameraError(err)
      );
    }
  };

  const stop = () => {
    setOpen(false);
    void stopScanner();
  };

  return (
    <div className="space-y-4">
      {/* Always mounted: the scanner draws into it as soon as it starts. */}
      <div className={open ? 'relative overflow-hidden rounded-lg' : 'hidden'}>
        <div id={viewportId} className="aspect-square w-full bg-black/90" />
        <ScanSuccessFlash active={flashing} />
        {flashlightSupported && <FlashlightToggle on={flashlightOn} onToggle={toggleFlashlight} />}
      </div>
      {error && (
        <p role="alert" className="alert-danger text-theme-alert-danger-text text-sm">
          {error}
        </p>
      )}
      <div className="flex justify-center">
        {open ? (
          <button type="button" onClick={stop} className="btn-secondary inline-flex items-center gap-2">
            <CameraOff className="h-4 w-4" aria-hidden="true" />
            Stop scanning
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            className="btn-success inline-flex w-full items-center justify-center gap-2 px-8 py-4 text-lg font-semibold"
          >
            <Camera className="h-5 w-5" aria-hidden="true" />
            Scan the Event&apos;s Code
          </button>
        )}
      </div>
    </div>
  );
};
