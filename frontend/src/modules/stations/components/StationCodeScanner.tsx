import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Camera, CameraOff } from 'lucide-react';
import { FlashlightToggle } from '../../../components/ux/FlashlightToggle';
import { ScanSuccessFlash } from '../../../components/ux/ScanSuccessFlash';
import { QR_SCAN_CONFIG, describeCameraError } from '../../../constants/camera';
import { useHtml5Scanner } from '../../../hooks/useHtml5Scanner';
import { useScanFeedback } from '../../../hooks/useScanFeedback';
import { parseStationCode } from '../stationCode';

/** Reads a station's QR code from inside the app, for a member already in it. */
export const StationCodeScanner: React.FC<{ onCode: (code: string) => void }> = ({ onCode }) => {
  // html5-qrcode finds its container with a CSS-style id, which useId's
  // punctuation is not valid in.
  const viewportId = `station-code-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { flashing, signalScanSuccess } = useScanFeedback();
  // The camera reports the same code many times a second.
  const handled = useRef(false);
  const stop = useRef<() => Promise<void>>(() => Promise.resolve());

  const onScan = useCallback(
    (decoded: string) => {
      if (handled.current) return;
      const code = parseStationCode(decoded);
      if (!code) {
        setError('That is not a station’s sign-in code. Scan the code on the station’s screen.');
        return;
      }
      handled.current = true;
      signalScanSuccess();
      void stop.current().then(() => {
        setOpen(false);
        onCode(code);
      });
    },
    [onCode, signalScanSuccess]
  );

  const { startScanner, stopScanner, flashlightSupported, flashlightOn, toggleFlashlight } = useHtml5Scanner({
    viewportId,
    scanConfig: QR_SCAN_CONFIG,
    onScan,
  });
  useEffect(() => {
    stop.current = stopScanner;
  }, [stopScanner]);

  const start = async () => {
    handled.current = false;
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
      setError(noCamera ? 'No camera was found on this device. Use your phone.' : describeCameraError(err));
    }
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
      {open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            void stopScanner();
          }}
          className="btn-secondary inline-flex w-full items-center justify-center gap-2"
        >
          <CameraOff className="h-4 w-4" aria-hidden="true" />
          Stop scanning
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void start()}
          className="btn-primary inline-flex min-h-12 w-full items-center justify-center gap-2 text-lg font-semibold"
        >
          <Camera className="h-5 w-5" aria-hidden="true" />
          Scan a station
        </button>
      )}
    </div>
  );
};
