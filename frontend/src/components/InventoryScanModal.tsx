/**
 * Inventory Scan Modal
 *
 * A modal that lets the quartermaster scan barcodes (or type codes manually)
 * to build a list of items, then submit an item distribution or batch return.
 *
 * Flow:
 *  1. Open the modal for a member ("Distribute Items" or "Return Items")
 *  2. For distribution, choose an ongoing assignment or temporary loan
 *  3. Scan/type codes to build the item list
 *  4. Review each item's operation, then confirm
 *
 * Camera scanning uses the native BarcodeDetector API when available
 * (Chrome/Edge 83+, Android) for best performance, and falls back to
 * html5-qrcode on all other browsers (Firefox, Safari, etc.).
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Link } from 'react-router';
import { DialogPanel } from '../components/ux/DialogPanel';
import { Modal } from './Modal';
import { Camera, Check, AlertTriangle, Package, Trash2, Loader2, Search, Nfc } from 'lucide-react';
import { RETURN_CONDITION_OPTIONS } from '../constants/enums';
import {
  inventoryService,
  ScanLookupResponse,
  ScanLookupResult,
  type StorageAreaScanHit,
  DistributeItemsResponse,
  type BatchScanItem,
  BatchReturnResponse,
} from '../services/api';
import { useHtml5Scanner } from '../hooks/useHtml5Scanner';
import { useNfcScanner } from '../hooks/useNfcScanner';
import { useInventoryNfcEnabled } from '../modules/inventory/hooks/useInventoryNfcEnabled';
import { parseInventoryTagCode } from '../constants/nfc';
import { getErrorMessage } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { formatDateTime, formatForDateTimeInput, localToUTC } from '../utils/dateFormatting';
import { useScanTarget } from '../hooks/useScanTarget';
import { useScanFeedback } from '../hooks/useScanFeedback';
import { ScanSuccessFlash } from './ux/ScanSuccessFlash';
import { FlashlightToggle } from './ux/FlashlightToggle';
import { exactCodeMatch } from '../modules/inventory/utils/scanMatch';
import { inventoryWord } from '../modules/inventory/utils/inventoryWords';
import { sizeLabel } from '../modules/inventory/types';
import { trackSupportsFlashlight, setTrackFlashlight } from '../utils/cameraTorch';
import { useAuthStore } from '../stores/authStore';
import {
  HAS_BARCODE_DETECTOR,
  BARCODE_SCAN_CONFIG,
  INVENTORY_BARCODE_FORMATS,
  NATIVE_BARCODE_FORMATS,
  acquirePreferredCameraStream,
  describeCameraError,
  getCameraUnavailableReason,
} from '../constants/camera';

// ── Types ──────────────────────────────────────────────────────────

interface ScannedItem {
  code: string;
  itemId: string;
  itemName: string;
  matchedField: string;
  status: string;
  trackingType: string;
  quantity: number;
  returnCondition: string;
  size?: string | undefined;
  color?: string | undefined;
}

type ResultItem = {
  item_id?: string;
  code: string;
  item_name: string;
  action: string;
  success: boolean;
  error?: string;
  conflict?: import('../services/api').InventoryHoldingConflict;
};

type ActiveScanner = 'native' | 'html5' | null;

interface InventoryScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'distribute' | 'return';
  userId: string;
  memberName: string;
  onComplete?: (result: DistributeItemsResponse | BatchReturnResponse) => void;
}

// ── Helpers ────────────────────────────────────────────────────────

// ── Component ──────────────────────────────────────────────────────

export const InventoryScanModal: React.FC<InventoryScanModalProps> = ({
  isOpen,
  onClose,
  mode,
  userId,
  memberName,
  onComplete,
}) => {
  const tz = useTimezone();
  // State
  const [scannedItems, setScannedItems] = useState<ScannedItem[]>([]);
  const [manualCode, setManualCode] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [activeScanner, setActiveScanner] = useState<ActiveScanner>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  // A scanned shelf label (INV-8). It is not an item, so it never joins the
  // list; the officer is told which storage area it is and offered the way there.
  const [scannedArea, setScannedArea] = useState<StorageAreaScanHit | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<ResultItem[] | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [transferResult, setTransferResult] = useState<ResultItem | null>(null);
  const [transferCondition, setTransferCondition] = useState('good');
  const [transferReason, setTransferReason] = useState('');
  const [holderConfirmed, setHolderConfirmed] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  // One dialog is reused for every conflicting scan result, and its
  // attestation is per-holder: "I confirm the current holder is <name>". Left
  // ticked from the previous item, it re-opens already agreed to — naming a
  // different member, with the previous reason prefilled and Confirm already
  // enabled — so a single click files a custody-chain attestation the
  // quartermaster never actually made about a holder they never saw. Both
  // entry points clear the fields; neither caller can forget.
  const resetTransferFields = () => {
    setHolderConfirmed(false);
    setTransferReason('');
    setTransferCondition('good');
    setTransferError(null);
  };
  const openTransfer = (result: ResultItem) => {
    resetTransferFields();
    setTransferResult(result);
  };
  const closeTransfer = () => {
    resetTransferFields();
    setTransferResult(null);
  };
  const canTransfer = useAuthStore((state) => state.checkPermission)('inventory.manage');
  const [searchResults, setSearchResults] = useState<ScanLookupResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [activeDropdownIndex, setActiveDropdownIndex] = useState(-1);
  const [distributionOperation, setDistributionOperation] = useState<BatchScanItem['operation'] | null>(null);
  // Both temporary operations are defined by the date the gear is due back.
  const needsReturnDate =
    distributionOperation === 'temporary_loan' || distributionOperation === 'temporary_assignment';
  const [expectedReturnAt, setExpectedReturnAt] = useState('');
  // Whether the native BarcodeDetector is present AND supports our formats.
  // Verified asynchronously on mount; until then we use the html5-qrcode path.
  const [nativeDetectorReady, setNativeDetectorReady] = useState(false);

  // Refs — native BarcodeDetector path only
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<BarcodeDetector | null>(null);
  const nativeFormatsRef = useRef<string[]>([]);
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const handleCodeScannedRef = useRef<(code: string) => void>(() => {});
  // Invalidates native camera acquisition when the modal closes or a newer
  // start/stop action supersedes a pending permission prompt.
  const cameraLifecycleRef = useRef(0);
  const resumeNativeCameraRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  // Read by a lookup when it answers: two quick scans both start before either
  // is listed, so the list as it stood at the scan cannot tell a repeat.
  const listedIdsRef = useRef(new Set<string>());
  // Moves on when the dialog closes, so a lookup still running then cannot add
  // its item to the next member's list.
  const scanSessionRef = useRef(0);

  // ── Camera scanning ──────────────────────────────────────────

  // html5-qrcode fallback (Firefox, Safari, older browsers)
  const onHtml5Scan = useCallback((decodedText: string) => {
    handleCodeScannedRef.current(decodedText);
  }, []);

  const {
    startScanner: startHtml5Scanner,
    stopScanner: stopHtml5Scanner,
    flashlightSupported: html5FlashlightSupported,
    flashlightOn: html5FlashlightOn,
    toggleFlashlight: toggleHtml5Flashlight,
  } = useHtml5Scanner({
    viewportId: 'inventory-scanner-viewport',
    scanConfig: BARCODE_SCAN_CONFIG,
    onScan: onHtml5Scan,
    formatsToSupport: INVENTORY_BARCODE_FORMATS,
  });

  const { flashing, signalScanSuccess } = useScanFeedback();

  // Flashlight state for the native BarcodeDetector path (the html5-qrcode path
  // exposes its own via the hook above).
  const [nativeFlashlightSupported, setNativeFlashlightSupported] = useState(false);
  const [nativeFlashlightOn, setNativeFlashlightOn] = useState(false);
  const nativeFlashlightOnRef = useRef(false);
  nativeFlashlightOnRef.current = nativeFlashlightOn;

  // Verify the native BarcodeDetector actually supports our formats before
  // preferring it over html5-qrcode. Some Android builds expose the API but
  // support only a subset (or none) of our formats, which would otherwise scan
  // nothing. When unusable we fall back to html5-qrcode (broad support incl.
  // iOS Safari).
  useEffect(() => {
    if (!HAS_BARCODE_DETECTOR) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const supported = await BarcodeDetector.getSupportedFormats();
        const usable = NATIVE_BARCODE_FORMATS.filter((f) => supported.includes(f));
        if (!cancelled) {
          nativeFormatsRef.current = usable;
          setNativeDetectorReady(usable.length > 0);
        }
      } catch {
        if (!cancelled) setNativeDetectorReady(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stopCamera = useCallback(() => {
    cameraLifecycleRef.current += 1;
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    // Always stop the fallback scanner too. BarcodeDetector support is
    // discovered asynchronously and may become ready after html5-qrcode has
    // already started; keying cleanup off the latest support state would then
    // leave the original camera stream running.
    void stopHtml5Scanner();
    setNativeFlashlightSupported(false);
    setNativeFlashlightOn(false);
    setCameraActive(false);
    setActiveScanner(null);
  }, [stopHtml5Scanner]);

  // Unified flashlight controls that dispatch to whichever scanning path is
  // active. The html5-qrcode path is driven by the hook; the native
  // BarcodeDetector path controls the raw MediaStreamTrack directly.
  const flashlightSupported = activeScanner === 'native' ? nativeFlashlightSupported : html5FlashlightSupported;
  const flashlightOn = activeScanner === 'native' ? nativeFlashlightOn : html5FlashlightOn;

  const toggleNativeFlashlight = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !nativeFlashlightOnRef.current;
    try {
      await setTrackFlashlight(track, next);
      setNativeFlashlightOn(next);
    } catch {
      setNativeFlashlightSupported(false);
    }
  }, []);

  const toggleFlashlight = useCallback(() => {
    return activeScanner === 'native' ? toggleNativeFlashlight() : toggleHtml5Flashlight();
  }, [activeScanner, toggleNativeFlashlight, toggleHtml5Flashlight]);

  const startCamera = useCallback(async () => {
    const lifecycle = ++cameraLifecycleRef.current;
    // Actionable message on insecure origins (HTTP LAN) where the camera APIs
    // are absent, instead of a misleading "permission denied".
    const unavailable = getCameraUnavailableReason();
    if (unavailable) {
      setLookupError(unavailable);
      setCameraActive(false);
      return;
    }

    if (nativeDetectorReady) {
      try {
        const stream = await acquirePreferredCameraStream();
        // getUserMedia can settle after the modal was closed (most commonly
        // when a mobile permission prompt was still open). Never attach that
        // late stream to an unmounted preview.
        if (lifecycle !== cameraLifecycleRef.current || !isOpenRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        setNativeFlashlightSupported(trackSupportsFlashlight(stream.getVideoTracks()[0]));

        detectorRef.current = new BarcodeDetector({
          formats: nativeFormatsRef.current,
        });

        setActiveScanner('native');
        setCameraActive(true);
      } catch (err: unknown) {
        // A stream can be acquired successfully before detector setup fails.
        // Release it here rather than leaving the mobile camera indicator on
        // while the UI reports that scanning did not start.
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        detectorRef.current = null;
        if (lifecycle !== cameraLifecycleRef.current || !isOpenRef.current) return;
        setLookupError(describeCameraError(err));
        setCameraActive(false);
        setActiveScanner(null);
      }
    } else {
      try {
        await startHtml5Scanner();
        if (lifecycle !== cameraLifecycleRef.current || !isOpenRef.current) {
          await stopHtml5Scanner();
          return;
        }
        setActiveScanner('html5');
        setCameraActive(true);
      } catch (err: unknown) {
        if (lifecycle !== cameraLifecycleRef.current || !isOpenRef.current) return;
        setLookupError(describeCameraError(err));
        setCameraActive(false);
        setActiveScanner(null);
      }
    }
  }, [startHtml5Scanner, stopHtml5Scanner, nativeDetectorReady]);

  // Once cameraActive flips to true the <video> element mounts.
  // Wire the stream to it and start the barcode-polling interval.
  // (BarcodeDetector path only — html5-qrcode manages its own video.)
  useEffect(() => {
    if (!cameraActive || !streamRef.current) return;

    const video = videoRef.current;
    if (!video) return;

    video.srcObject = streamRef.current;
    video.play().catch(() => {
      // autoplay may be blocked; user will see a black preview
    });

    const alreadyScanned = new Set<string>();
    scanIntervalRef.current = setInterval(() => {
      if (!videoRef.current || !detectorRef.current) return;
      void (async () => {
        try {
          const barcodes = (await detectorRef.current?.detect(videoRef.current as HTMLVideoElement)) ?? [];
          for (const barcode of barcodes) {
            const value = barcode.rawValue;
            if (value && !alreadyScanned.has(value)) {
              alreadyScanned.add(value);
              setTimeout(() => alreadyScanned.delete(value), 3000);
              handleCodeScannedRef.current(value);
            }
          }
        } catch {
          // Detection can fail on individual frames; ignore
        }
      })();
    }, 300);

    return () => {
      if (scanIntervalRef.current) {
        clearInterval(scanIntervalRef.current);
        scanIntervalRef.current = null;
      }
    };
  }, [cameraActive]);

  // The raw BarcodeDetector path does not get the visibility handling supplied
  // by useHtml5Scanner. Release it while a phone is locked/backgrounded and
  // reacquire it on return; iOS otherwise commonly resumes to a frozen frame.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && activeScanner === 'native') {
        resumeNativeCameraRef.current = true;
        stopCamera();
      } else if (document.visibilityState === 'visible' && resumeNativeCameraRef.current && isOpenRef.current) {
        resumeNativeCameraRef.current = false;
        void startCamera();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [activeScanner, startCamera, stopCamera]);

  // Cleanup camera on unmount or close
  useEffect(() => {
    if (!isOpen) {
      resumeNativeCameraRef.current = false;
      stopCamera();
      scanSessionRef.current += 1;
      setShowConfirm(false);
      setLookupLoading(false);
      setScannedItems([]);
      setManualCode('');
      setLookupError(null);
      setScannedArea(null);
      setResults(null);
      setTransferResult(null);
      setSearchResults([]);
      setShowDropdown(false);
      setActiveDropdownIndex(-1);
      setDistributionOperation(null);
      setExpectedReturnAt('');
    }
  }, [isOpen, stopCamera]);

  useEffect(() => {
    listedIdsRef.current = new Set(scannedItems.map((si) => si.itemId));
  }, [scannedItems]);

  // Re-focus the manual input after the Modal's own focus effect
  // steals focus to the modal container on open.
  useEffect(() => {
    if (!isOpen) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [isOpen]);

  // ── Live search ────────────────────────────────────────────────
  useEffect(() => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    // Cancel any in-flight request so stale responses don't overwrite newer ones
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const trimmed = manualCode.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setShowDropdown(false);
      setSearchLoading(false);
      return;
    }

    setSearchLoading(true);
    searchTimerRef.current = setTimeout(() => {
      const controller = new AbortController();
      abortControllerRef.current = controller;
      void (async () => {
        try {
          const response: ScanLookupResponse = await inventoryService.lookupByCode(trimmed);
          if (controller.signal.aborted) return;
          setScannedArea(response.results.length === 0 ? (response.storage_areas?.[0] ?? null) : null);
          setSearchResults(response.results);
          setShowDropdown(response.results.length > 0);
          setActiveDropdownIndex(-1);
        } catch {
          if (controller.signal.aborted) return;
          setSearchResults([]);
          setShowDropdown(false);
        } finally {
          if (!controller.signal.aborted) {
            setSearchLoading(false);
          }
        }
      })();
    }, 300);

    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [manualCode]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // ── Code lookup ──────────────────────────────────────────────

  // Add an item from a search result directly (used by live dropdown and barcode scan)
  const addItemFromResult = (match: ScanLookupResult) => {
    // Don't add duplicates (check by item ID)
    if (listedIdsRef.current.has(match.item.id)) {
      setLookupError(`“${match.item.name}” is already in the list`);
      setTimeout(() => setLookupError(null), 2000);
      return;
    }

    listedIdsRef.current.add(match.item.id);
    setScannedItems((prev) => [
      ...prev,
      {
        code: match.matched_value,
        itemId: match.item.id,
        itemName: match.item.name,
        matchedField: match.matched_field,
        status: match.item.status,
        trackingType: match.item.tracking_type,
        quantity: 1,
        returnCondition: 'good',
        size: match.item.size,
        color: match.item.color,
      },
    ]);
    setManualCode('');
    setShowDropdown(false);
    setSearchResults([]);
    inputRef.current?.focus();
  };

  // Keep ref in sync so startCamera's interval always calls the latest version
  const handleCodeScanned = async (code: string, typed = false) => {
    const session = scanSessionRef.current;
    const trimmed = code.trim();
    if (!trimmed) return;
    // Bound the lookup key — a malfunctioning scanner can emit a very long
    // string; the backend caps this too, but fail fast on the client.
    if (trimmed.length > 255) {
      setLookupError('Scanned code is too long to look up.');
      setTimeout(() => setLookupError(null), 3000);
      return;
    }

    // Don't add duplicates (check by item ID via lookup first)
    // Note: code-based dedup removed — addItemFromResult checks by itemId

    setLookupLoading(true);
    setLookupError(null);

    try {
      const response: ScanLookupResponse = await inventoryService.lookupByCode(trimmed);
      if (session !== scanSessionRef.current) return;
      // A whole shelf label wins over an item that merely contains the code.
      const area = response.storage_areas?.[0];
      if (area) {
        setScannedArea(area);
        return;
      }
      setScannedArea(null);
      const exact = exactCodeMatch(trimmed, response.results);
      // Typed text may be part of a name, so a single hit is what was meant
      // and several are offered. A scanned label names one item or none.
      const match = exact ?? (typed && response.results.length === 1 ? response.results[0] : undefined);
      if (!match && typed && response.results.length > 1) {
        setManualCode((current) => current || trimmed);
        return;
      }
      if (!match) {
        setLookupError(`No item found for “${trimmed}”`);
        setTimeout(() => setLookupError(null), 3000);
        return;
      }
      signalScanSuccess();
      addItemFromResult(match);
    } catch (err: unknown) {
      if (session !== scanSessionRef.current) return;
      const is404 =
        err instanceof Error &&
        'response' in err &&
        (err as { response?: { status?: number } }).response?.status === 404;
      if (is404) {
        setLookupError(`No item found for “${trimmed}”`);
      } else {
        setLookupError('Could not look up the item. Check your connection and try again.');
      }
      setTimeout(() => setLookupError(null), 3000);
    } finally {
      if (session === scanSessionRef.current) setLookupLoading(false);
    }
  };

  // Keep the ref up to date so startCamera's interval sees current state
  handleCodeScannedRef.current = (code: string) => {
    void handleCodeScanned(code);
  };

  useScanTarget(inputRef, (code) => void handleCodeScanned(code), isOpen);

  // ── NFC tags ─────────────────────────────────────────────────
  //
  // A tapped tag goes to its own exact-match endpoint, never to the partial
  // barcode lookup: a chip serial that happened to be a substring of some
  // item's barcode would otherwise add the wrong item.
  const handleNfcTag = async (tag: { serialNumber: string; payload: string | null }) => {
    const session = scanSessionRef.current;
    const code = parseInventoryTagCode(tag.payload);
    const serial = tag.serialNumber.replace(/[^0-9A-Za-z]/g, '');
    if (!code && serial.length < 4) {
      setLookupError('That tag could not be read. Hold the phone still against it and try again.');
      setTimeout(() => setLookupError(null), 3000);
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    try {
      const match = await inventoryService.resolveNfcTag({
        code: code || undefined,
        serial_number: serial.length >= 4 ? serial : undefined,
      });
      if (session !== scanSessionRef.current) return;
      signalScanSuccess();
      addItemFromResult(match);
    } catch (err: unknown) {
      if (session !== scanSessionRef.current) return;
      setLookupError(getErrorMessage(err, 'Could not look up the tag. Check your connection and try again.'));
      setTimeout(() => setLookupError(null), 3000);
    } finally {
      if (session === scanSessionRef.current) setLookupLoading(false);
    }
  };
  const handleNfcTagRef = useRef(handleNfcTag);
  handleNfcTagRef.current = handleNfcTag;

  const { enabled: nfcEnabled } = useInventoryNfcEnabled(isOpen);
  const {
    supported: nfcSupported,
    scanning: nfcScanning,
    error: nfcError,
    start: startNfc,
    stop: stopNfc,
  } = useNfcScanner({
    // Stays armed after each tap, like the camera, so a whole kit can be
    // tapped into the list one item after another.
    onTag: (tag) => void handleNfcTagRef.current(tag),
  });

  // Closing the dialog must disarm the radio: an armed scan behind a closed
  // modal would keep adding tapped items to a list nobody can see.
  useEffect(() => {
    if (!isOpen) stopNfc();
  }, [isOpen, stopNfc]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // While a search is running the list still answers the earlier text.
    const listed = showDropdown && !searchLoading;
    // If dropdown is showing and an item is highlighted, add it
    if (listed && activeDropdownIndex >= 0 && searchResults[activeDropdownIndex]) {
      addItemFromResult(searchResults[activeDropdownIndex]);
      return;
    }
    if (listed && searchResults.length > 0) {
      const match = exactCodeMatch(manualCode, searchResults) ?? (searchResults.length === 1 ? searchResults[0] : null);
      if (match) {
        addItemFromResult(match);
      } else {
        setLookupError(`${searchResults.length} items match. Choose one from the list.`);
        setTimeout(() => setLookupError(null), 3000);
      }
      return;
    }
    // Fallback: search by what was typed
    if (manualCode.trim()) {
      void handleCodeScanned(manualCode, true);
      setManualCode('');
      inputRef.current?.focus();
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (!showDropdown || searchResults.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveDropdownIndex((prev) => (prev < searchResults.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveDropdownIndex((prev) => (prev > 0 ? prev - 1 : searchResults.length - 1));
    } else if (e.key === 'Escape') {
      setShowDropdown(false);
      setActiveDropdownIndex(-1);
    }
  };

  const removeItem = (itemId: string) => {
    setScannedItems((prev) => prev.filter((si) => si.itemId !== itemId));
  };

  const updateQuantity = (itemId: string, qty: number) => {
    setScannedItems((prev) => prev.map((si) => (si.itemId === itemId ? { ...si, quantity: Math.max(1, qty) } : si)));
  };

  const updateCondition = (itemId: string, condition: string) => {
    setScannedItems((prev) => prev.map((si) => (si.itemId === itemId ? { ...si, returnCondition: condition } : si)));
  };

  // ── Distribution/return submit ───────────────────────────────

  const confirmAndSubmit = () => {
    if (scannedItems.length === 0) return;
    setShowConfirm(true);
  };

  const handleSubmit = async () => {
    if (scannedItems.length === 0) return;
    setShowConfirm(false);
    setSubmitting(true);

    try {
      if (mode === 'distribute' && distributionOperation) {
        const response = await inventoryService.distributeItems({
          user_id: userId,
          items: scannedItems.map((si) => ({
            code: si.code,
            item_id: si.itemId,
            quantity: si.quantity,
            operation: distributionOperation,
            ...(needsReturnDate ? { expected_return_at: localToUTC(expectedReturnAt, tz) } : {}),
          })),
        });
        setResults(response.results);
        onComplete?.(response);
      } else {
        const response = await inventoryService.batchReturn({
          user_id: userId,
          items: scannedItems.map((si) => ({
            code: si.code,
            item_id: si.itemId,
            return_condition: si.returnCondition,
            quantity: si.quantity,
          })),
        });
        setResults(response.results);
        onComplete?.(response);
      }
    } catch (err: unknown) {
      setLookupError(getErrorMessage(err, 'Could not process the batch. Try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransfer = async () => {
    const conflict = transferResult?.conflict;
    if (!conflict || !transferResult?.item_id || !holderConfirmed || !transferReason.trim()) return;
    setSubmitting(true);
    setTransferError(null);
    try {
      const transfer = await inventoryService.transferItem({
        item_id: transferResult.item_id,
        new_holder_id: userId,
        current_holder_id: conflict.holder_id,
        current_record_id: conflict.record_id,
        holding_type: conflict.holding_type,
        return_condition: transferCondition,
        // The backend always performs the transfer immediately regardless of
        // this flag (it is recorded only for audit context) -- there is no
        // deferred-transfer workflow, so the UI no longer offers a choice
        // that has no effect.
        transfer_reason: transferReason.trim(),
        immediate: true,
      });
      setResults(
        (current) =>
          current?.map((item) => {
            if (item !== transferResult) return item;
            const { error: _error, conflict: _conflict, ...completed } = item;
            return transfer.quarantined
              ? {
                  ...completed,
                  success: false,
                  action: 'none',
                  error: `Returned and sent to maintenance because of its condition. It was not given to ${memberName}.`,
                }
              : { ...completed, success: true, action: 'transferred' };
          }) ?? null
      );
      closeTransfer();
    } catch (err: unknown) {
      setTransferError(getErrorMessage(err, 'The item could not be transferred. Try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Render ───────────────────────────────────────────────────

  const title = mode === 'distribute' ? 'Distribute Items' : 'Return Items';
  const showResults = results !== null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="lg">
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          {mode === 'distribute'
            ? 'Hand gear to this member. Find each item by scanning its label or typing its name, serial number or barcode, then choose how long they keep it.'
            : 'A return physically receives assigned or issued gear; a check-in closes a temporary loan.'}
        </p>
        {/* Member info */}
        <div className="bg-theme-surface-secondary flex items-center gap-3 rounded-lg p-3">
          <Package className="text-theme-text-muted h-5 w-5" />
          <div>
            <span className="text-theme-text-muted text-sm">
              {mode === 'distribute' ? 'Distributing to' : 'Returning from'}:
            </span>
            <span className="text-theme-text-primary ml-2 font-medium">{memberName}</span>
          </div>
        </div>

        {mode === 'distribute' && !showResults && (
          <fieldset className="border-theme-surface-border space-y-3 rounded-lg border p-3">
            <legend className="text-theme-text-primary px-1 text-sm font-medium">Intended duration</legend>
            <div className="grid gap-2">
              {(
                [
                  [
                    'permanent_assignment',
                    'Ongoing assignment',
                    'Theirs until they return it or leave, like turnouts.',
                  ],
                  [
                    'temporary_assignment',
                    'Temporary assignment',
                    'Assigned to them until a return date you choose, such as gear for an acting role.',
                  ],
                  ['temporary_loan', 'Temporary loan', 'Lent for a set time and due back on a date you choose.'],
                ] as const
              ).map(([value, label, hint]) => (
                <label
                  key={value}
                  className="border-theme-surface-border flex cursor-pointer gap-2 rounded-md border p-3"
                >
                  {/* Named by the short label and described by the hint, so a
                      screen reader announces "Ongoing assignment" rather than
                      the whole card as the option's name. */}
                  <input
                    type="radio"
                    name="distribution-operation"
                    checked={distributionOperation === value}
                    onChange={() => setDistributionOperation(value)}
                    aria-labelledby={`distribution-${value}-label`}
                    aria-describedby={`distribution-${value}-hint`}
                  />
                  <span>
                    <span
                      id={`distribution-${value}-label`}
                      className="text-theme-text-primary block text-sm font-medium"
                    >
                      {label}
                    </span>
                    <span id={`distribution-${value}-hint`} className="text-theme-text-muted block text-xs">
                      {hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {needsReturnDate && (
              <label className="text-theme-text-secondary block text-sm">
                Expected return
                <input
                  type="datetime-local"
                  value={expectedReturnAt}
                  min={formatForDateTimeInput(new Date(), tz)}
                  onChange={(event) => setExpectedReturnAt(event.target.value)}
                  className="form-input mt-1 block w-full"
                  required
                />
              </label>
            )}
            <p className="text-theme-text-muted text-xs">
              Pool stock, counted by quantity like gloves or T-shirts, is issued from stock whichever you choose.
            </p>
          </fieldset>
        )}

        {/* Results view */}
        {showResults ? (
          <div className="space-y-3">
            {/* Summary counts */}
            {(() => {
              const successCount = results.filter((r) => r.success).length;
              const failCount = results.length - successCount;
              return (
                <div className="flex items-center gap-3">
                  <h4 className="text-theme-text-primary font-medium">Results</h4>
                  <span className="rounded-full border border-green-500/30 bg-green-500/10 px-2 py-0.5 text-xs text-green-800 dark:text-green-400">
                    {successCount} succeeded
                  </span>
                  {failCount > 0 && (
                    <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                      {failCount} failed
                    </span>
                  )}
                </div>
              );
            })()}
            {/* Failed items first, then successes */}
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {[...results]
                .sort((a, b) => Number(a.success) - Number(b.success))
                .map((r, i) => (
                  <div
                    key={i}
                    className={`flex items-center justify-between rounded-lg border p-3 ${
                      r.success
                        ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20'
                        : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {r.success ? (
                        <Check className="h-4 w-4 text-green-700 dark:text-green-400" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                      )}
                      <div>
                        <p className="text-theme-text-primary text-sm font-medium">{r.item_name}</p>
                        <p
                          className={`text-xs ${r.success ? 'text-theme-text-muted' : 'font-medium text-red-600 dark:text-red-400'}`}
                        >
                          {r.success ? inventoryWord(r.action) : r.error}
                        </p>
                        {r.conflict && (
                          <div
                            role="alert"
                            className="mt-2 rounded-md border-2 border-red-500 bg-red-100 p-3 text-sm text-red-950 dark:bg-red-950 dark:text-red-100"
                          >
                            <p className="font-bold">Already held — standard assignment was blocked</p>
                            <p>
                              Current holder: <strong>{r.conflict.holder_name}</strong>
                            </p>
                            <p>
                              {r.conflict.holding_type === 'checkout' ? 'On loan' : 'Assigned'} since{' '}
                              {formatDateTime(r.conflict.held_since, tz)}
                            </p>
                            {r.conflict.expected_return_date && (
                              <p>Expected return: {formatDateTime(r.conflict.expected_return_date, tz)}</p>
                            )}
                            {canTransfer && (
                              <button type="button" className="btn-secondary mt-2" onClick={() => openTransfer(r)}>
                                Transfer item
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="text-theme-text-muted font-mono text-xs">{r.code}</span>
                  </div>
                ))}
            </div>
            <div className="flex justify-end">
              <button onClick={onClose} className="btn-primary">
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Scan input area */}
            <div className="space-y-3">
              {/* Camera toggle + manual input. Wraps so a third button (NFC)
                  pushes the search box to its own line on a phone rather
                  than squeezing it. */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={
                    cameraActive
                      ? stopCamera
                      : () => {
                          void startCamera();
                        }
                  }
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                    cameraActive
                      ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-900/20 dark:text-red-400'
                      : 'border-theme-surface-border bg-theme-surface text-theme-text-primary hover:bg-theme-surface-secondary'
                  }`}
                >
                  <Camera className="h-4 w-4" />
                  {cameraActive ? 'Stop Camera' : 'Start Camera'}
                </button>
                {nfcEnabled && nfcSupported && (
                  <button
                    type="button"
                    // scan() needs this click's user activation, so it starts
                    // in the handler rather than in an effect.
                    onClick={nfcScanning ? stopNfc : () => void startNfc()}
                    aria-pressed={nfcScanning}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                      nfcScanning
                        ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-900/20 dark:text-red-400'
                        : 'border-theme-surface-border bg-theme-surface text-theme-text-primary hover:bg-theme-surface-secondary'
                    }`}
                  >
                    <Nfc className={`h-4 w-4 ${nfcScanning ? 'animate-pulse' : ''}`} aria-hidden="true" />
                    {nfcScanning ? 'Stop NFC' : 'Tap NFC'}
                  </button>
                )}
                <form onSubmit={handleManualSubmit} className="flex min-w-48 flex-1 gap-2">
                  <div className="relative flex-1">
                    <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                    <input
                      spellCheck={false}
                      ref={inputRef}
                      type="text"
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      onKeyDown={handleInputKeyDown}
                      onFocus={() => {
                        if (searchResults.length > 0) setShowDropdown(true);
                      }}
                      placeholder="Search by name, barcode, serial, or asset tag…"
                      aria-label="Item to add: name, barcode, serial or asset tag"
                      className="form-input pr-8 pl-9 text-sm focus:border-transparent"
                      autoComplete="off"
                      autoFocus
                    />
                    {searchLoading && (
                      <Loader2 className="text-theme-text-muted absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin" />
                    )}

                    {/* Live search dropdown */}
                    {showDropdown && searchResults.length > 0 && (
                      <div
                        ref={dropdownRef}
                        className="popover-panel absolute top-full right-0 left-0 z-20 mt-1 max-h-60 overflow-y-auto"
                      >
                        {searchResults.map((result, i) => {
                          const isAlreadyAdded = scannedItems.some((si) => si.itemId === result.item.id);
                          return (
                            <button
                              key={result.item.id}
                              type="button"
                              disabled={isAlreadyAdded}
                              onClick={() => !isAlreadyAdded && addItemFromResult(result)}
                              className={`border-theme-surface-border flex w-full items-center justify-between gap-2 border-b px-3 py-2.5 text-left transition-colors last:border-b-0 ${
                                isAlreadyAdded
                                  ? 'bg-theme-surface-secondary cursor-not-allowed opacity-50'
                                  : i === activeDropdownIndex
                                    ? 'bg-red-50 dark:bg-red-900/20'
                                    : 'hover:bg-theme-surface-secondary cursor-pointer'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-theme-text-primary truncate text-sm font-medium">
                                    {result.item.name}
                                  </p>
                                  {result.item.size && (
                                    <span className="inline-flex shrink-0 items-center rounded-sm bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">
                                      {sizeLabel(result.item.size)}
                                    </span>
                                  )}
                                  {result.item.color && (
                                    <span className="inline-flex shrink-0 items-center rounded-sm bg-purple-100 px-1.5 py-0.5 text-[11px] font-medium text-purple-800 dark:bg-purple-900/40 dark:text-purple-300">
                                      {result.item.color}
                                    </span>
                                  )}
                                </div>
                                <p className="text-theme-text-muted truncate text-xs">
                                  {result.matched_field.replace(/_/g, ' ')}: {result.matched_value}
                                  {result.item.tracking_type === 'pool' ? ' (pool)' : ''}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                                    result.item.status === 'available'
                                      ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                                      : result.item.status === 'assigned'
                                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                                        : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400'
                                  }`}
                                >
                                  {inventoryWord(result.item.status)}
                                </span>
                                {isAlreadyAdded && <Check className="h-3.5 w-3.5 text-green-700 dark:text-green-600" />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <button
                    type="submit"
                    aria-label="Add"
                    aria-busy={lookupLoading}
                    disabled={!manualCode.trim() || lookupLoading}
                    className="btn-primary text-sm disabled:cursor-not-allowed"
                  >
                    {lookupLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add'}
                  </button>
                </form>
              </div>

              {/* Camera preview: native video for BarcodeDetector, div for html5-qrcode */}
              {activeScanner === 'native' ? (
                <div className={`relative overflow-hidden rounded-lg bg-black ${cameraActive ? '' : 'hidden'}`}>
                  <video ref={videoRef} className="h-48 w-full object-cover" playsInline muted />
                  <div className="pointer-events-none absolute inset-0 border-2 border-red-500/50" />
                  <p className="absolute right-0 bottom-2 left-0 text-center text-xs text-white/80">
                    Point camera at barcode
                  </p>
                  {flashlightSupported && <FlashlightToggle on={flashlightOn} onToggle={toggleFlashlight} />}
                  <ScanSuccessFlash active={flashing} />
                </div>
              ) : (
                // Never hidden: html5-qrcode sizes its video from this element as
                // the camera starts, and a hidden one is 0px wide. It is empty,
                // so it takes no room until then.
                <div className="relative overflow-hidden rounded-lg">
                  <div id="inventory-scanner-viewport" className="w-full" />
                  {cameraActive && flashlightSupported && (
                    <FlashlightToggle on={flashlightOn} onToggle={toggleFlashlight} />
                  )}
                  <ScanSuccessFlash active={flashing} />
                </div>
              )}

              {scannedArea && (
                <div
                  className="border-theme-surface-border bg-theme-surface-secondary flex flex-wrap items-center gap-2 rounded-lg border p-2"
                  role="status"
                >
                  <Package className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="text-theme-text-primary min-w-0 flex-1 text-sm">
                    <span className="font-mono">{scannedArea.barcode}</span> is the label for the storage area{' '}
                    <span className="font-medium">{scannedArea.name}</span>, not an item.
                  </p>
                  {canTransfer && (
                    <Link
                      to={`/inventory/storage-areas?area=${encodeURIComponent(scannedArea.id)}`}
                      className="btn-secondary btn-sm"
                    >
                      Open storage area
                    </Link>
                  )}
                </div>
              )}

              {/* Lookup error */}
              {lookupError && (
                <div className="flex items-center gap-2 rounded-lg border border-yellow-200 bg-yellow-50 p-2 dark:border-yellow-800 dark:bg-yellow-900/20">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-yellow-700 dark:text-yellow-600" />
                  <p className="text-sm text-yellow-700 dark:text-yellow-400">{lookupError}</p>
                </div>
              )}
              {nfcEnabled && nfcError && (
                <div className="flex items-center gap-2 rounded-lg border border-yellow-200 bg-yellow-50 p-2 dark:border-yellow-800 dark:bg-yellow-900/20">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-yellow-700 dark:text-yellow-600" />
                  <p className="text-sm text-yellow-700 dark:text-yellow-400">{nfcError}</p>
                </div>
              )}
            </div>

            {/* Scanned items list */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-theme-text-primary text-sm font-medium">Scanned Items ({scannedItems.length})</h4>
                {scannedItems.length > 1 && (
                  <button
                    onClick={() => setScannedItems([])}
                    className="text-theme-text-muted text-xs transition-colors hover:text-red-600"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {scannedItems.length === 0 ? (
                <div className="text-theme-text-muted py-8 text-center text-sm">
                  Scan a barcode or type a code to get started
                </div>
              ) : (
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {scannedItems.map((si) => (
                    <div key={si.itemId} className="card flex items-center justify-between p-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-theme-text-primary truncate text-sm font-medium">{si.itemName}</p>
                          {si.size && (
                            <span className="inline-flex shrink-0 items-center rounded-sm bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">
                              {sizeLabel(si.size)}
                            </span>
                          )}
                          {si.color && (
                            <span className="inline-flex shrink-0 items-center rounded-sm bg-purple-100 px-1.5 py-0.5 text-[11px] font-medium text-purple-800 dark:bg-purple-900/40 dark:text-purple-300">
                              {si.color}
                            </span>
                          )}
                        </div>
                        <p className="text-theme-text-muted text-xs">
                          {si.matchedField.replace(/_/g, ' ')}: {si.code}
                          {si.trackingType === 'pool' && ' (pool)'}
                        </p>
                      </div>

                      <div className="ml-3 flex items-center gap-2">
                        {/* Quantity for pool items */}
                        {si.trackingType === 'pool' && (
                          <div className="flex items-center gap-1">
                            {mode === 'return' && (
                              <span className="text-theme-text-muted text-xs whitespace-nowrap">Qty:</span>
                            )}
                            <input
                              inputMode="numeric"
                              type="number"
                              min={1}
                              value={si.quantity}
                              onChange={(e) => updateQuantity(si.itemId, parseInt(e.target.value) || 1)}
                              className="form-input w-16 px-2 py-1 text-center text-sm"
                              title={mode === 'return' ? 'Quantity to return (partial return supported)' : 'Quantity'}
                              aria-label={`Quantity of ${si.itemName}`}
                            />
                          </div>
                        )}

                        {/* Return condition for return mode */}
                        {mode === 'return' && (
                          <select
                            value={si.returnCondition}
                            onChange={(e) => updateCondition(si.itemId, e.target.value)}
                            className="form-input px-2 py-1 text-sm"
                            title="Return condition"
                            aria-label={`Return condition for ${si.itemName}`}
                          >
                            {RETURN_CONDITION_OPTIONS.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        )}

                        <button
                          onClick={() => removeItem(si.itemId)}
                          className="text-theme-text-muted focus:ring-theme-focus-ring flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm p-2 hover:text-red-600 focus:ring-2 focus:outline-hidden"
                          title="Remove"
                          aria-label={`Remove item ${si.itemName}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Submit. The review button waits on the duration choice; saying
                so is the difference between a blocked step and a broken one. */}
            {scannedItems.length > 0 && mode === 'distribute' && !distributionOperation && (
              <p className="text-theme-text-muted text-right text-sm" role="status">
                Choose Ongoing assignment, Temporary assignment or Temporary loan above to continue.
              </p>
            )}
            {scannedItems.length > 0 && mode === 'distribute' && needsReturnDate && !expectedReturnAt && (
              <p className="text-theme-text-muted text-right text-sm" role="status">
                Set the expected return date to continue.
              </p>
            )}
            {scannedItems.length > 0 && (
              <div className="border-theme-surface-border flex justify-end gap-3 border-t pt-2">
                <button onClick={onClose} className="btn-secondary text-sm">
                  Cancel
                </button>
                <button
                  onClick={confirmAndSubmit}
                  disabled={
                    submitting ||
                    (mode === 'distribute' && (!distributionOperation || (needsReturnDate && !expectedReturnAt)))
                  }
                  className="btn-primary flex items-center gap-2 text-sm"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {mode === 'distribute'
                    ? `Review ${scannedItems.length} Item${scannedItems.length !== 1 ? 's' : ''}`
                    : `Return ${scannedItems.length} Item${scannedItems.length !== 1 ? 's' : ''}`}
                </button>
              </div>
            )}
          </>
        )}
        {/* Confirmation overlay */}
        {showConfirm && (
          <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-black/50">
            <DialogPanel
              onClose={() => setShowConfirm(false)}
              className="mx-4 max-w-sm p-5"
              role="dialog"
              aria-modal="true"
              aria-labelledby="scan-confirm-title"
            >
              <h4 id="scan-confirm-title" className="text-theme-text-primary mb-2 font-medium">
                Confirm {mode === 'distribute' ? 'Distribution' : 'Return'}
              </h4>
              <p className="text-theme-text-secondary mb-4 text-sm">
                {mode === 'distribute'
                  ? `Distribute ${scannedItems.length} item${scannedItems.length !== 1 ? 's' : ''} to ${memberName}?`
                  : `Return ${scannedItems.length} item${scannedItems.length !== 1 ? 's' : ''} from ${memberName}?`}
              </p>
              {mode === 'distribute' && (
                <ul className="text-theme-text-secondary mb-4 space-y-1 text-sm">
                  {scannedItems.map((item) => (
                    <li key={item.itemId}>
                      {item.itemName}
                      {item.trackingType === 'pool' && item.quantity > 1 ? ` ×${item.quantity}` : ''}:{' '}
                      {item.trackingType === 'pool'
                        ? 'pool issuance'
                        : distributionOperation === 'temporary_loan'
                          ? 'temporary loan'
                          : distributionOperation === 'temporary_assignment'
                            ? 'temporary assignment'
                            : // The option chosen above is labelled "Ongoing
                              // assignment"; the confirmation repeats that
                              // word rather than the stored code (W79-7).
                              'ongoing assignment'}
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => setShowConfirm(false)}
                  className="btn-secondary text-theme-text-secondary px-3 py-1.5 text-sm"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleSubmit();
                  }}
                  className="btn-primary px-3 py-1.5 text-sm"
                >
                  Confirm
                </button>
              </div>
            </DialogPanel>
          </div>
        )}
        {transferResult?.conflict && (
          <div className="absolute inset-0 z-20 flex items-center justify-center rounded-lg bg-black/50">
            <DialogPanel
              onClose={() => closeTransfer()}
              className="mx-4 max-w-md space-y-3 p-5"
              role="dialog"
              aria-modal="true"
              aria-labelledby="scan-transfer-title"
            >
              <h4 id="scan-transfer-title" className="text-theme-text-primary font-bold">
                Confirm custody transfer
              </h4>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={holderConfirmed}
                  onChange={(e) => setHolderConfirmed(e.target.checked)}
                />
                I confirm the current holder is {transferResult.conflict.holder_name}
              </label>
              <label className="block text-sm">
                Return condition
                <select
                  className="form-input mt-1 w-full"
                  value={transferCondition}
                  onChange={(e) => setTransferCondition(e.target.value)}
                >
                  {RETURN_CONDITION_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Transfer reason
                <textarea
                  className="form-input mt-1 w-full"
                  required
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                />
              </label>
              {transferError && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                  {transferError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button className="btn-secondary" onClick={() => closeTransfer()}>
                  Cancel
                </button>
                <button
                  className="btn-primary"
                  disabled={!holderConfirmed || !transferReason.trim() || submitting}
                  onClick={() => void handleTransfer()}
                >
                  Confirm transfer
                </button>
              </div>
            </DialogPanel>
          </div>
        )}
      </div>
    </Modal>
  );
};
